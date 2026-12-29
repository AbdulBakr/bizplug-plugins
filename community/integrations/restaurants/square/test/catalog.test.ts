/** What is asked of Square for a menu, a search or a basket, and how far it is read (src/catalog.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { read, search, wholeMenu } from "../src/catalog.ts";
import type { At } from "../src/menu.ts";
import type { CatalogObject, Item, Shelf, Square } from "../src/square.ts";
import { NOW } from "./helpers.ts";

const AT: At = { place: "L", currency: "USD", now: NOW, offered: () => true, alcohol: false };
const variation = (id: string, data: object = {}): CatalogObject => ({ type: "ITEM_VARIATION", id, item_variation_data: { price_money: { amount: 500, currency: "USD" }, ...data } });
const item = (id: string, data: Item = {}): CatalogObject => ({ type: "ITEM", id, item_data: { name: id, variations: [variation(`${id}1`)], ...data } });
const items = (n: number, name: string, data?: Item) => Array.from({ length: n }, (_, i) => item(`${name}${i}`, data));

type Given = { pages?: Shelf[]; found?: string[][]; objects?: CatalogObject[]; along?: Record<string, CatalogObject[]>; counts?: Record<string, number>; slow?: (page: number) => Promise<void> };
/**
 * A Square with these pages of items, these pages of ids found, these objects, what comes along with each, and these
 * counts, and what it was asked. `slow`: what a page waits for.
 */
function square({ pages = [], found = [], objects = [], along = {}, counts = {}, slow = async () => {} }: Given) {
  const asked: string[] = [];
  const next = (all: unknown[], i: number) => (i + 1 < all.length ? String(i + 1) : undefined);
  const answers: Pick<Square, "items" | "find" | "objects" | "counts"> = {
    async items(limit, cursor = "0") {
      asked.push(`${limit} items, page ${cursor}`);
      await slow(Number(cursor));
      return { ...pages[Number(cursor)], cursor: next(pages, Number(cursor)) };
    },
    async find({ words, category, location, types }, cursor = "0") {
      asked.push(`${types.join(" or ")} at ${location} for "${words}" in "${category}", page ${cursor}`);
      await slow(Number(cursor));
      return { ids: found[Number(cursor)], cursor: next(found, Number(cursor)) };
    },
    async objects(ids, related = false) {
      asked.push(`${ids.join()}${related ? " with all they name" : ""}`);
      return { objects: objects.filter((o) => ids.includes(o.id!)), related: related ? ids.flatMap((id) => along[id] ?? []) : [] };
    },
    async counts(ids, location) {
      asked.push(`counts of ${ids.join()} at ${location}`);
      return new Map(Object.entries(counts));
    },
  };
  return { asked, square: answers as Square };
}
const page = (objects: CatalogObject[], related: CatalogObject[] = []): Shelf => ({ objects, related });

test("a menu is one question, and a second round only for what is counted or did not come along", async () => {
  const period: CatalogObject = { type: "AVAILABILITY_PERIOD", id: "AM", availability_period_data: { day_of_week: "MON", start_local_time: "07:00", end_local_time: "11:00" } };
  const morning: CatalogObject = { type: "CATEGORY", id: "BREAKFAST", category_data: { name: "Breakfast", category_type: "MENU_CATEGORY", availability_period_ids: ["AM"] } };
  const inner: CatalogObject = { type: "MODIFIER_LIST", id: "SYRUPS", modifier_list_data: { name: "Syrups" } };
  const milk: CatalogObject = { type: "MODIFIER_LIST", id: "MILK", modifier_list_data: { name: "Milk", modifiers: [{ type: "MODIFIER", id: "OAT", modifier_data: { name: "Oat", child_modifier_list_ids: ["SYRUPS"] } }] } };
  const kind: CatalogObject = { type: "ITEM_OPTION", id: "SIZE", item_option_data: { name: "Size" } };
  const latte = item("LATTE", { categories: [{ id: "BREAKFAST" }], modifier_list_info: [{ modifier_list_id: "MILK" }], item_options: [{ item_option_id: "SIZE" }, {}] });
  const ask = async (of: Shelf, more: Given = {}) => {
    const s = square(more);
    return { ...(await read(s.square, AT, of)), asked: s.asked };
  };
  assert.deepEqual((await ask(page([item("TEA")]))).asked, []);
  assert.deepEqual((await ask(page([latte], [morning, milk, period, inner, kind]))).asked, []);
  // Square sends neither an item's menus along nor its options, and nothing of what is inside its choices. With a menu come its hours.
  const latter = await ask(page([latte], [milk]), { objects: [morning, inner, kind], along: { BREAKFAST: [period] } });
  assert.deepEqual(latter.asked, ["BREAKFAST,SIZE,SYRUPS with all they name"]);
  // What came later counts like what came along.
  assert.deepEqual([latter.dishes[0].sections[0].name, latter.dishes[0].served, latter.dishes[0].groups[0].choices.length], ["Breakfast", { mon: [[420, 660]] }, 1]);
  // If its hours did not come, breakfast would be sold all day: they are asked for. What Square no longer has is asked for once.
  const last = await ask(page([latte], [milk]), { objects: [morning, period, kind] });
  assert.deepEqual([last.asked, last.dishes[0].served], [["BREAKFAST,SIZE,SYRUPS with all they name", "AM with all they name"], { mon: [[420, 660]] }]);

  // Whatever else an item names, should it ever not come along.
  const named: [string, Item][] = [
    ["OLD_CATEGORY", { category_id: "OLD_CATEGORY" }],
    ["FOR_REPORTS", { reporting_category: { id: "FOR_REPORTS" } }],
    ["BREAKFAST", { categories: [{ id: "BREAKFAST" }, {}], reporting_category: { id: "FOR_REPORTS" } }],
    ["VAT", { tax_ids: ["VAT"] }],
    ["PHOTO", { image_ids: ["PHOTO"] }],
    ["CLOSE_UP", { variations: [variation("S", { image_ids: ["CLOSE_UP"] })] }],
    ["MILK", { modifier_list_info: [{ modifier_list_id: "MILK" }, {}] }],
  ];
  for (const [id, data] of named) assert.deepEqual((await ask(page([item("TEA", data)]))).asked, [`${id} with all they name`], id);

  // Counted, and on this menu: the others are nobody's question.
  const bagels = item("BAGEL", { variations: [variation("PLAIN", { track_inventory: true }), variation("SESAME"), { type: "ITEM_VARIATION" }] });
  const old = item("OLD", { is_archived: true, variations: [variation("GONE", { track_inventory: true })] });
  const counted = await ask(page([bagels, old]), { counts: { PLAIN: 4 } });
  assert.deepEqual(counted.asked, ["counts of PLAIN at L"]);
  assert.deepEqual(counted.dishes[0].sizes.map((s) => s.stock), [4, undefined]);
  assert.deepEqual(counted.left, []);
});

test("a big catalog is read on until the menu is full, four pages at most, and what is left unread is said", async () => {
  const gone = items(500, "OLD", { is_archived: true });
  const whole = async (...pages: Shelf[]) => {
    const s = square({ pages });
    const { dishes, more } = await wholeMenu(s.square, AT);
    return [s.asked.length, dishes.length, more];
  };
  assert.deepEqual(await whole(page([])), [1, 0, false]);
  assert.deepEqual(await whole(page(items(500, "A"))), [1, 500, false]);
  assert.deepEqual(await whole(page(items(500, "A")), page(items(1, "B"))), [1, 500, true]);
  assert.deepEqual(await whole(page(items(499, "A")), page(items(500, "B"))), [2, 999, false]);
  // Five hundred things of long ago do not hide what is sold today.
  assert.deepEqual(await whole(page(gone), page(items(3, "A"))), [2, 3, false]);
  assert.deepEqual(await whole(...[1, 2, 3, 4].map(() => page(gone))), [4, 0, false]);
  assert.deepEqual(await whole(...[1, 2, 3, 4].map(() => page(gone)), page(items(3, "A"))), [4, 0, true]);
  const s = square({ pages: [page(gone, []), page(items(1, "A"), [])] });
  await wholeMenu(s.square, AT);
  assert.deepEqual(s.asked, ["500 items, page 0", "500 items, page 1"]);
});

test("a further page that takes too long, or does not come, takes nothing away from the ones before", async (t) => {
  const pages = [page(items(300, "A")), page(items(300, "B")), page(items(1, "C"))];
  const found = [["A1"], ["B1"], ["C1"]];
  const objects = ["A1", "B1", "C1"].map((id) => item(id));
  /** The menu, or the search, when page `late` comes after `ms`, or fails. */
  async function read(late: number, ms: number, of: (s: Square) => ReturnType<typeof wholeMenu>, fails = false) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const slow = async (n: number) => {
      if (n === late) await new Promise<void>((ok, no) => setTimeout(fails ? () => no(new Error("Square is busy")) : ok, ms));
    };
    const answer = of(square({ pages, found, objects, slow }).square).then((m) => `${m.dishes.length}${m.more ? " and more" : ""}`, (e: Error) => e.message);
    for (let passed = 0; passed < 20_000; passed += 100) {
      await new Promise((ok) => setImmediate(ok));
      t.mock.timers.tick(100);
    }
    t.mock.timers.reset();
    return answer;
  }
  const menu = (s: Square) => wholeMenu(s, AT);
  const all = (s: Square) => wholeMenu(s, AT, true);
  const words = (s: Square) => search(s, AT, { words: "tea" });
  assert.deepEqual([await read(1, 4_300, menu), await read(1, 4_700, menu)], ["600 and more", "300 and more"]);
  assert.deepEqual([await read(1, 2_300, words), await read(1, 2_700, words)], ["3", "1 and more"]);
  // A shop that says what to leave out has to see all of it.
  assert.deepEqual([await read(1, 9_000, all), await read(1, 500, all, true)], ["600 and more", "Square is busy"]);
  // A page that fails is as good as one that is late. Without the first there is nothing to answer, however long it takes.
  assert.deepEqual([await read(1, 500, menu, true), await read(1, 500, words, true)], ["300 and more", "1 and more"]);
  assert.deepEqual([await read(0, 6_000, menu), await read(0, 6_000, words)], ["300 and more", "1 and more"]);
  assert.deepEqual([await read(0, 500, menu, true), await read(0, 500, words, true)], ["Square is busy", "Square is busy"]);
});

test("what came along with one page counts for the things on another", async () => {
  const part = (id: string): CatalogObject => ({ type: "CATEGORY", id, category_data: { name: `Part ${id}` } });
  const on = (id: string, category: string) => item(id, { categories: [{ id: category }] });
  const { dishes } = await wholeMenu(square({ pages: [page([on("A", "1")], [part("1")]), page([on("B", "2"), on("C", "1")], [part("2")])] }).square, AT);
  assert.deepEqual(dishes.map((d) => d.sections[0].name), ["Part 1", "Part 2", "Part 1"]);
});

test("a search takes what Square finds, five pages at most, and reads it like the menu", async () => {
  const s = square({ found: [["A"], ["B", "GONE"]], objects: [item("A"), item("B"), item("C")] });
  const { dishes, more } = await search(s.square, AT, { words: "oat", category: "COFFEE" });
  assert.deepEqual(s.asked, ['REGULAR or FOOD_AND_BEV at L for "oat" in "COFFEE", page 0', 'REGULAR or FOOD_AND_BEV at L for "oat" in "COFFEE", page 1', "A,B,GONE with all they name"]);
  assert.deepEqual([dishes.map((d) => d.id), more], [["A", "B"], false]);

  const none = square({ found: [[]] });
  assert.deepEqual(await search(none.square, AT, { words: "sushi" }), { dishes: [], left: [], more: false });
  assert.equal(none.asked.length, 1);

  for (const [n, all] of [[5, false], [6, true]] as const) {
    const many = square({ found: Array.from({ length: n }, (_, i) => [`I${i}`]) });
    assert.equal((await search(many.square, AT, { words: "tea" })).more, all, `${n}`);
    assert.equal(many.asked.at(-1), "I0,I1,I2,I3,I4 with all they name");
  }
});
