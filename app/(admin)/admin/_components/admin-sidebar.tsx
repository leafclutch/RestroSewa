"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useTransition } from "react";
import { logout } from "@/app/actions/auth";
import { currentPushEndpoint } from "@/lib/pwa/push-endpoint";
import {
  LayoutDashboard,
  BookOpen,
  LayoutGrid,
  DoorOpen,
  Zap,
  Users,
  Truck,
  ChartColumn,
  Package,
  ShoppingCart,
  Receipt,
  Wallet,
  IdCard,
  MessageSquareWarning,
  Settings,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { RestaurantLogo } from "@/components/branding/restaurant-logo";
import { PlatformWordmark, PoweredBy } from "@/components/branding/platform-logo";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

type NavItem = {
  label: string;
  href: string;
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  exact: boolean;
  /**
   * Which access lane unlocks this link, so nav and route guard stay in step:
   *   "stock"     — the Stock page (view_stock/manage_stock)
   *   "purchases" — the Purchases page (any stock right OR manage_purchases)
   *   "vendors"   — the Vendors page (any stock right OR manage_vendors)
   *   "itemSales" — the Item Sales report (view_item_sales)
   *   "expenses"  — the Extra Expenses page (manage_expenses OR view_finance)
   *   "finance"   — the Finance report (view_finance only)
   * Absent ⇒ always shown (the base nav).
   */
  needs?: "stock" | "purchases" | "vendors" | "itemSales" | "expenses" | "finance";
};

const NAV: NavItem[] = [
  { label: "Dashboard",    href: "/admin/dashboard",     icon: LayoutDashboard, exact: true },
  { label: "Menu",         href: "/admin/menu",           icon: BookOpen,        exact: false },
  { label: "Tables",       href: "/admin/tables",         icon: LayoutGrid,      exact: false },
  { label: "Membership",   href: "/admin/membership",     icon: IdCard,          exact: false },
  { label: "Reports",      href: "/admin/reports",        icon: MessageSquareWarning, exact: false },
  { label: "Rooms",        href: "/admin/rooms",          icon: DoorOpen,        exact: false },
  { label: "Workstations", href: "/admin/workstations",   icon: Zap,             exact: false },
  { label: "Staff",        href: "/admin/staff",          icon: Users,           exact: false },
];

// Stock & Finance. Shown only to staff permitted to see the module — and Finance
// is gated separately again, so a storekeeper never sees a link that would just
// bounce them (nav and route guard must agree).
const STOCK_NAV: NavItem[] = [
  // The Deduction Report is deliberately NOT here: it is reached by the "Deduction
  // report" button on the Stock page, next to where deductions are recorded.
  { label: "Stock",     href: "/admin/stock",     icon: Package,      exact: false, needs: "stock" },
  { label: "Purchases", href: "/admin/purchases", icon: ShoppingCart, exact: false, needs: "purchases" },
  { label: "Vendors",   href: "/admin/vendors",   icon: Truck,        exact: false, needs: "vendors" },
  // Units sold per menu item — straight after Vendors.
  { label: "Item Sales", href: "/admin/item-sales", icon: ChartColumn, exact: false, needs: "itemSales" },
  // Overheads: rent, electricity, water. Sits beside Purchases because both are
  // money going out, and immediately before Finance because that is where its
  // total lands.
  { label: "Extra Expenses", href: "/admin/expenses", icon: Receipt, exact: false, needs: "expenses" },
  { label: "Finance",   href: "/admin/finance",   icon: Wallet,       exact: false, needs: "finance" },
];

const stockNavFor = (
  canSeeStock: boolean,
  canSeePurchases: boolean,
  canSeeVendors: boolean,
  canSeeItemSales: boolean,
  canSeeExpenses: boolean,
  canSeeFinance: boolean
) =>
  STOCK_NAV.filter((i) =>
    i.needs === "finance"
      ? canSeeFinance
      : i.needs === "purchases"
      ? canSeePurchases
      : i.needs === "vendors"
      ? canSeeVendors
      : i.needs === "itemSales"
      ? canSeeItemSales
      : i.needs === "expenses"
      ? canSeeExpenses
      : canSeeStock
  );

// Owner-only: billing details (PAN, bill numbering) that print on every bill.
const SETTINGS_ITEM: NavItem = { label: "Settings", href: "/admin/settings", icon: Settings, exact: false };

const isActive = (pathname: string, item: NavItem) =>
  item.exact ? pathname === item.href : pathname.startsWith(item.href);

// `rail` is the tablet form: icons only, no labels. It's driven by Tailwind
// breakpoints rather than state, so there is no toggle to get out of sync — the
// same markup is a rail at md and a full sidebar at lg. In the drawer, where
// there is always room, labels always show.
/** Red count pill, notification style. "9+" past nine so it never outgrows the row. */
function CountBadge({ count, className = "" }: { count: number; className?: string }) {
  return (
    <span
      className={"items-center justify-center rounded-full text-[10px] font-semibold leading-none " + className}
      style={{ background: "#e5484d", color: "#fff", minWidth: 18, height: 18, padding: "0 5px" }}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}

function NavLink({
  item,
  pathname,
  rail = false,
  onNavigate,
  badge = 0,
}: {
  item: NavItem;
  pathname: string;
  rail?: boolean;
  onNavigate?: () => void;
  /** Items waiting on the user (e.g. pending membership requests). 0 = no badge. */
  badge?: number;
}) {
  const active = isActive(pathname, item);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      // The label is the accessible name at lg; on the rail the icon is alone, so
      // it needs one of its own or the link reads as empty to a screen reader.
      aria-label={badge > 0 ? `${item.label} (${badge} pending)` : item.label}
      title={rail ? item.label : undefined}
      className={
        "flex items-center gap-2.5 py-2 rounded-lg text-sm transition-colors " +
        (rail ? "justify-center lg:justify-start px-0 lg:px-3" : "px-3")
      }
      style={{
        color: active ? "#fff" : "rgba(255,255,255,0.5)",
        background: active ? "rgba(255,255,255,0.1)" : "transparent",
        fontWeight: active ? 400 : 300,
      }}
    >
      <span className="relative inline-flex">
        <Icon size={16} strokeWidth={1.75} />
        {/* On the icon-only rail the count rides on the icon itself. */}
        {badge > 0 && rail && (
          <CountBadge count={badge} className="lg:hidden absolute -top-2 -right-2.5 inline-flex" />
        )}
      </span>
      <span className={rail ? "hidden lg:inline" : undefined}>{item.label}</span>
      {badge > 0 && <CountBadge count={badge} className={"ml-auto " + (rail ? "hidden lg:inline-flex" : "inline-flex")} />}
    </Link>
  );
}

function NavLinks({
  pathname,
  showStock,
  showPurchases,
  showVendors,
  showItemSales,
  showExpenses,
  showFinance,
  showRooms,
  showMembership,
  showSettings,
  membershipPending = 0,
  showReports = false,
  reportsNew = 0,
  rail = false,
  onNavigate,
}: {
  pathname: string;
  showStock: boolean;
  showPurchases: boolean;
  showVendors: boolean;
  showItemSales: boolean;
  showExpenses: boolean;
  showFinance: boolean;
  showRooms: boolean;
  showMembership: boolean;
  showSettings: boolean;
  membershipPending?: number;
  showReports?: boolean;
  reportsNew?: number;
  rail?: boolean;
  onNavigate?: () => void;
}) {
  const stockItems = stockNavFor(showStock, showPurchases, showVendors, showItemSales, showExpenses, showFinance);
  // Rooms only exist for a hotel / restaurant+hotel client — drop the link entirely
  // for a restaurant-only client (the page also redirects).
  const nav = NAV.filter(
    (i) =>
      (showRooms || i.href !== "/admin/rooms") &&
      (showMembership || i.href !== "/admin/membership") &&
      (showReports || i.href !== "/admin/reports"),
  );
  const baseItems = showSettings ? [...nav, SETTINGS_ITEM] : nav;
  return (
    <>
      {baseItems.map((item) => (
        <NavLink
          key={item.href}
          item={item}
          pathname={pathname}
          rail={rail}
          onNavigate={onNavigate}
          badge={item.href === "/admin/membership" ? membershipPending : item.href === "/admin/reports" ? reportsNew : 0}
        />
      ))}

      {stockItems.length > 0 && (
        <>
          {/* On the rail the caption has nowhere to go, so the group is marked by
              a hairline instead — the separation survives, the text doesn't. */}
          {rail && (
            <span
              className="lg:hidden mx-2 my-2 h-px block"
              style={{ background: "rgba(255,255,255,0.12)" }}
            />
          )}
          <p
            className={
              "px-3 pt-4 pb-1 text-xs uppercase tracking-wide " +
              (rail ? "hidden lg:block" : "")
            }
            style={{ color: "rgba(255,255,255,0.4)", letterSpacing: "0.08em" }}
          >
            Stock &amp; Finance
          </p>
          {stockItems.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} rail={rail} onNavigate={onNavigate} />
          ))}
        </>
      )}
    </>
  );
}

export function AdminSidebar({
  restaurantName,
  restaurantLogo = null,
  showStock = false,
  showPurchases = false,
  showVendors = false,
  showItemSales = false,
  showExpenses = false,
  showFinance = false,
  showRooms = false,
  showMembership = false,
  showSettings = false,
  membershipPending = 0,
  showReports = false,
  reportsNew = 0,
}: {
  restaurantName: string;
  restaurantLogo?: string | null;
  showStock?: boolean;
  showPurchases?: boolean;
  showVendors?: boolean;
  showItemSales?: boolean;
  showExpenses?: boolean;
  showFinance?: boolean;
  showRooms?: boolean;
  showMembership?: boolean;
  showSettings?: boolean;
  /** Pending membership requests — a red count on the Membership link. */
  membershipPending?: number;
  /** Admin-only Reports link (guest problem reports from the QR menu). */
  showReports?: boolean;
  /** Unresolved guest reports — a red count on the Reports link. */
  reportsNew?: number;
}) {
  const pathname = usePathname();
  const [logoutPending, startLogout] = useTransition();
  const [mobileOpen, setMobileOpen] = useState(false);

  // With the drawer open, the page behind it must not scroll away underneath.
  useBodyScrollLock(mobileOpen);

  function handleLogout() {
    startLogout(async () => { await logout(await currentPushEndpoint()); });
  }

  return (
    <>
      {/* ── Sidebar (md+) ─────────────────────────────────────────────────────
          `sticky top-0 h-screen` pins it to the viewport while the page scrolls
          past. It stays in the flex row (unlike `fixed`), so the content column
          keeps its width automatically and no layout shifts.

          On a tablet (md–lg) a 208px sidebar eats a quarter of a 768px screen,
          so it narrows to a 64px icon rail and only becomes the full labelled
          sidebar at lg. */}
      <aside
        className="w-16 lg:w-52 shrink-0 hidden md:flex flex-col sticky top-0 h-screen"
        // The right edge + soft shadow give the sidebar a plane of its own. In dark the bar
        // (#090a0f) and the content (#07080d) are almost the same near-black and otherwise blend
        // into one surface; the hairline and shadow are what tell them apart. In light the blue bar
        // already separates, and these just firm the seam.
        style={{
          background: "var(--color-brand-dark)",
          borderRight: "1px solid var(--color-hairline)",
          boxShadow: "1px 0 0 rgba(0,0,0,0.04), 4px 0 16px rgba(0,0,0,0.06)",
        }}
      >
        {/* The RESTAURANT leads — this is their dashboard. HRestroSewa stays as the
            quiet platform mark beneath it. Both the name and the platform mark are
            dropped on the rail: the logo alone still identifies it, and the
            wordmark would only wrap. */}
        <div
          className="px-3 lg:px-5 py-5 border-b shrink-0"
          style={{ borderColor: "rgba(255,255,255,0.08)" }}
        >
          <Link
            href="/admin/dashboard"
            title={restaurantName}
            className="flex items-center justify-center lg:justify-start gap-2.5 min-w-0"
          >
            <RestaurantLogo name={restaurantName} logoUrl={restaurantLogo} size={34} priority />
            <span
              className="hidden lg:inline text-sm truncate"
              style={{ color: "#fff", fontWeight: 400, letterSpacing: "-0.2px" }}
            >
              {restaurantName}
            </span>
          </Link>
          <PlatformWordmark size={11} className="hidden lg:block mt-2 opacity-50" />
        </div>

        {/* The nav itself scrolls if it ever outgrows the viewport, so Sign out
            can never be pushed off-screen. */}
        <nav className="flex-1 min-h-0 overflow-y-auto px-2 lg:px-3 py-4 flex flex-col gap-0.5">
          <NavLinks pathname={pathname} showStock={showStock} showPurchases={showPurchases} showVendors={showVendors} showItemSales={showItemSales} showExpenses={showExpenses} showFinance={showFinance} showRooms={showRooms} showMembership={showMembership} showSettings={showSettings} membershipPending={membershipPending} showReports={showReports} reportsNew={reportsNew} rail />
        </nav>

        <div
          className="px-2 lg:px-3 py-4 border-t shrink-0 flex flex-col gap-2.5"
          style={{ borderColor: "rgba(255,255,255,0.08)" }}
        >
          <div className="flex items-center justify-center lg:justify-between px-0 lg:px-3 w-full">
            <span className="hidden lg:inline text-xs text-white/40 uppercase tracking-wider font-light">Theme</span>
            <ThemeToggle />
          </div>
          <button
            type="button"
            disabled={logoutPending}
            onClick={handleLogout}
            aria-label="Sign out"
            title="Sign out"
            className="flex items-center justify-center lg:justify-start gap-2.5 px-0 lg:px-3 py-2 rounded-lg text-sm w-full transition-colors hover:bg-white/5"
            style={{ color: "rgba(255,255,255,0.4)" }}
          >
            <LogOut size={15} strokeWidth={1.5} />
            <span className="hidden lg:inline">
              {logoutPending ? "Signing out…" : "Sign out"}
            </span>
          </button>
          {/* self-start: the foot is a flex-col, which would otherwise stretch the sticker to a
              full-width white bar. lg:inline-flex (not lg:block) keeps "Powered by" + logo on one row. */}
          <PoweredBy height={12} tone="light" className="hidden lg:inline-flex self-start mt-1" />
        </div>
      </aside>

      {/* ── Mobile app bar (below md) ──────────────────────────────────────────
          This carries NO navigation of its own — it used to repeat every nav
          item as an icon row, which is the duplicate the drawer already covers
          and which squeezed the brand off a narrow screen. What's left is the
          drawer's trigger and the restaurant's identity: the drawer is the only
          way to navigate on mobile, so there is exactly one nav to reason about. */}
      <header
        className="md:hidden fixed top-0 left-0 right-0 z-30 flex items-center gap-3 px-4 border-b"
        style={{
          background: "var(--color-brand-dark)",
          borderColor: "rgba(255,255,255,0.08)",
          height: 48,
        }}
      >
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-label="Open navigation"
          aria-expanded={mobileOpen}
          className="-ml-1 w-9 h-9 flex items-center justify-center rounded-lg shrink-0"
          style={{ color: "rgba(255,255,255,0.75)" }}
        >
          <span className="relative inline-flex">
            <Menu size={20} strokeWidth={1.5} />
            {/* The drawer hides the Membership/Reports links on a phone, so flag anything waiting here. */}
            {((showMembership && membershipPending > 0) || (showReports && reportsNew > 0)) && (
              <span
                aria-hidden
                className="absolute -top-1 -right-1 rounded-full"
                style={{ width: 9, height: 9, background: "#e5484d", border: "1.5px solid var(--color-brand-dark)" }}
              />
            )}
          </span>
        </button>

        <Link href="/admin/dashboard" className="flex-1 min-w-0 flex items-center gap-2">
          <RestaurantLogo name={restaurantName} logoUrl={restaurantLogo} size={26} priority />
          <span
            className="text-sm truncate"
            style={{ color: "#fff", fontWeight: 400, letterSpacing: "-0.2px" }}
          >
            {restaurantName}
          </span>
        </Link>
        <div className="flex items-center pr-1 shrink-0">
          <ThemeToggle />
        </div>
      </header>

      {/* ── Mobile drawer overlay ──────────────────────────────────── */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          {/* Drawer panel — h-full (not min-h-screen) so it never grows past the
              viewport; the nav inside scrolls instead. */}
          <div
            className="w-64 flex flex-col h-full"
            style={{ background: "var(--color-brand-dark)" }}
          >
            <div
              className="flex items-center justify-between px-5 py-4 border-b shrink-0"
              style={{ borderColor: "rgba(255,255,255,0.08)" }}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <RestaurantLogo name={restaurantName} logoUrl={restaurantLogo} size={30} />
                <span className="text-sm truncate" style={{ color: "#fff", fontWeight: 400 }}>
                  {restaurantName}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                style={{ color: "rgba(255,255,255,0.5)" }}
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <PlatformWordmark size={11} className="block px-5 pt-2 pb-1 opacity-50" />

            <nav className="flex-1 min-h-0 overflow-y-auto px-3 py-3 flex flex-col gap-0.5">
              <NavLinks
                pathname={pathname}
                showStock={showStock}
                showPurchases={showPurchases}
                showVendors={showVendors}
                showItemSales={showItemSales}
                showExpenses={showExpenses}
                showFinance={showFinance}
                showRooms={showRooms}
                showMembership={showMembership}
                showSettings={showSettings}
                membershipPending={membershipPending}
                showReports={showReports}
                reportsNew={reportsNew}
                onNavigate={() => setMobileOpen(false)}
              />
            </nav>

            <div className="px-3 py-4 border-t shrink-0 flex flex-col gap-2.5" style={{ borderColor: "rgba(255,255,255,0.08)" }}>
              <div className="flex items-center justify-between px-3 w-full">
                <span className="text-xs text-white/40 uppercase tracking-wider font-light">Theme</span>
                <ThemeToggle />
              </div>
              <button
                type="button"
                disabled={logoutPending}
                onClick={handleLogout}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm w-full transition-colors hover:bg-white/5"
                style={{ color: "rgba(255,255,255,0.4)" }}
              >
                <LogOut size={15} strokeWidth={1.5} />
                {logoutPending ? "Signing out…" : "Sign out"}
              </button>
            </div>
          </div>

          {/* Backdrop */}
          <div
            className="flex-1"
            style={{ background: "rgba(0,0,0,0.5)" }}
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}
    </>
  );
}
