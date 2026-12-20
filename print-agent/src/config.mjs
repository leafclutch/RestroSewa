import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export function defaultDataDir() {
  if (process.env.HRESTROSEWA_AGENT_DIR) {
    return path.resolve(process.env.HRESTROSEWA_AGENT_DIR);
  }
  if (process.platform === "win32") {
    const programData = process.env.PROGRAMDATA || "C:\\ProgramData";
    return path.join(programData, "HRestroSewaPrintAgent");
  }
  return path.join(os.homedir(), ".config", "hrestrosewa-print-agent");
}

export function defaultConfigPath() {
  return path.join(defaultDataDir(), "config.json");
}

export function loadConfig(configPath = defaultConfigPath()) {
  try {
    const raw = fs.readFileSync(configPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed?.serverUrl || !parsed?.token || !parsed?.agentId) return null;
    return {
      serverUrl: String(parsed.serverUrl).replace(/\/+$/, ""),
      agentId: String(parsed.agentId),
      agentName: String(parsed.agentName ?? "Print Agent"),
      restaurantId: String(parsed.restaurantId ?? ""),
      restaurantName: String(parsed.restaurantName ?? "Restaurant"),
      token: String(parsed.token),
      pairedAt: String(parsed.pairedAt ?? new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

export function saveConfig(config, configPath = defaultConfigPath()) {
  const dir = path.dirname(configPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${configPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, configPath);
}
