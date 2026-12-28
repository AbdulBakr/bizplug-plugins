/**
 * The page a customer is sent to after paying: `/order/<name>`, an address only Square's payment page was given. It
 * follows the order as the shop moves it on at its till, in the customer's language and the shop's time, and says
 * nothing about who ordered: whoever is shown it learns what a paper ticket on the counter would tell.
 */
import { randomBytes } from "node:crypto";
import { AdapterError, local, minorDigits, plain, type Conn, type Kit } from "../../../kit/src/index.ts";
import { FIELDS, clockIn, esc, html, row, unforeseen } from "./pages.ts";
import type { Connection } from "./shop.ts";
import { CONNECT_AGAIN, type Order } from "./square.ts";
import { paymentOf, pickupOf, stateOf, type Ref, type State } from "./state.ts";
import { speak, type Words } from "./words.ts";

/** What is kept of an order for its page, sealed, until a day after the pickup. */
export type Followed = {
  conn: Conn<Connection>;
  ref: Ref;
  code: string;
  /** The way back to the payment page, while there is one. */
  pay: string;
  /** Whether it is for as soon as possible, and when the signed offer said it would be ready. */
  asap: boolean;
  ready: number;
  /** The lines as the menu names them; Square's names are the till's. */
  names: string[];
  shop: { name: string; address: string; phone: string; zone: string; country: string };
};
/** What the page says of an order. */
type View = { state: State; steps: { paid?: number; made?: number; ready?: number; done?: number }; pickup: number; lines: { name: string; choices: string[]; quantity: string }[]; total: number; tip: number; currency: string };

const PATH = /^\/order\/([A-Za-z0-9_-]{22})$/;
const DAY = 86_400_000;
/** An answer from Square is good for this long, however many look. */
const SEEN_MS = 10_000;
const MAX_SEEN = 1_000;
const OVER: State[] = ["completed", "declined", "cancelled", "released"];
/** Seconds until the page looks again: soon for a payment, seldom for an order of tomorrow, not at all when it is over. */
const lookAgain = (v: View, now: number) => (OVER.includes(v.state) ? undefined : v.state === "held" ? 4 : v.pickup - now > 3_600_000 ? 60 : 15);
const COLORS: Partial<Record<State, string>> = { confirmed: FIELDS.sky, accepted: FIELDS.canary, ready: FIELDS.mint, declined: FIELDS.rose, cancelled: FIELDS.rose, released: FIELDS.rose };

// It fetches the page again and changes only the parts that changed, so that nothing jumps and a screen reader reads
// the news and not the whole page. It rests while the page is in the background.
const SCRIPT = `
const main = document.querySelector("main");
let timer;
const plan = () => { if (main.dataset.again) timer = setTimeout(look, main.dataset.again * 1000); };
async function look() {
  clearTimeout(timer);
  if (document.hidden || !main.dataset.again) return;
  try {
    const answer = await fetch(location.href);
    if (answer.status === 404) return location.reload();
    if (answer.ok) {
      const page = new DOMParser().parseFromString(await answer.text(), "text/html");
      const fresh = page.querySelector("main");
      document.title = page.title;
      main.className = fresh.className;
      main.dataset.again = fresh.dataset.again ?? "";
      document.querySelector("[name=theme-color]").content = page.querySelector("[name=theme-color]").content;
      for (const part of main.querySelectorAll("[id]")) {
        const now = fresh.querySelector("#" + part.id);
        if (now && now.innerHTML !== part.innerHTML) part.innerHTML = now.innerHTML;
      }
    }
  } catch {}
  plan();
}
document.addEventListener("visibilitychange", look);
plan();
`;

const time = (v: unknown) => {
  const ms = Date.parse(String(v));
  return Number.isNaN(ms) ? undefined : ms;
};

function viewOf(o: Order, f: Followed): View {
  const d = pickupOf(o)?.pickup_details ?? {};
  const paid = time(paymentOf(o)?.created_at);
  const amount = (m: { amount?: number } | undefined) => m?.amount ?? 0;
  return {
    state: stateOf(o),
    steps: { paid, made: time(d.accepted_at), ready: time(d.ready_at), done: time(d.picked_up_at) },
    // "As soon as possible" counts from the payment, which may come a while after the price.
    pickup: f.asap ? Math.max(f.ready, paid === undefined ? 0 : paid + f.conn.lead * 60_000) : f.ready,
    lines: (o.line_items ?? []).map((l) => ({
      name: f.names[Number(/^line-(\d+)$/.exec(l.uid ?? "")?.[1]) - 1] ?? plain(l.name, 120),
      choices: (l.modifiers ?? []).map((m) => plain(m.name, 120)),
      quantity: plain(l.quantity, 12),
    })),
    total: amount(o.total_money),
    tip: amount(o.total_tip_money),
    currency: o.total_money?.currency ?? "",
  };
}

export function createOrderPage(kit: Kit<Connection>, current: (conn: Conn<Connection>, r: Ref) => Promise<Order | null>) {
  const { now } = kit;
  const seen = new Map<string, { at: number; view: Promise<View | null> }>();

  /** Not under its address: whoever reads the store opens no page. */
  const at = (name: string) => `page:${kit.secrets.name("page", name)}`;
  const save = (name: string, f: Followed) => kit.secrets.set(at(name), JSON.stringify(f), f.ready - now() + DAY);
  const followed = async (name: string) => JSON.parse((await kit.secrets.get(at(name))) ?? "null") as Followed | null;
  async function look(name: string, f: Followed): Promise<View | null> {
    if (await kit.revoked(f.conn.id)) throw new AdapterError("unauthorized", CONNECT_AGAIN);
    const last = seen.get(name);
    if (last && now() - last.at < SEEN_MS) return last.view;
    const view = current(f.conn, f.ref).then((o) => o && viewOf(o, f));
    view.catch(() => seen.delete(name));
    if (seen.size >= MAX_SEEN) seen.delete(seen.keys().next().value!);
    seen.set(name, { at: now(), view });
    return view;
  }

  async function page(req: Request, path: string): Promise<Response | null> {
    if (!path.startsWith("/order/")) return null;
    const { language, words } = speak(req.headers.get("accept-language"));
    const name = PATH.exec(path)?.[1] ?? "";
    const nonce = randomBytes(16).toString("base64");
    const shell = (status: number, title: string, body: string, kind: State | "none", again?: number) =>
      html({ status, title, language, body, kind: `order ${kind}`, color: COLORS[kind as State] ?? FIELDS.blank, again, script: { code: SCRIPT, nonce }, headers: { "x-robots-tag": "noindex, nofollow" } });
    let f: Followed | null = null;
    /** Nobody can say how far the order is. What helps at the counter stays: the code, and the way to the shop. */
    const blind = (status: number, said: [string, string], again?: number) =>
      shell(status, said[0], board(f?.shop.name ?? "", said, f ? codeOf(f, words) : "") + rest("", "", f ? whereOf(f, words) : "", words), "none", again);
    try {
      f = await followed(name);
      const v = f && (await look(name, f));
      if (!f || !v) return shell(404, words.gone[0], board("", words.gone), "none");
      const [said] = words.states[v.state](f.shop.name);
      return shell(200, `${said} - ${f.shop.name}`, render(v, f, words, language, now()), v.state, lookAgain(v, now()));
    } catch (e) {
      if (e instanceof AdapterError && e.code === "unauthorized") return blind(200, words.left);
      if (!(e instanceof AdapterError)) unforeseen(kit.cfg.name, e);
      return blind(503, words.silent, 15);
    }
  }
  return { save, page };
}

/** What everybody at the counter can read: what happened, when to come, and the code. */
const board = (shop: string, [said, more]: [string, string], code = "", time = "", pay = "") =>
  `<header class="board"><p class="shop" id="shop">${esc(shop)}</p><div id="now" role="status"><h1>${esc(said)}</h1><p>${esc(more)}</p>${time && `<p class="time">${esc(time)}</p>`}</div><p id="pay">${pay}</p><p id="code">${code}</p></header>`;
/** Read out sign by sign, not as a word. */
const codeOf = (f: Followed, w: Words) => `${esc(w.code)}<span class="unseen"> ${esc([...f.code].join(" "))}</span><b aria-hidden="true">${esc(f.code)}</b>`;

function whereOf({ shop }: Followed, w: Words): string {
  const map = `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: `${shop.name}, ${shop.address}` })}`;
  const ways = [shop.address && `<a class="button plain" href="${esc(map)}">${esc(w.directions)}</a>`, shop.phone && `<a class="button plain" href="tel:${esc(shop.phone.replace(/[^\d+]/g, ""))}">${esc(w.call)} ${esc(shop.phone)}</a>`].filter(Boolean).join(" ");
  return `<h2>${esc(shop.name)}</h2>${shop.address && `<p>${esc(shop.address)}</p>`}${ways && `<p>${ways}</p>`}`;
}

/** Below the board. Every part is there in every state, empty when it has nothing to say: the script fills it in when it does. */
const rest = (steps: string, what: string, where: string, w: Words) => `
<div class="rest"><section id="steps">${steps}</section>
<section id="what">${what}</section>
<section id="where">${where}</section>
<noscript><p><a class="button plain" href="">${esc(w.refresh)}</a></p></noscript></div>`;

function render(v: View, f: Followed, w: Words, language: string, now: number): string {
  const locale = [...(f.shop.country ? [`${language}-${f.shop.country}`] : []), language];
  const { zone } = f.shop;
  const clock = clockIn(locale, zone);
  const day = (ms: number) => (local(ms, zone).date === local(now, zone).date ? w.today : new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: "long", month: "long", day: "numeric" }).format(ms));
  const money = (n: number) => new Intl.NumberFormat(locale, { style: "currency", currency: v.currency }).format(n / 10 ** minorDigits(v.currency));
  const paid = v.state !== "held" && v.state !== "released";
  const time = v.state === "confirmed" || v.state === "accepted" ? w.pickup(day(v.pickup), f.asap ? w.about(clock(v.pickup)) : clock(v.pickup)) : "";
  const steps = (["paid", "made", "ready", "done"] as const).map((s) => row(esc(w.steps[s]), v.steps[s] === undefined ? "" : `<time>${esc(clock(v.steps[s]))}</time>`, "", v.steps[s] === undefined ? "next" : ""));
  const lines = v.lines.map((l) => row(`${esc(l.quantity)} × ${esc(l.name)}`, "", esc(l.choices.join(", "))));
  const total = paid ? row(`<b>${esc(w.total)}</b>`, `<b>${esc(money(v.total))}</b>`, v.tip ? esc(w.tip(money(v.tip))) : "") : "";
  return (
    board(f.shop.name, w.states[v.state](f.shop.name), paid ? codeOf(f, w) : "", time, v.state === "held" ? `<a class="button" href="${esc(f.pay)}">${esc(w.pay)}</a>` : "") +
    rest(paid ? `<h2>${esc(w.progress)}</h2><ol class="rows">${steps.join("")}</ol>` : "", `<h2>${esc(w.order)}</h2><ul class="rows">${lines.join("")}${total}</ul>`, whereOf(f, w), w)
  );
}
