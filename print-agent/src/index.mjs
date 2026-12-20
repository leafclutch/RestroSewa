#!/usr/bin/env node
import { defaultConfigPath, loadConfig } from "./config.mjs";
import { pairAgent, runAgent, AGENT_VERSION } from "./agent.mjs";
import { discoverWindowsPrinters } from "./drivers/windows-spooler.mjs";
import { dispatchPrintPayload } from "./drivers/dispatcher.mjs";

function parseArgs(argv) {
  const command = argv[0] ?? "help";
  const flags = {};
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    }
  }
  return { command, flags };
}

function printHelp() {
  console.log(`
HRestroSewa Local Print Agent v${AGENT_VERSION}

Usage:
  node src/index.mjs pair --server <URL> --code <HRS-XXXX-XXXX> [--config <path>]
  node src/index.mjs run [--dry-run] [--out <dir>] [--config <path>]
  node src/index.mjs list-printers
  node src/index.mjs test-print --driver <os_spooler|network_escpos> --target <printer-or-ip:9100> [--width <58|80>] [--dry-run]
  node src/index.mjs status [--config <path>]
`);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const configPath = typeof flags.config === "string" ? flags.config : defaultConfigPath();

  if (command === "pair") {
    const serverUrl =
      typeof flags.server === "string"
        ? flags.server
        : process.env.HRESTROSEWA_SERVER_URL || "https://hrestrosewa.leafclutch.com.np";
    const pairingCode = typeof flags.code === "string" ? flags.code : "";
    if (!pairingCode) {
      console.error("Error: --code <HRS-XXXX-XXXX> is required.");
      process.exit(1);
    }

    const { cfg, discovered } = await pairAgent({ serverUrl, pairingCode, configPath });
    console.log("Paired successfully!");
    console.log(`  Restaurant : ${cfg.restaurantName}`);
    console.log(`  Agent      : ${cfg.agentName} (${cfg.agentId})`);
    console.log(`  Config     : ${configPath}`);
    if (discovered.length > 0) {
      console.log(`  Printers   : ${discovered.map((p) => p.name).join(", ")}`);
    }
    return;
  }

  if (command === "run") {
    const ac = new AbortController();
    process.on("SIGINT", () => ac.abort());
    process.on("SIGTERM", () => ac.abort());

    await runAgent({
      configPath,
      dryRun: Boolean(flags["dry-run"]),
      dryRunOutputDir: typeof flags.out === "string" ? flags.out : undefined,
      signal: ac.signal,
    });
    return;
  }

  if (command === "list-printers") {
    const printers = await discoverWindowsPrinters();
    if (printers.length === 0) {
      console.log("No local Windows printers found.");
      return;
    }
    console.log("Installed Windows Printers:");
    for (const p of printers) {
      console.log(`  - ${p.name}${p.is_default ? " [DEFAULT]" : ""} (${p.status})`);
    }
    return;
  }

  if (command === "test-print") {
    const driver = flags.driver === "network_escpos" ? "network_escpos" : "os_spooler";
    const target = typeof flags.target === "string" ? flags.target : "";
    const width = String(flags.width) === "58" ? 58 : 80;
    if (!target) {
      console.error("Error: --target <Windows printer name or IP:9100> is required.");
      process.exit(1);
    }

    const payload = {
      kind: "test",
      restaurant_name: "HRestroSewa Local Test",
      ticket_id: "LOCALTEST",
      workstation_name: "Kitchen",
      location_label: "TEST PRINT",
      staff_name: "Local CLI",
      printed_at: new Date().toISOString(),
      items: [],
      printer: {
        id: "local-test",
        name: target,
        driver_type: driver,
        device_identifier: target,
        paper_width_mm: width,
        copies: 1,
        cut_paper: true,
        beep: false,
      },
    };
    await dispatchPrintPayload("local-test", payload, {
      dryRun: Boolean(flags["dry-run"]),
      dryRunOutputDir: typeof flags.out === "string" ? flags.out : undefined,
    });
    console.log("Local test print completed.");
    return;
  }

  if (command === "status") {
    const cfg = loadConfig(configPath);
    if (!cfg) {
      console.log(`Not paired (no config found at ${configPath}).`);
      return;
    }
    console.log("Paired Print Agent:");
    console.log(`  Restaurant : ${cfg.restaurantName}`);
    console.log(`  Agent      : ${cfg.agentName} (${cfg.agentId})`);
    console.log(`  Server     : ${cfg.serverUrl}`);
    console.log(`  Paired At  : ${cfg.pairedAt}`);
    console.log(`  Config     : ${configPath}`);
    return;
  }

  printHelp();
}

main().catch((err) => {
  // Node's fetch reports network problems as a bare "fetch failed"; the real
  // reason (DNS, refused, TLS) is in err.cause.
  const cause = err instanceof Error && err.cause ? ` (${err.cause.code || err.cause.message || err.cause})` : "";
  console.error("[agent] Fatal error:", (err instanceof Error ? err.message : String(err)) + cause);
  process.exit(1);
});
