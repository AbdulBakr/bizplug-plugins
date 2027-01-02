/**
 * Payment pages nobody paid at (README: The order). Square never closes one by itself, so each is closed here when its
 * time is over, and nobody pays at midnight for a coffee "as soon as possible": by a timer while the adapter runs; after
 * a restart, with the next thing anybody asks this shop for; and all of them when the shop disconnects, because after
 * that nobody can.
 */
import { AdapterError, getJson, setJson, type Conn, type Kit } from "../../../kit/src/index.ts";
import type { Connection, Shop } from "./shop.ts";
import type { Order, Square } from "./square.ts";
import { isUnpaid, type Ref } from "./state.ts";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Pages remembered at once, per connection, and for how long; and how many are closed at a time. */
const MAX_UNPAID = 200;
const WEEK = 7 * DAY;
const AT_ONCE = 10;
/** What Square did not close is tried again after this long, for a day. */
const AGAIN = 5 * MIN;
const TRIES = DAY / AGAIN;
/** A disconnect waits this long for the pages: together with what follows, less than BizPlug waits for it. */
const LEAVE_MS = 12_000;

/** A page to close, and how often that did not work. */
type Open = Ref & { tries?: number };
/** How closing some went: all of them, not all of them, or the shop took its access back and Square closes none. */
type Closed = "all" | "some" | "refused";

export function createUnpaid(kit: Kit<Connection>, shop: Shop) {
  const { now, store } = kit;
  const key = (conn: Conn<Connection>) => `unpaid:${conn.id}`;
  const waiting = async (conn: Conn<Connection>) => (await getJson<Open[]>(store, key(conn))) ?? [];
  /** Pages being closed at this moment, and shops for which Square is asked again later: neither is done twice. */
  const closing = new Set<string>();
  const resting = new Set<string>();

  /** One change of a shop's list at a time, on however many machines: a page that is not on it is forgotten. */
  async function change(conn: Conn<Connection>, next: (all: Open[]) => Open[]): Promise<void> {
    const lock = `${key(conn)}:changing`;
    let mine = await store.add(lock, "1", 5_000);
    // Two seconds at most, then without: a customer waits for this.
    for (let i = 0; i < 100 && !mine; i++) {
      await new Promise((r) => setTimeout(r, 20));
      mine = await store.add(lock, "1", 5_000);
    }
    try {
      await setJson(store, key(conn), next(await waiting(conn)).slice(-MAX_UNPAID), WEEK);
    } finally {
      if (mine) await store.delete(lock);
    }
  }

  /** The order as it is now. One that was not paid by `until` is closed first: still unpaid here means Square did not. */
  async function current(from: Square, r: Ref): Promise<Order | null> {
    const o = await from.order(r.order);
    if (!o || !isUnpaid(o) || r.until > now()) return o;
    if (await from.unlink(r.link)) return { ...o, state: "CANCELED" };
    // It was paid in this very moment, or a card was refused there before, or the page was gone and its order was not. As
    // long as the order is open, the page still takes a card: it is cancelled itself, which Square does only to the order
    // as it is just now. Twice, for a card that is refused in between.
    for (let i = 0; i < 2; i++) {
      const then = await from.order(r.order);
      if (!then || !isUnpaid(then)) return then;
      const cancelled = await from.cancel(then);
      if (cancelled) return cancelled;
    }
    return from.order(r.order);
  }

  /** Closes these, unless they are paid. What Square did not close stays on the list. */
  async function close(conn: Conn<Connection>, from: Square, pages: Open[]): Promise<Closed> {
    const done = new Set<string>();
    const failed = new Set<string>();
    let refused = false;
    for (let i = 0; i < pages.length && !refused; i += AT_ONCE) {
      const few = pages.slice(i, i + AT_ONCE);
      const answers = await Promise.allSettled(few.map((r) => current(from, { ...r, until: 0 })));
      answers.forEach((a, n) => {
        const { link, tries = 0 } = few[n];
        const over = a.status === "fulfilled" && !(a.value && isUnpaid(a.value));
        if (over || tries + 1 >= TRIES) done.add(link);
        // The access is the shop's, not the page's: what is said about one of them holds for all.
        else if (a.status === "rejected" && a.reason instanceof AdapterError && a.reason.code === "unauthorized") refused = true;
        else failed.add(link);
      });
    }
    if (done.size || failed.size) await change(conn, (all) => all.filter((r) => !done.has(r.link)).map((r) => (failed.has(r.link) ? { ...r, tries: (r.tries ?? 0) + 1 } : r)));
    return refused ? "refused" : failed.size ? "some" : "all";
  }

  /** Closes what is over. Nobody waits for it, and nobody hears of it when it fails. */
  async function closeOver(conn: Conn<Connection>): Promise<void> {
    if (resting.has(conn.id)) return;
    let over: Open[] = [];
    try {
      over = (await waiting(conn)).filter((r) => r.until <= now() && !closing.has(r.link));
      for (const r of over) closing.add(r.link);
      // After a disconnect nothing is asked of Square in the shop's name any more.
      if (!over.length || (await kit.revoked(conn.id))) return;
      const closed = await close(conn, shop.square(conn), over);
      if (closed !== "all") rest(conn, closed === "some");
    } catch {
      rest(conn);
    } finally {
      for (const r of over) closing.delete(r.link);
    }
  }
  const later = (ms: number, work: () => void) => void setTimeout(work, ms).unref();
  /**
   * Leaves Square alone for a while: one attempt for a shop every five minutes, however many customers come by.
   * `again`: the next one comes by itself, and not only with the next customer.
   */
  function rest(conn: Conn<Connection>, again = true) {
    if (resting.has(conn.id)) return;
    resting.add(conn.id);
    later(AGAIN, () => {
      resting.delete(conn.id);
      if (again) void closeOver(conn);
    });
  }

  /** From now on this page is closed when its time is over, also when the adapter starts anew before that. */
  async function waitFor(conn: Conn<Connection>, r: Ref): Promise<void> {
    await change(conn, (all) => [...all.filter((x) => x.link !== r.link), r]);
    later(r.until - now() + 1_000, () => void closeOver(conn));
  }

  /** Everything still open, before the shop's access ends: what fails is tried once more, because later nobody can. Whatever fails then, the shop leaves. */
  async function closeAll(conn: Conn<Connection>): Promise<void> {
    try {
      const from = shop.square(conn, LEAVE_MS, true);
      if ((await close(conn, from, await waiting(conn))) === "some") await close(conn, from, await waiting(conn));
      await store.delete(key(conn));
    } catch {
      // The store is away: nothing is asked of Square for this shop any more, and the list ends by itself.
    }
  }

  return { current, waitFor, closeOver, closeAll };
}
