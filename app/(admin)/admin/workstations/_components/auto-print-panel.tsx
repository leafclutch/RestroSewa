"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  createPrintAgent,
  regenerateAgentPairingCode,
  revokePrintAgent,
  deletePrintAgent,
  savePrinter,
  deletePrinter,
  saveWorkstationPrinterRoutes,
  sendTestPrint,
  updateAutoPrintSettings,
  retryPrintJob,
  cancelPrintJob,
  type AutoPrintSettings,
  type PrintAgentRow,
  type PrinterRow,
  type PrintJobRow,
  type PrintingAdminData,
  type WorkstationPrinterRoute,
} from "@/app/actions/printers";
import type { WorkstationRow } from "@/app/actions/workstations";
import { ticketCodeOf } from "@/lib/workstations/ticket-code";
import {
  isRetryableJobStatus,
  resolvePayloadNumberLine,
  type PrintDriverType,
  type PrintJobStatus,
} from "@/lib/printing/ticket-payload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Check,
  Copy,
  Download,
  KeyRound,
  Laptop,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldOff,
  Star,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";

const STATUS_BADGE: Record<
  PrintJobStatus,
  { label: string; color: string; bg: string }
> = {
  pending: { label: "Pending", color: "#b45309", bg: "rgba(245, 158, 11, 0.12)" },
  processing: { label: "Printing", color: "#2563eb", bg: "rgba(59, 130, 246, 0.12)" },
  printed: { label: "Printed", color: "#15803d", bg: "rgba(34, 197, 94, 0.12)" },
  retry_required: { label: "Retrying", color: "#c2410c", bg: "rgba(249, 115, 22, 0.12)" },
  failed: { label: "Failed", color: "#dc2626", bg: "rgba(239, 68, 68, 0.12)" },
  expired: { label: "Expired", color: "#64748b", bg: "rgba(100, 116, 139, 0.14)" },
  cancelled: { label: "Cancelled", color: "#64748b", bg: "rgba(100, 116, 139, 0.14)" },
};

function formatTimeAgo(iso: string | null): string {
  if (!iso) return "Never";
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 15) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.round(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { dateStyle: "medium" });
}

// ── 1. Auto-Print Settings Card ──────────────────────────────────────────────

function AutoPrintSettingsCard({
  initial,
  canEdit,
}: {
  initial: AutoPrintSettings;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [settings, setSettings] = useState<AutoPrintSettings>(initial);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok?: string; err?: string } | null>(null);

  const save = (next: AutoPrintSettings) => {
    setSettings(next);
    setMsg(null);
    startTransition(async () => {
      const res = await updateAutoPrintSettings(next);
      if (res.error) setMsg({ err: res.error });
      else {
        setMsg({ ok: "Saved" });
        router.refresh();
      }
    });
  };

  return (
    <div
      className="rounded-xl border p-5 flex flex-col gap-4"
      style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
            Automatic Mobile-Triggered KOT Printing
          </p>
          <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
            When enabled, orders placed from any phone or computer automatically queue a KOT/BOT
            to the assigned thermal printer via your local Print Agent. Manual browser printing
            always stays available as a fallback.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 shrink-0 cursor-pointer">
          <input
            type="checkbox"
            className="w-4 h-4 accent-[color:var(--color-primary)]"
            checked={settings.autoPrintEnabled}
            disabled={!canEdit || pending}
            onChange={(e) => save({ ...settings, autoPrintEnabled: e.target.checked })}
          />
          <span className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>
            {settings.autoPrintEnabled ? "Enabled" : "Off"}
          </span>
        </label>
      </div>

      <div
        className="grid sm:grid-cols-3 gap-3 pt-3 border-t"
        style={{ borderColor: "var(--color-hairline)" }}
      >
        <label className="flex items-start gap-2.5 text-xs cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 w-4 h-4 accent-[color:var(--color-primary)]"
            checked={settings.autoPrintCustomerOrders}
            disabled={!canEdit || pending}
            onChange={(e) => save({ ...settings, autoPrintCustomerOrders: e.target.checked })}
          />
          <span>
            <span className="block font-medium" style={{ color: "var(--color-ink)" }}>
              Customer QR orders
            </span>
            <span style={{ color: "var(--color-ink-mute)" }}>
              Print automatically once table is active/approved
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2.5 text-xs cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5 w-4 h-4 accent-[color:var(--color-primary)]"
            checked={settings.autoPrintVoidTickets}
            disabled={!canEdit || pending}
            onChange={(e) => save({ ...settings, autoPrintVoidTickets: e.target.checked })}
          />
          <span>
            <span className="block font-medium" style={{ color: "var(--color-ink)" }}>
              Void / cancellation tickets
            </span>
            <span style={{ color: "var(--color-ink-mute)" }}>
              Print cancellation slips when ticketed items are cancelled
            </span>
          </span>
        </label>

        <div className="flex flex-col gap-1 text-xs">
          <span className="font-medium" style={{ color: "var(--color-ink)" }}>
            Offline job expiry (minutes)
          </span>
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={5}
              max={240}
              value={settings.printJobTtlMinutes}
              disabled={!canEdit || pending}
              onChange={(e) =>
                setSettings((s) => ({ ...s, printJobTtlMinutes: Number(e.target.value) || 30 }))
              }
              className="w-24 h-8 text-xs"
            />
            {canEdit && (
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => save(settings)}
                className="h-8 text-xs px-2.5"
              >
                Save TTL
              </Button>
            )}
          </div>
          <span style={{ color: "var(--color-ink-mute)" }}>
            Prevents old orders printing hours after a PC outage
          </span>
        </div>
      </div>

      {msg?.err && <p className="text-xs" style={{ color: "var(--color-ruby)" }}>{msg.err}</p>}
      {msg?.ok && <p className="text-xs" style={{ color: "var(--color-success)" }}>{msg.ok}</p>}
    </div>
  );
}

// ── 2. Print Computers (Local Agents) Card ───────────────────────────────────

function AgentsCard({
  agents,
  canEdit,
}: {
  agents: PrintAgentRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [newName, setNewName] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [pairingBanner, setPairingBanner] = useState<{
    agentName: string;
    code: string;
    expiresAt: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setError(null);
    const label = newName.trim();
    startTransition(async () => {
      const res = await createPrintAgent(label);
      if (res.error) {
        setError(res.error);
      } else if (res.pairingCode && res.expiresAt) {
        setNewName("");
        setPairingBanner({ agentName: label, code: res.pairingCode, expiresAt: res.expiresAt });
        router.refresh();
      }
    });
  };

  const handleRegenerate = (a: PrintAgentRow) => {
    setError(null);
    startTransition(async () => {
      const res = await regenerateAgentPairingCode(a.id);
      if (res.error) setError(res.error);
      else if (res.pairingCode && res.expiresAt) {
        setPairingBanner({ agentName: a.name, code: res.pairingCode, expiresAt: res.expiresAt });
        router.refresh();
      }
    });
  };

  const handleRevoke = (a: PrintAgentRow) => {
    if (!confirm(`Revoke "${a.name}"? That computer will immediately disconnect from auto-printing.`)) {
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await revokePrintAgent(a.id);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  };

  const handleDelete = (a: PrintAgentRow) => {
    if (
      !confirm(
        `Delete "${a.name}"? Any printers attached to this computer will also be removed.`
      )
    ) {
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await deletePrintAgent(a.id);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  };

  const copyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      className="rounded-xl border p-5 flex flex-col gap-4"
      style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium flex items-center gap-2" style={{ color: "var(--color-ink)" }}>
            <Laptop size={15} /> Print Computers (Local Print Agents)
          </p>
          <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
            Download the Windows Print Agent on the computer connected to your thermal printer(s),
            unzip it, and double-click <code className="font-mono">setup-windows.bat</code> with the
            10-minute pairing code below.
          </p>
        </div>
        {canEdit && (
          <a
            href="/api/print-agent/download"
            download="HRestroSewa-Print-Agent.zip"
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border shrink-0 transition-colors"
            style={{
              borderColor: "var(--color-primary)",
              color: "var(--color-primary)",
              background: "rgba(99, 102, 241, 0.06)",
            }}
          >
            <Download size={13} /> Download Windows Agent (.zip)
          </a>
        )}
      </div>

      {pairingBanner && (
        <div
          className="rounded-lg border p-4 flex flex-col gap-2"
          style={{
            borderColor: "var(--color-primary)",
            background: "rgba(99, 102, 241, 0.06)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>
              One-time pairing code for {pairingBanner.agentName}
            </span>
            <button
              type="button"
              onClick={() => setPairingBanner(null)}
              style={{ color: "var(--color-ink-mute)" }}
            >
              <X size={14} />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <code
              className="text-lg font-mono font-bold tracking-wider px-3 py-1.5 rounded-md border"
              style={{
                background: "var(--color-canvas)",
                borderColor: "var(--color-hairline)",
                color: "var(--color-ink)",
              }}
            >
              {pairingBanner.code}
            </code>
            <Button
              type="button"
              variant="secondary"
              onClick={() => copyCode(pairingBanner.code)}
              className="h-8 text-xs gap-1.5"
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? "Copied" : "Copy code"}
            </Button>
          </div>
          <p className="text-[11px]" style={{ color: "var(--color-ink-mute)" }}>
            Expires at {new Date(pairingBanner.expiresAt).toLocaleTimeString("en-IN", { timeStyle: "short" })}.
            On the printer computer: click{" "}
            <a
              href="/api/print-agent/download"
              download="HRestroSewa-Print-Agent.zip"
              className="underline font-medium"
              style={{ color: "var(--color-primary)" }}
            >
              Download Windows Agent (.zip)
            </a>
            , extract it, and double-click <code className="font-mono">setup-windows.bat</code> (requires Node.js).
          </p>
        </div>
      )}

      {agents.length === 0 ? (
        <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
          No print computers registered yet.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {agents.map((a) => {
            const revoked = a.revoked_at != null || !a.is_active;
            return (
              <div
                key={a.id}
                className="rounded-lg border px-3.5 py-3 flex flex-wrap items-center justify-between gap-3"
                style={{ borderColor: "var(--color-hairline)" }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                      {a.name}
                    </span>
                    {revoked ? (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full"
                        style={{ color: "#dc2626", background: "rgba(239,68,68,0.12)" }}
                      >
                        <ShieldOff size={10} /> Revoked
                      </span>
                    ) : a.is_online ? (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full"
                        style={{ color: "#15803d", background: "rgba(34,197,94,0.12)" }}
                      >
                        <Wifi size={10} /> Online
                      </span>
                    ) : a.is_paired ? (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full"
                        style={{ color: "#b45309", background: "rgba(245,158,11,0.12)" }}
                      >
                        <WifiOff size={10} /> Offline
                      </span>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full"
                        style={{ color: "#2563eb", background: "rgba(59,130,246,0.12)" }}
                      >
                        <KeyRound size={10} /> Awaiting pairing
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--color-ink-mute)" }}>
                    {a.hostname ? `${a.hostname}` : "Not connected yet"}
                    {a.agent_version ? ` · v${a.agent_version}` : ""}
                    {` · Last seen: ${formatTimeAgo(a.last_seen_at)}`}
                    {a.discovered_printers.length > 0
                      ? ` · ${a.discovered_printers.length} Windows printer${a.discovered_printers.length === 1 ? "" : "s"} detected`
                      : ""}
                  </p>
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pending}
                      onClick={() => handleRegenerate(a)}
                      className="h-7 text-xs px-2.5 gap-1"
                    >
                      <KeyRound size={12} /> {a.is_paired ? "Re-pair" : "New code"}
                    </Button>
                    {!revoked && a.is_paired && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => handleRevoke(a)}
                        className="h-7 text-xs px-2.5"
                      >
                        Revoke
                      </Button>
                    )}
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => handleDelete(a)}
                      className="p-1.5 rounded-md"
                      style={{ color: "var(--color-ink-mute)" }}
                      title="Delete print computer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {canEdit && (
        <form onSubmit={handleAdd} className="flex gap-2 pt-1">
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Computer name (e.g. Cashier Counter PC)"
            className="flex-1"
            required
          />
          <Button type="submit" variant="primary" disabled={pending} className="gap-1.5">
            <Plus size={14} /> Add Computer
          </Button>
        </form>
      )}

      {error && <p className="text-xs" style={{ color: "var(--color-ruby)" }}>{error}</p>}
    </div>
  );
}

// ── 3. Printers CRUD Card ────────────────────────────────────────────────────

function PrintersCard({
  agents,
  printers,
  canEdit,
}: {
  agents: PrintAgentRow[];
  printers: PrinterRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState<{
    id?: string;
    agent_id: string;
    name: string;
    driver_type: PrintDriverType;
    device_identifier: string;
    paper_width_mm: 58 | 80;
    copies: number;
    cut_paper: boolean;
    beep: boolean;
    is_default: boolean;
    is_active: boolean;
  }>({
    agent_id: agents[0]?.id ?? "",
    name: "",
    driver_type: "os_spooler",
    device_identifier: "",
    paper_width_mm: 80,
    copies: 1,
    cut_paper: true,
    beep: false,
    is_default: printers.length === 0,
    is_active: true,
  });

  const agentMap = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const selectedAgent = agentMap.get(form.agent_id);

  const openNew = () => {
    setError(null);
    setNotice(null);
    setForm({
      agent_id: agents[0]?.id ?? "",
      name: "",
      driver_type: "os_spooler",
      device_identifier: agents[0]?.discovered_printers[0]?.name ?? "",
      paper_width_mm: 80,
      copies: 1,
      cut_paper: true,
      beep: false,
      is_default: printers.length === 0,
      is_active: true,
    });
    setEditingId("new");
  };

  const openEdit = (p: PrinterRow) => {
    setError(null);
    setNotice(null);
    setForm({
      id: p.id,
      agent_id: p.agent_id,
      name: p.name,
      driver_type: p.driver_type,
      device_identifier: p.device_identifier,
      paper_width_mm: p.paper_width_mm,
      copies: p.copies,
      cut_paper: p.cut_paper,
      beep: p.beep,
      is_default: p.is_default,
      is_active: p.is_active,
    });
    setEditingId(p.id);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await savePrinter(form);
      if (res.error) setError(res.error);
      else {
        setEditingId(null);
        router.refresh();
      }
    });
  };

  const handleDelete = (p: PrinterRow) => {
    if (!confirm(`Delete printer "${p.name}"?`)) return;
    setError(null);
    startTransition(async () => {
      const res = await deletePrinter(p.id);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  };

  const handleTest = (p: PrinterRow) => {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await sendTestPrint(p.id);
      if (res.error) setError(res.error);
      else {
        setNotice(`Test print queued for "${p.name}". Check the printer or Print Queue tab.`);
        router.refresh();
      }
    });
  };

  return (
    <div
      className="rounded-xl border p-5 flex flex-col gap-4"
      style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium flex items-center gap-2" style={{ color: "var(--color-ink)" }}>
            <Printer size={15} /> Thermal Printers
          </p>
          <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
            Configure USB printers installed in Windows or LAN ESC/POS printers (port 9100).
          </p>
        </div>
        {canEdit && agents.length > 0 && editingId === null && (
          <Button type="button" variant="primary" onClick={openNew} className="h-8 text-xs gap-1">
            <Plus size={13} /> Add Printer
          </Button>
        )}
      </div>

      {agents.length === 0 && (
        <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
          Register a Print Computer above before adding printers.
        </p>
      )}

      {printers.length > 0 && (
        <div className="flex flex-col gap-2">
          {printers.map((p) => {
            const ag = agentMap.get(p.agent_id);
            const statusColor =
              p.last_status === "online"
                ? "#15803d"
                : p.last_status === "error" || p.last_status === "offline"
                ? "#dc2626"
                : "var(--color-ink-mute)";
            return (
              <div
                key={p.id}
                className="rounded-lg border px-3.5 py-3 flex flex-wrap items-center justify-between gap-3"
                style={{
                  borderColor: "var(--color-hairline)",
                  opacity: p.is_active ? 1 : 0.55,
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                      {p.name}
                    </span>
                    <span
                      className="text-[11px] px-1.5 py-0.5 rounded border"
                      style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink-mute)" }}
                    >
                      {p.paper_width_mm}mm
                    </span>
                    {p.is_default && (
                      <span
                        className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full"
                        style={{ color: "#4f46e5", background: "rgba(99,102,241,0.12)" }}
                      >
                        <Star size={10} /> Default
                      </span>
                    )}
                    <span className="text-[11px] capitalize" style={{ color: statusColor }}>
                      ● {p.last_status}
                    </span>
                  </div>
                  <p className="text-[11px] mt-1" style={{ color: "var(--color-ink-mute)" }}>
                    {p.driver_type === "network_escpos" ? "LAN TCP" : "Windows Spooler"}:{" "}
                    <code className="font-mono">{p.device_identifier}</code>
                    {ag ? ` · PC: ${ag.name}` : ""}
                    {p.copies > 1 ? ` · ${p.copies} copies` : ""}
                  </p>
                  {p.last_error && (
                    <p className="text-[11px] mt-0.5" style={{ color: "var(--color-ruby)" }}>
                      Last error: {p.last_error}
                    </p>
                  )}
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={pending || !p.is_active}
                      onClick={() => handleTest(p)}
                      className="h-7 text-xs px-2.5 gap-1"
                    >
                      <Send size={11} /> Test Print
                    </Button>
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="p-1.5 rounded-md"
                      style={{ color: "var(--color-ink-mute)" }}
                      title="Edit printer"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => handleDelete(p)}
                      className="p-1.5 rounded-md"
                      style={{ color: "var(--color-ink-mute)" }}
                      title="Delete printer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {canEdit && editingId !== null && (
        <form
          onSubmit={handleSave}
          className="rounded-lg border p-4 flex flex-col gap-3"
          style={{
            borderColor: "var(--color-primary)",
            background: "var(--color-canvas-soft)",
          }}
        >
          <p className="text-xs font-medium" style={{ color: "var(--color-ink)" }}>
            {editingId === "new" ? "Add Thermal Printer" : "Edit Thermal Printer"}
          </p>

          <div className="grid sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: "var(--color-ink-mute)" }}>Printer display name</span>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Kitchen Thermal 80mm"
                required
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: "var(--color-ink-mute)" }}>Connected Print Computer</span>
              <select
                value={form.agent_id}
                onChange={(e) => setForm((f) => ({ ...f, agent_id: e.target.value }))}
                className="h-9 rounded-md border px-2.5 text-sm"
                style={{
                  background: "var(--color-canvas)",
                  borderColor: "var(--color-hairline-input)",
                  color: "var(--color-ink)",
                }}
                required
              >
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.is_online ? "Online" : a.is_paired ? "Offline" : "Unpaired"})
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: "var(--color-ink-mute)" }}>Connection type</span>
              <select
                value={form.driver_type}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    driver_type: e.target.value === "network_escpos" ? "network_escpos" : "os_spooler",
                  }))
                }
                className="h-9 rounded-md border px-2.5 text-sm"
                style={{
                  background: "var(--color-canvas)",
                  borderColor: "var(--color-hairline-input)",
                  color: "var(--color-ink)",
                }}
              >
                <option value="os_spooler">Windows USB / OS Spooler</option>
                <option value="network_escpos">Network LAN ESC/POS (TCP 9100)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: "var(--color-ink-mute)" }}>
                {form.driver_type === "network_escpos"
                  ? "Printer IP & Port (e.g. 192.168.1.50:9100)"
                  : "Windows Printer Name"}
              </span>
              <Input
                value={form.device_identifier}
                onChange={(e) => setForm((f) => ({ ...f, device_identifier: e.target.value }))}
                placeholder={
                  form.driver_type === "network_escpos" ? "192.168.1.50:9100" : "e.g. XP-80C"
                }
                list="discovered-printers-list"
                required
              />
              {form.driver_type === "os_spooler" &&
                selectedAgent &&
                selectedAgent.discovered_printers.length > 0 && (
                  <datalist id="discovered-printers-list">
                    {selectedAgent.discovered_printers.map((dp) => (
                      <option key={dp.name} value={dp.name} />
                    ))}
                  </datalist>
                )}
            </label>
          </div>

          {form.driver_type === "os_spooler" &&
            selectedAgent &&
            selectedAgent.discovered_printers.length > 0 && (
              <div className="flex flex-wrap gap-1.5 items-center">
                <span className="text-[11px]" style={{ color: "var(--color-ink-mute)" }}>
                  Detected on {selectedAgent.name}:
                </span>
                {selectedAgent.discovered_printers.map((dp) => (
                  <button
                    key={dp.name}
                    type="button"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        device_identifier: dp.name,
                        name: f.name || dp.name,
                      }))
                    }
                    className="text-[11px] px-2 py-0.5 rounded-full border"
                    style={{
                      borderColor:
                        form.device_identifier === dp.name
                          ? "var(--color-primary)"
                          : "var(--color-hairline)",
                      color: "var(--color-ink)",
                      background: "var(--color-canvas)",
                    }}
                  >
                    {dp.name}
                    {dp.is_default ? " (OS default)" : ""}
                  </button>
                ))}
              </div>
            )}

          <div className="grid sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: "var(--color-ink-mute)" }}>Paper size</span>
              <select
                value={form.paper_width_mm}
                onChange={(e) =>
                  setForm((f) => ({ ...f, paper_width_mm: Number(e.target.value) === 58 ? 58 : 80 }))
                }
                className="h-9 rounded-md border px-2.5 text-sm"
                style={{
                  background: "var(--color-canvas)",
                  borderColor: "var(--color-hairline-input)",
                  color: "var(--color-ink)",
                }}
              >
                <option value={80}>80 mm (standard)</option>
                <option value={58}>58 mm (compact)</option>
              </select>
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: "var(--color-ink-mute)" }}>Default copies</span>
              <select
                value={form.copies}
                onChange={(e) => setForm((f) => ({ ...f, copies: Number(e.target.value) || 1 }))}
                className="h-9 rounded-md border px-2.5 text-sm"
                style={{
                  background: "var(--color-canvas)",
                  borderColor: "var(--color-hairline-input)",
                  color: "var(--color-ink)",
                }}
              >
                <option value={1}>1 copy</option>
                <option value={2}>2 copies</option>
                <option value={3}>3 copies</option>
              </select>
            </label>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-4 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.cut_paper}
                  onChange={(e) => setForm((f) => ({ ...f, cut_paper: e.target.checked }))}
                />
                <span>Auto-cut</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.beep}
                  onChange={(e) => setForm((f) => ({ ...f, beep: e.target.checked }))}
                />
                <span>Beep</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_default}
                  onChange={(e) => setForm((f) => ({ ...f, is_default: e.target.checked }))}
                />
                <span>Default printer</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm((f) => ({ ...f, is_active: e.target.checked }))}
                />
                <span>Active</span>
              </label>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <Button type="submit" variant="primary" disabled={pending} className="h-8 text-xs">
              {pending ? "Saving…" : "Save Printer"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditingId(null)}
              className="h-8 text-xs"
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {notice && <p className="text-xs" style={{ color: "var(--color-success)" }}>{notice}</p>}
      {error && <p className="text-xs" style={{ color: "var(--color-ruby)" }}>{error}</p>}
    </div>
  );
}

// ── 4. Workstation -> Printer Routing Card ───────────────────────────────────

function WorkstationRoutingCard({
  workstations,
  printers,
  routes,
  canEdit,
}: {
  workstations: WorkstationRow[];
  printers: PrinterRow[];
  routes: WorkstationPrinterRoute[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [draft, setDraft] = useState<
    { printer_id: string; ticket_kind: "all" | "order" | "void"; copies: number }[]
  >([]);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const printerById = useMemo(() => new Map(printers.map((p) => [p.id, p])), [printers]);
  const defaultPrinter = useMemo(
    () => printers.find((p) => p.is_default && p.is_active) ?? null,
    [printers]
  );

  const openEdit = (wsId: string) => {
    setError(null);
    const current = routes
      .filter((r) => r.workstation_id === wsId && r.is_active)
      .map((r) => ({
        printer_id: r.printer_id,
        ticket_kind: r.ticket_kind,
        copies: r.copies,
      }));
    setDraft(current);
    setEditingWsId(wsId);
  };

  const togglePrinter = (printerId: string) => {
    setDraft((prev) => {
      const exists = prev.some((r) => r.printer_id === printerId);
      if (exists) return prev.filter((r) => r.printer_id !== printerId);
      const pr = printerById.get(printerId);
      return [...prev, { printer_id: printerId, ticket_kind: "all", copies: pr?.copies ?? 1 }];
    });
  };

  const handleSave = (wsId: string) => {
    setError(null);
    startTransition(async () => {
      const res = await saveWorkstationPrinterRoutes(wsId, draft);
      if (res.error) setError(res.error);
      else {
        setEditingWsId(null);
        router.refresh();
      }
    });
  };

  return (
    <div
      className="rounded-xl border p-5 flex flex-col gap-3"
      style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
    >
      <div>
        <p className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
          Workstation → Printer Routing (KOT / BOT)
        </p>
        <p className="text-xs mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
          Assign one or more thermal printers to each workstation. Unassigned workstations fall
          back to the Default Printer (if set), or stay on manual browser printing.
        </p>
      </div>

      {printers.length === 0 ? (
        <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
          Add at least one printer above to configure workstation routing.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {workstations.map((w) => {
            const wsRoutes = routes.filter((r) => r.workstation_id === w.id && r.is_active);
            const isEditing = editingWsId === w.id;
            return (
              <div
                key={w.id}
                className="rounded-lg border px-3.5 py-3 flex flex-col gap-2.5"
                style={{
                  borderColor: isEditing ? "var(--color-primary)" : "var(--color-hairline)",
                }}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ background: w.display_color ?? "#64748b" }}
                    />
                    <span className="text-sm font-medium truncate" style={{ color: "var(--color-ink)" }}>
                      {w.name}
                    </span>
                    <span
                      className="text-[11px] uppercase px-1.5 py-0.5 rounded border"
                      style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink-mute)" }}
                    >
                      {ticketCodeOf(w)}
                    </span>
                  </div>

                  {canEdit && !isEditing && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => openEdit(w.id)}
                      className="h-7 text-xs px-2.5"
                    >
                      Configure
                    </Button>
                  )}
                </div>

                {!isEditing ? (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {wsRoutes.length > 0 ? (
                      wsRoutes.map((r) => {
                        const pr = printerById.get(r.printer_id);
                        if (!pr) return null;
                        return (
                          <span
                            key={r.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border"
                            style={{
                              borderColor: "var(--color-hairline)",
                              background: "var(--color-canvas-soft)",
                              color: "var(--color-ink)",
                            }}
                          >
                            <Printer size={11} /> {pr.name} ({pr.paper_width_mm}mm)
                            {r.ticket_kind !== "all" ? ` · ${r.ticket_kind} only` : ""}
                            {r.copies > 1 ? ` · ×${r.copies}` : ""}
                          </span>
                        );
                      })
                    ) : defaultPrinter ? (
                      <span style={{ color: "var(--color-ink-mute)" }}>
                        Uses Default Printer: <strong style={{ color: "var(--color-ink)" }}>{defaultPrinter.name}</strong>
                      </span>
                    ) : (
                      <span style={{ color: "var(--color-ink-mute)" }}>
                        Manual browser print only (no printer routed)
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2 pt-1">
                    {printers.map((p) => {
                      const row = draft.find((d) => d.printer_id === p.id);
                      return (
                        <div
                          key={p.id}
                          className="flex flex-wrap items-center justify-between gap-2 text-xs rounded-md border px-2.5 py-2"
                          style={{ borderColor: "var(--color-hairline)" }}
                        >
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(row)}
                              onChange={() => togglePrinter(p.id)}
                            />
                            <span style={{ color: "var(--color-ink)" }}>
                              {p.name} ({p.paper_width_mm}mm)
                            </span>
                          </label>

                          {row && (
                            <div className="flex items-center gap-2">
                              <select
                                value={row.ticket_kind}
                                onChange={(e) => {
                                  const kind =
                                    e.target.value === "order" || e.target.value === "void"
                                      ? e.target.value
                                      : "all";
                                  setDraft((prev) =>
                                    prev.map((d) =>
                                      d.printer_id === p.id ? { ...d, ticket_kind: kind } : d
                                    )
                                  );
                                }}
                                className="h-7 rounded border px-1.5 text-xs"
                                style={{
                                  background: "var(--color-canvas)",
                                  borderColor: "var(--color-hairline-input)",
                                }}
                              >
                                <option value="all">KOT + Void</option>
                                <option value="order">KOT only</option>
                                <option value="void">Void only</option>
                              </select>
                              <select
                                value={row.copies}
                                onChange={(e) => {
                                  const copies = Number(e.target.value) || 1;
                                  setDraft((prev) =>
                                    prev.map((d) =>
                                      d.printer_id === p.id ? { ...d, copies } : d
                                    )
                                  );
                                }}
                                className="h-7 rounded border px-1.5 text-xs"
                                style={{
                                  background: "var(--color-canvas)",
                                  borderColor: "var(--color-hairline-input)",
                                }}
                              >
                                <option value={1}>1 copy</option>
                                <option value={2}>2 copies</option>
                                <option value={3}>3 copies</option>
                              </select>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        type="button"
                        variant="primary"
                        disabled={pending}
                        onClick={() => handleSave(w.id)}
                        className="h-7 text-xs px-3"
                      >
                        {pending ? "Saving…" : "Save Routing"}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setEditingWsId(null)}
                        className="h-7 text-xs px-3"
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {error && <p className="text-xs" style={{ color: "var(--color-ruby)" }}>{error}</p>}
    </div>
  );
}

// ── 5. Print Queue & History Panel ───────────────────────────────────────────

export function PrintQueuePanel({
  jobs,
  canRetry,
}: {
  jobs: PrintJobRow[];
  canRetry: boolean;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<"all" | "active" | "printed" | "failed">("all");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    if (filter === "active") {
      return jobs.filter((j) =>
        j.status === "pending" || j.status === "processing" || j.status === "retry_required"
      );
    }
    if (filter === "printed") return jobs.filter((j) => j.status === "printed");
    if (filter === "failed") {
      return jobs.filter((j) => j.status === "failed" || j.status === "expired");
    }
    return jobs;
  }, [jobs, filter]);

  const handleRetry = (jobId: string) => {
    setError(null);
    startTransition(async () => {
      const res = await retryPrintJob(jobId);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  };

  const handleCancel = (jobId: string) => {
    setError(null);
    startTransition(async () => {
      const res = await cancelPrintJob(jobId);
      if (res.error) setError(res.error);
      else router.refresh();
    });
  };

  const counts = useMemo(
    () => ({
      all: jobs.length,
      active: jobs.filter(
        (j) => j.status === "pending" || j.status === "processing" || j.status === "retry_required"
      ).length,
      printed: jobs.filter((j) => j.status === "printed").length,
      failed: jobs.filter((j) => j.status === "failed" || j.status === "expired").length,
    }),
    [jobs]
  );

  return (
    <div
      className="rounded-xl border p-5 flex flex-col gap-4"
      style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
            Print Queue & History
          </p>
          <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
            Recent automatic KOT, Void, Reprint, and Test print jobs (updates live).
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {(
            [
              ["all", `All (${counts.all})`],
              ["active", `In Queue (${counts.active})`],
              ["printed", `Printed (${counts.printed})`],
              ["failed", `Failed (${counts.failed})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className="text-xs px-2.5 py-1 rounded-lg border"
              style={{
                borderColor: filter === key ? "var(--color-primary)" : "var(--color-hairline)",
                color: filter === key ? "var(--color-primary)" : "var(--color-ink-mute)",
                background: filter === key ? "rgba(99,102,241,0.08)" : "transparent",
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => router.refresh()}
            className="p-1.5 rounded-lg border"
            style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink-mute)" }}
            title="Refresh queue"
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {error && <p className="text-xs" style={{ color: "var(--color-ruby)" }}>{error}</p>}

      {filtered.length === 0 ? (
        <p className="text-xs py-6 text-center" style={{ color: "var(--color-ink-mute)" }}>
          No print jobs in this view yet.
        </p>
      ) : (
        <div className="flex flex-col divide-y" style={{ borderColor: "var(--color-hairline)" }}>
          {filtered.map((j) => {
            const badge = STATUS_BADGE[j.status];
            const numLine = resolvePayloadNumberLine(j.payload);
            const canCancel =
              j.status === "pending" || j.status === "retry_required" || j.status === "failed";
            return (
              <div
                key={j.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3"
                style={{ borderColor: "var(--color-hairline)" }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium" style={{ color: "var(--color-ink)" }}>
                      {numLine.value}
                    </span>
                    <span
                      className="text-[11px] uppercase px-1.5 py-0.5 rounded border"
                      style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink-mute)" }}
                    >
                      {j.job_type}
                    </span>
                    <span
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full"
                      style={{ color: badge.color, background: badge.bg }}
                    >
                      {badge.label}
                    </span>
                    {j.payload?.location_label && (
                      <span className="text-xs" style={{ color: "var(--color-ink)" }}>
                        {j.payload.location_label}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] mt-0.5" style={{ color: "var(--color-ink-mute)" }}>
                    {j.workstation_name ? `${j.workstation_name} · ` : ""}
                    Printer: {j.printer_name ?? "Unassigned"}
                    {` · Attempts: ${j.attempts}/${j.max_attempts}`}
                    {` · ${new Date(j.created_at).toLocaleTimeString("en-IN", { timeStyle: "short" })}`}
                  </p>
                  {j.last_error && (
                    <p className="text-[11px] mt-0.5" style={{ color: "var(--color-ruby)" }}>
                      {j.last_error}
                    </p>
                  )}
                </div>

                {canRetry && (
                  <div className="flex items-center gap-1.5">
                    {isRetryableJobStatus(j.status) && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => handleRetry(j.id)}
                        className="h-7 text-xs px-2.5 gap-1"
                      >
                        <RotateCcw size={12} /> Retry
                      </Button>
                    )}
                    {canCancel && (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={pending}
                        onClick={() => handleCancel(j.id)}
                        className="h-7 text-xs px-2.5"
                      >
                        Cancel
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Combined Export for Workstations Page ────────────────────────────────────

export function AutoPrintConfigPanel({
  workstations,
  printingData,
  canEdit,
}: {
  workstations: WorkstationRow[];
  printingData: PrintingAdminData;
  canEdit: boolean;
}) {
  return (
    <div className="flex flex-col gap-5 max-w-3xl">
      <AutoPrintSettingsCard initial={printingData.settings} canEdit={canEdit} />
      <AgentsCard agents={printingData.agents} canEdit={canEdit} />
      <PrintersCard
        agents={printingData.agents}
        printers={printingData.printers}
        canEdit={canEdit}
      />
      <WorkstationRoutingCard
        workstations={workstations}
        printers={printingData.printers}
        routes={printingData.routes}
        canEdit={canEdit}
      />
    </div>
  );
}
