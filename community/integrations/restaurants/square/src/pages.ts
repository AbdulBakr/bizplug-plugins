/**
 * The adapter's own pages: plain HTML and CSS, nothing loaded from anywhere. Their model is the counter. The customer's
 * page is the number board above it: a code in sign lettering, on a field whose colour says how far the order is, so
 * that the staff can read it off a phone held up. The shop's page is its own price list.
 */
import { parseHours, type Hours } from "../../../kit/src/index.ts";
import type { Menu } from "./catalog.ts";
import { hoursOf, inWords, lines, saysHalf, typedHours, written } from "./hours.ts";
import { lowestPrice, type Dish, type Left, type Section } from "./menu.ts";
import { addressLine, countryOf, fullName, nickname } from "./place.ts";
import { inMoney } from "./price.ts";
import type { Place } from "./square.ts";

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What nobody foresaw goes to the log as in the kit: by its name only, because its text may repeat what somebody typed. */
export const unforeseen = (adapter: string, e: unknown) => console.error(`${adapter}: unexpected error`, e instanceof Error ? e.name : typeof e);

/** The board's colours, all under black print: nothing yet, received, being made, ready, stopped. */
export const FIELDS = { blank: "#dde2e6", sky: "#9fd0ff", canary: "#ffd23f", mint: "#37d67a", rose: "#ffb3a7" };

const CSS = `
:root{color-scheme:light dark;--ink:#000;--paper:#fff;--quiet:#565656;${Object.entries(FIELDS).map(([k, v]) => `--${k}:${v}`).join(";")};--sign:"DIN Alternate",Bahnschrift,sans-serif-condensed,"Arial Narrow",system-ui,sans-serif}
@media(prefers-color-scheme:dark){:root{--ink:#fff;--paper:#000;--quiet:#b8b8b8}}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:1.0625rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,"Hiragino Sans","Noto Sans JP",sans-serif;-webkit-text-size-adjust:100%}
main{max-width:44rem;margin:0 auto;padding:2.5rem 1.25rem 5rem;overflow-wrap:anywhere}
h1,h2{font-family:var(--sign);font-weight:700;text-wrap:balance}
h1{font-size:2.25rem;line-height:1.1;margin:0 0 .5rem}
h2{font-size:1.5rem;line-height:1.2;margin:3rem 0 .75rem}
p,ol,ul{margin:0 0 1rem}
p{text-wrap:pretty}
:lang(ja){word-break:auto-phrase}
a{color:inherit;text-underline-offset:.2em}
small,.quiet{color:var(--quiet);font-size:.9375rem}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}:is(.board,.ask,[role=alert]) :focus-visible{outline-color:#000}
button,.button{display:inline-block;min-height:3rem;padding:.7rem 1.5rem;border:2px solid var(--mint);border-radius:.25rem;background:var(--mint);color:#000;font:700 1.125rem/1.2 var(--sign);text-decoration:none;cursor:pointer}
.button.plain{border-color:currentColor;background:none;color:inherit}
label{display:block;font-weight:600;margin:0 0 1.25rem}
label small{display:block;font-weight:400}
input{font:inherit;color:inherit}
input:not([type]){display:block;width:100%;max-width:24rem;min-height:3rem;margin-top:.35rem;padding:.5rem .75rem;border:2px solid;border-radius:.25rem;background:var(--paper);font-weight:400}
input[aria-invalid]{outline:4px solid var(--rose)}input[aria-invalid]:focus-visible{outline:3px solid}
.tick{display:grid;grid-template-columns:1.5rem 1fr;column-gap:.75rem;cursor:pointer}
.tick input{width:1.5rem;height:1.5rem;margin:.05rem 0 0;accent-color:var(--mint)}
[role=alert]{background:var(--rose);color:#000;padding:1rem 1.25rem;margin:1.5rem 0}[role=alert] p{margin:0}[role=alert] p+p{margin-top:.5rem}
.ask{background:var(--canary);color:#000;padding:1.25rem 1.25rem .75rem;margin:1.5rem 0}.ask h2{margin-top:0}.ask p:last-child{margin:0}
.rows{list-style:none;padding:0}
.rows li{display:grid;grid-template-columns:auto minmax(1rem,1fr) auto;column-gap:.5rem;align-items:baseline;padding:.2rem 0}
.rows i{border-bottom:2px dotted;opacity:.35}
.rows li>small{grid-column:1/-1}.rows li>:last-child:not(small){font-variant-numeric:tabular-nums;text-align:right}
.whole{display:block;white-space:nowrap}
.part{margin:0 0 1.75rem}.part .tick{font:700 1.25rem/1.3 var(--sign);margin:0 0 .35rem}.part .tick small{font:400 .9375rem/1.4 system-ui,sans-serif}
.part .rows,.part details{margin:0 0 0 2.25rem}.part details .rows{margin:0}
.part:has(input:not(:checked)) .rows{color:var(--quiet)}
summary{cursor:pointer;padding:.5rem 0}
.ways a{display:block;padding:.9rem 0;border-bottom:2px solid;text-decoration:none;font:700 1.25rem/1.3 var(--sign)}.ways small{display:block;font:400 .9375rem/1.4 system-ui,sans-serif}.ways a:hover b{text-decoration:underline}
.ways{list-style:none;padding:0;border-top:2px solid}
.order{max-width:none;padding:0}
.board{display:flex;flex-direction:column;min-height:66vh;min-height:66svh;padding:1.25rem;background:var(--blank);color:#000;transition:background-color .6s}
.confirmed .board{background:var(--sky)}.accepted .board{background:var(--canary)}.ready .board{background:var(--mint)}.declined .board,.cancelled .board,.released .board{background:var(--rose)}
.held .board,.released .board,.none .board,.completed .board,.declined .board,.cancelled .board{min-height:0}
.board p{margin:0 0 .5rem;max-width:34rem}
.board .shop{font:700 1.25rem/1.2 var(--sign);margin:0}
.board h1{font-size:clamp(2rem,9vw,3.25rem);margin:1.75rem 0 .5rem}
.board .time{font:700 1.375rem/1.25 var(--sign)}
#code{margin:auto 0 0;padding-top:1.5rem;max-width:none}
#code b{display:block;font:700 30vw/.95 var(--sign);letter-spacing:.02em;white-space:nowrap}
:is(.completed,.declined,.cancelled) #code b{font-size:3.25rem}
#pay{margin:.75rem 0 .5rem}#pay .button,.ask button{background:#000;border-color:#000;color:#fff}
.rest{padding:.5rem 1.25rem 4rem;max-width:36rem}.rest h2{margin-top:2rem}
.rest .next{color:var(--quiet)}
:is(.rest .button,.ask button,.ask .button){margin:0 .5rem .5rem 0}
:is(#pay,#code,#steps,#what):empty{display:none}
.unseen{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(min-width:56rem){.order{display:grid;grid-template-columns:5fr 7fr;min-height:100vh}.order .board{min-height:0;padding:2.5rem}#code b{font-size:12vw}.rest{padding:2.5rem 3rem}}
@media(orientation:landscape) and (max-height:30rem) and (max-width:55.99rem){.board{display:grid;grid-template-columns:1fr auto;column-gap:2rem;align-content:start}#code{grid-area:1/2/span 4;align-self:center}#code b{font-size:min(38vh,20vw)}}
@media(prefers-reduced-motion:reduce){.board{transition:none}}
`;

export type Shell = {
  title: string;
  body: string;
  status?: number;
  language?: string;
  headers?: Record<string, string>;
  /** Classes of the page: "order ready". */
  kind?: string;
  /** The colour a phone's browser gives its own bars. */
  color?: string;
  /** Where a form's answer sends the browser on to: browsers hold that to form-action too. */
  formsTo?: string[];
  /** The one script a page may run, and in how many seconds it looks again. */
  script?: { code: string; nonce: string };
  again?: number;
};
export function html(p: Shell): Response {
  const forms = ["'self'", ...(p.formsTo ?? [])].join(" ");
  const run = p.script ? `script-src 'nonce-${p.script.nonce}'; connect-src 'self'; ` : "";
  const script = p.script && p.again ? `<script nonce="${p.script.nonce}">${p.script.code}</script>` : "";
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title>${p.color ? `<meta name="theme-color" content="${p.color}">` : ""}<style>${CSS}</style>`;
  return new Response(`<!doctype html><html lang="${p.language ?? "en"}"><head>${head}</head><body><main${p.kind ? ` class="${p.kind}"` : ""}${p.again ? ` data-again="${p.again}"` : ""}>${p.body}</main>${script}</body></html>`, {
    status: p.status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; ${run}form-action ${forms}; base-uri 'none'; frame-ancestors 'none'`,
      ...p.headers,
    },
  });
}

/** A line of a price list: what, dots, how much, and under it what else there is to say. Everything as HTML. */
export const row = (what: string, much = "", more = "", kind = "") => `<li${kind ? ` class="${kind}"` : ""}><span>${what}</span>${much ? `<i aria-hidden="true"></i><span>${much}</span>` : ""}${more ? `<small>${more}</small>` : ""}</li>`;

/** One sentence, what it is about, and a way on. */
export const noticePage = (message: string, again?: { href: string; label: string }, more: string[] = []) =>
  `<h1>Connect Square</h1><p>${esc(message)}</p>${more.length ? `<ul>${more.map((m) => `<li>${esc(m)}</li>`).join("")}</ul>` : ""}${again ? `<p><a class="button" href="${esc(again.href)}">${esc(again.label)}</a></p>` : ""}`;

/** Where a place is, in this element: nothing when Square does not know. */
const where = (p: Place, tag: "p" | "small") => (addressLine(p) ? `<${tag}>${esc(addressLine(p))}</${tag}>` : "");

export const choosePage = (choices: { place: Place; href: string }[], left: string[]) =>
  `<h1>Which location is this plug-in for?</h1><p>One plug-in takes orders for one location.</p><ul class="ways">${choices.map((c) => `<li><a href="${esc(c.href)}"><b>${esc(nickname(c.place))}</b> ${where(c.place, "small")}</a></li>`).join("")}</ul>${left.length ? `<h2>These cannot be chosen</h2><ul>${left.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}`;

/** What the shop fills in on the check page. `read`: the hours it has seen, the way they were read; `parts`: the ticked ones, null before it touched any. */
export type Form = { lead: string; hours: string; read: string; parts: string[] | null; alcohol: boolean; tips: boolean };
/** A mistake, and where on the page it is put right. */
export type Mistake = { at: "menu" | "hours" | "lead"; text: string };
export type CheckPage = { action: string; attempt: string; place: Place; menu: Menu; form: Form; errors: Mistake[]; again: string; others?: string };

/** The menu by its parts, in the order a customer meets them. */
export function partsOf(dishes: Dish[]): { part: Section; dishes: Dish[] }[] {
  const all = new Map<string, { part: Section; dishes: Dish[] }>();
  for (const d of dishes) for (const part of d.sections) (all.get(part.id) ?? all.set(part.id, { part, dishes: [] }).get(part.id)!).dishes.push(d);
  return [...all.values()];
}

/** The time of day as it is written in a place. "10:15 AM" stays on one line. */
export function clockIn(locale: string | string[], timeZone: string): (ms: number) => string {
  const format = new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit" });
  return (ms) => format.format(ms).replace(/\s/g, "\u00a0");
}
const localeOf = (p: Place) => `en-${countryOf(p) || "US"}`;
/** A time in opening hours, minutes after midnight, the way the shop writes it. */
function clockOf(p: Place): (minutes: number) => string {
  const clock = clockIn(localeOf(p), "UTC");
  return (minutes) => clock(minutes * 60_000);
}
const EXAMPLE = parseHours("mon-fri 10:00-14:00 17:00-21:00; sat 10:00-14:00")!;
/** How a shop may type its pickup hours. */
export const hoursExample = (p: Place) => inWords(EXAMPLE, clockOf(p));
/** Typed hours the shop has not seen yet the way they were read. Until it has, they do not count. */
export function unseen(form: Form): Hours | null {
  const typed = typedHours(form.hours);
  return typed && written(typed) !== form.read ? typed : null;
}

/** Above so many items, each part of the menu is folded. */
const MANY = 60;
const REASONS: Partial<Record<Left["because"], string>> = { kind: "Not something to pick up", elsewhere: "Not sold at this location", unreadable: "Not readable in Square" };
const some = (names: string[], most = 12) => `${names.slice(0, most).join(", ")}${names.length > most ? ` and ${names.length - most} more` : ""}`;

/** The page before connecting, with its name. */
export function checkPage(p: CheckPage): { title: string; body: string } {
  const { place, menu, form } = p;
  const [locale, clock] = [localeOf(place), clockOf(place)];
  const head = `<h1>${esc(fullName(place))}</h1>${where(place, "p")}${p.others ? `<p><a href="${esc(p.others)}">Choose another location</a></p>` : ""}`;
  const reasons = Object.entries(REASONS).flatMap(([because, why]) => {
    const names = menu.left.filter((l) => l.because === because).map((l) => l.name);
    return names.length ? `<p>${why}: ${esc(some(names))}.</p>` : [];
  });
  const title = "Check your shop";
  if (!menu.dishes.length) return { title, body: `${head}<h2>Your menu is empty</h2><p>There is nothing here a customer could pick up yet. Add items in Square, then look again.</p>${reasons.join("")}<p><a class="button" href="${esc(p.again)}">Look again</a></p>` };

  const line = (d: Dish) => {
    const price = lowestPrice(d);
    const several = new Set(d.sizes.map((s) => s.price)).size > 1;
    const notes = [
      d.why && `Cannot be ordered here: ${d.why}.`,
      !d.sizes.some((s) => s.available) && "Sold out now.",
      d.served && `Served ${inWords(d.served, clock)}.`,
      d.alcoholic && "Marked as alcoholic.",
    ];
    return row(`${esc(d.name)}${d.sized ? ` <small>${d.sizes.length} sizes</small>` : ""}`, price === null ? "" : `${several ? "from " : ""}${esc(inMoney(price, place.currency!, locale))}`, esc(notes.filter(Boolean).join(" ")));
  };
  const list = (dishes: Dish[]) => {
    const rows = `<ul class="rows">${dishes.map(line).join("")}</ul>`;
    return menu.dishes.length > MANY ? `<details><summary>${dishes.length} ${dishes.length === 1 ? "item" : "items"}</summary>${rows}</details>` : rows;
  };
  const parts = partsOf(menu.dishes).map(({ part, dishes }) => {
    const ticked = form.parts?.includes(part.id) ?? part.online;
    return `<section class="part"><label class="tick"><input type="checkbox" name="cat" value="${esc(part.id)}"${ticked ? " checked" : ""}><span>${esc(part.name)}${part.online ? "" : "<small>Hidden on your Square Online site, so it comes without a tick.</small>"}</span></label>${list(dishes)}</section>`;
  });

  const hours = hoursOf(place.business_hours?.periods);
  const open = (h: Hours) => `<ul class="rows">${lines(h, clock).map(([days, spans]) => row(`<span class="whole">${esc(days)}</span>`, spans.map((s) => `<span class="whole">${esc(s)}</span>`).join(" "))).join("")}</ul>`;
  // One thing at a time: first what is wrong, then this question.
  const ask = p.errors.length ? null : unseen(form);
  const question = "Are these your pickup hours?";
  // "7:00-11:00" may have been meant for the evening, and looks the same when it is read back.
  const halves = ask && !saysHalf(clock) && Object.values(ask).flat().every(([, to]) => to < 13 * 60) ? `<p>${clock(7 * 60)} is in the morning, ${clock(19 * 60)} in the evening.</p>` : "";
  const alcoholic = menu.dishes.filter((d) => d.alcoholic).map((d) => d.name);
  const tick = (name: string, on: boolean, label: string, more: string) => `<label class="tick"><input type="checkbox" name="${name}" value="1"${on ? " checked" : ""}><span>${esc(label)}<small>${esc(more)}</small></span></label>`;
  const wrong = (name: string) => p.errors.some((e) => e.at === name);
  const field = (name: string, value: string, label: string, more: string, extra = "") => `<label>${esc(label)}<small>${esc(more)}</small><input name="${name}" id="${name}" value="${esc(value)}"${extra}${wrong(name) ? ` aria-invalid="true"` : ""}></label>`;

  const body = `${head}
${ask ? `<section class="ask"><h2>${question}</h2>${open(ask)}${halves}<p><button form="check">Connect</button> <a class="button plain" href="#hours">Change them</a></p></section>` : ""}
${p.errors.length ? `<div role="alert">${p.errors.map((e) => `<p><a href="#${e.at}">${esc(e.text)}</a></p>`).join("")}</div>` : ""}
<form method="get" action="${esc(p.action)}" id="check"><input type="hidden" name="attempt" value="${esc(p.attempt)}"><input type="hidden" name="location" value="${esc(place.id!)}"><input type="hidden" name="seen" value="1"><input type="hidden" name="read" value="${esc(ask ? written(ask) : form.read)}">
<h2 id="menu">What customers can order</h2>
<p>This is your menu as a chat shows it, read from Square just now. Take the tick off what does not belong there. Later changes in Square show up by themselves.</p>
${parts.join("\n")}
${menu.more ? "<p>You sell more than one menu can hold. Customers find the rest when they ask for it.</p>" : ""}
${alcoholic.length ? tick("alcohol", form.alcohol, "Also offer what is marked as alcoholic", `${some(alcoholic)}. You check the customer's age when they pick it up.`) : ""}
${reasons.length ? `<h2>What stays out</h2>${reasons.join("")}` : ""}
<h2>When they can pick it up</h2>
${hours ? `${open(hours)}<p class="quiet">Your opening hours in Square, read again for every order.</p>` : "<p>This location has no opening hours in Square.</p>"}
${field("hours", form.hours, hours ? "Other pickup hours, if they differ" : "Pickup hours", `For example: ${hoursExample(place)}`)}
${field("lead", form.lead, "Minutes to prepare an order", "An order for as soon as possible is promised this long after it was made.", ` inputmode="numeric"`)}
<h2>What happens when somebody orders</h2>
<ol><li>The customer sees the exact price in the chat, with your taxes and automatic discounts, as Square works it out.</li>
<li>They pay on Square's own payment page. The money goes to your Square account like any card payment.</li>
<li>Only then does the order reach you, under Orders in Square, with the customer's name and the pickup time. Its note begins with BizPlug and a code of four characters, which the customer has as well.</li>
<li>When you mark it in progress, ready and picked up, the customer sees it on their phone.</li></ol>
${tick("tips", form.tips, "Let customers add a tip", "Square's payment page then asks for one.")}
<h2>What you allowed</h2>
<p>This connection reads your menu, stock, opening hours and the orders it made, and makes orders and payment pages. It changes nothing on your menu, gives no refunds and never sees a card number. You end it by disconnecting in your BizPlug portal, or under App integrations in your Square Dashboard.</p>
<button>Connect</button></form>`;
  return { title: ask ? question : p.errors.length ? `Error: ${title}` : title, body };
}
