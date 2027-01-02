/** Where an order stands: Square's words for it, in those of order/1 §7.1 (README: The order). */
import type { Order, Tender } from "./square.ts";

/** One order's names at Square, and when its payment page closes. */
export type Ref = { order: string; link: string; until: number };
export type State = "held" | "confirmed" | "accepted" | "ready" | "completed" | "declined" | "cancelled" | "released";

const says = (t: Tender, ...status: string[]) => [t.card_details, t.bank_account_details, t.buy_now_pay_later_details, t.square_account_details].some((d) => status.includes(d?.status ?? ""));
/** The payment. Square writes every try on the order, also a card the bank refused. */
export const paymentOf = (o: Order) => o.tenders?.find((t) => !says(t, "FAILED", "VOIDED"));
/**
 * The order behind a payment page is a draft until somebody pays, or tries to: a refused card leaves it open, all of it
 * still due. Once money was taken it is paid, whatever is said to be due: nobody is asked to pay again.
 */
export function isUnpaid(o: Order): boolean {
  if (o.state === "DRAFT") return true;
  if (o.state !== "OPEN" || o.tenders?.some((t) => says(t, "CAPTURED", "COMPLETED"))) return false;
  const due = o.net_amount_due_money?.amount;
  return typeof due === "number" ? due > 0 : !paymentOf(o);
}
export const pickupOf = (o: Order) => o.fulfillments?.find((f) => f.type === "PICKUP");

const STATES: Record<string, State> = { RESERVED: "accepted", PREPARED: "ready", COMPLETED: "completed", CANCELED: "cancelled", FAILED: "declined" };
export function stateOf(o: Order): State {
  if (o.state === "CANCELED") return paymentOf(o) ? "cancelled" : "released";
  if (isUnpaid(o)) return "held";
  return STATES[pickupOf(o)?.state ?? ""] ?? (o.state === "COMPLETED" ? "completed" : "confirmed");
}
