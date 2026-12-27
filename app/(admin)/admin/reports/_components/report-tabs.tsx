import Link from "next/link";

const TABS = [
  { key: "guest", label: "Guest reports", href: "/admin/reports" },
  { key: "ots", label: "OTs", href: "/admin/reports/ots" },
] as const;

export function ReportTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return (
    <nav className="flex gap-6 mb-5 border-b" style={{ borderColor: "var(--color-hairline)" }}>
      {TABS.map((t) => {
        const on = t.key === active;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "page" : undefined}
            className="text-sm pb-2.5 -mb-px"
            style={{
              color: on ? "var(--color-ink)" : "var(--color-ink-mute)",
              fontWeight: on ? 500 : 400,
              borderBottom: `2px solid ${on ? "var(--color-primary)" : "transparent"}`,
            }}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
