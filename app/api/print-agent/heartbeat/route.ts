import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { authenticatePrintAgent } from "@/lib/printing/agent-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PrinterStatusReport = {
  printer_id?: unknown;
  status?: unknown;
  error?: unknown;
};

type DiscoveredPrinterReport = {
  name?: unknown;
  is_default?: unknown;
  status?: unknown;
};

const VALID_STATUSES = new Set(["online", "offline", "error", "unknown"]);

export async function POST(request: Request) {
  const agent = await authenticatePrintAgent(request);
  if (!agent) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // empty heartbeat body is fine
  }

  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    last_seen_at: nowIso,
  };

  if (typeof body.agent_version === "string" && body.agent_version.trim()) {
    patch.agent_version = body.agent_version.trim().slice(0, 40);
  }
  if (typeof body.hostname === "string" && body.hostname.trim()) {
    patch.hostname = body.hostname.trim().slice(0, 120);
  }
  if (typeof body.os_info === "string" && body.os_info.trim()) {
    patch.os_info = body.os_info.trim().slice(0, 160);
  }
  if (Array.isArray(body.discovered_printers)) {
    patch.discovered_printers = (body.discovered_printers as DiscoveredPrinterReport[])
      .slice(0, 50)
      .map((p) => ({
        name: typeof p?.name === "string" ? p.name.trim().slice(0, 160) : "",
        is_default: Boolean(p?.is_default),
        status: typeof p?.status === "string" ? p.status.slice(0, 40) : "unknown",
      }))
      .filter((p) => p.name.length > 0);
  }

  const service = createServiceClient();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (service as any).from("print_agents").update(patch).eq("id", agent.id);

  // Update configured printer health if reported by the agent.
  if (Array.isArray(body.printer_statuses)) {
    const updates = (body.printer_statuses as PrinterStatusReport[]).slice(0, 30);
    await Promise.all(
      updates.map(async (u) => {
        const printerId = typeof u?.printer_id === "string" ? u.printer_id : "";
        const status = typeof u?.status === "string" && VALID_STATUSES.has(u.status) ? u.status : null;
        if (!printerId || !status) return;
        const errText =
          typeof u?.error === "string" && u.error.trim() ? u.error.trim().slice(0, 500) : null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await (service as any)
          .from("printers")
          .update({
            last_status: status,
            last_error: status === "online" ? null : errText,
            last_checked_at: nowIso,
          })
          .eq("id", printerId)
          .eq("agent_id", agent.id)
          .eq("restaurant_id", agent.restaurant_id);
      })
    );
  }

  // Also return the list of active configured printers for this agent so the agent can
  // probe their health (OS spooler / TCP 9100 reachability) on the next heartbeat.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: configuredPrinters } = await (service as any)
    .from("printers")
    .select("id, name, driver_type, device_identifier, paper_width_mm, is_active")
    .eq("agent_id", agent.id)
    .eq("restaurant_id", agent.restaurant_id)
    .eq("is_active", true);

  return NextResponse.json({
    ok: true,
    server_time: nowIso,
    printers: configuredPrinters ?? [],
  });
}
