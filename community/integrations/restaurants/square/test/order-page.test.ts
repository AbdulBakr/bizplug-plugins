/** The page a customer comes back to after paying: the order as the shop moves it on, in the customer's language, and nothing about who ordered. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { tab } from "./browser.ts";
import { DAY, HOUR, MIN, line, makeApp, reported, words, type App } from "./helpers.ts";
import { fernAndRye, hoshi, juniper } from "./shops.ts";
import type { Shop } from "./square.ts";

const BASKET = [line("Latte", { size: "Small", with: ["Milk / Oat milk", "Extras / Extra shot"], n: 2 }), line("Almond croissant")];
/** An order made, its payment page open, and `look`: the customer's page as a browser gets it. */
async function ordered(o: { shop?: Shop; items?: object[]; when?: string; more?: object } = {}) {
  const app = makeApp({ shop: o.shop ?? juniper() });
  const token = await app.connect({ lead: "15" });
  const made = await app.checkout(token, o.items ?? BASKET, o.when, o.more);
  const at = app.square.checkout(made.square)!;
  const path = new URL(at.link.checkout_options.redirect_url).pathname;
  const look = async (language = "en-US,en;q=0.9") => {
    const r = await app.bizplug.browse(path, { "accept-language": language });
    return { ...r, words: words(r.text) };
  };
  return { app, token, ...made, order: at.order.id as string, code: (at.order.ticket_name as string).slice(-4), path, look };
}
const again = (text: string) => /<main\b[^>]*\bdata-again="(\d+)"/.exec(text)?.[1] ?? null;
const title = (text: string) => /<title>([^<]*)<\/title>/.exec(text)![1];
/** The parts a later look can change. */
const parts = (text: string) => [...text.matchAll(/ id="(\w+)"/g)].map((m) => m[1]);
/** Later than an answer is remembered. */
const wait = (app: App, ms = MIN) => void app.time.advance(ms);

test("paid: the customer is sent to a page with the code, the time, the shop and what was ordered", async () => {
  const o = await ordered();
  wait(o.app);
  const back = o.app.square.pay(o.square);
  assert.equal(back, `https://square.adapter.example${o.path}`);
  const page = await o.look();
  assert.equal(page.status, 200);
  for (const said of ["Your order is in", "Juniper Coffee will have it ready in time", o.code, "Pickup today, about 10:16 AM", "1401 11th Ave", "2 × Latte (Small)", "Extra shot", "Oat milk", "1 × Almond croissant", "$19.15"]) assert.ok(page.words.includes(said), `${said}: ${page.words}`);
  assert.match(page.text, /<p class="time">Pickup today/);
  assert.match(page.text, /href="tel:\+1206/);
  assert.ok(page.text.includes('href="https://www.google.com/maps/search/?api=1&#38;query=Juniper+Coffee%2C+1401+11th+Ave%2C+Seattle%2C+WA+98122"'), page.text);
});

test("the page follows the shop's till, and stops asking when there is nothing more to follow", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  assert.ok(Number(again((await o.look()).text)) >= 10);
  const steps = [["accept", "being made"], ["ready", "Ready to pick up"], ["collected", "Picked up"]] as const;
  for (const [i, [step, said]] of steps.entries()) {
    // What is still to come stands back, and has no time yet.
    const four = [...(await o.look()).text.matchAll(/<li( class="next")?>(.*?)<\/li>/g)].slice(0, 4);
    assert.deepEqual(four.map(([, next, row]) => [Boolean(next), row.includes("<time>")]), [0, 1, 2, 3].map((n) => [n > i, n <= i]), `before ${step}`);
    wait(o.app, 3 * MIN);
    o.app.square.counter(o.order, step);
    const page = await o.look();
    assert.match(page.words, new RegExp(said), step);
    assert.equal(again(page.text) === null, step === "collected", step);
    assert.equal(/<script/.test(page.text), step !== "collected", step);
    // When to come is of no use any more once it is ready.
    assert.equal(/Pickup today/.test(page.words), step === "accept", step);
  }
  const page = await o.look();
  // Paid at ten, started on at 10:03, ready at 10:06, picked up at 10:09.
  for (const time of ["10:00 AM", "10:03 AM", "10:06 AM", "10:09 AM"]) assert.ok(page.words.includes(time), `${time}: ${page.words}`);
});

test("an order for another day says which, in the shop's own time", async () => {
  // In London it is Wednesday by then.
  const o = await ordered({ when: "2027-03-03T01:30:00Z" });
  o.app.square.pay(o.square);
  const page = await o.look();
  assert.ok(page.words.includes("Pickup Tuesday, March 2, 5:30 PM"), page.words);
  assert.doesNotMatch(page.words, /about/);
  // Nothing happens to it for a day: the page looks once a minute, and more often when its time comes.
  assert.equal(again(page.text), "60");
  wait(o.app, 31 * HOUR);
  assert.equal(again((await o.look()).text), "15");
});

test("a time the customer chose stays that time, also when the payment came late", async () => {
  const o = await ordered({ when: "2027-03-01T18:16:00Z" });
  wait(o.app, 4 * MIN);
  o.app.square.pay(o.square);
  assert.match((await o.look()).words, /Pickup today, 10:16 AM/);
});

test("back too early: it says the payment is not there yet, looks again soon, and leads back to the payment page", async () => {
  const o = await ordered();
  const page = await o.look();
  assert.equal(page.status, 200);
  assert.match(page.words, /Waiting for your payment/);
  assert.ok(Number(again(page.text)) <= 5);
  assert.ok(page.text.includes(o.url.slice(o.url.indexOf("/go/"))));
  assert.doesNotMatch(page.words, /order is in/);
  // Nobody goes to the counter with the code of an order the shop does not have.
  assert.ok(!page.words.includes(o.code));
  assert.doesNotMatch(page.words, /Total paid|Progress|Picked up|Pickup/);
});

test("the colour says how far the order is, on the board and around the page", async () => {
  const color = (text: string) => {
    const [, bar] = /<meta name="theme-color" content="(#[0-9a-f]{6})">/.exec(text)!;
    const [, kind] = /<main class="order (\w+)"/.exec(text)!;
    const field = new RegExp(`\\.${kind} \\.board[^{]*\\{background:var\\((--\\w+)\\)`).exec(text)?.[1] ?? "--blank";
    assert.ok(text.includes(`${field}:${bar}`), `${kind}: ${field} is not ${bar}`);
    return bar;
  };
  const o = await ordered();
  const colors = [color((await o.look()).text)];
  o.app.square.pay(o.square);
  for (const step of [null, "accept", "ready", "cancel"] as const) {
    if (step) o.app.square.counter(o.order, step);
    wait(o.app);
    colors.push(color((await o.look()).text));
  }
  assert.equal(new Set(colors).size, 5, colors.join());
  const [nothing, , , , stopped] = colors;
  const unpaid = await ordered();
  wait(unpaid.app, HOUR);
  assert.equal(color((await unpaid.look()).text), stopped);
  const failed = await ordered();
  failed.app.square.pay(failed.square);
  failed.app.square.counter(failed.order, "fail");
  assert.equal(color((await failed.look()).text), stopped);
  const done = await ordered();
  done.app.square.pay(done.square);
  done.app.square.counter(done.order, "collected");
  assert.equal(color((await done.look()).text), nothing);
});

test("left open in a tab, the page shows what is new and touches nothing else, and rests in the background", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  let offline = false;
  const t = tab((await o.look()).text, () => (offline ? Promise.reject(new TypeError("Failed to fetch")) : o.look()));
  const later = async (ms: number, step?: "accept" | "ready" | "collected") => {
    if (step) o.app.square.counter(o.order, step);
    o.app.time.advance(ms);
    await t.tick(ms);
  };
  const before = t.seen();
  await later(14_000, "accept");
  assert.deepEqual([t.looks(), t.seen()], [0, before]);
  await later(1_000);
  assert.match(t.seen().title, /^Your order is being made/);
  assert.match(t.seen().words, /Your order is being made.*Being made 10:00/);
  assert.equal(t.seen().kind, "order accepted");
  assert.notEqual(t.seen().color, before.color);
  // A screen reader reads the news, and not the code and the address again.
  assert.deepEqual(t.changed(), ["now", "steps"]);
  await later(15_000);
  assert.deepEqual([t.looks(), t.changed()], [2, []]);

  await t.hide(true);
  await later(10 * MIN, "ready");
  assert.equal(t.looks(), 2);
  await t.hide(false);
  assert.match(t.seen().words, /Ready to pick up/);
  assert.equal(t.looks(), 3);

  // Neither a phone without a network nor a Square without an answer changes anything, and the page goes on by itself.
  offline = true;
  await later(15_000);
  offline = false;
  o.app.square.hook.on = () => "down";
  await later(15_000);
  assert.deepEqual([t.looks(), t.seen().kind], [5, "order ready"]);
  o.app.square.hook.on = undefined;
  await later(15_000, "collected");
  assert.match(t.seen().words, /Picked up Thank you/);
  // That was the last there is to tell.
  const looks = t.looks();
  await later(HOUR);
  await t.hide(false);
  assert.equal(t.looks(), looks);
  assert.equal(t.reloads(), 0);
});

test("a tab whose page has ended loads what takes its place", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  const t = tab((await o.look()).text, o.look);
  o.app.time.advance(2 * DAY);
  await t.tick(15_000);
  assert.equal(t.reloads(), 1);
});

test("every part of the page is there from the start, so that news can be shown without loading it again", async () => {
  const o = await ordered();
  const parts = async () => [...(await o.look()).text.matchAll(/\sid="([a-z]+)"/g)].map((m) => m[1]).sort();
  const first = await parts();
  assert.ok(first.length >= 5);
  o.app.square.pay(o.square);
  for (const step of [null, "accept", "ready", "collected", "cancel"] as const) {
    if (step) o.app.square.counter(o.order, step);
    wait(o.app);
    assert.deepEqual(await parts(), first, String(step));
  }
});

test("not paid in time: nothing was charged, and there is no way back to a closed page", async () => {
  const o = await ordered();
  wait(o.app, HOUR);
  const page = await o.look();
  assert.match(page.words, /not paid for.*Nothing was charged.*1 × Almond croissant/);
  assert.ok(!page.words.includes(o.code));
  assert.doesNotMatch(page.words, /Total paid|Progress|Pickup/);
  assert.doesNotMatch(page.text, /\/go\//);
  assert.equal(again(page.text), null);
  assert.equal(o.app.square.checkout(o.square), null);
});

test("a card was refused before another one paid: the pickup counts from the payment", async () => {
  const o = await ordered();
  o.app.square.refuse(o.square);
  assert.match((await o.look()).words, /Waiting for your payment/);
  wait(o.app, 12 * MIN);
  o.app.square.pay(o.square);
  const page = await o.look();
  assert.match(page.words, /Paid 10:12/);
  assert.match(page.words, /about 10:27/);
});

test("a card was refused and nobody paid: nothing was charged, and the shop cancelled nothing", async () => {
  const o = await ordered();
  o.app.square.refuse(o.square);
  wait(o.app, HOUR);
  assert.match((await o.look()).words, /not paid for.*Nothing was charged/);
});

test("cancelled or turned down after paying: whom to call", async () => {
  for (const [step, said] of [["cancel", /was cancelled/], ["fail", /cannot be made Call Juniper Coffee/]] as const) {
    const o = await ordered();
    o.app.square.pay(o.square);
    o.app.square.counter(o.order, step);
    const page = await o.look();
    assert.match(page.words, said);
    assert.match(page.text, /href="tel:/);
    assert.equal(again(page.text), null);
  }
});

test("whoever has the address learns nothing about the person", async () => {
  const o = await ordered({ more: { customer: { name: "Ana Silva", email: "ana@example.com", phone: "+12065550100" }, note: "We come by bike." } });
  o.app.square.pay(o.square);
  const page = await o.look();
  assert.doesNotMatch(page.text, /Ana|Silva|example\.com"|5550100|bike/);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(page.headers.get("x-robots-tag") ?? "", /noindex/);
});

test("the page runs its own few lines of script and nothing else, and loads nothing from anywhere", async () => {
  const o = await ordered();
  const [a, b] = [await o.look(), await o.look()];
  const policy = (p: typeof a) => p.headers.get("content-security-policy") ?? "";
  const nonce = (p: typeof a) => /script-src 'nonce-([A-Za-z0-9+/_=-]{16,})'/.exec(policy(p))?.[1];
  assert.ok(nonce(a));
  assert.ok(a.text.includes(`<script nonce="${nonce(a)}">`));
  assert.notEqual(nonce(a), nonce(b));
  assert.match(policy(a), /default-src 'none'/);
  assert.match(policy(a), /connect-src 'self'/);
  assert.doesNotMatch(a.text, /\ssrc=|@import|url\(|http-equiv="refresh"/);
});

test("names from the shop's catalog are text, never markup", async () => {
  const shop = juniper();
  const o = await ordered({ shop, items: [line("Drip coffee")] });
  o.app.square.pay(o.square);
  const order = o.app.square.orders.get(o.order);
  order.line_items.push({ uid: "added at the till", name: `Mug <img src=x onerror="alert(1)"> "big"`, quantity: "1" });
  const page = await o.look();
  assert.doesNotMatch(page.text, /<img|onerror="/);
  assert.match(page.words, /1 × Mug/);
});

test("an address nobody was given opens nothing", async () => {
  const o = await ordered();
  for (const path of [`/order/${"A".repeat(22)}`, "/order/x", "/order/", `${o.path}x`]) assert.equal((await o.app.bizplug.browse(path)).status, 404, path);
  const page = await o.app.bizplug.browse(`/order/${"A".repeat(22)}`, { "accept-language": "en" });
  assert.match(words(page.text), /no longer available/);
  assert.equal(title(page.text), "This page is no longer available");
  // Anything else at this address is no order's page, and does not say that it was one.
  assert.doesNotMatch((await o.app.bizplug.browse("/orders")).text, /no longer available/);
});

test("an order Square no longer has: the page is gone, and says so", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  o.app.square.orders.delete(o.order);
  const page = await o.look();
  assert.equal(page.status, 404);
  assert.match(page.words, /no longer available/);
});

test("a shop Square knows little about: what there is, and no way to nowhere", async () => {
  const shop = juniper();
  for (const p of shop.locations) for (const key of ["country", "address", "phone_number", "website_url"]) delete p[key];
  const o = await ordered({ shop });
  o.app.square.pay(o.square);
  const order = o.app.square.orders.get(o.order);
  delete order.tenders[0].created_at;
  delete order.total_tip_money;
  const page = await o.look();
  assert.equal(page.status, 200, page.words);
  assert.match(page.words, /Your order is in .*Pickup today, about 10:15 AM.*Total paid \$19\.15 Juniper Coffee Look again$/);
  assert.doesNotMatch(page.text, /href="(?:tel:|https:)|undefined|null/);
});

test("the way to the shop: an address, a telephone number, both or neither", async () => {
  const where = async (...missing: string[]) => {
    const shop = juniper();
    for (const p of shop.locations) for (const key of missing) delete p[key];
    const { look } = await ordered({ shop });
    return /<section id="where">([\s\S]*?)<\/section>/.exec((await look()).text)![1].replaceAll(/ (?:class|href)="[^"]*"/g, "");
  };
  const [name, address] = ["<h2>Juniper Coffee</h2>", "<p>1401 11th Ave, Seattle, WA 98122</p>"];
  const [directions, call] = ["<a>Directions</a>", "<a>Call +1 206-555-0142</a>"];
  assert.equal(await where(), `${name}${address}<p>${directions} ${call}</p>`);
  assert.equal(await where("phone_number"), `${name}${address}<p>${directions}</p>`);
  assert.equal(await where("address"), `${name}<p>${call}</p>`);
  assert.equal(await where("address", "phone_number"), name);
});

test("the page ends a day after the pickup", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  wait(o.app, DAY - HOUR);
  assert.equal((await o.look()).status, 200);
  wait(o.app, 2 * HOUR);
  assert.equal((await o.look()).status, 404);
});

test("the shop disconnects, or takes its permission back at Square: who has paid keeps the code and the way to the shop", async () => {
  const ways: Record<string, (o: Awaited<ReturnType<typeof ordered>>) => unknown> = {
    "disconnects in BizPlug": (o) => o.app.bizplug.call("DELETE", "/v1/connect", { token: o.token }),
    "removes BizPlug in Square": (o) => o.app.square.disconnect(o.app.shop.merchant),
  };
  for (const [how, leave] of Object.entries(ways)) {
    const o = await ordered();
    o.app.square.pay(o.square);
    assert.match((await o.look()).words, /Your order is in/);
    await leave(o);
    // A disconnect counts at once. That a shop took its permission back is only known when Square is asked again.
    if (how === "disconnects in BizPlug") assert.match((await o.look()).words, /We can no longer follow this order/);
    wait(o.app);
    const asked = o.app.square.calls.length;
    const page = await o.look();
    if (how === "disconnects in BizPlug") assert.equal(o.app.square.calls.length, asked, "Square is asked nothing for a shop that left");
    assert.equal(page.status, 200, how);
    for (const said of ["We can no longer follow this order", "Say your name and your code at the counter", o.code, "1401 11th Ave", "Call"]) assert.ok(page.words.includes(said), `${how}, ${said}: ${page.words}`);
    assert.equal(again(page.text), null, how);
    assert.match((await o.look("fr")).words, new RegExp(`plus suivre cette commande.*${o.code}`));
  }
});

test("another machine that has not heard of a disconnect yet says the same, and asks Square for no new access", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  // Another plug-in of the same account keeps the shop's permission alive.
  await o.app.connect({ lead: "15" }, "Ballard");
  const other = makeApp({ env: o.app.env, store: o.app.store, square: o.app.square, time: o.app.time });
  assert.match(words((await other.bizplug.browse(o.path)).text), /Your order is in/);
  await o.app.bizplug.call("DELETE", "/v1/connect", { token: o.token });
  wait(o.app, 20_000);
  const page = await other.bizplug.browse(o.path);
  assert.equal(page.status, 200);
  assert.match(words(page.text), /We can no longer follow this order/);
  assert.equal(o.app.square.to("/oauth2/token").length, 0);
});

test("Square does not answer: the page says the order is safe and tries again", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  o.app.square.hook.on = () => "down";
  const page = await o.look();
  assert.equal(page.status, 503);
  assert.equal(title(page.text), "We cannot look right now");
  assert.match(page.words, /Juniper Coffee We cannot look right now Your order is not affected/);
  assert.ok(page.words.includes(o.code));
  assert.ok(again(page.text));
  // Every part a later look fills in is there already.
  o.app.square.hook.on = undefined;
  wait(o.app);
  assert.deepEqual(parts(page.text), parts((await o.look()).text));
});

test("the adapter's own store does not answer: a page all the same, which fills itself in later", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  const store = o.app.store as Required<typeof o.app.store>;
  const get = store.get.bind(store);
  store.get = async () => {
    throw new Error("the store is away");
  };
  const page = await o.look("es");
  assert.equal(page.status, 503);
  assert.match(page.words, /Tu pedido no se ve afectado/);
  assert.equal(again(page.text), "15");
  assert.deepEqual(reported(), ["bizplug-square: unexpected error Error"]);
  store.get = get;
  assert.deepEqual(parts(page.text), parts((await o.look()).text));
});

test("a page open on ten phones asks Square once every ten seconds", async () => {
  const o = await ordered();
  o.app.square.pay(o.square);
  const asked = () => o.app.square.to("/v2/orders/", "GET").length;
  await Promise.all(Array.from({ length: 10 }, () => o.look()));
  assert.equal(asked(), 1);
  wait(o.app, 9_000);
  await o.look();
  assert.equal(asked(), 1);
  wait(o.app, 2_000);
  await o.look();
  assert.equal(asked(), 2);
  // Somebody else's order in between changes nothing.
  const { square } = await o.app.checkout(o.token, [line("Drip coffee")]);
  await o.app.bizplug.browse(new URL(o.app.square.checkout(square)!.link.checkout_options.redirect_url).pathname);
  assert.equal(asked(), 3);
  await o.look();
  assert.equal(asked(), 3);
});

test("a tip chosen on Square's page is part of what was paid, and named", async () => {
  const o = await ordered();
  o.app.square.pay(o.square, { tip: 300 });
  const page = await o.look();
  assert.ok(page.words.includes("$22.15"), page.words);
  assert.match(page.words, /tip of \$3\.00/);
});

test("in the customer's language, with the shop's clock and money", async () => {
  const london = await ordered({ shop: fernAndRye(), items: [line("Flat white")] });
  london.app.square.pay(london.square);
  assert.ok((await london.look("en-GB")).words.includes("18:15"));

  const kyoto = await ordered({ shop: hoshi(), items: [line("マグカップ")], when: "2027-03-02T03:00:00Z" });
  kyoto.app.square.pay(kyoto.square);
  const cases = { "ja,en;q=0.8": ["ja", "ご注文を承りました"], "fr-CA,fr;q=0.9": ["fr", "Commande reçue"], "es-ES,es;q=0.9": ["es", "Pedido recibido"], "de-DE,de;q=0.9": ["en", "Your order is in"], "de,fr;q=0.7,en;q=0.5": ["fr", "Commande reçue"] };
  for (const [language, [lang, said]] of Object.entries(cases)) {
    const page = await kyoto.look(language);
    assert.match(page.text, new RegExp(`<html lang="${lang}"`), language);
    assert.ok(page.words.includes(said), `${language}: ${page.words}`);
    // Noon in Kyoto, whoever reads it; yen have no cents.
    assert.match(page.words, /12:00/, language);
    assert.match(page.words, /2[,. ]?350/, language);
  }
});
