"use client";

import { useState, useTransition } from "react";
import { Modal } from "@/app/(admin)/admin/_components/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrency } from "@/components/currency-provider";
import {
  applyForMembership,
  setMembershipStatus,
  updateMembership,
  updateMembershipSettings,
  type MembershipRow,
} from "@/app/actions/membership";

type Settings = { percent: number; autoAccept: boolean };

const STATUS_STYLE: Record<string, { color: string; bg: string; label: string }> = {
  pending: { color: "var(--color-warning)", bg: "var(--color-warning-bg)", label: "Pending" },
  active: { color: "var(--color-success)", bg: "var(--color-success-bg)", label: "Active" },
  suspended: { color: "var(--color-danger)", bg: "var(--color-danger-bg)", label: "Suspended" },
  rejected: { color: "var(--color-ink-mute)", bg: "var(--color-canvas-soft)", label: "Rejected" },
};

function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="text-sm rounded-md px-3 py-2"
      style={{ color: "var(--color-danger)", background: "var(--color-danger-bg)" }}
    >
      {message}
    </p>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function MembershipManager({
  rows,
  canManage,
  canEditSettings,
  settings,
}: {
  rows: MembershipRow[];
  canManage: boolean;
  canEditSettings: boolean;
  settings: Settings;
}) {
  const [tab, setTab] = useState<"requests" | "members">(
    rows.some((r) => r.status === "pending") ? "requests" : "members",
  );
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<MembershipRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, startAction] = useTransition();

  const pending = rows.filter((r) => r.status === "pending");
  const q = search.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");
  const members = rows
    .filter((r) => r.status !== "pending")
    .filter(
      (r) =>
        !q ||
        r.name.toLowerCase().includes(q) ||
        (qDigits !== "" && r.phone.replace(/\D/g, "").includes(qDigits)),
    );

  function decide(id: string, to: "active" | "rejected" | "suspended") {
    setError(null);
    setBusyId(id);
    startAction(async () => {
      try {
        const res = await setMembershipStatus(id, to);
        if (res && "error" in res) setError(res.error);
      } catch {
        setError("Could not update the member.");
      } finally {
        setBusyId(null);
      }
    });
  }

  const btn = (label: string, onClick: () => void, id: string, tone: "primary" | "plain" | "danger" = "plain") => (
    <button
      type="button"
      onClick={onClick}
      disabled={busyId === id}
      className="text-xs font-medium px-2.5 py-1 rounded-md border disabled:opacity-50"
      style={{
        color: tone === "primary" ? "#fff" : tone === "danger" ? "var(--color-danger)" : "var(--color-ink)",
        background: tone === "primary" ? "var(--color-primary)" : "var(--color-canvas)",
        borderColor: tone === "primary" ? "var(--color-primary)" : "var(--color-hairline)",
      }}
    >
      {label}
    </button>
  );

  const tabBtn = (key: "requests" | "members", label: string, badge = 0) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      className="px-3 py-1.5 text-sm rounded-lg inline-flex items-center gap-1.5"
      style={{
        color: tab === key ? "#fff" : "var(--color-ink-mute)",
        background: tab === key ? "var(--color-primary)" : "transparent",
        fontWeight: tab === key ? 400 : 300,
      }}
    >
      {label}
      {/* Waiting requests get the same red notification count as the sidebar link. */}
      {badge > 0 && (
        <span
          className="inline-flex items-center justify-center rounded-full text-[10px] font-semibold leading-none"
          style={{ background: "#e5484d", color: "#fff", minWidth: 18, height: 18, padding: "0 5px" }}
        >
          {badge > 9 ? "9+" : badge}
        </span>
      )}
    </button>
  );

  return (
    <div className="flex flex-col gap-5">
      {canEditSettings && <SettingsCard settings={settings} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1">
          {tabBtn("requests", "Requests", pending.length)}
          {tabBtn("members", "Members")}
        </div>
        {canManage && (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            Add member
          </Button>
        )}
      </div>

      <ErrorLine message={error} />

      {tab === "requests" ? (
        <div className="rounded-xl border overflow-x-auto" style={{ borderColor: "var(--color-hairline)", background: "var(--color-canvas)" }}>
          {pending.length === 0 ? (
            <p className="p-6 text-sm text-center" style={{ color: "var(--color-ink-mute)" }}>
              No pending requests.
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr style={{ color: "var(--color-ink-mute)" }} className="text-left text-xs uppercase tracking-wide">
                  <th className="px-4 py-2 font-normal">Name</th>
                  <th className="px-4 py-2 font-normal">Phone</th>
                  <th className="px-4 py-2 font-normal">Email</th>
                  <th className="px-4 py-2 font-normal">Applied</th>
                  {canManage && <th className="px-4 py-2" />}
                </tr>
              </thead>
              <tbody>
                {pending.map((r) => (
                  <tr key={r.id} className="border-t" style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink)" }}>
                    <td className="px-4 py-2.5">{r.name}</td>
                    <td className="px-4 py-2.5 tabular">{r.phone}</td>
                    <td className="px-4 py-2.5">{r.email}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(r.created_at)}</td>
                    {canManage && (
                      <td className="px-4 py-2.5">
                        <div className="flex justify-end gap-2">
                          {btn("Accept", () => decide(r.id, "active"), r.id, "primary")}
                          {btn("Reject", () => decide(r.id, "rejected"), r.id, "danger")}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Input
            type="search"
            placeholder="Search name or phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-xs"
          />
          <div className="rounded-xl border overflow-x-auto" style={{ borderColor: "var(--color-hairline)", background: "var(--color-canvas)" }}>
            {members.length === 0 ? (
              <p className="p-6 text-sm text-center" style={{ color: "var(--color-ink-mute)" }}>
                {q ? "No members match that search." : "No members yet."}
              </p>
            ) : (
              <MembersTable rows={members} canManage={canManage} onEdit={setEditing} onDecide={decide} btn={btn} />
            )}
          </div>
        </div>
      )}

      {adding && (
        <MemberDialog
          title="Add member"
          onClose={() => setAdding(false)}
          submit={(fd) => {
            fd.set("direct", "true");
            return applyForMembership(fd);
          }}
        />
      )}
      {editing && (
        <MemberDialog
          title="Edit member"
          member={editing}
          onClose={() => setEditing(null)}
          submit={(fd) => {
            fd.set("id", editing.id);
            return updateMembership(fd);
          }}
        />
      )}
    </div>
  );
}

function MembersTable({
  rows,
  canManage,
  onEdit,
  onDecide,
  btn,
}: {
  rows: MembershipRow[];
  canManage: boolean;
  onEdit: (r: MembershipRow) => void;
  onDecide: (id: string, to: "active" | "rejected" | "suspended") => void;
  btn: (label: string, onClick: () => void, id: string, tone?: "primary" | "plain" | "danger") => React.ReactNode;
}) {
  const cur = useCurrency();
  return (
    <table className="w-full text-sm">
      <thead>
        <tr style={{ color: "var(--color-ink-mute)" }} className="text-left text-xs uppercase tracking-wide">
          <th className="px-4 py-2 font-normal">Name</th>
          <th className="px-4 py-2 font-normal">Phone</th>
          <th className="px-4 py-2 font-normal">Email</th>
          <th className="px-4 py-2 font-normal">Status</th>
          <th className="px-4 py-2 font-normal">Joined</th>
          <th className="px-4 py-2 font-normal text-right">Visits</th>
          <th className="px-4 py-2 font-normal text-right">Total saved</th>
          {canManage && <th className="px-4 py-2" />}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const st = STATUS_STYLE[r.status] ?? STATUS_STYLE.rejected;
          return (
            <tr key={r.id} className="border-t" style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink)" }}>
              <td className="px-4 py-2.5">{r.name}</td>
              <td className="px-4 py-2.5 tabular">{r.phone}</td>
              <td className="px-4 py-2.5">{r.email}</td>
              <td className="px-4 py-2.5">
                <span className="text-xs px-2 py-0.5 rounded-full" style={{ color: st.color, background: st.bg }}>
                  {st.label}
                </span>
              </td>
              <td className="px-4 py-2.5 whitespace-nowrap">{fmtDate(r.created_at)}</td>
              <td className="px-4 py-2.5 text-right tabular">{r.visits}</td>
              <td className="px-4 py-2.5 text-right tabular">{cur.money2(r.total_saved)}</td>
              {canManage && (
                <td className="px-4 py-2.5">
                  <div className="flex justify-end gap-2">
                    {btn("Edit", () => onEdit(r), r.id)}
                    {r.status === "active" && btn("Suspend", () => onDecide(r.id, "suspended"), r.id, "danger")}
                    {r.status === "suspended" && btn("Reactivate", () => onDecide(r.id, "active"), r.id)}
                    {r.status === "rejected" && btn("Accept", () => onDecide(r.id, "active"), r.id, "primary")}
                  </div>
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function SettingsCard({ settings }: { settings: Settings }) {
  const [percent, setPercent] = useState(String(settings.percent));
  const [auto, setAuto] = useState(settings.autoAccept);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, startSave] = useTransition();

  function save() {
    setError(null);
    setSaved(false);
    const fd = new FormData();
    fd.set("percent", percent);
    fd.set("auto_accept", auto ? "true" : "false");
    startSave(async () => {
      try {
        const res = await updateMembershipSettings(fd);
        if (res && "error" in res) setError(res.error);
        else setSaved(true);
      } catch {
        setError("Could not save the settings.");
      }
    });
  }

  const seg = (value: boolean, label: string) => (
    <button
      type="button"
      onClick={() => {
        setAuto(value);
        setSaved(false);
      }}
      className="px-3 py-1.5 text-sm"
      style={{
        color: auto === value ? "#fff" : "var(--color-ink-mute)",
        background: auto === value ? "var(--color-primary)" : "var(--color-canvas)",
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="rounded-xl border p-4 flex flex-col gap-3" style={{ borderColor: "var(--color-hairline)", background: "var(--color-canvas)" }}>
      <h2 className="text-base" style={{ color: "var(--color-ink)", fontWeight: 400 }}>
        Settings
      </h2>
      <div className="flex flex-wrap items-end gap-6">
        <label className="flex flex-col gap-1">
          <span className="text-sm" style={{ color: "var(--color-ink-mute)" }}>Member discount (%)</span>
          <Input
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="any"
            value={percent}
            onChange={(e) => {
              setPercent(e.target.value);
              setSaved(false);
            }}
            className="w-28"
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-sm" style={{ color: "var(--color-ink-mute)" }}>New applications</span>
          <div className="inline-flex rounded-lg border overflow-hidden" style={{ borderColor: "var(--color-hairline)" }}>
            {seg(false, "Manual accept")}
            {seg(true, "Auto accept")}
          </div>
        </div>
        <Button type="button" size="sm" onClick={save} disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
        {saved && (
          <span className="text-sm" style={{ color: "var(--color-success)" }}>Saved</span>
        )}
      </div>
      <ErrorLine message={error} />
    </div>
  );
}

function MemberDialog({
  title,
  member,
  onClose,
  submit,
}: {
  title: string;
  member?: MembershipRow;
  onClose: () => void;
  submit: (fd: FormData) => Promise<{ error: string } | { status: string; id: string } | null>;
}) {
  const [fields, setFields] = useState({
    name: member?.name ?? "",
    phone: member?.phone ?? "",
    email: member?.email ?? "",
    address: member?.address ?? "",
    date_of_birth: member?.date_of_birth ?? "",
    notes: member?.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  function set(key: keyof typeof fields, value: string) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    startSave(async () => {
      try {
        const res = await submit(fd);
        if (res && "error" in res) {
          setError(res.error);
          return;
        }
        onClose();
      } catch {
        setError("Could not save the member.");
      }
    });
  }

  const field = (key: keyof typeof fields, label: string, opts: { required?: boolean; type?: string } = {}) => (
    <label className="flex flex-col gap-1">
      <span className="text-sm" style={{ color: "var(--color-ink-mute)" }}>
        {label}
        {opts.required && <span style={{ color: "var(--color-danger)" }}> *</span>}
      </span>
      <Input
        type={opts.type ?? "text"}
        value={fields[key]}
        onChange={(e) => set(key, e.target.value)}
        autoComplete="off"
      />
    </label>
  );

  return (
    <Modal open onClose={onClose} title={title}>
      <form onSubmit={onSubmit} className="flex flex-col gap-3">
        {field("name", "Name", { required: true })}
        {field("phone", "Phone", { required: true, type: "tel" })}
        {field("email", "Email", { required: true, type: "email" })}
        {field("address", "Address")}
        {field("date_of_birth", "Date of birth", { type: "date" })}
        <label className="flex flex-col gap-1">
          <span className="text-sm" style={{ color: "var(--color-ink-mute)" }}>Notes</span>
          <textarea
            rows={2}
            value={fields.notes}
            onChange={(e) => set("notes", e.target.value)}
            className="w-full rounded-sm border border-hairline-input bg-canvas px-3 py-2 text-[15px] font-light"
            style={{ color: "var(--color-ink)" }}
          />
        </label>
        <ErrorLine message={error} />
        <div className="flex gap-2 pt-1">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" className="flex-1" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
