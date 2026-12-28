/** The page a shop checks before it connects: its menu as a chat gets it, what stays out of it, and the few things only the shop can say. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Page } from "./browser.ts";
import { RETURN, line, makeApp, submit, words, type App } from "./helpers.ts";
import { category, fernAndRye, id, item, juniper, objectOf, variation } from "./shops.ts";
import type { Json, Shop } from "./square.ts";

const CAT = (name: string) => id("CATEGORY", name);
async function checking(shop: Shop = juniper()) {
  const app = makeApp({ shop });
  const s = await app.check(shop.locations.length > 1 ? "Capitol Hill" : undefined);
  assert.equal(s.page.status, 200, words(s.page.text));
  return { app, s, html: s.page.text, words: words(s.page.text) };
}
/** The parts of the menu on the page: whether each is ticked, and what stands under it. */
const parts = (html: string) =>
  [...html.matchAll(/<section class="part">([\s\S]*?)<\/section>/g)].map(([, part]) => {
    const [box] = /<input type="checkbox" name="cat"[^>]*>/.exec(part)!;
    return { id: /value="([^"]*)"/.exec(box)![1], ticked: / checked/.test(box), words: words(part) };
  });
const partOf = (html: string, name: string) => parts(html).find((p) => p.words.startsWith(name))!;
const names = async (app: App, token: string) => (await app.get(token, "/v1/menu")).json.items.map((i: Json) => i.name);

test("the shop sees its menu part by part, with the prices customers are told", async () => {
  const { html } = await checking();
  assert.deepEqual(parts(html).map((p) => p.id), ["Coffee", "Bakery", "Kitchen", "Breakfast menu", "Beans to take home", "Wine"].map(CAT));
  assert.equal(partOf(html, "Coffee").words, "Coffee Latte 3 sizes from $4.75 Drip coffee $3.50 Cold brew $4.50 Sold out now.");
  assert.equal(partOf(html, "Breakfast menu").words, "Breakfast menu Breakfast burrito $10.95 Served Mon-Fri 7:00 AM-11:00 AM, Sat-Sun 8:00 AM-12:00 PM.");
});

test("two sizes: their prices are a range when they differ, and one of them sold out is not both", async () => {
  const shop = juniper();
  const size = (name: string, amount: number, more: object = {}) => variation("Mug", name, amount, more);
  const said = async (...sizes: Json[]) => partOf((await checking({ ...shop, objects: [...shop.objects, category("Things"), item("Mug", sizes, { in: ["Things"] })] })).html, "Things").words;
  assert.equal(await said(size("Small", 900), size("Large", 1200)), "Things Mug 2 sizes from $9.00");
  assert.equal(await said(size("Blue", 900), size("Red", 900)), "Things Mug 2 sizes $9.00");
  const gone = { location_overrides: [{ location_id: shop.locations[0].id, sold_out: true }] };
  assert.equal(await said(size("Blue", 900, gone), size("Red", 900)), "Things Mug 2 sizes $9.00");
  assert.equal(await said(size("Blue", 900, gone), size("Red", 900, gone)), "Things Mug 2 sizes $9.00 Sold out now.");
});

test("what customers see but cannot order there says why", async () => {
  const { html } = await checking();
  assert.match(partOf(html, "Beans to take home").words, /Loose tea.*Cannot be ordered here: it is sold by weight or measure/);
  assert.match(partOf(html, "Bakery").words, /Birthday cake Cannot be ordered here: something has to be written for it/);
});

test("what is not on the menu is named with the reason, and what the shop no longer has is not", async () => {
  const { words: said } = await checking();
  assert.match(said, /Not something to pick up: Gift card, Latte art class/);
  assert.match(said, /Not sold at this location: Ballard bagel/);
  assert.doesNotMatch(said, /Pumpkin loaf/);
});

test("twelve names are a list, thirteen are a list and one more", async () => {
  for (const [n, expected] of [[12, /: Card 1, .*, Card 12\./], [13, /: Card 1, .*, Card 12 and 1 more\./]] as const) {
    const shop = fernAndRye();
    for (let i = 1; i <= n; i++) shop.objects.push(item(`Card ${i}`, [variation(`Card ${i}`, "Regular", 1000)], { data: { product_type: "GIFT_CARD" } }));
    assert.match((await checking(shop)).words, expected);
  }
});

test("what Square keeps without a name is not on the menu, and the shop hears of it", async () => {
  const shop = juniper();
  objectOf(shop, "ITEM", "Drip coffee").item_data.name = "";
  assert.match((await checking(shop)).words, /Not readable in Square: An item without a name\./);
});

test("nothing is said that does not apply: no mistake, nothing left out, no second menu, no alcohol", async () => {
  const { html, words: said } = await checking(fernAndRye());
  assert.doesNotMatch(html, / role="alert"|<input[^>]*aria-invalid/);
  assert.doesNotMatch(said, /What stays out|more than one menu|alcoholic|Customers can pick up at these hours|Choose another location/);
  const shop = juniper();
  for (let i = 0; i < 500; i++) shop.objects.push(item(`Tin ${i}`, [variation(`Tin ${i}`, "Regular", 100)], { in: ["Bakery"] }));
  shop.objects.push(...Array.from({ length: 500 }, (_, i) => item(`Jar ${i}`, [variation(`Jar ${i}`, "Regular", 100)], { in: ["Bakery"] })));
  assert.match((await checking(shop)).words, /You sell more than one menu can hold\./);
});

test("a part hidden on the shop's own site comes without a tick and says so", async () => {
  const { html } = await checking();
  assert.deepEqual(parts(html).filter((p) => !p.ticked).map((p) => p.id), [CAT("Wine")]);
  assert.match(partOf(html, "Wine").words, /Hidden on your Square Online site/);
});

test("a part without a tick is not on the menu, and its things cannot be ordered by their id", async () => {
  const app = makeApp();
  const token = await app.connect({ cat: [CAT("Coffee")] });
  assert.deepEqual(await names(app, token), ["Latte", "Drip coffee", "Cold brew"]);
  const r = await app.quote(token, [line("Almond croissant")]);
  assert.deepEqual(r.json.problems, [{ line: 0, item: id("ITEM", "Almond croissant"), reason: "unknown_item" }]);
});

test("what the shop does later in Square counts: hidden parts go, new ones come, and its own ticks stay", async () => {
  const shop = juniper();
  shop.objects.push(category("Staff drinks", { online_visibility: false }), item("Staff latte", [variation("Staff latte", "Regular", 100)], { in: ["Staff drinks"] }));
  const app = makeApp({ shop });
  const token = await app.connect({ cat: ["Coffee", "Bakery", "Staff drinks"].map(CAT) });
  assert.ok((await names(app, token)).includes("Staff latte"));
  objectOf(shop, "CATEGORY", "Bakery").category_data.online_visibility = false;
  shop.objects.push(category("Soup"), item("Leek soup", [variation("Leek soup", "Regular", 700)], { in: ["Soup"] }));
  shop.objects.push(category("Private party", { online_visibility: false }), item("Party platter", [variation("Party platter", "Regular", 9000)], { in: ["Private party"] }));
  assert.deepEqual(await names(app, token), ["Latte", "Drip coffee", "Cold brew", "Staff latte", "Leek soup"]);
});

test("a part left without its tick because it was hidden comes to the menu once the shop shows it", async () => {
  const shop = juniper();
  shop.objects.push(category("Soup", { online_visibility: false }), item("Leek soup", [variation("Leek soup", "Regular", 700)], { in: ["Soup"] }));
  const app = makeApp({ shop });
  const token = await app.connect();
  assert.ok(!(await names(app, token)).includes("Leek soup"));
  objectOf(shop, "CATEGORY", "Soup").category_data.online_visibility = true;
  assert.ok((await names(app, token)).includes("Leek soup"));
});

test("a thing in two parts stays as long as one of them does, and is listed only there", async () => {
  const shop = juniper();
  objectOf(shop, "ITEM", "Latte").item_data.categories = [{ id: CAT("Coffee") }, { id: CAT("Kitchen") }];
  const app = makeApp({ shop });
  const token = await app.connect({ cat: [CAT("Kitchen")] });
  const { json } = await app.get(token, "/v1/menu");
  assert.deepEqual(json.categories, [{ id: CAT("Kitchen"), name: "Kitchen" }]);
  assert.deepEqual(json.items.find((i: Json) => i.name === "Latte").category_ids, [CAT("Kitchen")]);
  assert.equal(json.items.some((i: Json) => i.name === "Drip coffee"), false);
});

test("things in no part have a box of their own", async () => {
  const shop = juniper();
  shop.objects.push(item("Sticker", [variation("Sticker", "Regular", 200)], {}));
  const { html } = await checking(shop);
  const last = parts(html).at(-1)!;
  assert.match(last.words, /^In no category .*Sticker/);
  const [with_, without] = [await makeApp({ shop }), await makeApp({ shop })];
  assert.ok((await names(with_, await with_.connect({ cat: [CAT("Coffee"), last.id] }))).includes("Sticker"));
  assert.ok(!(await names(without, await without.connect({ cat: [CAT("Coffee")] }))).includes("Sticker"));
});

test("alcohol is offered when the shop says so, and not because its part was ticked", async () => {
  const { html, words: said } = await checking();
  assert.match(partOf(html, "Wine").words, /House red.*Marked as alcoholic/);
  assert.match(said, /age/);
  const all = parts(html).map((p) => p.id);
  const [no, yes] = [makeApp(), makeApp()];
  assert.ok(!(await names(no, await no.connect({ cat: all }))).includes("House red"));
  assert.ok((await names(yes, await yes.connect({ cat: all, alcohol: "1" }))).includes("House red"));
  assert.doesNotMatch((await checking(fernAndRye())).words, /alcohol/);
});

test("a tip is asked for only when the shop wants one", async () => {
  for (const [change, asked] of [[{}, false], [{ tips: "1" }, true]] as const) {
    const app = makeApp();
    await app.checkout(await app.connect(change), [line("Drip coffee")]);
    assert.equal(app.square.to("/payment-links", "POST")[0].body.checkout_options.allow_tipping, asked);
  }
});

test("nothing ticked: it says so, and everything filled in is still there", async () => {
  const { app, s } = await checking();
  const r = await app.finish(s, { cat: [], lead: "25", tips: "1", hours: "mon-fri 10:00-12:00" });
  assert.equal(r.status, 400);
  assert.match(words(r.text), /Tick at least one part of your menu/);
  assert.deepEqual(parts(r.text).filter((p) => p.ticked), []);
  const kept = new URLSearchParams(submit(r.text).split("?")[1]);
  assert.deepEqual([kept.get("lead"), kept.get("tips"), kept.get("hours")], ["25", "1", "mon-fri 10:00-12:00"]);
});

test("every mistake is named at the top and leads to the place where it is put right", async () => {
  const { app, s } = await checking();
  const { text } = await app.finish(s, { cat: [], lead: "0", hours: "whenever" });
  const [alert] = /<div role="alert">[\s\S]*?<\/div>/.exec(text)!;
  const places = [...alert.matchAll(/<a href="#([a-z]+)">/g)].map((m) => m[1]);
  assert.deepEqual(places, ["menu", "hours", "lead"]);
  for (const place of places) assert.ok(text.includes(` id="${place}"`), place);
  for (const name of ["hours", "lead"]) assert.match(text, new RegExp(`<input name="${name}"[^>]* aria-invalid="true"`));
  assert.doesNotMatch(s.page.text, /<input[^>]*aria-invalid/);
  for (const [wrong, right] of [["hours", "lead"], ["lead", "hours"]]) {
    const one = await app.finish(s, { [wrong]: "whenever" });
    assert.match(one.text, new RegExp(`<input name="${wrong}"[^>]* aria-invalid="true"`));
    assert.doesNotMatch(one.text, new RegExp(`<input name="${right}"[^>]* aria-invalid`));
  }
});

test("typed pickup hours count once the shop has seen how they were read", async () => {
  const [{ app, s }, other] = [await checking(), await checking()];
  /** What the page asks in place of connecting, once this was typed. */
  const asked = async (page: Page, hours: string) => {
    const next = await app.finish({ ...s, page }, { hours });
    assert.deepEqual([next.status, next.location], [200, null], hours);
    assert.doesNotMatch(next.text, /role="alert"|<input[^>]*aria-invalid/);
    const [box] = /<section class="ask">[\s\S]*?<\/section>/.exec(next.text)!;
    return { next, box, said: words(box) };
  };
  const night = await asked(s.page, "fri 5pm-2am");
  assert.equal(night.said, "Are these your pickup hours? Fri 5:00 PM-2:00 AM Connect Change them");
  // The answer is given right there: the button is the form's, and the other way leads to the field.
  assert.match(night.next.text, /<form [^>]*id="check"/);
  assert.match(night.box, /<button form="check">Connect<\/button> <a [^>]*href="#hours"/);
  assert.match(night.next.text, /<input name="hours" id="hours"/);
  // Not what was meant: now it shows.
  const early = await asked(night.next, "sat 1:00-5:00");
  assert.match(early.said, /\? Sat 1:00 AM-5:00 AM Connect/);
  const right = await asked(early.next, "sat 1pm-5pm");
  // The same hours in other words are the same hours.
  const done = await app.finish({ ...s, page: right.next }, { hours: "Saturday 13:00-17:00" });
  const token = (await app.exchange(done, s.state)).json.connection_token;
  assert.deepEqual((await app.get(token, "/v1/location")).json.hours, [{ day: "sat", open: "13:00", close: "17:00" }]);
  // Nothing typed any more: nothing to ask, and the hours in Square count.
  const typed = await other.app.finish(other.s, { hours: "sat 1pm-5pm" });
  assert.ok((await other.app.finish({ ...other.s, page: typed }, { hours: "" })).location?.startsWith(RETURN));
});

test("a clock without AM and PM does not show which half of the day was read: the question then says it", async () => {
  const [here, there] = [await checking(fernAndRye()), await checking()];
  const said = async ({ app, s }: typeof here, hours: string) => words(/<section class="ask">[\s\S]*?<\/section>/.exec((await app.finish(s, { hours })).text)![0]);
  const told = " 7:00 is in the morning, 19:00 in the evening. Connect";
  assert.ok((await said(here, "mon-fri 7:00-11:00")).includes(`? Mon-Fri 7:00-11:00${told}`));
  assert.ok((await said(here, "mon 1-5, tue 9-12:59")).includes(`Tue 9:00-12:59${told}`));
  // Whoever writes 17:00 knows.
  for (const clear of ["mon-fri 7:00-11:00, sat 17:00-21:00", "mon 9-13", "mon 20-2"]) assert.doesNotMatch(await said(here, clear), /morning/, clear);
  assert.equal(await said(there, "mon-fri 7:00-11:00"), "Are these your pickup hours? Mon-Fri 7:00 AM-11:00 AM Connect Change them");
});

test("first the mistakes, then the question: hours nobody was asked about do not count", async () => {
  const { app, s } = await checking();
  assert.doesNotMatch(s.page.text, /class="ask"/);
  const wrong = await app.finish(s, { hours: "sat 9am-12pm", lead: "" });
  assert.equal(wrong.status, 400);
  assert.match(wrong.text, /role="alert"/);
  assert.doesNotMatch(wrong.text, /class="ask"/);
  const asked = await app.finish({ ...s, page: wrong }, { lead: "15" });
  assert.equal(asked.location, null);
  assert.match(asked.text, /class="ask"/);
  assert.ok((await app.finish({ ...s, page: asked })).location?.startsWith(RETURN));
});

test("the hours on the page: two times that belong together stay on one line of a phone", async () => {
  const { app, s } = await checking();
  const { text } = await app.finish(s, { hours: "mon-fri 10:00-12:30, 14:00-17:00" });
  // A day in two parts has two lines, one under the other as on a door.
  assert.match(text, /<span><span class="whole">10:00.AM-12:30.PM<\/span> <span class="whole">2:00.PM-5:00.PM<\/span><\/span>/);
  assert.match(text, /<span class="whole">Mon-Fri<\/span>/);
  assert.match(text, /\.whole\{display:block;white-space:nowrap\}/);
});

test("whoever goes through a page by keyboard sees where they are: the ring stands out from what is around it", async () => {
  const { html } = await checking();
  // Not in the colour of the button's own print, which is black in the dark too.
  assert.match(html, /:focus-visible\{outline:3px solid var\(--ink\);/);
  // What has a colour of its own keeps it in the dark, and black print on it.
  assert.match(html, /:is\(\.board,\.ask,\[role=alert\]\) :focus-visible\{outline-color:#000\}/);
});

test("the page's name says what it is about, for whoever hears it first", async () => {
  const { app, s } = await checking();
  const title = (html: string) => /<title>([^<]*)<\/title>/.exec(html)![1];
  assert.equal(title(s.page.text), "Check your shop");
  assert.equal(title((await app.finish(s, { lead: "" })).text), "Error: Check your shop");
  assert.equal(title((await app.finish(s, { hours: "sat 9am-12pm" })).text), "Are these your pickup hours?");
});

test("the example for pickup hours is written as the shop writes them, and can be typed as it stands", async () => {
  for (const [shop, example] of [
    [juniper(), "Mon-Fri 10:00 AM-2:00 PM and 5:00 PM-9:00 PM, Sat 10:00 AM-2:00 PM"],
    [fernAndRye(), "Mon-Fri 10:00-14:00 and 17:00-21:00, Sat 10:00-14:00"],
  ] as const) {
    const { app, s, words: said } = await checking(shop);
    assert.ok(said.includes(`For example: ${example} `), said);
    const wrong = await app.finish(s, { hours: "whenever" });
    assert.ok(words(wrong.text).includes(`Those pickup hours cannot be read. Write them like this: ${example} `), words(wrong.text));
    // However narrow the phone, "10:00" and "AM" stay together.
    assert.doesNotMatch(wrong.text, /\d [AP]M/);
    const done = await app.finish({ ...s, page: await app.finish(s, { hours: example }) });
    const token = (await app.exchange(done, s.state)).json.connection_token;
    const { hours } = (await app.get(token, "/v1/location")).json;
    assert.deepEqual([hours.length, hours[1], hours[10]], [11, { day: "mon", open: "17:00", close: "21:00" }, { day: "sat", open: "10:00", close: "14:00" }]);
  }
});

test("the hours are asked for in one way when Square has some, and in another when it has none", async () => {
  assert.match((await checking()).words, /read again for every order\. Other pickup hours, if they differ/);
  const shop = juniper();
  for (const l of shop.locations) delete l.business_hours;
  assert.match((await checking(shop)).words, /This location has no opening hours in Square\. Pickup hours For example/);
});

test("what somebody types is text when it comes back", async () => {
  const { app, s } = await checking();
  const typed = `"><script>alert('1')</script>`;
  const { text } = await app.finish(s, { hours: typed, lead: typed });
  assert.doesNotMatch(text, /<script/);
  const kept = new URLSearchParams(submit(text).split("?")[1]);
  assert.deepEqual([kept.get("hours"), kept.get("lead")], [typed, typed]);
});

test("a hidden part nobody ticked stays off the menu customers get", async () => {
  const shop = juniper();
  shop.objects.push(category("Staff drinks", { online_visibility: false }), item("Staff latte", [variation("Staff latte", "Regular", 100)], { in: ["Staff drinks"] }));
  const app = makeApp({ shop });
  const token = await app.connect();
  assert.ok(!(await names(app, token)).includes("Staff latte"));
  assert.equal((await app.quote(token, [line("Staff latte")])).json.problems[0].reason, "unknown_item");
});

test("a location with nothing to sell is told so, with a way to look again and nothing to press", async () => {
  const shop = juniper();
  for (const x of shop.objects) if (x.type === "ITEM") x.item_data.is_archived = true;
  const { html, words: said, s } = await checking(shop);
  assert.match(said, /nothing here a customer could pick up yet/);
  assert.doesNotMatch(html, /<button/);
  objectOf(shop, "ITEM", "Latte").item_data.is_archived = false;
  const again = await s.b.press(s.page, "Look again");
  assert.match(words(again.text), /Capitol Hill.*Latte/);
  assert.match(again.text, /<button/);
});

test("more parts left out than a connection can hold: it says what to do", async () => {
  const shop = juniper();
  for (let i = 0; i < 80; i++) shop.objects.push(category(`Part ${i}`), item(`Thing ${i}`, [variation(`Thing ${i}`, "Regular", 100)], { in: [`Part ${i}`] }));
  const { app, s } = await checking(shop);
  const r = await app.finish(s, { cat: [CAT("Coffee")] });
  assert.equal(r.status, 400);
  assert.match(words(r.text), /hide .* in Square/i);
});

test("Square stops answering at the last step: trying again keeps every tick", async () => {
  const { app, s } = await checking();
  app.square.hook.on = (c) => (c.path === "/v2/catalog/search" ? "down" : undefined);
  const r = await app.finish(s, { cat: [CAT("Coffee"), CAT("Wine")], alcohol: "1", lead: "40" });
  assert.equal(r.status, 503);
  app.square.hook.on = undefined;
  const again = await s.b.press(r, "Try again");
  assert.deepEqual(parts(again.text).filter((p) => p.ticked).map((p) => p.id), [CAT("Coffee"), CAT("Wine")]);
  const kept = new URLSearchParams(submit(again.text).split("?")[1]);
  assert.deepEqual([kept.get("lead"), kept.get("alcohol")], ["40", "1"]);
});

test("Square answers for only half of the menu: a chat gets that half, and a shop never connects with it", async () => {
  const shop = juniper();
  // The first page of the catalog is a mug, and what the shop sold long ago. Everything else is on the second.
  const old = Array.from({ length: 499 }, (_, i) => item(`Old ${i}`, [variation(`Old ${i}`, "Regular", 100)], { data: { is_archived: true } }));
  shop.objects.unshift(category("Things"), item("Mug", [variation("Mug", "Regular", 900)], { in: ["Things"] }), ...old);
  const { app, s, html } = await checking(shop);
  const half = (c: { path: string; body?: Json }) => (c.path === "/v2/catalog/search" && c.body?.cursor ? "down" : undefined);

  // The shop took the tick off its bakery. Read with half of the menu, nobody would know.
  app.square.hook.on = half;
  const r = await app.finish(s, { cat: parts(html).filter((p) => p.ticked && p.id !== CAT("Bakery")).map((p) => p.id) });
  assert.equal(r.status, 503, words(r.text));
  app.square.hook.on = undefined;
  const done = await app.finish({ ...s, page: await s.b.press(r, "Try again") });
  const token = (await app.exchange(done, s.state)).json.connection_token;
  const all = await names(app, token);
  assert.ok(all.includes("Mug") && all.includes("Latte") && !all.includes("Almond croissant"), all.join());

  app.square.hook.on = half;
  const { items, truncated } = (await app.get(token, "/v1/menu")).json;
  assert.deepEqual([items.map((i: Json) => i.name), truncated], [["Mug"], true]);
});

test("opening hours are read out the way the shop writes them", async () => {
  assert.match((await checking()).words, /Mon-Fri 7:00 AM-6:00 PM Sat-Sun 8:00 AM-5:00 PM/);
  assert.match((await checking(fernAndRye())).words, /Mon-Sat 7:30-19:00 Sun 9:00-16:00/);
});

test("a big menu is folded, a small one is open", async () => {
  assert.doesNotMatch((await checking()).html, /<details/);
  const shop = juniper();
  for (let i = 0; i < 100; i++) shop.objects.push(item(`Pastry ${i}`, [variation(`Pastry ${i}`, "Regular", 100)], { in: ["Bakery"] }));
  const { html } = await checking(shop);
  assert.match(html, /<section class="part">(?:(?!<\/section>)[\s\S])*<details>(?:(?!<\/section>)[\s\S])*Pastry 99/);
  assert.match(partOf(html, "Breakfast menu").words, /1 item Breakfast burrito/);
  assert.match(partOf(html, "Bakery").words, /103 items Almond croissant/);
});

test("a location with an odd country, or without a name of its own, can be chosen and looked at like any other", async () => {
  for (const country of ["", "usa"]) {
    const shop = juniper();
    Object.assign(shop.locations.find((l) => l.name === "Capitol Hill")!, { country, name: "" });
    const s = await makeApp({ shop }).signIn();
    const way = /<a href="[^"]*location=[^"]*"><b>Juniper Coffee<\/b>/.exec(s.page.text);
    assert.ok(way, s.page.text);
    const page = await s.b.press(s.page, "Juniper Coffee");
    assert.equal(page.status, 200, words(page.text));
    assert.match(words(page.text), /Drip coffee \$3\.50/);
  }
});

test("names from the catalog are text on this page too", async () => {
  const shop = juniper();
  objectOf(shop, "ITEM", "Drip coffee").item_data.name = `Drip "<script>alert(1)</script>`;
  objectOf(shop, "CATEGORY", "Coffee").category_data.name = `Coffee "><img src=x>`;
  const { html, words: said } = await checking(shop);
  assert.match(said, /Drip "/);
  assert.match(said, /Coffee ">/);
  assert.doesNotMatch(html, /<script|<img/);
});
