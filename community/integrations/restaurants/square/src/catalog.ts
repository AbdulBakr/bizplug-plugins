/** What to ask Square for a menu, a search and a basket: one question for the items, then one round for all they leave open. */
import { GOODS, MAX_ITEMS, categoriesOf, isCounted, leftOut, readItem, type At, type Dish, type Known, type Left } from "./menu.ts";
import type { CatalogObject, Shelf, Square } from "./square.ts";

/** Items looked through for one menu: `PAGE` at a time, so many pages at most, and for so long that a chat still gets its answer. */
const PAGE = 500;
const PAGES = 4;
const PAGES_MS = 4_500;
/** A search answers at most this many pages of a hundred; what it found is still to be read after that. */
const FOUND_PAGES = 5;
const FOUND_MS = 2_500;

export type Menu = { dishes: Dish[]; left: Left[]; more: boolean };

/** The ids of all that items name, and of what is inside that: a menu's hours, and the lists a choice opens. */
function named(items: CatalogObject[], by: Known["by"]): string[] {
  const own = items.flatMap(({ item_data: d = {} }) => [
    ...categoriesOf(d),
    ...(d.item_options ?? []).map((o) => o.item_option_id),
    ...(d.modifier_list_info ?? []).map((m) => m.modifier_list_id),
    ...(d.tax_ids ?? []),
    ...(d.image_ids ?? []),
    ...(d.variations ?? []).flatMap((v) => v.item_variation_data?.image_ids ?? []),
  ]);
  const inside = [...new Set(own)].flatMap((id) => {
    const { category_data: c, modifier_list_data: l } = by.get(id ?? "") ?? {};
    return [...(c?.availability_period_ids ?? []), ...(l?.modifiers ?? []).flatMap((m) => m.modifier_data?.child_modifier_list_ids ?? [])];
  });
  return [...new Set([...own, ...inside])].filter((id): id is string => Boolean(id));
}

/**
 * Asks for whatever is named and did not come along. Square's documentation says that an item's categories do; its sandbox
 * sent only the one for reports (December 2026), so neither the other parts of a menu nor the hours breakfast is served.
 * With a category it does send its hours. The second round is for the case that it does not.
 */
async function complete(square: Square, items: CatalogObject[], by: Known["by"]): Promise<void> {
  const asked = new Set<string>();
  for (let round = 0; round < 2; round++) {
    const missing = named(items, by).filter((id) => !by.has(id) && !asked.has(id));
    if (!missing.length) return;
    for (const id of missing) asked.add(id);
    const { objects, related } = await square.objects(missing, true);
    for (const x of [...related, ...objects]) if (x.id) by.set(x.id, x);
  }
}

/** The items read, after everything they name was asked for at once. */
export async function read(square: Square, at: At, { objects, related }: Shelf): Promise<{ dishes: Dish[]; left: Left[] }> {
  const items = objects.filter((x) => !leftOut(x, at));
  const counted = items.flatMap((x) => x.item_data!.variations ?? []).flatMap((v) => (v.id && isCounted(v, at.place) ? [v.id] : []));
  const by: Known["by"] = new Map(related.flatMap((x) => (x.id ? [[x.id, x] as const] : [])));
  const [counts] = await Promise.all([counted.length ? square.counts(counted, at.place) : new Map<string, number>(), complete(square, items, by)]);
  const all = objects.map((x) => readItem(x, { by, counts }, at)).filter((x) => x !== "forgotten");
  return { dishes: all.filter((x): x is Dish => "sizes" in x), left: all.filter((x): x is Left => "because" in x) };
}

/**
 * One page after the other, until `take` has enough, and whether there are more. Without the first there is nothing to
 * answer. A further one that fails, or is not there after `ms`, is left out: a chat is better off with a part of the menu
 * than with none. `ms` null: every page has to come.
 */
async function paged<Page extends { cursor?: string }>(most: number, ms: number | null, ask: (cursor?: string) => Promise<Page>, take: (page: Page) => boolean): Promise<boolean> {
  const late = ms === null ? null : new Promise<null>((ok) => void setTimeout(ok, ms, null).unref());
  let cursor: string | undefined;
  for (let n = 0; n < most; n++) {
    const page = n && late ? await Promise.race([ask(cursor).catch(() => null), late]) : await ask(cursor);
    if (!page) break;
    cursor = page.cursor;
    if (!take(page) || !cursor) break;
  }
  return Boolean(cursor);
}

/**
 * Everything the location sells, up to what a menu holds. `all`: for the shop that says what to leave out of it. A part of
 * the menu it does not see, or that does not come when it has said so, would be offered against its will.
 */
export async function wholeMenu(square: Square, at: At, all = false): Promise<Menu> {
  const shelf: Shelf = { objects: [], related: [] };
  let offered = 0;
  const more = await paged(PAGES, all ? null : PAGES_MS, (cursor) => square.items(PAGE, cursor), (r) => {
    shelf.objects.push(...r.objects);
    shelf.related.push(...r.related);
    offered += r.objects.filter((x) => !leftOut(x, at)).length;
    return offered < MAX_ITEMS;
  });
  return { ...(await read(square, at, shelf)), more };
}

/** What Square finds for a customer's words, in a category, or both. */
export async function search(square: Square, at: At, what: { words?: string; category?: string }): Promise<Menu> {
  const ids: string[] = [];
  const more = await paged(FOUND_PAGES, FOUND_MS, (cursor) => square.find({ ...what, location: at.place, types: GOODS }, cursor), (r) => {
    ids.push(...r.ids);
    return true;
  });
  return { ...(ids.length ? await read(square, at, await square.objects(ids, true)) : { dishes: [], left: [] }), more };
}
