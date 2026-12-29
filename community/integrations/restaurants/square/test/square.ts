/**
 * A pretend Square. It answers the calls this adapter makes the way Square's documentation and API specification say
 * (version 2026-12-16; src/square.ts names the pages), mistakes included, for the shops it is given (shops.ts), and the
 * way Square's sandbox did in December 2026 where that was something else. No network and no account: `npm test`,
 * `npm run demo` and `npm run try` run on this. `npm run sandbox` asks the sandbox itself.
 *
 * What it takes care to do as the real one does:
 *   - an empty list is left out of an answer, so "nothing found" is `{}`
 *   - related objects go one level deep, and not even all of those come: `related` below
 *   - money is whole minor units: discounts, then service charges, then taxes, rounded half to even
 *   - the order behind a payment link is a DRAFT until somebody pays, then OPEN. A refused card makes it OPEN as well,
 *     with a tender that says FAILED. Deleting the link cancels a DRAFT and nothing else: after a refused card the page
 *     can still be paid at (README: The order, with Square's staff as the source). A link that never existed is deleted
 *     all the same
 *   - an order is cancelled together with its fulfilment, with its latest version, and not once a payment went through
 *   - an idempotency key answers the same request again and refuses a changed one
 */
import { createHash, randomBytes } from "node:crypto";
import type { FetchLike } from "../../../kit/src/index.ts";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Json = any;
export type Call = { method: string; path: string; body?: Json; token: string; version: string };
export type Rule = { name: string; percentage?: string; amount?: number; on?: string[]; minimum?: number };
export type Charge = { name: string | null; percentage: string; taxed?: string[] };
export type Shop = {
  merchant: string;
  locations: Json[];
  /** Every top-level catalog object: items (with their variations inside), categories, taxes, modifier lists, images... */
  objects: Json[];
  /** In stock, by "<variation>@<location>", as Square writes it: a decimal in text. */
  counts: Map<string, string>;
  /** Discounts Square applies by itself. */
  rules: Rule[];
  /** Service charges on every order. */
  charges: Charge[];
};

export const APPLICATION_ID = "sandbox-sq0idb-bizplug-tests";
export const APPLICATION_SECRET = "an-application-secret-for-tests";
export const API = "https://connect.squareupsandbox.com";
export const SCOPES = ["MERCHANT_PROFILE_READ", "ITEMS_READ", "INVENTORY_READ", "ORDERS_READ", "ORDERS_WRITE", "PAYMENTS_WRITE"];

const DAY = 86_400_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** An id in the form Square gives, capital letters and digits. The same name always gives the same id. */
export const oid = (name: string, length = 24) => BigInt(`0x${sha(name)}`).toString(36).toUpperCase().slice(0, length);
const iso = (ms: number) => new Date(ms).toISOString();

/** `amount` × `top` / `bottom`, rounded half to even ("Bankers' Rounding", Order Price Adjustments). */
function share(amount: number, top: bigint, bottom: bigint): number {
  const n = BigInt(amount) * top;
  const whole = n / bottom;
  const twice = (n % bottom) * 2n;
  return Number(twice > bottom || (twice === bottom && whole % 2n === 1n) ? whole + 1n : whole);
}
/** "10.35" as whole numbers: 1035 of 10000. */
function percent(p: string): [bigint, bigint] {
  const [whole, part = ""] = p.split(".");
  return [BigInt(whole + part), 100n * 10n ** BigInt(part.length)];
}

/** Square leaves empty lists and unset fields out of what it answers. */
function lean(v: Json): Json {
  if (Array.isArray(v)) return v.map(lean);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined && x !== null && !(Array.isArray(x) && !x.length)).map(([k, x]) => [k, lean(x)]));
}

class No extends Error {
  readonly status: number;
  readonly errors: Json[];
  constructor(status: number, code: string, detail: string, field?: string) {
    super(detail);
    this.status = status;
    const category = status === 401 || status === 403 ? "AUTHENTICATION_ERROR" : status === 429 ? "RATE_LIMIT_ERROR" : status >= 500 ? "API_ERROR" : "INVALID_REQUEST_ERROR";
    this.errors = [{ category, code, detail, ...(field ? { field } : {}) }];
  }
}
const answer = (status: number, body: unknown) => new Response(JSON.stringify(lean(body)), { status, headers: { "content-type": "application/json" } });
/** An error as Square writes one, for a test that makes a call fail. */
export const squareError = (status: number, code: string, detail = "Pretend.", field?: string) => answer(status, { errors: new No(status, code, detail, field).errors });

type Hooked = Response | "down" | "lost" | undefined;
export type Options = {
  now?: () => number;
  shops?: Shop[];
  /** The redirect URL registered for the application in Square's Developer Console. */
  redirectUrl?: string;
  /** Where a tax's fraction of a cent goes: worked out for each line, or for the order and then shared out. */
  rounding?: "line" | "order";
  /** The address it answers at (the try-out serves its sign-in page from this computer). */
  origin?: string;
  /** May answer any call itself: an error, another shape, "down" (no answer, nothing done) or "lost" (done, but the answer never arrives). */
  on?: (c: Call) => Hooked | Promise<Hooked>;
};

export function fakeSquare(o: Options = {}) {
  const now = o.now ?? Date.now;
  const origin = o.origin ?? API;
  const shops = o.shops ?? [];
  const calls: Call[] = [];
  const codes = new Map<string, { merchant: string; scopes: string[]; until: number }>();
  const grants = new Map<string, { merchant: string; scopes: string[] }>();
  const access = new Map<string, { merchant: string; scopes: string[]; refresh: string; until: number }>();
  const orders = new Map<string, Json>();
  /** `gone`: deleted, though its page still opens. */
  const links = new Map<string, { link: Json; merchant: string; gone?: boolean }>();
  const answered = new Map<string, { asked: string; body: Json }>();
  const updated = new Set<string>();
  const hook = { on: o.on, redirectUrl: o.redirectUrl ?? "https://square.adapter.example/oauth/callback", rounding: o.rounding ?? ("line" as "line" | "order") };
  let serial = 0;

  const shopOf = (merchant: string) => shops.find((s) => s.merchant === merchant)!;
  /** An object by its id, also a variation inside an item and a modifier inside a list. */
  function find(shop: Shop, id: string): Json | undefined {
    for (const x of shop.objects) {
      if (x.id === id) return x;
      const inside = x.item_data?.variations ?? x.modifier_list_data?.modifiers ?? x.item_option_data?.values;
      const hit = inside?.find((y: Json) => y.id === id);
      if (hit) return hit;
    }
  }
  const present = (x: Json, location: string) => !x.is_deleted && (x.present_at_all_locations ? !x.absent_at_location_ids?.includes(location) : Boolean(x.present_at_location_ids?.includes(location)));

  // ---------- money: Orders API ----------

  /** An order as Square prices it. Throws what Square refuses. */
  function price(shop: Shop, asked: Json): Json {
    const at = shop.locations.find((l) => l.id === asked?.location_id);
    if (!at || at.status !== "ACTIVE") throw new No(400, "INVALID_LOCATION", "The location is not one of this seller's active locations.", "order.location_id");
    const money = (amount: number) => ({ amount, currency: at.currency });
    const auto = asked.pricing_options ?? {};
    if (!Array.isArray(asked.line_items) || !asked.line_items.length) throw new No(400, "MISSING_REQUIRED_PARAMETER", "Missing line items.", "order.line_items");
    const lines = asked.line_items.map((l: Json, i: number) => {
      const field = `order.line_items[${i}]`;
      const v = find(shop, l.catalog_object_id);
      if (v?.type !== "ITEM_VARIATION" || v.is_deleted) throw new No(404, "NOT_FOUND", "Item variation not found.", `${field}.catalog_object_id`);
      const item = find(shop, v.item_variation_data.item_id);
      if (!present(v, at.id) || !present(item, at.id)) throw new No(400, "BAD_REQUEST", "The variation is not enabled at this location.", `${field}.catalog_object_id`);
      if (!/^\d{1,12}$/.test(l.quantity)) throw new No(400, "INVALID_VALUE", "Not a quantity.", `${field}.quantity`);
      if ((l.note?.length ?? 0) > 2000) throw new No(400, "VALUE_TOO_LONG", "Too long.", `${field}.note`);
      const n = Number(l.quantity);
      const here = v.item_variation_data.location_overrides?.find((x: Json) => x.location_id === at.id);
      const base = here?.price_money?.amount ?? v.item_variation_data.price_money?.amount;
      if (base === undefined) throw new No(400, "BAD_REQUEST", "A variable price needs a base price.", `${field}.base_price_money`);
      const modifiers = (l.modifiers ?? []).map((m: Json, j: number) => {
        const mod = find(shop, m.catalog_object_id);
        if (mod?.type !== "MODIFIER") throw new No(404, "NOT_FOUND", "Modifier not found.", `${field}.modifiers[${j}].catalog_object_id`);
        const own = mod.modifier_data.location_overrides?.find((x: Json) => x.location_id === at.id)?.price_money ?? mod.modifier_data.price_money;
        return { uid: `m${i}-${j}`, catalog_object_id: mod.id, catalog_version: mod.version, name: mod.modifier_data.name, quantity: "1", base_price_money: money(own?.amount ?? 0), total_price_money: money((own?.amount ?? 0) * n) };
      });
      const gross = base * n + modifiers.reduce((s: number, m: Json) => s + m.total_price_money.amount, 0);
      return { asked: l, v, item, n, base, modifiers, gross, off: 0, inside: 0, added: 0, discounts: [] as Json[], taxes: [] as Json[] };
    });
    const uid = (kind: string, name: string) => sha(`${kind} ${name}`).slice(0, 22);

    // 1. Discounts Square applies by itself, on the lines each rule matches.
    const discounts: Json[] = [];
    const before = lines.reduce((s: number, l: Json) => s + l.gross, 0);
    for (const r of auto.auto_apply_discounts ? shop.rules : []) {
      const on = lines.filter((l: Json) => (!r.on || r.on.includes(l.v.id)) && l.gross > l.off);
      if (!on.length || before < (r.minimum ?? 0)) continue;
      let all = 0;
      for (const l of on) {
        const off = r.percentage ? share(l.gross - l.off, ...percent(r.percentage)) : Math.min((r.amount ?? 0) * l.n, l.gross - l.off);
        if (!off) continue;
        l.off += off;
        all += off;
        l.discounts.push({ uid: uid("applied", `${r.name}${l.v.id}`), discount_uid: uid("discount", r.name), applied_money: money(off) });
      }
      if (all) discounts.push({ uid: uid("discount", r.name), catalog_object_id: oid(`DISCOUNT ${r.name}`), name: r.name, ...(r.percentage ? { type: "FIXED_PERCENTAGE", percentage: r.percentage } : { type: "FIXED_AMOUNT", amount_money: money(r.amount ?? 0) }), applied_money: money(all), scope: "LINE_ITEM", pricing_rule_id: oid(`PRICING_RULE ${r.name}`) });
    }

    // 2. Service charges on what is left, before tax.
    const net = lines.reduce((s: number, l: Json) => s + l.gross - l.off, 0);
    const charges = shop.charges.map((c) => ({ c, applied: share(net, ...percent(c.percentage)), added: 0, inside: 0 }));

    // 3. Taxes: the ones the catalog gives each item, inside the price or added to it.
    const taxes: Json[] = [];
    const taxable: { amount: number; ids: string[]; take: (t: Json, amount: number) => void }[] = [
      ...lines.map((l: Json) => ({
        amount: l.gross - l.off,
        ids: l.item.item_data.is_taxable === false ? [] : (l.item.item_data.tax_ids ?? []),
        take: (t: Json, amount: number) => {
          if (t.tax_data.inclusion_type === "INCLUSIVE") l.inside += amount;
          else l.added += amount;
          l.taxes.push({ uid: uid("applied tax", `${t.id}${l.v.id}`), tax_uid: uid("tax", t.id), applied_money: money(amount) });
        },
      })),
      ...charges.map((c) => ({ amount: c.applied, ids: c.c.taxed ?? [], take: (t: Json, amount: number) => void (t.tax_data.inclusion_type === "INCLUSIVE" ? (c.inside += amount) : (c.added += amount)) })),
    ];
    for (const t of auto.auto_apply_taxes ? shop.objects.filter((x) => x.type === "TAX" && x.tax_data.enabled && present(x, at.id)) : []) {
      const on = taxable.filter((x) => x.ids.includes(t.id) && x.amount > 0);
      if (!on.length) continue;
      const [top, bottom] = percent(t.tax_data.percentage);
      // Inside the price: 20% of what is left when the tax is taken out, so 20 of 120.
      const of = (amount: number) => (t.tax_data.inclusion_type === "INCLUSIVE" ? share(amount, top, bottom + top) : share(amount, top, bottom));
      const parts = on.map((x) => of(x.amount));
      if (hook.rounding === "order") {
        const whole = of(on.reduce((s, x) => s + x.amount, 0));
        parts[parts.indexOf(Math.max(...parts))] += whole - parts.reduce((s, x) => s + x, 0);
      }
      on.forEach((x, i) => x.take(t, parts[i]));
      taxes.push({ uid: uid("tax", t.id), catalog_object_id: t.id, catalog_version: t.version, name: t.tax_data.name, percentage: t.tax_data.percentage, type: t.tax_data.inclusion_type, applied_money: money(parts.reduce((s, x) => s + x, 0)), scope: "LINE_ITEM", auto_applied: true });
    }

    const deducts = ["US", "CA", "JP"].includes(at.country);
    const sum = (f: (l: Json) => number) => lines.reduce((s: number, l: Json) => s + f(l), 0);
    const chargesTotal = charges.reduce((s, c) => s + c.applied, 0);
    const tax = sum((l) => l.inside + l.added) + charges.reduce((s, c) => s + c.inside + c.added, 0);
    const total = sum((l) => l.gross - l.off + l.added) + charges.reduce((s, c) => s + c.applied + c.added, 0);
    const amounts = { total_money: money(total), tax_money: money(tax), discount_money: money(sum((l) => l.off)), tip_money: money(0), service_charge_money: money(chargesTotal) };
    return {
      location_id: at.id,
      reference_id: asked.reference_id,
      ticket_name: asked.ticket_name,
      source: { name: asked.source?.name ?? "BizPlug tests" },
      line_items: lines.map((l: Json, i: number) => ({
        uid: l.asked.uid ?? `line${i}`,
        catalog_object_id: l.v.id,
        catalog_version: l.v.version,
        quantity: l.asked.quantity,
        name: l.item.item_data.buyer_facing_name ?? l.item.item_data.name,
        variation_name: l.v.item_variation_data.name,
        note: l.asked.note,
        item_type: "ITEM",
        base_price_money: money(l.base),
        variation_total_price_money: money(l.base * l.n),
        gross_sales_money: money(l.gross - (deducts ? l.inside : 0)),
        total_tax_money: money(l.inside + l.added),
        total_discount_money: money(l.off),
        total_service_charge_money: money(0),
        total_money: money(l.gross - l.off + l.added),
        modifiers: l.modifiers,
        applied_taxes: l.taxes,
        applied_discounts: l.discounts,
      })),
      taxes,
      discounts,
      service_charges: charges.map((c) => ({ uid: uid("charge", String(c.c.name)), name: c.c.name, percentage: c.c.percentage, applied_money: money(c.applied), total_money: money(c.applied + c.added), total_tax_money: money(c.inside + c.added), calculation_phase: "SUBTOTAL_PHASE", taxable: Boolean(c.c.taxed), type: c.c.name === null ? "AUTO_GRATUITY" : "CUSTOM", treatment_type: "LINE_ITEM_TREATMENT", scope: "ORDER" })),
      total_money: amounts.total_money,
      total_tax_money: amounts.tax_money,
      total_discount_money: amounts.discount_money,
      total_tip_money: money(0),
      total_service_charge_money: amounts.service_charge_money,
      net_amounts: amounts,
      net_amount_due_money: money(total),
      pricing_options: asked.pricing_options,
    };
  }

  /** The one fulfilment an order may be made with (Order Fulfillments). */
  function pickup(f: Json): Json {
    if (f.type !== "PICKUP") throw new No(400, "INVALID_ENUM_VALUE", "Only PICKUP is pretended here.", "order.fulfillments[0].type");
    const p = f.pickup_details;
    const kind = p?.schedule_type ?? "SCHEDULED";
    const prep = /^PT(\d+)M$/.exec(p?.prep_time_duration ?? "");
    if (kind === "SCHEDULED" ? !p?.pickup_at : !p?.pickup_at && !prep) throw new No(400, "MISSING_REQUIRED_PARAMETER", "A pickup time is needed.", "order.fulfillments[0].pickup_details.pickup_at");
    if ((p.note?.length ?? 0) > 500) throw new No(400, "VALUE_TOO_LONG", "Too long.", "order.fulfillments[0].pickup_details.note");
    const phone = p.recipient?.phone_number;
    if (phone !== undefined && !/^\+?[\d\s().-]{7,18}$/.test(phone)) throw new No(400, "INVALID_PHONE_NUMBER", "Not a phone number.", "order.fulfillments[0].pickup_details.recipient.phone_number");
    return { uid: `f${++serial}`, type: "PICKUP", state: "PROPOSED", pickup_details: { ...p, schedule_type: kind, pickup_at: p.pickup_at ?? iso(now() + Number(prep![1]) * 60_000) } };
  }

  // ---------- payment links: Checkout API ----------

  function createLink(shop: Shop, b: Json): Json {
    if (b.pre_populated_data?.buyer_email && b.order?.fulfillments?.length) throw new No(400, "BAD_REQUEST", "Only one of [fulfillment, buyer_email] fields should be set.");
    if ((b.checkout_options?.redirect_url?.length ?? 0) > 2048) throw new No(400, "VALUE_TOO_LONG", "Too long.", "checkout_options.redirect_url");
    if ((b.payment_note?.length ?? 0) > 500) throw new No(400, "VALUE_TOO_LONG", "Too long.", "payment_note");
    if ((b.order?.reference_id?.length ?? 0) > 40) throw new No(400, "VALUE_TOO_LONG", "Too long.", "order.reference_id");
    if ((b.order?.fulfillments?.length ?? 0) > 1) throw new No(400, "BAD_REQUEST", "At most one fulfillment.", "order.fulfillments");
    const priced = price(shop, b.order);
    if (b.checkout_options?.accepted_payment_methods?.bank_account === true && priced.total_money.currency !== "USD") throw new No(400, "BAD_REQUEST", "Not eligible.", "checkout_options.accepted_payment_methods.bank_account");
    const fulfillments = (b.order.fulfillments ?? []).map(pickup);
    const id = `${oid(`order ${++serial} ${now()}`, 20)}pretendYY`;
    const order = { id, ...priced, fulfillments, state: "DRAFT", version: 1, created_at: iso(now()), updated_at: iso(now()) };
    const linkId = oid(`link ${serial} ${now()}`, 16);
    const link = { id: linkId, version: 1, description: b.description, order_id: id, checkout_options: { allow_tipping: false, ...b.checkout_options }, url: `https://sandbox.square.link/u/${oid(`url ${serial}`, 8)}`, long_url: `https://sandbox.square.link/merchant/${shop.merchant}/order/${id}`, created_at: iso(now()), payment_note: b.payment_note };
    orders.set(id, order);
    links.set(linkId, { link, merchant: shop.merchant });
    return { payment_link: link, related_resources: { orders: [order] } };
  }

  // ---------- the catalog: Catalog API ----------

  /**
   * What comes along with an item: its taxes, images and modifier lists, and of its categories the one for reports. The
   * documentation says all of them; the sandbox left out the others, its menus and its options (December 2026). With a
   * category come its hours.
   */
  function related(shop: Shop, found: Json[]): Json[] {
    const ids = new Set<string>();
    for (const x of found) {
      for (const id of x.category_data?.availability_period_ids ?? []) ids.add(id);
      const d = x.item_data;
      if (x.type !== "ITEM" || !d) continue;
      if (d.reporting_category) ids.add(d.reporting_category.id);
      for (const t of d.tax_ids ?? []) ids.add(t);
      for (const i of [...(d.image_ids ?? []), ...d.variations.flatMap((v: Json) => v.item_variation_data.image_ids ?? [])]) ids.add(i);
      for (const m of d.modifier_list_info ?? []) ids.add(m.modifier_list_id);
    }
    return [...ids].map((id) => find(shop, id)).filter((x) => x && !x.is_deleted);
  }
  function paged<T>(all: T[], cursor: unknown, limit: number): { part: T[]; cursor?: string } {
    const from = typeof cursor === "string" ? Number(Buffer.from(cursor, "base64url").toString().replace("from ", "")) : 0;
    if (Number.isNaN(from)) throw new No(400, "INVALID_CURSOR", "Not a cursor.", "cursor");
    return { part: all.slice(from, from + limit), ...(all.length > from + limit ? { cursor: Buffer.from(`from ${from + limit}`).toString("base64url") } : {}) };
  }
  function searchItems(shop: Shop, b: Json): Json {
    const words = String(b.text_filter ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const hits = shop.objects.filter((x) => {
      if (x.type !== "ITEM" || x.is_deleted) return false;
      const d = x.item_data;
      if (b.product_types && !b.product_types.includes(d.product_type)) return false;
      if ((b.archived_state ?? "ARCHIVED_STATE_NOT_ARCHIVED") === "ARCHIVED_STATE_NOT_ARCHIVED" && d.is_archived) return false;
      if (b.enabled_location_ids && !b.enabled_location_ids.some((l: string) => present(x, l))) return false;
      if (b.category_ids && !d.categories?.some((c: Json) => b.category_ids.includes(c.id))) return false;
      const text = [d.name, d.description_plaintext, d.abbreviation, ...d.variations.flatMap((v: Json) => [v.item_variation_data.name, v.item_variation_data.sku, v.item_variation_data.upc])].filter(Boolean).join(" ").toLowerCase();
      return words.every((w) => text.split(/[^\p{L}\p{N}-]+/u).some((t) => t.startsWith(w)));
    });
    const { part, cursor } = paged(hits, b.cursor, Math.min(b.limit ?? 100, 100));
    return { items: part, cursor, matched_variation_ids: part.flatMap((x) => x.item_data.variations.map((v: Json) => v.id)) };
  }

  // ---------- what a shop's own tools do, for scripts/sandbox.ts: Catalog and Orders APIs ----------

  /** Makes objects; "#name" stands for the id an object of the same request is given. */
  function upsert(shop: Shop, b: Json): Json {
    const ids = new Map<string, string>();
    const idOf = (name: string) => ids.get(name) ?? ids.set(name, oid(`made ${++serial} ${name}`)).get(name)!;
    const made: Json[] = JSON.parse(JSON.stringify(b.batches.flatMap((x: Json) => x.objects)).replace(/"(#[^"]+)"/g, (_, name) => `"${idOf(name)}"`));
    for (const x of made) {
      for (const v of x.item_data?.variations ?? []) v.item_variation_data.item_id = x.id;
      for (const m of x.modifier_list_data?.modifiers ?? []) m.modifier_data.modifier_list_id = x.id;
      if (x.category_data) x.category_data = { category_type: "REGULAR_CATEGORY", is_top_level: true, online_visibility: true, ...x.category_data };
      shop.objects.push(x);
    }
    for (const { pricing_rule_data: r } of made.filter((x) => x.type === "PRICING_RULE")) {
      const { name, percentage } = find(shop, r.discount_id)!.discount_data;
      const products: string[] = find(shop, r.match_products_id)!.product_set_data.product_ids_any;
      shop.rules.push({ name, percentage, on: products.flatMap((id) => find(shop, id)!.item_data.variations.map((v: Json) => v.id)) });
    }
    return { objects: made, id_mappings: [...ids].map(([client_object_id, object_id]) => ({ client_object_id, object_id })) };
  }
  /** Moves a fulfilment on, as a till of the shop's own would, opens a draft, or cancels an order nobody paid. */
  function update(order: Json, b: Json): Json {
    // "You get a 200 response but the returned order doesn't reflect any of your updates."
    if (updated.has(b.idempotency_key)) return { order };
    const { version, state, fulfillments = [] } = b.order ?? {};
    if (version === undefined) throw new No(400, "BAD_REQUEST", "Missing required parameter.", "order.version");
    if (version !== order.version) throw new No(400, "VERSION_MISMATCH", `Supplied version ${version} does not match the current version ${order.version} of order ${order.id}.`, "order.version");
    if (!["OPEN", "DRAFT"].includes(order.state)) throw new No(400, "BAD_REQUEST", "Only an open order can be updated.", "order.state");
    const own = (f: Json) => fulfillments.find((g: Json) => g.uid === f.uid)?.state;
    if (fulfillments.some((g: Json) => !order.fulfillments.some((f: Json) => f.uid === g.uid))) throw new No(400, "ARRAY_LENGTH_TOO_LONG", "Orders cannot be created with more than one fulfillment.", "order.fulfillments");
    if (state === "CANCELED") {
      if (order.tenders?.some((t: Json) => t.card_details.status !== "FAILED")) throw new No(400, "BAD_REQUEST", "Orders cannot be canceled after payments have been processed.", "order.state");
      if (order.fulfillments.some((f: Json) => (own(f) ?? f.state) !== "CANCELED")) throw new No(400, "INVALID_VALUE", "All fulfillments must have a state of CANCELED for an order to be able to have a state of CANCELED.", "order.fulfillments[0]");
      cancel(order);
    } else if (state === "OPEN") {
      Object.assign(order, { state, version: order.version + 1, updated_at: iso(now()) });
    } else {
      const [step] = Object.entries(STEPS).find(([, [to]]) => to === own(order.fulfillments[0])) ?? [];
      if (!step) throw new No(400, "INVALID_VALUE", "Not a state a fulfilment goes to.", "order.fulfillments[0].state");
      counter(order.id, step as keyof typeof STEPS);
    }
    updated.add(b.idempotency_key);
    return { order };
  }
  /** An order nobody paid ends, and its fulfilment with it. */
  function cancel(order: Json) {
    for (const f of order.fulfillments) Object.assign(f, { state: "CANCELED", pickup_details: { ...f.pickup_details, canceled_at: iso(now()) } });
    Object.assign(order, { state: "CANCELED", version: order.version + 1, updated_at: iso(now()), closed_at: iso(now()) });
  }

  // ---------- signing in: OAuth API ----------

  function token(b: Json): Json {
    if (b.client_id !== APPLICATION_ID || b.client_secret !== APPLICATION_SECRET) throw new No(401, "UNAUTHORIZED", "Not authorized.");
    let grant: { merchant: string; scopes: string[] } | undefined;
    let refresh = "";
    if (b.grant_type === "authorization_code") {
      const c = codes.get(b.code);
      codes.delete(b.code);
      if (!c || c.until <= now()) throw new No(401, "UNAUTHORIZED", "Authorization code not found or expired.");
      grant = { merchant: c.merchant, scopes: c.scopes };
      refresh = `EQAA${randomBytes(45).toString("base64url")}`;
      grants.set(refresh, grant);
    } else if (b.grant_type === "refresh_token") {
      refresh = b.refresh_token;
      grant = grants.get(refresh);
      if (!grant) throw new No(401, "UNAUTHORIZED", "The refresh token is not valid.");
    } else throw new No(400, "BAD_REQUEST", "Unknown grant type.", "grant_type");
    const made = `EAAA${randomBytes(45).toString("base64url")}`;
    access.set(made, { ...grant, refresh, until: now() + 30 * DAY });
    return { access_token: made, token_type: "bearer", expires_at: iso(now() + 30 * DAY), merchant_id: grant.merchant, refresh_token: refresh, short_lived: false };
  }
  function revoke(b: Json, authorization: string): Json {
    if (authorization !== `Client ${APPLICATION_SECRET}` || b.client_id !== APPLICATION_ID) throw new No(401, "UNAUTHORIZED", "Not authorized.");
    const merchant = b.merchant_id ?? access.get(b.access_token)?.merchant;
    if (!merchant) throw new No(404, "NOT_FOUND", "Access token not found.");
    if (b.revoke_only_access_token) access.delete(b.access_token);
    else {
      for (const m of [access, grants]) for (const [k, v] of m) if (v.merchant === merchant) m.delete(k);
    }
    return { success: true };
  }

  // ---------- the calls ----------

  function serve(c: Call, authorization: string): Json {
    if (c.path === "/oauth2/token") return token(c.body);
    if (c.path === "/oauth2/revoke") return revoke(c.body, authorization);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.version)) throw new No(400, "BAD_REQUEST", "Square-Version is missing.");
    const who = access.get(c.token);
    if (!who) throw new No(401, "UNAUTHORIZED", "This request could not be authorized.");
    if (who.until <= now()) throw new No(401, "ACCESS_TOKEN_EXPIRED", "The access token has expired.");
    const shop = shopOf(who.merchant);
    const allow = (...scopes: string[]) => {
      const missing = scopes.filter((s) => !who.scopes.includes(s));
      if (missing.length) throw new No(403, "INSUFFICIENT_SCOPES", `The merchant has not given your application sufficient permissions: ${missing.join(", ")}.`);
    };
    const is = (method: string, path: string) => c.method === method && c.path === path;
    if (is("GET", "/v2/locations")) return allow("MERCHANT_PROFILE_READ"), { locations: shop.locations };
    const place = /^\/v2\/locations\/([^/]+)$/.exec(c.path);
    if (place && c.method === "GET") {
      allow("MERCHANT_PROFILE_READ");
      const l = place[1] === "main" ? shop.locations[0] : shop.locations.find((x) => x.id === place[1]);
      if (!l) throw new No(404, "NOT_FOUND", "Location not found.", "location_id");
      return { location: l };
    }
    if (is("POST", "/v2/catalog/search")) {
      allow("ITEMS_READ");
      const exact = c.body.query?.exact_query;
      const all = shop.objects.filter((x) => !x.is_deleted && (!c.body.object_types || c.body.object_types.includes(x.type)) && (!exact || x[`${x.type.toLowerCase()}_data`][exact.attribute_name] === exact.attribute_value));
      const { part, cursor } = paged(all, c.body.cursor, Math.min(c.body.limit ?? 1000, 1000));
      return { objects: part, cursor, ...(c.body.include_related_objects ? { related_objects: related(shop, part) } : {}), latest_time: iso(now()) };
    }
    if (is("POST", "/v2/catalog/batch-retrieve")) {
      allow("ITEMS_READ");
      if (!Array.isArray(c.body.object_ids) || !c.body.object_ids.length || c.body.object_ids.length > 1000) throw new No(400, "BAD_REQUEST", "Give 1 to 1000 ids.", "object_ids");
      const found = c.body.object_ids.map((id: string) => find(shop, id)).filter((x: Json) => x && !x.is_deleted);
      return { objects: found, ...(c.body.include_related_objects ? { related_objects: related(shop, found) } : {}) };
    }
    if (is("POST", "/v2/catalog/search-catalog-items")) return allow("ITEMS_READ"), searchItems(shop, c.body);
    if (is("POST", "/v2/catalog/batch-upsert")) return allow("ITEMS_WRITE"), upsert(shop, c.body);
    if (is("POST", "/v2/inventory/changes/batch-create")) {
      allow("INVENTORY_WRITE");
      for (const { physical_count: p } of c.body.changes) shop.counts.set(`${p.catalog_object_id}@${p.location_id}`, p.quantity);
      return {};
    }
    if (is("POST", "/v2/inventory/counts/batch-retrieve")) {
      allow("INVENTORY_READ");
      const all = (c.body.catalog_object_ids ?? []).flatMap((id: string) => (c.body.location_ids ?? []).map((l: string) => ({ id, l, n: shop.counts.get(`${id}@${l}`) }))).filter((x: Json) => x.n !== undefined);
      const { part, cursor } = paged(all as Json[], c.body.cursor, Math.min(c.body.limit ?? 100, 1000));
      return { counts: part.map((x) => ({ catalog_object_id: x.id, catalog_object_type: "ITEM_VARIATION", state: "IN_STOCK", location_id: x.l, quantity: x.n, calculated_at: iso(now() - 3600_000) })), cursor };
    }
    if (is("POST", "/v2/orders/calculate")) return { order: { ...price(shop, c.body.order), state: "OPEN", version: 1, created_at: iso(now()), updated_at: iso(now()) } };
    const one = /^\/v2\/orders\/([^/]+)$/.exec(c.path);
    if (one && ["GET", "PUT"].includes(c.method)) {
      allow(c.method === "GET" ? "ORDERS_READ" : "ORDERS_WRITE");
      const order = orders.get(one[1]);
      if (!order || !shop.locations.some((l) => l.id === order.location_id)) throw new No(404, "NOT_FOUND", "Order not found.", "order_id");
      return c.method === "GET" ? { order } : update(order, c.body);
    }
    if (is("POST", "/v2/payments")) {
      allow("PAYMENTS_WRITE");
      const order = orders.get(c.body.order_id);
      // That only an open order can be paid is documented; what is answered for another one is not.
      if (order?.state !== "OPEN" || !payable(order)) throw new No(400, "BAD_REQUEST", "This order cannot be paid.", "order_id");
      const good = c.body.source_id === "cnon:card-nonce-ok";
      charge(order, good ? "CAPTURED" : "FAILED");
      if (!good) throw new No(400, "GENERIC_DECLINE", "Card declined.");
      return { payment: { id: order.tenders.at(-1).payment_id, status: "COMPLETED", order_id: order.id } };
    }
    if (is("POST", "/v2/online-checkout/payment-links")) {
      allow("PAYMENTS_WRITE", "ORDERS_READ", "ORDERS_WRITE");
      const key = c.body.idempotency_key ? `${who.merchant} ${c.body.idempotency_key}` : "";
      if ((c.body.idempotency_key?.length ?? 0) > 192) throw new No(400, "VALUE_TOO_LONG", "Too long.", "idempotency_key");
      const before = answered.get(key);
      const asked = JSON.stringify(c.body);
      if (key && before) {
        if (before.asked !== asked) throw new No(400, "IDEMPOTENCY_KEY_REUSED", "The idempotency key was already used with other values.", "idempotency_key");
        return before.body;
      }
      const body = createLink(shop, c.body);
      if (key) answered.set(key, { asked, body });
      return body;
    }
    const link = /^\/v2\/online-checkout\/payment-links\/([^/]+)$/.exec(c.path);
    if (link && c.method === "DELETE") {
      allow("ORDERS_READ", "ORDERS_WRITE");
      const l = links.get(link[1]);
      // Square does not say how it answers for a page that is gone already. This is the stricter of the two ways.
      if (!l || l.gone || l.merchant !== who.merchant) throw new No(404, "NOT_FOUND", "There is no such payment link.");
      const order = orders.get(l.link.order_id);
      l.gone = true;
      if (!payable(order) || order.state === "DRAFT") links.delete(link[1]);
      if (order.state !== "DRAFT") return { id: link[1] };
      cancel(order);
      return { id: link[1], cancelled_order_id: order.id };
    }
    throw new No(404, "NOT_FOUND", "No such call.");
  }

  const fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    if (u.origin !== origin) throw new TypeError("fetch failed");
    if (init.body && init.headers["content-type"] !== "application/json") return answer(400, { errors: [{ category: "INVALID_REQUEST_ERROR", code: "BAD_REQUEST" }] });
    const authorization = init.headers.authorization ?? "";
    // A copy: what the adapter does with its own object afterwards changes nothing here.
    const call: Call = { method: init.method, path: decodeURIComponent(u.pathname), token: authorization.replace(/^Bearer /, ""), version: init.headers["square-version"] ?? "", ...(init.body ? { body: JSON.parse(init.body as string) } : {}) };
    calls.push(call);
    const custom = await hook.on?.(call);
    if (custom instanceof Response) return custom;
    if (custom === "down") throw new TypeError("fetch failed");
    let r: Response;
    try {
      r = answer(200, structuredClone(serve(call, authorization)));
    } catch (e) {
      if (!(e instanceof No)) {
        // The adapter would take this for a Square that does not answer: say whose mistake it is.
        console.error("The pretend Square broke", e);
        throw e;
      }
      r = answer(e.status, { errors: e.errors });
    }
    if (custom === "lost") throw new TypeError("fetch failed");
    return r;
  };

  // ---------- what people do: the seller at Square, the customer on the payment page, the staff at the counter ----------

  /** The seller signs in and presses Allow (or Deny): the address Square sends the browser back to. */
  function signIn(address: string, who: { shop?: Shop; deny?: boolean } = {}): string {
    const u = new URL(address);
    if (u.origin !== origin || u.pathname !== "/oauth2/authorize") throw new Error(`Not Square's sign-in page: ${address}`);
    if (u.searchParams.get("client_id") !== APPLICATION_ID) throw new Error("Square: unknown application");
    const back = new URL(hook.redirectUrl);
    const state = u.searchParams.get("state") ?? "";
    if (who.deny) back.search = String(new URLSearchParams({ error: "access_denied", error_description: "user_denied", state }));
    else {
      const code = `sandbox-sq0cgb-${randomBytes(16).toString("base64url")}`;
      codes.set(code, { merchant: (who.shop ?? shops[0]).merchant, scopes: (u.searchParams.get("scope") ?? "").split(" ").filter(Boolean), until: now() + 5 * 60_000 });
      back.search = String(new URLSearchParams({ code, response_type: "code", state }));
    }
    return back.toString();
  }

  const byUrl = (url: string) => [...links.values()].find((l) => l.link.url === url || l.link.long_url === url);
  /** The order behind a payment page, or null when the page is gone. */
  const checkout = (url: string) => {
    const l = byUrl(url);
    return l ? { link: l.link as Json, order: orders.get(l.link.order_id), shop: shopOf(l.merchant) } : null;
  };
  const payable = (order: Json) => order.state === "DRAFT" || (order.state === "OPEN" && order.net_amount_due_money.amount > 0);
  /** What a card did to an order: every try is written on it, also one the bank refused. */
  function charge(order: Json, status: "CAPTURED" | "FAILED", tip = 0) {
    const money = (amount: number) => ({ amount, currency: order.total_money.currency });
    const all = order.total_money.amount + tip;
    const tender = { id: oid(`tender ${++serial}`), created_at: iso(now()), amount_money: money(all), ...(tip ? { tip_money: money(tip) } : {}), type: "CARD", card_details: { status }, payment_id: oid(`payment ${serial}`) };
    Object.assign(order, { state: "OPEN", version: order.version + 1, updated_at: iso(now()), tenders: [...(order.tenders ?? []), tender] });
    if (status === "CAPTURED") Object.assign(order, { total_money: money(all), total_tip_money: money(tip), net_amount_due_money: money(0) });
  }
  /** The customer tries a card and the bank refuses it. They stay on the page. */
  function refuse(url: string) {
    const c = checkout(url);
    if (!c || !payable(c.order)) throw new Error("There is nothing to pay on this page.");
    charge(c.order, "FAILED");
  }
  /** The customer pays: the address Square's page sends them on to, or null when there is nothing left to pay. */
  function pay(url: string, by: { name?: string; email?: string; phone?: string; tip?: number } = {}): string | null {
    const c = checkout(url);
    if (!c || !payable(c.order)) return null;
    const { order, link } = c;
    charge(order, "CAPTURED", by.tip);
    const f = order.fulfillments[0];
    if (f) f.pickup_details.placed_at = iso(now());
    if (f) f.pickup_details.recipient = { ...f.pickup_details.recipient, display_name: by.name ?? "Ana Silva", email_address: by.email ?? "ana@example.com", phone_number: by.phone ?? "+12065550100" };
    return link.checkout_options.redirect_url ?? null;
  }
  const STEPS = { accept: ["RESERVED", "accepted_at"], ready: ["PREPARED", "ready_at"], collected: ["COMPLETED", "picked_up_at"], cancel: ["CANCELED", "canceled_at"], fail: ["FAILED", "rejected_at"] } as const;
  /** The staff move the order on. Picked up or cancelled, Square closes it: as COMPLETED, whichever it was. */
  function counter(orderId: string, step: keyof typeof STEPS, reason?: string) {
    const order = orders.get(orderId);
    const f = order.fulfillments[0];
    f.state = STEPS[step][0];
    f.pickup_details[STEPS[step][1]] = iso(now());
    if (reason) f.pickup_details.cancel_reason = reason;
    Object.assign(order, { version: order.version + 1, updated_at: iso(now()), ...(step === "collected" || step === "cancel" ? { state: "COMPLETED", closed_at: iso(now()) } : {}) });
  }

  return {
    fetch,
    calls,
    /** The calls made so far to paths that contain `part`, with `method` when given. */
    to: (part: string, method?: string) => calls.filter((c) => c.path.includes(part) && (!method || c.method === method)),
    hook,
    shops,
    orders,
    links,
    grants,
    access,
    price,
    signIn,
    checkout,
    refuse,
    pay,
    counter,
    /** Every access token this shop's connections hold stops working, as when 30 days pass or a password changes. */
    expireAccess: () => access.clear(),
    /** The seller removes the application in the Square Dashboard. */
    disconnect: (merchant: string) => {
      for (const m of [access, grants]) for (const [k, v] of m) if (v.merchant === merchant) m.delete(k);
    },
  };
}
export type FakeSquare = ReturnType<typeof fakeSquare>;
