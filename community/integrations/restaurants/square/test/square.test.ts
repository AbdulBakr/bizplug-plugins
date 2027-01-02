/**
 * The pretend Square held against the examples in Square's own documentation: if it priced an order otherwise than
 * Square does, every test that runs on it would prove nothing. The order is the one of "Order Price Adjustments", read
 * on 28 December 2026: two boxes of dog biscuits at $15.00, a sweater at $50.00, three packs of rawhide at $12.00.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeSquare, type Shop } from "./square.ts";
import { id, item, location, locationId, tax, variation } from "./shops.ts";

const AT = locationId("Puppy-Care Emporium");
const BISCUITS = id("ITEM_VARIATION", "Dog biscuits / Box");
const SWEATER = id("ITEM_VARIATION", "Handmade sweater / Blue");
const RAWHIDE = id("ITEM_VARIATION", "Chewy rawhide / Pack");

function emporium(taxes: Record<string, string[]> = {}): Shop {
  return {
    merchant: "MLRAPHAEL",
    locations: [location("Puppy-Care Emporium", { merchant_id: "MLRAPHAEL", country: "US", currency: "USD", timezone: "America/Los_Angeles" })],
    objects: [
      tax("Fair trade tax", "5", "ADDITIVE"),
      tax("State sales tax", "8.5", "ADDITIVE"),
      item("Dog biscuits", [variation("Dog biscuits", "Box", 1500)], { taxes: taxes.biscuits }),
      item("Handmade sweater", [variation("Handmade sweater", "Blue", 5000)], { taxes: taxes.sweater }),
      item("Chewy rawhide", [variation("Chewy rawhide", "Pack", 1200)], { taxes: taxes.rawhide }),
    ],
    counts: new Map(),
    rules: [],
    charges: [],
  };
}
const order = { location_id: AT, line_items: [{ quantity: "2", catalog_object_id: BISCUITS }, { quantity: "1", catalog_object_id: SWEATER }, { quantity: "3", catalog_object_id: RAWHIDE }], pricing_options: { auto_apply_discounts: true, auto_apply_taxes: true } };
const priced = (shop: Shop, rounding: "line" | "order" = "line") => fakeSquare({ shops: [shop], rounding }).price(shop, order);

test("the documentation's order comes to $116.00", () => {
  const o = priced(emporium());
  assert.deepEqual(o.line_items.map((l: { total_money: { amount: number } }) => l.total_money.amount), [3000, 5000, 3600]);
  assert.equal(o.total_money.amount, 11600);
});

test("7% off the biscuits is $2.10, and 12% off the order is $13.92", () => {
  const seven = emporium();
  seven.rules.push({ name: "Discontinued", percentage: "7", on: [BISCUITS] });
  assert.equal(priced(seven).total_discount_money.amount, 210);
  const twelve = emporium();
  twelve.rules.push({ name: "National Puppy Day", percentage: "12" });
  assert.equal(priced(twelve).total_discount_money.amount, 1392);
  assert.equal(priced(twelve).total_money.amount, 10208);
});

for (const rounding of ["line", "order"] as const)
  test(`5% on handmade goods and 8.5% on everything add $2.50 and $9.86 (rounded by the ${rounding})`, () => {
    const all = ["State sales tax"];
    const o = priced(emporium({ biscuits: all, sweater: ["Fair trade tax", ...all], rawhide: all }), rounding);
    assert.deepEqual(o.taxes.map((t: { name: string; applied_money: { amount: number } }) => [t.name, t.applied_money.amount]), [["Fair trade tax", 250], ["State sales tax", 986]]);
    assert.equal(o.total_money.amount, 12836);
  });

test("the 1.5% pet adoption service charge is $1.74, taken before tax", () => {
  const shop = emporium();
  shop.charges.push({ name: "Pet adoption", percentage: "1.5" });
  const o = priced(shop);
  assert.equal(o.service_charges[0].applied_money.amount, 174);
  assert.equal(o.total_money.amount, 11774);
});

test("half a cent goes to the even cent", () => {
  // $0.505 is $0.50 and $0.715 is $0.72: the documentation's table, as 10% of $5.05 and of $7.15.
  for (const [amount, tenth] of [[505, 50], [715, 72], [85, 8]]) {
    const shop = emporium({ sweater: ["Tenth"] });
    shop.objects.push(tax("Tenth", "10", "ADDITIVE"));
    shop.objects.find((x) => x.item_data?.name === "Handmade sweater").item_data.variations[0].item_variation_data.price_money.amount = amount;
    const o = fakeSquare({ shops: [shop] }).price(shop, { ...order, line_items: [{ quantity: "1", catalog_object_id: SWEATER }] });
    assert.equal(o.taxes[0].applied_money.amount, tenth, `10% of ${amount}`);
  }
});

test("a tax inside the price is the part of it that is tax: £1.20 of £7.20", () => {
  const shop = emporium({ sweater: ["VAT"] });
  shop.locations[0].country = "GB";
  shop.objects.push(tax("VAT", "20", "INCLUSIVE"));
  shop.objects.find((x) => x.item_data?.name === "Handmade sweater").item_data.variations[0].item_variation_data.price_money.amount = 720;
  const o = fakeSquare({ shops: [shop] }).price(shop, { ...order, line_items: [{ quantity: "1", catalog_object_id: SWEATER }] });
  assert.equal(o.taxes[0].applied_money.amount, 120);
  assert.equal(o.total_money.amount, 720);
});
