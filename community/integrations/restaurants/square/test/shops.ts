/**
 * Three shops as their owners keep them in Square, awkward corners included.
 *
 * Juniper Coffee, Seattle: sales tax added on top, two shops of which one is a second address with its own prices, a
 * closed one and a cart without hours; an item with choices, a sold-out milk, a breakfast served until eleven, coffee
 * beans in sizes and grinds, and things nobody can order from a chat (by weight, at a price asked at the till, with a
 * name to write on it, six cookies to choose).
 * Fern & Rye, London: VAT inside the prices, and bread that carries none.
 * 喫茶ほし, Kyoto: a currency without cents, and two rates of tax inside the prices.
 */
import { oid, type Json, type Shop } from "./square.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
const KIND = { ITEM: "item_data", ITEM_VARIATION: "item_variation_data", CATEGORY: "category_data", TAX: "tax_data", MODIFIER_LIST: "modifier_list_data", MODIFIER: "modifier_data", IMAGE: "image_data", ITEM_OPTION: "item_option_data", ITEM_OPTION_VAL: "item_option_value_data", MEASUREMENT_UNIT: "measurement_unit_data", AVAILABILITY_PERIOD: "availability_period_data" } as const;
/** The id of an object made below: `id("ITEM", "Latte")`, `id("ITEM_VARIATION", "Latte / Small")`. */
export const id = (type: keyof typeof KIND, name: string) => oid(`${type} ${name}`);
const object = (type: keyof typeof KIND, name: string, data: Json, more: Json = {}): Json => ({ type, id: id(type, name), updated_at: "2027-02-01T09:00:00.000Z", created_at: "2025-06-01T09:00:00.000Z", version: 1801472400000, is_deleted: false, present_at_all_locations: true, [KIND[type]]: data, ...more });

export const locationId = (name: string) => `L${oid(`LOCATION ${name}`, 12)}`;
export const category = (name: string, data: Json = {}) => object("CATEGORY", name, { name, category_type: "REGULAR_CATEGORY", is_top_level: true, online_visibility: true, ...data });
export const tax = (name: string, percentage: string, inclusion_type: "ADDITIVE" | "INCLUSIVE", data: Json = {}, more: Json = {}) => object("TAX", name, { name, percentage, inclusion_type, calculation_phase: "TAX_SUBTOTAL_PHASE", applies_to_custom_amounts: true, enabled: true, ...data }, more);
export const image = (name: string) => object("IMAGE", name, { name, url: `https://items-images-sandbox.s3.amazonaws.com/files/${oid(name, 12).toLowerCase()}/original.jpeg` });
/** Served from `from` to `to` on one day of the week. */
export const served = (day: string, from: string, to: string) => object("AVAILABILITY_PERIOD", `${day} ${from}-${to}`, { start_local_time: `${from}:00`, end_local_time: `${to}:00`, day_of_week: day });

type Amount = { amount: number; currency: string };
let currency = "USD";
/** Every price made in there is in this currency; everywhere else prices are dollars. */
export function pricedIn<T>(code: string, make: () => T): T {
  currency = code;
  try {
    return make();
  } finally {
    currency = "USD";
  }
}
const money = (amount: number): Amount => ({ amount, currency });

/** A variation of `item`: `price` in minor units, or null when it is asked at the till. */
export function variation(item: string, name: string, price: number | null, data: Json = {}, more: Json = {}): Json {
  return object("ITEM_VARIATION", `${item} / ${name}`, { item_id: id("ITEM", item), name, ordinal: 0, pricing_type: price === null ? "VARIABLE_PRICING" : "FIXED_PRICING", ...(price === null ? {} : { price_money: money(price) }), sellable: true, stockable: true, ...data }, more);
}
/** An item with its variations, in the categories and with the taxes and modifier lists named. */
export function item(name: string, variations: Json[], o: { in?: string[]; taxes?: string[]; lists?: Json[]; data?: Json; more?: Json } = {}): Json {
  return object(
    "ITEM",
    name,
    {
      name,
      is_taxable: true,
      product_type: "REGULAR",
      is_archived: false,
      categories: (o.in ?? []).map((c, ordinal) => ({ id: id("CATEGORY", c), ordinal })),
      tax_ids: (o.taxes ?? []).map((t) => id("TAX", t)),
      modifier_list_info: o.lists ?? [],
      variations,
      ...o.data,
    },
    o.more,
  );
}
export const modifier = (list: string, name: string, price: number, data: Json = {}, more: Json = {}) => object("MODIFIER", `${list} / ${name}`, { name, modifier_list_id: id("MODIFIER_LIST", list), on_by_default: false, ordinal: 0, hidden_online: false, ...(price ? { price_money: money(price) } : {}), ...data }, more);
export const list = (name: string, modifiers: Json[], data: Json = {}, more: Json = {}) => object("MODIFIER_LIST", name, { name, modifier_type: "LIST", min_selected_modifiers: -1, max_selected_modifiers: -1, allow_quantities: false, hidden_from_customer: false, modifiers: modifiers.map((m, ordinal) => ({ ...m, modifier_data: { ...m.modifier_data, ordinal } })), ...data }, more);
/** How an item uses a modifier list. */
export const uses = (name: string, over: Json = {}) => ({ modifier_list_id: id("MODIFIER_LIST", name), enabled: true, min_selected_modifiers: -1, max_selected_modifiers: -1, ...over });
const food = (o: { contains?: string[]; also?: string[]; diet?: string[] }) => ({
  product_type: "FOOD_AND_BEV",
  food_and_beverage_details: {
    ingredients: [...(o.contains ?? []).map((standard_name) => ({ type: "STANDARD", standard_name })), ...(o.also ?? []).map((custom_name) => ({ type: "CUSTOM", custom_name }))],
    dietary_preferences: (o.diet ?? []).map((standard_name) => ({ type: "STANDARD", standard_name })),
  },
});

export function location(name: string, data: Json): Json {
  return { id: locationId(name), name, status: "ACTIVE", type: "PHYSICAL", created_at: "2025-05-01T09:00:00.000Z", capabilities: ["CREDIT_CARD_PROCESSING", "AUTOMATIC_TRANSFERS"], language_code: "en-US", ...data };
}
/** Opening hours as Square writes them: `week("MON-FRI", "07:00", "18:00")`. */
const WEEK = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
export const week = (...spans: [string, string, string][]) => ({
  periods: spans.flatMap(([days, from, to]) => {
    const [a, b = a] = days.split("-");
    return WEEK.slice(WEEK.indexOf(a), WEEK.indexOf(b) + 1).map((day_of_week) => ({ day_of_week, start_local_time: `${from}:00`, end_local_time: `${to}:00` }));
  }),
});

export const SEATTLE = locationId("Capitol Hill");
export const BALLARD = locationId("Ballard");
export const CART = locationId("Farmers market cart");
export const SALES_TAX = "Seattle sales tax";
const TAXED = { taxes: [SALES_TAX] };

export function juniper(): Shop {
  const us = { merchant_id: "MLJUNIPERCOFFEE", business_name: "Juniper Coffee", country: "US", currency: "USD", timezone: "America/Los_Angeles" };
  const breakfast = [...["MON", "TUE", "WED", "THU", "FRI"].map((d) => served(d, "7:00", "11:00")), served("SAT", "8:00", "12:00"), served("SUN", "8:00", "12:00")];
  const beans = (size: string, grind: string, price: number, data: Json = {}) =>
    variation("Ethiopia Guji", `${size}, ${grind}`, price, { sku: `GUJI-${size === "12 oz" ? "12" : "32"}-${grind === "Whole bean" ? "WB" : "FL"}`, item_option_values: [{ item_option_id: id("ITEM_OPTION", "Size"), item_option_value_id: id("ITEM_OPTION_VAL", `Size / ${size}`) }, { item_option_id: id("ITEM_OPTION", "Grind"), item_option_value_id: id("ITEM_OPTION_VAL", `Grind / ${grind}`) }], ...data });
  const option = (name: string, display_name: string, values: string[]) => object("ITEM_OPTION", name, { name, display_name, values: values.map((v, ordinal) => object("ITEM_OPTION_VAL", `${name} / ${v}`, { item_option_id: id("ITEM_OPTION", name), name: v, ordinal })) });

  const objects = [
    // Categories: how the shop files things, a menu served at certain hours, and what only the kitchen sees.
    category("Coffee"),
    category("Bakery"),
    category("Kitchen"),
    category("Beans to take home"),
    category("Wine", { online_visibility: false }),
    category("Gifts"),
    category("Breakfast menu", { category_type: "MENU_CATEGORY", availability_period_ids: breakfast.map((p) => p.id) }),
    category("Espresso station", { category_type: "KITCHEN_CATEGORY" }),
    ...breakfast,
    tax(SALES_TAX, "10.35", "ADDITIVE"),
    tax("Old city tax", "2", "ADDITIVE", { enabled: false }),
    image("latte"),
    image("croissant"),
    option("Size", "Bag size", ["12 oz", "2 lb"]),
    option("Grind", "Grind", ["Whole bean", "Filter"]),
    object("MEASUREMENT_UNIT", "Ounce", { measurement_unit: { weight_unit: "IMPERIAL_WEIGHT_OUNCE", type: "TYPE_WEIGHT" }, precision: 1 }),
    list("Milk", [
      modifier("Milk", "Whole milk", 0, { on_by_default: true }),
      modifier("Milk", "Oat milk", 80, { location_overrides: [{ location_id: BALLARD, price_money: money(90) }] }),
      modifier("Milk", "Almond milk", 70, { location_overrides: [{ location_id: SEATTLE, sold_out: true }] }),
      modifier("Milk", "Staff test blend", 0, { hidden_online: true }),
    ]),
    list("Extras", [modifier("Extras", "Extra shot", 100), modifier("Extras", "Vanilla", 60), modifier("Extras", "Decaf", 0)], { max_selected_modifiers: 3 }),
    list("Choose six cookies", ["Oat", "Ginger", "Cocoa", "Lemon"].map((n) => modifier("Choose six cookies", n, 0)), { min_selected_modifiers: 6, max_selected_modifiers: 6, allow_quantities: true }),
    object("MODIFIER_LIST", "Name on the cake", { name: "Name on the cake", modifier_type: "TEXT", text_required: true, max_length: 30 }),
    object("MODIFIER_LIST", "Anything to tell us", { name: "Anything to tell us", modifier_type: "TEXT", text_required: false, max_length: 100 }),
    list("Which side", [modifier("Which side", "Salad", 0), modifier("Which side", "Soup", 50)], { min_selected_modifiers: 1, max_selected_modifiers: 1 }),
    list("Make it a meal", [modifier("Make it a meal", "Add a side", 300, { child_modifier_list_ids: [id("MODIFIER_LIST", "Which side")] }), modifier("Make it a meal", "Add a cookie", 200)]),

    item("Latte", [variation("Latte", "Small", 475, { ordinal: 1, location_overrides: [{ location_id: BALLARD, price_money: money(495), pricing_type: "FIXED_PRICING" }] }), variation("Latte", "Medium", 525, { ordinal: 2 }), variation("Latte", "Large", 575, { ordinal: 3 })], {
      in: ["Coffee", "Espresso station"],
      ...TAXED,
      lists: [uses("Milk", { min_selected_modifiers: 1, max_selected_modifiers: 1 }), uses("Extras")],
      data: { ...food({ contains: ["MILK"], diet: ["VEGETARIAN"] }), description: "Two shots and steamed milk.", description_html: "<p>Two shots and <b>steamed</b> milk.</p>", description_plaintext: "Two shots and steamed milk.", image_ids: [id("IMAGE", "latte")] },
    }),
    item("Drip coffee", [variation("Drip coffee", "Regular", 350)], { in: ["Coffee"], ...TAXED, data: food({ diet: ["VEGAN"] }) }),
    item("Cold brew", [variation("Cold brew", "Regular", 450, { location_overrides: [{ location_id: SEATTLE, sold_out: true, sold_out_valid_until: "2027-03-02T14:00:00Z" }] })], { in: ["Coffee"], ...TAXED, data: food({}) }),
    item("Almond croissant", [variation("Almond croissant", "Regular", 425, { track_inventory: true, sku: "CROISSANT-ALM" })], { in: ["Bakery"], ...TAXED, data: { ...food({ contains: ["GLUTEN", "MILK", "EGGS", "TREE_NUTS"] }), image_ids: [id("IMAGE", "croissant")] } }),
    item("Avocado toast", [variation("Avocado toast", "Regular", 1150)], { in: ["Kitchen", "Breakfast menu"], ...TAXED, lists: [uses("Make it a meal"), uses("Anything to tell us")], data: food({ contains: ["GLUTEN"], also: ["Chilli"], diet: ["VEGAN"] }) }),
    item("Breakfast burrito", [variation("Breakfast burrito", "Regular", 1095)], { in: ["Breakfast menu"], ...TAXED, data: food({ contains: ["EGGS", "GLUTEN"] }) }),
    item("Ethiopia Guji", [beans("12 oz", "Whole bean", 1900), beans("12 oz", "Filter", 1900), beans("2 lb", "Whole bean", 3600), beans("2 lb", "Filter", 3600, { location_overrides: [{ location_id: SEATTLE, sold_out: true }] })], { in: ["Beans to take home"], data: { is_taxable: false, tax_ids: [], item_options: [{ item_option_id: id("ITEM_OPTION", "Size") }, { item_option_id: id("ITEM_OPTION", "Grind") }] } }),
    item("Loose tea", [variation("Loose tea", "By the ounce", 250, { measurement_unit_id: id("MEASUREMENT_UNIT", "Ounce") })], { in: ["Beans to take home"], ...TAXED }),
    item("Catering platter", [variation("Catering platter", "Regular", null)], { in: ["Kitchen"], ...TAXED }),
    item("Cookie box", [variation("Cookie box", "Regular", 1500)], { in: ["Bakery"], ...TAXED, lists: [uses("Choose six cookies")] }),
    item("Birthday cake", [variation("Birthday cake", "Regular", 4800)], { in: ["Bakery"], ...TAXED, lists: [uses("Name on the cake")] }),
    item("House red", [variation("House red", "Glass", 1200)], { in: ["Wine"], ...TAXED, data: { is_alcoholic: true } }),
    item("Gift card", [variation("Gift card", "Regular", 2500)], { in: ["Gifts"], data: { product_type: "GIFT_CARD" } }),
    item("Latte art class", [variation("Latte art class", "Regular", 6000)], { in: ["Gifts"], data: { product_type: "EVENT" } }),
    item("Pumpkin loaf", [variation("Pumpkin loaf", "Regular", 400)], { in: ["Bakery"], ...TAXED, data: { is_archived: true } }),
    item("Ballard bagel", [variation("Ballard bagel", "Regular", 300, {}, { present_at_all_locations: false, present_at_location_ids: [BALLARD] })], { in: ["Bakery"], ...TAXED, more: { present_at_all_locations: false, present_at_location_ids: [BALLARD] } }),
  ];
  return {
    merchant: us.merchant_id,
    locations: [
      location("Capitol Hill", { ...us, address: { address_line_1: "1401 11th Ave", locality: "Seattle", administrative_district_level_1: "WA", postal_code: "98122", country: "US" }, phone_number: "+1 206-555-0142", website_url: "https://junipercoffee.example", business_email: "hello@junipercoffee.example", business_hours: week(["MON-FRI", "07:00", "18:00"], ["SAT-SUN", "08:00", "17:00"]) }),
      location("Ballard", { ...us, address: { address_line_1: "5214 Ballard Ave NW", locality: "Seattle", administrative_district_level_1: "WA", postal_code: "98107", country: "US" }, business_hours: week(["MON-SUN", "07:00", "15:00"]) }),
      location("Farmers market cart", { ...us, type: "MOBILE", business_hours: {} }),
      location("Old roastery", { ...us, status: "INACTIVE" }),
    ],
    objects,
    counts: new Map([[`${id("ITEM_VARIATION", "Almond croissant / Regular")}@${SEATTLE}`, "6"], [`${id("ITEM_VARIATION", "Almond croissant / Regular")}@${BALLARD}`, "2"]]),
    rules: [],
    charges: [],
  };
}

export const LONDON = locationId("Fern & Rye");
export const fernAndRye = () => pricedIn("GBP", (): Shop => {
  const uk = { merchant_id: "MLFERNANDRYE", business_name: "Fern & Rye", country: "GB", currency: "GBP", timezone: "Europe/London", language_code: "en-GB" };
  return {
    merchant: uk.merchant_id,
    locations: [location("Fern & Rye", { ...uk, address: { address_line_1: "18 Exmouth Market", locality: "London", postal_code: "EC1R 4QE", country: "GB" }, phone_number: "+44 20 7946 0123", business_hours: week(["MON-SAT", "07:30", "19:00"], ["SUN", "09:00", "16:00"]) })],
    objects: [
      category("Hot drinks"),
      category("Bread"),
      category("Lunch"),
      tax("VAT", "20", "INCLUSIVE"),
      item("Flat white", [variation("Flat white", "Regular", 360)], { in: ["Hot drinks"], taxes: ["VAT"], data: food({ contains: ["MILK"] }) }),
      item("Sourdough loaf", [variation("Sourdough loaf", "Regular", 480)], { in: ["Bread"], data: food({ contains: ["GLUTEN"], diet: ["VEGAN"] }) }),
      item("Cheddar toastie", [variation("Cheddar toastie", "Regular", 750)], { in: ["Lunch"], taxes: ["VAT"], data: food({ contains: ["GLUTEN", "MILK"], diet: ["VEGETARIAN"] }) }),
    ],
    counts: new Map(),
    rules: [],
    charges: [],
  };
});

export const KYOTO = locationId("喫茶ほし");
/** A coffee house in Kyoto: yen have no smaller unit, and the tax is inside the price at two rates. */
export const hoshi = () => pricedIn("JPY", (): Shop => {
  const jp = { merchant_id: "MLHOSHI", business_name: "喫茶ほし", country: "JP", currency: "JPY", timezone: "Asia/Tokyo", language_code: "ja-JP" };
  return {
    merchant: jp.merchant_id,
    locations: [location("喫茶ほし", { ...jp, address: { address_line_1: "東洞院通1-2", locality: "京都市中京区", administrative_district_level_1: "京都府", postal_code: "604-0000", country: "JP" }, business_hours: week(["MON-SUN", "08:00", "20:00"]) })],
    objects: [
      category("飲み物"),
      tax("消費税", "10", "INCLUSIVE"),
      tax("軽減税率", "8", "INCLUSIVE"),
      item("ブレンドコーヒー", [variation("ブレンドコーヒー", "レギュラー", 580)], { in: ["飲み物"], taxes: ["軽減税率"], data: food({}) }),
      item("マグカップ", [variation("マグカップ", "レギュラー", 2350)], { taxes: ["消費税"] }),
    ],
    counts: new Map(),
    rules: [],
    charges: [],
  };
});

/** One object of a shop, to change it as its owner would: `objectOf(shop, "ITEM", "Latte").item_data`. */
export function objectOf(shop: Shop, type: keyof typeof KIND, name: string): Json {
  const wanted = id(type, name);
  for (const x of shop.objects) {
    if (x.id === wanted) return x;
    const inside = (x.item_data?.variations ?? x.modifier_list_data?.modifiers ?? x.item_option_data?.values ?? []).find((y: Json) => y.id === wanted);
    if (inside) return inside;
  }
  throw new Error(`No ${type} ${name}`);
}
