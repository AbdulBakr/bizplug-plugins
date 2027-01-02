/** Connecting: Square's own sign-in, the choice of a location, the page to check, and the way back to BizPlug. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryKv, missingNeeds } from "../../../kit/src/index.ts";
import { adapter, createSquare } from "../src/app.ts";
import { DAY, MIN, RETURN, altered, keys, kinds, lasting, line, makeApp, reported, settled, submit, words } from "./helpers.ts";
import { SEATTLE, fernAndRye, hoshi, juniper } from "./shops.ts";
import { API, APPLICATION_ID, APPLICATION_SECRET, SCOPES, squareError } from "./square.ts";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const sentence = /Start again from Integrations in your BizPlug portal\./;

test("without its Square application the adapter says which settings are missing", () => {
  const { env } = makeApp();
  for (const name of ["SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET"]) assert.throws(() => createSquare({ ...env, [name]: " " }, {}), /Set SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET/);
  assert.throws(() => createSquare({ ...env, SQUARE_API_BASE: "http://connect.example" }, {}), /SQUARE_API_BASE must be https/);
});

test("tried out on this machine without one, it starts, and the page to connect says what to set", async () => {
  for (const name of ["SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET"]) {
    const { page } = await makeApp({ env: { ADAPTER_BASE_URL: "http://127.0.0.1:8787", [name]: "" } }).start();
    assert.equal(page.status, 503, name);
    assert.match(words(page.text), /set SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET/);
  }
});

test("on a server it wants a store that survives a restart: a forgotten payment page stays open for good", () => {
  const { env } = makeApp();
  assert.throws(() => createSquare(env, { store: new MemoryKv() }), /STORE_URL/);
  assert.ok(createSquare(env, { store: lasting(new MemoryKv()) }));
  assert.ok(createSquare({ ...env, ADAPTER_BASE_URL: "http://127.0.0.1:8787" }, {}), "a try-out on this machine needs none");
  // Beside other adapters it is left out, and says why, rather than stopping them all.
  assert.deepEqual([adapter.id, adapter.create(env, { store: lasting(new MemoryKv()) }).contract], ["square", "order/1"]);
  assert.deepEqual(missingNeeds(adapter.needs, {}, { durable: false }), ["SQUARE_APPLICATION_ID", "SQUARE_APPLICATION_SECRET", "a durable STORE_URL"]);
});

test("a sandbox application talks to Square's sandbox, any other to the real Square", () => {
  const { env, cfg } = makeApp();
  assert.equal(cfg.square.api, API);
  assert.equal(createSquare({ ...env, SQUARE_APPLICATION_ID: "sq0idp-abcdefghijklmnop" }, { store: lasting(new MemoryKv()) }).cfg.square.api, "https://connect.squareup.com");
});

test("the shop's browser goes to Square's permission page, which is asked for what the adapter uses and nothing else", async () => {
  const app = makeApp();
  const { page, authorize } = await app.start();
  const u = new URL(authorize);
  assert.equal(page.status, 302);
  assert.equal(u.origin + u.pathname, `${API}/oauth2/authorize`);
  assert.equal(u.searchParams.get("client_id"), APPLICATION_ID);
  assert.deepEqual(u.searchParams.get("scope")!.split(" ").sort(), [...SCOPES].sort());
  assert.ok(!authorize.includes(APPLICATION_SECRET));
  assert.match(page.headers.get("set-cookie")!, /; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  assert.equal(page.headers.get("cache-control"), "no-store");
});

test("whoever is signed in to Square on a shared computer is asked who they are; the sandbox knows no such question", async () => {
  assert.equal(new URL((await makeApp().start()).authorize).searchParams.has("session"), false);
  const real = makeApp({ env: { SQUARE_APPLICATION_ID: "sq0idp-abcdefghijklmnop" } });
  const u = new URL((await real.start()).authorize);
  assert.deepEqual([u.origin, u.searchParams.get("session")], ["https://connect.squareup.com", "false"]);
});

test("a link BizPlug did not sign, an old one and a used one lead nowhere", async () => {
  const app = makeApp();
  const used = await app.start();
  for (const state of [app.stranger.state(RETURN), app.bizplug.state(RETURN, { exp: Math.floor(app.time.now() / 1000) - 1 }), app.bizplug.state("https://evil.example/return"), used.state, "x"]) {
    const { page } = await app.start(app.browser(), state);
    assert.equal(page.status, 400);
    assert.equal(page.location, null);
    assert.match(words(page.text), sentence);
  }
});

test("a shop with one location goes from Square straight to the page to check, which can be opened again", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { page, b } = await app.signIn();
  assert.equal(page.status, 200);
  assert.match(words(page.text), /Fern & Rye/);
  assert.match(words(page.text), /18 Exmouth Market, London EC1R 4QE/);
  // Connect goes on to BizPlug, and a browser holds a form to the addresses its page names.
  assert.match(page.headers.get("content-security-policy") ?? "", /form-action 'self' https:\/\/www\.bizplug\.ai;/);
  const again = await b.go(page.path);
  assert.equal(again.status, 200);
  assert.equal(words(again.text), words(page.text));
});

test("a shop with several chooses one; closed ones and ones that take no cards are named, with the reason", async () => {
  const app = makeApp();
  app.shop.locations[2].capabilities = [];
  const { page } = await app.signIn();
  const text = words(page.text);
  assert.match(text, /Capitol Hill 1401 11th Ave, Seattle, WA 98122/);
  assert.match(text, /Ballard 5214 Ballard Ave NW, Seattle, WA 98107/);
  assert.match(text, /These cannot be chosen Juniper Coffee, Farmers market cart: Square does not take card payments there Juniper Coffee, Old roastery: closed in Square$/);
  assert.equal([...page.text.matchAll(/href="[^"]*location=/g)].length, 2);
});

test("when every location can be chosen, nothing is said about others", async () => {
  const shop = juniper();
  shop.locations.pop();
  const { page } = await makeApp({ shop }).signIn();
  assert.match(words(page.text), /Which location is this plug-in for\?.* Farmers market cart$/);
  assert.doesNotMatch(page.text, /cannot be chosen|<ul><\/ul>/);
});

test("the location can be chosen again from the page to check, when there is another one", async () => {
  const app = makeApp();
  app.shop.locations[2].capabilities = [];
  const s = await app.check("Capitol Hill");
  const choice = await s.b.press(s.page, "Choose another location");
  assert.match(words((await s.b.press(choice, "Ballard")).text), /Juniper Coffee, Ballard/);
  assert.doesNotMatch((await makeApp({ shop: fernAndRye() }).signIn()).page.text, /another location/);
});

test("a location nobody was offered is not connected, whatever the address says", async () => {
  const app = makeApp();
  const s = await app.check("Capitol Hill");
  for (const location of [app.shop.locations[3].id, "LSOMEBODYELSE", ""]) {
    const done = await app.finish(s, { location });
    assert.equal(done.location, null, location);
    assert.match(words(done.text), /Which location is this plug-in for/, location);
  }
});

test("nothing is connected that the shop has not seen: the last step on its own leads to the page to check", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { b, page } = await app.signIn();
  const [path, filled] = submit(page.text).split("?");
  const [attempt, location] = ["attempt", "location"].map((name) => new URLSearchParams(filled).get(name)!);
  const seen = await b.go(`${path}?${new URLSearchParams({ attempt, location })}`);
  assert.deepEqual([seen.status, seen.location], [200, null]);
  assert.match(words(seen.text), /What customers can order/);
  assert.ok((await b.go(submit(seen.text))).location?.startsWith(RETURN));
});

test("a shop whose locations cannot be used is told why, and nothing is connected", async () => {
  const shop = fernAndRye();
  shop.locations[0].capabilities = [];
  const { page } = await makeApp({ shop }).signIn();
  assert.equal(page.status, 400);
  assert.match(words(page.text), /Fern & Rye: Square does not take card payments there/);
});

test("Deny at Square connects nothing, and trying again is one press", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { page, b } = await app.signIn({ deny: true });
  assert.equal(page.status, 400);
  assert.match(words(page.text), /nothing was connected/);
  const again = await b.press(page, "Go back to Square");
  assert.ok(again.location!.startsWith(`${API}/oauth2/authorize?`));
  const check = await b.go(app.square.signIn(again.location!));
  assert.equal(check.status, 200);
});

test("what comes back from Square is taken once, in the browser that began, within its time", async () => {
  const app = makeApp({ shop: fernAndRye() });
  // Another browser, without the cookie.
  const a = await app.start();
  assert.equal((await app.browser().go(app.square.signIn(a.authorize))).status, 400);
  // Twice in the right one.
  const s = await app.signIn();
  assert.equal((await s.b.go(s.back)).status, 400);
  // The check page of somebody else's attempt.
  assert.equal((await app.browser().go(s.page.path)).status, 400);
  // Too late.
  const late = await app.signIn();
  app.time.advance(16 * MIN);
  const over = await late.b.go(late.page.path);
  assert.equal(over.status, 400);
  assert.match(words(over.text), sentence);
  // A return nobody asked for.
  assert.match(words((await app.browser().go("/oauth/callback?code=x")).text), /begin at Integrations in your BizPlug portal/);
});

test("an attempt opens with its own cookie only, which lasts as long as the attempt", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const first = await app.start();
  assert.match(first.page.headers.get("set-cookie")!, /^bizplug_square_[\w-]+=[\w-]{32}; Max-Age=900; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  const s = await app.signIn();
  const [[name, { value }]] = s.b.jar;
  const as = async (cookie: string) => (await app.bizplug.browse(s.page.path, { cookie })).status;
  for (const own of [`${name}=${value}`, `theme=dark; ${name}=${value}; seen=1`]) assert.equal(await as(own), 200, own);
  for (const other of ["", name, `${name}=`, `${name}=${altered(value, 5)}`, `${name}=${value}A`, `x${name}=${value}`]) assert.equal(await as(other), 400, other);
  for (const id of ["", "x", "(((((((((((((((((", "../state", "A".repeat(65), altered(name.slice(-32), 3)]) assert.equal((await s.b.go(`/connect/check?attempt=${encodeURIComponent(id)}`)).status, 400, id);
  const stranger = await app.browser().go(s.page.path.replace("/check", "/square"));
  assert.equal(stranger.status, 400);
  assert.match(words(stranger.text), sentence);
});

test("of two trips to Square in one attempt only the last one's return is taken", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { b, authorize } = await app.start();
  const [attempt, trip] = new URL(authorize).searchParams.get("state")!.split(".");
  const again = (await b.go(`/connect/square?attempt=${attempt}`)).location!;
  const back = async (state: string) => (await b.go(`/oauth/callback?${new URLSearchParams({ state, code: "sandbox-sq0cgb-somebody-elses" })}`)).status;
  for (const state of ["", attempt, `${attempt}.`, `.${trip}`, `${attempt}.short`, `${attempt}.${altered(trip, 3)}`]) assert.equal(await back(state), 400, state);
  assert.equal((await b.go(app.square.signIn(authorize))).status, 400);
  assert.equal(app.square.to("/oauth2/token").length, 0);
  assert.equal((await b.go(app.square.signIn(again))).status, 200);
});

test("Square does not answer when the shop comes back: a page says so, and one press signs in again", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { b, authorize } = await app.start();
  app.square.hook.on = () => "down";
  const page = await b.go(app.square.signIn(authorize));
  assert.equal(page.status, 503);
  assert.match(words(page.text), /Square is not answering/);
  app.square.hook.on = undefined;
  assert.equal((await b.go(app.square.signIn((await b.press(page, "Go back to Square")).location!))).status, 200);
});

test("the permission is taken back while the page to check is open: it says so, and one press signs in again", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const s = await app.signIn();
  app.square.disconnect(app.shop.merchant);
  const page = await app.finish(s);
  assert.equal(page.status, 400);
  assert.match(words(page.text), /no longer gives access/);
  assert.equal((await s.b.go(app.square.signIn((await s.b.press(page, "Go back to Square")).location!))).status, 200);
});

test("a page opened twice at the same moment, Connect pressed twice or a code exchanged twice makes one connection", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { b, state, authorize } = await app.start();
  const back = app.square.signIn(authorize);
  const pages = await Promise.all([b.go(back), b.go(back)]);
  assert.deepEqual(pages.map((p) => p.status).sort(), [200, 400]);
  assert.equal(app.square.to("/oauth2/token").length, 1);
  const s = { b, state, page: pages.find((p) => p.status === 200)! };
  const pressed = await Promise.all([app.finish(s), app.finish(s)]);
  assert.deepEqual(pressed.map((p) => p.status).sort(), [302, 400]);
  const done = pressed.find((p) => p.status === 302)!;
  assert.deepEqual((await Promise.all([1, 2, 3].map(() => app.exchange(done, s.state)))).map((r) => r.status).sort(), [200, 400, 400]);
});

test("what BizPlug sends for a connection is looked at before it is used", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const s = await app.signIn();
  const code = new URL((await app.finish(s)).location!).searchParams.get("code")!;
  const exchange = (body: object) => app.bizplug.call("POST", "/v1/connect/token", { body });
  for (const body of [{}, { code }, { state: s.state }, { code: "", state: s.state }, { code: 5, state: s.state }, { code: "A".repeat(513), state: s.state }, { code, state: "" }, { code, state: [s.state] }]) {
    const r = await exchange(body);
    assert.deepEqual([r.status, r.json.error.message], [400, "code and state are required."], JSON.stringify(body));
  }
  assert.equal((await exchange({ code, state: s.state })).status, 200);
});

test("nothing of the attempt is kept once the connection is made", async () => {
  const app = makeApp();
  const held = () => ["attempt", "code", "access"].filter((kind) => kinds(app.store).has(kind));
  const s = await app.check("Capitol Hill");
  assert.deepEqual(held(), ["attempt"]);
  const done = await app.finish(s);
  assert.deepEqual(held(), ["code"]);
  await app.exchange(done, s.state);
  assert.deepEqual(held(), ["access"]);
});

test("at a path of a shared address, as server.mts runs it, everything stays below that path", async () => {
  const base = "https://adapters.example.com/square";
  const app = makeApp({ env: { ADAPTER_BASE_URL: base } });
  const s = await app.check("Capitol Hill");
  assert.deepEqual([...s.b.jar.values()].map((c) => c.path), ["/square"]);
  const own = (html: string) => {
    const all = [...html.matchAll(/ (?:href|action)="((?:https:\/\/adapters\.example\.com|\/)[^"]*)"/g)].map((m) => m[1]);
    for (const to of all) assert.match(to, /^(?:https:\/\/adapters\.example\.com)?\/square\//);
    return all.length;
  };
  assert.equal(own(s.page.text), 2);
  const done = await app.finish(s);
  assert.match(done.headers.get("set-cookie")!, /=; Max-Age=0; Path=\/square;/);
  const token = (await app.exchange(done, s.state)).json.connection_token;
  const made = await app.checkout(token, [line("Drip coffee")]);
  assert.ok(made.url.startsWith(`${base}/go/`), made.url);
  const waiting = await app.browser().go(app.square.checkout(made.square)!.link.checkout_options.redirect_url);
  assert.equal(own(waiting.text), 1);
  app.time.advance(MIN);
  const back = app.square.pay(made.square)!;
  assert.ok(back.startsWith(`${base}/order/`), back);
  assert.match(words((await app.browser().go(back)).text), /Your order is in/);
});

test("the adapter's own store does not answer: the shop gets a page with a way on, not a line of code", async () => {
  const app = makeApp();
  const store = app.store as Required<typeof app.store>;
  const add = store.add.bind(store);
  store.add = async () => {
    throw new Error("the store is away");
  };
  const { page, b } = await app.start();
  assert.equal(page.status, 503);
  assert.match(page.headers.get("content-type") ?? "", /text\/html/);
  assert.deepEqual(reported(), ["bizplug-square: unexpected error Error"]);
  store.add = add;
  assert.equal(new URL((await b.press(page, "Try again")).location!).pathname, "/oauth2/authorize");
});

test("while the store does not answer nothing is called expired: the same page and the same code work a moment later", async () => {
  const app = makeApp();
  const s = await app.check("Capitol Hill");
  const store = app.store as Required<typeof app.store>;
  const get = store.get.bind(store);
  const away = async () => {
    throw new Error("the store is away");
  };
  store.get = away;
  assert.equal((await app.finish(s)).status, 503);
  store.get = get;
  const add = store.add.bind(store);
  store.add = away;
  const page = await app.finish(s);
  assert.equal(page.status, 503);
  assert.doesNotMatch(page.text, /the store is away/);
  store.add = add;
  const done = await app.finish(s);
  assert.ok(done.location?.startsWith(RETURN), done.text);
  store.get = away;
  const r = await app.exchange(done, s.state);
  assert.equal(r.status, 503, r.text);
  store.get = get;
  assert.equal((await app.exchange(done, s.state)).status, 200);
  assert.equal(reported().length, 3);
});

test("Square's code ran out: one more sign-in, not a dead end", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const { b, authorize } = await app.start();
  const back = app.square.signIn(authorize);
  app.time.advance(6 * MIN);
  const page = await b.go(back);
  assert.equal(page.status, 400);
  assert.match(words(page.text), /took too long/);
  const again = await b.press(page, "Go back to Square");
  assert.equal((await b.go(app.square.signIn(again.location!))).status, 200);
});

test("the shop goes back to BizPlug with a one-time code, which gives the connection once", async () => {
  const app = makeApp();
  const s = await app.check("Capitol Hill");
  const done = await app.finish(s);
  const back = new URL(done.location!);
  assert.equal(back.origin + back.pathname, RETURN);
  assert.equal(back.searchParams.get("state"), s.state);
  assert.match(done.headers.get("set-cookie")!, /Max-Age=0/);
  assert.equal(done.headers.get("referrer-policy"), "no-referrer");

  const code = back.searchParams.get("code")!;
  const first = await app.exchange(done, s.state);
  assert.equal(first.status, 200);
  assert.equal(first.json.label, "Square: Juniper Coffee, Capitol Hill");
  assert.match(first.json.connection_token, /^squ_/);
  assert.equal((await app.bizplug.call("POST", "/v1/connect/token", { body: { code, state: s.state } })).status, 400);
  // Pressing Connect twice makes no second connection.
  assert.equal((await app.finish(s)).status, 400);
});

test("a code with another state, or after ten minutes, gives nothing", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const one = await app.check();
  const done = await app.finish(one);
  assert.equal((await app.exchange(done, "another")).status, 400);
  assert.equal((await app.exchange(done, one.state)).status, 400);
  for (const [ms, status] of [[10 * MIN - 1, 200], [10 * MIN, 400]] as const) {
    const two = await app.check();
    const late = await app.finish(two);
    app.time.advance(ms);
    assert.equal((await app.exchange(late, two.state)).status, status);
  }
});

test("the location is the shop as its customers know it, with the hours it keeps in Square", async () => {
  const app = makeApp();
  const token = await app.connect({ lead: "20" });
  const r = await app.get(token, "/v1/location");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, {
    id: SEATTLE,
    name: "Juniper Coffee",
    currency: "USD",
    timezone: "America/Los_Angeles",
    address: { line1: "1401 11th Ave", city: "Seattle", postal_code: "98122", country: "US" },
    phone: "+1 206-555-0142",
    website: "https://junipercoffee.example",
    hours: [
      ...["mon", "tue", "wed", "thu", "fri"].map((day) => ({ day, open: "07:00", close: "18:00" })),
      ...["sat", "sun"].map((day) => ({ day, open: "08:00", close: "17:00" })),
    ],
    fulfilment: ["pickup"],
    methods: ["partner_link"],
    lead_minutes: 20,
  });
  // Changed in Square: the plug-in knows without anybody connecting again.
  app.shop.locations[0].business_hours = { periods: [{ day_of_week: "MON", start_local_time: "09:00:00", end_local_time: "12:00:00" }] };
  assert.deepEqual((await app.get(token, "/v1/location")).json.hours, [{ day: "mon", open: "09:00", close: "12:00" }]);
  // What Square does not have is not there, rather than empty.
  for (const key of ["phone_number", "website_url", "address"]) delete app.shop.locations[0][key];
  assert.deepEqual(Object.keys((await app.get(token, "/v1/location")).json), Object.keys(r.json).filter((key) => !["phone", "website", "address"].includes(key)));
});

test("a bar that closes at two in the morning is open after midnight", async () => {
  const shop = fernAndRye();
  shop.locations[0].business_hours = { periods: [{ day_of_week: "FRI", start_local_time: "18:00:00", end_local_time: "02:00:00" }, { day_of_week: "SAT", start_local_time: "12:00:00", end_local_time: "00:00:00" }] };
  const app = makeApp({ shop });
  const token = await app.connect();
  assert.deepEqual((await app.get(token, "/v1/location")).json.hours, [
    { day: "fri", open: "18:00", close: "24:00" },
    { day: "sat", open: "00:00", close: "02:00" },
    { day: "sat", open: "12:00", close: "24:00" },
  ]);
});

test("without hours nobody can be promised a time, so the shop is asked for them and keeps what it filled in", async () => {
  const app = makeApp();
  const s = await app.check("Farmers market cart");
  const page = await app.finish(s, { lead: "25" });
  assert.equal(page.status, 400);
  assert.match(words(page.text), /has no opening hours in Square/);
  assert.match(page.text, /name="lead"[^>]*value="25"/);
  const wrong = await s.b.go(submit(page.text, { hours: "whenever" }));
  assert.equal(wrong.status, 400);
  assert.match(words(wrong.text), /cannot be read\. Write them like this: Mon-Fri 10:00 AM-2:00 PM/);
  assert.match(wrong.text, /value="whenever"/);
  const read = await s.b.go(submit(wrong.text, { hours: "sat 09:00-14:00; sun 09:00-12:00 13:00-15:00" }));
  const done = await s.b.go(submit(read.text));
  const token = (await app.exchange(done, s.state)).json.connection_token;
  assert.deepEqual((await app.get(token, "/v1/location")).json.hours, [
    { day: "sat", open: "09:00", close: "14:00" },
    { day: "sun", open: "09:00", close: "12:00" },
    { day: "sun", open: "13:00", close: "15:00" },
  ]);
});

test("a week with breakfast, lunch and dinner at other times every day fits", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const s = await app.signIn();
  const read = await app.finish(s, { hours: ` ${DAYS.map((d, i) => `${d} 07:0${i}-10:00 11:30-14:30 17:30-21:30`).join("; ")} ` });
  const done = await app.finish({ ...s, page: read });
  const token = (await app.exchange(done, s.state)).json.connection_token;
  const { hours } = (await app.get(token, "/v1/location")).json;
  assert.equal(hours.length, 21);
  assert.deepEqual(hours.at(-3), { day: "sun", open: "07:06", close: "10:00" });
  assert.deepEqual(hours.at(-1), { day: "sun", open: "17:30", close: "21:30" });
});

test("minutes to prepare are a whole number the shop can keep", async () => {
  const app = makeApp({ shop: fernAndRye() });
  const s = await app.check();
  for (const lead of ["-1", "0", "2.5", "soon", "1441"]) {
    const page = await app.finish(s, { lead });
    assert.equal(page.status, 400, lead);
    assert.match(words(page.text), /minutes to prepare an order are a whole number/);
  }
  for (const lead of ["1", " 1440 "]) assert.ok((await app.finish(await app.check(), { lead })).location?.startsWith(RETURN), lead);
});

test("status names the shop; when Square no longer gives access it asks to connect again", async () => {
  const app = makeApp();
  const token = await app.connect();
  assert.deepEqual((await app.get(token, "/v1/status")).json, { ok: true, label: "Square: Juniper Coffee, Capitol Hill", billing: { state: "free" } });
  app.square.disconnect(app.shop.merchant);
  const r = await app.get(token, "/v1/status");
  assert.equal(r.status, 401);
  assert.match(r.json.error.message, /connect Square again/i);
});

test("access is renewed every week, and at once when Square stops taking the old one", async () => {
  const app = makeApp();
  const token = await app.connect();
  const renewals = () => app.square.to("/oauth2/token").length;
  await app.get(token, "/v1/status");
  await app.get(token, "/v1/location");
  assert.equal(renewals(), 0);
  app.time.advance(7 * DAY);
  await app.get(token, "/v1/status");
  assert.equal(renewals(), 0);
  app.time.advance(1);
  await app.get(token, "/v1/status");
  assert.equal(renewals(), 1);
  app.square.expireAccess();
  // Several questions at the same moment ask Square for one new token, not one each.
  const all = await Promise.all([1, 2, 3, 4].map(() => app.get(token, "/v1/status")));
  assert.deepEqual(all.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal(renewals(), 2);
});

test("two machines renew once a week between them", async () => {
  const app = makeApp();
  const token = await app.connect();
  const machines = [app, makeApp({ env: app.env, store: app.store, square: app.square, time: app.time })];
  const all = async () => {
    for (const m of machines) {
      assert.equal((await m.get(token, "/v1/status")).status, 200);
      await settled();
    }
  };
  await all();
  app.time.advance(8 * DAY);
  await all();
  await all();
  assert.equal(app.square.to("/oauth2/token").length, 1);
});

test("two machines, each holding another access that stopped working: renewed once more, and no shop is told to connect again", async () => {
  const app = makeApp();
  const token = await app.connect();
  const other = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  app.square.expireAccess();
  assert.equal((await other.get(token, "/v1/status")).status, 200);
  app.square.expireAccess();
  // This one still has the first, and finds the second in the store.
  const r = await app.get(token, "/v1/status");
  assert.equal(r.status, 200, r.text);
  assert.equal(app.square.to("/oauth2/token").length, 2);
});

test("nobody waits for the weekly renewal, and it is done once", async () => {
  const app = makeApp();
  const token = await app.connect();
  const status = async () => (await app.get(token, "/v1/status")).status;
  const using = () => app.square.to("/v2/locations/").at(-1)!.token;
  await status();
  const first = using();
  app.time.advance(8 * DAY);
  let answer!: () => void;
  app.square.hook.on = (c) => (c.path === "/oauth2/token" ? new Promise((ok) => (answer = () => ok(undefined))) : undefined);
  assert.equal(await status(), 200);
  assert.equal(using(), first);
  answer();
  await settled();
  assert.equal(await status(), 200);
  assert.notEqual(using(), first);
  assert.equal(app.square.to("/oauth2/token").length, 1);
});

test("while a renewal does not get through, or Square refuses it, the access that still works is used", async () => {
  const cases = [["Square is down", () => "down" as const, 503], ["the application's secret was changed", () => squareError(401, "UNAUTHORIZED", "Not authorized."), 401]] as const;
  for (const [what, refusal, ends] of cases) {
    const app = makeApp();
    const token = await app.connect();
    app.time.advance(8 * DAY);
    app.square.hook.on = (c) => (c.path === "/oauth2/token" ? refusal() : undefined);
    assert.equal((await app.get(token, "/v1/status")).status, 200, what);
    app.time.advance(23 * DAY);
    assert.equal((await app.get(token, "/v1/status")).status, ends, what);
  }
});

test("after a month in which nobody came by, access is renewed before anything is asked", async () => {
  const app = makeApp();
  const token = await app.connect();
  app.time.advance(31 * DAY);
  assert.equal((await app.get(token, "/v1/status")).status, 200);
  assert.deepEqual(app.square.calls.map((c) => c.path.split("/")[1]), ["oauth2", "v2"]);
});

test("access runs out while the adapter's own store does not answer: renewed all the same", async () => {
  const app = makeApp();
  const token = await app.connect();
  app.time.advance(7 * DAY);
  assert.equal((await app.get(token, "/v1/status")).status, 200);
  const store = app.store as Required<typeof app.store>;
  store.get = store.set = async () => {
    throw new Error("the store is away");
  };
  // Now it is more than a week old, and there is no new one to be had: the one it remembers still works.
  app.time.advance(1);
  app.square.hook.on = (c) => (c.path === "/oauth2/token" ? "down" : undefined);
  assert.equal((await app.get(token, "/v1/status")).status, 200);
  await settled();
  app.square.hook.on = undefined;
  app.square.calls.length = 0;
  app.square.expireAccess();
  for (let i = 0; i < 2; i++) assert.equal((await app.get(token, "/v1/status")).status, 200);
  assert.equal(app.square.to("/oauth2/token").length, 1);
});

test("disconnecting takes the application out of the shop's Square account", async () => {
  const app = makeApp();
  const token = await app.connect();
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal(app.square.grants.size, 0);
  assert.equal(app.square.access.size, 0);
  assert.equal((await app.get(token, "/v1/status")).status, 401);
  assert.deepEqual(["access", "seat", "unpaid"].filter((kind) => kinds(app.store).has(kind)), []);
});

test("whichever of a shop's plug-ins disconnects first, the other goes on, and the last one takes the application out", async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const app = makeApp();
    const tokens = [await app.connect({}, "Capitol Hill"), await app.connect({}, "Ballard")];
    const [first, last] = order.map((i) => tokens[i]);
    // Long after they connected, and on another machine.
    app.time.advance(2 * DAY);
    const other = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
    const works = app.square.access.size;
    await other.bizplug.call("DELETE", "/v1/connect", { token: first });
    assert.equal(app.square.access.size, works - 1, "its own access ends");
    assert.equal((await app.get(last, "/v1/location")).status, 200);
    app.time.advance(8 * DAY);
    app.square.expireAccess();
    assert.equal((await app.get(last, "/v1/location")).status, 200);
    await app.bizplug.call("DELETE", "/v1/connect", { token: last });
    assert.equal(app.square.grants.size, 0);
  }
});

test("of ten plug-ins on one Square account the last one takes the application out; with more it stays, and all go on", async () => {
  for (const many of [10, 11]) {
    const app = makeApp();
    const tokens: string[] = [];
    for (let i = 0; i < many; i++) tokens.push(await app.connect({}, "Ballard"));
    // Ten places, and a word that there were not enough.
    assert.equal(keys(app.store).filter((key) => key.includes(":seat:")).length, many, `${many}`);
    for (const token of tokens.slice(0, -1)) await app.bizplug.call("DELETE", "/v1/connect", { token });
    app.square.expireAccess();
    assert.equal((await app.get(tokens.at(-1)!, "/v1/status")).status, 200, `${many}`);
    await app.bizplug.call("DELETE", "/v1/connect", { token: tokens.at(-1)! });
    assert.equal(app.square.grants.size === 0, many === 10, `${many}`);
  }
});

test("a shop that leaves with access more than a week old gets no new one on its way out", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  await app.connect({}, "Ballard");
  app.time.advance(6 * DAY);
  // A page nobody paid at: Square is asked to close it before the shop is gone.
  await app.checkout(token, [line("Drip coffee")], "asap");
  app.time.advance(2 * DAY);
  app.square.calls.length = 0;
  const working = app.square.access.size;
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  await settled();
  assert.ok(app.square.calls.some((c) => c.path.startsWith("/v2/orders/")), "Square was asked");
  assert.deepEqual(app.square.to("/oauth2/token"), []);
  assert.equal(app.square.to("/oauth2/revoke").length, 1);
  assert.equal(app.square.access.size, working - 1);
});

test("a plug-in that leaves ends the access another machine made for it, not only the one this machine remembers", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  const stays = await app.connect({}, "Ballard");
  const other = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  app.square.expireAccess();
  for (const t of [token, stays]) assert.equal((await other.get(t, "/v1/status")).status, 200);
  assert.equal(app.square.access.size, 2);
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  assert.equal(app.square.access.size, 1);
  assert.equal((await other.get(stays, "/v1/status")).status, 200);
  assert.equal(app.square.access.size, 1);
});

test("a plug-in whose access stopped working gets one more to close its pages with, and ends that too", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  await app.connect({}, "Ballard");
  const pages = await Promise.all(Array.from({ length: 12 }, () => app.checkout(token, [line("Drip coffee")])));
  app.square.expireAccess();
  app.square.calls.length = 0;
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  assert.deepEqual(pages.filter((o) => app.square.checkout(o.square)), []);
  assert.equal(app.square.to("/oauth2/token").length, 1);
  assert.equal(app.square.access.size, 0);
});

test("a shop that takes its time over the page to check keeps its place among the plug-ins of its account", async () => {
  const app = makeApp();
  const slow = await app.check("Capitol Hill");
  app.time.advance(14 * MIN);
  const done = await app.finish(slow);
  app.time.advance(9 * MIN);
  const quick = await app.connect({}, "Ballard");
  const token = (await app.exchange(done, slow.state)).json.connection_token;
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  app.square.expireAccess();
  assert.equal((await app.get(quick, "/v1/status")).status, 200);
});

test("when the adapter's store was lost, nobody takes itself for the last plug-in of an account", async () => {
  const before = makeApp();
  const [one, two] = [await before.connect({}, "Capitol Hill"), await before.connect({}, "Ballard")];
  // The connections live on in BizPlug; everything kept beside them is gone.
  const app = makeApp({ env: before.env, square: before.square, time: before.time });
  const three = await app.connect({}, "Capitol Hill");
  const four = await app.connect({}, "Ballard");
  const works = async (token: string) => (app.square.expireAccess(), (await app.get(token, "/v1/status")).status);
  await app.bizplug.call("DELETE", "/v1/connect", { token: one });
  assert.equal(await works(two), 200);
  await app.bizplug.call("DELETE", "/v1/connect", { token: four });
  assert.equal(await works(three), 200);
});

test("a plug-in whose place was lost with the store, and taken by another one, ends its own access and no other", async () => {
  const before = makeApp();
  const lost = await before.connect({}, "Capitol Hill");
  const app = makeApp({ env: before.env, square: before.square, time: before.time });
  const other = await app.connect({}, "Ballard");
  await app.bizplug.call("DELETE", "/v1/connect", { token: lost });
  app.square.expireAccess();
  assert.equal((await app.get(other, "/v1/status")).status, 200);
  await app.bizplug.call("DELETE", "/v1/connect", { token: other });
  assert.equal(app.square.grants.size, 0);
});

test("access that arrives after the shop disconnected is not kept, and ends", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  // Another plug-in of the same account keeps the permission alive.
  await app.connect({}, "Ballard");
  const kept: string[] = [];
  const store = app.store as Required<typeof app.store>;
  const set = store.set.bind(store);
  store.set = async (key, value, ms) => (kept.push(key), set(key, value, ms));
  app.time.advance(8 * DAY);
  app.square.hook.on = async (c) => {
    if (c.path !== "/oauth2/token") return undefined;
    app.square.hook.on = undefined;
    await app.bizplug.call("DELETE", "/v1/connect", { token });
    return undefined;
  };
  await app.get(token, "/v1/location");
  assert.equal((await app.get(token, "/v1/location")).status, 401);
  await settled();
  assert.deepEqual(kept.filter((k) => k.includes("access:")), []);
  // The other plug-in's.
  assert.equal(app.square.access.size, 1);
});

test("access that arrives after the shop disconnected, and Square does not hear that it should end: nothing else breaks", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  const stays = await app.connect({}, "Ballard");
  app.square.expireAccess();
  app.square.hook.on = async (c) => {
    if (c.path !== "/oauth2/token") return undefined;
    app.square.hook.on = undefined;
    await app.bizplug.call("DELETE", "/v1/connect", { token });
    app.square.hook.on = (later) => (later.path === "/oauth2/revoke" ? "down" : undefined);
    return undefined;
  };
  await app.get(token, "/v1/status");
  await settled();
  assert.equal(app.square.to("/oauth2/revoke").length, 2);
  assert.equal((await app.get(stays, "/v1/status")).status, 200);
});

test("a machine that has not heard of a disconnect yet gets no new access for that shop", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  await app.connect({}, "Ballard");
  const other = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  assert.equal((await other.get(token, "/v1/status")).status, 200);
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  const left = app.square.access.size;
  assert.equal((await other.get(token, "/v1/status")).status, 401);
  assert.equal(app.square.access.size, left);
});

test("nor does it get one for a week-old access that still works", async () => {
  const app = makeApp();
  const token = await app.connect({}, "Capitol Hill");
  await app.connect({}, "Ballard");
  const other = makeApp({ env: app.env, store: app.store, square: app.square, time: app.time });
  app.time.advance(8 * DAY);
  const renewals = () => app.square.to("/oauth2/token").length;
  app.square.hook.on = (c) => (c.path === "/oauth2/token" ? "down" : undefined);
  assert.equal((await other.get(token, "/v1/status")).status, 200);
  await settled();
  assert.equal(renewals(), 1);
  // It has just heard that this shop is connected, and does not ask again so soon.
  app.square.hook.on = undefined;
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  assert.equal((await other.get(token, "/v1/status")).status, 401);
  await settled();
  assert.equal(renewals(), 1);
});

test("a disconnect that Square does not hear of still ends the connection here", async () => {
  const app = makeApp();
  const token = await app.connect();
  app.square.hook.on = () => "down";
  assert.equal((await app.bizplug.call("DELETE", "/v1/connect", { token })).status, 200);
  assert.equal((await app.get(token, "/v1/status")).status, 401);
});

test("a stranger's call and a token without BizPlug's signature open nothing", async () => {
  const app = makeApp();
  const token = await app.connect();
  assert.equal((await app.stranger.call("GET", "/v1/location", { token })).status, 401);
  assert.equal((await app.bizplug.call("GET", "/v1/location", { token, signature: false })).status, 401);
  assert.equal(app.square.calls.length, 0);
});

test("yen and Japanese names pass as they are", async () => {
  const app = makeApp({ shop: hoshi() });
  const token = await app.connect();
  const r = (await app.get(token, "/v1/location")).json;
  assert.equal(r.name, "喫茶ほし");
  assert.equal(r.currency, "JPY");
  assert.equal(r.timezone, "Asia/Tokyo");
});
