import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Win32_Printer.PrinterState carries the spooler's PRINTER_STATUS_* bit flags.
// Specific faults come first so they win over the generic error flag.
const STATE_OFFLINE = 0x80;
const STATE_FAULTS = [
  [0x10, "Printer is out of paper"],
  [0x8, "Paper jam"],
  [0x400000, "Printer cover is open"],
  [0x40, "Paper problem"],
  [0x100000, "Printer needs attention"],
  [0x1000, "Printer is not available"],
  [0x1, "Printer is paused in Windows"],
  [0x2, "Windows reports a printing error. Check the cable and power, then the Windows print queue for a stuck ticket"],
];

/** PrinterStatus 1 only means "Other"; the actual reason is in PrinterState. */
export function mapWinPrinterHealth(p) {
  const code = Number(p.PrinterStatus ?? 0);
  const state = Number(p.PrinterState ?? 0);
  if (p.WorkOffline || state & STATE_OFFLINE || code === 6 || code === 7) {
    return { status: "offline", error: "Windows reports the printer as offline" };
  }
  const fault = STATE_FAULTS.find(([flag]) => state & flag);
  return fault ? { status: "error", error: fault[1] } : { status: "online", error: null };
}

export async function discoverWindowsPrinters() {
  if (process.platform !== "win32") return [];

  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    "try {",
    "  $printers = Get-CimInstance -ClassName Win32_Printer | Select-Object Name, Default, WorkOffline, PrinterStatus, PrinterState",
    "  if ($null -eq $printers) { '[]' } else { @($printers) | ConvertTo-Json -Compress }",
    "} catch {",
    "  Add-Type -AssemblyName System.Drawing",
    "  $def = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName",
    "  $list = [System.Drawing.Printing.PrinterSettings]::InstalledPrinters | ForEach-Object { [PSCustomObject]@{ Name = $_; Default = ($_ -eq $def); WorkOffline = $false; PrinterStatus = 3 } }",
    "  if ($null -eq $list) { '[]' } else { @($list) | ConvertTo-Json -Compress }",
    "}",
  ].join("; ");

  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      { timeout: 10_000, windowsHide: true }
    );

    const trimmed = stdout.trim();
    if (!trimmed) return [];
    const parsed = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];

    return list
      .filter((p) => typeof p?.Name === "string" && p.Name.trim().length > 0)
      .map((p) => ({
        name: String(p.Name).trim(),
        is_default: Boolean(p.Default),
        ...mapWinPrinterHealth(p),
        raw: `PrinterStatus=${p.PrinterStatus} PrinterState=${p.PrinterState ?? "n/a"}`,
      }));
  } catch (err) {
    console.warn("[windows-spooler] printer discovery failed:", err instanceof Error ? err.message : err);
    return [];
  }
}

export async function sendRawToWindowsPrinter(printerName, bytes, docName = "HRestroSewa KOT") {
  if (process.platform !== "win32") {
    throw new Error("Windows spooler driver is only available on Windows.");
  }

  const tmpFile = path.join(
    os.tmpdir(),
    `hrestrosewa-kot-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`
  );
  fs.writeFileSync(tmpFile, bytes);

  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }

  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

  [DllImport("winspool.drv", EntryPoint = "ClosePrinter", SetLastError = true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

  [DllImport("winspool.drv", EntryPoint = "EndDocPrinter", SetLastError = true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", EntryPoint = "StartPagePrinter", SetLastError = true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", EntryPoint = "EndPagePrinter", SetLastError = true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);

  [DllImport("winspool.drv", EntryPoint = "WritePrinter", SetLastError = true)]
  public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  public static void SendFile(string printerName, string filePath, string docName) {
    byte[] data = File.ReadAllBytes(filePath);
    IntPtr hPrinter = IntPtr.Zero;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
      throw new Exception("OpenPrinter failed for '" + printerName + "' (Win32 error " + Marshal.GetLastWin32Error() + ")");
    }
    try {
      DOCINFOA di = new DOCINFOA();
      di.pDocName = docName;
      di.pDataType = "RAW";
      if (!StartDocPrinter(hPrinter, 1, di)) {
        throw new Exception("StartDocPrinter failed (Win32 error " + Marshal.GetLastWin32Error() + ")");
      }
      try {
        if (!StartPagePrinter(hPrinter)) {
          throw new Exception("StartPagePrinter failed (Win32 error " + Marshal.GetLastWin32Error() + ")");
        }
        try {
          IntPtr unmanaged = Marshal.AllocCoTaskMem(data.Length);
          try {
            Marshal.Copy(data, 0, unmanaged, data.Length);
            int written = 0;
            if (!WritePrinter(hPrinter, unmanaged, data.Length, out written) || written != data.Length) {
              throw new Exception("WritePrinter failed (Win32 error " + Marshal.GetLastWin32Error() + ")");
            }
          } finally {
            Marshal.FreeCoTaskMem(unmanaged);
          }
        } finally {
          EndPagePrinter(hPrinter);
        }
      } finally {
        EndDocPrinter(hPrinter);
      }
    } finally {
      ClosePrinter(hPrinter);
    }
  }
}
"@
[RawPrinterHelper]::SendFile($env:HRS_PRINTER_NAME, $env:HRS_RAW_FILE, $env:HRS_DOC_NAME)
`;

  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript],
      {
        timeout: 15_000,
        windowsHide: true,
        env: {
          ...process.env,
          HRS_PRINTER_NAME: printerName,
          HRS_RAW_FILE: tmpFile,
          HRS_DOC_NAME: docName,
        },
      }
    );
  } catch (err) {
    const stderr = err?.stderr?.trim?.();
    const message = stderr || (err instanceof Error ? err.message : String(err));
    throw new Error(`Windows spooler error: ${message}`);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}
