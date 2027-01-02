/**
 * A basket held against the menu, the order it makes at Square, and Square's own calculation of that order as the price
 * an offer signs. Nothing here asks Square anything, and nothing here adds a tax or a discount of its own: the shop's
 * rules are Square's to apply. What Square answers is signed only when every line and the total add up to the cent.
 */
import { isOpen, minorDigits, plain, type Basket } from "../../../kit/src/index.ts";
import type { Choice, Dish, Size } from "./menu.ts";
import type { Money, Order } from "./square.ts";

/** Why a line, or the whole basket, cannot be ordered as asked (order/1 §6). */
export type Problem = { line?: number; item?: string; reason: string; stock?: number };
/** A line of the basket as the menu has it. */
export type Pick = { dish: Dish; size: Size; choices: Choice[]; quantity: number };

/** Some dishes are served at certain hours only. */
export const isServed = (dish: Dish, ms: number, zone: string) => !dish.served || isOpen(dish.served, ms, zone);

export function checkBasket(basket: Basket, dishes: Dish[], at: { time: number; zone: string }): { picks: Pick[] } | { problems: Problem[] } {
  const by = new Map(dishes.map((d) => [d.id, d]));
  const picks: (Pick & { line: number })[] = [];
  const problems: Problem[] = [];
  const taken = new Map<string, number>();
  basket.items.forEach((l, line) => {
    const no = (reason: string) => void problems.push({ line, item: l.item, reason });
    const dish = by.get(l.item);
    if (!dish) return no("unknown_item");
    if (dish.why) return no("no_price");
    if (dish.sized && !l.variant) return no("variant_required");
    const size = l.variant ? dish.sizes.find((s) => s.id === l.variant) : dish.sizes[0];
    if (!size) return no("unknown_item");
    if (size.price === null) return no("no_price");
    if (!size.available) return no("sold_out");
    const all = new Map(dish.groups.flatMap((g) => g.choices).map((c) => [c.id, c]));
    if (l.options.some((o) => !all.has(o))) return no("unknown_option");
    for (const g of dish.groups) {
      const n = g.choices.filter((c) => l.options.includes(c.id)).length;
      if (n < g.min) return no("options_required");
      if (n > g.max) return no("too_many_options");
    }
    if (!isServed(dish, at.time, at.zone)) return no("closed");
    taken.set(size.id, (taken.get(size.id) ?? 0) + l.quantity);
    picks.push({ line, dish, size, choices: l.options.map((o) => all.get(o)!), quantity: l.quantity });
  });
  // The last six croissants are the last six, whichever lines ask for them.
  for (const { line, dish, size } of picks) if (taken.get(size.id)! > (size.stock ?? Infinity)) problems.push({ line, item: dish.id, reason: "insufficient_stock", stock: size.stock });
  return problems.length ? { problems: problems.sort((a, b) => a.line! - b.line!) } : { picks };
}

/** Why an order that could be had a moment ago no longer can, for the person waiting for it. `names`: its lines'. */
export function whyNoLonger({ line, reason, stock }: Problem, names: string[]): string {
  if (line === undefined) return reason === "closed" ? "the shop is closed by the time it would be ready" : "there is not enough time left to make it";
  const name = names[line];
  if (reason === "sold_out") return `${name} has sold out`;
  if (reason === "insufficient_stock") return `only ${stock} of ${name} ${stock === 1 ? "is" : "are"} left`;
  if (reason === "closed") return `${name} is no longer served by the time it would be ready`;
  return reason === "unknown_item" ? `${name} is no longer on the menu` : /option/.test(reason) ? `${name} is no longer made that way` : `${name} can no longer be ordered here`;
}

const uid = (i: number) => `line-${i + 1}`;

/** The order a basket makes, for Square to price or to make: the shop's own taxes and automatic discounts apply. */
export function orderOf(conn: { location: string; lead: number }, basket: Basket, picks: Pick[], more: { notes?: string[]; pickup?: object } = {}) {
  const { when } = basket.fulfilment;
  // As soon as the kitchen can, or at a time, with the minutes it needs before that: Square then tells it when to start.
  const time = when === "asap" ? { schedule_type: "ASAP" } : { schedule_type: "SCHEDULED", pickup_at: when };
  return {
    location_id: conn.location,
    line_items: picks.map((p, i) => ({
      uid: uid(i),
      catalog_object_id: p.size.id,
      quantity: String(p.quantity),
      modifiers: p.choices.length ? p.choices.map((c) => ({ catalog_object_id: c.id })) : undefined,
      note: more.notes?.[i] || undefined,
    })),
    fulfillments: [{ type: "PICKUP", pickup_details: { ...time, prep_time_duration: `PT${conn.lead}M`, ...more.pickup } }],
    pricing_options: { auto_apply_discounts: true, auto_apply_taxes: true },
  };
}

export type Line = { item: string; variant?: string; name: string; options: { id: string; name: string; price: number }[]; quantity: number; unit_price: number; total: number; tax_rate?: number };
export type Price = {
  currency: string;
  minor_unit: true;
  exact: true;
  tax_included: boolean;
  subtotal: number;
  charges: { label: string; amount: number }[];
  discounts: { label: string; amount: number }[];
  taxes: { label: string; rate?: number; amount: number; included: boolean }[];
  total: number;
};

const sum = (all: number[]) => all.reduce((a, b) => a + b, 0);
const some = <T extends { amount: number }>(all: T[]) => all.filter((x) => x.amount !== 0);

/**
 * Square's calculation as an offer's lines and price. An amount that is missing, in another currency or not whole is not
 * a number here, and a sum it is part of equals nothing: then there is no price, and nothing is signed.
 */
export function readPrice(order: Order, basket: Basket, picks: Pick[], currency: string): { lines: Line[]; price: Price } | { reason: string } {
  const amount = (m: Money | undefined) => (m?.currency === currency && Number.isSafeInteger(m.amount) ? m.amount! : NaN);
  const zero = (m: Money | undefined) => m === undefined || amount(m) === 0;

  const lines = picks.map((p, i): Line => {
    const l = order.line_items?.find((x) => x.uid === uid(i));
    const asked = (l?.modifiers ?? []).map((m) => m.catalog_object_id);
    const same = l?.catalog_object_id === p.size.id && l.quantity === String(p.quantity) && asked.length === p.choices.length;
    const options = p.choices.map((c) => {
      const m = l?.modifiers?.find((x) => x.catalog_object_id === c.id && (x.quantity ?? "1") === "1");
      return { id: c.id, name: c.name, price: amount(m?.base_price_money) };
    });
    const unit = same ? amount(l.base_price_money) + sum(options.map((o) => o.price)) : NaN;
    const total = amount(l?.variation_total_price_money) + sum((l?.modifiers ?? []).map((m) => amount(m.total_price_money)));
    const { item, variant } = basket.items[i];
    return {
      item,
      variant,
      name: p.dish.sized ? `${p.dish.name} (${p.size.name})` : p.dish.name,
      options,
      quantity: p.quantity,
      unit_price: unit,
      total: unit >= 0 && unit * p.quantity === total ? total : NaN,
      tax_rate: p.dish.rate,
    };
  });

  const discounts = (order.discounts ?? []).map((d) => ({ label: plain(d.name, 120) || "Discount", amount: amount(d.applied_money) }));
  const charges = (order.service_charges ?? []).map((c) => ({ label: plain(c.name, 120) || "Service charge", amount: amount(c.applied_money) }));
  const taxes = (order.taxes ?? []).map((t) => ({
    label: plain(t.name, 120) || "Tax",
    rate: Number(t.percentage) > 0 ? Number(t.percentage) : undefined,
    amount: t.type === "ADDITIVE" || t.type === "INCLUSIVE" ? amount(t.applied_money) : NaN,
    included: t.type === "INCLUSIVE",
  }));
  const subtotal = sum(lines.map((l) => l.total));
  const total = amount(order.total_money);
  const added = sum(taxes.filter((t) => !t.included).map((t) => t.amount));
  const exact =
    order.line_items?.length === picks.length &&
    subtotal - sum(discounts.map((d) => d.amount)) + sum(charges.map((c) => c.amount)) + added === total &&
    amount(order.net_amount_due_money ?? order.total_money) === total &&
    [added, sum(taxes.map((t) => t.amount))].includes(amount(order.total_tax_money ?? { amount: 0, currency })) &&
    zero(order.total_tip_money) &&
    zero(order.rounding_adjustment?.amount_money);
  if (!exact) return { reason: "Square's price for this basket cannot be stated exactly here." };
  if (total <= 0) return { reason: "There is nothing to pay for this basket, and an order here is made by paying for it." };
  return { lines, price: { currency, minor_unit: true, exact: true, tax_included: !taxes.some((t) => !t.included && t.amount !== 0), subtotal, charges: some(charges), discounts: some(discounts), taxes: some(taxes), total } };
}

/** "$19.15", for a page. */
export const inMoney = (amount: number, currency: string, locale: string) => new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount / 10 ** minorDigits(currency));
