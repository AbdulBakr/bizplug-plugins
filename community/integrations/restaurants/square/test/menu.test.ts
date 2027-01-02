/** GET /v1/menu: the shop's Square catalog as its customers may order from it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, makeApp, type App } from "./helpers.ts";
import { SEATTLE, category, fernAndRye, hoshi, id, item, juniper, list, modifier, objectOf, pricedIn, served, uses, variation } from "./shops.ts";
import type { Json, Shop } from "./square.ts";

const menuOf = async (app: App, token: string, query = "") => {
  const r = await app.get(token, `/v1/menu${query}`);
  assert.equal(r.status, 200, r.text);
  return r.json;
};
/** The menu of a shop, and its items by name. */
async function menu(shop: Shop = juniper(), change: Record<string, string | string[]> = {}, location?: string) {
  const app = makeApp({ shop });
  const token = await app.connect(change, location);
  const json = await menuOf(app, token);
  return { app, token, json, named: (name: string) => json.items.find((x: Json) => x.name === name) };
}
/** One thing for sale at Capitol Hill, with these modifier lists. */
function oneItem(lists: Json[], infos: Json[], data: Json = {}): Shop {
  const shop = juniper();
  shop.objects = [...shop.objects.filter((x) => x.type === "TAX" || x.type === "CATEGORY"), ...lists, item("Thing", [variation("Thing", "Regular", 1000)], { in: ["Kitchen"], lists: infos, data })];
  return shop;
}

test("a drink with sizes and choices, as the shop set it up in Square", async () => {
  const { named, json } = await menu();
  assert.equal(json.currency, "USD");
  assert.equal(json.minor_unit, true);
  assert.deepEqual(named("Latte"), {
    id: id("ITEM", "Latte"),
    name: "Latte",
    description: "Two shots and steamed milk.",
    category_ids: [id("CATEGORY", "Coffee")],
    price: 475,
    tax_rate: 10.35,
    image_urls: [objectOf(juniper(), "IMAGE", "latte").image_data.url],
    available: true,
    variant_required: true,
    variants: [
      { id: id("ITEM_VARIATION", "Latte / Small"), name: "Small", price: 475, available: true },
      { id: id("ITEM_VARIATION", "Latte / Medium"), name: "Medium", price: 525, available: true },
      { id: id("ITEM_VARIATION", "Latte / Large"), name: "Large", price: 575, available: true },
    ],
    option_groups: [
      {
        id: id("MODIFIER_LIST", "Milk"),
        name: "Milk",
        min: 1,
        max: 1,
        options: [
          { id: id("MODIFIER", "Milk / Whole milk"), name: "Whole milk", price: 0, default: true },
          { id: id("MODIFIER", "Milk / Oat milk"), name: "Oat milk", price: 80, default: false },
        ],
      },
      {
        id: id("MODIFIER_LIST", "Extras"),
        name: "Extras",
        min: 0,
        max: 3,
        options: [
          { id: id("MODIFIER", "Extras / Extra shot"), name: "Extra shot", price: 100, default: false },
          { id: id("MODIFIER", "Extras / Vanilla"), name: "Vanilla", price: 60, default: false },
          { id: id("MODIFIER", "Extras / Decaf"), name: "Decaf", price: 0, default: false },
        ],
      },
    ],
    allergens: ["Milk"],
    dietary: ["Vegetarian"],
  });
});

test("the menu holds what this location sells for pickup, and no gift cards, classes, wine, archived or other locations' things", async () => {
  const { json } = await menu();
  assert.deepEqual(json.items.map((x: Json) => x.name), ["Latte", "Drip coffee", "Cold brew", "Almond croissant", "Avocado toast", "Breakfast burrito", "Ethiopia Guji", "Loose tea", "Catering platter", "Cookie box", "Birthday cake"]);
  // Categories customers can find something in; the kitchen's own and the empty ones stay out.
  assert.deepEqual(json.categories, ["Coffee", "Bakery", "Kitchen", "Breakfast menu", "Beans to take home"].map((name) => ({ id: id("CATEGORY", name), name })));
  assert.equal(json.truncated, undefined);
});

test("Ballard has its own prices, its own stock and a bagel of its own", async () => {
  const { named } = await menu(juniper(), {}, "Ballard");
  assert.equal(named("Latte").price, 495);
  assert.equal(named("Latte").variants[0].price, 495);
  assert.deepEqual(named("Latte").option_groups[0].options.map((o: Json) => [o.name, o.price]), [["Whole milk", 0], ["Oat milk", 90], ["Almond milk", 70]]);
  assert.equal(named("Almond croissant").stock, 2);
  assert.equal(named("Ballard bagel").price, 300);
  assert.equal(named("Cold brew").available, true);
});

test("what a chat cannot order is still on the menu, without a price and with the reason", async () => {
  const { named } = await menu();
  for (const [name, why] of [
    ["Loose tea", /sold by weight or measure/],
    ["Catering platter", /price is asked/],
    ["Cookie box", /same choice more than once/],
    ["Birthday cake", /something has to be written for it/],
  ] as const) {
    assert.equal(named(name).price, null, name);
    assert.match(named(name).description, why, name);
    assert.equal(named(name).option_groups, undefined, name);
  }
});

test("a choice that opens another choice is left out; one that may stay unanswered is not", async () => {
  const { named } = await menu();
  assert.deepEqual(named("Avocado toast").option_groups[0].options.map((o: Json) => o.name), ["Add a cookie"]);
  const shop = juniper();
  objectOf(shop, "MODIFIER_LIST", "Which side").modifier_list_data.min_selected_modifiers = 0;
  assert.deepEqual((await menu(shop)).named("Avocado toast").option_groups[0].options.map((o: Json) => o.name), ["Add a side", "Add a cookie"]);
});

test("sold out for today comes back when Square says", async () => {
  const { app, token, named } = await menu();
  assert.equal(named("Cold brew").available, false);
  assert.equal(named("Cold brew").price, 450);
  // 14:00 UTC the next day.
  app.time.advance(20 * HOUR);
  assert.equal((await menuOf(app, token)).items.find((x: Json) => x.name === "Cold brew").available, true);
});

test("stock is what is left of a counted thing, whole ones only, and nothing where nobody counts", async () => {
  const shop = juniper();
  const key = `${id("ITEM_VARIATION", "Almond croissant / Regular")}@${SEATTLE}`;
  const at = async (count: string | null) => {
    if (count === null) shop.counts.delete(key);
    else shop.counts.set(key, count);
    const x = (await menu(shop)).named("Almond croissant");
    return [x.available, x.stock];
  };
  assert.deepEqual(await at("6"), [true, 6]);
  assert.deepEqual(await at("2.75"), [true, 2]);
  assert.deepEqual(await at("0"), [false, 0]);
  assert.deepEqual(await at("-3"), [false, 0]);
  assert.deepEqual(await at(null), [true, undefined]);
  assert.equal((await menu()).named("Drip coffee").stock, undefined);
});

test("a location can count what the shop as a whole does not", async () => {
  const shop = juniper();
  const drip = objectOf(shop, "ITEM_VARIATION", "Drip coffee / Regular");
  drip.item_variation_data.location_overrides = [{ location_id: SEATTLE, track_inventory: true }];
  shop.counts.set(`${drip.id}@${SEATTLE}`, "12");
  assert.equal((await menu(shop)).named("Drip coffee").stock, 12);
});

test("a bag of beans says its size and grind, its code and which one is gone", async () => {
  const { named } = await menu();
  const beans = named("Ethiopia Guji");
  assert.equal(beans.price, 1900);
  assert.deepEqual(beans.variants.map((v: Json) => [v.name, v.price, v.available, v.sku]), [
    ["12 oz, Whole bean", 1900, true, "GUJI-12-WB"],
    ["12 oz, Filter", 1900, true, "GUJI-12-FL"],
    ["2 lb, Whole bean", 3600, true, "GUJI-32-WB"],
    ["2 lb, Filter", 3600, false, "GUJI-32-FL"],
  ]);
  assert.deepEqual(beans.variants[2].attributes, [{ name: "Bag size", value: "2 lb" }, { name: "Grind", value: "Whole bean" }]);
});

test("allergens and diets are the shop's own entries, and absent where it made none", async () => {
  const { named } = await menu();
  assert.deepEqual(named("Almond croissant").allergens, ["Gluten", "Milk", "Eggs", "Tree nuts"]);
  assert.equal(named("Almond croissant").dietary, undefined);
  assert.deepEqual(named("Avocado toast").allergens, ["Gluten", "Chilli"]);
  assert.deepEqual(named("Avocado toast").dietary, ["Vegan"]);
  for (const name of ["Drip coffee", "Cookie box"]) assert.equal(named(name).allergens, undefined, name);
});

test("a menu served at certain hours says so, and an item also on an all-day menu is served all day", async () => {
  const { named } = await menu();
  assert.equal(named("Breakfast burrito").description, "Served Mon-Fri 07:00-11:00, Sat-Sun 08:00-12:00.");
  assert.equal(named("Drip coffee").description, undefined);
  const shop = juniper();
  shop.objects.push(category("All day", { category_type: "MENU_CATEGORY" }));
  objectOf(shop, "ITEM", "Breakfast burrito").item_data.categories.push({ id: id("CATEGORY", "All day"), ordinal: 1 });
  assert.equal((await menu(shop)).named("Breakfast burrito").description, undefined);
  // Two menus at different hours: served at both.
  const both = juniper();
  both.objects.push(served("MON", "17:00", "20:00"), category("Supper", { category_type: "MENU_CATEGORY", availability_period_ids: [served("MON", "17:00", "20:00").id] }));
  objectOf(both, "ITEM", "Breakfast burrito").item_data.categories.push({ id: id("CATEGORY", "Supper"), ordinal: 1 });
  assert.match((await menu(both)).named("Breakfast burrito").description, /^Served Mon 07:00-11:00 and 17:00-20:00, Tue-Fri 07:00-11:00/);
});

test("hours in too many pieces to read out are not read out, and still hold", async () => {
  const shop = juniper();
  const pieces = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].flatMap((day, d) => Array.from({ length: 12 }, (_, i) => served(day, `${String(8 + i).padStart(2, "0")}:0${d}`, `${String(8 + i).padStart(2, "0")}:30`)));
  shop.objects.push(...pieces);
  objectOf(shop, "CATEGORY", "Breakfast menu").category_data.availability_period_ids = pieces.map((p) => p.id);
  objectOf(shop, "ITEM", "Breakfast burrito").item_data.description_plaintext = "Eggs, beans and salsa. ".repeat(60);
  const { description } = (await menu(shop)).named("Breakfast burrito");
  assert.match(description, /^Eggs, beans and salsa\..* Served at certain times only\.$/);
  assert.ok(description.length <= 1000, `${description.length}`);
});

test("tax: Seattle adds it at the till, London and Kyoto have it in the price", async () => {
  const us = await menu();
  assert.equal(us.json.prices_include_tax, false);
  assert.equal(us.named("Drip coffee").tax_rate, 10.35);
  assert.equal("tax_rate" in us.named("Ethiopia Guji"), false);
  const uk = await menu(fernAndRye());
  assert.equal(uk.json.prices_include_tax, true);
  assert.equal(uk.named("Flat white").tax_rate, 20);
  assert.equal("tax_rate" in uk.named("Sourdough loaf"), false);
  const jp = await menu(hoshi());
  assert.deepEqual(jp.json.items.map((x: Json) => [x.name, x.price, x.tax_rate]), [["ブレンドコーヒー", 580, 8], ["マグカップ", 2350, 10]]);
  assert.equal(jp.json.prices_include_tax, true);
});

test("with two taxes on one thing no single rate is claimed", async () => {
  const shop = juniper();
  objectOf(shop, "TAX", "Old city tax").tax_data.enabled = true;
  objectOf(shop, "ITEM", "Drip coffee").item_data.tax_ids.push(id("TAX", "Old city tax"));
  const { named } = await menu(shop);
  assert.equal("tax_rate" in named("Drip coffee"), false);
  assert.equal(named("Latte").tax_rate, 10.35);
});

// How many choices an item asks for: its own numbers when it has any, else the list's; below one means no limit.
for (const [own, listed, expected] of [
  [[-1, -1], [1, 1], [1, 1]],
  [[-1, -1], [-1, -1], [0, 3]],
  [[-1, -1], [0, 2], [0, 2]],
  [[0, 0], [1, 1], [0, 3]],
  [[1, 2], [-1, -1], [1, 2]],
  [[2, -1], [1, 1], [2, 3]],
  [[0, 1], [2, 3], [0, 1]],
  [[-1, -1], [1, 9], [1, 3]],
] as const)
  test(`choices: the item says ${own.join(" to ")}, the list ${listed.join(" to ")}, so ${expected.join(" to ")} of 3`, async () => {
    const l = list("L", ["A", "B", "C"].map((n) => modifier("L", n, 0)), { min_selected_modifiers: listed[0], max_selected_modifiers: listed[1] });
    const { named } = await menu(oneItem([l], [uses("L", { min_selected_modifiers: own[0], max_selected_modifiers: own[1] })]));
    const g = named("Thing").option_groups[0];
    assert.deepEqual([g.min, g.max], expected);
  });

test("an old list that allows a single choice allows one", async () => {
  const l = list("L", ["A", "B"].map((n) => modifier("L", n, 0)), { selection_type: "SINGLE" });
  assert.equal((await menu(oneItem([l], [uses("L")]))).named("Thing").option_groups[0].max, 1);
});

test("an item can hide a choice, show a hidden one and preselect its own; a list it switched off is gone", async () => {
  const l = list("L", [modifier("L", "A", 0, { on_by_default: true }), modifier("L", "B", 0), modifier("L", "C", 0, { hidden_online: true })]);
  const off = list("Off", [modifier("Off", "X", 0)]);
  const overrides = [
    { modifier_id: id("MODIFIER", "L / A"), on_by_default_override: "NO" },
    { modifier_id: id("MODIFIER", "L / B"), hidden_online_override: "YES" },
    { modifier_id: id("MODIFIER", "L / C"), hidden_online_override: "NO", on_by_default_override: "YES" },
  ];
  const { named } = await menu(oneItem([l, off], [uses("L", { modifier_overrides: overrides }), uses("Off", { enabled: false })]));
  assert.deepEqual(named("Thing").option_groups.map((g: Json) => g.options.map((o: Json) => [o.name, o.default])), [[["A", false], ["C", true]]]);
});

test("when nothing is left of a choice that must be made, the item is sold out", async () => {
  const gone = { location_overrides: [{ location_id: SEATTLE, sold_out: true }] };
  const l = list("L", [modifier("L", "A", 0, gone), modifier("L", "B", 0, gone)], { min_selected_modifiers: 1, max_selected_modifiers: 1 });
  const { named } = await menu(oneItem([l], [uses("L")]));
  assert.equal(named("Thing").available, false);
  // A choice nobody has to make just goes.
  l.modifier_list_data.min_selected_modifiers = 0;
  const free = (await menu(oneItem([l], [uses("L")]))).named("Thing");
  assert.equal(free.available, true);
  assert.equal(free.option_groups, undefined);
});

test("customers read the name meant for them, and plain text", async () => {
  const shop = juniper();
  const drip = objectOf(shop, "ITEM", "Drip coffee").item_data;
  Object.assign(drip, { name: "DRIP 12", buyer_facing_name: "Coffee of the day", description_plaintext: `Ask us.<script>alert(1)</script>\n${"Long. ".repeat(400)}` });
  const x = (await menu(shop)).json.items[1];
  assert.equal(x.name, "Coffee of the day");
  assert.match(x.description, /^Ask us\. alert\(1\) Long\./);
  assert.ok(x.description.length <= 1000);
});

test("what cannot be read or would be priced wrongly is left out or left unpriced", async () => {
  const shop = juniper();
  objectOf(shop, "ITEM", "Drip coffee").item_data.name = "";
  objectOf(shop, "ITEM_VARIATION", "Cold brew / Regular").item_variation_data.price_money = { amount: 450, currency: "CAD" };
  objectOf(shop, "ITEM_VARIATION", "Breakfast burrito / Regular").item_variation_data.price_money = { amount: 10.5, currency: "USD" };
  objectOf(shop, "ITEM", "Almond croissant").item_data.variations = [];
  objectOf(shop, "ITEM_VARIATION", "Latte / Large").item_variation_data.sellable = false;
  shop.objects.push({ type: "ITEM", id: "BROKEN", present_at_all_locations: true });
  const { json, named } = await menu(shop);
  assert.ok(!json.items.some((x: Json) => !x.name || x.id === "BROKEN" || x.name === "Almond croissant"));
  assert.equal(named("Cold brew").price, null);
  assert.equal(named("Breakfast burrito").price, null);
  assert.deepEqual(named("Latte").variants.map((v: Json) => v.name), ["Small", "Medium"]);
});

test("a choice whose list Square did not send stops the order, not the menu", async () => {
  const { named } = await menu(oneItem([], [uses("Nowhere")]));
  assert.equal(named("Thing").price, null);
  assert.match(named("Thing").description, /choices could not be read/);
});

test("a search asks Square for the customer's words at this location, and answers only what can be ordered from here", async () => {
  const { app, token } = await menu();
  const found = await menuOf(app, token, "?q=croissant%20almond");
  assert.deepEqual(found.items.map((x: Json) => x.name), ["Almond croissant"]);
  const [asked] = app.square.to("search-catalog-items");
  assert.equal(asked.body.text_filter, "croissant almond");
  assert.deepEqual(asked.body.enabled_location_ids, [SEATTLE]);
  // The gift card is found by Square and not offered here.
  assert.deepEqual((await menuOf(app, token, "?q=gift")).items, []);
  assert.deepEqual((await menuOf(app, token, "?q=nothing%20like%20it")).items, []);
  const bakery = await menuOf(app, token, `?category=${id("CATEGORY", "Bakery")}`);
  assert.deepEqual(bakery.items.map((x: Json) => x.name), ["Almond croissant", "Cookie box", "Birthday cake"]);
  assert.deepEqual((await menuOf(app, token, `?category=${id("CATEGORY", "Bakery")}&q=cookie`)).items.map((x: Json) => x.name), ["Cookie box"]);
  const searched = app.square.to("/search-catalog-items").length;
  assert.equal((await menuOf(app, token, "?q=%20%20")).items.length, 11);
  assert.equal(app.square.to("/search-catalog-items").length, searched);
  assert.deepEqual((await menuOf(app, token, `?q=${"x".repeat(100)}`)).items, []);
  assert.equal((await app.get(token, `/v1/menu?q=${"x".repeat(101)}`)).status, 400);
  assert.equal((await app.get(token, "/v1/menu?category=../orders")).status, 400);
});

test("a catalog of thousands answers 500 and says there is more; a search finds the rest", async () => {
  const shop = fernAndRye();
  pricedIn("GBP", () => {
    for (let i = 0; i < 2300; i++) shop.objects.push(item(`Tin ${i}`, [variation(`Tin ${i}`, "Regular", 100 + i)], { in: ["Lunch"] }));
  });
  const { app, token, json } = await menu(shop);
  assert.equal(json.items.length, 500);
  assert.equal(json.truncated, true);
  assert.deepEqual((await menuOf(app, token, "?q=2299")).items.map((x: Json) => [x.name, x.price]), [["Tin 2299", 2399]]);
});

test("the answer stays under the megabyte BizPlug reads, however much there is to say", async () => {
  const shop = fernAndRye();
  const long = "A long story about where it comes from. ".repeat(30);
  pricedIn("GBP", () => {
    shop.objects.push(list("Toppings", Array.from({ length: 60 }, (_, i) => modifier("Toppings", `Topping number ${i} from the garden`, 50 + i))));
    for (let i = 0; i < 480; i++) shop.objects.push(item(`Bowl ${i}`, [variation(`Bowl ${i}`, "Regular", 900)], { in: ["Lunch"], lists: [uses("Toppings")], data: { description_plaintext: long } }));
  });
  const app = makeApp({ shop });
  const token = await app.connect();
  const r = await app.get(token, "/v1/menu");
  assert.ok(Buffer.byteLength(r.text) < 1024 * 1024, String(Buffer.byteLength(r.text)));
  assert.equal(r.json.truncated, true);
  assert.ok(r.json.items.length > 100);
});

test("the menu is read with few questions: one for the catalog, two more at once", async () => {
  const { app, token } = await menu();
  app.square.calls.length = 0;
  await menuOf(app, token);
  assert.deepEqual(app.square.calls.map((c) => c.path).sort(), ["/v2/catalog/batch-retrieve", "/v2/catalog/search", `/v2/inventory/counts/batch-retrieve`, `/v2/locations/${SEATTLE}`]);
});

test("when Square does not answer, neither does the menu: no half of one", async () => {
  const { app, token } = await menu();
  for (const part of ["/v2/catalog/search", "/v2/catalog/batch-retrieve", "/v2/inventory/"]) {
    app.square.hook.on = (c) => (c.path.startsWith(part) ? "down" : undefined);
    const r = await app.get(token, "/v1/menu");
    assert.equal(r.status, 503, part);
    assert.equal(r.json.error.code, "upstream_unavailable");
  }
});
