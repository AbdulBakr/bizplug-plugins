// The customer's side: a chat that shows the menu, asks for the exact price of a basket and orders it. Everything it
// knows comes from the adapter's answers to BizPlug's signed calls (/ask).
const $ = (id) => document.getElementById(id);
/** An element with its children; text is always text. */
function h(tag, props = {}, ...inside) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...inside.flat().filter(Boolean));
  return el;
}
const post = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
const ask = (method, path, body) => post("/ask", { method, path, body });

const why = (r) => r.json?.error?.message ?? r.json?.reason ?? "Something went wrong.";
const [place, menu] = [await ask("GET", "/v1/location"), await ask("GET", "/v1/menu")];
const shop = place.json;
const times = await post("/times", shop?.hours ?? []);
const digits = () => new Intl.NumberFormat("en", { style: "currency", currency: shop.currency }).resolvedOptions().maximumFractionDigits;
const money = (n) => new Intl.NumberFormat("en", { style: "currency", currency: shop.currency }).format(n / 10 ** digits());

const basket = [];
let when = "asap";
const asked = () => basket.map(({ item, variant, options, quantity }) => ({ item, ...(variant ? { variant } : {}), ...(options.length ? { options } : {}), quantity }));

// ---------- the menu ----------

function add(item, form) {
  const said = new FormData(form);
  const variant = said.get("variant") ?? undefined;
  const options = [...said].filter(([name]) => name.startsWith("option ")).map(([, id]) => id);
  const names = [item.variants?.find((v) => v.id === variant)?.name, ...(item.option_groups ?? []).flatMap((g) => g.options).filter((o) => options.includes(o.id)).map((o) => o.name)];
  const same = basket.find((l) => l.item === item.id && l.variant === variant && l.options.join() === options.join());
  if (same) same.quantity++;
  else basket.push({ item: item.id, variant, options, quantity: 1, name: item.name, more: names.filter(Boolean).join(", ") });
  form.closest("details").open = false;
  showBasket();
}
function choices(item) {
  const pick = (type, name, value, label, price, on, off) => h("label", {}, h("input", { type, name, value, checked: on, disabled: off }), h("span", {}, label), price && h("span", {}, price));
  const sizes = (item.variants ?? []).map((v, i, all) => pick("radio", "variant", v.id, v.name, v.available ? (v.price === null ? "" : money(v.price)) : "Sold out", v === all.find((x) => x.available), !v.available));
  const groups = (item.option_groups ?? []).map((g) =>
    h("fieldset", {}, h("legend", {}, g.name, h("small", {}, g.min ? ` Choose ${g.min === g.max ? g.min : `${g.min} to ${g.max}`}` : ` Up to ${g.max}`)), g.options.map((o) => pick(g.min === 1 && g.max === 1 ? "radio" : "checkbox", `option ${g.id}`, o.id, o.name, o.price ? `+${money(o.price)}` : "", o.default))),
  );
  const form = h("form", { onsubmit: (e) => (e.preventDefault(), add(item, form)) }, sizes.length && h("fieldset", {}, h("legend", {}, "Size"), sizes), groups, h("button", {}, "Add"));
  return form;
}
function dish(item) {
  const off = item.price === null || !item.available;
  const labels = [item.allergens && `Contains ${item.allergens.join(", ").toLowerCase()}`, item.dietary?.join(", ")].filter(Boolean).join(". ");
  return h("details", { className: off ? "off" : "" },
    h("summary", {}, h("span", {}, item.name), h("span", {}, !item.available ? "Sold out" : item.price === null ? "" : `${item.variant_required ? "from " : ""}${money(item.price)}`)),
    item.description && h("p", {}, item.description),
    labels && h("p", { className: "quiet" }, labels),
    item.price !== null && choices(item));
}
function showMenu(answer) {
  if (answer.status !== 200) return $("menu").replaceChildren(h("p", {}, why(answer)));
  const { categories, items } = answer.json;
  const parts = [...categories, { id: "", name: categories.length ? "More" : "" }].map((c) => [c.name, items.filter((i) => (i.category_ids[0] ?? "") === c.id || (!c.id && !categories.some((x) => x.id === i.category_ids[0])))]);
  $("menu").replaceChildren(...parts.filter(([, all]) => all.length).map(([name, all]) => h("section", {}, name && h("h2", {}, name), all.map(dish))), items.length ? "" : h("p", {}, "Nothing found."));
}

// ---------- the basket and its price ----------

function showBasket() {
  const n = basket.reduce((s, l) => s + l.quantity, 0);
  $("basket").replaceChildren(n ? h("button", { onclick: price }, `See the price of ${n} ${n === 1 ? "item" : "items"}`) : "");
}
function say(...inside) {
  $("chat").replaceChildren(h("button", { className: "second", onclick: start }, "Back to the menu"), ...inside);
  $("basket").replaceChildren();
  scrollTo(0, 0);
}
const SAID = {
  unknown_item: () => "is not on the menu any more", unknown_option: () => "no longer comes like that", sold_out: () => "is sold out", no_price: () => "has no fixed price", closed: () => "is not served at that time",
  options_required: () => "still needs a choice", too_many_options: () => "takes fewer choices", variant_required: () => "comes in sizes: choose one", insufficient_stock: (p) => `: only ${p.stock} left`,
};
const WHOLE = { closed: "The shop is closed at that time.", too_soon: "That is sooner than the shop can make it.", fulfilment_not_offered: "The shop does not deliver." };
const row = (what, much, more) => h("li", {}, h("span", {}, what), much && h("span", {}, much), more && h("small", {}, more));

function lines() {
  return h("ul", { className: "rows" }, basket.map((l) => h("li", {}, h("span", {}, `${l.quantity} × ${l.name}`), h("button", { className: "link", onclick: () => { l.quantity > 1 ? l.quantity-- : basket.splice(basket.indexOf(l), 1); basket.length ? price() : start(); } }, "One less"), l.more && h("small", {}, l.more))));
}
async function price() {
  const time = h("select", { onchange: () => { when = time.value; price(); } }, h("option", { value: "asap" }, "As soon as possible"), times.map((t) => h("option", { value: t.when, selected: t.when === when }, t.label)));
  const r = await ask("POST", "/v1/quote", { items: asked(), fulfilment: { type: "pickup", when } });
  const pickup = h("label", { className: "field" }, "Pickup", time);
  const q = r.json;
  if (q?.state === "unavailable") return say(h("h1", {}, "That cannot be ordered like this"), h("ul", {}, q.problems.map((p) => h("li", {}, p.line === undefined ? WHOLE[p.reason] ?? p.reason : `${basket[p.line].name} ${(SAID[p.reason] ?? (() => p.reason))(p)}.`.replace(" :", ":")))), lines(), pickup, h("button", { onclick: price }, "Ask again"));
  if (q?.state !== "quoteable") return say(h("h1", {}, "No price"), h("p", {}, why(r)), h("button", { onclick: price }, "Ask again"));
  const offer = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(q.offer.signature.jws.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0))));
  const p = offer.price;
  const note = h("input", { maxLength: 500 });
  say(
    h("h1", {}, money(p.total)),
    h("p", {}, `Signed by the shop's own system. Holds until ${new Date(offer.valid_until).toLocaleTimeString("en", { timeZone: shop.timezone, hour: "numeric", minute: "2-digit" })}.`),
    lines(),
    h("ul", { className: "rows" }, offer.lines.length > 1 || p.subtotal !== p.total ? row("Together", money(p.subtotal)) : "", p.discounts.map((d) => row(d.label, `-${money(d.amount)}`)), p.charges.map((c) => row(c.label, money(c.amount))), p.taxes.map((t) => row(t.included ? `${t.label}, included` : t.label, money(t.amount)))),
    pickup,
    h("label", { className: "field" }, "Anything to tell the shop?", note),
    h("button", { onclick: () => order(q.offer.signature.jws, note.value.trim()) }, `Order and pay ${money(p.total)}`),
  );
}
async function order(jws, note) {
  const r = await ask("POST", "/v1/order", { method: "partner_link", offer: jws, items: asked(), fulfilment: { type: "pickup", when }, ...(note ? { note } : {}) });
  if (r.status !== 200) return say(h("h1", {}, "Not ordered"), h("p", {}, why(r)), h("button", { onclick: price }, "Ask for a new price"));
  basket.length = 0;
  parent.postMessage({ open: r.json.url }, location.origin);
  follow(r.json.id, "The payment page is open beside this chat.");
}

const STANDS = { held: "It has not been paid for yet.", confirmed: "It is paid, and the shop has it.", accepted: "The shop is making it.", ready: "It is ready.", completed: "It was picked up.", declined: "The shop turned it down.", cancelled: "The shop cancelled it.", released: "It was not paid for and is closed. Nothing was charged." };
function follow(id, text) {
  const look = async () => {
    const r = await ask("GET", `/v1/order/${id}`);
    follow(id, r.status === 200 ? STANDS[r.json.state] : why(r));
  };
  const withdraw = async () => {
    const r = await ask("DELETE", `/v1/order/${id}`);
    follow(id, r.status === 200 ? STANDS.released : why(r));
  };
  say(h("h1", {}, "Your order"), h("p", { role: "status" }, text), h("p", { className: "buttons" }, h("button", { onclick: look }, "Where is my order?"), h("button", { className: "second", onclick: withdraw }, "Withdraw it")));
}

function start() {
  when = "asap";
  const search = h("input", { type: "search", placeholder: "Search the menu", ariaLabel: "Search the menu" });
  const form = h("form", { onsubmit: async (e) => (e.preventDefault(), showMenu(search.value.trim() ? await ask("GET", `/v1/menu?q=${encodeURIComponent(search.value.trim())}`) : menu)) }, search);
  $("chat").replaceChildren(h("h1", {}, shop.name ?? "The shop"), h("p", {}, [shop.address?.line1, shop.address?.city].filter(Boolean).join(", ")), form, h("div", { id: "menu" }));
  showMenu(menu);
  showBasket();
}
const missing = [place, menu].find((r) => r.status !== 200);
if (missing) $("chat").replaceChildren(h("h1", {}, "The shop cannot be reached"), h("p", {}, why(missing)), h("button", { onclick: () => location.reload() }, "Try again"));
else start();
