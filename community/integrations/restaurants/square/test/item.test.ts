/** The rules of menu.ts, one at a time: a single item as Square keeps it, with one thing changed, and what a customer may be told of it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { itemOf, menuOf, readItem, type At, type Dish, type Section } from "../src/menu.ts";
import type { CatalogObject, Item, Modifier, ModifierList, ModifierUse, Variation } from "../src/square.ts";
import { DAY, NOW } from "./helpers.ts";

const HERE = "LHERE";
const AT: At = { place: HERE, currency: "USD", now: NOW, offered: () => true, alcohol: false };
const usd = (amount: number) => ({ amount, currency: "USD" });

/** Sold in one size for five dollars, everywhere, by nobody counted. */
const size = (data: Variation = {}, more: CatalogObject = {}): CatalogObject => ({ type: "ITEM_VARIATION", id: "V1", item_variation_data: { name: "Regular", pricing_type: "FIXED_PRICING", price_money: usd(500), ...data }, ...more });
const soup = (data: Item = {}, more: CatalogObject = {}): CatalogObject => ({ type: "ITEM", id: "SOUP", item_data: { name: "Soup", variations: [size()], ...data }, ...more });
/** What came with it, and what was counted. */
type Beside = { by?: CatalogObject[]; counts?: Record<string, number>; at?: Partial<At> };
const read = (x: CatalogObject, { by = [], counts = {}, at = {} }: Beside = {}) => readItem(x, { by: new Map(by.map((o) => [o.id!, o])), counts: new Map(Object.entries(counts)) }, { ...AT, ...at });
function dish(x: CatalogObject, beside?: Beside): Dish {
  const d = read(x, beside);
  if (d === "forgotten" || "because" in d) assert.fail(`not on the menu: ${JSON.stringify(d)}`);
  return d;
}
/** Runs one test for a table: a name, and what the reading gives beside what it should give. */
const table = (name: string, cases: Record<string, [unknown, unknown]>) =>
  test(name, () => {
    for (const [what, [got, expected]] of Object.entries(cases)) assert.deepEqual(got, expected, what);
  });

const left = (because: string, name = "Soup") => ({ name, because });
table("which items are on the menu, and why the others are not", {
  "as it is": [dish(soup()).name, "Soup"],
  "nothing in it": [read({ type: "ITEM", id: "SOUP" }), "forgotten"],
  deleted: [read(soup({}, { is_deleted: true })), "forgotten"],
  archived: [read(soup({ is_archived: true })), "forgotten"],
  "sold only elsewhere": [read(soup({}, { present_at_all_locations: false, present_at_location_ids: ["LTHERE"] })), left("elsewhere")],
  "sold here only": [dish(soup({}, { present_at_all_locations: false, present_at_location_ids: ["LTHERE", HERE] })).name, "Soup"],
  "sold everywhere but here": [read(soup({}, { present_at_all_locations: true, absent_at_location_ids: [HERE] })), left("elsewhere")],
  "an appointment": [read(soup({ product_type: "APPOINTMENTS_SERVICE" })), left("kind")],
  "made to order": [dish(soup({ product_type: "FOOD_AND_BEV" })).name, "Soup"],
  "wine, to a shop that did not choose to offer it": [read(soup({ is_alcoholic: true })), left("alcohol")],
  "wine, to one that did": [dish(soup({ is_alcoholic: true }), { at: { alcohol: true } }).alcoholic, true],
  "without a name": [read(soup({ name: " " })), left("unreadable", "An item without a name")],
  "with an id no basket can carry": [read(soup({}, { id: "SOUP OF THE DAY" })), left("unreadable")],
  "sold in no size": [read(soup({ variations: [] })), left("unreadable")],
  "sizes Square did not send": [read(soup({ variations: undefined })), left("unreadable")],
  "each size sold elsewhere": [read(soup({ variations: [size({}, { present_at_all_locations: false })] })), left("elsewhere")],
  "each size not for sale": [read(soup({ variations: [size({ sellable: false })] })), left("elsewhere")],
  "sizes with nothing in them": [read(soup({ variations: [{ id: "V1" }, size({}, { id: undefined })] })), left("elsewhere")],
  "in no part the shop ticked": [read(soup(), { at: { offered: () => false } }), left("unticked")],
});

const priced = (data: Variation, at?: Partial<At>) => {
  const d = dish(soup({ variations: [size(data)] }), { at });
  return [d.sizes[0].price, d.why];
};
const here = (override: object) => ({ location_overrides: [{ location_id: "LTHERE", price_money: usd(1) }, { location_id: HERE, ...override }] });
const asked = [null, "its price is asked at the shop"];
table("what it costs here, or why nobody can say", {
  "one price": [priced({}), [500, ""]],
  "another price here": [priced(here({ price_money: usd(650) })), [650, ""]],
  "nothing": [priced({ price_money: usd(0) }), [0, ""]],
  "asked at the till": [priced({ pricing_type: "VARIABLE_PRICING" }), asked],
  "asked at the till, here": [priced(here({ pricing_type: "VARIABLE_PRICING" })), asked],
  "asked elsewhere, fixed here": [priced({ pricing_type: "VARIABLE_PRICING", ...here({ pricing_type: "FIXED_PRICING", price_money: usd(650) }) }), [650, ""]],
  "no price at all": [priced({ price_money: undefined }), asked],
  "less than nothing": [priced({ price_money: usd(-1) }), asked],
  "another currency": [priced({}, { currency: "CAD" }), asked],
  "half a cent": [priced({ price_money: usd(0.5) }), asked],
  "by weight": [priced({ measurement_unit_id: "GRAM" }), [null, "it is sold by weight or measure"]],
});

const stocked = (data: Variation, counts: Record<string, number> = {}) => {
  const { available, stock } = dish(soup({ variations: [size(data)] }), { counts }).sizes[0];
  return stock === undefined ? available : [available, stock];
};
table("whether there is any left", {
  "nobody counts": [stocked({}), true],
  "counted once, and not any more": [stocked({ track_inventory: false }, { V1: 0 }), true],
  "never counted": [stocked({ track_inventory: true }), true],
  "whole ones": [stocked({ track_inventory: true }, { V1: 3.7 }), [true, 3]],
  "none": [stocked({ track_inventory: true }, { V1: 0 }), [false, 0]],
  "sold more than there were": [stocked({ track_inventory: true }, { V1: -2 }), [false, 0]],
  "counted here only": [stocked(here({ track_inventory: true }), { V1: 2 }), [true, 2]],
  "not counted here": [stocked({ track_inventory: true, ...here({ track_inventory: false }) }, { V1: 0 }), true],
  "marked sold out": [stocked(here({ sold_out: true })), false],
  "marked sold out, whatever was counted": [stocked({ track_inventory: true, ...here({ sold_out: true }) }, { V1: 5 }), [false, 0]],
  "sold out until tomorrow": [stocked(here({ sold_out: true, sold_out_valid_until: new Date(NOW + DAY).toISOString() })), false],
  "sold out until yesterday": [stocked(here({ sold_out: true, sold_out_valid_until: new Date(NOW - DAY).toISOString() })), true],
  "sold out until this moment": [stocked(here({ sold_out: true, sold_out_valid_until: new Date(NOW).toISOString() })), true],
});

const option = (id: string, name: object, value?: string): CatalogObject => ({ type: "ITEM_OPTION", id, item_option_data: { ...name, values: [{ id: `${id}1`, item_option_value_data: { name: value } }] } });
const grown = Array.from({ length: 6 }, (_, i) => option(`O${i}`, { name: `Kind ${i}` }, "Yes"));
const sized = (data: Variation, by: CatalogObject[] = []) => {
  const { name, sku, image, attributes } = dish(soup({ variations: [size(data)] }), { by }).sizes[0];
  return { name, sku, image, attributes: attributes.map((a) => `${a.name}: ${a.value}`) };
};
const picture = (id: string, url?: string): CatalogObject => ({ type: "IMAGE", id, image_data: { url } });
const made = (...options: CatalogObject[]) => ({ item_option_values: options.map((o) => ({ item_option_id: o.id, item_option_value_id: `${o.id}1` })) });
table("what a size is called, looks like and is made of", {
  "without a name": [sized({ name: "" }).name, "Regular"],
  "its code": [sized({ sku: " LATTE-S " }).sku, "LATTE-S"],
  "no picture": [sized({ image_ids: ["P1"] }).image, ""],
  "the first picture that can be shown": [sized({ image_ids: ["P1", "P2", "P3", "P4"] }, [picture("P1"), picture("P2", "http://pictures.example/2.jpg"), picture("P3", "https://pictures.example/3.jpg"), picture("P4", "https://pictures.example/4.jpg")]).image, "https://pictures.example/3.jpg"],
  "size and colour": [sized(made(grown[0], grown[1]), grown).attributes, ["Kind 0: Yes", "Kind 1: Yes"]],
  "the name for customers first": [sized(made(option("O", {})), [option("O", { display_name: "Colour", name: "Shirt colour" }, "Red")]).attributes, ["Colour: Red"]],
  "without its name or its value": [sized(made(grown[0], grown[1], grown[2]), [option("O0", {}, "Yes"), option("O1", { name: "Kind 1" }), grown[2]]).attributes, ["Kind 2: Yes"]],
  "one Square did not send": [sized({ item_option_values: [{}, ...made(grown[0]).item_option_values] }, grown).attributes, ["Kind 0: Yes"]],
  "five at most": [sized(made(...grown), grown).attributes.length, 5],
});

const modifier = (name: string, data: Modifier = {}, more: CatalogObject = {}): CatalogObject => ({ type: "MODIFIER", id: `M${name}`, modifier_data: { name, ...data }, ...more });
const list = (data: ModifierList = {}, more: CatalogObject = {}): CatalogObject => ({ type: "MODIFIER_LIST", id: "L", modifier_list_data: { name: "Milk", modifiers: ["A", "B", "C"].map((n) => modifier(n)), ...data }, ...more });
const uses = (use: ModifierUse = {}) => soup({ modifier_list_info: [{ modifier_list_id: "L", ...use }] });
/** "1-3 A,B,C" for the choices a customer has; the reason when it cannot be ordered; "sold out"; "" when there is nothing to choose. */
const choose = (l: CatalogObject | null, use?: ModifierUse, by: CatalogObject[] = []) => {
  const d = dish(uses(use), { by: [...(l ? [l] : []), ...by] });
  if (!d.sizes[0].available) return ["sold out", d.why].filter(Boolean).join(": ");
  if (d.why) return d.why;
  return d.groups.map((g) => `${g.min}-${g.max} ${g.choices.map((c) => c.name).join()}`).join();
};
const unread = "its choices could not be read";
table("what can be chosen, and how much of it", {
  "as the list has it": [choose(list()), "0-3 A,B,C"],
  "the list did not come along": [choose(null), unread],
  "a list with nothing in it": [choose({ type: "MODIFIER_LIST", id: "L" }), unread],
  "a list no basket can name": [choose(list({}, { id: "L 1" }), { modifier_list_id: "L 1" }), unread],
  "a use that names no list": [choose(list(), { modifier_list_id: undefined }), unread],
  "a list not for this location": [choose(list({ min_selected_modifiers: 1 }, { absent_at_location_ids: [HERE] })), ""],
  "a list the item switched off": [choose(list({ min_selected_modifiers: 1 }), { enabled: false }), ""],
  "a text that must be written": [choose(list({ modifier_type: "TEXT", text_required: true })), "something has to be written for it"],
  "a text that may be written": [choose(list({ modifier_type: "TEXT" })), ""],
  "the item sets only the least": [choose(list({ min_selected_modifiers: 0, max_selected_modifiers: 1 }), { min_selected_modifiers: 2 }), "2-3 A,B,C"],
  "the item sets only the most": [choose(list({ min_selected_modifiers: 2, max_selected_modifiers: 3 }), { max_selected_modifiers: 1 }), "0-1 A,B,C"],
  "less than none": [choose(list({ min_selected_modifiers: -5, max_selected_modifiers: -5 })), "0-3 A,B,C"],
  "an old list for one choice": [choose(list({ selection_type: "SINGLE" })), "0-1 A,B,C"],
  "an old list for one choice that says two": [choose(list({ selection_type: "SINGLE", max_selected_modifiers: 2 })), "0-2 A,B,C"],
  "an old list for one choice that says two, and the item asks for at least one": [choose(list({ selection_type: "SINGLE", max_selected_modifiers: 2 }), { min_selected_modifiers: 1, max_selected_modifiers: 0 }), "1-3 A,B,C"],
  "an old list for one choice, and the item asks for at least one": [choose(list({ selection_type: "SINGLE" }), { min_selected_modifiers: 1, max_selected_modifiers: -1 }), "1-1 A,B,C"],
  "an old list for one choice, and the item allows two": [choose(list({ selection_type: "SINGLE" }), { min_selected_modifiers: 0, max_selected_modifiers: 2 }), "0-2 A,B,C"],
  "more than there is": [choose(list({ min_selected_modifiers: 4 })), "it needs the same choice more than once"],
});

const rest = [modifier("B"), modifier("C")];
const one = (first: CatalogObject, min = 0, by: CatalogObject[] = [], use: ModifierUse = {}) => choose(list({ modifiers: [first, ...rest], min_selected_modifiers: min }), use, by);
const nested = (data?: ModifierList): CatalogObject => ({ type: "MODIFIER_LIST", id: "INNER", modifier_list_data: data });
const opens = modifier("A", { child_modifier_list_ids: ["INNER"] });
const sold = modifier("A", { location_overrides: [{ location_id: HERE, sold_out: true }] });
const further = "one of its choices opens more of them";
table("which choices are left, and what that means where one must be made", {
  "all": [one(modifier("A")), "0-3 A,B,C"],
  "without an id": [one(modifier("A", {}, { id: undefined })), "0-2 B,C"],
  "with an id no basket can carry": [one(modifier("A", {}, { id: "M A" })), "0-2 B,C"],
  "with nothing in it": [one({ type: "MODIFIER", id: "MA" }), "0-2 B,C"],
  "without a name": [one(modifier("A", { name: " " })), "0-2 B,C"],
  "not at this location": [one(modifier("A", {}, { absent_at_location_ids: [HERE] })), "0-2 B,C"],
  "deleted": [one(modifier("A", {}, { is_deleted: true })), "0-2 B,C"],
  "in another currency": [one(modifier("A", { price_money: { amount: 50, currency: "CAD" } })), "0-2 B,C"],
  "hidden online": [one(modifier("A", { hidden_online: true })), "0-2 B,C"],
  "hidden online, and shown for this item": [one(modifier("A", { hidden_online: true }), 0, [], { modifier_overrides: [{ modifier_id: "MA", hidden_online_override: "NO" }] }), "0-3 A,B,C"],
  "hidden for this item": [one(modifier("A"), 0, [], { modifier_overrides: [{ modifier_id: "MA", hidden_online_override: "YES" }] }), "0-2 B,C"],
  "sold out here": [one(sold), "0-2 B,C"],
  "sold out here, and all three are needed": [one(sold, 3), "sold out"],
  "sold out elsewhere": [one(modifier("A", { location_overrides: [{ location_id: "LTHERE", sold_out: true }] })), "0-3 A,B,C"],
  "opens a list Square did not send": [one(opens), "0-2 B,C"],
  "opens a list that must be answered": [one(opens, 0, [nested({ min_selected_modifiers: 1 })]), "0-2 B,C"],
  "opens a list that may stay unanswered": [one(opens, 0, [nested({ min_selected_modifiers: 0 })]), "0-3 A,B,C"],
  "opens a list without limits": [one(opens, 0, [nested({})]), "0-3 A,B,C"],
  "opens a text that must be written": [one(opens, 0, [nested({ modifier_type: "TEXT", text_required: true })]), "0-2 B,C"],
  "opens a text that may be written": [one(opens, 0, [nested({ modifier_type: "TEXT", min_selected_modifiers: 1 })]), "0-3 A,B,C"],
  "opens more, and all three are needed": [one(opens, 3), further],
  "opens more, another is sold out, and all three are needed": [choose(list({ modifiers: [opens, { ...sold, id: "MD" }, modifier("C")], min_selected_modifiers: 3 })), further],
  "none left, and none needed": [choose(list({ modifiers: [sold] })), ""],
});

const chosen = (modifiers: CatalogObject[], use: ModifierUse = {}) => dish(uses(use), { by: [list({ modifiers })] }).groups[0].choices;
table("what a choice costs, which comes first, and which is made already", {
  "nothing to pay": [chosen([modifier("A")])[0].price, 0],
  "a price": [chosen([modifier("A", { price_money: usd(80) })])[0].price, 80],
  "less without it": [chosen([modifier("A", { price_money: usd(-50) })])[0].price, -50],
  "another price here": [chosen([modifier("A", { price_money: usd(80), location_overrides: [{ location_id: HERE, price_money: usd(90) }] })])[0].price, 90],
  "in the shop's order": [chosen([modifier("C", { ordinal: 2 }), modifier("A"), modifier("B", { ordinal: 1 })]).map((c) => c.name).join(), "A,B,C"],
  "not made": [chosen([modifier("A")])[0].on, false],
  "made by the list": [chosen([modifier("A", { on_by_default: true })])[0].on, true],
  "made by the item, the old way": [chosen([modifier("A")], { modifier_overrides: [{ modifier_id: "MA", on_by_default: true }] })[0].on, true],
  "unmade by the item": [chosen([modifier("A", { on_by_default: true })], { modifier_overrides: [{ modifier_id: "MA", on_by_default: true, on_by_default_override: "NO" }] })[0].on, false],
  "a list without a name": [dish(uses(), { by: [list({ name: "" })] }).groups[0].name, "Choices"],
});

const category = (id: string, data: object = {}, more: CatalogObject = {}): CatalogObject => ({ type: "CATEGORY", id, category_data: { name: `Part ${id}`, ...data }, ...more });
const menu = (id: string, periods: string[] = []) => category(id, { category_type: "MENU_CATEGORY", availability_period_ids: periods });
const morning: CatalogObject = { type: "AVAILABILITY_PERIOD", id: "AM", availability_period_data: { day_of_week: "MON", start_local_time: "07:00", end_local_time: "11:00" } };
const evening: CatalogObject = { type: "AVAILABILITY_PERIOD", id: "PM", availability_period_data: { day_of_week: "MON", start_local_time: "18:00", end_local_time: "22:00" } };
const under = (data: Item, by: CatalogObject[]) => dish(soup(data), { by }).sections.map((s) => s.name).join();
const served = (ids: string[], by: CatalogObject[]) => dish(soup({ categories: ids.map((id) => ({ id })) }), { by: [...by, morning, evening] }).served;
table("the parts of the menu it stands under, and when it is served", {
  "none": [under({}, []), "In no category"],
  "two": [under({ categories: [{ id: "1" }, { id: "2" }] }, [category("1"), category("2")]), "Part 1,Part 2"],
  "the old way to say it": [under({ category_id: "1" }, [category("1")]), "Part 1"],
  "only for the shop's reports": [under({ categories: [], reporting_category: { id: "1" } }, [category("1")]), "Part 1"],
  "one Square did not send": [under({ categories: [{ id: "1" }, {}] }, []), "In no category"],
  "one that is deleted": [under({ categories: [{ id: "1" }] }, [category("1", {}, { is_deleted: true })]), "In no category"],
  "one with an id BizPlug cannot ask for": [under({ categories: [{ id: "1 2" }] }, [category("1 2")]), "In no category"],
  "one with nothing in it": [under({ categories: [{ id: "1" }] }, [{ type: "CATEGORY", id: "1" }]), "In no category"],
  "where the kitchen reads its orders": [under({ categories: [{ id: "1" }, { id: "2" }] }, [category("1", { category_type: "KITCHEN_CATEGORY" }), category("2")]), "Part 2"],
  "one without a name": [under({ categories: [{ id: "1" }] }, [category("1", { name: "" })]), "Other"],
  "a menu only": [under({ categories: [{ id: "1" }] }, [menu("1")]), "Part 1"],
  "a menu and a part of the shop": [under({ categories: [{ id: "1" }, { id: "2" }] }, [menu("1"), category("2")]), "Part 2"],
  "hidden on the shop's own site": [dish(soup({ categories: [{ id: "1" }] }), { by: [category("1", { online_visibility: false })] }).sections[0].online, false],
  "served all day": [served(["1"], [menu("1")]), null],
  "served in the morning": [served(["1"], [menu("1", ["AM"])]), { mon: [[420, 660]] }],
  "on a morning menu and an evening menu": [served(["1", "2"], [menu("1", ["AM"]), menu("2", ["PM"])]), { mon: [[420, 660], [1080, 1320]] }],
  "on a morning menu and one for all day": [served(["1", "2"], [menu("1", ["AM"]), menu("2")]), null],
  "in a part with hours of its own, and on no menu": [served(["2"], [category("2", { availability_period_ids: ["PM"] })]), { mon: [[1080, 1320]] }],
  "on a morning menu and in a part with hours of its own": [served(["1", "2"], [menu("1", ["AM"]), category("2", { availability_period_ids: ["PM"] })]), { mon: [[420, 660]] }],
  "hours Square did not send": [served(["1"], [menu("1", ["NOON"])]), null],
});

const tax = (id: string, percentage: string | undefined, data: object = {}, more: CatalogObject = {}): CatalogObject => ({ type: "TAX", id, tax_data: { percentage, inclusion_type: "ADDITIVE", ...data }, ...more });
const taxed = (ids: string[], by: CatalogObject[], data: Item = {}) => {
  const { rate, added } = dish(soup({ tax_ids: ids, ...data }), { by });
  return [rate, added];
};
table("its tax: the rate when it is one, and whether it comes on top", {
  "none": [taxed([], []), [undefined, false]],
  "added at the till": [taxed(["T"], [tax("T", "10.35")]), [10.35, true]],
  "inside the price": [taxed(["T"], [tax("T", "20", { inclusion_type: "INCLUSIVE" })]), [20, false]],
  "two": [taxed(["T", "U"], [tax("T", "10"), tax("U", "5")]), [undefined, true]],
  "not taxable, whatever it names": [taxed(["T"], [tax("T", "10")], { is_taxable: false }), [undefined, false]],
  "a tax that is switched off": [taxed(["T", "U"], [tax("T", "10", { enabled: false }), tax("U", "5")]), [5, true]],
  "a tax of another location": [taxed(["T"], [tax("T", "10", {}, { absent_at_location_ids: [HERE] })]), [undefined, false]],
  "a tax Square did not send": [taxed(["T", "U"], [tax("T", "10")]), [undefined, true]],
  "a tax with nothing in it": [taxed(["T"], [{ type: "TAX", id: "T" }]), [undefined, false]],
  "no rate": [taxed(["T"], [tax("T", undefined)]), [undefined, true]],
  "nothing": [taxed(["T"], [tax("T", "0")]), [undefined, true]],
  "half a percent": [taxed(["T"], [tax("T", "0.5")]), [0.5, true]],
  "all of it": [taxed(["T"], [tax("T", "100")]), [undefined, true]],
  "nearly all of it": [taxed(["T"], [tax("T", "99.5")]), [99.5, true]],
});

/** What travels: JSON leaves out what is undefined. */
const sent = (...of: Parameters<typeof dish>) => JSON.parse(JSON.stringify(itemOf(dish(...of))));

test("the item as BizPlug gets it says what there is, and leaves out what there is not", () => {
  const bare = sent(soup());
  assert.deepEqual(bare, { id: "SOUP", name: "Soup", category_ids: ["none"], price: 500, available: true });
  const by = [picture("P1", "https://pictures.example/1.jpg"), grown[0], list({ modifiers: [modifier("A", { on_by_default: true })] })];
  const one = sent(soup({ variations: [size({ sku: "S-1", track_inventory: true })], modifier_list_info: [{ modifier_list_id: "L" }] }), { by, counts: { V1: 4 } });
  assert.deepEqual([one.sku, one.stock, one.variants], ["S-1", 4, undefined]);
  assert.deepEqual(one.option_groups, [{ id: "L", name: "Milk", min: 0, max: 1, options: [{ id: "MA", name: "A", price: 0, default: true }] }]);
  const two = sent(soup({ variations: [size({ sku: "S-1", image_ids: ["P1"], ordinal: 2, track_inventory: true, ...made(grown[0]) }), size({ name: "Large", price_money: usd(700) }, { id: "V2" })] }), { by, counts: { V1: 4 } });
  assert.deepEqual([two.sku, two.stock, two.price, two.variant_required], [undefined, undefined, 500, true]);
  assert.deepEqual(two.variants, [
    { id: "V2", name: "Large", price: 700, available: true },
    { id: "V1", name: "Regular", price: 500, available: true, stock: 4, sku: "S-1", image_url: "https://pictures.example/1.jpg", attributes: [{ name: "Kind 0", value: "Yes" }] },
  ]);
  // What cannot be ordered has no price, and nothing to choose.
  const no = sent(soup({ modifier_list_info: [{ modifier_list_id: "L" }, { modifier_list_id: "GONE" }] }), { by });
  assert.deepEqual([no.price, no.option_groups, no.description], [null, undefined, "Cannot be ordered here: its choices could not be read."]);
});

test("one size is asked for, one has sold out and one can be had: so can the item, at that price", () => {
  const { price, available, description, variants } = sent(soup({ variations: [size({ pricing_type: "VARIABLE_PRICING" }), size(here({ sold_out: true, price_money: usd(900) }), { id: "V2" }), size({ price_money: usd(700) }, { id: "V3" })] }));
  assert.deepEqual([price, available, description], [700, true, undefined]);
  assert.deepEqual(variants.map((v: Record<string, unknown>) => [v.price, v.available]), [[null, true], [900, false], [700, true]]);
});

test("the shop's words come first, then when it is served, then why it cannot be ordered here", () => {
  const said = (data: Item) => sent(soup(data), { by: [menu("1", ["AM"]), morning] }).description;
  const [early, never] = [{ categories: [{ id: "1" }] }, { modifier_list_info: [{ modifier_list_id: "GONE" }] }];
  assert.equal(said({ description: "Leek and potato." }), "Leek and potato.");
  assert.equal(said({ description: "<p>Leek</p>", description_plaintext: "Leek" }), "Leek");
  assert.equal(said({ description: "Leek.", ...early }), "Leek. Served Mon 07:00-11:00.");
  assert.equal(said({ description: "Leek.", ...never }), "Leek. Cannot be ordered here: its choices could not be read.");
  assert.equal(said({ ...early, ...never }), "Served Mon 07:00-11:00. Cannot be ordered here: its choices could not be read.");
});

test("nothing is longer than order/1 lets it be", () => {
  const long = "Long ".repeat(500);
  const by = [list({ name: long, modifiers: [modifier(long, {}, { id: "MA" })] }), category("1", { name: long }), option("O", { name: long }, long)];
  const label = [{ custom_name: long }, { standard_name: long }];
  const d = dish(soup({ name: long, description_plaintext: long, categories: [{ id: "1" }], variations: [size({ name: long, sku: long, ...made(option("O", {})) })], modifier_list_info: [{ modifier_list_id: "L" }], food_and_beverage_details: { ingredients: label, dietary_preferences: label } }), { by });
  const [{ name, sku, attributes }, group] = [d.sizes[0], d.groups[0]];
  assert.deepEqual([d.name, d.sections[0].name, name, group.name, group.choices[0].name].map((s) => s.length), Array(5).fill(120));
  assert.deepEqual([d.description.length, sku.length, attributes[0].name.length, attributes[0].value.length], [1000, 64, 60, 60]);
  assert.deepEqual([...d.allergens, ...d.dietary].map((s) => s.length), Array(4).fill(60));
  // What the shop cannot know is said all the same: its own words make room for it.
  const { description } = itemOf({ ...d, why: "it is sold by weight or measure" }) as { description: string };
  assert.ok(description.length <= 1000 && description.length > 990, String(description.length));
  assert.match(description, /^Long Long .* Cannot be ordered here: it is sold by weight or measure\.$/);
});

test("pictures: the first five that can be shown", () => {
  const by = Array.from({ length: 8 }, (_, i) => picture(`P${i}`, i === 1 ? "ftp://pictures.example/1.jpg" : `https://pictures.example/${i}.jpg`));
  assert.deepEqual(dish(soup({ image_ids: ["GONE", ...by.map((p) => p.id!)] }), { by }).images, [0, 2, 3, 4, 5].map((i) => `https://pictures.example/${i}.jpg`));
});

test("labels: Square's own in words, the shop's as typed, each once", () => {
  const named = [{ standard_name: "GLUTEN" }, { standard_name: "TREE_NUTS" }, { custom_name: "Grandma's  spice" }, { standard_name: "GLUTEN" }, {}];
  const d = dish(soup({ food_and_beverage_details: { ingredients: named, dietary_preferences: Array.from({ length: 30 }, (_, i) => ({ custom_name: `Diet ${i}` })) } }));
  assert.deepEqual(d.allergens, ["Gluten", "Tree nuts", "Grandma's spice"]);
  assert.equal(d.dietary.length, 20);
});

test("a menu of more than a hundred parts names a hundred, and no item points to one that is not named", () => {
  const parts = Array.from({ length: 101 }, (_, i): Section => ({ id: `C${i}`, name: `Part ${i}`, online: true }));
  const d = dish(soup());
  const { categories, items, prices_include_tax, truncated } = menuOf([...parts.map((s, i) => ({ ...d, id: `I${i}`, sections: [s] })), { ...d, sections: [parts[3], parts[100]] }], "USD", false) as Record<string, any>;
  assert.equal(categories.length, 100);
  assert.deepEqual([items[99].category_ids, items[100].category_ids, items[101].category_ids], [["C99"], [], ["C3"]]);
  assert.deepEqual([prices_include_tax, truncated], [true, undefined]);
  assert.deepEqual([menuOf([d, { ...d, added: true }], "USD", true)].map((m) => [m.prices_include_tax, m.truncated, (m.categories as []).length]), [[false, true, 0]]);
  // And of more than five hundred things it holds five hundred.
  assert.deepEqual([500, 501].map((n) => menuOf(Array(n).fill(d), "USD", false)).map((m) => [(m.items as []).length, m.truncated]), [[500, undefined], [500, true]]);
});
