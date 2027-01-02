/** The order/1 adapter for Square (DRAFT contract: ../../../kit/contracts/order-1.md). */
import { MENU_ID, bad, cap, createKit, createOrderApp, json, type AdapterModule, type Conn, type Env, type FetchLike, type Handler, type Kv } from "../../../kit/src/index.ts";
import { createAccess } from "./access.ts";
import { search, wholeMenu } from "./catalog.ts";
import { loadConfig, type Config } from "./config.ts";
import { createConnect } from "./connect.ts";
import { listed } from "./hours.ts";
import { menuOf } from "./menu.ts";
import { METHODS, createOrders } from "./orders.ts";
import { address, fullName, nameOf, phoneOf, websiteOf } from "./place.ts";
import { createShop, type Connection } from "./shop.ts";

export type Deps = { store?: Kv; fetch?: FetchLike; now?: () => number };

export function createSquare(env: Env, deps: Deps = {}): { handle: Handler; cfg: Config; contract: string } {
  const cfg = loadConfig(env);
  const kit = createKit<Connection>(cfg, deps);
  if (!cfg.local && !kit.store.durable) throw new Error("Payment pages nobody paid at must still be closed after a restart, and Square never closes them: set STORE_URL=file:./data/adapters.db for one machine, or a redis or mongodb address for several (README: Deploy)");
  const access = createAccess(cfg, kit);
  const shop = createShop(cfg, kit, access);
  const orders = createOrders(kit, shop, cfg.name);
  const { pages: connecting, connectToken } = createConnect({ cfg, kit, access });
  const pages = async (req: Request, url: URL, path: string) => (await connecting(req, url, path)) ?? orders.page(req, path);

  async function status(conn: Conn<Connection>) {
    return json(200, { ok: true, label: cap(`Square: ${fullName(await shop.placeOf(conn))}`, 120), billing: { state: "free" } });
  }

  async function location(conn: Conn<Connection>) {
    const p = await shop.placeOf(conn);
    return json(200, {
      id: p.id,
      name: nameOf(p),
      currency: p.currency,
      timezone: p.timezone,
      address: address(p),
      phone: phoneOf(p) || undefined,
      website: websiteOf(p) || undefined,
      hours: listed(shop.hoursAt(conn, p)),
      fulfilment: ["pickup"],
      methods: METHODS,
      lead_minutes: conn.lead,
    });
  }

  async function menu(conn: Conn<Connection>, url: URL) {
    const words = (url.searchParams.get("q") ?? "").trim();
    const category = url.searchParams.get("category") ?? "";
    if (words.length > 100) throw bad("q is at most 100 characters.");
    if (category && !MENU_ID.test(category)) throw bad("category must be an id from /v1/menu.");
    const from = shop.square(conn);
    const at = shop.atOf(conn, await shop.placeOf(conn, from));
    const m = words || category ? await search(from, at, { words, category }) : await wholeMenu(from, at);
    return json(200, menuOf(m.dishes, at.currency, m.more));
  }

  /** Whoever asks this shop for anything also has the pages closed whose time is over: unpaid.ts. */
  const asked = <A extends unknown[]>(answer: (conn: Conn<Connection>, ...what: A) => Promise<Response>) => (conn: Conn<Connection>, ...what: A) => {
    void orders.closeOver(conn);
    return answer(conn, ...what);
  };

  async function disconnected(conn: Conn<Connection>) {
    // While Square still listens to this connection.
    await orders.closeAll(conn);
    await access.leave(conn).catch(() => undefined);
  }

  const handle = createOrderApp<Connection>(kit, {
    ...{ connectToken, disconnected, pages },
    ...{ status: asked(status), location: asked(location), menu: asked(menu), quote: asked(orders.quote), order: asked(orders.order) },
    ...{ orderState: orders.state, cancel: orders.cancel },
  });
  return { handle, cfg, contract: "order/1" };
}

/** The adapter as a server runs it, alone or beside others (the kit's server.ts). */
export const adapter: AdapterModule = { id: "square", needs: { env: ["SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET"], durableStore: true }, create: (env, deps) => createSquare(env, deps) };
