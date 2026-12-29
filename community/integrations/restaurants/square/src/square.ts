/**
 * Square's API, as far as this adapter uses it. The forms below are the ones of Square's API specification for the
 * version named here; every field is optional, because nothing Square answers is taken on trust.
 *
 *   OAuth            https://developer.squareup.com/docs/oauth-api/overview
 *   Locations        https://developer.squareup.com/docs/locations-api
 *   Catalog          https://developer.squareup.com/docs/catalog-api/what-it-does
 *   Inventory        https://developer.squareup.com/docs/inventory-api/what-it-does
 *   Orders           https://developer.squareup.com/docs/orders-api/what-it-does
 *   Payment links    https://developer.squareup.com/docs/checkout-api
 *
 * A call ends in one of three ways, kept apart because they differ where money is concerned:
 *   an answer        Square did it
 *   `Refused`        Square said no: certainly nothing was made
 *   a 503            nobody knows: no answer in time, an answer that cannot be read, or trouble on Square's side
 * What Square writes in an error never leaves this file: it can repeat what a customer typed.
 */
import { randomUUID } from "node:crypto";
import { AdapterError, type FetchLike } from "../../../kit/src/index.ts";
import type { SquareApp } from "./config.ts";

export const VERSION = "2026-12-16";
/** What a shop is asked to allow: read its locations, catalog and stock; make an order with its payment page and follow it. */
export const SCOPES = ["MERCHANT_PROFILE_READ", "ITEMS_READ", "INVENTORY_READ", "ORDERS_READ", "ORDERS_WRITE", "PAYMENTS_WRITE"];

export type Money = { amount?: number; currency?: string };
export type Period = { day_of_week?: string; start_local_time?: string; end_local_time?: string };
export type Place = {
  id?: string;
  name?: string;
  business_name?: string;
  status?: string;
  capabilities?: string[];
  address?: { address_line_1?: string; address_line_2?: string; locality?: string; administrative_district_level_1?: string; postal_code?: string; country?: string };
  country?: string;
  currency?: string;
  timezone?: string;
  phone_number?: string;
  website_url?: string;
  business_hours?: { periods?: Period[] };
};

export type CatalogObject = {
  type?: string;
  id?: string;
  is_deleted?: boolean;
  present_at_all_locations?: boolean;
  present_at_location_ids?: string[];
  absent_at_location_ids?: string[];
  item_data?: Item;
  item_variation_data?: Variation;
  category_data?: { name?: string; category_type?: string; online_visibility?: boolean; availability_period_ids?: string[] };
  tax_data?: { name?: string; percentage?: string; inclusion_type?: string; enabled?: boolean };
  modifier_list_data?: ModifierList;
  modifier_data?: Modifier;
  image_data?: { url?: string };
  item_option_data?: { name?: string; display_name?: string; values?: CatalogObject[] };
  item_option_value_data?: { name?: string };
  availability_period_data?: Period;
};
type Named = { type?: string; standard_name?: string; custom_name?: string };
export type Item = {
  name?: string;
  buyer_facing_name?: string;
  description?: string;
  description_plaintext?: string;
  product_type?: string;
  is_archived?: boolean;
  is_alcoholic?: boolean;
  is_taxable?: boolean;
  tax_ids?: string[];
  categories?: { id?: string }[];
  category_id?: string;
  reporting_category?: { id?: string };
  image_ids?: string[];
  item_options?: { item_option_id?: string }[];
  modifier_list_info?: ModifierUse[];
  variations?: CatalogObject[];
  food_and_beverage_details?: { ingredients?: Named[]; dietary_preferences?: Named[] };
};
export type Variation = {
  item_id?: string;
  name?: string;
  sku?: string;
  ordinal?: number;
  pricing_type?: string;
  price_money?: Money;
  sellable?: boolean;
  track_inventory?: boolean;
  measurement_unit_id?: string;
  image_ids?: string[];
  item_option_values?: { item_option_id?: string; item_option_value_id?: string }[];
  location_overrides?: { location_id?: string; price_money?: Money; pricing_type?: string; track_inventory?: boolean; sold_out?: boolean; sold_out_valid_until?: string }[];
};
/** How one item uses a modifier list. */
export type ModifierUse = {
  modifier_list_id?: string;
  enabled?: boolean;
  ordinal?: number;
  min_selected_modifiers?: number;
  max_selected_modifiers?: number;
  allow_quantities?: string;
  modifier_overrides?: { modifier_id?: string; hidden_online_override?: string; on_by_default_override?: string; on_by_default?: boolean }[];
};
export type ModifierList = {
  name?: string;
  modifier_type?: string;
  text_required?: boolean;
  selection_type?: string;
  min_selected_modifiers?: number;
  max_selected_modifiers?: number;
  allow_quantities?: boolean;
  modifiers?: CatalogObject[];
};
export type Modifier = {
  name?: string;
  price_money?: Money;
  ordinal?: number;
  on_by_default?: boolean;
  hidden_online?: boolean;
  child_modifier_list_ids?: string[];
  location_overrides?: { location_id?: string; price_money?: Money; sold_out?: boolean }[];
};
/** An order as Square answers it: what was asked, priced; later paid, and moved on by the shop. */
export type Order = {
  id?: string;
  location_id?: string;
  state?: string;
  version?: number;
  reference_id?: string;
  created_at?: string;
  updated_at?: string;
  line_items?: OrderLine[];
  taxes?: { name?: string; type?: string; percentage?: string; applied_money?: Money }[];
  discounts?: { name?: string; applied_money?: Money }[];
  service_charges?: { name?: string | null; applied_money?: Money }[];
  rounding_adjustment?: { amount_money?: Money };
  total_money?: Money;
  total_tax_money?: Money;
  total_tip_money?: Money;
  net_amount_due_money?: Money;
  tenders?: Tender[];
  fulfillments?: Fulfillment[];
};
type Paid = { status?: string };
/** A payment on an order, or a try at one. */
export type Tender = { id?: string; created_at?: string; card_details?: Paid; bank_account_details?: Paid; buy_now_pay_later_details?: Paid; square_account_details?: Paid };
export type OrderLine = {
  uid?: string;
  catalog_object_id?: string;
  quantity?: string;
  name?: string;
  variation_name?: string;
  base_price_money?: Money;
  variation_total_price_money?: Money;
  modifiers?: { catalog_object_id?: string; name?: string; quantity?: string; base_price_money?: Money; total_price_money?: Money }[];
};
export type Fulfillment = { uid?: string; type?: string; state?: string; pickup_details?: Record<string, unknown> };
/** One page of the catalog: the objects asked for, and what they name by id, one level deep. */
export type Shelf = { objects: CatalogObject[]; related: CatalogObject[]; cursor?: string };

/** The objects in a list that may be missing. */
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

export class Refused extends AdapterError {
  /** The status Square answered with, and its error codes. */
  readonly answered: number;
  readonly codes: unknown[];
  constructor(answered: number, body: Record<string, unknown>) {
    super("upstream_unavailable", "Square did not accept this; try again shortly.");
    this.answered = answered;
    this.codes = list<{ code?: unknown }>(body.errors).map((e) => e.code);
  }
}

const silent = () => new AdapterError("upstream_unavailable", "Square is not answering at the moment; try again shortly.", 5);
const broken = (what: string) => new AdapterError("upstream_unavailable", `Square's ${what} could not be read; try again shortly.`, 5);
export const CONNECT_AGAIN = "Square no longer gives access to this account: connect Square again, from Integrations in the BizPlug portal.";

/** One request. Throws a 503 unless Square answered with JSON and was neither in trouble nor too busy. */
async function send(app: SquareApp, fetch: FetchLike, method: string, path: string, body: unknown, authorization: string | null, signal: AbortSignal): Promise<{ status: number; json: Record<string, unknown> }> {
  let r: Response;
  let json: unknown;
  try {
    r = await fetch(app.api + path, {
      method,
      headers: { accept: "application/json", "square-version": VERSION, ...(body === undefined ? {} : { "content-type": "application/json" }), ...(authorization ? { authorization } : {}) },
      body: JSON.stringify(body),
      signal,
      redirect: "manual",
    });
    json = await r.json();
  } catch {
    throw silent();
  }
  if (r.status === 429) throw new AdapterError("upstream_unavailable", "Square is busy with this account at the moment; try again shortly.", 10);
  if (r.status >= 500 || (r.status >= 300 && r.status < 400) || !json || typeof json !== "object" || Array.isArray(json)) throw silent();
  return { status: r.status, json: json as Record<string, unknown> };
}

// ---------- signing in ----------

/** An access token: when it was given, and when it stops working (ms). */
export type Access = { token: string; since: number; until: number };
export type Grant = { merchant: string; refresh: string; access: Access };

/**
 * Square's page where the shop's owner signs in and allows `SCOPES`. It sends the browser back to the redirect URL set in
 * the Developer Console. `session=false` has everybody sign in, so that a shared computer connects the right account;
 * Square wants it for real accounts and does not support it in the sandbox (https://developer.squareup.com/docs/oauth-api/walkthrough).
 */
export const signInUrl = (app: SquareApp, state: string) => `${app.api}/oauth2/authorize?${new URLSearchParams({ client_id: app.id, scope: SCOPES.join(" "), ...(app.sandbox ? {} : { session: "false" }), state })}`;

const accessOf = (a: Record<string, unknown>, now: number): Access | null => {
  const until = typeof a.expires_at === "string" ? Date.parse(a.expires_at) : NaN;
  return typeof a.access_token === "string" && a.access_token && until > now ? { token: a.access_token, since: now, until } : null;
};
const obtain = (app: SquareApp, fetch: FetchLike, grant: object) => send(app, fetch, "POST", "/oauth2/token", { client_id: app.id, client_secret: app.secret, ...grant }, null, AbortSignal.timeout(6000));

/** The code Square sent the browser back with, exchanged for what this shop allows. Null when Square no longer takes it. */
export async function exchange(app: SquareApp, fetch: FetchLike, now: number, code: string): Promise<Grant | null> {
  const { status, json } = await obtain(app, fetch, { grant_type: "authorization_code", code });
  if (status >= 400) return null;
  const access = accessOf(json, now);
  const { merchant_id: merchant, refresh_token: refresh } = json;
  if (!access || typeof merchant !== "string" || !/^[A-Za-z0-9_-]{1,191}$/.test(merchant) || typeof refresh !== "string" || !refresh) throw silent();
  return { merchant, refresh, access };
}

/** A new access token. The refresh token stays the same and can be used again. */
export async function renew(app: SquareApp, fetch: FetchLike, now: number, refresh: string): Promise<Access> {
  const { status, json } = await obtain(app, fetch, { grant_type: "refresh_token", refresh_token: refresh });
  if (status >= 400) throw new AdapterError("unauthorized", CONNECT_AGAIN);
  const access = accessOf(json, now);
  if (!access) throw silent();
  return access;
}

/** Ends one access token, or with `merchant` everything this application may do in that shop's account. */
export async function revoke(app: SquareApp, fetch: FetchLike, what: { merchant: string } | { token: string }): Promise<void> {
  const body = "merchant" in what ? { merchant_id: what.merchant } : { access_token: what.token, revoke_only_access_token: true };
  await send(app, fetch, "POST", "/oauth2/revoke", { client_id: app.id, ...body }, `Client ${app.secret}`, AbortSignal.timeout(4000));
}

// ---------- what a shop allowed ----------

/** What asks for the next page of an answer, when there is one. */
const cursorOf = (v: unknown) => (typeof v === "string" && v ? v : undefined);
/** The most ids Square takes in one question, and the most pages of an answer that are read. */
const MAX_IDS = 1000;
const MAX_PAGES = 10;
const slices = <T>(all: T[], size: number) => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));

export type Square = ReturnType<typeof client>;

/**
 * Square with one shop's access, for one answer to BizPlug: all its calls together end within `ms`. `access` gives the
 * shop's token; told that Square refused one, it gives another or says the shop must connect again.
 */
export function client(app: SquareApp, fetch: FetchLike, access: (refused?: string) => Promise<string>, ms: number) {
  const signal = AbortSignal.timeout(ms);
  async function call(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    let refused: string | undefined;
    // A token is refused before anything is done. Then the one another machine may have left in the store, and then one
    // Square just gave; when the shop took its permission back, there is no such one, and `access` says so.
    for (let i = 0; i < 3; i++) {
      const token = await access(refused);
      const r = await send(app, fetch, method, path, body, `Bearer ${token}`, signal);
      if (r.status === 403) throw new AdapterError("unauthorized", "Square does not let BizPlug do this for the shop: connect Square again and allow everything its page asks for.");
      if (r.status < 400) return r.json;
      if (r.status !== 401) throw new Refused(r.status, r.json);
      refused = token;
    }
    throw new AdapterError("unauthorized", CONNECT_AGAIN);
  }

  return {
    locations: async () => list<Place>((await call("GET", "/v2/locations")).locations),
    /** One location, or null when the shop no longer has it. */
    async location(id: string): Promise<Place | null> {
      try {
        const { location } = await call("GET", `/v2/locations/${encodeURIComponent(id)}`);
        return typeof location === "object" ? (location as Place | null) : null;
      } catch (e) {
        if (e instanceof Refused && e.answered === 404) return null;
        throw e;
      }
    },

    /** One page of everything the shop sells, with most of what it names: `complete` in catalog.ts asks for the rest. */
    async items(limit: number, cursor?: string): Promise<Shelf> {
      const r = await call("POST", "/v2/catalog/search", { object_types: ["ITEM"], include_related_objects: true, limit, cursor });
      return { objects: list(r.objects), related: list(r.related_objects), cursor: cursorOf(r.cursor) };
    },
    /** Objects by their ids. Ones the shop no longer has are not in the answer. */
    async objects(ids: string[], related = false): Promise<Shelf> {
      const all = await Promise.all(slices(ids, MAX_IDS).map((object_ids) => call("POST", "/v2/catalog/batch-retrieve", { object_ids, include_related_objects: related })));
      return { objects: all.flatMap((r) => list<CatalogObject>(r.objects)), related: all.flatMap((r) => list<CatalogObject>(r.related_objects)) };
    },
    /** One page of the ids of what is sold at a location in a category, or found for some words. */
    async find(what: { words?: string; category?: string; location: string; types: string[] }, cursor?: string): Promise<{ ids: string[]; cursor?: string }> {
      const r = await call("POST", "/v2/catalog/search-catalog-items", {
        text_filter: what.words || undefined,
        category_ids: what.category ? [what.category] : undefined,
        enabled_location_ids: [what.location],
        product_types: what.types,
        archived_state: "ARCHIVED_STATE_NOT_ARCHIVED",
        limit: 100,
        cursor,
      });
      return { ids: list<CatalogObject>(r.items).flatMap((x) => (typeof x.id === "string" ? [x.id] : [])), cursor: cursorOf(r.cursor) };
    },
    /** What is in stock at a location, by variation. One that was never counted is not in the answer. */
    async counts(ids: string[], location: string): Promise<Map<string, number>> {
      const out = new Map<string, number>();
      await Promise.all(
        slices(ids, 500).map(async (catalog_object_ids) => {
          let cursor: string | undefined;
          for (let page = 0; page < MAX_PAGES; page++) {
            const r = await call("POST", "/v2/inventory/counts/batch-retrieve", { catalog_object_ids, location_ids: [location], states: ["IN_STOCK"], limit: 1000, cursor });
            for (const c of list<{ catalog_object_id?: string; state?: string; location_id?: string; quantity?: string }>(r.counts)) {
              const n = typeof c.quantity === "string" && /^-?\d+(\.\d+)?$/.test(c.quantity) ? Number(c.quantity) : NaN;
              if (c.catalog_object_id && c.state === "IN_STOCK" && c.location_id === location && !Number.isNaN(n)) out.set(c.catalog_object_id, n);
            }
            cursor = cursorOf(r.cursor);
            if (!cursor) break;
          }
        }),
      );
      return out;
    },

    /** An order priced as Square would make it, and not made. Null when Square will not price it. */
    async price(order: object): Promise<Order | null> {
      try {
        const r = await call("POST", "/v2/orders/calculate", { order });
        return typeof r.order === "object" ? (r.order as Order | null) : null;
      } catch (e) {
        if (e instanceof Refused) return null;
        throw e;
      }
    },
    /** A payment page for an order, and the order, priced. The same key and body make the same page. */
    async link(key: string, body: object): Promise<{ id: string; url: string; order: Order }> {
      const r = await call("POST", "/v2/online-checkout/payment-links", { idempotency_key: key, ...body });
      const l = r.payment_link as { id?: unknown; url?: unknown; order_id?: unknown } | undefined;
      const { orders } = (r.related_resources ?? {}) as { orders?: unknown };
      const order = list<Order>(orders).find((o) => o.id === l?.order_id);
      if (typeof l?.id !== "string" || !l.id || typeof l.url !== "string" || typeof l.order_id !== "string" || !order) throw broken("payment page");
      return { id: l.id, url: l.url, order };
    },
    /**
     * Deletes a payment page. True when that cancelled its order: nobody had tried to pay. An order where a card was
     * refused is left as it is, and can still be paid (README: The order): see `cancel`. When Square refuses, the page may
     * well be gone already, deleted a moment ago or by another machine: that too says nothing yet about its order.
     */
    async unlink(id: string): Promise<boolean> {
      try {
        const r = await call("DELETE", `/v2/online-checkout/payment-links/${encodeURIComponent(id)}`);
        return typeof r.cancelled_order_id === "string" && r.cancelled_order_id !== "";
      } catch (e) {
        if (e instanceof Refused) return false;
        throw e;
      }
    },
    /**
     * Cancels an order nobody paid, as it was just read, and its fulfilment in the same step: Square takes one only with the
     * other. Null when it refuses, which it does once a payment went through or anything else changed on the order.
     */
    async cancel({ id, location_id, version, fulfillments = [] }: Order): Promise<Order | null> {
      const order = { location_id, version, state: "CANCELED", fulfillments: fulfillments.map(({ uid }) => ({ uid, state: "CANCELED" })) };
      try {
        const r = await call("PUT", `/v2/orders/${encodeURIComponent(id!)}`, { idempotency_key: randomUUID(), order });
        return (r.order as Order | undefined)?.state === "CANCELED" ? (r.order as Order) : null;
      } catch (e) {
        if (e instanceof Refused) return null;
        throw e;
      }
    },
    /** An order as it is now, or null when Square does not have it. */
    async order(id: string): Promise<Order | null> {
      try {
        const r = await call("GET", `/v2/orders/${encodeURIComponent(id)}`);
        if (!r.order || typeof r.order !== "object") throw broken("order");
        return r.order as Order;
      } catch (e) {
        if (e instanceof Refused && e.answered === 404) return null;
        throw e;
      }
    },
  };
}
