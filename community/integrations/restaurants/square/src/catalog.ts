/** What to ask Square for a menu, a search and a basket: one question for the items, then one round for all they leave open. */
import { GOODS, MAX_ITEMS, isCounted, leftOut, readItem, type At, type Dish, type Known, type Left } from "./menu.ts";
import type { CatalogObject, Shelf, Square } from "./square.ts";

/** Items looked through for one menu: `PAGE` at a time, so many pages at most, and for so long that a chat still gets its answer. */
const PAGE = 500;
const PAGES = 4;
const PAGES_MS = 4_500;
/** A search answers at most this many pages of a hundred; what it found is still to be read after that. */
const FOUND_PAGES = 5;
const FOUND_MS = 2_500;

export type Menu = { dishes: Dish[]; left: Left[]; more: boolean };

/** Ids the items' own objects name, which Square does not send along: it looks one level deep. */
function deeper(items: CatalogObject[], related: CatalogObject[]): string[] {
  const ids = new Set<string>();
  for (const x of related) {
    for (const id of x.category_data?.availability_period_ids ?? []) ids.add(id);
    for (const m of x.modifier_list_data?.modifiers ?? []) for (const id of m.modifier_data?.child_modifier_list_ids ?? []) ids.add(id);
  }
  for (const x of items) for (const o of x.item_data?.item_options ?? []) if (o.item_option_id) ids.add(o.item_option_id);
  for (const x of related) ids.delete(x.id ?? "");
  return [...ids];
}

/** The items read, after everything they name was asked for at once. */
export async function read(square: Square, at: At, { objects, related }: Shelf): Promise<{ dishes: Dish[]; left: Left[] }> {
  const items = objects.filter((x) => !leftOut(x, at));
  const counted = items.flatMap((x) => x.item_data!.variations ?? []).flatMap((v) => (v.id && isCounted(v, at.place) ? [v.id] : []));
  const missing = deeper(items, related);
  const [counts, more] = await Promise.all([counted.length ? square.counts(counted, at.place) : new Map<string, number>(), missing.length ? square.objects(missing) : { objects: [] }]);
  const known: Known = { by: new Map([...related, ...more.objects].flatMap((x) => (x.id ? [[x.id, x] as const] : []))), counts };
  const all = objects.map((x) => readItem(x, known, at)).filter((x) => x !== "forgotten");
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
