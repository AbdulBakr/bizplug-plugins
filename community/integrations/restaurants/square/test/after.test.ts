/** After the order: where it stands as the shop moves it on, taking it back, and payment pages nobody paid at. */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { DAY, HOUR, MIN, altered, kinds, line, makeApp, reported, settled, type App } from "./helpers.ts";
import { juniper } from "./shops.ts";
import { squareError } from "./square.ts";

const COFFEE = [line("Drip coffee")];
async function ordered(when = "asap") {
  const app = makeApp({ shop: juniper() });
  const token = await app.connect({ lead: "15" });
  const o = await app.checkout(token, COFFEE, when);
  return { app, token, ...o, order: app.square.checkout(o.square)!.order.id as string };
}
const at = async (app: App, token: string, id: string) => (await app.state(token, id)).state;
const takeBack = (app: App, token: string, id: string) => app.bizplug.call("DELETE", `/v1/order/${id}`, { token });
const closings = (app: App) => app.square.to("/payment-links/", "DELETE");
const isOpen = (app: App, page: string) => app.square.checkout(page) !== null;
/** A Square that will not delete a page, nor cancel the order behind it. */
const closesNothing = (c: { method: string }) => (c.method === "DELETE" || c.method === "PUT" ? squareError(409, "CONFLICT") : undefined);
/** Time passes, for the adapter's clock and for its timers. */
async function pass(t: TestContext, app: App, ms: number) {
  app.time.advance(ms);
  t.mock.timers.tick(ms);
  await settled();
}

test("from the payment page to the counter, step by step", async () => {
  const { app, token, id, square, order } = await ordered();
  assert.equal(await at(app, token, id), "held");
  app.time.advance(2 * MIN);
  app.square.pay(square);
  assert.deepEqual(await app.state(token, id), { id, state: "confirmed", updated_at: "2027-03-01T18:02:00Z" });
  app.square.counter(order, "accept");
  assert.equal(await at(app, token, id), "accepted");
  app.square.counter(order, "ready");
  assert.equal(await at(app, token, id), "ready");
  app.time.advance(20 * MIN);
  app.square.counter(order, "collected");
  assert.deepEqual(await app.state(token, id), { id, state: "completed", updated_at: "2027-03-01T18:22:00Z" });
});

test("an order the shop cancels or turns down after it was paid says so", async () => {
  const steps = { cancel: "cancelled", fail: "declined" } as const;
  for (const [step, state] of Object.entries(steps)) {
    const { app, token, id, square, order } = await ordered();
    app.square.pay(square);
    app.square.counter(order, step as keyof typeof steps);
    assert.equal(await at(app, token, id), state);
  }
  const { app, token, id, square, order } = await ordered();
  app.square.pay(square);
  app.square.orders.get(order).state = "CANCELED";
  assert.equal(await at(app, token, id), "cancelled");
});

test("when it last changed is told as Square says it, and not at all when Square does not", async () => {
  const { app, token, id, order } = await ordered();
  const o = app.square.orders.get(order);
  o.updated_at = "2027-03-01T18:04:05.678Z";
  assert.deepEqual(await app.state(token, id), { id, state: "held", updated_at: "2027-03-01T18:04:05Z" });
  for (const none of [undefined, "", "yesterday"]) {
    o.updated_at = none;
    assert.deepEqual(await app.state(token, id), { id, state: "held" });
  }
});

// Square writes a refund on an order of its own and leaves the paid one as it was. Should it ever say all the same that
// something is due there, nobody is told that they have not paid.
test("what somebody paid for stays paid and is never closed here, whatever Square says is due", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, id, square, order } = await ordered();
  app.square.pay(square);
  app.square.orders.get(order).net_amount_due_money.amount = 100;
  assert.equal(await at(app, token, id), "confirmed");
  await pass(t, app, 26 * MIN);
  assert.equal(await at(app, token, id), "confirmed");
  assert.equal((await takeBack(app, token, id)).status, 409);
  assert.equal(app.square.orders.get(order).state, "OPEN");
  assert.equal(closings(app).length, 0);
});

test("an order id opens for the connection it was made for, and for nobody else", async () => {
  const { app, token, id, order } = await ordered();
  const other = await app.connect({ lead: "15" }, "Ballard");
  for (const [who, which] of [[other, id], [token, altered(id, 0)], [token, altered(id, 60)], [token, altered(id, -1)], [token, order], [token, "nonsense"]]) {
    assert.equal((await app.get(who, `/v1/order/${which}`)).status, 404);
    assert.equal((await takeBack(app, who, which)).status, 404);
  }
  app.square.orders.delete(order);
  assert.equal((await app.get(token, `/v1/order/${id}`)).status, 404);
  assert.equal((await takeBack(app, token, id)).status, 404);
  assert.equal(closings(app).length, 0);
});

test("taken back before paying: the page is closed for good, and saying it twice changes nothing", async () => {
  const { app, token, id, square } = await ordered();
  for (let i = 0; i < 2; i++) {
    const r = await takeBack(app, token, id);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json, { id, state: "released" });
  }
  assert.equal(app.square.pay(square), null);
  assert.equal(await at(app, token, id), "released");
  assert.equal(closings(app).length, 1);
});

test("what is paid cannot be taken back here", async () => {
  const { app, token, id, square, order } = await ordered();
  app.square.pay(square);
  const r = await takeBack(app, token, id);
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.error.code, "unavailable");
  assert.equal(app.square.orders.get(order).state, "OPEN");
  assert.equal(closings(app).length, 0);
});

test("paid in the very moment it is taken back: paid", async () => {
  const { app, token, id, square } = await ordered();
  app.square.hook.on = (c) => void (c.method === "DELETE" && app.square.pay(square));
  assert.equal((await takeBack(app, token, id)).status, 409);
  assert.equal(await at(app, token, id), "confirmed");
  // Nobody tries to cancel what is paid.
  assert.equal(app.square.to("/v2/orders/", "PUT").length, 0);
});

// A refused card leaves the order open at Square. Deleting the payment page then neither cancels the order nor closes
// the page: the customer, or whoever opens it hours later, could still pay.
test("a refused card changes nothing for the customer: the page waits for another one", async () => {
  const { app, token, id, square } = await ordered();
  app.square.refuse(square);
  assert.equal(await at(app, token, id), "held");
  assert.ok(app.square.pay(square));
  assert.equal(await at(app, token, id), "confirmed");
});

test("a page where a card was refused is closed like any other when its time is over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, id, square, order } = await ordered();
  app.square.refuse(square);
  await pass(t, app, 26 * MIN);
  assert.equal(app.square.pay(square), null);
  assert.equal(app.square.orders.get(order).state, "CANCELED");
  // Nobody paid, so nobody is told that the shop cancelled something and owes them money.
  assert.equal(await at(app, token, id), "released");
});

test("taken back after a refused card, and closed when the shop disconnects: no card works there any more", async () => {
  const one = await ordered();
  one.app.square.refuse(one.square);
  const r = await takeBack(one.app, one.token, one.id);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state, "released");
  assert.equal(one.app.square.pay(one.square), null);

  const two = await ordered();
  two.app.square.refuse(two.square);
  assert.equal((await two.app.bizplug.call("DELETE", "/v1/connect", { token: two.token })).status, 200);
  assert.equal(two.app.square.pay(two.square), null);
});

test("Square refuses to delete a page: its order is cancelled all the same, and nobody can pay there", async () => {
  const { app, token, id, square } = await ordered();
  app.square.hook.on = (c) => (c.method === "DELETE" ? squareError(409, "CONFLICT") : undefined);
  const r = await takeBack(app, token, id);
  assert.deepEqual([r.status, r.json.state], [200, "released"]);
  assert.equal(app.square.pay(square), null);
});

test("a page where a card was refused is gone, and Square drops out before its order is: that is made up for", async () => {
  const { app, token, id, square } = await ordered();
  app.square.refuse(square);
  app.square.hook.on = (c) => (c.method === "PUT" ? "down" : undefined);
  assert.equal((await takeBack(app, token, id)).status, 503);
  assert.equal(isOpen(app, square), true);
  app.square.hook.on = undefined;
  const again = await takeBack(app, token, id);
  assert.deepEqual([again.status, again.json.state], [200, "released"]);
  assert.equal(app.square.pay(square), null);
});

test("one more card is refused in the very moment the page is closed: closed all the same", async () => {
  const { app, token, id, square } = await ordered();
  app.square.refuse(square);
  app.square.hook.on = (c) => {
    if (c.method !== "PUT") return undefined;
    app.square.hook.on = undefined;
    app.square.refuse(square);
    return undefined;
  };
  assert.equal((await takeBack(app, token, id)).json.state, "released");
  assert.equal(app.square.pay(square), null);
});

test("another card goes through in the very moment the page is closed: paid, and never cancelled", async () => {
  const { app, token, id, square, order } = await ordered();
  app.square.refuse(square);
  app.square.hook.on = (c) => void (c.method === "PUT" && app.square.pay(square));
  const r = await takeBack(app, token, id);
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.error.message, /has been paid for/);
  assert.equal(await at(app, token, id), "confirmed");
  assert.equal(app.square.orders.get(order).fulfillments[0].state, "PROPOSED");
});

test("a page that stays open is not called paid, and closing it is tried again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, id, square } = await ordered();
  app.square.refuse(square);
  app.square.hook.on = (c) => (c.method === "PUT" ? squareError(400, "INVALID_VALUE") : undefined);
  const r = await takeBack(app, token, id);
  assert.equal(r.status, 503, r.text);
  assert.equal(r.json.error.code, "upstream_unavailable");
  assert.doesNotMatch(r.json.error.message, /has been paid/);
  await pass(t, app, 26 * MIN);
  assert.equal(await at(app, token, id), "held");
  app.square.hook.on = undefined;
  await pass(t, app, 5 * MIN);
  assert.equal(app.square.pay(square), null);
});

test("nobody pays tonight for a coffee as soon as possible: the page is closed when its time is over", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, id, square, order } = await ordered();
  // The price ran out after ten minutes; paying was possible for another fifteen, and a second.
  await pass(t, app, 25 * MIN);
  assert.equal(isOpen(app, square), true);
  await pass(t, app, 1_000);
  assert.equal(isOpen(app, square), false);
  assert.equal(app.square.orders.get(order).state, "CANCELED");
  assert.equal(await at(app, token, id), "released");
});

test("pages that end one after the other are each closed on time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, square } = await ordered();
  await pass(t, app, 2 * MIN);
  const next = await app.checkout(token, COFFEE);
  await pass(t, app, 24 * MIN);
  assert.deepEqual([isOpen(app, square), isOpen(app, next.square)], [false, true]);
  await pass(t, app, 2 * MIN);
  assert.equal(isOpen(app, next.square), false);
});

test("a page that is paid at or closed is forgotten: Square is asked about it once, and never again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, square } = await ordered();
  const paid = await app.checkout(token, COFFEE);
  app.square.pay(paid.square);
  await pass(t, app, 26 * MIN);
  assert.equal(isOpen(app, square), false);
  const asked = app.square.calls.length;
  for (let i = 0; i < 12; i++) await pass(t, app, 5 * MIN);
  await app.get(token, "/v1/status");
  await settled();
  assert.deepEqual(app.square.calls.slice(asked).map((c) => c.path), [`/v2/locations/${app.shop.locations[0].id}`]);
});

test("a page made twice, because the first answer was lost, is closed once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = makeApp({ shop: juniper() });
  const token = await app.connect({ lead: "15" });
  const store = app.store as Required<typeof app.store>;
  const set = store.set.bind(store);
  store.set = async (key, value, ms) => {
    if (key.includes("page:")) throw new Error("the store is away");
    return set(key, value, ms);
  };
  const q = await app.offer(token, COFFEE);
  assert.equal((await app.order(token, q)).status, 503);
  assert.deepEqual(reported(), ["bizplug-square: unexpected error Error"]);
  store.set = set;
  app.time.advance(2_000);
  assert.equal((await app.order(token, q)).status, 200);
  await pass(t, app, 26 * MIN);
  assert.equal(closings(app).length, 1);
});

test("a page that outlived a restart of the adapter is closed with the shop's next order", async () => {
  const { app, token, square } = await ordered();
  app.time.advance(HOUR);
  const again = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  const next = await again.checkout(token, COFFEE);
  assert.equal(isOpen(app, square), false);
  assert.equal(isOpen(app, next.square), true);
});

test("after a restart anything asked of the shop is enough: nobody has to order first", async () => {
  const ask = {
    "its status": (app: App, token: string) => app.get(token, "/v1/status"),
    "its address": (app: App, token: string) => app.get(token, "/v1/location"),
    "its menu": (app: App, token: string) => app.get(token, "/v1/menu"),
    "a price": (app: App, token: string) => app.quote(token, COFFEE),
  };
  for (const [what, question] of Object.entries(ask)) {
    const { app, token, square } = await ordered();
    app.time.advance(HOUR);
    const again = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
    assert.equal((await question(again, token)).status, 200);
    await settled();
    assert.equal(isOpen(app, square), false, what);
  }
});

test("two orders in the same moment are both remembered across a restart", async () => {
  const { app, token } = await ordered();
  const pages = await Promise.all(Array.from({ length: 8 }, () => app.checkout(token, COFFEE)));
  app.time.advance(HOUR);
  const again = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  await again.quote(token, COFFEE);
  await settled();
  assert.deepEqual(pages.map((o) => isOpen(app, o.square)), pages.map(() => false));
});

test("two hundred open pages are remembered, the last ones", async () => {
  const { app, token, square } = await ordered();
  for (let i = 0; i < 200; i++) await app.order(token, await app.offer(token, COFFEE));
  app.time.advance(HOUR);
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  assert.deepEqual([closings(app).length, isOpen(app, square)], [200, true]);
});

test("a customer who orders does not wait until Square has closed somebody's old page", async () => {
  const { app, token, square } = await ordered();
  app.time.advance(HOUR);
  app.square.hook.on = (c) => (c.method === "DELETE" ? new Promise<never>(() => undefined) : undefined);
  const next = await app.checkout(token, COFFEE);
  assert.equal(isOpen(app, next.square), true);
  assert.equal(isOpen(app, square), true);
});

test("a page Square did not close at once is tried again by itself, until the shop's access ends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, square } = await ordered();
  app.square.hook.on = (c) => (c.method === "DELETE" ? "down" : undefined);
  await pass(t, app, 26 * MIN);
  assert.equal(isOpen(app, square), true);
  app.square.hook.on = undefined;
  await pass(t, app, 5 * MIN);
  assert.equal(isOpen(app, square), false);

  const other = await ordered();
  other.app.square.disconnect(other.app.shop.merchant);
  await pass(t, other.app, 26 * MIN);
  const asked = other.app.square.calls.length;
  await pass(t, other.app, HOUR);
  assert.equal(other.app.square.calls.length, asked);
});

test("the adapter's own store is away just when a page should be closed: five minutes later it is, and nobody had to ask", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, square } = await ordered();
  const store = app.store as Required<typeof app.store>;
  const get = store.get.bind(store);
  store.get = async () => {
    throw new Error("the store is away");
  };
  await pass(t, app, 26 * MIN);
  assert.equal(isOpen(app, square), true);
  store.get = get;
  await pass(t, app, 5 * MIN);
  assert.equal(isOpen(app, square), false);
});

test("a shop that took BizPlug out of its Square account: one refusal counts for all its open pages, and for five minutes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token } = await ordered();
  for (let i = 0; i < 24; i++) await app.checkout(token, COFFEE);
  app.square.disconnect(app.shop.merchant);
  app.time.advance(HOUR);
  const asked = () => app.square.to("/v2/orders/", "GET").length;
  const customers = async () => {
    for (let i = 0; i < 5; i++) assert.equal((await app.quote(token, COFFEE)).status, 401);
    await settled();
  };
  await customers();
  const once = asked();
  assert.ok(once > 0 && once <= 10, `asked ${once} times`);
  await customers();
  assert.equal(asked(), once);
  // Later the next one who comes by has it tried again, and nobody else does.
  t.mock.timers.tick(5 * MIN);
  await settled();
  assert.equal(asked(), once);
  await customers();
  assert.equal(asked(), 2 * once);
});

test("a page found open days later, after a restart, gets more than one try", async (t) => {
  const { app, token, square } = await ordered();
  app.time.advance(2 * DAY);
  const again = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  app.square.hook.on = (c) => (c.method === "DELETE" ? "down" : undefined);
  await again.quote(token, COFFEE);
  await settled();
  assert.equal(isOpen(app, square), true);
  app.square.hook.on = undefined;
  await pass(t, app, 5 * MIN);
  assert.equal(isOpen(app, square), false);
});

test("asked about an order nobody paid in time, the page is closed before the answer", async () => {
  const { app, token, id, square } = await ordered();
  app.time.advance(HOUR);
  assert.equal(await at(app, token, id), "released");
  assert.equal(isOpen(app, square), false);
});

test("a paid order is left alone, however late it gets", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, id, square, order } = await ordered();
  app.square.pay(square);
  await pass(t, app, HOUR);
  await app.checkout(token, COFFEE);
  assert.equal(await at(app, token, id), "confirmed");
  assert.equal(app.square.orders.get(order).state, "OPEN");
  assert.equal(closings(app).length, 0);
});

test("while Square closes nothing, orders are made all the same, and it is asked once every five minutes, however many come", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token, square } = await ordered();
  app.square.hook.on = (c) => (c.method === "DELETE" ? "down" : undefined);
  await pass(t, app, 26 * MIN);
  assert.equal(closings(app).length, 1);
  for (let i = 0; i < 5; i++) await app.checkout(token, COFFEE);
  await Promise.all(Array.from({ length: 5 }, () => app.quote(token, COFFEE)));
  await settled();
  assert.equal(closings(app).length, 1);
  await pass(t, app, 5 * MIN);
  assert.equal(closings(app).length, 2);
  app.square.hook.on = undefined;
  await pass(t, app, 5 * MIN);
  assert.equal(isOpen(app, square), false);
  assert.equal(closings(app).length, 3);
});

test("a page that is being closed is not closed a second time by the next customer", async () => {
  const { app, token, square } = await ordered();
  app.time.advance(HOUR);
  let go!: () => void;
  const held = new Promise<undefined>((ok) => (go = () => ok(undefined)));
  app.square.hook.on = (c) => (c.method === "DELETE" ? held : undefined);
  await Promise.all(Array.from({ length: 4 }, () => app.quote(token, COFFEE)));
  await settled();
  assert.equal(closings(app).length, 1);
  go();
  await settled();
  assert.equal(isOpen(app, square), false);
});

test("a page Square will not close is given up a day later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token } = await ordered();
  app.square.hook.on = closesNothing;
  const hours = async (n: number) => {
    for (let i = 0; i < n * 12; i++) await pass(t, app, 5 * MIN);
  };
  await hours(20);
  assert.ok(closings(app).length > 200);
  await hours(6);
  const asked = closings(app).length;
  await hours(2);
  await app.quote(token, COFFEE);
  await settled();
  assert.equal(closings(app).length, asked);
});

test("a page for tomorrow is not given up for the trouble Square had with another one all day", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token } = await ordered();
  // Can be paid for a day.
  const { square } = await app.checkout(token, COFFEE, "2027-03-03T20:00:00Z");
  const hours = async (n: number) => {
    for (let i = 0; i < n * 12; i++) await pass(t, app, 5 * MIN);
  };
  app.square.hook.on = closesNothing;
  await hours(25);
  assert.equal(isOpen(app, square), true);
  app.square.hook.on = undefined;
  await hours(1);
  assert.equal(isOpen(app, square), false);
});

test("after a disconnect Square is asked for nothing any more, also when it did not answer then", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token } = await ordered();
  // Another plug-in of the same account keeps the permission alive.
  await app.connect({ lead: "15" }, "Ballard");
  app.square.hook.on = (c) => (c.method === "DELETE" ? "down" : undefined);
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  app.square.hook.on = undefined;
  assert.equal(kinds(app.store).has("unpaid"), false);
  const asked = app.square.calls.length;
  for (let i = 0; i < 24; i++) await pass(t, app, 5 * MIN);
  assert.deepEqual(app.square.calls.slice(asked).map((c) => `${c.method} ${c.path}`), []);
});

test("an order made in the moment its shop disconnects cannot be paid for, and Square is asked for nothing later", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const app = makeApp({ shop: juniper() });
  const token = await app.connect({ lead: "15" });
  await app.connect({ lead: "15" }, "Ballard");
  const q = await app.offer(token, COFFEE);
  app.square.hook.on = async (c) => {
    if (c.path.endsWith("/payment-links")) {
      app.square.hook.on = undefined;
      await app.bizplug.call("DELETE", "/v1/connect", { token });
    }
    return undefined;
  };
  const r = await app.order(token, q);
  if (r.status === 200) assert.equal((await app.bizplug.browse(new URL(r.json.url).pathname)).status, 404);
  const asked = app.square.calls.length;
  await pass(t, app, HOUR);
  assert.deepEqual(app.square.calls.slice(asked).map((c) => `${c.method} ${c.path}`), []);
});

test("an order that another machine makes while the shop disconnects is not handed out", async () => {
  const app = makeApp({ shop: juniper() });
  const token = await app.connect({ lead: "15" });
  await app.connect({ lead: "15" }, "Ballard");
  // Square has made the page, and the shop disconnects before the answer arrives.
  let asked = Infinity;
  const slow = async (...call: Parameters<typeof app.square.fetch>) => {
    const answer = await app.square.fetch(...call);
    if (call[0].endsWith("/payment-links")) {
      await app.bizplug.call("DELETE", "/v1/connect", { token });
      asked = app.square.calls.length;
    }
    return answer;
  };
  const other = makeApp({ env: app.env, store: app.store, square: { ...app.square, fetch: slow }, time: app.time });
  const r = await other.order(token, await other.offer(token, COFFEE));
  assert.equal(r.status, 401, r.text);
  // Nobody has the address of that page, and the shop has left: Square is asked for nothing more.
  assert.deepEqual(app.square.calls.slice(asked).map((c) => `${c.method} ${c.path}`), []);
});

test("a list another machine is changing is waited for, two seconds at most, and its lock is left to it", async (t) => {
  const app = makeApp({ shop: juniper() });
  const token = await app.connect({ lead: "15" });
  const store = app.store as Required<typeof app.store>;
  const [add, remove] = [store.add.bind(store), store.delete.bind(store)];
  const removed: string[] = [];
  store.add = async (key, value, ms) => (key.endsWith(":changing") ? false : add(key, value, ms));
  store.delete = async (key) => (removed.push(key), remove(key));
  const q = await app.offer(token, COFFEE);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let answer: Awaited<ReturnType<App["order"]>> | undefined;
  void app.order(token, q).then((r) => (answer = r));
  let waited = 0;
  for (; !answer && waited < 5_000; waited += 20) {
    await settled();
    t.mock.timers.tick(20);
  }
  assert.equal(answer?.json.state, "redirect");
  assert.ok(waited > 1_500 && waited < 2_500, String(waited));
  assert.deepEqual(removed.filter((k) => k.endsWith(":changing")), []);
});

test("a list another machine has changed is changed right after it, and the lock given back", async () => {
  const app = makeApp({ shop: juniper() });
  const token = await app.connect({ lead: "15" });
  const store = app.store as Required<typeof app.store>;
  const add = store.add.bind(store);
  let tries = 0;
  store.add = async (key, value, ms) => (key.endsWith(":changing") && ++tries < 4 ? false : add(key, value, ms));
  await app.checkout(token, COFFEE);
  assert.equal(tries, 4);
  await app.checkout(token, COFFEE);
  assert.equal(tries, 5);
});

test("a shop that disconnects leaves no open pages, and only then loses its access", async () => {
  const { app, token, url, square } = await ordered();
  const paid = await app.checkout(token, COFFEE);
  app.square.pay(paid.square);
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal(isOpen(app, square), false);
  assert.equal(isOpen(app, paid.square), true);
  assert.equal(app.square.grants.size, 0);
  assert.equal((await app.bizplug.browse(new URL(url).pathname)).status, 404);
});

test("one answer of Square's gets lost while a shop disconnects: no page stays open", async () => {
  const { app, token, square } = await ordered();
  app.square.hook.on = (c) => {
    if (c.method !== "DELETE") return undefined;
    app.square.hook.on = undefined;
    return "down";
  };
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal(isOpen(app, square), false);
});

test("a shop that disconnects just when its access ran out leaves no open pages either", async () => {
  const { app, token, square } = await ordered();
  app.square.expireAccess();
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal(isOpen(app, square), false);
});

test("nor does one that disconnects while somebody's question is getting it new access", async () => {
  const { app, token, square } = await ordered();
  // Another plug-in of the same account keeps the permission alive.
  await app.connect({}, "Ballard");
  app.square.expireAccess();
  let gone: ReturnType<typeof app.bizplug.call> | undefined;
  app.square.hook.on = async (c) => {
    if (c.path !== "/oauth2/token" || gone) return undefined;
    gone = app.bizplug.call("DELETE", "/v1/connect", { token });
    await settled();
    return undefined;
  };
  await app.get(token, "/v1/status");
  assert.equal((await gone!).status, 200);
  assert.equal(isOpen(app, square), false);
  await settled();
  assert.equal(app.square.access.size, 0);
});

test("however many pages are open when a shop disconnects, each is closed once, ten at a time", async () => {
  const { app, token } = await ordered();
  const pages = await Promise.all(Array.from({ length: 34 }, () => app.checkout(token, COFFEE)));
  let [now, most] = [0, 0];
  app.square.hook.on = async (c) => {
    if (c.method !== "DELETE") return undefined;
    most = Math.max(most, ++now);
    await settled();
    now--;
    return undefined;
  };
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal(pages.filter((o) => isOpen(app, o.square)).length, 0);
  assert.deepEqual([closings(app).length, most], [35, 10]);
});

test("a shop can disconnect while its list of open pages cannot be read", async () => {
  const { app, token } = await ordered();
  const store = app.store as Required<typeof app.store>;
  const get = store.get.bind(store);
  store.get = async (key) => {
    if (key.includes("unpaid:")) throw new Error("the store is away");
    return get(key);
  };
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal(app.square.grants.size, 0);
});

test("nor is Square asked for anything later when nothing kept for the shop could be read at the disconnect", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { app, token } = await ordered();
  const store = app.store as Required<typeof app.store>;
  const get = store.get.bind(store);
  store.get = async (key) => {
    if (/unpaid:|seat:/.test(key)) throw new Error("the store is away");
    return get(key);
  };
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  store.get = get;
  const asked = app.square.calls.length;
  await pass(t, app, 26 * MIN);
  assert.deepEqual(app.square.calls.slice(asked).map((c) => `${c.method} ${c.path}`), []);
});

test("a shop can disconnect while Square does not answer", async () => {
  const { app, token } = await ordered();
  app.square.hook.on = () => "down";
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal((await app.get(token, "/v1/status")).status, 401);
});
