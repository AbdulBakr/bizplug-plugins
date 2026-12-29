// The Square adapter in your browser, with nothing to sign up for: `npm run try`, then open the address it prints.
//
// Two addresses on this machine. One is the adapter itself, as it runs on a server. The other plays everybody else:
// Square (its permission page, its payment page and the API: ../test/square.ts), the counter of the shop, and BizPlug in
// a customer's chat, which asks the adapter its signed questions. Connect a shop, order on the phone, pay, and move the
// order on at the counter: the page on the phone follows. Then change a price while somebody orders, sell the last
// croissant, pay with a card the bank refuses, or have Square not answer. Beside it stands every call, and what it asked
// of Square.
//   PORT=8790 npm run try      the adapter's port; the other is the next one
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { addDays, createCaller, devEnv, devKeys, isOpen, listener, loadPrivateKey, local, parseHours, toUtc, weekday, type Handler } from "../../../kit/src/index.ts";
import { createSquare } from "../src/app.ts";
import { FIELDS, esc } from "../src/pages.ts";
import { addressLine, nameOf } from "../src/place.ts";
import { inMoney } from "../src/price.ts";
import { isUnpaid, paymentOf, pickupOf, stateOf } from "../src/state.ts";
import { fernAndRye, hoshi, juniper } from "../test/shops.ts";
import { APPLICATION_ID, APPLICATION_SECRET, fakeSquare, type Json, type Shop } from "../test/square.ts";

const PORT = Number(process.env.PORT) || 8790;
const ADAPTER = `http://localhost:${PORT}`;
const OTHERS = `http://localhost:${PORT + 1}`;
const MIN = 60_000;

// "Ten minutes later" moves this clock, not yours.
let ahead = 0;
const now = () => Date.now() + ahead;
const shops = [juniper(), fernAndRye(), hoshi()];
const square = fakeSquare({ now, shops, origin: OTHERS, redirectUrl: `${ADAPTER}/oauth/callback` });
/** What is connected: the shop, which of its locations, and the connection BizPlug holds. */
let shop: Shop = shops[0];
let connected: { token: string; label: string; place: Json } | null = null;
let state = "";
/** Orders the chat made, by the id BizPlug has for them. */
const made: string[] = [];
/** Where Square sent the customer after paying for the last order; empty until they have. */
let paidPage = "";
let silent = false;
let language = "";

const { SQUARE_API_BASE: _, ...shell } = process.env;
const env = { ...devEnv({ ...shell, ADAPTER_BASE_URL: ADAPTER }, PORT), BIZPLUG_ISSUER: OTHERS, SQUARE_APPLICATION_ID: APPLICATION_ID, SQUARE_APPLICATION_SECRET: APPLICATION_SECRET, SQUARE_API_BASE: OTHERS };
const app = createSquare(env, { fetch: square.fetch, now });
const bizplug = createCaller({ baseUrl: ADAPTER, issuer: OTHERS, listing: "square", key: loadPrivateKey(devKeys().BIZPLUG_DEV_SIGNING_KEY), kid: "bizplug-dev", contract: "order/1", handle: app.handle, now });
square.hook.on = () => (silent ? "down" : undefined);

/** The adapter as it is, but for three things: Square's payment page is the one here, the phone may show its pages in a frame, and speaks the language chosen. */
const adapter: Handler = async (req) => {
  if (language) req.headers.set("accept-language", language);
  const r = await app.handle(req);
  const headers = new Headers(r.headers);
  const to = headers.get("location");
  if (to?.startsWith("https://sandbox.square.link/")) headers.set("location", `${OTHERS}/pay?${new URLSearchParams({ page: to })}`);
  headers.set("content-security-policy", (headers.get("content-security-policy") ?? "").replace("frame-ancestors 'none'", `frame-ancestors ${OTHERS}`));
  return new Response(r.body, { status: r.status, headers });
};

// ---------- everybody else's pages ----------

const file = (name: string) => readFileSync(new URL(`try/${name}`, import.meta.url), "utf8");
const page = (title: string, body: string, kind = "plain") => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><link rel="stylesheet" href="/style.css"></head><body class="${kind}">${body}</body></html>`;
const hidden = (u: URL, ...but: string[]) => [...u.searchParams].filter(([k]) => !but.includes(k)).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("");

const portal = () =>
  page("BizPlug (pretend)", `<main><h1>Connect Square</h1><p>This page plays the BizPlug portal. Which shop connects its Square account?</p><form action="/connect" class="ways">${shops.map((s, i) => `<button name="shop" value="${i}"><b>${esc(nameOf(s.locations[0]))}</b> ${esc(addressLine(s.locations[0]))}</button>`).join("")}</form><p class="quiet">Nothing here leaves this computer: Square, BizPlug and the shops are pretended.</p></main>`);

const ALLOWS: Record<string, string> = { MERCHANT_PROFILE_READ: "Read your business and its locations", ITEMS_READ: "Read your items", INVENTORY_READ: "Read your stock", ORDERS_READ: "Read orders", ORDERS_WRITE: "Make orders", PAYMENTS_WRITE: "Take payments" };
const permission = (u: URL) =>
  page("Square (pretend)", `<main><h1>Square, played by this computer</h1><p>${esc(nameOf(shop.locations[0]))}: BizPlug would like permission to:</p><ul>${(u.searchParams.get("scope") ?? "").split(" ").map((s) => `<li>${esc(ALLOWS[s] ?? s)}</li>`).join("")}</ul><form class="buttons">${hidden(u)}<button name="answer" value="yes">Allow</button><button name="answer" value="no" class="second">Deny</button></form></main>`);

function payment(u: URL): string {
  const c = square.checkout(u.searchParams.get("page") ?? "");
  if (!c || !isUnpaid(c.order)) {
    const [title, text] = c && paymentOf(c.order) ? ["This order has been paid for", "One payment page takes one payment."] : ["This link is no longer active", "Nothing was charged."];
    return page("Square (pretend)", `<main><h1>${title}</h1><p>${text}</p></main>`);
  }
  const { order, link } = c;
  const money = (n: number) => esc(inMoney(n, order.total_money.currency, `en-${c.shop.locations[0].country}`));
  const total = order.total_money.amount;
  const tips = [0, 10, 15, 20].map((p, i) => `<label><input type="radio" name="tip" value="${Math.round((total * p) / 100)}"${i ? "" : " checked"}> ${p ? `${p}%, ${money(Math.round((total * p) / 100))}` : "No tip"}</label>`);
  return page(
    "Square (pretend)",
    `<main><h1>${money(total)}</h1>${order.tenders ? `<p role="alert"><b>The bank refused this card.</b> Nothing was charged. Try another one.</p>` : ""}<p>${esc(nameOf(c.shop.locations[0]))}. This plays Square's payment page: no card is asked for and nothing is charged.</p>
<ul class="rows">${order.line_items.map((l: Json) => `<li><span>${esc(l.quantity)} × ${esc(l.name)}</span><span>${money(l.total_money.amount)}</span></li>`).join("")}</ul>
<form action="/pay">${hidden(u, "card", "tip")}${link.checkout_options.allow_tipping ? `<fieldset><legend>Add a tip?</legend>${tips.join("")}</fieldset>` : ""}<p class="buttons"><button name="card" value="good">Pay</button><button name="card" value="refused" class="second">Pay with a card the bank refuses</button></p></form></main>`,
  );
}

// ---------- the counter ----------

const clock = (ms: number, more: Intl.DateTimeFormatOptions = {}) => new Intl.DateTimeFormat(`en-${connected?.place.country ?? "US"}`, { timeZone: connected?.place.timezone ?? "UTC", hour: "numeric", minute: "2-digit", ...more }).format(ms);
/** Next Monday, ten in the morning, where the shop is. */
function monday(zone: string): number {
  let { date } = local(now(), zone);
  while (weekday(date) !== "mon" || toUtc(date, 600, zone) < now()) date = addDays(date, 1);
  return toUtc(date, 600, zone);
}
/** Every size of everything the location sells, as the shop finds it in its Square Dashboard. */
const goods = (place: Json) =>
  shop.objects.filter((x) => x.type === "ITEM" && !x.item_data.is_archived && ["REGULAR", "FOOD_AND_BEV"].includes(x.item_data.product_type)).flatMap((x) =>
    x.item_data.variations.map((v: Json) => {
      const d = v.item_variation_data;
      const here = d.location_overrides?.find((o: Json) => o.location_id === place.id);
      const count = shop.counts.get(`${v.id}@${place.id}`);
      return { id: v.id, name: x.item_data.variations.length > 1 ? `${x.item_data.name}, ${d.name}` : x.item_data.name, price: (here?.price_money ?? d.price_money)?.amount ?? null, soldOut: Boolean(here?.sold_out), count: count === undefined ? null : Number(count) };
    }),
  );
/** What happened, for the counter and the list of calls. */
function table() {
  const { place, label } = connected!;
  const here = [...square.orders.values()].filter((o) => o.location_id === place.id);
  return {
    shop: label,
    clock: clock(now(), { weekday: "long" }),
    waiting: here.filter(isUnpaid).length,
    orders: here.filter(paymentOf).reverse().map((o) => ({
      id: o.id,
      name: (pickupOf(o)!.pickup_details!.recipient as Json).display_name,
      state: stateOf(o),
      pickup: clock(Date.parse(String(pickupOf(o)!.pickup_details!.pickup_at)), { weekday: "short" }),
      lines: o.line_items.map((l: Json) => ({ n: l.quantity, name: [l.name, l.variation_name === "Regular" ? "" : l.variation_name].filter(Boolean).join(", "), more: [...(l.modifiers ?? []).map((m: Json) => m.name), l.note].filter(Boolean).join(", ") })),
      note: pickupOf(o)!.pickup_details!.note ?? "",
      paid: inMoney(o.total_money.amount, o.total_money.currency, `en-${place.country}`),
    })),
    goods: goods(place),
    calls,
    silent,
    language,
    paidPage,
  };
}
/** The staff at the counter, and the shop in its Square Dashboard. */
async function change(b: Json) {
  if (b.order) square.counter(b.order, b.step);
  if (b.good) {
    const v = shop.objects.flatMap((x) => x.item_data?.variations ?? []).find((x: Json) => x.id === b.good);
    const d = v.item_variation_data;
    let here = d.location_overrides?.find((o: Json) => o.location_id === connected!.place.id);
    if (!here) (d.location_overrides ??= []).push((here = { location_id: connected!.place.id }));
    if ("price" in b) here.price_money = { amount: b.price, currency: connected!.place.currency };
    if ("soldOut" in b) Object.assign(here, { sold_out: b.soldOut, sold_out_valid_until: undefined });
    if ("count" in b) shop.counts.set(`${b.good}@${connected!.place.id}`, String(b.count));
  }
  if ("silent" in b) silent = b.silent;
  if ("language" in b) language = b.language;
  if (b.later) {
    ahead += b.later * MIN;
    // The adapter closes unpaid pages by a timer, which runs on this computer's clock: have it look at them instead.
    if (!silent) for (const id of made) await bizplug.call("GET", `/v1/order/${id}`, { token: connected!.token });
  }
}

// ---------- the chat ----------

const calls: { n: number; at: string; method: string; path: string; status: number; ms: number; asked: string[]; body: Json; answer: Json }[] = [];
async function ask({ method, path, body }: Json) {
  const [from, began] = [square.calls.length, performance.now()];
  const r = await bizplug.call(method, path, { token: connected!.token, ...(body ? { body } : {}) });
  const asked = square.calls.slice(from).map((c) => `${c.method} ${c.path}`);
  calls.push({ n: calls.length + 1, at: clock(now()), method, path, status: r.status, ms: Math.round(performance.now() - began), asked, body, answer: r.json });
  if (path === "/v1/order" && r.json?.id && !made.includes(r.json.id)) made.push(r.json.id), (paidPage = "");
  return { status: r.status, json: r.json };
}
/** The next half hours in these hours, which are the ones the adapter answered (order/1, section 4). */
function times(listed: Json[]) {
  const { place } = connected!;
  const hours = parseHours(listed.map((h) => `${h.day} ${h.open}-${h.close}`).join("; ")) ?? {};
  const first = Math.ceil((now() + 20 * MIN) / (30 * MIN)) * 30 * MIN;
  return Array.from({ length: 96 }, (_, i) => first + i * 30 * MIN).filter((t) => isOpen(hours, t, place.timezone)).slice(0, 24).map((t) => ({ when: new Date(t).toISOString().replace(".000", ""), label: clock(t, { weekday: "long" }) }));
}

const bodyOf = async (req: IncomingMessage) => {
  let s = "";
  for await (const c of req) s += c;
  return JSON.parse(s || "{}");
};
const others = createServer(async (req, res) => {
  const u = new URL(req.url ?? "/", OTHERS);
  const send = (type: string, s: string) => res.writeHead(200, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" }).end(s);
  const html = (s: string) => send("text/html", s);
  const json = (v: unknown) => send("application/json", JSON.stringify(v));
  const to = (where: string) => res.writeHead(302, { location: where }).end();
  try {
    // Nobody else's page gives orders here.
    if (req.method === "POST" && req.headers.origin !== OTHERS) return void res.writeHead(403).end();
    if (u.pathname === "/") return html(connected ? file("table.html") : portal());
    if (u.pathname === "/style.css") return send("text/css", `:root{${Object.entries(FIELDS).map(([k, v]) => `--${k}:${v}`).join(";")}}\n${file("style.css")}`);
    if (u.pathname === "/table.js" || u.pathname === "/phone.js") return send("text/javascript", file(u.pathname.slice(1)));
    if (u.pathname === "/connect") {
      shop = shops[Number(u.searchParams.get("shop"))] ?? shops[0];
      ahead += monday(shop.locations[0].timezone) - now();
      state = bizplug.state(`${OTHERS}/return`);
      return to(`${ADAPTER}/connect?${new URLSearchParams({ state, return_url: `${OTHERS}/return` })}`);
    }
    if (u.pathname === "/oauth2/authorize") {
      const answer = u.searchParams.get("answer");
      return answer ? to(square.signIn(u.toString(), { shop, deny: answer === "no" })) : html(permission(u));
    }
    if (u.pathname === "/return") {
      const r = await bizplug.call("POST", "/v1/connect/token", { body: { code: u.searchParams.get("code"), state: u.searchParams.get("state") } });
      if (u.searchParams.get("state") !== state || r.status !== 200) return html(page("BizPlug (pretend)", `<main><h1>Not connected</h1><p>${esc(r.json?.error?.message ?? r.text)}</p><a href="/">Start again</a></main>`));
      const token = r.json.connection_token;
      const at = (await bizplug.call("GET", "/v1/location", { token })).json;
      connected = { token, label: r.json.label, place: shop.locations.find((l) => l.id === at.id)! };
      return to("/");
    }
    if (u.pathname === "/pay") {
      const [link, card] = [u.searchParams.get("page") ?? "", u.searchParams.get("card")];
      const c = square.checkout(link);
      if (card === "refused" && c && isUnpaid(c.order)) square.refuse(link);
      const back = card === "good" ? square.pay(link, { tip: Number(u.searchParams.get("tip")) || 0 }) : null;
      return back ? to((paidPage = back)) : html(payment(u));
    }
    if (!connected) return to("/");
    if (u.pathname === "/phone") return html(file("phone.html"));
    if (u.pathname === "/times") return json(times(await bodyOf(req)));
    if (u.pathname === "/table") return json(table());
    if (u.pathname === "/ask") return json(await ask(await bodyOf(req)));
    if (u.pathname === "/change") return await change(await bodyOf(req)), json({});
    if (u.pathname === "/disconnect") {
      silent = false;
      await bizplug.call("DELETE", "/v1/connect", { token: connected.token });
      connected = null;
      paidPage = "";
      calls.length = made.length = 0;
      return to("/");
    }
    res.writeHead(404).end();
  } catch (e) {
    console.error(e);
    res.writeHead(500).end("The try-out broke; see the terminal.");
  }
});
createServer(listener(adapter, "square")).listen(PORT, "localhost");
others.listen(PORT + 1, "localhost", () => console.log(`Open ${OTHERS}\n\nThe adapter is on ${ADAPTER}. Square, the shop and BizPlug are played on this computer; nothing leaves it. Ctrl+C stops it.`));
