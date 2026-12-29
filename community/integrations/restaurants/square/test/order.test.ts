/** POST /v1/order: Square's own payment page for exactly the basket and the price that were signed, once, and only while the shop can still make it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ANA, BASE, HOUR, MIN, altered, line, makeApp, reported, type App } from "./helpers.ts";
import { SEATTLE, fernAndRye, id, juniper, objectOf } from "./shops.ts";
import type { Json, Shop } from "./square.ts";

/** Two small lattes with oat milk and a shot, and a croissant: $19.15 with tax (quote.test.ts). */
const BASKET = [line("Latte", { size: "Small", with: ["Milk / Oat milk", "Extras / Extra shot"], n: 2 }), line("Almond croissant")];
async function shopOpen(shop: Shop = juniper(), change: Record<string, string> = { lead: "15" }) {
  const app = makeApp({ shop });
  return { app, token: await app.connect(change) };
}
const made = (app: App) => app.square.to("/payment-links", "POST").map((c) => c.body as Json);
const open = async (app: App, url: string) => app.bizplug.browse(url.slice(BASE.length));
const refusal = (status: number, errors: Json[]) => new Response(JSON.stringify({ errors }), { status, headers: { "content-type": "application/json" } });

test("the customer is sent to Square's own page, which asks for the signed total", async () => {
  const { app, token } = await shopOpen();
  const r = await app.order(token, await app.offer(token, BASKET));
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state, "redirect");
  assert.match(r.json.url, /^https:\/\/square\.adapter\.example\/go\/[A-Za-z0-9_-]+$/);
  assert.match(r.json.id, /^[A-Za-z0-9_-]{1,128}$/);
  const page = await open(app, r.json.url);
  assert.equal(page.status, 302);
  const at = app.square.checkout(page.headers.get("location")!)!;
  assert.deepEqual(at.order.total_money, { amount: 1915, currency: "USD" });
});

test("what Square is asked to make, to the letter", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  const noted = BASKET.map((l, i) => (i ? l : { ...l, note: "extra hot" }));
  await app.order(token, q, { items: noted, note: "We come by <b>bike</b>." });
  const [{ idempotency_key, ...asked }] = made(app);
  const code = asked.payment_note.slice(-4);
  assert.match(code, /^[BCDGHJMPQRTVXY2346789]{4}$/);
  assert.match(idempotency_key, /^[A-Za-z0-9_-]{22,64}$/);
  const page = asked.checkout_options.redirect_url;
  assert.match(page, /^https:\/\/square\.adapter\.example\/order\/[A-Za-z0-9_-]{22}$/);
  assert.deepEqual(asked, {
    order: {
      location_id: SEATTLE,
      reference_id: `BizPlug ${code}`,
      ticket_name: `BizPlug ${code}`,
      source: { name: "BizPlug" },
      line_items: [
        { uid: "line-1", catalog_object_id: id("ITEM_VARIATION", "Latte / Small"), quantity: "2", modifiers: [id("MODIFIER", "Milk / Oat milk"), id("MODIFIER", "Extras / Extra shot")].sort().map((catalog_object_id) => ({ catalog_object_id })), note: "extra hot" },
        { uid: "line-2", catalog_object_id: id("ITEM_VARIATION", "Almond croissant / Regular"), quantity: "1" },
      ],
      fulfillments: [{ type: "PICKUP", pickup_details: { schedule_type: "ASAP", prep_time_duration: "PT15M", note: `BizPlug ${code}: We come by bike .` } }],
      pricing_options: { auto_apply_discounts: true, auto_apply_taxes: true },
    },
    checkout_options: { redirect_url: page, allow_tipping: false, enable_coupon: false, enable_loyalty: false, accepted_payment_methods: { bank_account: false } },
    payment_note: `BizPlug order ${code}`,
  });
});

test("a chosen time is a scheduled pickup, and only in dollars is there a bank transfer to switch off", async () => {
  const { app, token } = await shopOpen(fernAndRye(), { lead: "20" });
  // Tuesday noon in London.
  const q = await app.offer(token, [line("Flat white")], "2027-03-02T12:00:00Z");
  await app.order(token, q);
  const [asked] = made(app);
  assert.deepEqual(asked.order.fulfillments, [{ type: "PICKUP", pickup_details: { schedule_type: "SCHEDULED", pickup_at: "2027-03-02T12:00:00Z", prep_time_duration: "PT20M", note: asked.order.ticket_name } }]);
  assert.equal("accepted_payment_methods" in asked.checkout_options, false);
});

test("the shop reads the code in the pickup's note, before the customer's own words, which are never cut short for it", async () => {
  const { app, token } = await shopOpen();
  const noteOf = async (note?: string) => {
    const r = await app.order(token, await app.offer(token, BASKET), note ? { note } : {});
    assert.equal(r.json.state, "redirect", r.text);
    const { order } = made(app).at(-1)!;
    return [order.fulfillments[0].pickup_details.note, order.ticket_name];
  };
  const [none, only] = await noteOf();
  assert.equal(none, only);
  // Square takes 500 characters, as many as a customer may write. "No nuts, please" can be the last of them.
  const [both, title] = await noteOf("x".repeat(486));
  assert.equal(both, `${title}: ${"x".repeat(486)}`);
  assert.equal(both.length, 500);
  assert.equal((await noteOf("x".repeat(487)))[0], "x".repeat(487));
});

test("a customer BizPlug knows finds the page filled in", async () => {
  const { app, token } = await shopOpen();
  await app.order(token, await app.offer(token, BASKET), { customer: ANA });
  assert.deepEqual(made(app)[0].order.fulfillments[0].pickup_details.recipient, { display_name: "Ana Silva", email_address: "ana@example.com", phone_number: "+1 206 555 0100" });
  assert.equal("pre_populated_data" in made(app)[0], false);
});

test("contact details Square does not take are left for the customer to type, and the order goes on", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  app.square.hook.on = (c) => (c.body?.order?.fulfillments?.[0].pickup_details.recipient?.phone_number ? refusal(400, [{ category: "INVALID_REQUEST_ERROR", code: "INVALID_PHONE_NUMBER", detail: "+1 206 555 0100 is not a phone number", field: "order.fulfillments[0].pickup_details.recipient.phone_number" }]) : undefined);
  const r = await app.order(token, q, { customer: ANA });
  assert.equal(r.json.state, "redirect", r.text);
  const [first, second] = made(app);
  assert.deepEqual(second.order.fulfillments[0].pickup_details.recipient, { display_name: "Ana Silva" });
  assert.notEqual(second.idempotency_key, first.idempotency_key);
  assert.equal(app.square.links.size, 1);
});

test("a Square that wants a name gets the order's own when nobody gave one", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  app.square.hook.on = (c) => (c.path.endsWith("/payment-links") && !c.body.order.fulfillments[0].pickup_details.recipient ? refusal(400, [{ category: "INVALID_REQUEST_ERROR", code: "MISSING_REQUIRED_PARAMETER", field: "order.fulfillments[0].pickup_details.recipient.display_name" }]) : undefined);
  const r = await app.order(token, q);
  assert.equal(r.json.state, "redirect", r.text);
  const second = made(app)[1];
  assert.equal(second.order.fulfillments[0].pickup_details.recipient.display_name, second.order.ticket_name);
});

test("a shop Square makes no payment pages for is told why, and nobody is sent for a new price in vain", async () => {
  const { app, token } = await shopOpen();
  const weebly = refusal(400, [{ category: "INVALID_REQUEST_ERROR", code: "INVALID_EMAIL_ADDRESS", detail: "This account's email is linked to a current Weebly Account." }]);
  app.square.hook.on = (c) => (c.path.endsWith("/payment-links") ? weebly.clone() : undefined);
  for (const customer of [undefined, ANA]) {
    const r = await app.order(token, await app.offer(token, BASKET), customer && { customer });
    assert.equal(r.status, 409, r.text);
    assert.match(r.json.error.message, /has to link its Weebly account with its Square account/);
    assert.doesNotMatch(r.json.error.message, /new price/);
  }
  assert.equal(app.square.links.size, 0);
  // The same said of the customer's own address is no reason to turn anybody away.
  app.square.hook.on = (c) => (c.body?.order?.fulfillments?.[0].pickup_details.recipient?.email_address ? weebly.clone() : undefined);
  assert.equal((await app.order(token, await app.offer(token, BASKET), { customer: ANA })).json.state, "redirect");
});

test("Square made it and the answer got lost: asked again, it is the same page and not a second one", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  app.square.hook.on = (c) => (c.path.endsWith("/payment-links") ? "lost" : undefined);
  assert.equal((await app.order(token, q)).status, 503);
  app.square.hook.on = undefined;
  app.time.advance(2_000);
  const r = await app.order(token, q);
  assert.equal(r.json.state, "redirect", r.text);
  assert.equal(app.square.links.size, 1);
  assert.equal(app.square.orders.size, 1);
  const [first, second] = made(app);
  assert.deepEqual(second, first);
});

test("Square made it, the answer got lost, and then the customer writes another note: there is no second page", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  app.square.hook.on = (c) => (c.path.endsWith("/payment-links") ? "lost" : undefined);
  assert.equal((await app.order(token, q, { note: "Extra hot" })).status, 503);
  app.square.hook.on = undefined;
  app.time.advance(2_000);
  const r = await app.order(token, q, { note: "Not too hot" });
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.error.message, /ask for a new price/);
  assert.equal(app.square.links.size, 1);
  // As it was the first time, the order still goes through.
  assert.equal((await app.order(token, q, { note: "Extra hot" })).json.state, "redirect");
  assert.equal(app.square.links.size, 1);
});

test("pressed twenty times at once: one page; asked again an hour later: the same answer", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  const all = await Promise.all(Array.from({ length: 20 }, () => app.order(token, q)));
  const answers = all.filter((r) => r.status === 200);
  assert.ok(answers.length >= 1);
  assert.equal(new Set(answers.map((r) => r.text)).size, 1);
  assert.deepEqual([...new Set(all.map((r) => r.status))].filter((s) => s !== 200 && s !== 503), []);
  assert.equal(app.square.links.size, 1);
  app.time.advance(HOUR);
  assert.deepEqual((await app.order(token, q)).json, answers[0].json);
  assert.equal(app.square.links.size, 1);
});

test("two people with the same basket have two orders with two codes", async () => {
  const { app, token } = await shopOpen();
  const a = await app.checkout(token, BASKET);
  const b = await app.checkout(token, BASKET);
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.square, b.square);
  const [x, y] = made(app);
  assert.notEqual(x.order.ticket_name, y.order.ticket_name);
  assert.notEqual(x.checkout_options.redirect_url, y.checkout_options.redirect_url);
});

test("a price that changed since: nobody is asked to pay another total than the signed one", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  objectOf(app.shop, "ITEM_VARIATION", "Almond croissant / Regular").item_variation_data.price_money.amount += 1;
  const r = await app.order(token, q);
  assert.equal(r.status, 409, r.text);
  assert.equal(r.json.error.code, "unavailable");
  assert.match(r.json.error.message, /price/);
  assert.equal(app.square.links.size, 0);
  assert.equal(r.json.url, undefined);
});

/** An order where one thing of Square's answer to it, the payment page, is changed on its way here. */
async function altering(change: (answer: Json) => void) {
  const { app, token } = await shopOpen();
  const fetch: typeof app.square.fetch = async (url, init) => {
    const answer = await app.square.fetch(url, init);
    if (!url.endsWith("/payment-links")) return answer;
    const body = await answer.json();
    change(body);
    return Response.json(body);
  };
  const other = makeApp({ env: app.env, store: app.store, square: { ...app.square, fetch }, time: app.time });
  return { app, r: await other.order(token, await other.offer(token, BASKET)) };
}

test("a page that asks for anything but the signed total is closed, and its address reaches nobody", async () => {
  const usd = (amount: number) => ({ amount, currency: "USD" });
  const wrong: Record<string, (o: Json) => void> = {
    "a cent more": (o) => (o.total_money = usd(1916)),
    "a cent less": (o) => (o.total_money = usd(1914)),
    "another currency": (o) => (o.total_money.currency = "CAD"),
    "no total": (o) => delete o.total_money,
    "nothing due": (o) => (o.net_amount_due_money = usd(0)),
    "a cent more due": (o) => (o.net_amount_due_money = usd(1916)),
  };
  for (const [what, change] of Object.entries(wrong)) {
    const { app, r } = await altering((answer) => change(answer.related_resources.orders[0]));
    assert.equal(r.status, 409, `${what}: ${r.text}`);
    assert.equal(r.json.error.message, "The shop's prices changed since; ask for a new price.", what);
    assert.equal(made(app).length, 1, what);
    assert.equal(app.square.links.size, 0, what);
  }
});

test("a Square that names the total and not what is still due: nobody has paid yet, so it is the total", async () => {
  const { r } = await altering((answer) => delete answer.related_resources.orders[0].net_amount_due_money);
  assert.equal(r.json.state, "redirect", r.text);
});

test("what happened in the shop since the price was signed stops the order before anything is made", async () => {
  const left = (n: string) => (app: App) => void app.shop.counts.set(`${id("ITEM_VARIATION", "Almond croissant / Regular")}@${SEATTLE}`, n);
  const cases: [string, (app: App) => void, object[]?, string?][] = [
    ["Almond croissant has sold out", left("0")],
    ["only 2 of Almond croissant are left", left("2"), [line("Almond croissant", { n: 3 })]],
    ["Latte (Small) is no longer made that way", (app) => (objectOf(app.shop, "MODIFIER", "Milk / Oat milk").modifier_data.location_overrides = [{ location_id: SEATTLE, sold_out: true }])],
    ["Latte (Small) is no longer on the menu", (app) => (objectOf(app.shop, "ITEM", "Latte").item_data.is_archived = true)],
    ["Breakfast burrito is no longer served by the time it would be ready", (app) => app.time.advance(9 * MIN), [line("Breakfast burrito")], "2027-03-01T18:44:00Z"],
    ["the shop is closed by the time it would be ready", (app) => app.time.advance(9 * MIN), [line("Drip coffee")], "2027-03-02T01:38:00Z"],
  ];
  for (const [what, change, items = BASKET, start] of cases) {
    const { app, token } = await shopOpen();
    if (start) app.time.advance(Date.parse(start) - app.time.now());
    // Priced for a moment at which it could still be had.
    const q = await app.offer(token, items).catch((e: Error) => assert.fail(`${what}: ${e.message}`));
    change(app);
    const r = await app.order(token, q);
    assert.equal(r.status, 409, `${what}: ${r.text}`);
    assert.deepEqual(r.json.error, { code: "unavailable", message: `The shop can no longer make this order: ${what}. Ask for a new price.` });
    assert.equal(made(app).length, 0, what);
  }
});

test("a location that stopped trading since, or is gone from Square, has to be connected again", async () => {
  for (const [why, change] of [
    ["closed in Square", (l) => Object.assign(l, { status: "INACTIVE" })],
    ["Square does not have it any more", (l) => Object.assign(l, { id: "ANOTHER" })],
  ] as [string, (l: Json) => void][]) {
    const { app, token } = await shopOpen();
    const q = await app.offer(token, BASKET);
    change(app.shop.locations.find((l: Json) => l.id === SEATTLE)!);
    const r = await app.order(token, q);
    assert.deepEqual([r.status, r.json.error.message], [401, `The connected location cannot take orders (${why}): connect Square again and choose another.`]);
    assert.equal(made(app).length, 0);
  }
});

test("only what was signed, for this shop, in time and to be paid at Square, is ordered", async () => {
  const { app, token } = await shopOpen();
  const other = await app.connect({ lead: "15" }, "Ballard");
  const q = await app.offer(token, BASKET);
  const no = async (what: string, r: Promise<{ status: number; text: string }>) => assert.equal((await r).status, 400, what);
  await no("one croissant more", app.order(token, { ...q, items: [BASKET[0], line("Almond croissant", { n: 2 })] }));
  await no("another time", app.order(token, { ...q, when: "2027-03-01T20:00:00Z" }));
  await no("another connection", app.order(other, q));
  await no("paid some other way", app.order(token, q, { method: "host_confirms" }));
  await no("a changed offer", app.order(token, { ...q, jws: altered(q.jws, -4) }));
  app.time.advance(11 * MIN);
  await no("after its time", app.order(token, q));
  assert.equal(made(app).length, 0);
});

test("an answer that is not a payment page of Square's reaches no customer", async () => {
  const at = (url: string) => (answer: Json) => void (answer.payment_link.url = url);
  const wrong: Record<string, (answer: Json) => void> = {
    ...Object.fromEntries(["square.link.example", "example-square.link", "www.square.link", "square.site"].map((host) => [host, at(`https://${host}/u/abc`)])),
    "not https": at("http://square.link/u/abc"),
    "no page": (answer) => delete answer.payment_link.url,
    "no order": (answer) => delete answer.payment_link.order_id,
  };
  for (const [what, change] of Object.entries(wrong)) {
    const { r } = await altering(change);
    assert.equal(r.status, 503, `${what}: ${r.text}`);
    assert.match(r.json.error.message, /^Square's payment page /, what);
    assert.doesNotMatch(r.text, /square\.link/, what);
  }
  for (const url of ["https://square.link/u/abc", "https://sandbox.square.link/u/abc", "https://checkout.square.site/merchant/abc"]) {
    const { app, r } = await altering(at(url));
    assert.equal((await open(app, r.json.url)).headers.get("location"), url);
  }
});

test("the answer to an order cannot be written down: the customer gets to pay all the same, and the log names the adapter", async () => {
  const { app, token } = await shopOpen();
  const store = app.store as Required<typeof app.store>;
  const set = store.set.bind(store);
  store.set = async (key, value, ms) => {
    if (key.includes("made:")) throw new Error("the store is away");
    return set(key, value, ms);
  };
  assert.equal((await app.order(token, await app.offer(token, BASKET))).json.state, "redirect");
  assert.deepEqual(reported(), ["bizplug-square: an order was made but could not be recorded"]);
});

test("Square will not make the order: the customer asks for a new price, and reads nothing of Square's", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  app.square.hook.on = (c) => (c.path.endsWith("/payment-links") ? refusal(400, [{ category: "INVALID_REQUEST_ERROR", code: "INVALID_VALUE", detail: "merchant MLSEATTLE is on hold", field: "order.location_id" }]) : undefined);
  const r = await app.order(token, q);
  assert.equal(r.status, 409, r.text);
  assert.doesNotMatch(r.text, /MLSEATTLE|on hold/);
  app.square.hook.on = undefined;
  assert.equal((await app.order(token, q)).json.state, "redirect");
});

test("the way to the payment page ends while the order still makes sense", async () => {
  // Seattle is eight hours behind; the shop closes at 18:00, which is 02:00 UTC.
  const ends: [string, string, string, string, string?][] = [
    ["as soon as possible: a quarter of an hour after the price ran out", "2027-03-01T18:00:00Z", "asap", "2027-03-01T18:25:00Z"],
    ["at noon: when the kitchen has to start on it", "2027-03-01T18:00:00Z", "2027-03-01T20:00:00Z", "2027-03-01T19:45:00Z"],
    ["on Friday: tomorrow at this time, to be ordered again then", "2027-03-01T18:00:00Z", "2027-03-05T20:00:00Z", "2027-03-02T18:00:00Z"],
    ["shortly before closing: when it could no longer be ready", "2027-03-02T01:30:00Z", "asap", "2027-03-02T01:44:00Z"],
    ["at the last minute: five minutes to pay all the same", "2027-03-02T01:43:00Z", "asap", "2027-03-02T01:48:00Z"],
    ["shortly before the end of breakfast at eleven: when it would no longer be served", "2027-03-01T18:30:00Z", "asap", "2027-03-01T18:44:00Z", "Breakfast burrito"],
  ];
  for (const [what, now, when, end, more] of ends) {
    const { app, token } = await shopOpen();
    app.time.advance(Date.parse(now) - app.time.now());
    const { url } = await app.checkout(token, [line("Drip coffee"), ...(more ? [line(more)] : [])], when);
    app.time.advance(Date.parse(end) - app.time.now() - 1_000);
    assert.equal((await open(app, url)).status, 302, `${what}: a second before`);
    app.time.advance(1_001);
    assert.equal((await open(app, url)).status, 404, `${what}: after`);
  }
});

test("Square's name for an order may be long; the customer still gets to pay", async () => {
  const { app, token } = await shopOpen();
  const q = await app.offer(token, BASKET);
  app.square.hook.on = (c) => {
    if (!c.path.endsWith("/payment-links")) return undefined;
    const order = { id: "o".repeat(192), state: "DRAFT", ...app.square.price(app.shop, c.body.order) };
    return new Response(JSON.stringify({ payment_link: { id: "p".repeat(192), order_id: order.id, url: "https://square.link/u/abc" }, related_resources: { orders: [order] } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const r = await app.order(token, q);
  assert.equal(r.json.state, "redirect", r.text);
  assert.ok(r.json.id === undefined || r.json.id.length <= 128);
});
