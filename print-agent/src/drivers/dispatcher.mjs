import fs from "node:fs";
import path from "node:path";
import { renderEscPosTicket, renderPlainTextPreview } from "../escpos.mjs";
import { sendRawToWindowsPrinter } from "./windows-spooler.mjs";
import { sendRawToNetworkPrinter } from "./network-escpos.mjs";

export async function dispatchPrintPayload(jobId, payload, options = {}) {
  const escposBytes = renderEscPosTicket(payload);
  const target = payload.printer;
  if (!target || !target.device_identifier) {
    throw new Error("Print job payload is missing target printer information.");
  }

  if (options.dryRun) {
    const outDir = options.dryRunOutputDir || path.resolve(process.cwd(), "print-output");
    fs.mkdirSync(outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const base = path.join(outDir, `${stamp}_${jobId.slice(0, 8)}`);
    const preview = renderPlainTextPreview(payload);
    fs.writeFileSync(`${base}.bin`, escposBytes);
    fs.writeFileSync(`${base}.txt`, preview + "\n", "utf8");
    console.log(`\n[dry-run] Printed job ${jobId} -> ${target.name} (${target.driver_type}:${target.device_identifier})`);
    console.log("=".repeat(target.paper_width_mm === 58 ? 32 : 48));
    console.log(preview);
    console.log("=".repeat(target.paper_width_mm === 58 ? 32 : 48) + "\n");
    return;
  }

  if (target.driver_type === "network_escpos") {
    await sendRawToNetworkPrinter(target.device_identifier, escposBytes);
    return;
  }

  const docName = `HRestroSewa ${payload.workstation_name || "KOT"} ${jobId.slice(0, 8)}`;
  await sendRawToWindowsPrinter(target.device_identifier, escposBytes, docName);
}
