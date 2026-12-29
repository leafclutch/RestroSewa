import { requireAdminOrPermission } from "@/lib/auth/guards";
import { PERMISSIONS } from "@/lib/permissions";
import { getLiveTables, getTablesWithGroups, getRestaurantSlug } from "@/app/actions/tables-admin";
import { createServiceClient } from "@/lib/supabase/service";
import { TablesClient } from "./_components/tables-client";
import { LiveSetupTabs, TablesLive } from "../_components/live-board";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export type EmployeeOption = { id: string; display_name: string };

export default async function TablesPage() {
  const { restaurantUser } = await requireAdminOrPermission(PERMISSIONS.MANAGE_TABLES);
  const service = createServiceClient();

  const [{ ungrouped, groups }, live, restaurantSlug, employeesResult] = await Promise.all([
    getTablesWithGroups(restaurantUser.restaurant_id),
    getLiveTables(),
    getRestaurantSlug(restaurantUser.restaurant_id),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("restaurant_users")
      .select("id, display_name")
      .eq("restaurant_id", restaurantUser.restaurant_id)
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("display_name"),
  ]);

  const employees: EmployeeOption[] = (employeesResult.data as EmployeeOption[]) ?? [];

  // Fetch table-group → staff assignments for these employees
  const employeeIds = employees.map((e) => e.id);
  const assignedByTableGroup: Record<string, string[]> = {};
  if (employeeIds.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: groupAssign } = await (service as any)
      .from("restaurant_user_table_groups")
      .select("restaurant_user_id, table_group_id")
      .in("restaurant_user_id", employeeIds);
    for (const a of (groupAssign ?? []) as {
      restaurant_user_id: string;
      table_group_id: string;
    }[]) {
      if (!assignedByTableGroup[a.table_group_id]) assignedByTableGroup[a.table_group_id] = [];
      assignedByTableGroup[a.table_group_id].push(a.restaurant_user_id);
    }
  }

  return (
    <div className="p-4 md:p-8">
      {/* Live: another device's change re-renders this page in place. */}
      <RealtimeRefresh topics={["tables", "orders", "notifications"]} />
      <h1
        className="text-2xl mb-1"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        Tables
      </h1>
      <p className="text-sm mb-5" style={{ color: "var(--color-ink-mute)" }}>
        See which tables are busy right now. Add tables and print their QR codes under Setup.
      </p>

      <LiveSetupTabs
        startOnSetup={live.length === 0}
        live={<TablesLive tables={live} groups={groups.map((g) => ({ id: g.id, name: g.name }))} />}
        setup={
          <TablesClient
            ungrouped={ungrouped}
            groups={groups}
            restaurantId={restaurantUser.restaurant_id}
            restaurantSlug={restaurantSlug ?? ""}
            employees={employees}
            assignedByTableGroup={assignedByTableGroup}
          />
        }
      />
    </div>
  );
}
