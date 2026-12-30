import os from "node:os";
import path from "node:path";
import { defaultConfigPath, loadConfig, saveConfig } from "./config.mjs";
import { PrintJournal } from "./journal.mjs";
import { discoverWindowsPrinters } from "./drivers/windows-spooler.mjs";
import { probeNetworkPrinter } from "./drivers/network-escpos.mjs";
import { dispatchPrintPayload } from "./drivers/dispatcher.mjs";

export const AGENT_VERSION = "1.2.0";

const SAFETY_POLL_MS = 25_000;
const HEARTBEAT_MS = 30_000;

/** Hold back a single bad check so a momentary blip never reaches the dashboard:
 *  a fault is reported from the second consecutive bad check, recovery at once. */
export function createStatusDebouncer() {
  const badChecks = new Map();
  return (printerId, status) => {
    const count = status === "online" ? 0 : (badChecks.get(printerId) ?? 0) + 1;
    badChecks.set(printerId, count);
    return count !== 1;
  };
}

function osSummary() {
  return `${os.platform()} ${os.release()} (${os.arch()})`;
}

export async function pairAgent(opts) {
  const baseUrl = String(opts.serverUrl).trim().replace(/\/+$/, "");
  const discovered = await discoverWindowsPrinters();

  const res = await fetch(`${baseUrl}/api/print-agent/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pairing_code: String(opts.pairingCode).trim(),
      hostname: os.hostname(),
      os_info: osSummary(),
      agent_version: AGENT_VERSION,
      discovered_printers: discovered,
    }),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok || !data.token || !data.agent_id) {
    throw new Error(data.error || `Pairing failed (HTTP ${res.status})`);
  }

  const cfg = {
    serverUrl: baseUrl,
    agentId: data.agent_id,
    agentName: data.agent_name ?? "Print Agent",
    restaurantId: data.restaurant_id ?? "",
    restaurantName: data.restaurant_name ?? "Restaurant",
    token: data.token,
    pairedAt: new Date().toISOString(),
  };

  saveConfig(cfg, opts.configPath ?? defaultConfigPath());
  return { cfg, discovered };
}

export async function runAgent(opts = {}) {
  const configPath = opts.configPath ?? defaultConfigPath();
  const cfg = loadConfig(configPath);
  if (!cfg) {
    throw new Error(`Agent is not paired yet (no config at ${configPath}). Run 'pair' first.`);
  }

  const journalPath = path.join(path.dirname(configPath), "printed-jobs.json");
  const journal = new PrintJournal(journalPath);
  const dispatchOpts = {
    dryRun: Boolean(opts.dryRun) || process.env.HRESTROSEWA_PRINT_DRY_RUN === "1",
    dryRunOutputDir: opts.dryRunOutputDir,
  };

  const authHeaders = {
    Authorization: `Bearer ${cfg.token}`,
    "Content-Type": "application/json",
  };

  let stopped = false;
  let draining = false;
  let drainRequested = false;
  let configuredPrinters = [];
  const shouldReportStatus = createStatusDebouncer();

  const stop = (reason) => {
    if (stopped) return;
    stopped = true;
    console.log(`[agent] Stopping: ${reason}`);
  };

  opts.signal?.addEventListener("abort", () => stop("abort signal"));

  const postAck = async (jobId) => {
    try {
      const res = await fetch(`${cfg.serverUrl}/api/print-agent/jobs/${jobId}/ack`, {
        method: "POST",
        headers: authHeaders,
      });
      if (res.status === 401) {
        stop("agent token revoked or invalid (401 on ack)");
        return false;
      }
      if (res.ok || res.status === 404) {
        journal.markAcked(jobId);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const postFail = async (jobId, error, retryable) => {
    try {
      const res = await fetch(`${cfg.serverUrl}/api/print-agent/jobs/${jobId}/fail`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ error, retryable }),
      });
      if (res.status === 401) {
        stop("agent token revoked or invalid (401 on fail)");
      }
    } catch (err) {
      console.warn(`[agent] failed to report job ${jobId} failure:`, err instanceof Error ? err.message : err);
    }
  };

  const flushUnacked = async () => {
    const unacked = journal.getUnackedJobIds();
    for (const id of unacked) {
      if (stopped) return;
      const ok = await postAck(id);
      if (ok) {
        console.log(`[agent] Flushed delayed ack for already-printed job ${id}`);
      }
    }
  };

  const processJob = async (job) => {
    if (journal.hasPrintedLocally(job.id)) {
      console.log(`[agent] Job ${job.id} already printed locally — skipping print and sending ack.`);
      await postAck(job.id);
      return;
    }

    try {
      await dispatchPrintPayload(job.id, job.payload, dispatchOpts);
      journal.markPrintedLocally(job.id);
      const acked = await postAck(job.id);
      console.log(
        `[agent] Printed job ${job.id} (${job.job_type}) -> ${job.payload?.printer?.name ?? "printer"}${acked ? " [acked]" : " [ack queued]"}`
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const retryable = !message.includes("missing target printer");
      console.error(`[agent] Print failed for job ${job.id}: ${message}`);
      await postFail(job.id, message, retryable);
    }
  };

  const drainQueue = async () => {
    if (stopped) return;
    if (draining) {
      drainRequested = true;
      return;
    }
    draining = true;
    try {
      await flushUnacked();
      while (!stopped) {
        const res = await fetch(`${cfg.serverUrl}/api/print-agent/claim`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ limit: 10, lease_seconds: 45 }),
        });

        if (res.status === 401) {
          stop("agent token revoked or invalid (401 on claim)");
          return;
        }
        if (!res.ok) {
          console.warn(`[agent] claim returned HTTP ${res.status}`);
          return;
        }

        const data = await res.json().catch(() => ({}));
        const jobs = Array.isArray(data.jobs) ? data.jobs : [];
        if (jobs.length === 0) break;

        for (const job of jobs) {
          if (stopped) return;
          await processJob(job);
        }
      }
    } catch (err) {
      console.warn("[agent] claim error:", err instanceof Error ? err.message : err);
    } finally {
      draining = false;
      if (drainRequested && !stopped) {
        drainRequested = false;
        void drainQueue();
      }
    }
  };

  const sendHeartbeat = async () => {
    if (stopped) return;
    try {
      const discovered = await discoverWindowsPrinters();
      const byName = new Map(discovered.map((p) => [p.name.toLowerCase(), p]));

      const printerStatuses = [];
      for (const pr of configuredPrinters) {
        if (dispatchOpts.dryRun) {
          printerStatuses.push({ printer_id: pr.id, status: "online", error: null });
          continue;
        }
        if (pr.driver_type === "network_escpos") {
          const probe = await probeNetworkPrinter(pr.device_identifier);
          printerStatuses.push({
            printer_id: pr.id,
            status: probe.status,
            error: probe.error,
          });
        } else {
          const found = byName.get(String(pr.device_identifier).toLowerCase());
          if (!found) {
            printerStatuses.push({
              printer_id: pr.id,
              status: "offline",
              error: `Windows printer "${pr.device_identifier}" not found on this PC`,
            });
          } else {
            printerStatuses.push({
              printer_id: pr.id,
              status: found.status,
              error: found.error,
            });
            if (found.status !== "online") {
              console.warn(`[agent] Printer "${found.name}" ${found.status}: ${found.error} (${found.raw})`);
            }
          }
        }
      }

      const res = await fetch(`${cfg.serverUrl}/api/print-agent/heartbeat`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          agent_version: AGENT_VERSION,
          hostname: os.hostname(),
          os_info: osSummary(),
          discovered_printers: discovered,
          printer_statuses: printerStatuses.filter((s) => shouldReportStatus(s.printer_id, s.status)),
        }),
      });

      if (res.status === 401) {
        stop("agent token revoked or invalid (401 on heartbeat)");
        return;
      }

      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        if (Array.isArray(body.printers)) {
          configuredPrinters = body.printers;
        }
      }
    } catch (err) {
      console.warn("[agent] heartbeat failed:", err instanceof Error ? err.message : err);
    }
  };

  console.log(
    `[agent] Starting HRestroSewa Print Agent v${AGENT_VERSION} ("${cfg.agentName}" for ${cfg.restaurantName})${dispatchOpts.dryRun ? " [DRY-RUN MODE]" : ""}`
  );
  console.log(`[agent] Server: ${cfg.serverUrl}`);

  await sendHeartbeat();
  void drainQueue();

  const pollTimer = setInterval(() => void drainQueue(), SAFETY_POLL_MS);
  const hbTimer = setInterval(() => void sendHeartbeat(), HEARTBEAT_MS);

  let retry = 0;
  try {
    while (!stopped) {
      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      opts.signal?.addEventListener("abort", onParentAbort, { once: true });

      try {
        const res = await fetch(`${cfg.serverUrl}/api/print-agent/stream`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${cfg.token}`,
            Accept: "text/event-stream",
          },
          signal: controller.signal,
        });

        if (res.status === 401) {
          stop("agent token revoked or unauthorized (401 on SSE stream)");
          break;
        }

        if (!res.ok || !res.body) {
          throw new Error(`SSE stream returned HTTP ${res.status}`);
        }

        retry = 0;
        console.log("[agent] Connected to real-time print stream.");
        void drainQueue();

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!stopped) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIdx;
          while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
            const rawEvent = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);

            let eventType = "message";
            for (const line of rawEvent.split(/\r?\n/)) {
              if (line.startsWith("event:")) {
                eventType = line.slice(6).trim();
              }
            }

            if (eventType === "print_jobs" || eventType === "ready") {
              void drainQueue();
            } else if (eventType === "revoked") {
              stop("agent revoked or feature disabled by admin");
              await reader.cancel().catch(() => {});
              break;
            }
          }
        }
      } catch (err) {
        if (stopped) break;
        const msg = err instanceof Error ? err.message : String(err);
        const baseDelay = Math.min(30_000, 1_000 * 2 ** retry++);
        const jitter = Math.floor(Math.random() * 500);
        console.warn(`[agent] Stream disconnected (${msg}). Reconnecting in ${Math.round((baseDelay + jitter) / 1000)}s...`);
        await new Promise((r) => setTimeout(r, baseDelay + jitter));
      } finally {
        opts.signal?.removeEventListener("abort", onParentAbort);
      }
    }
  } finally {
    clearInterval(pollTimer);
    clearInterval(hbTimer);
  }
}
