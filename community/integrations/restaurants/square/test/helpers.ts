/** The adapter on the pretend Square (square.ts), the shop's and the customer's browser, and BizPlug's side of order/1. */
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { afterEach } from "node:test";
import { MemoryKv, createCaller, payloadOf, type Env, type Kv } from "../../../kit/src/index.ts";
import { createSquare } from "../src/app.ts";
import { browser as browserOn, settled, sound, submit, words, type Page } from "./browser.ts";
import { id, juniper } from "./shops.ts";
import { APPLICATION_ID, APPLICATION_SECRET, fakeSquare, type FakeSquare, type Json, type Shop } from "./square.ts";

// A mistake in the adapter's own code answers 503, just as a Square that does not answer does. No test may take one for
// the other: whatever the adapter or the pretend Square reports as unexpected fails the test it happened in. Node 22 says
// there too, once, that its own clock for tests is experimental: that is nobody's mistake.
const unexpected: unknown[][] = [];
const NODE_ON_ITS_CLOCK = /^\(node:\d+\) ExperimentalWarning: The MockTimers API /;
console.error = (...what: unknown[]) => {
  if (!NODE_ON_ITS_CLOCK.test(String(what[0]))) unexpected.push(what);
};
afterEach(() => assert.deepEqual(unexpected.splice(0), []));
/** What was reported since, for a test that breaks something on purpose. */
export const reported = () => unexpected.splice(0).map((what) => what.join(" "));

/** A Monday, ten in the morning in Seattle and six in the evening in London. */
export const NOW = Date.parse("2027-03-01T18:00:00Z");
export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
export const BASE = "https://square.adapter.example";
export const RETURN = "https://www.bizplug.ai/plugins/integrations/return";

const bizplugKey = generateKeyPairSync("ed25519").privateKey;
const strangerKey = generateKeyPairSync("ed25519").privateKey;

export function clock(start = NOW) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

/** A store that survives a restart, as a server has: a test keeps the object and starts the adapter again on it. */
export const lasting = (store: MemoryKv): Kv => Object.defineProperty(store, "durable", { value: true });

/** What a store holds: `square:access:ATR99G0TB75cLLno`, and only the kinds of it: "access". */
export const keys = (store: Kv) => [...(store as unknown as { map: Map<string, unknown> }).map.keys()];
export const kinds = (store: Kv) => new Set(keys(store).map((key) => key.split(":")[1]));

/**
 * A store at the other end of a slow line, where what was begun last arrives first: a write an answer did not wait for is
 * still on its way when the answer goes out, whatever else was written meanwhile. `underway()`, asked right then, names it.
 */
export function distant(store: Kv) {
  const on: { what: string }[] = [];
  async function slowly<T>(what: string, work: () => Promise<T>): Promise<T> {
    const me = { what };
    on.push(me);
    for (let alone = 0; alone < 20; alone = on.at(-1) === me ? alone + 1 : 0) await new Promise((r) => setImmediate(r));
    on.splice(on.indexOf(me), 1);
    return work();
  }
  return {
    durable: store.durable,
    kind: store.kind,
    get: (key: string) => store.get(key),
    set: (key: string, value: string, ms?: number) => slowly(`set ${key}`, () => store.set(key, value, ms)),
    add: (key: string, value: string, ms: number) => slowly(`add ${key}`, () => store.add(key, value, ms)),
    delete: (key: string) => slowly(`delete ${key}`, () => store.delete(key)),
    slowly,
    underway: () => on.map((x) => x.what),
  };
}

/** The same text with one sign of it another one, counted from the end when `at` is negative. */
export const altered = (text: string, at: number) => {
  const i = at < 0 ? text.length + at : at;
  return `${text.slice(0, i)}${text[i] === "A" ? "B" : "A"}${text.slice(i + 1)}`;
};

export type Ask = { size?: string; with?: string[]; n?: number };
/** A line of a basket by the names a person uses: `line("Latte", { size: "Small", with: ["Milk / Oat milk"], n: 2 })`. */
export const line = (item: string, o: Ask = {}) => ({
  item: id("ITEM", item),
  ...(o.size ? { variant: id("ITEM_VARIATION", `${item} / ${o.size}`) } : {}),
  ...(o.with ? { options: o.with.map((x) => id("MODIFIER", x)) } : {}),
  quantity: o.n ?? 1,
});
export const ANA = { name: "Ana Silva", email: "ana@example.com", phone: "+1 206 555 0100" };

/** The adapter on a pretend Square with one shop; `bizplug` calls it as BizPlug does, `browser()` as a person does. `answered` hears of every answer. */
export function makeApp(o: { env?: Env; store?: Kv; square?: FakeSquare; shop?: Shop; time?: ReturnType<typeof clock>; answered?: (req: Request) => void } = {}) {
  const time = o.time ?? clock();
  const base = o.env?.ADAPTER_BASE_URL ?? BASE;
  const square = o.square ?? fakeSquare({ now: time.now, shops: [o.shop ?? juniper()], redirectUrl: `${base}/oauth/callback` });
  const shop = o.shop ?? square.shops[0];
  const store = o.store ?? lasting(new MemoryKv(time.now));
  const trusted = createCaller({ baseUrl: base, listing: "square", key: bizplugKey, kid: "bizplug-test" });
  const env: Env = {
    ADAPTER_BASE_URL: base,
    ADAPTER_SIGNING_KEY: generateKeyPairSync("ed25519").privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
    CONNECTION_SECRET_KEY: randomBytes(32).toString("base64"),
    BIZPLUG_KEYS_JSON: JSON.stringify(trusted.jwks),
    SQUARE_APPLICATION_ID: APPLICATION_ID,
    SQUARE_APPLICATION_SECRET: APPLICATION_SECRET,
    ...o.env,
  };
  const made = createSquare(env, { store, fetch: square.fetch, now: time.now });
  const handle = async (req: Request) => {
    const answer = await made.handle(req);
    o.answered?.(req);
    return answer;
  };
  const as = (key: typeof bizplugKey) => {
    const caller = createCaller({ baseUrl: base, listing: made.cfg.listingId, key, kid: "bizplug-test", contract: "order/1", handle, now: time.now });
    return { ...caller, browse: async (...what: Parameters<typeof caller.browse>) => sound(await caller.browse(...what)) };
  };
  const bizplug = as(bizplugKey);
  const browser = () => browserOn(bizplug.browse, base);

  /** BizPlug sends the shop's browser here, and the adapter sends it on to Square. */
  async function start(b = browser(), state = bizplug.state(RETURN)) {
    const page = await b.go(`/connect?state=${encodeURIComponent(state)}&return_url=${encodeURIComponent(RETURN)}`);
    return { b, state, page, authorize: page.location ?? "" };
  }
  /** The shop signs in at Square and allows it: ends on the check page, or on the choice between its locations. */
  async function signIn(who: { deny?: boolean } = {}) {
    const s = await start();
    const back = square.signIn(s.authorize, { shop, ...who });
    return { ...s, back, page: await s.b.go(back) };
  }
  /** Everything up to the check page of one location, by its name when the shop has several. */
  async function check(location?: string) {
    const s = await signIn();
    return location ? { ...s, page: await s.b.press(s.page, location) } : s;
  }
  /** Presses Connect on the check page, with some of the form changed. */
  async function finish(s: { b: ReturnType<typeof browser>; page: Page }, change: Record<string, string | string[]> = {}) {
    return s.b.go(submit(s.page.text, change));
  }
  /** The connection token, with what the shop filled in on the check page. */
  async function connect(change: Record<string, string | string[]> = {}, location = shop.locations.length > 1 ? "Capitol Hill" : undefined): Promise<string> {
    const s = await check(location);
    let done = await finish(s, change);
    // Hours somebody typed are shown once more, the way they were read.
    if (change.hours) done = await finish({ ...s, page: done });
    if (!done.location?.startsWith(RETURN)) throw new Error(`not connected: ${done.status} ${words(done.text).slice(0, 900)}`);
    const r = await exchange(done, s.state);
    if (r.status !== 200) throw new Error(`connect/token answered ${r.status}: ${r.text}`);
    square.calls.length = 0;
    return r.json.connection_token as string;
  }
  /** BizPlug exchanges the one-time code its return address was given. */
  const exchange = (done: Page, state: string) => bizplug.call("POST", "/v1/connect/token", { body: { code: new URL(done.location!).searchParams.get("code"), state } });

  const get = (token: string, path: string) => bizplug.call("GET", path, { token });
  const quote = (token: string, items: object[], when = "asap", more: object = {}) => bizplug.call("POST", "/v1/quote", { token, body: { items, fulfilment: { type: "pickup", when, ...more } } });
  /** The signed offer for a basket; throws when there is none. */
  async function offer(token: string, items: object[], when = "asap") {
    const r = await quote(token, items, when);
    if (r.json?.state !== "quoteable") throw new Error(`no offer: ${r.status} ${r.text}`);
    return { jws: r.json.offer.signature.jws as string, offer: payloadOf(r.json.offer.signature.jws) as Json, items, when };
  }
  /** Places a signed offer the way BizPlug's plug-in does: no customer, unless a test gives one. */
  const order = (token: string, q: { jws: string; items: object[]; when: string }, more: object = {}) =>
    bizplug.call("POST", "/v1/order", { token, body: { method: "partner_link", offer: q.jws, items: q.items, fulfilment: { type: "pickup", when: q.when }, ...more } });
  /** Priced, placed and opened: Square's payment page for a basket. */
  async function checkout(token: string, items: object[], when = "asap", more: object = {}) {
    const q = await offer(token, items, when);
    const r = await order(token, q, more);
    if (r.status !== 200) throw new Error(`no order: ${r.status} ${r.text}`);
    const page = await bizplug.browse((r.json.url as string).slice(base.length));
    return { ...q, id: r.json.id as string, url: r.json.url as string, square: page.headers.get("location") ?? "" };
  }
  const state = async (token: string, order: string) => (await get(token, `/v1/order/${order}`)).json;

  return { ...made, env, square, shop, store, time, bizplug, stranger: as(strangerKey), browser, start, signIn, check, finish, connect, exchange, get, quote, offer, order, checkout, state };
}
export type App = ReturnType<typeof makeApp>;
export { settled, submit, words };
