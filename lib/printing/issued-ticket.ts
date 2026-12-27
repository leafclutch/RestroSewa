// What an already-issued ticket said, for every reprint: the order screen, the print agent
// and Admin → Reports → OTs.

type Cancellation = { qty: number; cancelled_at: string };

/** Units of a line cancelled before its ticket was printed, so never on the paper. */
export function cancelledBeforePrint(
  cancellations: Cancellation[] | null | undefined,
  printedAt: string
): number {
  const printed = Date.parse(printedAt);
  return (cancellations ?? [])
    .filter((c) => Date.parse(c.cancelled_at) < printed)
    .reduce((sum, c) => sum + Number(c.qty), 0);
}

/**
 * The place frozen on a ticket when its session moved. It is a table number when the party
 * went from a table to a room, although the session is a room session now; those numbers are
 * passed in as `tableLabels`.
 */
export function frozenLocation(label: string, inRoom: boolean, tableLabels: Iterable<string> = []): string {
  return inRoom && !new Set(tableLabels).has(label) ? `Room ${label}` : `Table ${label}`;
}

/** Table numbers that reached each of these room sessions through a table → room move. */
export async function tableLabelsBySession(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: any,
  roomSessionIds: string[]
): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  if (roomSessionIds.length === 0) return out;

  const { data: moves } = await service
    .from("session_transfers")
    .select("session_id, to_session_id, from_label")
    .eq("kind", "table_to_room")
    .in("to_session_id", roomSessionIds);
  if (!moves?.length) return out;

  // The party may have changed tables before it went to the room.
  const { data: earlier } = await service
    .from("session_transfers")
    .select("session_id, from_label")
    .eq("kind", "table")
    .in("session_id", moves.map((m: { session_id: string }) => m.session_id));

  for (const m of moves as { session_id: string; to_session_id: string; from_label: string }[]) {
    const labels = out.get(m.to_session_id) ?? new Set<string>();
    labels.add(m.from_label);
    for (const e of (earlier ?? []) as { session_id: string; from_label: string }[]) {
      if (e.session_id === m.session_id) labels.add(e.from_label);
    }
    out.set(m.to_session_id, labels);
  }
  return out;
}
