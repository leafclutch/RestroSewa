// Shared credit vocabulary + math. Kept out of the "use server" action files so
// both the Credits screen and the Sales dashboard derive their figures from the
// exact same code — the two can never disagree about what a customer owes.

export type CreditStatus = "pending" | "partially_paid" | "fully_paid";

export const CREDIT_STATUS_LABEL: Record<CreditStatus, string> = {
  pending: "Pending",
  partially_paid: "Partially Paid",
  fully_paid: "Fully Paid",
};

export const CREDIT_STATUS_COLOR: Record<CreditStatus, string> = {
  pending: "#dc2626",        // owes the full amount
  partially_paid: "#f97316", // owes some
  fully_paid: "#1a7a4a",     // settled
};

// How a bill was settled, for the Sales transaction list.
export type BillSettlement = "paid" | "partial_credit" | "full_credit";

export const SETTLEMENT_LABEL: Record<BillSettlement, string> = {
  paid: "Paid",
  partial_credit: "Partial (Credit)",
  full_credit: "On Credit",
};

export const SETTLEMENT_COLOR: Record<BillSettlement, string> = {
  paid: "#1a7a4a",
  partial_credit: "#f97316",
  full_credit: "#dc2626",
};

// Money is stored numeric(10,2); compare with a sub-paisa epsilon so float
// round-tripping never leaves a credit looking 0.001 short of settled.
const EPS = 0.005;

export const isSettled = (billAmount: number, paidAmount: number) =>
  billAmount - paidAmount <= EPS;

/** A customer's credit ACCOUNT — the unit the stats are now counted in. */
export type CreditAccountRow = {
  /** What this customer owes right now, across all their bills. */
  balance: number;
};

/** A credit BILL. Only its "credit extended" contribution matters here. */
export type CreditStatRow = {
  bill_amount: number;
  down_payment: number;
  created_at: string;
};

export type CreditRepaymentRow = {
  amount: number;
  created_at: string;
};

export type CreditStats = {
  /** Still owed across every customer, as of now. Not period-scoped — a debt
   *  doesn't belong to the window it was created in. */
  outstanding: number;
  /** Payments banked inside the selected period ("Credit Collected Today"). */
  collected: number;
  /** Credit *extended* inside the period: the unpaid part of bills closed on
   *  credit during it. This is new debt taken on, not money received. */
  created: number;
  /** CUSTOMERS who still owe something. One person with three unpaid bills is
   *  one person to chase, not three — which is the whole point of the account. */
  pendingCount: number;
  /** Customers who are fully settled. */
  fullyPaidCount: number;
  /** Same as pendingCount — kept so callers reading "open accounts" still work. */
  openCount: number;
};

/**
 * Stats are counted over ACCOUNTS (who owes what) and BILLS (what credit was
 * extended) separately, because they answer different questions. Summing bill
 * balances would double-count a customer with several unpaid bills as several
 * debtors.
 */
export function computeCreditStats(
  accounts: CreditAccountRow[],
  bills: CreditStatRow[],
  payments: CreditRepaymentRow[],
  fromMs: number,
  toMs: number
): CreditStats {
  const stats: CreditStats = {
    outstanding: 0,
    collected: 0,
    created: 0,
    pendingCount: 0,
    fullyPaidCount: 0,
    openCount: 0,
  };

  for (const a of accounts) {
    const balance = Number(a.balance);
    if (balance > EPS) {
      stats.outstanding += balance;
      stats.pendingCount += 1;
    } else {
      stats.fullyPaidCount += 1;
    }
  }
  stats.openCount = stats.pendingCount;

  for (const b of bills) {
    // Credit extended during the period = the part of that bill left unpaid at
    // the moment it was billed (bill − down payment), not its balance today.
    const ts = new Date(b.created_at).getTime();
    if (ts >= fromMs && ts <= toMs) {
      stats.created += Math.max(0, Number(b.bill_amount) - Number(b.down_payment));
    }
  }

  for (const p of payments) {
    const ts = new Date(p.created_at).getTime();
    if (ts >= fromMs && ts <= toMs) stats.collected += Number(p.amount);
  }

  return stats;
}

/**
 * How a bill was settled, from its payment row. A `credit` bill records the full
 * value in total_amount and only what was actually handed over in the tender
 * split — so the gap between them is what went on credit.
 */
export function settlementOf(payment: {
  payment_method: string;
  total_amount: number;
  cash_amount: number;
  online_amount: number;
  card_amount: number;
}): BillSettlement {
  if (payment.payment_method !== "credit") return "paid";
  const tendered =
    Number(payment.cash_amount) + Number(payment.online_amount) + Number(payment.card_amount);
  return tendered > EPS ? "partial_credit" : "full_credit";
}

/**
 * What the customer already owed at the moment a credit bill closed, before that bill
 * was added. The printed bill is a record of its day, so nothing that happens later may
 * move this:
 *   - repayments count only if they came in before the bill;
 *   - earlier debts are picked by `seq_no` (the order they were entered), not by date,
 *     because a charge can be backdated and would otherwise change an old bill.
 */
export function creditBeforeBill(
  bill: { seq_no: number; created_at: string },
  openingBalance: number,
  credits: { seq_no: number; bill_amount: number; down_payment: number }[],
  repayments: { created_at: string; amount: number; discount_amount: number }[]
): number {
  const at = new Date(bill.created_at).getTime();
  let owed = Number(openingBalance);
  for (const c of credits) {
    if (Number(c.seq_no) < Number(bill.seq_no)) owed += Number(c.bill_amount) - Number(c.down_payment);
  }
  for (const r of repayments) {
    if (new Date(r.created_at).getTime() < at) owed -= Number(r.amount) + Number(r.discount_amount);
  }
  return Math.max(0, Math.round(owed * 100) / 100);
}

export type RepaymentAllocation = {
  bills: { credit_id: string; credit_number: string; amount: number }[];
  /** Cleared debt with no bill behind it — the balance the account opened with. */
  opening: number;
};

/**
 * Which bills each repayment went to, keyed by payment id.
 *
 * The split isn't stored: `record_credit_payment` only bumps each bill's paid_amount.
 * So this replays that function's rule — oldest open bill first, over the bills that
 * existed at the time. If the replay doesn't land on the stored paid_amount of EVERY
 * bill (e.g. a backdated charge was added after a payment), it returns null: no
 * breakdown is better than a wrong one.
 */
export function allocateRepayments(
  bills: {
    id: string;
    credit_number: string;
    seq_no: number;
    created_at: string;
    bill_amount: number;
    down_payment: number;
    paid_amount: number;
  }[],
  payments: { id: string; created_at: string; amount: number; discount_amount: number }[]
): Map<string, RepaymentAllocation> | null {
  const round = (n: number) => Math.round(n * 100) / 100;
  const time = (s: string) => new Date(s).getTime();
  const open = bills
    .map((b) => ({ ...b, at: time(b.created_at), paid: b.down_payment }))
    .sort((a, b) => a.at - b.at || a.seq_no - b.seq_no);
  const result = new Map<string, RepaymentAllocation>();

  for (const p of [...payments].sort((a, b) => time(a.created_at) - time(b.created_at))) {
    let left = round(p.amount + p.discount_amount);
    const allocation: RepaymentAllocation = { bills: [], opening: 0 };
    for (const b of open) {
      if (left <= 0) break;
      if (b.at > time(p.created_at)) continue;
      const take = round(Math.min(left, b.bill_amount - b.paid));
      if (take <= 0) continue;
      b.paid = round(b.paid + take);
      left = round(left - take);
      allocation.bills.push({ credit_id: b.id, credit_number: b.credit_number, amount: take });
    }
    allocation.opening = left;
    result.set(p.id, allocation);
  }

  return open.every((b) => Math.abs(b.paid - b.paid_amount) <= EPS) ? result : null;
}
