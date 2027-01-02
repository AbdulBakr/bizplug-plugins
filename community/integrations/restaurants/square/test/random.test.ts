/**
 * Shops, baskets and whole days made up by chance. What must hold whatever comes:
 *
 *   - every sum of an offer adds up, and Square's page asks for exactly the total that was signed
 *   - nobody pays for one offer twice, and what the chat and the customer's page say of an order is true at Square
 *   - a page called closed takes no card, and none is open once its shop disconnected, or a day later
 *   - once a shop disconnected, no access made for it still works at Square
 *   - "try again" is said only while Square is in trouble, or while somebody else does the same
 *   - no answer holds a secret
 *
 * The same seed makes the same shop and the same day. More of them, or one again:
 *
 *   SEEDS=5000 node --test test/random.test.ts
 *   SEEDS=1 SEED=4711 node --test test/random.test.ts
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createKit, payloadOf } from "../../../kit/src/index.ts";
import { loadConfig } from "../src/config.ts";
import type { Connection } from "../src/shop.ts";
import { BASE, MIN, clock, line, makeApp } from "./helpers.ts";
import { SEATTLE, id, item, juniper, list, location, modifier, pricedIn, tax, uses, variation, week } from "./shops.ts";
import { APPLICATION_SECRET, fakeSquare, squareError, type Json, type Shop } from "./square.ts";

const MANY = Number(process.env.SEEDS ?? 60);
const FIRST = Number(process.env.SEED ?? 1);
/** With so many, everything comes up: no promise is kept for want of an occasion. */
const ENOUGH = MANY >= 60;

/** The same numbers for the same seed (mulberry32). */
function luck(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const int = (from: number, to: number) => from + Math.floor(next() * (to - from + 1));
  return {
    int,
    /** True this often: `is(0.1)`, once in ten. */
    is: (often: number) => next() < often,
    pick: <T>(all: readonly T[]): T => all[int(0, all.length - 1)],
    some: <T>(all: T[], often = 0.5) => all.filter(() => next() < often),
    times: <T>(from: number, to: number, make: (i: number) => T) => Array.from({ length: int(from, to) }, (_, i) => make(i)),
  };
}
type Luck = ReturnType<typeof luck>;

/** One after another; the first that goes wrong names its seed. */
async function eachSeed(work: (r: Luck) => Promise<void>) {
  for (let seed = FIRST; seed < FIRST + MANY; seed++) {
    try {
      await work(luck(seed));
    } catch (e) {
      throw new Error(`SEED=${seed}: ${(e as Error).message}`, { cause: e });
    }
  }
}

// ---------- shops and baskets ----------

const COUNTRIES = [["US", "USD", "America/Los_Angeles"], ["GB", "GBP", "Europe/London"], ["JP", "JPY", "Asia/Tokyo"], ["CA", "CAD", "America/Toronto"], ["FR", "EUR", "Europe/Paris"]];
type Dish = { name: string; sizes: string[]; lists: Choice[] };
type Choice = { name: string; options: string[]; min: number; max: number };

/** A shop with taxes inside and on top of its prices, choices that cost, are free or take off, discounts and charges. */
function anyShop(r: Luck): { shop: Shop; dishes: Dish[]; currency: string } {
  const [country, currency, timezone] = r.pick(COUNTRIES);
  const taxes = r.times(0, 3, (i) => tax(`Tax ${i}`, r.pick(["5", "8.875", "10.35", "20", "0.125", "9.975", "33.3333"]), r.pick(["ADDITIVE", "INCLUSIVE"])));
  const lists = r.times(0, 3, (i): Choice => {
    const options = r.times(1, 4, (k) => `Option ${k}`);
    const min = r.is(0.4) ? r.int(1, options.length) : 0;
    return { name: `List ${i}`, options, min, max: Math.max(min, r.int(1, options.length)) };
  });
  const dishes = r.times(1, 6, (i): Dish => ({ name: `Dish ${i}`, sizes: ["S", "M", "L"].slice(0, r.int(1, 3)), lists: r.some(lists, 0.4) }));
  const objects = pricedIn(currency, () => [
    ...taxes,
    ...lists.map((l) => list(l.name, l.options.map((o) => modifier(l.name, o, r.is(0.15) ? -r.int(1, 60) : r.is(0.2) ? 0 : r.int(1, 350))), { min_selected_modifiers: l.min, max_selected_modifiers: l.max })),
    ...dishes.map((d) => item(d.name, d.sizes.map((s) => variation(d.name, s, r.int(800, 4999))), { taxes: r.some(taxes.map((t) => t.tax_data.name), 0.7), lists: d.lists.map((l) => uses(l.name)), data: { is_taxable: r.is(0.9) } })),
  ]);
  const variations = dishes.flatMap((d) => d.sizes.map((s) => id("ITEM_VARIATION", `${d.name} / ${s}`)));
  const shop: Shop = {
    merchant: "MRANDOM",
    locations: [location("Only", { merchant_id: "MRANDOM", business_name: "Random", country, currency, timezone, address: { address_line_1: "1 Road", locality: "Town", country }, business_hours: week(["MON-SUN", "00:00", "24:00"]) })],
    objects,
    counts: new Map(),
    rules: r.times(0, 3, (i) => ({ name: `Rule ${i}`, ...(r.is(0.6) ? { percentage: r.pick(["10", "33.333", "15.5", "50", "100", "0.01"]) } : { amount: r.int(1, 700) }), ...(r.is(0.5) ? { on: r.some(variations) } : {}), ...(r.is(0.3) ? { minimum: r.int(1, 9000) } : {}) })),
    charges: r.is(0.35) ? r.times(1, 2, (i) => ({ name: r.is(0.3) ? null : `Charge ${i}`, percentage: r.pick(["10", "18", "3.5", "0.01"]), ...(r.is(0.5) ? { taxed: r.some(taxes.map((t) => t.id)) } : {}) })) : [],
  };
  return { shop, dishes, currency };
}
const anyBasket = (r: Luck, dishes: Dish[]) =>
  r.times(1, 7, () => {
    const d = r.pick(dishes);
    const options = d.lists.flatMap((l) => {
      const left = [...l.options];
      return Array.from({ length: r.int(l.min, l.max) }, () => id("MODIFIER", `${l.name} / ${left.splice(r.int(0, left.length - 1), 1)}`));
    });
    return { item: id("ITEM", d.name), ...(d.sizes.length > 1 ? { variant: id("ITEM_VARIATION", `${d.name} / ${r.pick(d.sizes)}`) } : {}), ...(options.length ? { options } : {}), quantity: r.is(0.1) ? r.int(20, 99) : r.int(1, 6) };
  });

function addsUp({ lines, price }: Json, currency: string) {
  const sum = (rows: Json[], of = "amount") => rows.reduce((all, x) => all + x[of], 0);
  for (const l of lines) assert.equal(l.unit_price * l.quantity, l.total);
  assert.equal(sum(lines, "total"), price.subtotal);
  assert.equal(price.subtotal + sum(price.charges) - sum(price.discounts) + sum(price.taxes.filter((t: Json) => !t.included)), price.total);
  assert.equal(price.tax_included, price.taxes.every((t: Json) => t.included));
  assert.equal(price.currency, currency);
  for (const part of [...price.charges, ...price.discounts, ...price.taxes]) assert.ok(Number.isSafeInteger(part.amount) && part.amount > 0 && part.label, JSON.stringify(part));
  for (const whole of [price.total, ...lines.flatMap((l: Json) => [l.unit_price, l.total])]) assert.ok(Number.isSafeInteger(whole) && whole >= 0, String(whole));
}

test("any shop, any basket: every sum adds up, and what is paid is what was signed", async () => {
  let paid = 0;
  await eachSeed(async (r) => {
    const { shop, dishes, currency } = anyShop(r);
    const app = makeApp({ shop, square: fakeSquare({ now: clock().now, shops: [shop], rounding: r.pick(["line", "order"]) }) });
    const token = await app.connect({ lead: "15" });
    for (let i = 0; i < 5; i++) {
      const items = anyBasket(r, dishes);
      const q = await app.quote(token, items);
      assert.equal(q.status, 200, q.text);
      if (q.json.state === "unknown") assert.match(q.json.reason, /nothing to pay/);
      if (q.json.state !== "quoteable") continue;
      const { jws } = q.json.offer.signature;
      const offer = payloadOf(jws) as Json;
      addsUp(offer, currency);
      const o = await app.order(token, { jws, items, when: "asap" });
      assert.equal(o.status, 200, o.text);
      const page = (await app.bizplug.browse(new URL(o.json.url).pathname)).headers.get("location")!;
      assert.equal(app.square.checkout(page)!.order.total_money.amount, offer.price.total);
      app.square.pay(page);
      assert.equal((await app.state(token, o.json.id)).state, "confirmed");
      paid++;
    }
  });
  if (ENOUGH) assert.ok(paid >= MANY, `only ${paid} baskets were paid for`);
});

// ---------- days ----------

const GOODS = [line("Drip coffee"), line("Almond croissant", { n: 2 }), line("Latte", { size: "Small", with: ["Milk / Oat milk"] }), line("Latte", { size: "Large", with: ["Milk / Whole milk", "Extras / Vanilla"], n: 3 }), line("Avocado toast"), line("Cold brew")];
/** How often each thing happens, against the others. */
const OFTEN = { price: 3, order: 4, card: 5, ask: 2, look: 2, withdraw: 1, counter: 2, wait: 1, trouble: 1, newPrice: 1, newStock: 1, expire: 1, restart: 1, cheat: 1, leave: 0.1 };
type Act = keyof typeof OFTEN;
const ACTS = (Object.keys(OFTEN) as Act[]).flatMap((a) => Array<Act>(OFTEN[a] * 10).fill(a));
const PAID = ["confirmed", "accepted", "ready", "completed", "cancelled", "declined"];
/** The customer's page may show for so long what Square just said. */
const SEEN = 10_000;

type Offer = { jws: string; items: object[]; when: string; total: number };
/** An order as the chat knows it, its page at Square, the order there, and the address its customer comes back to. */
type Placed = { id: string; token: string; total: number; page: string; there: Json; back: string };

async function anyDay(r: Luck, timers: TestContext["mock"]["timers"], tally: Record<string, number>) {
  const time = clock();
  const shop = juniper();
  const square = fakeSquare({ now: time.now, shops: [shop], rounding: r.pick(["line", "order"]) });
  const first = makeApp({ time, square, shop });
  const kit = createKit<Connection>(loadConfig(first.env), { store: first.store, now: time.now });
  /** The adapter runs on one machine or on two, with one store. */
  let machines = [first];
  const any = () => r.pick(machines);
  const offers: Offer[] = [];
  const orders: Placed[] = [];
  const did: string[] = [];
  const count = (what: string) => void (tally[what] = (tally[what] ?? 0) + 1);
  /** Mostly the last one. */
  const recent = <T>(all: T[]) => (r.is(0.7) ? all.at(-1) : r.pick(all));

  // ----- time -----
  const turn = () => new Promise((ok) => setImmediate(ok));
  async function pass(ms: number) {
    time.advance(ms);
    timers.tick(ms);
    for (let i = 0; i < 12; i++) await turn();
  }
  /** The answer, once the adapter's own short waits have passed. */
  async function done<T>(work: Promise<T>): Promise<T> {
    let over = false;
    const end = () => void (over = true);
    work.then(end, end);
    for (let i = 0; !over; i++) {
      await turn();
      if (i > 20) timers.tick(20);
      assert.ok(i < 3000, "no answer ever comes");
    }
    return work;
  }

  // ----- what is true at Square -----
  const paidAt = (o: Placed): string | undefined => o.there.tenders?.find((t: Json) => t.card_details.status === "CAPTURED")?.created_at;
  const isPaid = (o: Placed) => paidAt(o) !== undefined;
  const takesCards = (o: Placed) => square.checkout(o.page) !== null && (o.there.state === "DRAFT" || (o.there.state === "OPEN" && o.there.net_amount_due_money.amount > 0));
  /** Cards tried on an order's page while the adapter was at work. */
  const meanwhile = new Map<Placed, number>();
  /** Somebody on a payment page tries a card, and the bank takes it or not. */
  function card() {
    const o = recent(orders);
    if (!o || !takesCards(o)) return;
    meanwhile.set(o, (meanwhile.get(o) ?? 0) + 1);
    if (r.is(0.4)) return square.refuse(o.page);
    const tip = square.checkout(o.page)!.link.checkout_options.allow_tipping ? r.int(0, 500) : 0;
    square.pay(o.page, { tip });
    assert.equal(o.there.total_money.amount, o.total + tip, "another amount than the signed one");
    assert.ok(!orders.some((x) => x !== o && x.back === o.back && isPaid(x)), "one offer was paid for twice");
    count("paid");
  }
  /** What was said of an order is so, or was a moment ago: `lag`. */
  function isTrue(o: Placed, said: string, lag = 0) {
    count(said);
    if (PAID.includes(said)) assert.ok(isPaid(o), `${said}, but nobody paid`);
    else if (said === "released") assert.ok(!isPaid(o) && !takesCards(o), `released, but ${isPaid(o) ? "it was paid" : "the page takes cards"}`);
    else assert.ok(!isPaid(o) || meanwhile.has(o) || time.now() - Date.parse(paidAt(o)!) < lag, `${said}, but it was paid`);
  }

  // ----- Square in trouble, and people who do not wait for the adapter -----
  let trouble = { how: "down", calls: 0 };
  let excused = false;
  let evening = false;
  square.hook.on = () => {
    if (!evening && r.is(0.1)) card();
    if (!trouble.calls) return undefined;
    trouble.calls--;
    excused = true;
    return trouble.how === "busy" ? squareError(429, "RATE_LIMITED") : trouble.how === "broken" ? squareError(500, "INTERNAL_SERVER_ERROR") : (trouble.how as "down" | "lost");
  };
  /** An answer of the adapter's. `also`: what it may be beside 200; a 503 needs an excuse. */
  async function answer<T extends { status: number; text: string; headers: Headers }>(work: Promise<T>, ...also: number[]): Promise<T> {
    const a = await done(work);
    const all = a.text + [...a.headers].join();
    for (const secret of [APPLICATION_SECRET, ...square.access.keys(), ...square.grants.keys()]) assert.ok(!all.includes(secret), "a secret in an answer");
    assert.ok([200, ...also, ...(excused ? [503] : [])].includes(a.status), `${a.status} ${a.text.slice(0, 200)}`);
    return a;
  }

  // ----- what happens -----
  const connect = () => done(first.connect({ lead: "15", ...(r.is(0.5) ? { tips: "on" } : {}) }));
  let token = await connect();
  /** Half of the shops have a plug-in for their other location too, on the same Square account. */
  const other = r.is(0.5) ? await done(first.connect({}, "Ballard")) : null;
  const left = new Map<string, number>();

  /** What came of an offer, however many asked at once: one page, for the signed total. */
  async function remember(q: Offer, answers: Json[]) {
    const made = answers.filter((a) => a.status === 200);
    assert.ok(new Set(made.map((a) => a.json.url)).size <= 1, "one offer, two pages");
    if (!made.length || orders.some((o) => o.id === made[0].json.id)) return;
    // Null: the same answer as hours ago, whose link has run out.
    const page = kit.links.open(new URL(made[0].json.url).pathname.split("/").pop()!)?.target;
    const at = page && square.checkout(page);
    if (!at) return;
    orders.push({ id: made[0].json.id, token, total: q.total, page, there: at.order, back: at.link.checkout_options.redirect_url });
    if (!isPaid(orders.at(-1)!)) assert.equal(at.order.total_money.amount, q.total, "the page asks for another amount than the signed one");
  }

  const acts: Record<Act, () => unknown> = {
    async price() {
      const items = r.times(1, 3, () => r.pick(GOODS));
      const when = r.is(0.6) ? "asap" : new Date(Math.ceil(time.now() / MIN + r.int(5, 400)) * MIN).toISOString().replace(".000", "");
      const { json } = await answer(any().quote(token, items, when));
      if (json.state === "quoteable") offers.push({ jws: json.offer.signature.jws, items, when, total: (payloadOf(json.offer.signature.jws) as Json).price.total });
    },
    async order() {
      const q = recent(offers);
      if (!q) return;
      const n = r.is(0.25) ? r.int(2, 4) : 1;
      // 400: the offer has run out, or was another connection's. 409: the shop changed its prices or sold out.
      await remember(q, await Promise.all(Array.from({ length: n }, () => answer(any().order(token, q), 400, 409, ...(n > 1 ? [503] : [])))));
    },
    card,
    async ask() {
      const o = r.pick(orders.filter((x) => x.token === token));
      if (!o) return;
      const { status, json } = await answer(any().get(token, `/v1/order/${o.id}`));
      if (status === 200) isTrue(o, json.state);
    },
    async look() {
      const o = r.pick(orders);
      if (!o) return;
      const { status, text } = await answer(any().bizplug.browse(o.back.slice(BASE.length)), 404);
      const kind = /<main class="order (\w+)"/.exec(text)![1];
      if (left.has(o.token)) {
        if (status === 200 && time.now() - left.get(o.token)! > SEEN) assert.match(text, /We can no longer follow this order/);
      } else if (status === 200) isTrue(o, kind, SEEN);
    },
    async withdraw() {
      const o = r.pick(orders.filter((x) => x.token === token));
      if (!o) return;
      const { status, json, text } = await answer(any().bizplug.call("DELETE", `/v1/order/${o.id}`, { token }), 409, 503);
      if (status === 200) isTrue(o, json.state);
      // Closing is tried twice: so many cards would have to be refused in between.
      if (status === 503) assert.ok(excused || meanwhile.get(o)! > 1, text);
      if (status === 409) assert.ok(isPaid(o), "it cannot be taken back because it was paid for, and nobody paid");
    },
    counter() {
      const o = r.pick(orders.filter((x) => isPaid(x) && x.there.state === "OPEN"));
      if (o) square.counter(o.there.id, r.pick(({ PROPOSED: ["accept", "accept", "accept", "cancel", "fail"], RESERVED: ["ready", "ready", "cancel"], PREPARED: ["collected"] } as Json)[o.there.fulfillments[0].state] ?? ["collected"]));
    },
    async wait() {
      for (let minutes = r.pick([1, 3, 8, 15, 30]); minutes > 0; minutes--) await pass(MIN);
    },
    trouble: () => void (trouble = { how: r.pick(["down", "lost", "busy", "broken"]), calls: r.int(1, 4) }),
    newPrice: () => void (shop.objects.flatMap((x) => x.item_data?.variations ?? []).find((v) => v.id === id("ITEM_VARIATION", "Drip coffee / Regular")).item_variation_data.price_money.amount = r.int(100, 900)),
    newStock: () => void shop.counts.set(`${id("ITEM_VARIATION", "Almond croissant / Regular")}@${SEATTLE}`, String(r.int(0, 9))),
    expire: () => square.expireAccess(),
    restart() {
      const fresh = makeApp({ env: first.env, store: first.store, square, time, shop });
      if (machines.length === 1 && r.is(0.6)) return void machines.push(fresh);
      // The timers of the old ones are gone with them.
      timers.reset();
      timers.enable({ apis: ["setTimeout"] });
      machines = [fresh];
    },
    async cheat() {
      const q = recent(offers);
      if (q) assert.equal((await done(any().order(token, { ...q, items: [...q.items, line("Drip coffee", { n: 7 })] }))).status, 400);
    },
    /** The shop disconnects, perhaps while somebody orders, and connects again. */
    async leave() {
      trouble.calls = 0;
      const q = recent(offers);
      const late = Promise.all(q ? r.times(0, 3, () => any().order(token, q)) : []);
      for (let i = r.int(0, 8); i > 0; i--) await turn();
      const gone = any().bizplug.call("DELETE", "/v1/connect", { token });
      await remember(q!, await done(late));
      await answer(gone);
      left.set(token, time.now());
      // Closing is tried four times: so many cards would have to be refused in between.
      for (const o of orders) if (o.token === token && !(meanwhile.get(o)! > 3)) assert.ok(!takesCards(o), "a page is still open after its shop disconnected");
      const { refresh } = kit.tokens.open(token)!;
      assert.ok(![...square.access.values()].some((a) => a.refresh === refresh), "an access still works after its shop disconnected");
      if (other) await answer(any().quote(other, [line("Drip coffee")]));
      token = await connect();
      count("disconnected");
    },
  };

  try {
    for (let step = 0; step < 100; step++) {
      excused = false;
      meanwhile.clear();
      await pass(2_000);
      const act = r.pick(ACTS);
      did.push(act);
      await acts[act]();
    }
    // The evening: Square answers again, and one more customer asks for a price. The next day nothing unpaid is open.
    evening = true;
    trouble.calls = 0;
    await done(any().quote(token, [line("Drip coffee")]));
    for (let t = 0; t < 25 * 60; t += 5) await pass(5 * MIN);
    await done(any().quote(token, [line("Drip coffee")]));
    await pass(MIN);
    for (const o of orders) assert.ok(isPaid(o) || !takesCards(o), "a page is still open the next day");
  } catch (e) {
    throw new Error(`${(e as Error).message}\nafter ${did.slice(-20).join(", ")}`, { cause: e });
  }
}

test("any day at the counter: whatever happens, in whatever order", async (t) => {
  const tally: Record<string, number> = {};
  await eachSeed(async (r) => {
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await anyDay(r, t.mock.timers, tally);
  });
  if (process.env.SEEDS) t.diagnostic(JSON.stringify(tally));
  if (ENOUGH) for (const what of ["paid", "disconnected", "held", "released", ...PAID]) assert.ok(tally[what] > 0, `never ${what}`);
});
