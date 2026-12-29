import { buildFolio, type ExtraInput, type FolioConfig, type StayInput } from "./room-billing.ts";

// What the bills still open right now would come to: food on tables and walk-ins,
// plus every guest in house with their nights, extras and food. Before any discount,
// because a discount is only decided when the bill is closed.

export type RunningItem = { item_price: number; active_quantity: number };
export type RunningStay = { stay: StayInput; extras: ExtraInput[]; food: RunningItem[]; config: FolioConfig };

/** `count` is how many bills those would be. */
export type RunningSales = { amount: number; count: number };
export const NO_RUNNING_SALES: RunningSales = { amount: 0, count: 0 };

/** `openBills` is one list of items per open table or walk-in. */
export function runningSales(
  openBills: RunningItem[][],
  stays: RunningStay[],
  now: Date = new Date()
): RunningSales {
  // A table opened with nothing on it is not a bill yet. A guest in house always is.
  const ordered = openBills.filter((items) => items.some((i) => Number(i.active_quantity) > 0));
  // active_quantity, never quantity: a cancelled plate is not a sale.
  const floor = ordered.flat().reduce((s, i) => s + Number(i.item_price) * Number(i.active_quantity), 0);
  const rooms = stays.reduce((s, { stay, extras, food, config }) => {
    const lines = food.map((f, n) => ({
      id: String(n),
      item_name: String(n), // keeps every line separate; only the total is used
      item_price: Number(f.item_price),
      quantity: Number(f.active_quantity),
    }));
    return s + buildFolio(stay, extras, lines, config, now).grandTotal;
  }, 0);
  return {
    amount: Math.round((floor + rooms) * 100) / 100,
    count: ordered.length + stays.length,
  };
}
