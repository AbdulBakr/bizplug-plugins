/**
 * From a basket to a paid order.
 *
 *   quote    Square prices the basket as the order it would become; the adapter signs that price to the cent
 *   order    Square makes a payment page for the signed basket. The order behind it is a draft until it is paid, and
 *            only then does the shop see it: with a pickup time, a code, and nothing left to collect
 *   state    where the order stands, as the shop moves it on at its till
 *   cancel   closes a payment page nobody paid at
 *
 * A page nobody paid at in time is closed: unpaid.ts.
 */
import { AdapterError, bad, contractOffers, isoSeconds, json, placeOnce, publicHttps, readBasket, readCustomer, readMethod, readOrderExtras, unknownOrder, type Basket, type Conn, type Customer, type Kit } from "../../../kit/src/index.ts";
import { createOrderPage } from "./order-page.ts";
import { addressLine, countryOf, nameOf, phoneOf } from "./place.ts";
import { orderOf, readPrice, whyNoLonger, type Line, type Price, type Problem } from "./price.ts";
import type { Connection, Shop } from "./shop.ts";
import { CONNECT_AGAIN, Refused, type Money } from "./square.ts";
import { stateOf, type Ref } from "./state.ts";
import { createUnpaid } from "./unpaid.ts";

/** Customers pay on Square's own page. Why not at the counter: README, "How orders arrive". */
export const METHODS = ["partner_link"];
/** The addresses of Square's payment pages: the only ones a customer is sent to. */
const PAYMENT_PAGES = ["square.link", "sandbox.square.link", "checkout.square.site"];

/** What Square says when the shop's own e-mail address keeps it from making payment pages (README: What a shop needs). */
const NOT_LINKED = "INVALID_EMAIL_ADDRESS";

/** How long a signed price can be ordered at. */
const OFFER_MS = 10 * 60_000;
/** Making a page ends before the kit's own limit (18 seconds), which is before BizPlug's. */
const WRITE_MS = 16_500;
/** A repeated call sends Square the same request under the same key, so it cannot make a second page: no need to wait. */
const RETRY_MS = 1_000;
/** What the customer says at the counter: no vowels, so no words, and nothing that looks like something else. */
const CODE = "BCDGHJMPQRTVXY2346789";
/** What Square takes as a note, and as much as a customer may write (order/1 §7). */
const NOTE = 500;

export function createOrders(kit: Kit<Connection>, shop: Shop, name: string) {
  const { now, store } = kit;
  const offers = contractOffers(kit, "order_offer");
  const { current, waitFor, closeOver, closeAll } = createUnpaid(kit, shop);
  const { save, page } = createOrderPage(kit, (conn, r) => current(shop.square(conn), r));

  async function quote(conn: Conn<Connection>, body: Record<string, unknown>) {
    const basket = readBasket(body, now());
    const unavailable = (problems: Problem[]) => json(200, { state: "unavailable", problems });
    const unknown = (reason: string) => json(200, { state: "unknown", reason });
    if (basket.fulfilment.type !== "pickup") return unavailable([{ reason: "fulfilment_not_offered" }]);
    const from = shop.square(conn);
    const held = await shop.check(conn, basket, from);
    if ("problems" in held) return unavailable(held.problems);
    const order = await from.price(orderOf(conn, basket, held.picks));
    if (!order) return unknown("Square could not price this basket.");
    const priced = readPrice(order, basket, held.picks, held.place.currency!);
    if ("reason" in priced) return unknown(priced.reason);
    const offer = {
      ...offers.draft(conn, basket, { validMs: OFFER_MS }),
      availability: { available: true },
      ...priced,
      fulfilment: { ...basket.fulfilment, ready_at: isoSeconds(held.at) },
      ordering: { methods: METHODS, payment: "partner" },
    };
    return json(200, { state: "quoteable", offer: offers.sign(offer) });
  }

  async function order(conn: Conn<Connection>, body: Record<string, unknown>) {
    const method = readMethod(body, METHODS);
    const { offer, key } = offers.read(conn, body.offer);
    const basket = readBasket(body, now());
    if (!offers.same(offer, basket)) throw bad("The basket is not the one quoted.");
    const said = { ...readOrderExtras(body, basket), customer: body.customer ? readCustomer(body) : undefined };
    const work = () => place(conn, basket, offer, key, said);
    return json(200, await placeOnce(store, { key, method, expired: offers.expired(offer), name, retryMs: RETRY_MS, work }));
  }

  /** Four characters, always the same for the same offer. */
  const codeOf = (key: string) => [...Buffer.from(kit.secrets.name("code", key), "base64url").subarray(0, 4)].map((b) => CODE[b % CODE.length]).join("");

  async function place(conn: Conn<Connection>, basket: Basket, offer: Record<string, unknown>, key: string, said: { lineNotes: string[]; note: string; customer?: Customer }) {
    const from = shop.square(conn, WRITE_MS);
    const names = (offer.lines as Line[]).map((l) => l.name);
    const held = await shop.check(conn, basket, from);
    if ("problems" in held) throw new AdapterError("unavailable", `The shop can no longer make this order: ${whyNoLonger(held.problems[0], names)}. Ask for a new price.`);
    const { total, currency } = offer.price as Price;

    // Everything Square is sent comes from the signed offer and the call: a repeat sends the same, to the letter.
    const code = codeOf(key);
    const title = `BizPlug ${code}`;
    // In the shop's list an order goes by the customer's name, and this note is the one place where its code can be read
    // (README: How orders arrive). The customer's own words are never cut short for it: they may name an allergy.
    const both = said.note ? `${title}: ${said.note}` : title;
    const note = both.length <= NOTE ? both : said.note;
    const follow = kit.secrets.name("order page", key);
    const link = (recipient?: object) => {
      const order = orderOf(conn, basket, held.picks, { notes: said.lineNotes, pickup: { recipient, note } });
      return {
        order: { ...order, reference_id: title, ticket_name: title, source: { name: "BizPlug" } },
        checkout_options: {
          redirect_url: `${kit.base}/order/${follow}`,
          allow_tipping: conn.tips,
          // Either would make the total another one than the customer was told.
          enable_coupon: false,
          enable_loyalty: false,
          // A bank transfer clears days after the food was handed over. Other countries have none to switch off.
          accepted_payment_methods: currency === "USD" ? { bank_account: false } : undefined,
        },
        payment_note: `BizPlug order ${code}`,
      };
    };
    const known = said.customer;
    const made = await from
      .link(kit.secrets.name("link", key), link(known && { display_name: known.name, email_address: known.email, phone_number: known.phone }))
      .catch((e) => {
        // Square is stricter about contact details than a chat, or wants a name: once more with nothing but that.
        if (!(e instanceof Refused) || e.codes.includes("IDEMPOTENCY_KEY_REUSED")) throw e;
        return from.link(kit.secrets.name("link", key, "name"), link({ display_name: known?.name ?? title }));
      })
      .catch((e) => {
        if (!(e instanceof Refused)) throw e;
        // No customer's address was sent this time: it is about the shop's, and stays so whatever anybody orders.
        if (e.codes.includes(NOT_LINKED)) throw new AdapterError("unavailable", "This shop cannot take payments here yet: it first has to link its Weebly account with its Square account. Please order from the shop itself.");
        throw new AdapterError("unavailable", "Square did not take this order; ask for a new price.");
      });

    const signed = (m: Money | undefined) => m?.amount === total && m.currency === currency;
    if (!signed(made.order.total_money) || !signed(made.order.net_amount_due_money ?? made.order.total_money)) {
      await from.unlink(made.id);
      throw new AdapterError("unavailable", "The shop's prices changed since; ask for a new price.");
    }
    const to = publicHttps(made.url, 255);
    if (!to || !PAYMENT_PAGES.includes(to.hostname)) throw new AdapterError("upstream_unavailable", "Square's payment page was not one of its own addresses.");
    const { when } = basket.fulfilment;
    const until = shop.payableUntil(conn, held, when, Date.parse(String(offer.valid_until)));
    const ref = { order: made.order.id!, link: made.id, until };
    const url = kit.links.mint(conn, to.toString(), until);
    const { place: p } = held;
    await Promise.all([
      waitFor(conn, ref),
      save(follow, { conn, ref, code, pay: url, asap: when === "asap", ready: held.at, names, shop: { name: nameOf(p), address: addressLine(p), phone: phoneOf(p), zone: p.timezone!, country: countryOf(p) } }),
    ]);
    // The shop may have disconnected in this moment, on another machine. Then nobody is given the address of this page.
    if (await kit.revoked(conn.id, { fresh: true })) throw new AdapterError("unauthorized", CONNECT_AGAIN);
    return { state: "redirect", url, ...idOf(conn, ref) };
  }

  const idOf = (conn: Conn<Connection>, r: Ref): { id?: string } => {
    try {
      return { id: kit.refs.mint(conn, "order", [r.order, r.link, r.until]) };
    } catch {
      // Longer than an id may be: the customer pays all the same, and nobody is told how it goes on.
      return {};
    }
  };
  function refOf(conn: Conn<Connection>, id: string): Ref {
    const parts = kit.refs.open(conn, "order", id);
    if (!parts) throw unknownOrder();
    return { order: parts[0], link: parts[1], until: Number(parts[2]) };
  }

  async function state(conn: Conn<Connection>, id: string) {
    const o = await current(shop.square(conn), refOf(conn, id));
    if (!o) throw unknownOrder();
    const updated = Date.parse(o.updated_at ?? "");
    return json(200, { id, state: stateOf(o), updated_at: Number.isNaN(updated) ? undefined : isoSeconds(updated) });
  }

  async function cancel(conn: Conn<Connection>, id: string) {
    const o = await current(shop.square(conn, WRITE_MS), { ...refOf(conn, id), until: 0 });
    if (!o) throw unknownOrder();
    const is = stateOf(o);
    if (is === "held") throw new AdapterError("upstream_unavailable", "Square did not close the payment page; try again shortly.");
    if (is !== "released") throw new AdapterError("unavailable", "This order has been paid for: only the shop can cancel it and give the money back.");
    return json(200, { id, state: is });
  }

  return { quote, order, state, cancel, page, closeOver, closeAll };
}
