/** Square's words for where an order stands, in the contract's: each once, then the doubtful ones. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Order, Tender } from "../src/square.ts";
import { stateOf, type State } from "../src/state.ts";

const due = (amount: number) => ({ net_amount_due_money: { amount, currency: "USD" } });
const pickup = (state: string) => ({ fulfillments: [{ type: "PICKUP", state }] });
const card = (status: string): Tender => ({ card_details: { status } });
const paid = { ...due(0), tenders: [card("CAPTURED")] };

const SAYS: [string, Order, State][] = [
  ["nobody has paid", { state: "DRAFT", ...due(500), ...pickup("PROPOSED") }, "held"],
  ["paid", { state: "OPEN", ...paid, ...pickup("PROPOSED") }, "confirmed"],
  ["the shop pressed In progress", { state: "OPEN", ...paid, ...pickup("RESERVED") }, "accepted"],
  ["the shop pressed Ready", { state: "OPEN", ...paid, ...pickup("PREPARED") }, "ready"],
  ["picked up", { state: "COMPLETED", ...paid, ...pickup("COMPLETED") }, "completed"],
  ["the shop cancelled the pickup", { state: "OPEN", ...paid, ...pickup("CANCELED") }, "cancelled"],
  ["the shop cannot make it", { state: "OPEN", ...paid, ...pickup("FAILED") }, "declined"],
  ["paid, then cancelled", { state: "CANCELED", ...paid, ...pickup("CANCELED") }, "cancelled"],
  ["cancelled before anybody paid", { state: "CANCELED", ...due(0), ...pickup("CANCELED") }, "released"],

  ["a card was refused", { state: "OPEN", ...due(500), tenders: [card("FAILED")], ...pickup("PROPOSED") }, "held"],
  ["a card was refused, and the next one taken", { state: "OPEN", ...due(0), tenders: [card("FAILED"), card("CAPTURED")], ...pickup("PROPOSED") }, "confirmed"],
  ["a card is only reserved, and a cent is due", { state: "OPEN", ...due(1), tenders: [card("AUTHORIZED")], ...pickup("PROPOSED") }, "held"],
  ["money was taken, and Square says that something is due", { state: "OPEN", ...due(500), tenders: [card("FAILED"), card("CAPTURED")], ...pickup("PREPARED") }, "ready"],
  ["the same, from a bank account", { state: "OPEN", ...due(500), tenders: [{ bank_account_details: { status: "COMPLETED" } }], ...pickup("PROPOSED") }, "confirmed"],
  ["cancelled after a refused card", { state: "CANCELED", ...due(0), tenders: [card("FAILED")] }, "released"],
  ["cancelled after a payment that was taken back", { state: "CANCELED", ...due(0), tenders: [card("VOIDED")] }, "released"],
  ["the order is done, whatever its pickup says", { state: "COMPLETED", ...paid, ...pickup("PROPOSED") }, "completed"],
  ["picked up, and the order still open", { state: "OPEN", ...paid, ...pickup("COMPLETED") }, "completed"],
  ["Square does not say what is due, and no payment went through", { state: "OPEN", tenders: [card("FAILED")], ...pickup("PROPOSED") }, "held"],
  ["Square does not say what is due, and one went through", { state: "OPEN", tenders: [card("CAPTURED")], ...pickup("PROPOSED") }, "confirmed"],
  ["paid in a way of which Square says no more", { state: "OPEN", ...due(0), tenders: [{}], ...pickup("PROPOSED") }, "confirmed"],
  ["the same, and Square does not say what is due", { state: "OPEN", tenders: [{}], ...pickup("PROPOSED") }, "confirmed"],
  ["tried in a way of which Square says no more, and all is due", { state: "OPEN", ...due(500), tenders: [{}], ...pickup("PROPOSED") }, "held"],
  ["another way of paying was refused", { state: "CANCELED", tenders: [{ buy_now_pay_later_details: { status: "FAILED" } }, { square_account_details: { status: "FAILED" } }, { bank_account_details: { status: "FAILED" } }] }, "released"],
];
for (const [what, order, state] of SAYS) test(`${what}: ${state}`, () => assert.equal(stateOf(order), state));
