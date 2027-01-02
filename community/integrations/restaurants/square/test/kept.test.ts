/** What is kept between two calls: for how long, that whoever reads the store can do nothing with it, and that nobody is answered before it is there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MemoryKv } from "../../../kit/src/index.ts";
import { ANA, DAY, MIN, distant, lasting, line, makeApp, words } from "./helpers.ts";

const COFFEE = [line("Drip coffee")];

/** A shop connects, somebody orders and pays, somebody else does not pay, and the shop leaves: all the store is given on the way. */
async function written() {
  const store = lasting(new MemoryKv());
  const all: { key: string; value: string; ms: number }[] = [];
  const [set, add] = [store.set.bind(store), store.add.bind(store)];
  store.set = async (key, value, ms) => (all.push({ key, value, ms: ms ?? Infinity }), set(key, value, ms));
  store.add = async (key, value, ms) => (all.push({ key, value, ms: ms ?? Infinity }), add(key, value, ms));
  const app = makeApp({ store });
  const token = await app.connect();
  const access = [...app.square.grants.keys(), ...app.square.access.keys()];
  const paid = await app.checkout(token, COFFEE, "asap", { customer: ANA, note: "We come by bike." });
  await app.checkout(token, COFFEE);
  const page = new URL(app.square.pay(paid.square)!).pathname;
  assert.equal((await app.bizplug.browse(page)).status, 200);
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  return { all, access, page, pay: paid.square };
}

test("what is kept, and for how long: the table in the README", async () => {
  const { all } = await written();
  const longest = new Map<string, number>();
  for (const { key, ms } of all) longest.set(key.split(":")[1], Math.max(longest.get(key.split(":")[1]) ?? 0, ms));
  assert.deepEqual(Object.fromEntries(longest), {
    // A connection somebody has begun, and which of its steps were taken already.
    ...{ state: 15 * MIN, attempt: 15 * MIN, returned: 15 * MIN, finished: 15 * MIN, code: 10 * MIN, exchanged: 10 * MIN },
    access: 30 * DAY,
    seat: Infinity,
    unpaid: 7 * DAY,
    // The coffee is ready in fifteen minutes.
    page: DAY + 15 * MIN,
    // What the kit keeps: calls it has answered, the answer to an order, connections that have ended.
    ...{ jti: 3 * MIN, made: DAY, revoked: Infinity },
  });
  // Who begins to connect and never comes back does not count as one of the plug-ins of the account.
  assert.equal(all.find(({ key }) => key.includes(":seat:"))!.ms, 25 * MIN);
});

test("whoever reads the store cannot use the shop's account, learns nothing about who ordered, and opens no customer's page", async () => {
  const { all, access, page, pay } = await written();
  assert.equal(access.length, 2);
  for (const secret of [...access, ANA.name, ANA.email, ANA.phone, "by bike", page.slice("/order/".length), pay]) {
    assert.deepEqual(all.filter(({ key, value }) => `${key} ${value}`.includes(secret)).map(({ key }) => key), [], secret);
  }
});

test("nobody is answered before everything is written down", async () => {
  const early: string[] = [];
  const store = distant(lasting(new MemoryKv()));
  const app = makeApp({ store, answered: (req) => early.push(...store.underway().map((what) => `${req.method} ${new URL(req.url).pathname}: ${what}`)) });
  app.square.hook.on = (c) => (c.path === "/oauth2/revoke" ? store.slowly(c.path, async () => undefined) : undefined);
  const token = await app.connect({}, "Capitol Hill");
  // One more than an account's plug-ins are told apart.
  for (let i = 0; i < 10; i++) await app.connect({}, "Ballard");
  app.square.expireAccess();
  assert.equal((await app.get(token, "/v1/status")).status, 200);
  const [paid, back] = [await app.checkout(token, COFFEE), await app.checkout(token, COFFEE)];
  assert.match(words((await app.browser().go(app.square.pay(paid.square)!)).text), /Your order is in/);
  assert.equal((await app.state(token, paid.id)).state, "confirmed");
  assert.equal((await app.bizplug.call("DELETE", `/v1/order/${back.id}`, { token })).json.state, "released");
  await app.checkout(token, COFFEE);
  await app.bizplug.call("DELETE", "/v1/connect", { token });
  assert.equal(app.square.links.size, 1);
  assert.deepEqual(early, []);
});
