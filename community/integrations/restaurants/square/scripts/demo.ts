// The whole adapter on your machine in one command, on the tests' pretend Square: no Square account, no BizPlug account,
// no database, no keys to make. It runs the adapter in development mode on 127.0.0.1 and plays everybody around it over
// HTTP, every BizPlug request signed with the development key: the shop connects and checks its menu; a customer gets a
// signed price, orders, pays on the pretend payment page and follows the order while the shop moves it on.
//   npm run demo                plays and exits (0 when every step answered as it should)
//   npm run demo -- --keep      then keeps serving on 127.0.0.1, and prints a connection token for conform.ts
// To click through it yourself instead: npm run try
import { createServer } from "node:net";
import { createCaller, devKeys, loadPrivateKey, payloadOf, run, type Answer } from "../../../kit/src/index.ts";
import { adapter } from "../src/app.ts";
import { inMoney } from "../src/price.ts";
import { browser as browserOn, submit, words, type Page } from "../test/browser.ts";
import { id, juniper } from "../test/shops.ts";
import { APPLICATION_ID, APPLICATION_SECRET, fakeSquare, type Json } from "../test/square.ts";

const keep = process.argv.includes("--keep");
const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
const port = Number(process.env.PORT) || (await freePort());
const base = `http://127.0.0.1:${port}`;
const shop = juniper();
const square = fakeSquare({ shops: [shop], redirectUrl: `${base}/oauth/callback` });
// The pretend Square answers at the sandbox's address: what this shell sets for the real one is left out.
const { SQUARE_API_BASE: _, ...shell } = process.env;
const running = await run([adapter], { argv: ["--dev"], env: { ...shell, SQUARE_APPLICATION_ID: APPLICATION_ID, SQUARE_APPLICATION_SECRET: APPLICATION_SECRET }, port, fetch: square.fetch, quiet: true });
const bizplug = createCaller({ baseUrl: base, listing: adapter.id, key: loadPrivateKey(devKeys(process.cwd()).BIZPLUG_DEV_SIGNING_KEY), kid: "bizplug-dev", contract: "order/1" });
console.log(`${adapter.id} on ${base} (order/1, DRAFT), on a pretend Square. Nothing here calls the real one.\n`);

let failed = 0;
/** One line for one step; `say` is only asked when it went well. */
function step(name: string, ok: boolean, say: () => string, r?: { status: number; text: string }) {
  if (!ok) failed++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${name}: ${ok ? say() : r ? `${r.status} ${words(r.text).slice(0, 300)}` : "no"}`);
}
const usd = (minor: number) => inMoney(minor, "USD", "en-US");

// ---------- connecting: the shop allows it at Square and checks its menu ----------

const RETURN = "https://www.bizplug.ai/portal/integrations/return";
async function connect(tell = step) {
  const shopkeeper = browserOn(bizplug.browse, base);
  const state = bizplug.state(RETURN);
  const start = await shopkeeper.go(`/connect?${new URLSearchParams({ state, return_url: RETURN })}`);
  tell("sign-in", Boolean(start.location?.startsWith("https://connect.squareupsandbox.com/oauth2/authorize?")), () => `on to Square's own page, which asks the shop for ${new URL(start.location!).searchParams.get("scope")!.split(" ").length} permissions`, start);
  const choice = await shopkeeper.go(square.signIn(start.location!, { shop }));
  const [capitolHill] = /\/connect\/check\?[^"]*location=[^"]*/.exec(choice.text) ?? [];
  tell("location", words(choice.text).includes("Capitol Hill") && Boolean(capitolHill), () => "the shop has several and chooses Capitol Hill", choice);
  const check = await shopkeeper.go(capitolHill!.replaceAll("&#38;", "&"));
  tell("check page", /What customers can order.*Latte.*from \$4\.75/.test(words(check.text)), () => `${check.text.match(/name="cat"/g)!.length} parts of its menu to tick, read from Square just now`, check);
  // Open around the clock, so that this works whenever you run it.
  const read = await shopkeeper.go(submit(check.text, { hours: "mon-sun 00:00-24:00", tips: "1" }));
  tell("hours", read.location === null && /Mon-Sun 12:00.AM-12:00.AM/.test(words(read.text)), () => "typed by the shop, and shown the way they were read before they count", read);
  const done: Page = await shopkeeper.go(submit(read.text));
  const code = done.location?.startsWith(RETURN) ? new URL(done.location).searchParams.get("code") : null;
  tell("back to BizPlug", Boolean(code), () => "with a one-time code", done);
  const c = await bizplug.call("POST", "/v1/connect/token", { body: { code, state } });
  tell("connect/token", c.status === 200, () => `"${c.json.label}"; the token is the connection itself, sealed`, c);
  return c.json?.connection_token as string;
}
const token = await connect();

// ---------- order/1 ----------

const call = (method: "GET" | "POST" | "DELETE", path: string, body?: object) => bizplug.call(method, path, { token, ...(body ? { body } : {}) }) as Promise<Answer & { json: Json }>;
const menu = await call("GET", "/v1/menu");
const latte = menu.json?.items?.find((i: Json) => i.name === "Latte");
step("menu", menu.status === 200 && Boolean(latte), () => `${menu.json.items.length} items in ${menu.json.categories.length} categories; a ${latte.name} from ${usd(latte.price)} in ${latte.variants.length} sizes, with ${latte.option_groups.map((g: Json) => g.name).join(" and ")}`, menu);

const PICKUP = { type: "pickup", when: "asap" };
const items = [{ item: id("ITEM", "Latte"), variant: id("ITEM_VARIATION", "Latte / Small"), options: [id("MODIFIER", "Milk / Oat milk")], quantity: 2 }, { item: id("ITEM", "Almond croissant"), quantity: 1 }];
const quote = (of: object[]) => call("POST", "/v1/quote", { items: of, fulfilment: PICKUP });
const many = await quote([{ item: id("ITEM", "Almond croissant"), quantity: 9 }]);
step("nine croissants", many.json?.problems?.[0]?.reason === "insufficient_stock", () => `cannot be had: ${many.json.problems[0].stock} are left`, many);
const q = await quote(items);
const offer = q.json?.offer && (payloadOf(q.json.offer.signature.jws) as Json);
step("quote", q.json?.state === "quoteable", () => `2 small lattes with oat milk and a croissant: ${usd(offer.price.subtotal)} and ${usd(offer.price.taxes[0].amount)} ${offer.price.taxes[0].label}, ${usd(offer.price.total)} signed to the cent`, q);

const order = (jws: string) => call("POST", "/v1/order", { method: "partner_link", offer: jws, items, fulfilment: PICKUP, note: "Extra hot, please." });
const paidAtSquare = () => [...square.orders.values()].filter((o) => o.tenders);
const placed = await order(q.json.offer.signature.jws);
step("order", placed.json?.state === "redirect" && !paidAtSquare().length, () => "a payment page at Square; the shop sees nothing of it yet", placed);
const again = await order(q.json.offer.signature.jws);
step("the same offer again", again.json?.url === placed.json?.url && square.links.size === 1, () => "the same page: one offer, one order", again);
const state = () => call("GET", `/v1/order/${placed.json?.id}`);
const held = await state();
step("not paid yet", held.json?.state === "held", () => "the chat can tell", held);

// ---------- the customer pays, and the shop makes it ----------

const customer = browserOn(bizplug.browse, base);
const { location: checkout } = await customer.go(new URL(placed.json.url).pathname);
const back = square.pay(checkout!, { tip: 300 });
const paid = await customer.go(back!);
const code = /<b aria-hidden="true">(\w{4})<\/b>/.exec(paid.text)?.[1];
step("paid", /Your order is in/.test(words(paid.text)) && Boolean(code), () => `Square sends the customer to the order's own page, with the code ${code} to say at the counter`, paid);
const [till] = paidAtSquare();
const { state: at, pickup_details: pickup } = till?.fulfillments[0] ?? {};
step("at the shop", at === "PROPOSED" && pickup.note === `BizPlug ${code}: Extra hot, please.`, () => `a paid pickup order for ${pickup.recipient.display_name}, "${pickup.note}"; ${usd(till.total_money.amount)} with the tip, nothing to collect`);
for (const [press, said] of [["accept", "accepted"], ["ready", "ready"], ["collected", "completed"]] as const) {
  square.counter(till.id, press);
  const s = await state();
  step(`the shop presses ${{ accept: "In progress", ready: "Ready", collected: "Picked up" }[press]}`, s.json?.state === said, () => `the chat reads "${said}"`, s);
}

// ---------- one that nobody pays for ----------

const q2 = await quote(items);
const second = await order(q2.json.offer.signature.jws);
const { location: unpaid } = await customer.go(new URL(second.json.url).pathname);
const gone = await call("DELETE", `/v1/order/${second.json.id}`);
step("a second order, withdrawn", gone.json?.state === "released" && square.pay(unpaid!) === null, () => "its payment page is closed: nobody can pay for it by mistake", gone);

// A connection of its own for conform.ts, so that its orders are not mixed with the demo's.
const kept = keep && !failed ? await connect(() => undefined) : "";
const left = await call("DELETE", "/v1/connect");
const after = await call("GET", "/v1/status");
step("disconnect", left.status === 200 && after.status === 401, () => "the token opens nothing any more", after);

console.log(failed ? `\n${failed} step(s) failed.` : "\nEverything BizPlug, the shop and the customer need answered.");
if (kept) {
  console.log(`Still serving on ${base}. Ctrl+C stops it.\nA connection token for node ../../kit/bin/conform.ts ${base} --contract order/1 --dev --insecure-local --write --listing listing/square.json --token:\n${kept}`);
  process.once("SIGINT", () => void running.close().finally(() => process.exit(0)));
} else {
  await running.close();
  process.exit(failed ? 1 : 0);
}
