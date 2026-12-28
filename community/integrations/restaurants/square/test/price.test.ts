/** A basket held against a small menu, and Square's calculation of it, written out by hand: what is signed, and what is said when nothing can be. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Basket } from "../../../kit/src/index.ts";
import type { Choice, Dish, Size } from "../src/menu.ts";
import { checkBasket, inMoney, readPrice, whyNoLonger, type Pick } from "../src/price.ts";
import type { Order } from "../src/square.ts";

const size = (id: string, stock?: number): Size => ({ id, name: id, price: 500, why: "", available: stock !== 0, stock, sku: "", image: "", attributes: [] });
const oat: Choice = { id: "OAT", name: "Oat milk", price: 50, on: false };
const dish = (id: string, sizes: Size[], more: Partial<Dish> = {}): Dish => ({ id, name: `The ${id}`, description: "", sections: [], images: [], sizes, sized: sizes.length > 1, groups: [], allergens: [], dietary: [], served: null, added: false, why: "", alcoholic: false, ...more });
const LATTE = dish("LATTE", [size("SMALL"), size("LARGE", 2)], { rate: 10, groups: [{ id: "MILK", name: "Milk", min: 0, max: 1, choices: [oat] }] });
const BUN = dish("BUN", [size("ONE", 3)]);
const line = (item: string, quantity = 1, variant?: string, options: string[] = []) => ({ item, variant, options, quantity });
const basket = (...items: object[]) => ({ items, fulfilment: { type: "pickup", when: "asap" } }) as unknown as Basket;
const check = (...items: object[]) => checkBasket(basket(...items), [LATTE, BUN], { time: 0, zone: "UTC" });

test("what is short is said for each line that asks for it, in the order of the basket", () => {
  assert.deepEqual(check(line("BUN", 2), line("GONE"), line("LATTE", 9, "SMALL"), line("LATTE", 3, "LARGE"), line("BUN", 2)), {
    problems: [
      { line: 0, item: "BUN", reason: "insufficient_stock", stock: 3 },
      { line: 1, item: "GONE", reason: "unknown_item" },
      { line: 3, item: "LATTE", reason: "insufficient_stock", stock: 2 },
      { line: 4, item: "BUN", reason: "insufficient_stock", stock: 3 },
    ],
  });
  assert.ok("picks" in check(line("BUN", 3), line("LATTE", 2, "LARGE"), line("LATTE", 99, "SMALL")));
});

test("a size whose price is asked at the shop is not ordered, and the one beside it is", () => {
  const cake = dish("CAKE", [size("SLICE"), { ...size("WHOLE"), price: null, why: "its price is asked at the shop" }]);
  const order = (variant: string) => checkBasket(basket(line("CAKE", 1, variant)), [cake], { time: 0, zone: "UTC" });
  assert.deepEqual(order("WHOLE"), { problems: [{ line: 0, item: "CAKE", reason: "no_price" }] });
  assert.ok("picks" in order("SLICE"));
});

const usd = (amount: number) => ({ amount, currency: "USD" });
/** Two small lattes with oat milk, and Square's price for them: $11.00 and a tenth on top. */
const TWO = basket(line("LATTE", 2, "SMALL", ["OAT"]));
const PICKS: Pick[] = [{ dish: LATTE, size: LATTE.sizes[0], choices: [oat], quantity: 2 }];
const calculated = (): Order => ({
  line_items: [{ uid: "line-1", catalog_object_id: "SMALL", quantity: "2", base_price_money: usd(500), variation_total_price_money: usd(1000), modifiers: [{ catalog_object_id: "OAT", base_price_money: usd(50), total_price_money: usd(100) }] }],
  taxes: [{ name: "City tax", type: "ADDITIVE", percentage: "10", applied_money: usd(110) }],
  total_tax_money: usd(110),
  total_money: usd(1210),
});
const read = (change: (o: Order) => void = () => undefined, picks = PICKS) => {
  const o = calculated();
  change(o);
  return JSON.parse(JSON.stringify(readPrice(o, TWO, picks, "USD")));
};
const taxFree = (o: Order) => Object.assign(o, { taxes: undefined, total_tax_money: undefined, total_money: usd(1100) });

test("Square's calculation, as it is signed", () => {
  assert.deepEqual(read(), {
    lines: [{ item: "LATTE", variant: "SMALL", name: "The LATTE (SMALL)", options: [{ id: "OAT", name: "Oat milk", price: 50 }], quantity: 2, unit_price: 550, total: 1100, tax_rate: 10 }],
    price: { currency: "USD", minor_unit: true, exact: true, tax_included: false, subtotal: 1100, charges: [], discounts: [], taxes: [{ label: "City tax", rate: 10, amount: 110, included: false }], total: 1210 },
  });
  const plain = read(taxFree, [{ ...PICKS[0], dish: { ...LATTE, rate: undefined, sized: false } }]);
  assert.deepEqual([plain.lines[0].name, "tax_rate" in plain.lines[0], plain.price.tax_included, plain.price.taxes, plain.price.total], ["The LATTE", false, true, [], 1100]);
});

test("what Square leaves without a name or a rate gets a word of its own, and what is nothing is not named", () => {
  const { price } = read((o) => {
    o.discounts = [{ applied_money: usd(100) }, { name: "Not today", applied_money: usd(0) }];
    o.service_charges = [{ name: null, applied_money: usd(30) }];
    o.taxes = [{ type: "ADDITIVE", percentage: "0", applied_money: usd(110) }, { name: "VAT", type: "INCLUSIVE", percentage: "0", applied_money: usd(0) }];
    o.total_money = usd(1140);
  });
  assert.deepEqual([price.discounts, price.charges, price.taxes], [[{ label: "Discount", amount: 100 }], [{ label: "Service charge", amount: 30 }], [{ label: "Tax", amount: 110, included: false }]]);
});

test("half a percent is a rate, and a cent is a price", () => {
  const { price } = read((o) => {
    o.taxes = [{ name: "Tourism", type: "ADDITIVE", percentage: "0.5", applied_money: usd(1) }];
    o.discounts = [{ name: "Opening day", applied_money: usd(1100) }];
    Object.assign(o, { total_tax_money: usd(1), total_money: usd(1) });
  });
  assert.deepEqual([price.taxes[0].rate, price.total], [0.5, 1]);
});

for (const [what, change] of Object.entries<(o: Order) => void>({
  "a choice nobody asked for": (o) => o.line_items![0].modifiers!.push({ catalog_object_id: "SYRUP", base_price_money: usd(0), total_price_money: usd(0) }),
  "a choice twice": (o) => (o.line_items![0].modifiers![0].quantity = "2"),
  "a line twice": (o) => o.line_items!.push(o.line_items![0]),
  "a price for two that is not twice the price of one": (o) => {
    o.line_items![0].variation_total_price_money = usd(900);
    o.total_money = usd(1110);
  },
  "half a cent": (o) => {
    Object.assign(o.line_items![0], { base_price_money: usd(500.5), variation_total_price_money: usd(1001) });
    o.total_money = usd(1211);
  },
  "a price below nothing": (o) => {
    Object.assign(o.line_items![0], { base_price_money: usd(-100), variation_total_price_money: usd(-200) });
    Object.assign(o, { service_charges: [{ applied_money: usd(1200) }] });
  },
  "a tax of a kind nobody knows": (o) => (o.taxes![0].type = "UNKNOWN_TAX"),
  "a tax without an amount": (o) => (o.taxes![0].applied_money = undefined),
  "a tax in another currency": (o) => (o.taxes![0].applied_money = { amount: 110, currency: "CAD" }),
  "a sum of taxes for taxes it does not name": (o) => (o.total_tax_money = usd(50)),
  "a total nobody can read": (o) => (o.total_money = undefined),
}))
  test(`not signed: ${what}`, () => assert.deepEqual(read(change), { reason: "Square's price for this basket cannot be stated exactly here." }));

test("what is free is signed as free, as long as there is something to pay beside it", () => {
  const { lines, price } = read((o) => {
    o.line_items![0] = { uid: "line-1", catalog_object_id: "SMALL", quantity: "2", base_price_money: usd(0), variation_total_price_money: usd(0), modifiers: [{ catalog_object_id: "OAT", base_price_money: usd(0), total_price_money: usd(0) }] };
    o.service_charges = [{ name: "Cups", applied_money: usd(1100) }];
  });
  assert.deepEqual([lines[0].unit_price, lines[0].total, price.subtotal, price.total], [0, 0, 0, 1210]);
});

test("a customer who waited reads why the order cannot be made any more", () => {
  const names = ["Latte", "Almond croissant"];
  const why = (reason: string, line?: number, stock?: number) => whyNoLonger({ reason, line, stock }, names);
  assert.deepEqual(
    [why("closed"), why("too_soon"), why("sold_out", 1), why("insufficient_stock", 1, 1), why("insufficient_stock", 1, 2), why("insufficient_stock", 1, 0), why("closed", 0), why("unknown_item", 0), why("unknown_option", 0), why("options_required", 0), why("too_many_options", 0), why("no_price", 0), why("variant_required", 0)],
    [
      "the shop is closed by the time it would be ready",
      "there is not enough time left to make it",
      "Almond croissant has sold out",
      "only 1 of Almond croissant is left",
      "only 2 of Almond croissant are left",
      "only 0 of Almond croissant are left",
      "Latte is no longer served by the time it would be ready",
      "Latte is no longer on the menu",
      ...Array(3).fill("Latte is no longer made that way"),
      ...Array(2).fill("Latte can no longer be ordered here"),
    ],
  );
});

test("money as the shop's country writes it", () => {
  assert.deepEqual([inMoney(1915, "USD", "en-US"), inMoney(1200, "JPY", "en-JP"), inMoney(95, "GBP", "en-GB")], ["$19.15", "¥1,200", "£0.95"]);
});
