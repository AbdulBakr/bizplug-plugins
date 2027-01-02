// scripts/sandbox.ts is for Square's own sandbox, where no test can go. Here it plays through on the pretend Square, so
// that whoever runs it there learns something about Square, and not about the script.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Answer } from "../../../kit/src/index.ts";
import { browser, submit, words } from "./browser.ts";
import { juniper, location } from "./shops.ts";
import { APPLICATION_ID, APPLICATION_SECRET, SCOPES, fakeSquare, squareError, type FakeSquare, type Options, type Shop } from "./square.ts";

const SCRIPT = fileURLToPath(new URL("../scripts/sandbox.ts", import.meta.url));
const listen = async (server: Server, port = 0) => {
  server.listen(port, "localhost");
  await Promise.race([once(server, "listening"), once(server, "error").then(([e]) => Promise.reject(e))]);
  return (server.address() as AddressInfo).port;
};
/** A free port whose next one is free as well, and not among those a system hands out to whoever asks next. */
async function twoPorts(): Promise<number> {
  for (;;) {
    const port = 20_000 + 2 * randomInt(5_000);
    const [one, two] = [createServer(), createServer()];
    try {
      await listen(one, port);
      await listen(two, port + 1);
      return port;
    } catch {
      // Somebody has one of them: try others.
    } finally {
      one.close();
      two.close();
    }
  }
}

/** The account Square makes for every new application: a location, and nothing to sell. */
const newAccount = (): Shop => ({
  merchant: "MLNEWACCOUNT",
  locations: [location("Default Test Account", { merchant_id: "MLNEWACCOUNT", country: "US", currency: "USD", timezone: "Etc/UTC", address: { address_line_1: "1600 Pennsylvania Ave NW", locality: "Washington", administrative_district_level_1: "DC", postal_code: "20500", country: "US" } })],
  objects: [],
  counts: new Map(),
  rules: [],
  charges: [],
});

/** Runs the script and does what it asks for: signs in at Square, types the pickup hours, pays. */
async function play(shop: Shop, o: { on?: Options["on"]; own?: string } = {}) {
  let square!: FakeSquare;
  let origin = "";
  const behind = createServer(async (req, res) => {
    const url = `${origin}${req.url}`;
    // Whoever comes to the sign-in page allows everything.
    if (req.url!.startsWith("/oauth2/authorize")) return void res.writeHead(302, { location: square.signIn(url) }).end();
    let body = "";
    for await (const c of req) body += c;
    const r = await square.fetch(url, { method: req.method!, headers: req.headers as Record<string, string>, ...(body ? { body } : {}) });
    res.writeHead(r.status, { "content-type": "application/json" }).end(await r.text());
  });
  origin = `http://localhost:${await listen(behind)}`;
  const port = await twoPorts();
  const [adapter, bizplug] = [`http://localhost:${port}`, `http://localhost:${port + 1}`];
  square = fakeSquare({ origin, shops: [shop], redirectUrl: `${adapter}/oauth/callback`, on: o.on });
  if (o.own) square.access.set(o.own, { merchant: shop.merchant, scopes: [...SCOPES, "ITEMS_WRITE", "INVENTORY_WRITE"], refresh: "", until: Infinity });

  const { ADAPTER_BASE_URL: _, STORE_URL: __, ...shell } = process.env;
  const script = spawn(process.execPath, [SCRIPT], { env: { ...shell, PORT: String(port), SQUARE_API_BASE: origin, SQUARE_APPLICATION_ID: APPLICATION_ID, SQUARE_APPLICATION_SECRET: APPLICATION_SECRET, SQUARE_ACCESS_TOKEN: o.own ?? "" } });
  let printed = "";
  const until = (text: string) =>
    new Promise<void>((ok, no) => {
      const look = () => printed.includes(text) && ok();
      script.stdout.on("data", look);
      script.once("exit", () => no(new Error(`it ended before saying "${text}":\n${printed}`)));
      look();
    });
  for (const from of [script.stdout, script.stderr]) from.setEncoding("utf8").on("data", (s: string) => (printed += s));
  const ended = once(script, "exit");
  const open = async (address: string, headers: Record<string, string> = {}): Promise<Answer> => {
    const r = await fetch(address, { headers, redirect: "manual" });
    const text = await r.text();
    return { status: r.status, headers: r.headers, text, json: null };
  };
  const to = async (address: string) => (await open(address)).headers.get("location")!;
  try {
    await until("open " + bizplug);
    const person = browser((path, headers) => open(adapter + path, headers), adapter);
    const signIn = await person.go(await to(bizplug));
    let menu = await person.go(await to(signIn.location!));
    // Square did not take what the adapter sent it: the page has a way back to the sign-in.
    if (menu.status === 400) menu = await person.go(await to((await person.press(menu, "Go back to Square")).location!));
    const choice = /\/connect\/check\?[^"]*location=[^"]*/.exec(menu.text)?.[0].replaceAll("&#38;", "&");
    const read = await person.go(submit(choice ? (await person.go(choice)).text : menu.text, { hours: "mon-sun 00:00-24:00" }));
    const done = await person.go(submit(read.text));
    assert.match(done.location ?? words(done.text), new RegExp(`^${bizplug}/return\\?`));
    assert.match((await open(done.location!)).text, /^Connected: /);
    await until(`${bizplug}/pay`);
    const page = await person.go(await to(`${bizplug}/pay`));
    const back = square.pay(page.location!);
    assert.ok(back, `there is nothing to pay at ${page.location}`);
    assert.equal((await person.go(back)).status, 200);
    const [code] = await ended;
    return { code: code as number, printed };
  } finally {
    script.kill();
    behind.close();
  }
}
const lines = (printed: string, mark: string) => printed.split("\n").filter((l) => l.startsWith(`  ${mark}  `)).map((l) => l.slice(8));

test("the sandbox script fills a new account's menu, plays through, and says what it learned", { timeout: 60_000 }, async () => {
  const { code, printed } = await play(newAccount(), { own: "EAAAthe-accounts-own-token" });
  assert.equal(code, 0, printed);
  assert.deepEqual(lines(printed, "FAIL"), []);
  assert.deepEqual(
    lines(printed, "ok  ").map((l) => l.split(":")[0]),
    ["test menu", "connected", "location", "menu", "category", "search", "an access that ended", "one more than there is", "price", "order", "for a chosen time", "unpaid", "the same request once more", "withdrawn", "a refused card, then withdrawn", "paid", "for the shop", `the shop's "In progress"`, `the shop's "Ready"`, `the shop's "Picked up"`, "disconnected"],
  );
  // A small latte with oat milk for 5.65, and a biscuit for 3.33 less a tenth (0.33); 10.25% of 5.65 is 0.58, of 3.00 it is 0.31.
  assert.match(printed, /price: BizPlug test latte and BizPlug test biscuit: \$8\.98, less \$0\.33 \(Biscuit day\), tax \$0\.89 \(Test tax\), \$9\.54 in all/);
  assert.match(printed, /category: "BizPlug test menu" holds BizPlug test latte/);
  assert.match(printed, /for the shop: an open pickup order, "BizPlug \w{4}: We are two, arriving by bike\.", paid \$9\.54/);
  assert.match(printed, /note {2}an order without anybody's name: taken at once/);
  assert.match(printed, /note {2}after a refused card: the order is OPEN; deleting its page did not cancel it, the adapter did/);
  assert.match(printed, /note {2}after paying: Square's page led you to the order's own page/);
  assert.match(printed, /note {2}ways to pay, as Square repeats them: \{"bank_account":false\}/);
  // Nothing that opens an account is printed.
  assert.ok(!printed.includes(APPLICATION_SECRET));
  assert.doesNotMatch(printed, /EAAA|EQAA|squ_/);
});

test("it tells where Square does something else, and goes on", { timeout: 60_000 }, async () => {
  const { code, printed } = await play(juniper(), {
    on: (c) => {
      const recipient = c.body?.order?.fulfillments?.[0]?.pickup_details?.recipient;
      if (c.method === "POST" && c.path.endsWith("/payment-links") && !recipient) return squareError(400, "MISSING_REQUIRED_PARAMETER", "A name is needed.", "order.fulfillments[0].pickup_details.recipient.display_name");
      if (c.method === "PUT" && c.body.order.fulfillments?.[0].state === "PREPARED") return squareError(400, "INVALID_VALUE", "Not from here.", "order.fulfillments[0].state");
      return undefined;
    },
  });
  assert.equal(code, 1, printed);
  assert.match(printed, /note {2}an order without anybody's name: refused \(400 MISSING_REQUIRED_PARAMETER at order\.fulfillments\[0\]\.pickup_details\.recipient\.display_name \(A name is needed\.\)\), taken with a name/);
  assert.deepEqual(lines(printed, "FAIL").map((l) => l.split(";")[0]), [`the shop's "Ready": 400 INVALID_VALUE at order.fulfillments[0].state (Not from here.)`]);
  assert.match(printed, /1 step\(s\) went differently: the adapter needs a change there\./);
});

test("it tells when an order that nobody paid cannot be cancelled after a refused card", { timeout: 60_000 }, async () => {
  const { code, printed } = await play(juniper(), { on: (c) => (c.method === "PUT" && c.body.order.state === "CANCELED" ? squareError(400, "INVALID_VALUE", "Not together.", "order.state") : undefined) });
  assert.equal(code, 1, printed);
  assert.deepEqual(lines(printed, "FAIL").map((l) => l.split(":")[0]), ["a refused card, then withdrawn"]);
  assert.match(printed, /withdrawn: 503 .*, a good card afterwards: 200; Square's last refusal: PUT \/v2\/orders\/\w+ 400 INVALID_VALUE at order\.state \(Not together\.\)/);
});

test("Square ends an access a moment after it says so: the script waits for that", { timeout: 60_000 }, async () => {
  let still = 0;
  const { code, printed } = await play(juniper(), {
    on: (c) => {
      if (c.path === "/oauth2/revoke") still = 2;
      return c.method === "GET" && c.path === "/v2/locations" && still-- > 0 ? new Response(JSON.stringify({ locations: [] }), { status: 200 }) : undefined;
    },
  });
  assert.equal(code, 0, printed);
  assert.match(printed, /ok {4}an access that ended: the adapter got a new one by itself, and the chat noticed nothing/);
  const [, seconds] = /ok {4}disconnected: Square no longer takes the shop's token, (\d+\.\d) seconds later/.exec(printed) ?? [];
  assert.ok(Number(seconds) >= 0.6, printed);
});

test("it tells when a menu lost its categories, and when a disconnect ends nothing", { timeout: 60_000 }, async () => {
  const shop = juniper();
  const categories = new Set(shop.objects.filter((o) => o.type === "CATEGORY").map((o) => o.id));
  const answer = (json: object) => new Response(JSON.stringify(json), { status: 200 });
  const { code, printed } = await play(shop, {
    on: (c) => {
      if (c.path === "/oauth2/revoke" && c.body.merchant_id) return answer({ success: true });
      return c.path.endsWith("/catalog/batch-retrieve") && c.body.object_ids.some((id: string) => categories.has(id)) ? answer({}) : undefined;
    },
  });
  assert.equal(code, 1, printed);
  const [lost, open, ...more] = lines(printed, "FAIL");
  assert.match(lost, /^category: 200 \w.* is in none, and at Square in \d/);
  assert.match(open, /^disconnected: 200 Square said yes, and still takes the shop's token/);
  assert.deepEqual(more, []);
});

test("a sign-in Square refuses is told in the terminal with the reason, and can be repeated", { timeout: 60_000 }, async () => {
  let asked = 0;
  // Square's sign-in has errors of an older form as well.
  const refusals = [squareError(401, "UNAUTHORIZED", "Wrong client secret."), new Response(JSON.stringify({ message: "Not Authorized", type: "service.not_authorized" }), { status: 401 })];
  for (const said of [/Square refused: POST \/oauth2\/token 401 UNAUTHORIZED \(Wrong client secret\.\)/, /Square refused: POST \/oauth2\/token 401 Not Authorized/]) {
    const refusal = refusals.shift();
    asked = 0;
    const { code, printed } = await play(juniper(), { on: (c) => (c.path === "/oauth2/token" && !asked++ ? refusal : undefined) });
    assert.equal(code, 0, printed);
    assert.match(printed, said);
    assert.ok(!printed.includes(APPLICATION_SECRET));
  }
});

test("Square does not answer for a moment while the script waits for the payment: it goes on waiting", { timeout: 60_000 }, async () => {
  let [links, looked] = [0, 0];
  const { code, printed } = await play(juniper(), {
    on: (c) => {
      if (c.path.endsWith("/payment-links") && c.method === "POST") links++;
      // The fourth request makes the page to pay at (the second repeats the first). The script reads its order once itself, then asks the adapter: that is the second look.
      return links === 4 && c.method === "GET" && c.path.startsWith("/v2/orders/") && ++looked === 2 ? squareError(503, "SERVICE_UNAVAILABLE", "Try again.") : undefined;
    },
  });
  assert.ok(looked > 2);
  assert.equal(code, 0, printed);
  assert.match(printed, /ok {4}paid: the chat can tell/);
});

test("the pair for real shops is refused", async () => {
  const script = spawn(process.execPath, [SCRIPT], { env: { ...process.env, SQUARE_APPLICATION_ID: "sq0idp-abcdefghijklmnop", SQUARE_APPLICATION_SECRET: "a-secret" } });
  let said = "";
  script.stderr.setEncoding("utf8").on("data", (s: string) => (said += s));
  assert.deepEqual([(await once(script, "exit"))[0], /The pair for real shops is refused here/.test(said)], [1, true]);
});
