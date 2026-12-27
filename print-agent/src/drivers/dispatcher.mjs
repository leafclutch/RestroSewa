import fs from "node:fs";
import path from "node:path";
import { renderEscPosTicket, renderPlainTextPreview } from "../escpos.mjs";
import { renderImageTicket } from "../ticket-image.mjs";
import { sendRawToWindowsPrinter } from "./windows-spooler.mjs";
import { sendRawToNetworkPrinter } from "./network-escpos.mjs";

/** The ticket as an image, or as plain printer text if drawing fails: a plainer docket
 *  still beats an order that never reaches the kitchen. */
async function renderTicketBytes(payload) {
  if (process.platform === "win32") {
    try {
      return await renderImageTicket(payload);
    } catch (err) {
      console.warn("[agent] Ticket image failed, printing as text:", err instanceof Error ? err.message : err);
    }
  }
  return renderEscPosTicket(payload);
}

export async function dispatchPrintPayload(jobId, payload, options = {}) {
  const target = payload.printer;
  if (!target || !target.device_identifier) {
    throw new Error("Print job payload is missing target printer information.");
  }
  const escposBytes = await renderTicketBytes(payload);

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
