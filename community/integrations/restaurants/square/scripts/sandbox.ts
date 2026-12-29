// The adapter on Square's own sandbox: whether Square does what its documentation says, and what it does where the
// documentation leaves something open. It takes a free Square developer account and a few clicks in a browser (README:
// Verify on Square's sandbox). No real shop, card or money is involved, and BizPlug is played on this machine.
//   SQUARE_APPLICATION_ID=sandbox-... SQUARE_APPLICATION_SECRET=sandbox-... npm run sandbox
//   SQUARE_ACCESS_TOKEN=...   also puts a small menu into the test account this token belongs to, the first time
//   PORT=8790                 the adapter's port; the next one plays BizPlug
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createCaller, devEnv, devKeys, listener, loadPrivateKey, payloadOf, type FetchLike, type Handler } from "../../../kit/src/index.ts";
import { createSquare } from "../src/app.ts";
import { inMoney } from "../src/price.ts";
import { VERSION, revoke } from "../src/square.ts";
import type { Json } from "../test/square.ts";

const { SQUARE_APPLICATION_ID: application = "", SQUARE_APPLICATION_SECRET: secret = "", SQUARE_ACCESS_TOKEN: own = "" } = process.env;
if (!application.startsWith("sandbox-") || !secret) {
  console.error("Set SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET to the sandbox pair of your application (README: Verify on Square's sandbox). The pair for real shops is refused here.");
  process.exit(1);
}
const PORT = Number(process.env.PORT) || 8790;
const ADAPTER = process.env.ADAPTER_BASE_URL || `http://localhost:${PORT}`;
const BIZPLUG = `http://localhost:${PORT + 1}`;

/** Why Square refused: its words for it, where in the request, and what it says beside that. Its sign-in has an older form as well. */
const errors = (json: Json): string => (json.errors ?? []).map((e: Json) => [e.code, e.field && `at ${e.field}`, e.detail && `(${e.detail})`].filter(Boolean).join(" ")).join(", ") || json.message || "";

type Seen = { method: string; path: string; init: Parameters<FetchLike>[1]; status: number; json: Json };
const refusalOf = (c: Seen) => `${c.method} ${c.path} ${c.status} ${errors(c.json)}`;
/** Every call of the adapter's, with what Square answered. */
const seen: Seen[] = [];
/** While you sign in, the browser is told in a sentence what went wrong, and this terminal exactly. */
let connecting = true;
const watched: FetchLike = async (url, init) => {
  const r = await fetch(url, init);
  const call = { method: init.method, path: new URL(url).pathname, init, status: r.status, json: ((await r.clone().json().catch(() => null)) ?? {}) as Json };
  seen.push(call);
  if (connecting && r.status >= 400) console.log(`  Square refused: ${refusalOf(call)}`);
  return r;
};
const app = createSquare({ ...devEnv({ ...process.env, ADAPTER_BASE_URL: ADAPTER }, PORT), BIZPLUG_ISSUER: BIZPLUG }, { fetch: watched });
const bizplug = createCaller({ baseUrl: ADAPTER, issuer: BIZPLUG, listing: "square", key: loadPrivateKey(devKeys().BIZPLUG_DEV_SIGNING_KEY), kid: "bizplug-dev", contract: "order/1", handle: app.handle });

/** A call of this script's own, with a shop's token. */
async function square(token: string, method: string, path: string, body?: object): Promise<{ status: number; json: Json }> {
  const r = await fetch(app.cfg.square.api + path, { method, headers: { authorization: `Bearer ${token}`, "square-version": VERSION, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: ((await r.json().catch(() => null)) ?? {}) as Json };
}
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
/** How long Square still takes a token it said has ended, in ms: one to three seconds. Null: ten, and it still does. */
async function endOf(token: string): Promise<number | null> {
  const from = performance.now();
  while ((await square(token, "GET", "/v2/locations")).status !== 401) {
    if (performance.now() - from > 10_000) return null;
    await sleep(300);
  }
  return performance.now() - from;
}
/** The shop's token the adapter used last. */
const inUse = () => seen.at(-1)!.init.headers.authorization.replace(/^Bearer /, "");

let failed = 0;
const print = (mark: string, name: string, what: string) => console.log(`  ${mark}  ${name}: ${what}`);
/** What the adapter relies on. `said` is only asked when it is so; else Square's last refusal is shown. */
function step(name: string, ok: boolean, said: () => string, r?: { status: number; text: string }) {
  if (!ok) failed++;
  const refusal = seen.filter((c) => c.status >= 400).at(-1);
  print(ok ? "ok  " : "FAIL", name, ok ? said() : [r ? `${r.status} ${r.text.slice(0, 300)}` : "no", refusal && `Square's last refusal: ${refusalOf(refusal)}`].filter(Boolean).join("; "));
}
/** What the documentation leaves open. The adapter works either way; the README wants to know. */
const note = (question: string, answer: string) => print("note", question, answer);

// ---------- a small menu, in the forms Square's own guides use ----------

const LATTE = "BizPlug test latte";
async function fill(token: string) {
  const { status, json } = await square(token, "GET", "/v2/locations/main");
  if (status !== 200) return step("test menu", false, () => "", { status, text: errors(json) });
  const { id: location_id, currency } = json.location as { id: string; currency: string };
  const known = await square(token, "POST", "/v2/catalog/search", { object_types: ["ITEM"], query: { exact_query: { attribute_name: "name", attribute_value: LATTE } } });
  if (known.json.objects?.length) return print("ok  ", "test menu", "there since an earlier time");
  const object = (type: string, id: string, data: object) => ({ type, id: `#${id}`, present_at_all_locations: true, [`${type.toLowerCase()}_data`]: data });
  const size = (id: string, name: string, amount: number, more: object = {}) => object("ITEM_VARIATION", id, { name, pricing_type: "FIXED_PRICING", price_money: { amount, currency }, ...more });
  const item = { product_type: "REGULAR", categories: [{ id: "#coffee" }], tax_ids: ["#tax"] };
  const made = await square(token, "POST", "/v2/catalog/batch-upsert", {
    idempotency_key: randomUUID(),
    batches: [
      {
        objects: [
          object("CATEGORY", "coffee", { name: "BizPlug test menu" }),
          object("TAX", "tax", { name: "Test tax", calculation_phase: "TAX_SUBTOTAL_PHASE", inclusion_type: "ADDITIVE", percentage: "10.25", enabled: true }),
          object("MODIFIER_LIST", "milk", { name: "Milk", modifiers: [object("MODIFIER", "whole", { name: "Whole milk" }), object("MODIFIER", "oat", { name: "Oat milk", price_money: { amount: 90, currency } })] }),
          object("ITEM", "latte", { ...item, name: LATTE, modifier_list_info: [{ modifier_list_id: "#milk", min_selected_modifiers: 1, max_selected_modifiers: 1, enabled: true }], variations: [size("small", "Small", 475, { item_id: "#latte" }), size("large", "Large", 575, { item_id: "#latte" })] }),
          object("ITEM", "biscuit", { ...item, name: "BizPlug test biscuit", variations: [size("one", "Regular", 333, { item_id: "#biscuit", track_inventory: true })] }),
          object("PRODUCT_SET", "biscuits", { product_ids_any: ["#biscuit"] }),
          object("DISCOUNT", "off", { name: "Biscuit day", discount_type: "FIXED_PERCENTAGE", percentage: "10" }),
          object("PRICING_RULE", "rule", { name: "Biscuit day", discount_id: "#off", match_products_id: "#biscuits" }),
        ],
      },
    ],
  });
  const biscuit = made.json.id_mappings?.find((m: Json) => m.client_object_id === "#one")?.object_id;
  const counted = biscuit && (await square(token, "POST", "/v2/inventory/changes/batch-create", { idempotency_key: randomUUID(), changes: [{ type: "PHYSICAL_COUNT", physical_count: { catalog_object_id: biscuit, state: "IN_STOCK", location_id, quantity: "5", occurred_at: new Date().toISOString() } }] }));
  step("test menu", made.status === 200 && counted.status === 200, () => "a latte with a choice of milk; biscuits, five of them, a tenth off", { status: made.status, text: errors(made.json) || errors(counted?.json ?? {}) });
}

// ---------- your browser: Square's sign-in, the adapter's page, and later the payment ----------

let state = "";
let toPay = "";
let connected!: (token: string) => void;
const connection = new Promise<string>((ok) => (connected = ok));
/** Square sent the customer back: a browser opened the order's page, whose address only Square was given. */
let cameBack = false;
let arrived!: () => void;
const returned = new Promise<void>((ok) => (arrived = () => ok(void (cameBack = true))));
const adapter: Handler = (req) => {
  if (new URL(req.url).pathname.startsWith("/order/")) arrived();
  return app.handle(req);
};
/** Until the customer is back, for so long at most. */
const wait = (ms: number) => Promise.race([returned, sleep(ms)]);
const portal = createServer(async (req, res) => {
  const u = new URL(req.url ?? "/", BIZPLUG);
  const to = (where: string) => res.writeHead(302, { location: where, "cache-control": "no-store" }).end();
  const text = (s: string) => res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(s);
  if (u.pathname === "/") {
    state = bizplug.state(`${BIZPLUG}/return`);
    return to(`${ADAPTER}/connect?${new URLSearchParams({ state, return_url: `${BIZPLUG}/return` })}`);
  }
  if (u.pathname === "/pay" && toPay) return to(toPay);
  if (u.pathname !== "/return") return void res.writeHead(404).end();
  const r = await bizplug.call("POST", "/v1/connect/token", { body: { code: u.searchParams.get("code"), state: u.searchParams.get("state") } });
  text(r.status === 200 ? `Connected: ${r.json.label}. Go back to the terminal.` : `Not connected: ${r.text}`);
  if (r.status === 200) connected(r.json.connection_token);
});

console.log(`The adapter on ${ADAPTER}, on ${app.cfg.square.api}.\n`);
if (own) await fill(own);
await new Promise<void>((ok) => void createServer(listener(adapter, "square")).listen(PORT, "localhost", ok));
await new Promise<void>((ok) => void portal.listen(PORT + 1, "localhost", ok));
console.log(`
Now in your browser:
  1. Developer Console, your application, Sandbox, OAuth: the redirect URL is ${ADAPTER}/oauth/callback
  2. Developer Console, Sandbox test accounts: open the Square Dashboard of ${own ? "the test account your access token belongs to" : "a test account that has something to sell"}, and leave it open
  3. In the same browser, open ${BIZPLUG}
     On the page with the menu, type mon-sun 00:00-24:00 as pickup hours, so that this works at any time of day
`);
const token = await connection;
connecting = false;
step("connected", true, () => "Square's sign-in, the way back, its code and the shop's locations");

// ---------- what BizPlug asks ----------

const call = (method: "GET" | "POST" | "DELETE", path: string, body?: object) => bizplug.call(method, path, { token, ...(body ? { body } : {}) });
const place = await call("GET", "/v1/location");
const { currency = "USD", country = "US" } = { currency: place.json?.currency, country: place.json?.address?.country };
const money = (minor: number) => inMoney(minor, currency, `en-${country}`);
step("location", place.status === 200, () => `${place.json.name}, ${currency}, ${place.json.timezone}`, place);

const began = performance.now();
const menu = await call("GET", "/v1/menu");
const items: Json[] = (menu.json?.items ?? []).filter((i: Json) => i.available && i.price !== null).sort((a: Json, b: Json) => Number(b.name.startsWith("BizPlug test")) - Number(a.name.startsWith("BizPlug test")));
step("menu", items.length > 0, () => `${menu.json.items.length} items, ${items.length} to order, in ${Math.round(performance.now() - began)} ms`, menu);
if (!items.length) stop("There is nothing to order: add an item with a price in this account's Square Dashboard, then start again.");

// Square's documentation says that an item's categories come along with it. They do not, and the adapter asks for them.
const { categories: at } = seen.flatMap((c) => (c.json.objects ?? []) as Json[]).find((o) => o.id === items[0].id).item_data;
if (at?.length) {
  const [category] = items[0].category_ids as string[];
  const within = category ? await call("GET", `/v1/menu?category=${encodeURIComponent(category)}`) : { status: 200, text: `${items[0].name} is in none, and at Square in ${at.length}`, json: null };
  step("category", Boolean(within.json?.items?.some((i: Json) => i.id === items[0].id)), () => `"${menu.json.categories.find((c: Json) => c.id === category).name}" holds ${items[0].name}`, within);
}

const word = String(items[0].name).split(" ").sort((a, b) => b.length - a.length)[0];
const found = await call("GET", `/v1/menu?q=${encodeURIComponent(word)}`);
step("search", Boolean(found.json?.items?.some((i: Json) => i.id === items[0].id)), () => `"${word}" finds ${items[0].name}`, found);

// Square gives access for 30 days, and the adapter has it renewed by itself. Nobody can wait for that here, so this ends it now.
const first = inUse();
await revoke(app.cfg.square, watched, { token: first });
const ended = await endOf(first);
const renewed = await call("GET", "/v1/menu");
step("an access that ended", ended !== null && renewed.status === 200 && inUse() !== first, () => "the adapter got a new one by itself, and the chat noticed nothing", ended === null ? { status: 200, text: "Square said yes, and still takes it" } : renewed);

const few = items.slice(0, 2);
const lines = few.map((i) => ({
  item: i.id,
  ...(i.variants ? { variant: i.variants.find((v: Json) => v.available && v.price !== null).id } : {}),
  options: (i.option_groups ?? []).flatMap((g: Json) => g.options.slice(-g.min || g.options.length).map((o: Json) => o.id)),
  quantity: 1,
}));
const PICKUP = { type: "pickup", when: "asap" };
const quote = (of: object[], fulfilment = PICKUP) => call("POST", "/v1/quote", { items: of, fulfilment });
const counted = few.findIndex((i) => i.stock !== undefined);
if (counted >= 0) {
  const { stock, name } = few[counted];
  const many = await quote([{ ...lines[counted], quantity: stock + 1 }]);
  step("one more than there is", many.json?.problems?.[0]?.stock === stock, () => `${name}: ${stock} in stock, and ${stock + 1} cannot be had`, many);
}
const q = await quote(lines);
const price = q.json?.offer && ((payloadOf(q.json.offer.signature.jws) as Json).price as Json);
const parts = (what: string, all: Json[]) => all.map((x) => `, ${what} ${money(x.amount)} (${x.label})`).join("");
step("price", q.json?.state === "quoteable", () => `${few.map((i) => i.name).join(" and ")}: ${money(price!.subtotal)}${parts("less", price!.discounts)}${parts("tax", price!.taxes)}, ${money(price!.total)} in all`, q);
if (!price) stop("Without a price there is nothing to order.");

// ---------- an order for tomorrow, that nobody pays for ----------

const order = (jws: string, fulfilment = PICKUP, said = {}) => call("POST", "/v1/order", { method: "partner_link", offer: jws, items: lines, fulfilment, ...said });
const pages = () => seen.filter((c) => c.method === "POST" && c.path.endsWith("/payment-links"));
const TOMORROW = { type: "pickup", when: `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 16)}:00Z` };
const ahead = await quote(lines, TOMORROW);
if (ahead.json?.state !== "quoteable") step("a price for tomorrow", false, () => "", ahead), stop("Without a price there is nothing to order.");
const placed = await order(ahead.json.offer.signature.jws, TOMORROW);
step("order", placed.json?.state === "redirect", () => "a payment page, over exactly the signed total", placed);
if (placed.json?.state !== "redirect") stop("Square made no payment page.");
const [try1] = pages();
const page = pages().at(-1)!;
note("an order without anybody's name", try1.status === 200 ? "taken at once" : `refused (${try1.status} ${errors(try1.json)}), taken with a name`);
note("ways to pay, as Square repeats them", JSON.stringify(page.json.payment_link.checkout_options?.accepted_payment_methods ?? "it does not"));

const shop = inUse();
const orderAt = async (made: Json) => (await square(shop, "GET", `/v2/orders/${made.json.payment_link.order_id}`)).json.order as Json;
const change = (o: Json, to: object) => square(shop, "PUT", `/v2/orders/${o.id}`, { idempotency_key: randomUUID(), order: { location_id: o.location_id, version: o.version, ...to } });
const pickup = (o: Json) => o.fulfillments[0].pickup_details as Json;
const draft = await orderAt(page);
const { schedule_type: kind, pickup_at: due } = pickup(draft);
step("for a chosen time", kind === "SCHEDULED" && Date.parse(due) === Date.parse(TOMORROW.when), () => `a pickup scheduled for ${due}`, { status: 200, text: `${kind} for ${due}, and not for ${TOMORROW.when}` });
step("unpaid", draft.state === "DRAFT" && (await call("GET", `/v1/order/${placed.json.id}`)).json?.state === "held", () => "a draft at Square, and the chat can tell");
const twice = await square(shop, "POST", page.path, JSON.parse(String(page.init.body)));
step("the same request once more", twice.json.payment_link?.id === page.json.payment_link.id, () => "the same page, not a second one", { status: twice.status, text: errors(twice.json) });
const gone = await call("DELETE", `/v1/order/${placed.json.id}`);
step("withdrawn", gone.json?.state === "released" && (await orderAt(page)).state === "CANCELED", () => "the page is closed and the order cancelled", gone);

// ---------- one where a card is refused ----------

// Square then leaves the order open, and deleting its page does not cancel it. Nobody can type a card into Square's page
// from here: this opens the order and charges Square's test cards, as the page does.
const again = async (said = {}) => {
  const r = await order((await quote(lines)).json?.offer?.signature.jws, PICKUP, said);
  if (r.json?.state !== "redirect") step("another order", false, () => "", r), stop("Square made no second payment page.");
  return r;
};
const third = await again();
const tried = pages().at(-1)!;
await change(await orderAt(tried), { state: "OPEN" });
const open = await orderAt(tried);
const charge = (card: string) => square(shop, "POST", "/v2/payments", { idempotency_key: randomUUID(), source_id: card, order_id: open.id, location_id: open.location_id, amount_money: open.total_money });
const refused = await charge("cnon:card-nonce-declined");
const { state: then } = await orderAt(tried);
const waits = (await call("GET", `/v1/order/${third.json.id}`)).json?.state;
const back = await call("DELETE", `/v1/order/${third.json.id}`);
const end = (await orderAt(tried)).state;
const late = await charge("cnon:card-nonce-ok");
const none = refused.status >= 400 && late.status >= 400;
step("a refused card, then withdrawn", none && waits === "held" && back.json?.state === "released" && end === "CANCELED", () => "the order is cancelled, and takes no other card either", {
  status: back.status,
  text: `${back.text}, the refused card: ${refused.status} ${errors(refused.json)}, a good card afterwards: ${late.status}${late.status >= 400 ? ` ${errors(late.json)}` : ""}`,
});
const byItself = seen.filter((c) => c.method === "PUT" && c.path.endsWith(open.id)).length === 0;
note("after a refused card", `the order is ${then}; deleting its page ${byItself ? "cancelled it" : "did not cancel it, the adapter did"}`);

// ---------- one that you pay for ----------

const NOTE = "We are two, arriving by bike.";
const second = await again({ note: NOTE });
toPay = second.json.url;
const asked = pages().at(-1)!;
const before = await orderAt(asked);
console.log(`
Now pay, with play money: open ${BIZPLUG}/pay
  Square shows its Sandbox Testing Panel: press Next, then Test Payment, then the address under "Customer redirected to".
  Keep that page open: it is the order's own, and follows what comes next.
  Should it be a payment page with a card form instead: card 4111 1111 1111 1111, security code 111, any date to come,
  any name, phone number and postal code (such as 94103).
`);
/** Where the order stands. An answer that does not come is asked for again: nobody should have to pay twice for that. */
async function standing(): Promise<string | undefined> {
  for (let i = 0; i < 5; i++) {
    const r = await call("GET", `/v1/order/${second.json.id}`);
    if (r.status < 500) return r.json?.state;
    await sleep(2_000);
  }
  return undefined;
}
let now = await standing();
while (now === "held") {
  await wait(3_000);
  // Square sends the customer back a moment before the order says so.
  if (cameBack) await sleep(1_000);
  now = await standing();
}
step("paid", now === "confirmed", () => "the chat can tell", { status: 200, text: `the state is ${now}` });
if (now !== "confirmed") stop("It was not paid in time.");
let current = await orderAt(asked);
const ticket = JSON.parse(String(asked.init.body)).order.ticket_name as string;
const { note: seenThere } = pickup(current);
step("for the shop", current.state === "OPEN" && current.fulfillments[0].state === "PROPOSED" && seenThere === `${ticket}: ${NOTE}`, () => `an open pickup order, "${seenThere}", paid ${money(current.total_money.amount)}`, { status: 200, text: `${current.state}, ${current.fulfillments[0].state}, "${seenThere}"` });
const moved = Date.parse(pickup(current).pickup_at) - Date.parse(pickup(before).pickup_at);
note("the pickup time of an order for as soon as possible", Number.isNaN(moved) ? `"${pickup(before).pickup_at}" before the payment, "${pickup(current).pickup_at}" after it` : moved > 5_000 ? `counts from the payment: ${Math.round(moved / 1000)} seconds later than before it` : "counts from the order, not from the payment");
await wait(30_000);
note("after paying", cameBack ? "Square's page led you to the order's own page" : "nobody opened the order's own page; Square's last page should name its address");

// The shop's three buttons. The ones in its Dashboard write the same, and Square Point of Sale has no sandbox.
for (const [press, at, said] of [["In progress", "RESERVED", "accepted"], ["Ready", "PREPARED", "ready"], ["Picked up", "COMPLETED", "completed"]] as const) {
  const r = await change(current, { fulfillments: [{ uid: current.fulfillments[0].uid, state: at }] });
  const reads = await standing();
  step(`the shop's "${press}"`, r.status === 200 && reads === said, () => `the chat reads "${said}"`, { status: r.status, text: errors(r.json) || `the state is ${reads}` });
  current = r.json.order ?? current;
}

const left = await call("DELETE", "/v1/connect");
const over = await endOf(shop);
step("disconnected", left.status === 200 && over !== null, () => `Square no longer takes the shop's token, ${(over! / 1000).toFixed(1)} seconds later`, over === null ? { status: 200, text: "Square said yes, and still takes the shop's token" } : left);
stop(failed ? `${failed} step(s) went differently: the adapter needs a change there.` : "Square does everything the adapter relies on. Compare the notes with the README, under What is verified.");

function stop(why: string): never {
  console.log(`\n${why}`);
  process.exit(failed ? 1 : 0);
}
