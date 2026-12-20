import fs from "node:fs";
import path from "node:path";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export class PrintJournal {
  constructor(filePath) {
    this.filePath = filePath;
    this.entries = {};
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        this.entries = parsed;
      }
    } catch {
      this.entries = {};
    }
    this.prune();
  }

  save() {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.entries, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  prune(nowMs = Date.now()) {
    let changed = false;
    for (const [id, entry] of Object.entries(this.entries)) {
      const ts = Date.parse(entry.updatedAt);
      if (Number.isNaN(ts) || (entry.state === "acked" && nowMs - ts > RETENTION_MS)) {
        delete this.entries[id];
        changed = true;
      }
    }
    if (changed) {
      try {
        this.save();
      } catch {
        // best-effort prune
      }
    }
  }

  hasPrintedLocally(jobId) {
    const e = this.entries[jobId];
    return e?.state === "printed_unacked" || e?.state === "acked";
  }

  markPrintedLocally(jobId) {
    this.entries[jobId] = {
      state: "printed_unacked",
      updatedAt: new Date().toISOString(),
    };
    this.save();
  }

  markAcked(jobId) {
    this.entries[jobId] = {
      state: "acked",
      updatedAt: new Date().toISOString(),
    };
    this.save();
  }

  getUnackedJobIds() {
    return Object.entries(this.entries)
      .filter(([, entry]) => entry.state === "printed_unacked")
      .map(([id]) => id);
  }
}
