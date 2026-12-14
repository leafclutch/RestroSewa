"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, MapPin, Phone, RotateCcw, User, Inbox } from "lucide-react";
import { setGuestReportStatus, type GuestReportRow, type GuestReportStatus } from "@/app/actions/guest-reports";
import { formatDateTime } from "@/lib/format-time";

export function ReportsClient({ tab, rows }: { tab: GuestReportStatus; rows: GuestReportRow[] }) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function change(id: string, status: GuestReportStatus) {
    if (pendingId) return;
    setPendingId(id);
    setError(null);
    startTransition(async () => {
      const res = await setGuestReportStatus(id, status);
      if (res.error) setError(res.error);
      router.refresh();
      setPendingId(null);
    });
  }

  const tabs: { key: GuestReportStatus; label: string }[] = [
    { key: "new", label: "New" },
    { key: "resolved", label: "Resolved" },
  ];

  return (
    <div className="max-w-3xl">
      <div className="inline-flex rounded-lg p-1 mb-5" style={{ background: "var(--color-canvas)", border: "1px solid var(--color-hairline)" }}>
        {tabs.map((t) => {
          const active = t.key === tab;
          return (
            <Link
              key={t.key}
              href={t.key === "new" ? "/admin/reports" : "/admin/reports?tab=resolved"}
              className="px-4 py-1.5 rounded-md text-sm transition-colors"
              style={{
                background: active ? "var(--color-primary)" : "transparent",
                color: active ? "#fff" : "var(--color-ink-mute)",
                fontWeight: active ? 500 : 400,
              }}
            >
              {t.label}
            </Link>
          );
        })}
      </div>

      {error && (
        <p className="text-sm mb-4" style={{ color: "var(--color-ruby)" }}>
          {error}
        </p>
      )}

      {rows.length === 0 ? (
        <div
          className="rounded-xl border px-6 py-12 flex flex-col items-center text-center gap-2"
          style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
        >
          <Inbox size={28} style={{ color: "var(--color-ink-mute)" }} />
          <p className="text-sm" style={{ color: "var(--color-ink)" }}>
            {tab === "new" ? "No new reports" : "No resolved reports yet"}
          </p>
          <p className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
            {tab === "new"
              ? "When a guest uses “Report a problem” on the QR menu, it shows up here."
              : "Reports you mark resolved are kept here."}
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li
              key={r.id}
              className="rounded-xl border px-4 py-4 md:px-5"
              style={{ background: "var(--color-canvas)", borderColor: "var(--color-hairline)" }}
            >
              <div className="flex items-center gap-2 flex-wrap mb-2">
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                  style={{ background: "var(--color-canvas-soft)", color: "var(--color-ink)" }}
                >
                  <MapPin size={12} /> {r.location_label}
                </span>
                <span className="text-xs tabular-nums" style={{ color: "var(--color-ink-mute)" }}>
                  {formatDateTime(r.created_at)}
                </span>
              </div>

              <p className="text-sm whitespace-pre-wrap break-words" style={{ color: "var(--color-ink)" }}>
                {r.message}
              </p>

              {(r.name || r.phone) && (
                <div className="flex items-center gap-4 flex-wrap mt-3 text-sm" style={{ color: "var(--color-ink-mute)" }}>
                  {r.name && (
                    <span className="inline-flex items-center gap-1.5">
                      <User size={14} /> {r.name}
                    </span>
                  )}
                  {r.phone && (
                    <a href={`tel:${r.phone.replace(/[^0-9+]/g, "")}`} className="inline-flex items-center gap-1.5" style={{ color: "var(--color-primary)" }}>
                      <Phone size={14} /> {r.phone}
                    </a>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 flex-wrap mt-4">
                <span className="text-xs" style={{ color: "var(--color-ink-mute)" }}>
                  {r.status === "resolved" && r.resolved_at
                    ? `Resolved ${formatDateTime(r.resolved_at)}${r.resolved_by_name ? ` by ${r.resolved_by_name}` : ""}`
                    : ""}
                </span>
                {r.status === "new" ? (
                  <button
                    type="button"
                    disabled={pendingId !== null}
                    onClick={() => change(r.id, "resolved")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-50"
                    style={{ background: "var(--color-primary)", color: "#fff" }}
                  >
                    <CheckCircle2 size={14} /> {pendingId === r.id ? "Saving…" : "Mark resolved"}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={pendingId !== null}
                    onClick={() => change(r.id, "new")}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm border disabled:opacity-50"
                    style={{ borderColor: "var(--color-hairline)", color: "var(--color-ink)" }}
                  >
                    <RotateCcw size={14} /> {pendingId === r.id ? "Saving…" : "Reopen"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
