// Everybody else's side: the counter with its tickets, the shop's prices and stock in Square, and the list of calls.
const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...inside) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...inside.flat().filter(Boolean));
  return el;
}
const change = (b) => fetch("/change", { method: "POST", body: JSON.stringify(b) }).then(show);

// ---------- the phone ----------

function front(name) {
  for (const n of ["chat", "order"]) {
    $(n).hidden = n !== name;
    $(`tab-${n}`).ariaSelected = String(n === name);
  }
}
$("tab-chat").onclick = () => front("chat");
$("tab-order").onclick = () => front("order");
let opened = "";
addEventListener("message", (e) => {
  if (e.origin !== location.origin || !e.data.open) return;
  $("order").src = opened = e.data.open;
  $("tab-order").disabled = false;
  front("order");
});

// ---------- the counter ----------

const STANDS = { confirmed: "New", accepted: "In progress", ready: "Ready", completed: "Picked up", cancelled: "Cancelled", declined: "Turned down" };
const NEXT = { confirmed: [["accept", "In progress"], ["cancel", "Cancel"]], accepted: [["ready", "Ready"], ["cancel", "Cancel"]], ready: [["collected", "Picked up"]] };
const ticket = (o) =>
  h("li", { className: `ticket ${o.state}` },
    h("h3", {}, o.name),
    h("p", {}, `${STANDS[o.state] ?? o.state}. Pickup ${o.pickup}. Paid ${o.paid}.`),
    h("ul", {}, o.lines.map((l) => h("li", {}, `${l.n} × ${l.name}`, l.more && h("small", {}, ` ${l.more}`)))),
    o.note && h("p", {}, `“${o.note}”`),
    NEXT[o.state] && h("p", { className: "buttons" }, NEXT[o.state].map(([step, label], i) => h("button", { className: i ? "second" : "", onclick: () => change({ order: o.id, step }) }, label))));

function good(g) {
  const label = (what) => `${what} of ${g.name}`;
  return h("li", {},
    h("span", {}, g.name),
    g.count !== null && h("label", {}, "in stock ", h("input", { type: "number", min: 0, value: g.count, ariaLabel: label("Stock"), onchange: (e) => change({ good: g.id, count: Number(e.target.value) }) })),
    g.price !== null && h("label", {}, "price ", h("input", { type: "number", min: 0, value: g.price, ariaLabel: label("Price, in the smallest coin,"), onchange: (e) => change({ good: g.id, price: Number(e.target.value) }) })),
    h("label", {}, h("input", { type: "checkbox", checked: g.soldOut, onchange: (e) => change({ good: g.id, soldOut: e.target.checked }) }), " sold out"));
}

// ---------- the calls ----------

const call = (c) =>
  h("li", {},
    h("details", {},
      h("summary", {}, h("b", {}, `${c.method} ${c.path.length > 40 ? `${c.path.slice(0, 40)}…` : c.path}`), ` ${c.status}`, c.answer?.state ? `, ${c.answer.state}` : ""),
      c.body && h("pre", {}, JSON.stringify(c.body, null, 2)),
      h("pre", {}, JSON.stringify(c.answer, null, 2).slice(0, 20_000))),
    h("p", {}, c.asked.length ? `Asked of Square, in ${c.ms} ms: ` : `Square was not asked. ${c.ms} ms.`, c.asked.join(", ")));

let [tickets, goods, seen, paidPage] = ["", "", 0, ""];
async function show() {
  const r = await fetch("/table");
  if (r.redirected) return location.reload();
  const t = await r.json();
  $("shop").textContent = t.shop.replace("Square: ", "");
  $("clock").textContent = t.clock;
  $("waiting").textContent = `${t.orders.length ? "" : "No orders yet. "}${t.waiting ? `${t.waiting === 1 ? "One payment page is" : `${t.waiting} payment pages are`} open. The shop sees nothing of ${t.waiting === 1 ? "it" : "them"} until somebody pays.` : ""}`;
  if (tickets !== (tickets = JSON.stringify(t.orders))) $("tickets").replaceChildren(...t.orders.map(ticket));
  if (goods !== (goods = JSON.stringify(t.goods))) $("goods").replaceChildren(...t.goods.map(good));
  for (const c of t.calls.filter((c) => c.n > seen)) $("calls").prepend(call(c));
  seen = t.calls.at(-1)?.n ?? 0;
  $("silent").checked = t.silent;
  $("language").value = t.language;
  paidPage = t.paidPage;
}
document.addEventListener("click", (e) => e.target.dataset.later && change({ later: Number(e.target.dataset.later) }));
$("silent").onchange = (e) => change({ silent: e.target.checked });
// A link to pay leads nowhere once it is paid: then it is the order's own page that is shown again.
$("language").onchange = (e) => change({ language: e.target.value }).then(() => opened && ($("order").src = paidPage || opened));
await show();
setInterval(show, 1000);
