/**
 * The shop's Square catalog, read as what a chat can order from one location. Nothing here asks Square anything:
 * catalog objects in, dishes out (catalog.ts asks).
 *
 *   an item with one variation is sold as it is; with several, as one of them (`variant_required`)
 *   a modifier list is a group of choices, with the limits, defaults and hidden choices the item itself sets
 *   what has no fixed price, or needs something a basket cannot say, stays on the menu without a price and says why
 *   what is not picked up in a shop (gift cards, services, events...), is archived, or is not sold here is left out
 *
 * The rules are the ones Square's API specification gives for each field; where it leaves something open, the reading
 * that cannot promise too much is taken.
 */
import { MENU_ID, asMinor, plain, publicHttps, type Hours } from "../../../kit/src/index.ts";
import { hoursOf, inWords, union } from "./hours.ts";
import type { CatalogObject, Item, ModifierUse, Money } from "./square.ts";

export type Choice = { id: string; name: string; price: number; on: boolean };
export type Group = { id: string; name: string; min: number; max: number; choices: Choice[] };
export type Size = { id: string; name: string; price: number | null; why: string; available: boolean; stock?: number; sku: string; image: string; attributes: { name: string; value: string }[] };
export type Dish = {
  id: string;
  name: string;
  description: string;
  sections: Section[];
  images: string[];
  /** Sold as one of these; `sized` when the customer has to say which. */
  sizes: Size[];
  sized: boolean;
  groups: Group[];
  allergens: string[];
  dietary: string[];
  /** The hours it is served; null: whenever the shop is open. */
  served: Hours | null;
  /** The one tax rate it carries, in percent, when it is one; `added`: a tax comes on top of its price. */
  rate?: number;
  added: boolean;
  /** Why it can be seen here and not ordered, to follow "Cannot be ordered here:"; "" when it can be ordered. */
  why: string;
  alcoholic: boolean;
};
/** A part of the menu. `online`: not hidden on the shop's own site. */
export type Section = { id: string; name: string; online: boolean };
/** What is in no category is a part of its own, which customers are not shown the name of. */
export const NO_CATEGORY: Section = { id: "none", name: "In no category", online: true };
/** Something in the shop's catalog that is not on this menu. */
export type Left = { name: string; because: "kind" | "elsewhere" | "alcohol" | "unticked" | "unreadable" };

/** For whom the catalog is read: the location, now, and what the shop offers of it. */
export type At = { place: string; currency: string; now: number; offered: (part: Section) => boolean; alcohol: boolean };
/** Every object that came with the items, by id, and what is in stock by variation. */
export type Known = { by: Map<string, CatalogObject>; counts: Map<string, number> };

/** What a customer picks up. The other kinds of items are booked, sent or spent some other way. */
export const GOODS = ["REGULAR", "FOOD_AND_BEV"];

const WHY = {
  asked: "its price is asked at the shop",
  measured: "it is sold by weight or measure",
  written: "something has to be written for it",
  repeated: "it needs the same choice more than once",
  nested: "one of its choices opens more of them",
  unread: "its choices could not be read",
};

const idOf = (x: CatalogObject | undefined) => (typeof x?.id === "string" && MENU_ID.test(x.id) ? x.id : "");
/** Sold, charged or offered at this location: absent only where Square says so. */
const isAt = (x: CatalogObject, place: string) => !x.is_deleted && (x.present_at_all_locations === false ? Boolean(x.present_at_location_ids?.includes(place)) : !x.absent_at_location_ids?.includes(place));
/** An amount of the shop's own currency, or null. */
const amount = (m: Money | undefined, at: At) => (m && m.currency === at.currency ? asMinor(m.amount, at.currency) : null);
const inOrder = <T>(all: T[] | undefined, ordinal: (x: T) => number | undefined) => [...(all ?? [])].sort((a, b) => (ordinal(a) ?? 0) - (ordinal(b) ?? 0));

/** Why an item is not on the menu at all, as far as the item itself says; null when it is. */
export function leftOut(x: CatalogObject, at: At): Left | null | "forgotten" {
  const d = x.item_data;
  // Archived is how a shop says it no longer has something: nobody needs to be told.
  if (!d || x.is_deleted || d.is_archived) return "forgotten";
  const name = nameOf(d);
  const because = !isAt(x, at.place) ? "elsewhere" : !GOODS.includes(d.product_type ?? "REGULAR") ? "kind" : d.is_alcoholic && !at.alcohol ? "alcohol" : !name || !idOf(x) ? "unreadable" : null;
  return because && { name: name || "An item without a name", because };
}
const nameOf = (d: Item) => plain(d.buyer_facing_name, 120) || plain(d.name, 120);

const overrideAt = <T extends { location_id?: string }>(all: T[] | undefined, place: string) => all?.find((o) => o.location_id === place);
/** The shop counts this variation here. */
export const isCounted = (v: CatalogObject, place: string) => {
  const d = v.item_variation_data;
  return Boolean(overrideAt(d?.location_overrides, place)?.track_inventory ?? d?.track_inventory);
};

function sizeOf(v: CatalogObject, known: Known, at: At): Size | null {
  const [id, d] = [idOf(v), v.item_variation_data];
  if (!id || !d || d.sellable === false || !isAt(v, at.place)) return null;
  const here = overrideAt(d.location_overrides, at.place);
  const fixed = (here?.pricing_type ?? d.pricing_type) !== "VARIABLE_PRICING";
  const price = fixed ? amount(here?.price_money ?? d.price_money, at) : null;
  const why = d.measurement_unit_id ? WHY.measured : price === null || price < 0 ? WHY.asked : "";
  const until = Date.parse(here?.sold_out_valid_until ?? "");
  const soldOut = Boolean(here?.sold_out) && !(until <= at.now);
  const count = isCounted(v, at.place) ? known.counts.get(id) : undefined;
  const stock = count === undefined ? undefined : soldOut ? 0 : Math.max(0, Math.floor(count));
  return {
    id,
    name: plain(d.name, 120) || "Regular",
    price: why ? null : price,
    why,
    available: !soldOut && stock !== 0,
    stock,
    sku: plain(d.sku, 64),
    image: imagesOf(d.image_ids, known)[0] ?? "",
    attributes: (d.item_option_values ?? []).slice(0, 5).flatMap((o) => {
      const option = known.by.get(o.item_option_id ?? "")?.item_option_data;
      const name = plain(option?.display_name, 60) || plain(option?.name, 60);
      const value = plain(option?.values?.find((x) => x.id === o.item_option_value_id)?.item_option_value_data?.name, 60);
      return name && value ? [{ name, value }] : [];
    }),
  };
}

const imagesOf = (ids: string[] | undefined, known: Known) =>
  (ids ?? []).flatMap((id) => publicHttps(known.by.get(id)?.image_data?.url)?.toString() ?? []);

/** A choice that cannot be made without making another one inside it. */
const opensMore = (m: CatalogObject, known: Known) =>
  (m.modifier_data?.child_modifier_list_ids ?? []).some((id) => {
    const d = known.by.get(id)?.modifier_list_data;
    return !d || (d.modifier_type === "TEXT" ? Boolean(d.text_required) : (d.min_selected_modifiers ?? 0) > 0);
  });

/** One modifier list as an item uses it. A text: why the item cannot be ordered; "sold out": nothing left that must be chosen. */
function groupOf(use: ModifierUse, known: Known, at: At): Group | string | null {
  const list = known.by.get(use.modifier_list_id ?? "");
  const d = list?.modifier_list_data;
  if (!list || !d || !idOf(list)) return WHY.unread;
  if (!isAt(list, at.place)) return null;
  if (d.modifier_type === "TEXT") return d.text_required ? WHY.written : null;
  // The item's own limits, unless it sets neither (-1); below one means none. A list from before there were limits says
  // that one choice may be made, and keeps saying so until somebody sets how many.
  const set = (n: number | undefined) => n !== undefined && n !== -1;
  const from = set(use.min_selected_modifiers) || set(use.max_selected_modifiers) ? use : d;
  const min = Math.max(0, from.min_selected_modifiers ?? 0);
  const most = (from.max_selected_modifiers ?? 0) > 0 ? from.max_selected_modifiers! : d.selection_type === "SINGLE" && !set(d.max_selected_modifiers) ? 1 : Infinity;

  const choices: Choice[] = [];
  let [soldOut, nested] = [0, 0];
  for (const m of inOrder(d.modifiers, (x) => x.modifier_data?.ordinal)) {
    const [id, x] = [idOf(m), m.modifier_data];
    const own = use.modifier_overrides?.find((o) => o.modifier_id === m.id);
    const name = plain(x?.name, 120);
    if (!id || !x || !name || !isAt(m, at.place)) continue;
    if (own?.hidden_online_override === "YES" || (own?.hidden_online_override !== "NO" && x.hidden_online)) continue;
    const here = overrideAt(x.location_overrides, at.place);
    const money = here?.price_money ?? x.price_money;
    const price = money ? amount(money, at) : 0;
    if (price === null) continue;
    if (here?.sold_out) soldOut++;
    else if (opensMore(m, known)) nested++;
    else choices.push({ id, name, price, on: own?.on_by_default_override === "YES" || (own?.on_by_default_override !== "NO" && Boolean(own?.on_by_default ?? x.on_by_default)) });
  }
  if (choices.length < min) return choices.length + soldOut >= min ? "sold out" : choices.length + soldOut + nested >= min ? WHY.nested : WHY.repeated;
  return choices.length ? { id: idOf(list), name: plain(d.name, 120) || "Choices", min, max: Math.max(1, min, Math.min(most, choices.length)), choices } : null;
}

const WORDS = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replaceAll("_", " ");
/** Labels as the shop entered them: Square's own names in words, the shop's as typed. */
const labels = (all: { standard_name?: string; custom_name?: string }[] | undefined) => [...new Set((all ?? []).map((x) => plain(x.custom_name, 60) || plain(WORDS(x.standard_name ?? ""), 60)).filter(Boolean))].slice(0, 20);

/** The ids of the categories an item is in, its menus among them. */
export const categoriesOf = (d: Item) => (d.categories?.length ? d.categories.map((c) => c.id) : [d.category_id ?? d.reporting_category?.id]);

function sectionsOf(d: Item, known: Known): { shown: Section[]; served: Hours | null } {
  const all = categoriesOf(d).map((id) => known.by.get(id ?? "")).filter((c) => c?.category_data && !c.is_deleted && idOf(c) && c.category_data.category_type !== "KITCHEN_CATEGORY") as CatalogObject[];
  const [menus, regular] = [all.filter((c) => c.category_data!.category_type === "MENU_CATEGORY"), all.filter((c) => c.category_data!.category_type !== "MENU_CATEGORY")];
  // The menus an item is on say when it is served. One without hours is served all day.
  const times = (menus.length ? menus : regular).map((c) => hoursOf((c.category_data!.availability_period_ids ?? []).flatMap((id) => known.by.get(id)?.availability_period_data ?? [])));
  return {
    shown: (regular.length ? regular : menus).map((c) => ({ id: c.id!, name: plain(c.category_data!.name, 120) || "Other", online: c.category_data!.online_visibility !== false })),
    served: times.length && times.every((t) => t !== null) ? union(times as Hours[]) : null,
  };
}

function taxesOf(d: Item, known: Known, at: At): { rate?: number; added: boolean } {
  if (d.is_taxable === false) return { added: false };
  const all = (d.tax_ids ?? []).map((id) => known.by.get(id));
  const on = all.filter((t) => t?.tax_data && t.tax_data.enabled !== false && isAt(t, at.place));
  const rate = on.length === 1 && all.every(Boolean) ? Number(on[0]!.tax_data!.percentage) : NaN;
  return { rate: rate > 0 && rate < 100 ? rate : undefined, added: on.some((t) => t!.tax_data!.inclusion_type !== "INCLUSIVE") };
}

/** One item as a dish, or why it is not on the menu. */
export function readItem(x: CatalogObject, known: Known, at: At): Dish | Left | "forgotten" {
  const out = leftOut(x, at);
  if (out) return out;
  const d = x.item_data!;
  const name = nameOf(d);
  const { shown, served } = sectionsOf(d, known);
  const sections = (shown.length ? shown : [NO_CATEGORY]).filter(at.offered);
  if (!sections.length) return { name, because: "unticked" };
  let sizes = inOrder(d.variations, (v) => v.item_variation_data?.ordinal).flatMap((v) => sizeOf(v, known, at) ?? []);
  if (!sizes.length) return { name, because: d.variations?.length ? "elsewhere" : "unreadable" };

  const uses = inOrder((d.modifier_list_info ?? []).filter((u) => u.enabled !== false), (u) => u.ordinal).map((u) => groupOf(u, known, at));
  if (uses.includes("sold out")) sizes = sizes.map((s) => ({ ...s, available: false }));
  const why = uses.find((u): u is string => typeof u === "string" && u !== "sold out") ?? (sizes.every((s) => s.why) ? sizes[0].why : "");
  return {
    id: x.id!,
    name,
    description: plain(d.description_plaintext ?? d.description, 1000),
    sections,
    images: imagesOf(d.image_ids, known).slice(0, 5),
    sizes,
    sized: (d.variations?.length ?? 0) > 1,
    groups: uses.filter((u): u is Group => u !== null && typeof u === "object"),
    allergens: labels(d.food_and_beverage_details?.ingredients),
    dietary: labels(d.food_and_beverage_details?.dietary_preferences),
    served,
    ...taxesOf(d, known, at),
    why,
    alcoholic: Boolean(d.is_alcoholic),
  };
}

/** A price is left out where the item cannot be ordered: BizPlug then shows it and does not offer to order it. */
const priceOf = (dish: Dish, s: Size) => (dish.why ? null : s.price);
export function lowestPrice(dish: Dish): number | null {
  const prices = dish.sizes.map((s) => priceOf(dish, s)).filter((p): p is number => p !== null);
  return prices.length ? Math.min(...prices) : null;
}

/** Hours in more letters than this are not read out: they would crowd out the shop's own words. */
const LONG = 300;
/** What a customer has to know beside the shop's own words: when it is served, and why it cannot be ordered here. */
function describe(dish: Dish): string {
  const hours = dish.served ? inWords(dish.served) : "";
  const when = hours.length > LONG ? "Served at certain times only." : hours && `Served ${hours}.`;
  const more = [when, dish.why && `Cannot be ordered here: ${dish.why}.`].filter(Boolean).join(" ");
  return more ? `${plain(dish.description, 999 - more.length)} ${more}`.trim() : dish.description;
}

const some = <T>(all: T[]) => (all.length ? all : undefined);
/** A dish as order/1 §5 answers it. What there is not is undefined, and JSON leaves it out. */
export function itemOf(dish: Dish): Record<string, unknown> {
  const sizes = dish.sizes.map((s) => ({ id: s.id, name: s.name, price: priceOf(dish, s), available: s.available, stock: s.stock, sku: s.sku || undefined, image_url: s.image || undefined, attributes: some(s.attributes) }));
  const groups = dish.groups.map((g) => ({ id: g.id, name: g.name, min: g.min, max: g.max, options: g.choices.map((c) => ({ id: c.id, name: c.name, price: c.price, default: c.on })) }));
  return {
    id: dish.id,
    name: dish.name,
    description: describe(dish) || undefined,
    category_ids: dish.sections.map((s) => s.id),
    price: lowestPrice(dish),
    tax_rate: dish.rate,
    image_urls: some(dish.images),
    available: sizes.some((s) => s.available),
    ...(dish.sized ? { variant_required: true, variants: sizes } : { stock: sizes[0].stock, sku: sizes[0].sku }),
    option_groups: dish.why ? undefined : some(groups),
    allergens: some(dish.allergens),
    dietary: some(dish.dietary),
  };
}

/** The limits of order/1 §5, and of BizPlug, which reads answers of at most a megabyte. */
export const MAX_ITEMS = 500;
const MAX_CATEGORIES = 100;
const MAX_BYTES = 950_000;

/** The menu as order/1 §5 answers it. `more`: the shop has more than was read. */
export function menuOf(dishes: Dish[], currency: string, more: boolean): Record<string, unknown> {
  const items: Record<string, unknown>[] = [];
  const categories = new Map<string, Section>();
  let bytes = 0;
  for (const dish of dishes.slice(0, MAX_ITEMS)) {
    for (const s of dish.sections) if (s !== NO_CATEGORY && categories.size < MAX_CATEGORIES) categories.set(s.id, s);
    const item = itemOf({ ...dish, sections: dish.sections.filter((s) => categories.has(s.id)) });
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > MAX_BYTES) break;
    items.push(item);
  }
  return {
    currency,
    minor_unit: true,
    // Where a tax comes on top of anything, no price is called complete.
    prices_include_tax: !dishes.some((d) => d.added),
    categories: [...categories.values()].map(({ id, name }) => ({ id, name })),
    items,
    truncated: more || items.length < dishes.length || undefined,
  };
}
