import { creditBeforeBill } from "@/lib/credits";
import { fetchAllRows } from "@/lib/fetch-all";

/**
 * The credit figures a bill printed with on the day it closed: what this bill left
 * unpaid, and what the customer already owed before it. Throws if a read fails — a
 * missing row must not print as a smaller debt.
 */
export async function creditAtBilling(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  service: any,
  credit: {
    customer_id: string | null;
    seq_no: number;
    created_at: string;
    bill_amount: number;
    down_payment: number;
  }
): Promise<{ left_on_bill: number; previous_due: number }> {
  const left_on_bill = Math.max(0, Number(credit.bill_amount) - Number(credit.down_payment));
  if (!credit.customer_id) return { left_on_bill, previous_due: 0 };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const readAll = (table: string, columns: string) => fetchAllRows<any>((a, b) =>
    service
      .from(table)
      .select(columns, { count: "exact" })
      .eq("customer_id", credit.customer_id)
      .order("created_at")
      .order("id")
      .range(a, b)
  );
  const [account, credits, repayments] = await Promise.all([
    service.from("credit_customers").select("opening_balance").eq("id", credit.customer_id).single(),
    readAll("credits", "seq_no, bill_amount, down_payment"),
    readAll("credit_payments", "created_at, amount, discount_amount"),
  ]);
  if (account.error) throw new Error(`Could not load the credit account: ${account.error.message}`);

  return {
    left_on_bill,
    previous_due: creditBeforeBill(credit, Number(account.data.opening_balance ?? 0), credits, repayments),
  };
}
