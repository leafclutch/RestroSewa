import { requireRestaurantAdmin } from "@/lib/auth/guards";
import { listGuestReports, type GuestReportStatus } from "@/app/actions/guest-reports";
import { RealtimeRefresh } from "@/components/realtime-refresh";
import { ReportTabs } from "./_components/report-tabs";
import { ReportsClient } from "./_components/reports-client";

// Guest "Report a problem" inbox. Admins only — the guard redirects anyone else.
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  await requireRestaurantAdmin();
  const tab: GuestReportStatus = (await searchParams).tab === "resolved" ? "resolved" : "new";
  const rows = await listGuestReports(tab);

  return (
    <div className="p-4 md:p-8">
      {/* Live: a guest's new report appears here without a reload. */}
      <RealtimeRefresh topics={["reports"]} />
      <h1
        className="text-2xl mb-4"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        Reports
      </h1>
      <ReportTabs active="guest" />
      <p className="text-sm mb-6" style={{ color: "var(--color-ink-mute)" }}>
        Problems guests reported from the QR menu. Mark each one resolved once it&rsquo;s handled.
      </p>

      <ReportsClient tab={tab} rows={rows} />
    </div>
  );
}
