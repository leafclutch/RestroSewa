"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { BadgeCheck, Lock, UserPlus, X } from "lucide-react";
import { Modal } from "@/app/(admin)/admin/_components/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useCurrency } from "@/components/currency-provider";
import { applyForMembership, lookupMembership } from "@/app/actions/membership";
import { membershipDiscount } from "@/lib/membership";

export type AppliedMember = { id: string; name: string; percent: number };

/** What the last lookup said, as shown under the phone field. */
type Lookup =
  | { kind: "pending" }
  | { kind: "suspended" }
  | { kind: "rejected"; phone: string }
  | { kind: "notFound"; phone: string }
  | { kind: "error"; message: string };

/**
 * Member lookup at the till: a phone number in, a member discount out. Shared by the
 * table / walk-in checkout (session-client.tsx) and the room checkout (folio-client.tsx).
 *
 * The parent owns the applied member (`applied` + `onApplied`) and works out the discount
 * from it; this widget only finds the member. The server re-verifies everything on close.
 *
 * DELIBERATELY NO <form> IN HERE. The widget sits inside the checkout's own <form>: a
 * nested form is invalid HTML, and React bubbles a portaled form's `submit` up the
 * component tree into the checkout's onSubmit — which would close the bill. So every
 * button is `type="button"`, Enter is caught on each field, and the inputs carry no
 * `name`, so nothing here leaks into the checkout's FormData.
 */
export function MembershipCheckout({
  base,
  onApplied,
  applied = null,
  disabled = false,
  disabledReason,
}: {
  /** What the member % is taken of — the order total (table/walk-in) or food & drinks (room). */
  base: number;
  onApplied(m: AppliedMember | null): void;
  /** The member currently applied by the parent, so a remounted widget shows it. */
  applied?: AppliedMember | null;
  /** Lookups off — e.g. no discount PIN configured. */
  disabled?: boolean;
  /** Shown with a lock when `disabled`. */
  disabledReason?: string;
}) {
  const cur = useCurrency();
  const [phone, setPhone] = useState("");
  const [result, setResult] = useState<Lookup | null>(null);
  const [looking, startLookup] = useTransition();
  const [applyOpen, setApplyOpen] = useState(false);
  // Only the newest lookup may write its answer — an older, slower one must not overwrite it.
  const seq = useRef(0);

  async function runLookup(raw: string) {
    const mine = ++seq.current;
    const res = await lookupMembership(raw);
    if (mine !== seq.current) return;
    if ("error" in res) {
      setResult({ kind: "error", message: res.error });
      return;
    }
    if ("notFound" in res) {
      setResult({ kind: "notFound", phone: raw });
      return;
    }
    if (res.status === "active") {
      setResult(null);
      onApplied({ id: res.id, name: res.name, percent: res.percent });
      return;
    }
    // pending / suspended / rejected — no discount on this bill.
    if (res.status === "rejected") setResult({ kind: "rejected", phone: raw });
    else setResult({ kind: res.status });
  }

  function lookup() {
    const raw = phone.trim();
    if (!raw || disabled) return;
    startLookup(async () => {
      try {
        await runLookup(raw);
      } catch {
        setResult({ kind: "error", message: "Could not look up the member." });
      }
    });
  }

  function remove() {
    seq.current++;
    setResult(null);
    onApplied(null);
  }

  if (applied) {
    const amount = membershipDiscount(base, applied.percent);
    return (
      <div
        className="flex items-center gap-2.5 rounded-lg border px-3 py-2"
        style={{ borderColor: "color-mix(in srgb, var(--color-success) 27%, transparent)", background: "var(--color-success-bg)" }}
      >
        <BadgeCheck size={16} className="shrink-0" style={{ color: "var(--color-success)" }} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium truncate" style={{ color: "var(--color-ink)" }}>{applied.name}</p>
          <p className="text-xs tabular" style={{ color: "var(--color-success)" }}>
            {applied.percent}% member discount · − {cur.money2(amount)}
          </p>
        </div>
        <button
          type="button"
          onClick={remove}
          className="text-xs font-medium px-2 py-1 rounded-md inline-flex items-center gap-1"
          style={{ color: "var(--color-ink-mute)", background: "var(--color-canvas)" }}
        >
          <X size={12} /> Remove
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="membership_phone" className="text-sm shrink-0" style={{ color: "var(--color-ink-mute)" }}>
          Member
        </label>
        <div className="flex items-center gap-2">
          <Input
            id="membership_phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="Phone number"
            value={phone}
            disabled={disabled}
            onChange={(e) => {
              setPhone(e.target.value);
              if (result) setResult(null);
            }}
            onKeyDown={(e) => {
              // Enter would submit the checkout form around this widget — look up instead.
              if (e.key === "Enter") {
                e.preventDefault();
                lookup();
              }
            }}
            className="max-w-[150px] text-right"
          />
          <button
            type="button"
            onClick={lookup}
            disabled={disabled || looking || !phone.trim()}
            className="h-9 px-3 rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
            style={{ background: "var(--color-primary)", color: "#fff" }}
          >
            {looking ? "…" : "Apply"}
          </button>
        </div>
      </div>

      {disabled && disabledReason && (
        <div className="flex items-start gap-2">
          <Lock size={13} className="mt-0.5 shrink-0" style={{ color: "var(--color-ink-mute)" }} />
          <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>{disabledReason}</p>
        </div>
      )}

      {result && !disabled && (
        <StatusLine
          result={result}
          onApplyClick={() => setApplyOpen(true)}
        />
      )}

      {applyOpen && (result?.kind === "notFound" || result?.kind === "rejected") && (
        <ApplyDialog
          phone={result.phone}
          onClose={() => setApplyOpen(false)}
          onSaved={(savedPhone) => {
            setApplyOpen(false);
            setPhone(savedPhone);
            // Re-read rather than trust the form: under Auto accept the new member is
            // active and applies now; under Manual accept it is pending and does not.
            startLookup(async () => {
              try {
                await runLookup(savedPhone);
              } catch {
                setResult({ kind: "error", message: "Could not look up the member." });
              }
            });
          }}
        />
      )}
    </div>
  );
}

function StatusLine({ result, onApplyClick }: { result: Lookup; onApplyClick: () => void }) {
  const mute = { color: "var(--color-ink-mute)" };
  const warn = { color: "var(--color-warning)" };
  switch (result.kind) {
    case "pending":
      return <p className="text-xs text-right" style={warn}>Membership pending approval</p>;
    case "suspended":
      return <p className="text-xs text-right" style={warn}>Membership suspended</p>;
    case "rejected":
      return (
        <div className="flex items-center justify-end gap-2">
          <p className="text-xs" style={warn}>Membership not active</p>
          <ApplyButton onClick={onApplyClick} />
        </div>
      );
    case "error":
      return <p className="text-xs text-right" style={{ color: "var(--color-ruby)" }}>{result.message}</p>;
    case "notFound":
      return (
        <div className="flex items-center justify-end gap-2">
          <p className="text-xs" style={mute}>Not a member</p>
          <ApplyButton onClick={onApplyClick} />
        </div>
      );
  }
}

function ApplyButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs font-medium px-2 py-1 rounded-md inline-flex items-center gap-1 border"
      style={{ color: "var(--color-primary)", borderColor: "var(--color-primary)", background: "var(--color-canvas)" }}
    >
      <UserPlus size={12} /> Apply membership
    </button>
  );
}

function ApplyDialog({
  phone,
  onClose,
  onSaved,
}: {
  phone: string;
  onClose: () => void;
  onSaved: (phone: string) => void;
}) {
  // createPortal needs a document, which does not exist during SSR. Portaled so the
  // dialog escapes the checkout popup's box (and any transformed ancestor).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [fields, setFields] = useState({
    name: "",
    phone,
    email: "",
    address: "",
    date_of_birth: "",
    notes: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  function set<K extends keyof typeof fields>(key: K, value: string) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  function save() {
    if (saving) return;
    setError(null);
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    startSave(async () => {
      try {
        const res = await applyForMembership(fd);
        if ("error" in res) {
          setError(res.error);
          return;
        }
        onSaved(fields.phone);
      } catch {
        setError("Could not save the application.");
      }
    });
  }

  // Enter in a field must not reach the checkout form; it saves the application instead.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement)) {
      e.preventDefault();
      save();
    }
  };

  const field = (
    key: keyof typeof fields,
    label: string,
    opts: { required?: boolean; type?: string } = {},
  ) => (
    <label className="flex flex-col gap-1">
      <span className="text-sm" style={{ color: "var(--color-ink-mute)" }}>
        {label}
        {opts.required && <span style={{ color: "var(--color-ruby)" }}> *</span>}
      </span>
      <Input
        type={opts.type ?? "text"}
        value={fields[key]}
        onChange={(e) => set(key, e.target.value)}
        onKeyDown={onKeyDown}
        autoComplete="off"
      />
    </label>
  );

  if (!mounted) return null;
  return createPortal(
    <Modal open onClose={onClose} title="Apply membership" subtitle="The customer joins this restaurant's membership.">
      <div className="flex flex-col gap-3">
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

        {error && (
          <p className="text-sm rounded-md px-3 py-2" style={{ color: "var(--color-ruby)", background: "var(--color-danger-bg)" }}>
            {error}
          </p>
        )}

        <div className="flex gap-2 pt-1">
          <Button type="button" variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" variant="primary" className="flex-1" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Submit"}
          </Button>
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
