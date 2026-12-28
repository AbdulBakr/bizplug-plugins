/** Where an order stands: Square's words for it, in those of order/1 §7.1 (README: The order). */
import type { Order } from "./square.ts";

/** One order's names at Square, and when its payment page closes. */
export type Ref = { order: string; link: string; until: number };
export type State = "held" | "confirmed" | "accepted" | "ready" | "completed" | "declined" | "cancelled" | "released";

/** The payment. Square writes every try on the order, also a card the bank refused. */
export const paymentOf = (o: Order) => o.tenders?.find((t) => ![t.card_details, t.bank_account_details, t.buy_now_pay_later_details, t.square_account_details].some((d) => d?.status === "FAILED" || d?.status === "VOIDED"));
/** The order behind a payment page is a draft until somebody pays, or tries to: a refused card leaves it open, all of it still due. */
export const isUnpaid = (o: Order) => o.state === "DRAFT" || (o.state === "OPEN" && (typeof o.net_amount_due_money?.amount === "number" ? o.net_amount_due_money.amount > 0 : !paymentOf(o)));
export const pickupOf = (o: Order) => o.fulfillments?.find((f) => f.type === "PICKUP");

const STATES: Record<string, State> = { RESERVED: "accepted", PREPARED: "ready", COMPLETED: "completed", CANCELED: "cancelled", FAILED: "declined" };
export function stateOf(o: Order): State {
  if (o.state === "CANCELED") return paymentOf(o) ? "cancelled" : "released";
  if (isUnpaid(o)) return "held";
  return STATES[pickupOf(o)?.state ?? ""] ?? (o.state === "COMPLETED" ? "completed" : "confirmed");
}
