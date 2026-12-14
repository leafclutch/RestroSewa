import { requireRestaurantAdmin } from "@/lib/auth/guards";
import {
  getBillingSettings,
  getBusinessDaySettings,
  getCurrencySetting,
  getReviewLinkSetting,
  getDailySummarySettings,
  getReportHistory,
  getWorkstationNumbering,
} from "@/app/actions/settings";
import { getSecurityPinStatus, getSecurityAuditLog } from "@/app/actions/security";
import { SettingsClient } from "./_components/settings-client";
import { WorkstationNumberingClient } from "./_components/workstation-numbering-client";
import { DiscountPinClient } from "./_components/discount-pin-client";
import { SecurityPinClient } from "./_components/security-pin-client";
import { SecurityActivityClient } from "./_components/security-activity-client";
import { BusinessDayClient } from "./_components/business-day-client";
import { DailySummaryClient } from "./_components/daily-summary-client";
import { CurrencyClient } from "./_components/currency-client";
import { ReviewLinkClient } from "./_components/review-link-client";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export default async function SettingsPage() {
  // Billing settings are the owner's call — staff (even with permissions) don't set them.
  await requireRestaurantAdmin();
  const [settings, workstations, businessDay, currency, reviewUrl, dailySummary, reportHistory, securityPin, securityLog] =
    await Promise.all([
      getBillingSettings(),
      getWorkstationNumbering(),
      getBusinessDaySettings(),
      getCurrencySetting(),
      getReviewLinkSetting(),
      getDailySummarySettings(),
      getReportHistory(),
      getSecurityPinStatus(),
      getSecurityAuditLog(),
    ]);

  return (
    <div className="p-4 md:p-8">
      {/* Live: another device's change re-renders this page in place. */}
      <RealtimeRefresh topics={["workstations"]} />
      <h1
        className="text-2xl mb-1"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        Settings
      </h1>
      <p className="text-sm mb-8" style={{ color: "var(--color-ink-mute)" }}>
        When your business day ends, the currency amounts are shown in, billing details that print on every bill — your PAN number,
        how bills are numbered, each workstation&apos;s ticket numbering, and who may discount a
        bill.
      </p>

      <div className="flex flex-col gap-8">
        {/* First: it decides what every date on every other screen means. */}
        <BusinessDayClient state={businessDay} />
        <CurrencyClient currency={currency} />
        <ReviewLinkClient url={reviewUrl} />
        <SettingsClient settings={settings} />
        <DiscountPinClient pinSet={settings.discountPinSet} />
        <SecurityPinClient pinSet={securityPin.securityPinSet} />
        <SecurityActivityClient rows={securityLog} />
        <DailySummaryClient config={dailySummary} history={reportHistory} />
        <WorkstationNumberingClient workstations={workstations} />
      </div>
    </div>
  );
}
