/** What the client makes of whatever Square may answer, and how it asks (src/square.ts): answers written by hand, one at a time. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { AdapterError, type FetchLike } from "../../../kit/src/index.ts";
import { CONNECT_AGAIN, Refused, SCOPES, VERSION, client, exchange, renew, revoke, signInUrl } from "../src/square.ts";
import { DAY, NOW } from "./helpers.ts";
import type { Json } from "./square.ts";

const APP = { id: "sq0idp-app", secret: "the-secret", api: "https://connect.squareup.com", sandbox: false };
type Asked = { url: string; method: string; headers: Record<string, string>; body: Json; redirect?: string; signal?: AbortSignal };

const say = (status: number, body: unknown = {}) => () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const nothing = () => {
  throw new TypeError("fetch failed");
};
/** A Square that gives these answers, one after the other, the last one from then on, and what it was asked. */
function square(...answers: (() => Response)[]) {
  const asked: Asked[] = [];
  const fetch: FetchLike = async (url, { body, ...init }) => {
    asked.push({ url: url.replace(APP.api, ""), body: body && JSON.parse(body), ...init });
    return answers[Math.min(asked.length, answers.length) - 1]();
  };
  const refused: (string | undefined)[] = [];
  const access = async (token?: string) => `token-${refused.push(token)}`;
  return { fetch, asked, refused, ask: client(APP, fetch, access, 7_000) };
}
/** What came of it: the answer, or how it failed, with the seconds to wait and the words for whoever reads it. */
const outcome = (work: Promise<unknown>) =>
  work.catch((e) => {
    assert.ok(e instanceof AdapterError, String(e));
    return `${e.code}${e.retryAfter ? ` ${e.retryAfter}` : ""}: ${e.message}`;
  });
async function table(cases: Record<string, [() => Promise<unknown>, unknown]>) {
  for (const [what, [work, expected]] of Object.entries(cases)) assert.deepEqual(await outcome(work()), expected, what);
}

const SILENT = "upstream_unavailable 5: Square is not answering at the moment; try again shortly.";
const NO = "upstream_unavailable: Square did not accept this; try again shortly.";
const unread = (what: string) => `upstream_unavailable 5: Square's ${what} could not be read; try again shortly.`;
/** No answer, or none that can be read: nobody knows what Square did. */
const TROUBLE = { "no answer": nothing, "trouble at Square": say(500), "a page of a server in between": say(502, "<h1>Bad gateway</h1>"), "sent elsewhere": say(302), "not JSON": say(200, "OK"), "a list": say(200, []), "null": say(200, "null"), "a word": say(200, '"OK"') };

test("no answer in time, trouble at Square and what cannot be read are one thing: nobody knows, ask again shortly", async () => {
  for (const [what, answer] of Object.entries(TROUBLE)) {
    const s = square(answer);
    for (const work of [s.ask.locations(), s.ask.price({}), s.ask.link("K", {}), s.ask.unlink("L"), s.ask.cancel({ id: "O" }), s.ask.order("O"), exchange(APP, s.fetch, NOW, "code"), renew(APP, s.fetch, NOW, "refresh"), revoke(APP, s.fetch, { merchant: "M" })])
      assert.equal(await outcome(work), SILENT, what);
  }
});

test("a Square that never answers is waited for as long as there is time, and no longer", async () => {
  const never: FetchLike = (_, { signal }) => new Promise((_, no) => signal?.addEventListener("abort", () => no(signal.reason)));
  const waiting = setInterval(() => undefined, 1_000);
  assert.equal(await outcome(client(APP, never, async () => "token", 20).locations()), SILENT);
  clearInterval(waiting);
});

test("a no from Square: what it is about decides whether to wait, to connect again or to give up", async () => {
  await table({
    "too many questions": [() => square(say(429)).ask.locations(), "upstream_unavailable 10: Square is busy with this account at the moment; try again shortly."],
    "too many sign-ins": [() => exchange(APP, square(say(429)).fetch, NOW, "code"), "upstream_unavailable 10: Square is busy with this account at the moment; try again shortly."],
    "something the shop did not allow": [() => square(say(403)).ask.locations(), "unauthorized: Square does not let BizPlug do this for the shop: connect Square again and allow everything its page asks for."],
    "anything else": [() => square(say(400)).ask.locations(), NO],
  });
  const why = await square(say(409, { errors: [{ code: "ONE", detail: "Ana Lima, ana@example.com" }, null, { code: "TWO" }, {}] })).ask.locations().catch((e) => e);
  assert.ok(why instanceof Refused);
  assert.deepEqual([why.answered, why.codes, JSON.stringify(why).includes("Ana")], [409, ["ONE", "TWO", undefined], false]);
  assert.deepEqual(((await square(say(400, { errors: "all of it" })).ask.locations().catch((e) => e)) as Refused).codes, []);
});

test("a token Square turned down: another one, a third, and then the shop has to connect again", async () => {
  const second = square(say(401), say(200, { locations: [{ id: "L" }] }));
  assert.deepEqual(await second.ask.locations(), [{ id: "L" }]);
  assert.deepEqual(second.refused, [undefined, "token-1"]);
  assert.deepEqual(second.asked.map((a) => a.headers.authorization), ["Bearer token-1", "Bearer token-2"]);
  const none = square(say(401));
  assert.equal(await outcome(none.ask.locations()), `unauthorized: ${CONNECT_AGAIN}`);
  assert.deepEqual(none.refused, [undefined, "token-1", "token-2"]);
});

test("how Square is asked", async () => {
  const s = square(say(200, { order: { id: "O" } }));
  await s.ask.order("O/../1");
  await s.ask.price({ location_id: "L" });
  const [read, priced] = s.asked;
  assert.deepEqual([read.method, read.url, read.body, read.redirect], ["GET", "/v2/orders/O%2F..%2F1", undefined, "manual"]);
  assert.deepEqual(read.headers, { accept: "application/json", "square-version": VERSION, authorization: "Bearer token-1" });
  assert.deepEqual([priced.method, priced.url, priced.body], ["POST", "/v2/orders/calculate", { order: { location_id: "L" } }]);
  assert.equal(priced.headers["content-type"], "application/json");
  // One time for all that one answer needs, not one for each question.
  assert.equal(read.signal, priced.signal);
});

test("the way to Square's sign-in, which the sandbox knows only without `session`", () => {
  const of = (sandbox: boolean) => new URL(signInUrl({ ...APP, sandbox }, "attempt.trip"));
  assert.equal(of(false).origin + of(false).pathname, "https://connect.squareup.com/oauth2/authorize");
  assert.deepEqual(Object.fromEntries(of(false).searchParams), { client_id: APP.id, scope: SCOPES.join(" "), session: "false", state: "attempt.trip" });
  assert.deepEqual(Object.fromEntries(of(true).searchParams), { client_id: APP.id, scope: SCOPES.join(" "), state: "attempt.trip" });
});

test("what a sign-in is exchanged for", async () => {
  const good = { access_token: "A", expires_at: new Date(NOW + 30 * DAY).toISOString(), merchant_id: "M_1-x", refresh_token: "R" };
  const access = { token: "A", since: NOW, until: NOW + 30 * DAY };
  const grant = (answer: () => Response) => () => exchange(APP, square(answer).fetch, NOW, "the-code");
  const fresh = (answer: () => Response) => () => renew(APP, square(answer).fetch, NOW, "R");
  await table({
    "all there": [grant(say(200, good)), { merchant: "M_1-x", refresh: "R", access }],
    "a code that is used or too old": [grant(say(400, { errors: [{ code: "BAD_REQUEST" }] })), null],
    "a renewal": [fresh(say(200, { access_token: "A", expires_at: good.expires_at })), access],
    "a renewal the shop no longer allows": [fresh(say(401)), `unauthorized: ${CONNECT_AGAIN}`],
    "a renewal Square cannot make anything of": [fresh(say(400)), `unauthorized: ${CONNECT_AGAIN}`],
  });
  for (const [what, odd] of Object.entries({ "no token": { access_token: "" }, "a token that is none": { access_token: 7 }, "no end": { expires_at: undefined }, "an end that is no time": { expires_at: "soon" }, "an end that is a number": { expires_at: NOW + DAY }, "over already": { expires_at: new Date(NOW).toISOString() } })) {
    assert.equal(await outcome(grant(say(200, { ...good, ...odd }))()), SILENT, what);
    assert.equal(await outcome(fresh(say(200, { ...good, ...odd }))()), SILENT, what);
  }
  for (const [what, odd] of Object.entries({ "no shop": { merchant_id: undefined }, "a shop with an odd id": { merchant_id: "M:1" }, "nothing to renew it with": { refresh_token: "" }, "something odd to renew it with": { refresh_token: 7 } })) assert.equal(await outcome(grant(say(200, { ...good, ...odd }))()), SILENT, what);
});

test("what is sent for a sign-in, a renewal and an end of access", async () => {
  const s = square(say(400));
  await exchange(APP, s.fetch, NOW, "the-code");
  await outcome(renew(APP, s.fetch, NOW, "R"));
  await outcome(revoke(APP, s.fetch, { merchant: "M" }));
  await outcome(revoke(APP, s.fetch, { token: "A" }));
  const us = { client_id: APP.id, client_secret: APP.secret };
  assert.deepEqual(
    s.asked.map((a) => [a.method, a.url, a.headers.authorization, a.body]),
    [
      ["POST", "/oauth2/token", undefined, { ...us, grant_type: "authorization_code", code: "the-code" }],
      ["POST", "/oauth2/token", undefined, { ...us, grant_type: "refresh_token", refresh_token: "R" }],
      ["POST", "/oauth2/revoke", `Client ${APP.secret}`, { client_id: APP.id, merchant_id: "M" }],
      ["POST", "/oauth2/revoke", `Client ${APP.secret}`, { client_id: APP.id, access_token: "A", revoke_only_access_token: true }],
    ],
  );
});

test("a location, an order and a price that are not there, and answers that say nothing", async () => {
  await table({
    "all locations": [() => square(say(200, { locations: [{ id: "L" }, null, "L2"] })).ask.locations(), [{ id: "L" }]],
    "none": [() => square(say(200, {})).ask.locations(), []],
    "a location": [() => square(say(200, { location: { id: "L" } })).ask.location("L"), { id: "L" }],
    "a location the shop no longer has": [() => square(say(404)).ask.location("L"), null],
    "a location with nothing in it": [() => square(say(200, {})).ask.location("L"), null],
    "a location that is a word": [() => square(say(200, { location: "L" })).ask.location("L"), null],
    "a location Square does not want to name": [() => square(say(400)).ask.location("L"), NO],
    "an order": [() => square(say(200, { order: { id: "O" } })).ask.order("O"), { id: "O" }],
    "an order Square does not have": [() => square(say(404)).ask.order("O"), null],
    // Not the same as no order: it may well be paid.
    "an answer without the order": [() => square(say(200, {})).ask.order("O"), unread("order")],
    "an order that is nothing": [() => square(say(200, { order: null })).ask.order("O"), unread("order")],
    "an order that is a word": [() => square(say(200, { order: "O" })).ask.order("O"), unread("order")],
    "an order Square does not want to show": [() => square(say(400)).ask.order("O"), NO],
    "a price": [() => square(say(200, { order: { total_money: {} } })).ask.price({}), { total_money: {} }],
    "a basket Square will not price": [() => square(say(400)).ask.price({}), null],
    "an answer without a price": [() => square(say(200, {})).ask.price({}), null],
    "a price that is a word": [() => square(say(200, { order: "O" })).ask.price({}), null],
  });
});

test("a payment page: its address and the order behind it, or nobody knows whether there is one", async () => {
  const page = { id: "P", url: "https://square.link/u/abc", order_id: "O" };
  const answer = (payment_link: unknown, orders: unknown = [{ id: "OTHER" }, { id: "O", state: "DRAFT" }]) => () => square(say(200, { payment_link, related_resources: { orders } })).ask.link("KEY", {});
  await table({
    "all there": [answer(page), { id: "P", url: page.url, order: { id: "O", state: "DRAFT" } }],
    "without the page": [answer(undefined), unread("payment page")],
    "without its id": [answer({ ...page, id: "" }), unread("payment page")],
    "with an odd id": [answer({ ...page, id: 7 }), unread("payment page")],
    "without its address": [answer({ ...page, url: undefined }), unread("payment page")],
    "without the order's id": [answer({ ...page, order_id: undefined }, [{}]), unread("payment page")],
    "without the order": [answer(page, [{ id: "OTHER" }]), unread("payment page")],
    "without any order": [answer(page, null), unread("payment page")],
    "with nothing beside the page": [() => square(say(200, { payment_link: page })).ask.link("KEY", {}), unread("payment page")],
    "refused": [() => square(say(400)).ask.link("KEY", {}), NO],
  });
  const s = square(say(400));
  await outcome(s.ask.link("KEY", { order: { location_id: "L" } }));
  assert.deepEqual([s.asked[0].method, s.asked[0].url, s.asked[0].body], ["POST", "/v2/online-checkout/payment-links", { idempotency_key: "KEY", order: { location_id: "L" } }]);
});

test("closing a page, and the order when Square leaves that open", async () => {
  const cancelled = { id: "O", state: "CANCELED" };
  const order = { id: "O 1", location_id: "L", version: 4, state: "OPEN", total_money: { amount: 500 }, fulfillments: [{ uid: "F", type: "PICKUP", state: "PROPOSED", pickup_details: { note: "x" } }] };
  await table({
    "closed with its order": [() => square(say(200, { id: "P", cancelled_order_id: "O" })).ask.unlink("P"), true],
    "closed, and the order left as it is": [() => square(say(200, { id: "P" })).ask.unlink("P"), false],
    "closed, and no order named": [() => square(say(200, { id: "P", cancelled_order_id: "" })).ask.unlink("P"), false],
    "a page that is gone already": [() => square(say(404)).ask.unlink("P"), false],
    "a page Square does not close": [() => square(say(409)).ask.unlink("P"), false],
    "cancelled": [() => square(say(200, { order: cancelled })).ask.cancel(order), cancelled],
    "not cancelled": [() => square(say(200, { order: { ...cancelled, state: "OPEN" } })).ask.cancel(order), null],
    "nothing said": [() => square(say(200, {})).ask.cancel(order), null],
    "paid meanwhile": [() => square(say(409)).ask.cancel(order), null],
  });
  const s = square(say(200, {}));
  await s.ask.unlink("P/1");
  await s.ask.cancel(order);
  await s.ask.cancel({ id: "O2", version: 1 });
  const [page, first, second] = s.asked;
  assert.deepEqual([page.method, page.url, page.body], ["DELETE", "/v2/online-checkout/payment-links/P%2F1", undefined]);
  // As it was read, with nothing of it changed but its state and its fulfilment's.
  assert.deepEqual([first.method, first.url, first.body.order], ["PUT", "/v2/orders/O%201", { location_id: "L", version: 4, state: "CANCELED", fulfillments: [{ uid: "F", state: "CANCELED" }] }]);
  assert.deepEqual(second.body.order, { version: 1, state: "CANCELED", fulfillments: [] });
  assert.match(first.body.idempotency_key, /^[0-9a-f-]{36}$/);
  assert.notEqual(first.body.idempotency_key, second.body.idempotency_key);
});

test("the catalog: a page at a time, by ids, and what is found for some words", async () => {
  const s = square(say(200, { objects: [{ id: "I" }, null], related_objects: [{ id: "T" }], cursor: "next" }));
  assert.deepEqual(await s.ask.items(500, "this"), { objects: [{ id: "I" }], related: [{ id: "T" }], cursor: "next" });
  await s.ask.items(500);
  assert.deepEqual(s.asked.map((a) => [a.url, a.body]), [
    ["/v2/catalog/search", { object_types: ["ITEM"], include_related_objects: true, limit: 500, cursor: "this" }],
    ["/v2/catalog/search", { object_types: ["ITEM"], include_related_objects: true, limit: 500 }],
  ]);
  for (const cursor of [undefined, "", 7]) assert.deepEqual(await square(say(200, { cursor })).ask.items(500), { objects: [], related: [], cursor: undefined });

  const ids = Array.from({ length: 2001 }, (_, i) => `I${i}`);
  const by = square(say(200, { objects: [{ id: "A" }] }), say(200, { objects: [{ id: "B" }], related_objects: [{ id: "T" }] }), say(200, {}));
  assert.deepEqual(await by.ask.objects(ids, true), { objects: [{ id: "A" }, { id: "B" }], related: [{ id: "T" }] });
  assert.deepEqual(by.asked.map((a) => [a.url, a.body.object_ids.length, a.body.include_related_objects]), [1000, 1000, 1].map((n) => ["/v2/catalog/batch-retrieve", n, true]));
  assert.deepEqual(by.asked.flatMap((a) => a.body.object_ids), ids);
  await by.ask.objects(["I1"]);
  assert.equal(by.asked[3].body.include_related_objects, false);

  const found = square(say(200, { items: [{ id: "I" }, {}, { id: 7 }], cursor: "next" }), say(200, {}));
  assert.deepEqual(await found.ask.find({ words: "oat latte", location: "L", types: ["REGULAR"] }), { ids: ["I"], cursor: "next" });
  assert.deepEqual(await found.ask.find({ words: "", category: "C", location: "L", types: ["REGULAR"] }, "next"), { ids: [], cursor: undefined });
  const always = { enabled_location_ids: ["L"], product_types: ["REGULAR"], archived_state: "ARCHIVED_STATE_NOT_ARCHIVED", limit: 100 };
  assert.deepEqual(found.asked.map((a) => [a.url, a.body]), [
    ["/v2/catalog/search-catalog-items", { text_filter: "oat latte", ...always }],
    ["/v2/catalog/search-catalog-items", { category_ids: ["C"], ...always, cursor: "next" }],
  ]);
});

test("what is in stock: every page of it, and only what is said of this location, in stock and in numbers", async () => {
  const count = (id: string | undefined, quantity: unknown, more: object = {}) => ({ catalog_object_id: id, state: "IN_STOCK", location_id: "L", quantity, ...more });
  const s = square(
    say(200, { counts: [count("A", "12"), count("B", "0.5"), count("C", "-3"), count("D", "5", { state: "WASTE" }), count("E", "5", { location_id: "ELSEWHERE" }), null], cursor: "next" }),
    say(200, { counts: [count("F", "1"), count("G", "a few"), count("H", 5), count("I", ""), count("J", "1e3"), count(undefined, "1")] }),
  );
  assert.deepEqual([...(await s.ask.counts(["A", "B"], "L"))], [["A", 12], ["B", 0.5], ["C", -3], ["F", 1]]);
  const asked = { catalog_object_ids: ["A", "B"], location_ids: ["L"], states: ["IN_STOCK"], limit: 1000 };
  assert.deepEqual(s.asked.map((a) => [a.url, a.body]), [
    ["/v2/inventory/counts/batch-retrieve", asked],
    ["/v2/inventory/counts/batch-retrieve", { ...asked, cursor: "next" }],
  ]);

  const many = square(say(200, {}));
  await many.ask.counts(Array.from({ length: 1001 }, (_, i) => `V${i}`), "L");
  assert.deepEqual(many.asked.map((a) => a.body.catalog_object_ids.length), [500, 500, 1]);
  // A cursor that never ends does.
  const endless = square(say(200, { cursor: "again" }));
  await endless.ask.counts(["A"], "L");
  assert.equal(endless.asked.length, 10);
});
