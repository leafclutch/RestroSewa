import { redirect } from "next/navigation";
import { requireAdminOrPermission } from "@/lib/auth/guards";
import { PERMISSIONS, ROOM_ACCESS } from "@/lib/permissions";
import { getActiveStays, getLiveRooms } from "@/app/actions/rooms";
import { getRoomTypesWithRooms, getRoomDaySettings } from "@/app/actions/rooms-admin";
import { getRestaurantSlug } from "@/app/actions/tables-admin";
import { createServiceClient } from "@/lib/supabase/service";
import { getRestaurantConfig } from "@/lib/restaurant-info";
import { hasRooms } from "@/lib/business-type";
import { RoomsClient } from "./_components/rooms-client";
import { RoomDayClient } from "./_components/room-day-client";
import { ActiveStaysClient } from "./_components/active-stays-client";
import { LiveSetupTabs, RoomsLive } from "../_components/live-board";
import { RealtimeRefresh } from "@/components/realtime-refresh";

export type EmployeeOption = { id: string; display_name: string };

export default async function RoomsPage() {
  const { restaurantUser } = await requireAdminOrPermission(PERMISSIONS.MANAGE_ROOMS);
  const { restaurant_id } = restaurantUser;

  // A restaurant-only client has no hotel side — the Rooms module doesn't exist for
  // it, so even a typed URL bounces to the dashboard.
  const config = await getRestaurantConfig(restaurant_id);
  if (!hasRooms(config.businessType)) redirect("/admin/dashboard");

  const service = createServiceClient();

  // Empty for anyone without `cancel_room_stay` — the action returns [] rather
  // than relying on this page to remember the gate.
  const canCancel = ROOM_ACCESS.canCancelStay(restaurantUser);

  const [{ types, totalRooms }, live, restaurantSlug, roomDay, activeStays, employeesResult] =
    await Promise.all([
    getRoomTypesWithRooms(restaurant_id),
    getLiveRooms(),
    getRestaurantSlug(restaurant_id),
    getRoomDaySettings(restaurant_id),
    canCancel ? getActiveStays() : Promise.resolve([]),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (service as any)
      .from("restaurant_users")
      .select("id, display_name")
      .eq("restaurant_id", restaurant_id)
      .eq("is_active", true)
      .is("deleted_at", null)
      .order("display_name"),
  ]);

  const employees: EmployeeOption[] = (employeesResult.data as EmployeeOption[]) ?? [];

  // Fetch many-to-many room and room-type assignments for these employees
  const employeeIds = employees.map((e) => e.id);
  const assignedByRoom: Record<string, string[]> = {};
  const assignedByRoomType: Record<string, string[]> = {};
  if (employeeIds.length > 0) {
    const [roomAssignRes, typeAssignRes] = await Promise.all([
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (service as any)
        .from("restaurant_user_rooms")
        .select("restaurant_user_id, room_id")
        .in("restaurant_user_id", employeeIds),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (service as any)
        .from("restaurant_user_room_types")
        .select("restaurant_user_id, room_type_id")
        .in("restaurant_user_id", employeeIds),
    ]);
    for (const a of (roomAssignRes.data ?? []) as { restaurant_user_id: string; room_id: string }[]) {
      if (!assignedByRoom[a.room_id]) assignedByRoom[a.room_id] = [];
      assignedByRoom[a.room_id].push(a.restaurant_user_id);
    }
    for (const a of (typeAssignRes.data ?? []) as { restaurant_user_id: string; room_type_id: string }[]) {
      if (!assignedByRoomType[a.room_type_id]) assignedByRoomType[a.room_type_id] = [];
      assignedByRoomType[a.room_type_id].push(a.restaurant_user_id);
    }
  }

  return (
    <div className="p-4 md:p-8">
      {/* Live: another device's change re-renders this page in place. */}
      <RealtimeRefresh topics={["rooms", "tables", "orders", "notifications"]} />
      <h1
        className="text-2xl mb-1"
        style={{ color: "var(--color-ink)", fontWeight: 300, letterSpacing: "-0.4px" }}
      >
        Rooms
      </h1>
      <p className="text-sm mb-5" style={{ color: "var(--color-ink-mute)" }}>
        See which rooms are occupied right now. Room types, prices and QR codes are under Setup.
      </p>

      <LiveSetupTabs
        startOnSetup={live.length === 0}
        live={
          <div className="flex flex-col gap-8">
            <RoomsLive rooms={live} types={types.map((t) => ({ id: t.id, name: t.name }))} />
            {canCancel && <ActiveStaysClient stays={activeStays} />}
          </div>
        }
        setup={
          <>
            <RoomDayClient newDayHour={roomDay.newDayHour} doubleHour={roomDay.doubleHour} />
            <RoomsClient
              types={types}
              totalRooms={totalRooms}
              restaurantId={restaurant_id}
              restaurantSlug={restaurantSlug ?? ""}
              employees={employees}
              assignedByRoom={assignedByRoom}
              assignedByRoomType={assignedByRoomType}
            />
          </>
        }
      />
    </div>
  );
}
