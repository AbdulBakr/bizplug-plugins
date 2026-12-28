/**
 * What a shop allowed at Square, for as long as it is connected. The refresh token travels sealed inside the connection
 * token; the access token made from it is kept here, sealed in the store, and replaced every week as Square advises
 * (https://developer.squareup.com/docs/oauth-api/best-practices). One that was replaced is forgotten: at Square it ends
 * by itself, 30 days after it was given.
 */
import { AdapterError, type Conn, type Kit } from "../../../kit/src/index.ts";
import type { Config } from "./config.ts";
import type { Connection } from "./shop.ts";
import { CONNECT_AGAIN, renew, revoke, type Access } from "./square.ts";

const WEEK = 7 * 86_400_000;
const MAX_HELD = 5_000;
/** So many plug-ins of one Square account are told apart; it only matters for who is the last to leave. */
const SEATS = 10;

export function createAccess(cfg: Config, kit: Kit<Connection>) {
  const { now, store } = kit;
  const held = new Map<string, Access>();
  const renewing = new Map<string, Promise<Access>>();

  function hold(id: string, a: Access) {
    if (held.size >= MAX_HELD) held.delete(held.keys().next().value!);
    held.set(id, a);
  }
  async function keep(id: string, a: Access) {
    hold(id, a);
    // The store only saves a renewal after a restart: without it the token is still good.
    await kit.secrets.set(`access:${id}`, JSON.stringify(a), Math.max(1, a.until - now())).catch(() => undefined);
  }
  async function stored(id: string): Promise<Access | null> {
    try {
      const a = JSON.parse((await kit.secrets.get(`access:${id}`)) ?? "null") as Access | null;
      if (a) hold(id, a);
      return a;
    } catch {
      return null;
    }
  }

  /** Whatever Square answers: one that stopped working before is as good. */
  const end = (token: string) => revoke(cfg.square, kit.fetch, { token }).catch(() => undefined);

  /** Asks the store, and not what this machine remembers: the shop may have left a moment ago, on another one. */
  const left = (conn: Conn<Connection>) => kit.revoked(conn.id, { fresh: true }).catch(() => false);

  /**
   * A new token from Square, one for all who ask at the same moment. A shop that left gets none, unless it is `leaving`:
   * then one of its own, because one that others wait for ends when it arrives.
   */
  async function renewed(conn: Conn<Connection>, leaving: boolean): Promise<Access> {
    if (!leaving && (await left(conn))) throw new AdapterError("unauthorized", CONNECT_AGAIN);
    const who = leaving ? `${conn.id} leaving` : conn.id;
    let work = renewing.get(who);
    if (!work) {
      work = renew(cfg.square, kit.fetch, now(), conn.refresh).then(async (fresh) => {
        // After a disconnect nothing is put back in the store: `leave` ends what is remembered here, and anything else ends now.
        if (!(await left(conn))) await keep(conn.id, fresh);
        else if (leaving) hold(conn.id, fresh);
        else void end(fresh.token);
        return fresh;
      });
      renewing.set(who, work);
      void work.catch(() => undefined).finally(() => renewing.delete(who));
    }
    return work;
  }

  /** The shop's access token. `refused`: the one Square just turned down. `leaving`: for what is to be done before it is gone. */
  async function token(conn: Conn<Connection>, refused: string | undefined, leaving: boolean): Promise<string> {
    const good = (a: Access | null | undefined): a is Access => Boolean(a) && a!.token !== refused && a!.until > now();
    const old = (a: Access) => now() - a.since > WEEK;
    let a: Access | null | undefined = held.get(conn.id);
    // Another machine may have renewed it already.
    if (!good(a) || old(a)) a = (await stored(conn.id)) ?? a;
    if (!good(a)) return (await renewed(conn, leaving)).token;
    // It works for another three weeks: nobody waits for the next one, or is told when there is none yet.
    if (old(a)) void renewed(conn, false).catch(() => undefined);
    return a.token;
  }

  // Square knows one permission per shop and application, not one per plug-in. So that the last plug-in to disconnect
  // can end it for good, and no earlier one ends it for the others, each takes a seat.
  const seat = (merchant: string, n: number | string) => `seat:${merchant}:${n}`;
  async function takeSeat(merchant: string, id: string, ms: number): Promise<number> {
    for (let n = 0; n < SEATS; n++) if (await store.add(seat(merchant, n), id, ms)) return n;
    // Nobody can tell any more who is last: from now on nobody is.
    await store.set(seat(merchant, "full"), "1");
    return -1;
  }
  const keepSeat = (conn: Conn<Connection>) => (conn.seat < 0 ? undefined : store.set(seat(conn.merchant, conn.seat), conn.id));

  /** After a disconnect: the last plug-in takes the application out of the shop's Square account, any other ends its own access. */
  async function leave(conn: Conn<Connection>): Promise<void> {
    const seats = await Promise.all([...Array(SEATS).keys(), "full"].map((n) => store.get(seat(conn.merchant, n))));
    const last = seats[conn.seat] === conn.id && seats.every((v, n) => v === null || n === conn.seat);
    if (seats[conn.seat] === conn.id) await store.delete(seat(conn.merchant, conn.seat));
    // Another machine may have made a newer one than this one remembers.
    const known = [held.get(conn.id), await stored(conn.id)].flatMap((a) => a?.token ?? []);
    held.delete(conn.id);
    await store.delete(`access:${conn.id}`);
    if (last) await revoke(cfg.square, kit.fetch, { merchant: conn.merchant });
    else await Promise.all([...new Set(known)].map(end));
  }

  return { token, keep, takeSeat, keepSeat, leave };
}
