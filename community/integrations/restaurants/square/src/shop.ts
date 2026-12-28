/** A connected shop as it is now: its location and hours, and whether a basket can be had from it, and when. */
import { AdapterError, isOpen, parseHours, type Basket, type Conn, type Hours, type Kit } from "../../../kit/src/index.ts";
import type { createAccess } from "./access.ts";
import { read } from "./catalog.ts";
import type { Config } from "./config.ts";
import { hoursOf } from "./hours.ts";
import type { At, Section } from "./menu.ts";
import { whyNot } from "./place.ts";
import { checkBasket, isServed, type Pick, type Problem } from "./price.ts";
import { client, type Place, type Square } from "./square.ts";

/** What a connection token carries, sealed. */
export type Connection = {
  /** The shop's Square account, the token its access is renewed with, and its seat (access.ts). */
  merchant: string;
  refresh: string;
  seat: number;
  location: string;
  /** Minutes the shop needs to prepare an order. */
  lead: number;
  /** Pickup hours the shop typed, the way the kit reads them; when empty, its opening hours in Square count. */
  hours: string;
  /** Parts of the menu whose tick the shop changed, by category id: taken off, or put on though hidden on its own site. */
  hide: string[];
  show: string[];
  /** Whether to offer what Square marks as alcoholic, and to have Square's payment page ask for a tip. */
  alcohol: boolean;
  tips: boolean;
};
/** A basket that can be had: where, when it is ready, and its lines as the menu has them. */
export type Held = { place: Place; at: number; picks: Pick[] };

/** An answer to a question ends before the kit's own limit (7.5 seconds), which is before BizPlug's. */
const READ_MS = 7_000;
const MIN = 60_000;
/** Paying takes a moment: a payment page is open at least this long, */
const PAY_MIN = 5 * MIN;
/** this much longer than the price could be ordered at, */
const PAY_MORE = 15 * MIN;
/** and at most this long. */
const PAY_MAX = 24 * 60 * MIN;

export function createShop(cfg: Config, kit: Kit<Connection>, access: ReturnType<typeof createAccess>) {
  const { now } = kit;
  const square = (conn: Conn<Connection>, ms = READ_MS, leaving = false): Square => client(cfg.square, kit.fetch, (refused) => access.token(conn, refused, leaving), ms);

  /** The connected location, when it can still take orders. */
  async function placeOf(conn: Conn<Connection>, from = square(conn)): Promise<Place> {
    const p = await from.location(conn.location);
    const why = p ? whyNot(p) : "Square does not have it any more";
    if (why) throw new AdapterError("unauthorized", `The connected location cannot take orders (${why}): connect Square again and choose another.`);
    return p!;
  }
  const hoursAt = (conn: Connection, p: Place): Hours => (conn.hours ? parseHours(conn.hours) : hoursOf(p.business_hours?.periods)) ?? {};
  // What the shop does later in Square counts: a new part of the menu is offered, one it hides on its own site is not.
  const offered = (conn: Connection) => (part: Section) => (part.online ? !conn.hide.includes(part.id) : conn.show.includes(part.id));
  const atOf = (conn: Connection, p: Place): At => ({ place: conn.location, currency: p.currency!, now: now(), offered: offered(conn), alcohol: conn.alcohol });

  /**
   * When an order made at `from` is ready, or why it cannot be had then. "As soon as possible" is after the shop's
   * minutes to prepare, and only while it is open: nobody starts on an order that comes in at night.
   */
  function readyAt(conn: Connection, p: Place, when: string, from = now()): { at: number } | { reason: "too_soon" | "closed" } {
    const earliest = from + conn.lead * MIN;
    const at = when === "asap" ? earliest : Date.parse(when);
    if (at < earliest) return { reason: "too_soon" };
    const hours = hoursAt(conn, p);
    const open = (ms: number) => isOpen(hours, ms, p.timezone!);
    return open(at) && (when !== "asap" || open(from)) ? { at } : { reason: "closed" };
  }

  /** The basket against the shop's hours, the catalog and the stock as they are now. */
  async function check(conn: Conn<Connection>, basket: Basket, from = square(conn)): Promise<Held | { problems: Problem[] }> {
    // Asked together: a chat waits for this.
    const [place, shelf] = await Promise.all([placeOf(conn, from), from.objects([...new Set(basket.items.map((l) => l.item))], true)]);
    const time = readyAt(conn, place, basket.fulfilment.when);
    if ("reason" in time) return { problems: [time] };
    const { dishes } = await read(from, atOf(conn, place), shelf);
    const held = checkBasket(basket, dishes, { time: time.at, zone: place.timezone! });
    return "problems" in held ? held : { place, at: time.at, picks: held.picks };
  }

  /**
   * Until when an order may be paid for: a chosen time, until the kitchen has to start on it; "as soon as possible",
   * for as long as it could still be made, closing time and the hours its dishes are served included.
   */
  function payableUntil(conn: Connection, { place, picks }: Held, when: string, validUntil: number): number {
    const least = now() + PAY_MIN;
    if (when !== "asap") return Math.max(least, Math.min(Date.parse(when) - conn.lead * MIN, now() + PAY_MAX));
    const possible = (ms: number) => {
      const time = readyAt(conn, place, when, ms);
      return "at" in time && picks.every((p) => isServed(p.dish, time.at, place.timezone!));
    };
    let until = validUntil + PAY_MORE;
    while (until > least && !possible(until)) until -= MIN;
    return Math.max(least, until);
  }

  return { square, placeOf, hoursAt, atOf, check, payableUntil };
}
export type Shop = ReturnType<typeof createShop>;
