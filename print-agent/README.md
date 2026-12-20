# HRestroSewa Local Print Agent

**100% standalone** lightweight background service for Windows 10/11 POS computers. You can zip and copy this `print-agent/` folder by itself onto any restaurant's Windows computer — zero `npm install` and zero external dependencies required (works on Node.js 18, 20, 22, or 24).

Supports:
- **USB thermal printers** installed in Windows (`os_spooler` — sends raw ESC/POS bytes via `winspool.drv`, zero browser popups)
- **Network LAN thermal printers** (`network_escpos` — raw TCP port `9100` ESC/POS)

## Quick Client Setup (Windows 10/11 — Recommended)

1. Ensure the restaurant has **Automatic KOT printing enabled** in Superadmin.
2. In HRestroSewa Admin → **Workstations & Printing** → **Auto-Print & Printers**:
   - Click **Add Computer** (e.g. `Cashier Counter PC`) and copy the 10-minute code (`HRS-XXXX-XXXX`).
3. Copy this `print-agent` folder to a permanent location on the restaurant PC (for example `C:\HRestroSewa\print-agent`).
4. **Double-click `setup-windows.bat`** (click **Yes** on the Administrator prompt):
   - Press Enter for `https://hrestrosewa.leafclutch.com.np`
   - Paste the pairing code (`HRS-XXXX-XXXX`)
   - The wizard automatically pairs the PC, detects all installed Windows printers, and installs a Windows background service that starts on boot (even before login).
5. Back in HRestroSewa → **Workstations & Printing** → **Auto-Print & Printers**:
   - Confirm the computer shows **Online**.
   - Click **Add Printer** → select the detected thermal printer (or enter LAN `IP:9100`), choose `80mm` or `58mm`, and click **Test Print**.
   - Configure Kitchen / Bar routing (or mark a **Default printer**) and enable **Automatic Mobile-Triggered KOT Printing**.

## Manual CLI Commands

```powershell
# Pair manually
node src/index.mjs pair --server https://hrestrosewa.leafclutch.com.np --code HRS-XXXX-XXXX

# Run in foreground (for debugging)
node src/index.mjs run

# Dry-run without a physical printer (writes formatted tickets to ./print-output/)
node src/index.mjs run --dry-run

# List all installed Windows printers
node src/index.mjs list-printers

# Print a direct local test slip
node src/index.mjs test-print --driver os_spooler --target "POS-80" --width 80

# Uninstall background service (run PowerShell as Administrator)
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall-windows-service.ps1
```
