import { test } from "node:test";
import assert from "node:assert/strict";
import { cancelledBeforePrint, frozenLocation, tableLabelsBySession } from "./issued-ticket.ts";

test("only units cancelled before printing come off the ticket", () => {
  const events = [
    { qty: 2, cancelled_at: "2026-12-27T04:59:59.9+00:00" },
    { qty: 1, cancelled_at: "2026-12-27T05:00:01+00:00" },
  ];
  assert.equal(cancelledBeforePrint(events, "2026-12-27T05:00:00+00:00"), 2);
  assert.equal(cancelledBeforePrint(null, "2026-12-27T05:00:00+00:00"), 0);
});

test("a table's ticket keeps saying Table after the party moves to a room", () => {
  assert.equal(frozenLocation("T4", true, ["T4"]), "Table T4");
  assert.equal(frozenLocation("102", true, ["T4"]), "Room 102");
  assert.equal(frozenLocation("T4", false), "Table T4");
});

test("tables used before the move to a room are found too", async () => {
  const data: Record<string, object[]> = {
    table_to_room: [{ session_id: "s1", to_session_id: "room", from_label: "T5" }],
    table: [{ session_id: "s1", from_label: "T4" }],
  };
  const service = {
    from: () => ({ select: () => ({ eq: (_: string, kind: string) => ({ in: async () => ({ data: data[kind] }) }) }) }),
  };
  assert.deepEqual([...(await tableLabelsBySession(service, ["room"])).get("room")!].sort(), ["T4", "T5"]);
  assert.equal((await tableLabelsBySession(service, [])).size, 0);
});
