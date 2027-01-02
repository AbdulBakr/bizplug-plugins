/** POST /v1/quote: the basket priced by Square itself, taxes and automatic discounts included, and signed only when it adds up. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN, line, makeApp, type App } from "./helpers.ts";
import { SEATTLE, fernAndRye, hoshi, id, item, juniper, objectOf, pricedIn, variation } from "./shops.ts";
import type { Json, Shop } from "./square.ts";

const OAT_SHOT = { size: "Small", with: ["Milk / Oat milk", "Extras / Extra shot"] };
async function shopOpen(shop: Shop = juniper(), change: Record<string, string | string[]> = { lead: "15" }) {
  const app = makeApp({ shop });
  return { app, token: await app.connect(change) };
}
const problems = async (app: App, token: string, items: object[], when = "asap", more: object = {}) => {
  const r = await app.quote(token, items, when, more);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.state, "unavailable", r.text);
  assert.equal(r.json.offer, undefined);
  return r.json.problems;
};

test("two lattes with oat milk and a shot, and a croissant: $19.15, tax and all, signed", async () => {
  const { app, token } = await shopOpen();
  const { offer } = await app.offer(token, [line("Latte", { ...OAT_SHOT, n: 2 }), line("Almond croissant")]);
  // 4.75 + 0.80 + 1.00 is 6.55 each. Seattle's 10.35% is 1.36 on 13.10 and 0.44 on 4.25.
  assert.deepEqual(offer.lines, [
    {
      item: id("ITEM", "Latte"),
      variant: id("ITEM_VARIATION", "Latte / Small"),
      name: "Latte (Small)",
      options: [{ id: id("MODIFIER", "Milk / Oat milk"), name: "Oat milk", price: 80 }, { id: id("MODIFIER", "Extras / Extra shot"), name: "Extra shot", price: 100 }].sort((a, b) => (a.id < b.id ? -1 : 1)),
      quantity: 2,
      unit_price: 655,
      total: 1310,
      tax_rate: 10.35,
    },
    { item: id("ITEM", "Almond croissant"), name: "Almond croissant", options: [], quantity: 1, unit_price: 425, total: 425, tax_rate: 10.35 },
  ]);
  assert.deepEqual(offer.price, {
    currency: "USD",
    minor_unit: true,
    exact: true,
    tax_included: false,
    subtotal: 1735,
    charges: [],
    discounts: [],
    taxes: [{ label: "Seattle sales tax", rate: 10.35, amount: 180, included: false }],
    total: 1915,
  });
  assert.deepEqual(offer.ordering, { methods: ["partner_link"], payment: "partner" });
  assert.deepEqual(offer.availability, { available: true });
  assert.deepEqual(offer.fulfilment, { type: "pickup", when: "asap", ready_at: "2027-03-01T18:15:00Z" });
  assert.equal(offer.valid_until, "2027-03-01T18:10:00Z");
});

test("London: the VAT is inside the price, and bread has none", async () => {
  const { app, token } = await shopOpen(fernAndRye());
  const { offer } = await app.offer(token, [line("Flat white", { n: 2 }), line("Sourdough loaf")]);
  assert.deepEqual(offer.price, {
    currency: "GBP",
    minor_unit: true,
    exact: true,
    tax_included: true,
    subtotal: 1200,
    charges: [],
    discounts: [],
    taxes: [{ label: "VAT", rate: 20, amount: 120, included: true }],
    total: 1200,
  });
  assert.equal("tax_rate" in offer.lines[1], false);
});

test("a discount the shop set up in Square is in the signed price, by its name", async () => {
  const shop = juniper();
  shop.rules.push({ name: "Happy Monday", percentage: "10", on: [id("ITEM_VARIATION", "Drip coffee / Regular")] });
  const { app, token } = await shopOpen(shop);
  const { offer } = await app.offer(token, [line("Drip coffee", { n: 2 }), line("Ethiopia Guji", { size: "12 oz, Whole bean" })]);
  // 7.00 less 0.70, and 10.35% of 6.30 is 0.65. The beans carry no tax.
  assert.equal(offer.price.subtotal, 2600);
  assert.deepEqual(offer.price.discounts, [{ label: "Happy Monday", amount: 70 }]);
  assert.deepEqual(offer.price.taxes, [{ label: "Seattle sales tax", rate: 10.35, amount: 65, included: false }]);
  assert.equal(offer.price.total, 2595);
  // The prices in the lines are the menu's; the discount stands by itself.
  assert.deepEqual(offer.lines.map((l: Json) => l.total), [700, 1900]);
});

test("a service charge is named and counted, with the tax on it", async () => {
  const shop = juniper();
  shop.charges.push({ name: "Packaging", percentage: "5", taxed: [id("TAX", "Seattle sales tax")] }, { name: null, percentage: "2" });
  const { app, token } = await shopOpen(shop);
  const { offer } = await app.offer(token, [line("Avocado toast")]);
  // 5% of 11.50 is 0.575: half a cent goes to the even 0.58; 2% is 0.23. Tax: 1.19 on the toast and 0.06 on the packaging.
  assert.deepEqual(offer.price.charges, [{ label: "Packaging", amount: 58 }, { label: "Service charge", amount: 23 }]);
  assert.deepEqual(offer.price.taxes.map((t: Json) => t.amount), [125]);
  assert.equal(offer.price.total, 1150 + 58 + 23 + 125);
});

test("yen are whole, and the tax inside them is told by its rate", async () => {
  const { app, token } = await shopOpen(hoshi());
  const { offer } = await app.offer(token, [line("ブレンドコーヒー", { n: 2 }), line("マグカップ")], "2027-03-02T03:00:00Z");
  // 1,160 with 8% in it is 85.9 of tax; 2,350 with 10% is 213.6.
  assert.deepEqual(offer.price.taxes, [{ label: "消費税", rate: 10, amount: 214, included: true }, { label: "軽減税率", rate: 8, amount: 86, included: true }]);
  assert.equal(offer.price.total, 3510);
  assert.equal(offer.price.currency, "JPY");
});

test("Square prices exactly what the order will be: this location, its taxes and discounts, this pickup", async () => {
  const { app, token } = await shopOpen();
  await app.offer(token, [line("Latte", { ...OAT_SHOT, n: 2 })]);
  const [asked] = app.square.to("/v2/orders/calculate");
  assert.deepEqual(asked.body, {
    order: {
      location_id: SEATTLE,
      line_items: [{ uid: "line-1", catalog_object_id: id("ITEM_VARIATION", "Latte / Small"), quantity: "2", modifiers: [id("MODIFIER", "Milk / Oat milk"), id("MODIFIER", "Extras / Extra shot")].sort().map((catalog_object_id) => ({ catalog_object_id })) }],
      fulfillments: [{ type: "PICKUP", pickup_details: { schedule_type: "ASAP", prep_time_duration: "PT15M" } }],
      pricing_options: { auto_apply_discounts: true, auto_apply_taxes: true },
    },
  });
  assert.equal(app.square.orders.size, 0);
});

test("nothing that is asked changes anything at Square", async () => {
  const { app, token } = await shopOpen();
  await app.get(token, "/v1/menu");
  await app.offer(token, [line("Drip coffee")]);
  const writes = app.square.calls.filter((c) => c.method !== "GET" && !/search|batch-retrieve|calculate/.test(c.path));
  assert.deepEqual(writes, []);
});

test("what cannot be ordered is said line by line", async () => {
  const { app, token } = await shopOpen();
  const milk = ["Milk / Whole milk"];
  const found = await problems(app, token, [
    line("Latte", { size: "Small", with: milk }),
    line("Pumpkin loaf"),
    line("Latte", { with: milk }),
    line("Latte", { size: "Small" }),
    line("Latte", { size: "Small", with: ["Milk / Whole milk", "Milk / Oat milk"] }),
    line("Latte", { size: "Small", with: ["Milk / Almond milk"] }),
    line("Cold brew"),
    line("Loose tea"),
    line("Birthday cake"),
    { ...line("Latte", { with: milk }), variant: id("ITEM_VARIATION", "Cold brew / Regular") },
    line("Ethiopia Guji", { size: "2 lb, Filter" }),
  ]);
  assert.deepEqual(found.map((p: Json) => [p.line, p.reason]), [
    [1, "unknown_item"],
    [2, "variant_required"],
    [3, "options_required"],
    [4, "too_many_options"],
    [5, "unknown_option"],
    [6, "sold_out"],
    [7, "no_price"],
    [8, "no_price"],
    [9, "unknown_item"],
    [10, "sold_out"],
  ]);
  assert.equal(found[0].item, id("ITEM", "Pumpkin loaf"));
  assert.equal(app.square.to("calculate").length, 0);
});

test("things this shop left out of its plug-in cannot be ordered by their id either", async () => {
  const { app, token } = await shopOpen();
  assert.deepEqual((await problems(app, token, [line("House red"), line("Gift card"), line("Ballard bagel")])).map((p: Json) => p.reason), ["unknown_item", "unknown_item", "unknown_item"]);
});

test("a thing sold in one size may name it or not", async () => {
  const { app, token } = await shopOpen();
  const { offer } = await app.offer(token, [line("Drip coffee"), line("Drip coffee", { size: "Regular" })]);
  assert.deepEqual(offer.lines.map((l: Json) => l.name), ["Drip coffee", "Drip coffee"]);
  assert.equal(offer.lines[1].variant, id("ITEM_VARIATION", "Drip coffee / Regular"));
});

test("six croissants are left, whichever lines they are on", async () => {
  const { app, token } = await shopOpen();
  await app.offer(token, [line("Almond croissant", { n: 4 }), line("Almond croissant", { n: 2 })]);
  const found = await problems(app, token, [line("Almond croissant", { n: 4 }), line("Drip coffee"), line("Almond croissant", { n: 3 })]);
  assert.deepEqual(found, [
    { line: 0, item: id("ITEM", "Almond croissant"), reason: "insufficient_stock", stock: 6 },
    { line: 2, item: id("ITEM", "Almond croissant"), reason: "insufficient_stock", stock: 6 },
  ]);
});

test("as soon as possible means the shop is there now and still there when it is ready", async () => {
  const { app, token } = await shopOpen();
  const drip = [line("Drip coffee")];
  const at = async (time: string) => {
    app.time.advance(Date.parse(time) - app.time.now());
    const r = await app.quote(token, drip);
    return r.json.state === "quoteable" ? r.json.offer.offer.fulfilment.ready_at : r.json.problems[0].reason;
  };
  // Seattle is eight hours behind; the shop opens at 7:00 and closes at 18:00.
  assert.equal(await at("2027-03-02T14:50:00Z"), "closed");
  assert.equal(await at("2027-03-02T15:00:00Z"), "2027-03-02T15:15:00Z");
  assert.equal(await at("2027-03-03T01:44:00Z"), "2027-03-03T01:59:00Z");
  assert.equal(await at("2027-03-03T01:46:00Z"), "closed");
});

test("a chosen time has to leave the kitchen its minutes and fall in the opening hours, also when the clocks change", async () => {
  const { app, token } = await shopOpen();
  const drip = [line("Drip coffee")];
  const say = async (when: string) => {
    const r = await app.quote(token, drip, when);
    return r.json.state === "quoteable" ? "fine" : r.json.problems[0].reason;
  };
  assert.equal(await say("2027-03-01T18:14:00Z"), "too_soon");
  assert.equal(await say("2027-03-01T18:15:00Z"), "fine");
  assert.equal(await say("2027-03-02T14:59:00Z"), "closed");
  assert.equal(await say("2027-03-02T15:00:00Z"), "fine");
  assert.equal(await say("2027-03-03T02:00:00Z"), "closed");
  // On 14 March Seattle's clocks go forward: seven in the morning is then 14:00 UTC.
  assert.equal(await say("2027-03-15T14:30:00Z"), "fine");
  assert.deepEqual((await app.quote(token, drip, "2027-03-16T18:00:00Z")).status, 400);
});

test("breakfast is not promised for the afternoon, and the rest of the basket is told apart", async () => {
  const { app, token } = await shopOpen();
  const basket = [line("Drip coffee"), line("Breakfast burrito")];
  await app.offer(token, basket);
  // 11:00 in Seattle.
  assert.deepEqual(await problems(app, token, basket, "2027-03-01T19:00:00Z"), [{ line: 1, item: id("ITEM", "Breakfast burrito"), reason: "closed" }]);
  app.time.advance(50 * MIN);
  assert.equal((await problems(app, token, basket))[0].line, 1);
});

test("typed pickup hours count instead of the shop's opening hours", async () => {
  const { app, token } = await shopOpen(juniper(), { lead: "15", hours: "mon-fri 12:00-14:00" });
  assert.deepEqual(await problems(app, token, [line("Drip coffee")]), [{ reason: "closed" }]);
  await app.offer(token, [line("Drip coffee")], "2027-03-01T21:00:00Z");
});

test("delivery is not offered", async () => {
  const { app, token } = await shopOpen();
  assert.deepEqual(await problems(app, token, [line("Drip coffee")], "asap", { type: "delivery", postal_code: "98122" }), [{ reason: "fulfilment_not_offered" }]);
});

test("a price that does not add up is not signed", async () => {
  const { app, token } = await shopOpen();
  const basket = [line("Latte", { ...OAT_SHOT, n: 2 }), line("Drip coffee")];
  // Each of these is an answer Square should never give, or one this adapter cannot state exactly.
  const wrong: Record<string, (o: Json) => void> = {
    "a total one cent off": (o) => (o.total_money.amount += 1),
    "an amount still due that is not the total": (o) => (o.net_amount_due_money.amount -= 100),
    "another currency": (o) => (o.total_money.currency = "CAD"),
    "a line less": (o) => o.line_items.pop(),
    "a line of something else": (o) => (o.line_items[1].catalog_object_id = id("ITEM_VARIATION", "Cold brew / Regular")),
    "another quantity": (o) => (o.line_items[0].quantity = "3"),
    "a choice dropped": (o) => o.line_items[0].modifiers.pop(),
    "a line that is not price times quantity": (o) => (o.line_items[0].variation_total_price_money.amount += 5),
    "a cash rounding": (o) => (o.rounding_adjustment = { amount_money: { amount: 1, currency: "USD" } }),
    "a tip nobody chose": (o) => (o.total_tip_money.amount = 200),
    "a discount without an amount": (o) => (o.discounts = [{ name: "Mystery" }]),
    "tax that is not the sum of the taxes": (o) => (o.total_tax_money.amount += 3),
    "half a cent": (o) => (o.line_items[1].base_price_money.amount = 350.5),
  };
  for (const [what, change] of Object.entries(wrong)) {
    app.square.hook.on = (c) => {
      if (c.path !== "/v2/orders/calculate") return undefined;
      const order = structuredClone(app.square.price(app.shop, c.body.order));
      change(order);
      return new Response(JSON.stringify({ order }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const r = await app.quote(token, basket);
    assert.equal(r.status, 200, what);
    assert.equal(r.json.state, "unknown", what);
    assert.equal(r.json.offer, undefined, what);
  }
});

test("a free basket has no payment page to go to, and says so", async () => {
  const shop = juniper();
  shop.rules.push({ name: "On the house", percentage: "100" });
  const { app, token } = await shopOpen(shop);
  const r = await app.quote(token, [line("Drip coffee")]);
  assert.equal(r.json.state, "unknown");
  assert.match(r.json.reason, /nothing to pay/);
});

test("Square will not price it: unknown. Square does not answer: 503", async () => {
  const { app, token } = await shopOpen();
  app.square.hook.on = (c) => (c.path.endsWith("/calculate") ? new Response(JSON.stringify({ errors: [{ category: "INVALID_REQUEST_ERROR", code: "BAD_REQUEST", detail: "Ana Silva cannot" }] }), { status: 400 }) : undefined);
  const r = await app.quote(token, [line("Drip coffee")]);
  assert.equal(r.json.state, "unknown");
  assert.doesNotMatch(r.text, /Ana/);
  for (const part of ["/v2/locations", "/v2/catalog", "/v2/orders/calculate"]) {
    app.square.hook.on = (c) => (c.path.startsWith(part) ? "down" : undefined);
    assert.equal((await app.quote(token, [line("Drip coffee")])).status, 503, part);
  }
});

test("a price changed at the till a second ago is the price quoted", async () => {
  const { app, token } = await shopOpen();
  await app.get(token, "/v1/menu");
  objectOf(app.shop, "ITEM_VARIATION", "Drip coffee / Regular").item_variation_data.price_money.amount = 400;
  assert.equal((await app.offer(token, [line("Drip coffee")])).offer.price.subtotal, 400);
});

test("fifty lines of what a big shop sells are priced in one go", async () => {
  const shop = fernAndRye();
  const names = Array.from({ length: 50 }, (_, i) => `Tin ${i}`);
  pricedIn("GBP", () => names.forEach((n, i) => shop.objects.push(item(n, [variation(n, "Regular", 100 + i)], { in: ["Lunch"] }))));
  const { app, token } = await shopOpen(shop);
  const { offer } = await app.offer(token, names.map((n) => line(n, { n: 99 })));
  // 99 × (50 × 100 + 0 + 1 + ... + 49)
  assert.equal(offer.price.total, 99 * (5000 + 1225));
  assert.ok(app.square.calls.length <= 4, String(app.square.calls.length));
});
