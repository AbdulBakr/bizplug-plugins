/**
 * Connecting (stay/1 §10, redirect). BizPlug sends the shop's browser here with a signed state, and gets it back with a
 * one-time code; in between:
 *
 *   /connect          straight on to Square, where the owner signs in and allows what the adapter uses
 *   /connect/square   the same once more, after a Deny or a sign-in that took too long
 *   /oauth/callback   back from Square: its code is exchanged for the shop's access
 *   /connect/check    which location, when there are several; then what customers will see, order and pay
 *   /connect/finish   the connection is made and the browser goes back to BizPlug
 *
 * An attempt belongs to the browser that began it (a cookie only it has), lasts as long as BizPlug's state (15 minutes)
 * and is kept sealed in the store. Of the shop nothing is kept: the check page reads Square again each time.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { AdapterError, b64u, bad, cap, json, type Conn, type Kit } from "../../../kit/src/index.ts";
import type { createAccess } from "./access.ts";
import { wholeMenu, type Menu } from "./catalog.ts";
import type { Config } from "./config.ts";
import { hoursOf, typedHours, written } from "./hours.ts";
import type { Section } from "./menu.ts";
import { checkPage, choosePage, hoursExample, html, noticePage, partsOf, unforeseen, unseen, type Form, type Mistake } from "./pages.ts";
import { fullName, whyNot } from "./place.ts";
import type { Connection } from "./shop.ts";
import { client, exchange, signInUrl, type Grant, type Place } from "./square.ts";

const COOKIE = "bizplug_square";
const CODE_MS = 10 * 60_000;
const ATTEMPT_ID = /^[A-Za-z0-9_-]{16,64}$/;
/** The longest a kitchen may take to prepare an order: a day. */
const MAX_LEAD = 1440;
const PORTAL = "Start again from Integrations in your BizPlug portal.";
const OVER = `This connection attempt has expired or was already used. ${PORTAL}`;

type Attempt = {
  browserHash: string;
  state: string;
  returnUrl: string;
  expiresAt: number;
  /** One trip to Square: what only its return knows. */
  trip?: string;
  /** What came back, the id its connection will have, and its seat (access.ts). */
  grant?: Grant & { id: string; seat: number };
};
type Handover = { conn: Conn<Connection>; label: string; stateHash: string; access: Grant["access"] };
type Again = { href: string; label: string };

const sha256 = (s: string) => createHash("sha256").update(s).digest("base64url");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const go = (to: string, headers: Record<string, string> = {}) => new Response(null, { status: 302, headers: { location: to, "cache-control": "no-store", "referrer-policy": "no-referrer", ...headers } });

/** An answer from Square a page waits for ends before a browser gives up. */
const PAGE_MS = 15_000;

export function createConnect({ cfg, kit, access }: { cfg: Config; kit: Kit<Connection>; access: ReturnType<typeof createAccess> }) {
  const { now } = kit;
  const basePath = cfg.baseUrl.pathname.replace(/\/$/, "");
  const formsTo = [new URL(cfg.bizplugIssuer).origin];

  const kept = async <V>(key: string) => JSON.parse((await kit.secrets.get(key)) ?? "null") as V | null;
  const keep = (id: string, a: Attempt) => kit.secrets.set(`attempt:${id}`, JSON.stringify(a), Math.max(1, a.expiresAt - now()));
  const cookie = (id: string, value: string, seconds: number) => `${COOKIE}_${id}=${value}; Max-Age=${seconds}; Path=${basePath || "/"}; HttpOnly; Secure; SameSite=Lax`;
  const link = (path: string, query: Record<string, string>) => `${kit.base}${path}?${new URLSearchParams(query)}`;
  const notice = (status: number, message: string, again?: Again, more: string[] = []) => html({ status, title: "Connect Square", body: noticePage(message, again, more) });
  const signIn = (attempt: string, label = "Go back to Square"): Again => ({ href: link("/connect/square", { attempt }), label });

  /** The attempt a page is opened for, when this browser began it. The store forgets it when its time is over. */
  async function attemptOf(req: Request, id: string): Promise<Attempt | null> {
    if (!ATTEMPT_ID.test(id)) return null;
    const secret = new RegExp(`(?:^|;\\s*)${COOKIE}_${id}=([A-Za-z0-9_-]{16,128})(?:;|$)`).exec(req.headers.get("cookie") ?? "")?.[1] ?? "";
    const a = await kept<Attempt>(`attempt:${id}`);
    return a && same(sha256(secret), a.browserHash) ? a : null;
  }

  /** On to Square's sign-in: every trip has a name of its own, and only its return is taken. */
  async function toSquare(id: string, a: Attempt, headers?: Record<string, string>) {
    const trip = b64u(randomBytes(12));
    await keep(id, { ...a, trip });
    return go(signInUrl(cfg.square, `${id}.${trip}`), headers);
  }

  /** BizPlug sent the shop's browser here. */
  async function start(_: Request, url: URL) {
    const state = url.searchParams.get("state") ?? "";
    const returnUrl = url.searchParams.get("return_url") ?? "";
    const invalid = `This connection link is not valid, has expired or was already opened. ${PORTAL}`;
    const checked = await kit.signatures.connectState(state, returnUrl);
    if (!checked) return notice(400, invalid);
    if (!cfg.square.id || !cfg.square.secret) return notice(503, "This adapter has no Square application yet: set SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET (README: Deploy).");
    const life = checked.expiresAt - now();
    if (!(await kit.store.add(`state:${sha256(state)}`, "1", life))) return notice(400, invalid);
    const id = b64u(randomBytes(24));
    const secret = b64u(randomBytes(24));
    return toSquare(id, { browserHash: sha256(secret), state, returnUrl, expiresAt: checked.expiresAt }, { "set-cookie": cookie(id, secret, Math.ceil(life / 1000)) });
  }

  async function onceMore(req: Request, url: URL) {
    const id = url.searchParams.get("attempt") ?? "";
    const a = await attemptOf(req, id);
    return a ? toSquare(id, a) : notice(400, OVER);
  }

  /** A step that asks Square: when it does not answer, a page says so, with a way on. */
  async function asking(id: string, again: Again, work: () => Promise<Response>) {
    try {
      return await work();
    } catch (e) {
      if (!(e instanceof AdapterError)) throw e;
      return e.code === "unauthorized" ? notice(400, "Square no longer gives access to this account.", signIn(id)) : notice(503, e.message, again);
    }
  }

  /** Back from Square. */
  async function callback(req: Request, url: URL) {
    const q = url.searchParams;
    const [id, trip] = (q.get("state") ?? "").split(".");
    if (!trip) return notice(400, "To connect Square to your plug-in, begin at Integrations in your BizPlug portal.");
    const a = await attemptOf(req, id);
    if (!a?.trip || !same(a.trip, trip) || !(await kit.store.add(`returned:${id}.${trip}`, "1", a.expiresAt - now()))) return notice(400, OVER);
    const code = q.get("code");
    if (!code) return notice(400, "Square did not give access, so nothing was connected.", signIn(id));
    return asking(id, signIn(id), async () => {
      const grant = await exchange(cfg.square, kit.fetch, now(), code);
      if (!grant) return notice(400, "The sign-in at Square took too long. Sign in once more.", signIn(id));
      const conn = kit.tokens.newId();
      const seat = await access.takeSeat(grant.merchant, conn, a.expiresAt - now() + CODE_MS);
      await keep(id, { ...a, grant: { ...grant, id: conn, seat } });
      // At an address of its own, so that the page can be opened again.
      return go(link("/connect/check", { attempt: id }));
    });
  }

  /** What the shop filled in, or the usual. */
  function formOf(q: URLSearchParams): Form {
    const text = (name: string, usual: string) => (q.get(name) ?? usual).trim();
    // An unticked box is not sent: `seen` tells a form from a first look.
    return { lead: text("lead", "15"), hours: text("hours", ""), read: text("read", ""), parts: q.has("seen") ? q.getAll("cat") : null, alcohol: q.has("alcohol"), tips: q.has("tips") };
  }

  type Look = { places: Place[]; usable: Place[]; place: Place | null; menu: Menu | null };
  /** The shop's locations as Square has them now, and the one chosen, with all it sells. */
  async function look(a: Attempt, chosen: string | null): Promise<Look> {
    const square = client(cfg.square, kit.fetch, async () => a.grant!.access.token, PAGE_MS);
    const places = await square.locations();
    const usable = places.filter((p) => !whyNot(p));
    const place = (chosen === null ? (usable.length === 1 ? usable[0] : null) : usable.find((p) => p.id === chosen)) ?? null;
    const menu = place && (await wholeMenu(square, { place: place.id!, currency: place.currency!, now: now(), offered: () => true, alcohol: true }, true));
    return { places, usable, place, menu };
  }
  const names = (l: Look) => l.places.filter((p) => whyNot(p)).map((p) => `${fullName(p)}: ${whyNot(p)}`);

  /** The check page as it was, with everything filled in. */
  const checkAgain = (url: URL): Again => ({ href: `${kit.base}/connect/check?${url.searchParams}`, label: "Try again" });

  const page = (id: string, l: Look, form: Form, errors: Mistake[] = []) =>
    html({
      status: errors.length ? 400 : 200,
      formsTo,
      ...checkPage({ action: `${basePath}/connect/finish`, attempt: id, place: l.place!, menu: l.menu!, form, errors, again: link("/connect/check", { attempt: id, location: l.place!.id! }), ...(l.usable.length > 1 ? { others: link("/connect/check", { attempt: id }) } : {}) }),
    });

  async function check(req: Request, url: URL) {
    const id = url.searchParams.get("attempt") ?? "";
    const a = await attemptOf(req, id);
    if (!a?.grant) return notice(400, OVER);
    return asking(id, checkAgain(url), async () => {
      const l = await look(a, url.searchParams.get("location"));
      if (!l.usable.length) return notice(400, "None of your locations can take orders with payment through Square yet.", signIn(id, "Sign in with another Square account"), names(l));
      if (!l.place) return html({ title: "Choose a location", body: choosePage(l.usable.map((p) => ({ place: p, href: link("/connect/check", { attempt: id, location: p.id! }) })), names(l)) });
      return page(id, l, formOf(url.searchParams));
    });
  }

  /** The connection these choices make, or what is wrong with them: nothing, when there is only something to look at. `ticked`: the ids of the parts of the menu to offer. */
  function connectionOf(a: Attempt, place: Place, menu: Menu, form: Form, ticked: string[]): { conn: Conn<Connection> } | { errors: Mistake[] } {
    const errors: Mistake[] = [];
    const wrong = (at: Mistake["at"], text: string) => void errors.push({ at, text });
    const on = (p: Section) => ticked.includes(p.id);
    const parts = partsOf(menu.dishes).map((p) => p.part);
    if (!parts.some(on)) wrong("menu", "Tick at least one part of your menu.");
    // Only what differs from the shop's own site is kept, so that later changes in Square count.
    const hide = parts.filter((p) => p.online && !on(p)).map((p) => p.id);
    const show = parts.filter((p) => !p.online && on(p)).map((p) => p.id);
    const typed = typedHours(form.hours);
    if (form.hours && !typed) wrong("hours", `Those pickup hours cannot be read. Write them like this: ${hoursExample(place)}`);
    else if (!typed && !hoursOf(place.business_hours?.periods)) wrong("hours", "This location has no opening hours in Square. Fill in its pickup hours below, or set the hours in Square and open this page again: customers pay before you see their order, so it must be for a time you are there.");
    if (!/^\d{1,4}$/.test(form.lead) || Number(form.lead) < 1 || Number(form.lead) > MAX_LEAD) wrong("lead", `The minutes to prepare an order are a whole number from 1 to ${MAX_LEAD}.`);
    if (errors.length || unseen(form)) return { errors };
    const { id, merchant, refresh, seat } = a.grant!;
    const { alcohol, tips } = form;
    const conn: Conn<Connection> = { id, merchant, refresh, seat, location: place.id!, lead: Number(form.lead), hours: typed ? written(typed) : "", hide, show, alcohol, tips };
    try {
      kit.tokens.issue(conn);
    } catch {
      wrong("menu", "That leaves out more parts of your menu than a connection can hold. Hide some of them in Square, for your own site, and open this page again: hidden parts come without a tick.");
      return { errors };
    }
    return { conn };
  }

  async function finish(req: Request, url: URL) {
    const id = url.searchParams.get("attempt") ?? "";
    const a = await attemptOf(req, id);
    if (!a?.grant) return notice(400, OVER);
    return asking(id, checkAgain(url), async () => {
      const l = await look(a, url.searchParams.get("location"));
      const form = formOf(url.searchParams);
      // Nothing is connected that nobody has seen.
      if (!l.place || !form.parts) return go(checkAgain(url).href);
      const made = connectionOf(a, l.place, l.menu!, form, form.parts);
      if ("errors" in made) return page(id, l, form, made.errors);
      if (!(await kit.store.add(`finished:${id}`, "1", a.expiresAt - now()))) return notice(400, OVER);
      await kit.store.delete(`attempt:${id}`);
      const code = b64u(randomBytes(32));
      const handover: Handover = { conn: made.conn, label: `Square: ${fullName(l.place)}`, stateHash: sha256(a.state), access: a.grant!.access };
      await kit.secrets.set(`code:${sha256(code)}`, JSON.stringify(handover), CODE_MS);
      const back = new URL(a.returnUrl);
      back.searchParams.set("state", a.state);
      back.searchParams.set("code", code);
      return go(back.toString(), { "set-cookie": cookie(id, "", 0) });
    });
  }

  /** BizPlug exchanges our one-time code for the connection token. */
  async function connectToken(body: Record<string, unknown>) {
    const { code, state } = body;
    if (typeof code !== "string" || !code || code.length > 512 || typeof state !== "string" || !state) throw bad("code and state are required.");
    const name = sha256(code);
    const h = await kept<Handover>(`code:${name}`);
    if (!h || !(await kit.store.add(`exchanged:${name}`, "1", CODE_MS))) throw bad("The code is unknown, used or expired; connect again.");
    await kit.store.delete(`code:${name}`);
    if (!same(sha256(state), h.stateHash)) throw bad("The code is unknown, used or expired; connect again.");
    await access.keepSeat(h.conn);
    await access.keep(h.conn.id, h.access);
    return json(200, { connection_token: kit.tokens.issue(h.conn), label: cap(h.label, 120) });
  }

  const steps = new Map(Object.entries({ "/connect": start, "/connect/square": onceMore, "/oauth/callback": callback, "/connect/check": check, "/connect/finish": finish }));
  async function pages(req: Request, url: URL, path: string): Promise<Response | null> {
    try {
      return (await steps.get(path)?.(req, url)) ?? null;
    } catch (e) {
      // The adapter's own store is away, most likely. A person gets a page all the same, with a way on.
      unforeseen(cfg.name, e);
      return notice(503, "This did not work just now. Try again in a moment.", { href: url.href, label: "Try again" });
    }
  }
  return { pages, connectToken };
}
