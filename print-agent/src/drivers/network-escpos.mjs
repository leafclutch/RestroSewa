import net from "node:net";

export function parseHostPort(deviceIdentifier) {
  const trimmed = String(deviceIdentifier || "").trim();
  const idx = trimmed.lastIndexOf(":");
  if (idx > 0) {
    const host = trimmed.slice(0, idx);
    const port = Number(trimmed.slice(idx + 1));
    if (host && Number.isInteger(port) && port >= 1 && port <= 65535) {
      return { host, port };
    }
  }
  return { host: trimmed, port: 9100 };
}

export function sendRawToNetworkPrinter(deviceIdentifier, bytes, timeoutMs = 6_000) {
  const { host, port } = parseHostPort(deviceIdentifier);
  if (!host) {
    return Promise.reject(new Error("Missing network printer IP/hostname."));
  }

  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;

    const done = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };

    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => done(new Error(`Timed out connecting to printer ${host}:${port}`)));
    socket.once("error", (err) => done(new Error(`Network printer ${host}:${port} error: ${err.message}`)));

    socket.connect(port, host, () => {
      socket.write(Buffer.from(bytes), (writeErr) => {
        if (writeErr) {
          done(new Error(`Write to ${host}:${port} failed: ${writeErr.message}`));
          return;
        }
        socket.end(() => done());
      });
    });
  });
}

export function probeNetworkPrinter(deviceIdentifier, timeoutMs = 2_500) {
  const { host, port } = parseHostPort(deviceIdentifier);
  if (!host) return Promise.resolve({ status: "offline", error: "Invalid IP address" });

  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (status, error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ status, error });
    };

    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => finish("offline", `No response from ${host}:${port}`));
    socket.once("error", (err) => finish("offline", err.message));
    socket.connect(port, host, () => finish("online", null));
  });
}
