// Skin map: a med spa's treatments from the client's side. Tap an area on a drawn face, say by when you want to look
// settled, and see price, healing days and the last day to have each one. Everything about a treatment is a fact the spa
// wrote ("Area", "Healing days", "Sessions", "Done by" ...); without a fact, its part of the page is left out.
function render(ctx) {
  var h = ctx.h, b = ctx.business, B = ctx.book, ui = ctx.ui, SHOWN = 8;
  var t = function (text, o) { return h(ctx.t(text, o)); };

  // ---- The name, and the rest of the menu ----
  var logo = b.logo ? '<span class="sm-logo' + (b.logoWide ? " sm-wide" : "") + '"><img src="' + h(b.logo) + '" alt="' + (b.logoWide ? h(b.name) : "") + '" data-fallback="' + h(b.initials) + '"></span>' : "";
  var head = '<header class="sm-head">' + logo + "<div>" + (b.logo && b.logoWide ? "" : "<h1>" + h(b.name) + "</h1>") + (b.subtitle ? "<p>" + h(b.subtitle) + "</p>" : "") + "</div></header>";
  var banner = b.banner ? '<img class="sm-banner" src="' + h(b.banner) + '" alt="">' : "";
  var skin = "sm" + (ctx.mode === "dark" ? " sm-dark" : "");
  var row = function (o, full) {
    return '<button class="sm-row" data-open="' + o.index + '">' + o.icon + "<span><b>" + h(o.title) + "</b>" + (full && o.description ? "<span>" + h(o.description) + "</span>" : "") + "</span></button>";
  };
  if (!B) return '<div class="' + skin + '">' + head + '<div class="sm-in sm-menu">' + ctx.options.map(function (o) { return row(o, true); }).join("") + banner + "</div></div>";
  var lookup = ctx.options.filter(function (o) { return o.kind === "lookup"; })[0];
  var others = ctx.options.filter(function (o) { return o.kind !== "request" && o.kind !== "lookup"; }).concat(lookup || []);

  // ---- Dates, counted in whole days ----
  var DAY = 86400000, WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], KEY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var num = function (iso) { var p = String(iso).split("-"); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / DAY); };
  var at = function (n) { return new Date(n * DAY); };
  var iso = function (n) { return at(n).toISOString().slice(0, 10); };
  var say = function (n) { var d = at(n); return ctx.t("{weekday}, {month} {day}", { weekday: ctx.t(WD[d.getUTCDay()]), month: ctx.t(MON[d.getUTCMonth()]), day: d.getUTCDate() }); };
  var today = num(B.today);
  // The date is kept only as the note the spa gets, so what is shown and what is sent are always the same.
  var NOTE = "Wants to look settled by", kept = ui["note-" + NOTE] || "";
  var by = /^\d{4}-\d{2}-\d{2}$/.test(kept) && num(kept) > today ? num(kept) : 0;

  // ---- What the spa wrote about a treatment ----
  var USED = /^(area|areas|healing days|sessions|done by|who does it|how it feels|when to wait|days? \d.*)$/i;
  var fact = function (x, re) { var f = (x.facts || []).filter(function (y) { return re.test(y.key.trim()); })[0]; return f ? f.value.trim() : ""; };
  // "0", "4" or "3-5", with or without the word days. Anything else ("about a week") is shown as written, not counted.
  var span = function (v) { var m = /^(\d{1,3})(?:\s*(?:-|–|to)\s*(\d{1,3}))?(?:\s*days?)?$/i.exec(v); return m ? { a: Math.min(+m[1], +(m[2] || m[1])), b: Math.max(+m[1], +(m[2] || m[1])) } : null; };
  var items = B.items.map(function (x, i) {
    var H = fact(x, /^healing days$/i), S = fact(x, /^sessions$/i), n = /^(\d{1,2})(?:\s*(?:sessions?|visits?))?$/i.exec(S), o = { i: i, x: x, heal: span(H), healText: H, sess: S, sessions: n ? +n[1] : 0 };
    o.areas = fact(x, /^areas?$/i).split(",").map(function (a) { return a.trim(); }).filter(Boolean);
    o.price = String(x.price || "").replace(/\.00$/, "");
    // The last day to have it: healing days before the date, moved back to a day the spa is open. 0 when that has passed.
    if (o.heal && by) {
      var d = by - o.heal.b, k = 0;
      while (k < 7 && !B.hours[KEY[at(d).getUTCDay()]]) { d--; k++; }
      o.last = d < today ? 0 : d;
    }
    return o;
  });
  var anyHeal = items.some(function (o) { return o.heal; });
  // The general consultation: the shortest name with "consult" in it, so "Laser consult for legs" does not win.
  var consult = items.filter(function (o) { return /[ck]onsul/i.test(o.x.id + " " + o.x.name); }).sort(function (p, q) { return p.x.name.length - q.x.name.length; })[0] || null;
  var list = items.filter(function (o) { return o !== consult; });
  if (!list.length) { list = items; consult = null; }
  var picked = items.filter(function (o) { return o.x.picked; });
  var target = consult || picked[0] || null;

  // ---- Shared pieces ----
  // The marks around "3–5" keep it in this order in right-to-left languages.
  var days = function (o) { return o.heal.b === 0 ? t("No healing days") : o.heal.b === 1 ? t("1 healing day") : t("{n} healing days", { n: o.heal.a < o.heal.b ? "\u2066" + o.heal.a + "–" + o.heal.b + "\u2069" : o.heal.b }); };
  var most = Math.max.apply(null, [14].concat(items.map(function (o) { return o.heal ? o.heal.b : 0; })));
  // One scale for every bar, so two treatments can be compared at a glance; the lighter part is "3 to 5 days".
  var bar = function (o) {
    if (!o.heal) return "";
    return '<span class="sm-heal"><span class="sm-bar' + (most > 21 ? " sm-long" : "") + '" style="--n:' + most + ";--a:" + (o.heal.a / most * 100).toFixed(2) + "%;--b:" + (o.heal.b / most * 100).toFixed(2) + '%" aria-hidden="true"></span><span>' + days(o) + "</span></span>";
  };
  var fit = function (o) {
    if (!by || !anyHeal) return "";
    if (!o.heal) return '<span class="sm-fit sm-dim">' + t("Healing days not listed") + "</span>";
    if (!o.last) return '<span class="sm-fit sm-no">' + t("Too close to your date") + "</span>";
    return '<span class="sm-fit">' + t(o.heal.b ? "Have it by {date}" : "Any day up to {date}", { date: say(o.last) }) + "</span>";
  };
  var add = function (o) {
    if (o === consult) return "";
    return '<button class="sm-add" data-book="pick:' + h(o.x.id) + '" aria-pressed="' + Boolean(o.x.picked) + '" aria-label="' + t(o.x.picked ? "On my list" : "Add to my list") + ": " + h(o.x.name) + '"><i aria-hidden="true">' + (o.x.picked ? "✓" : "+") + "</i>" + t(o.x.picked ? "On my list" : "Add to my list") + "</button>";
  };
  var fullNote = '<p class="sm-full" role="status">' + t("Your list is full. Take one off first.") + "</p>";
  var card = function (o, from) {
    return '<article class="sm-tr"><button class="sm-open" data-lay="view:t' + o.i + ";ib:" + from + '"><span class="sm-top"><b>' + h(o.x.name) + "</b>" + (o.price ? "<strong>" + h(o.price) + "</strong>" : "") + "</span>" + bar(o) + '</button><div class="sm-foot">' + (fit(o) || (o.x.minutes ? '<span class="sm-dim">' + t("{n} min", { n: o.x.minutes }) + "</span>" : "<span></span>")) + add(o) + "</div>" + (B.full && !o.x.picked ? fullNote : "") + "</article>";
  };
  // Asking looks up the open times in the same tap; `ab` is the page Back returns to.
  var ask = function (o, from, text, cls) { return '<button class="sm-b ' + (cls || "") + '" data-lay="view:ask' + o.i + ";ab:" + from + '" data-book="times:' + h(o.x.id) + '">' + t(text) + "</button>"; };
  var asking = consult ? "Ask for a consultation" : "See open times";
  var back = function (to, text) { return '<button class="sm-back" data-lay="view:' + to + '"><i aria-hidden="true">←</i> ' + t(text) + "</button>"; };
  var qa = function (title, body) { return body ? '<section class="sm-qa"><h3>' + t(title) + "</h3>" + body + "</section>" : ""; };
  var health = '<p class="sm-dim">' + t("Keep health details for the visit, not this chat.") + "</p>";
  var page = function (html) { return '<div class="' + skin + '"><div class="sm-in">' + html + "</div></div>"; };

  // The date: a few quick ones, or a month to tap in.
  var setTo = function (n) { return "note-" + NOTE + ":" + (n ? iso(n) : "") + ";cal:;m:"; };
  var dates = function () {
    if (!anyHeal) return "";
    var out = '<section class="sm-when"><h2>' + t("I want to look settled by") + "</h2>";
    if (!ui.cal) {
      if (by) return out + '<div class="sm-chips"><b class="sm-date">' + h(say(by)) + '</b><button class="sm-chip" data-lay="cal:1">' + t("Change") + '</button><button class="sm-chip" data-lay="' + setTo(0) + '">' + t("No date") + "</button></div></section>";
      return out + '<div class="sm-chips">' + [2, 4].map(function (w) { return '<button class="sm-chip" data-lay="' + setTo(today + w * 7) + '">' + t("In {n} weeks", { n: w }) + "</button>"; }).join("") + '<button class="sm-chip" data-lay="cal:1">' + t("Pick a date") + "</button></div></section>";
    }
    var now = at(today), first = at(by || today + 1), m = ui.m ? Math.max(0, Math.min(17, +ui.m || 0)) : (first.getUTCFullYear() - now.getUTCFullYear()) * 12 + first.getUTCMonth() - now.getUTCMonth();
    var start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m, 1) / DAY, end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + m + 1, 1) / DAY, cells = "", n;
    for (n = 0; n < at(start).getUTCDay(); n++) cells += "<span></span>";
    for (n = start; n < end; n++) cells += n > today ? '<button data-lay="' + setTo(n) + '" aria-pressed="' + (n === by) + '" aria-label="' + h(say(n)) + '">' + at(n).getUTCDate() + "</button>" : '<span class="sm-past">' + at(n).getUTCDate() + "</span>";
    var step = function (to, label, sign) { return to < 0 || to > 17 ? "<span></span>" : '<button data-lay="m:' + to + '" aria-label="' + t(label) + '">' + sign + "</button>"; };
    return out + '<div class="sm-cal"><div class="sm-mon">' + step(m - 1, "Previous month", "‹") + "<b>" + t(MONTH[at(start).getUTCMonth()]) + " " + at(start).getUTCFullYear() + "</b>" + step(m + 1, "Next month", "›") + '</div><div class="sm-days">' + WD.map(function (d) { return '<span class="sm-wd">' + t(d) + "</span>"; }).join("") + cells + '</div><button class="sm-chip" data-lay="cal:;m:">' + t("Close") + "</button></div></section>";
  };

  // The open one of the pages. An index that no longer exists falls back to the first screen.
  var view = ui.view || "", v = /^(t|ask)(\d+)$/.exec(view), cur = v ? items[+v[2]] : null;

  // ---- One treatment ----
  if (cur && v[1] === "t") {
    var x = cur.x, steps = (x.facts || []).filter(function (f) { return /^days? \d/i.test(f.key); });
    var rest = (x.facts || []).filter(function (f) { return !USED.test(f.key.trim()) || /^areas?$/i.test(f.key.trim()) || (/^healing days$/i.test(f.key.trim()) && !cur.heal) || (/^sessions$/i.test(f.key.trim()) && !(cur.sessions && cur.price)); });
    var said = function (re) { var s = fact(x, re); return s ? "<p>" + h(s) + "</p>" : ""; };
    var total = "";
    if (cur.sessions && x.amount !== null) {
      var sum = Math.round(x.amount * cur.sessions * 100) / 100, money = String(sum);
      try { money = new Intl.NumberFormat("en-US", { style: "currency", currency: B.currency || "USD" }).format(sum).replace(/\.00$/, ""); } catch { /* not a currency code */ }
      total = '<dl class="sm-dl"><div><dt>' + t("One visit") + "</dt><dd>" + h(cur.price) + "</dd></div><div><dt>" + t("Usual number of visits") + "</dt><dd>" + cur.sessions + "</dd></div><div><dt>" + t("Usual total") + "</dt><dd>" + h(money) + '</dd></div></dl><p class="sm-dim">' + t("Prices as listed. The business confirms.") + "</p>";
    }
    var settle = cur.heal || steps.length ? bar(cur) + fit(cur) + (steps.length ? '<dl class="sm-dl sm-steps">' + steps.map(function (f) { return "<div><dt>" + h(f.label) + "</dt><dd>" + h(f.text) + "</dd></div>"; }).join("") + "</dl>" : "") + '<p class="sm-dim">' + t("Days as listed. Yours can be shorter or longer.") + "</p>" : "";
    var wait = said(/^when to wait$/i);
    return page(back(ui.ib === "list" ? "list" : "", ui.ib === "list" ? "My list" : "All treatments") +
      '<div class="sm-title"><h2>' + h(x.name) + "</h2>" + (cur.price ? "<strong>" + h(cur.price) + "</strong>" : "") + "</div>" + (x.minutes ? '<p class="sm-dim">' + t("{n} min", { n: x.minutes }) + "</p>" : "") + (x.text ? '<p class="sm-text">' + h(x.text) + "</p>" : "") +
      '<div class="sm-btns">' + (consult && consult !== cur ? ask(consult, view, asking, "sm-p") : "") + ask(cur, view, "See open times", consult && consult !== cur ? "" : "sm-p") + add(cur) + "</div>" + (B.full ? fullNote : "") +
      qa("When will I look settled?", settle) + qa("What does it cost in the end?", total) + qa("Who does it?", said(/^(done by|who does it)$/i)) + qa("How does it feel?", said(/^how it feels$/i)) + qa("When should I wait?", wait ? wait + health : "") +
      qa("Details", rest.length ? '<dl class="sm-dl">' + rest.map(function (f) { return "<div><dt>" + h(f.label) + "</dt><dd>" + h(f.text) + "</dd></div>"; }).join("") + "</dl>" : "") +
      (x.image ? '<img class="sm-photo" src="' + h(x.image) + '" alt="">' : "") + (x.link ? '<button class="sm-b" data-href="' + h(x.link) + '">' + t("More about it") + "</button>" : ""));
  }

  // ---- The open times, and what goes along with the request ----
  if (cur) {
    var T = B.times && B.times.item === cur.x.id ? B.times : null, from = /^t(\d+)$/.exec(ui.ab || ""), seen = from ? items[+from[1]] : null;
    var open = B.days.filter(function (d) { return d.open; }), far = T && T.date && !open.some(function (d) { return d.date === T.date; });
    if (far) open = open.concat({ date: T.date, label: say(num(T.date)) });
    var times = !T || T.busy ? '<p role="status">' + t("Loading…") + "</p>" : T.error ? '<p role="status">' + t(T.error) + "</p>" : !T.times.length ? '<p role="status">' + t("No open times that day.") + "</p>" :
      '<div class="sm-chips">' + T.times.map(function (c) { return '<button class="sm-chip" data-book="time:' + h(cur.x.id) + "@" + h(T.date) + "@" + h(c) + '">' + h(c) + "</button>"; }).join("") + "</div>";
    var along = picked.filter(function (o) { return o !== cur; });
    var item = function (o) { return '<div class="sm-along"><span>' + h(o.x.name) + "</span>" + add(o) + "</div>"; };
    // The treatment the client came from is offered, not added by itself: only what is on the list goes along.
    var offer = seen && seen !== cur && !seen.x.picked ? '<div class="sm-qa">' + item(seen) + (B.full ? fullNote : "") + "</div>" : "";
    var goes = along.map(item).join("") + (by ? '<p class="sm-along"><span>' + t("I want to look settled by") + "</span><b>" + h(say(by)) + "</b></p>" : "");
    return page(back(h(ui.ab || ""), "Back") + '<div class="sm-title"><h2>' + h(cur.x.name) + "</h2>" + (cur.price ? "<strong>" + h(cur.price) + "</strong>" : "") + "</div>" + (cur.x.minutes ? '<p class="sm-dim">' + t("{n} min", { n: cur.x.minutes }) + "</p>" : "") + (cur.x.text ? '<p class="sm-text">' + h(cur.x.text) + "</p>" : "") +
      qa("Day", '<div class="sm-chips">' + open.map(function (d) { return '<button class="sm-chip" data-book="times:' + h(cur.x.id) + "@" + h(d.date) + '" aria-pressed="' + Boolean(T && T.date === d.date) + '">' + h(d.label) + "</button>"; }).join("") + (lookup ? '<button class="sm-chip" data-open="' + lookup.index + '">' + t("Other dates") + "</button>" : "") + "</div>") +
      qa("Time", times) + qa("Goes with your request", goes) + offer + '<div class="sm-qa"><p>' + t("Next you add your name and check it all before it is sent.") + "</p>" + health + "</div>");
  }

  // ---- My list, counted back from the date ----
  var soon = function (o) { return o.last === 0 ? -1 : o.last || 1e9; };
  if (view === "list") {
    var mine = picked.slice().sort(function (p, q) { return soon(p) - soon(q); });
    return page(back("", "All treatments") + '<h2 class="sm-h">' + (by ? t("Counting back from {date}", { date: say(by) }) : t("My list")) + "</h2>" + (by ? '<p class="sm-dim">' + t("The last open day to have each one, by its healing days.") + "</p>" : "") + dates() +
      (mine.length ? '<div class="sm-list">' + mine.map(function (o) { return card(o, "list"); }).join("") + "</div>" : "<p>" + t("Your list is empty.") + "</p>") +
      (mine.length > 1 ? '<p class="sm-text">' + t("Ask how far apart these should be.") + "</p>" : "") + (target ? '<div class="sm-btns">' + ask(target, "list", asking, "sm-p") + "</div>" : ""));
  }

  // ---- The first screen: the face, the date, the treatments ----
  // Where an area sits on the drawing (x, y of its point). An area that is not on a face is a button under it.
  var ZONES = [
    { re: /forehead|brow/i, x: 126, y: 62, d: '<ellipse cx="100" cy="62" rx="33" ry="16"/>' },
    { re: /eye(?!brow)/i, x: 140, y: 98, d: '<rect x="55" y="83" width="90" height="30" rx="15"/>' },
    { re: /cheek/i, x: 134, y: 131, d: '<ellipse cx="67" cy="131" rx="13" ry="15"/><ellipse cx="133" cy="131" rx="13" ry="15"/>' },
    { re: /\blips?\b|mouth/i, x: 118, y: 157, d: '<ellipse cx="100" cy="157" rx="24" ry="13"/>' },
    { re: /jaw|neck|chin/i, x: 118, y: 200, d: '<path d="M64 164q12 29 36 29t36-29q-6 34-14 58-22 12-44 0-8-24-14-58Z"/>' }
  ];
  var WHOLE = /^(whole |full |entire )?face$/i, areas = [];
  list.forEach(function (o) { o.areas.forEach(function (a) { if (!areas.some(function (y) { return y.name.toLowerCase() === a.toLowerCase(); })) areas.push({ name: a, whole: WHOLE.test(a), zone: -1 }); }); });
  areas.forEach(function (a, i) {
    a.i = i;
    ZONES.forEach(function (z, k) { if (a.zone < 0 && !a.whole && z.re.test(a.name)) a.zone = k; });
    a.pins = a.zone >= 0 && !areas.slice(0, i).some(function (y) { return y.zone === a.zone; });
  });
  var chosen = ui.z ? areas[+ui.z] || null : null;
  // "Face" covers every part of the face, both ways round.
  var has = function (o, a) { return o.areas.some(function (n) { return n.toLowerCase() === a.name.toLowerCase() || (a.zone >= 0 && WHOLE.test(n)) || (a.whole && ZONES.some(function (z) { return z.re.test(n); })); }); };
  var tap = function (a) { return 'data-lay="z:' + (chosen === a ? "" : a.i) + ';all:"'; };
  var pins = areas.filter(function (a) { return a.pins; }).sort(function (p, q) { return p.zone - q.zone; }), face = "";
  if (areas.length) {
    // The labels keep the height of their area where they can, and at least cur finger's height apart.
    var GAP = 53, y = pins.map(function (a) { return ZONES[a.zone].y; }), k;
    for (k = 0; k < y.length; k++) y[k] = Math.max(y[k], k ? y[k - 1] + GAP : 27);
    for (k = y.length - 1; k >= 0; k--) y[k] = Math.min(y[k], k === y.length - 1 ? 243 : y[k + 1] - GAP);
    var lit = function (a) { return chosen && (chosen === a || chosen.whole || chosen.zone === a.zone); };
    var shapes = pins.map(function (a) { return '<g class="sm-z' + (lit(a) ? " sm-on" : "") + '" ' + tap(a) + ">" + ZONES[a.zone].d + "</g>"; }).join("");
    var lines = pins.map(function (a, j) { var z = ZONES[a.zone], p = "M" + z.x + " " + z.y + "L196 " + y[j] + "H206"; return '<path class="sm-halo" d="' + p + '"/><path class="sm-lead' + (lit(a) ? " sm-on" : "") + '" d="' + p + '"/><circle class="sm-dot' + (lit(a) ? " sm-on" : "") + '" cx="' + z.x + '" cy="' + z.y + '" r="3.500"/>'; }).join("");
    var svg = '<svg viewBox="8 0 332 270" aria-hidden="true"><path class="sm-hair" d="M100 8C46 8 26 52 30 104c2 30-4 58-16 80 20 10 40 6 52-2h68c12 8 32 12 52 2-12-22-18-50-16-80C174 52 154 8 100 8Z"/><path class="sm-neck" d="M76 172v38c0 14-34 18-62 34v26h172v-26c-28-16-62-20-62-34v-38Z"/><path class="sm-skin" d="M76 206c0 18-34 22-62 38v26h172v-26c-28-16-62-20-62-38-10 14-38 14-48 0Z"/><path class="sm-skin" d="M100 32C62 32 48 62 49 100c1 40 24 88 51 88s50-48 51-88c1-38-13-68-51-68Z"/><path class="sm-hair" d="M49 96C44 58 66 38 92 33c-6 16-22 38-43 63ZM151 96c5-38-17-58-43-63 6 16 22 38 43 63Z"/><path class="sm-ink" d="M64 88q12-7 24-1M112 87q12-6 24 1M66 103q11 8 22 0M112 103q11 8 22 0M98 106q-4 18-7 25 8 6 17 1M82 156q18 4 36 0M82 156q9-8 18-4 9-4 18 4-8 11-18 11t-18-11"/>' + shapes + lines + "</svg>";
    // The labels are the real buttons (the keyboard's way in); the shapes on the face are the same tap for a finger.
    var labels = pins.map(function (a, j) { return '<button class="sm-lab" style="top:' + (y[j] / 270 * 100).toFixed(2) + '%" ' + tap(a) + ' aria-pressed="' + (chosen === a) + '"><span>' + h(a.name) + "</span></button>"; }).join("");
    var under = areas.filter(function (a) { return !a.pins; }).map(function (a) { return '<button class="sm-chip" ' + tap(a) + ' aria-pressed="' + (chosen === a) + '">' + h(a.name) + "</button>"; }).join("");
    face = '<section class="sm-map"><h2>' + t("Tap an area to see what is offered") + "</h2>" + (pins.length ? '<div class="sm-face">' + svg + labels + "</div>" : "") + (under ? '<div class="sm-chips">' + under + "</div>" : "") + "</section>";
  }

  // With a date, what is too close to it goes last; the spa's own order stays otherwise.
  var shown = list.filter(function (o) { return !chosen || has(o, chosen); });
  shown = shown.filter(function (o) { return o.last !== 0; }).concat(shown.filter(function (o) { return o.last === 0; }));
  var cut = !ui.all && shown.length > SHOWN + 1, some = cut ? shown.slice(0, SHOWN) : shown;
  var treatments = '<section class="sm-offer"><div class="sm-title"><h2>' + (chosen ? h(chosen.name) : t("Treatments")) + "</h2>" + (picked.length ? '<button class="sm-chip" data-lay="view:list">' + t("My list") + " (" + picked.length + ")</button>" : "") + '</div><div class="sm-list">' + some.map(function (o) { return card(o, ""); }).join("") + "</div>" + (cut ? '<button class="sm-b sm-more" data-lay="all:1">' + t("Show more") + " (" + (shown.length - SHOWN) + ")</button>" : "") + "</section>";
  var band = "";
  if (picked.length) band = '<section class="sm-band"><h2>' + t("My list") + "</h2><p>" + picked.map(function (o) { return h(o.x.name); }).join("<br>") + '</p><div class="sm-btns">' + ask(target, "", asking, "sm-p") + '<button class="sm-b" data-lay="view:list">' + t(by ? "See my dates" : "Open") + "</button></div></section>";
  else if (consult) band = '<section class="sm-band"><h2>' + t("Not sure what to choose?") + "</h2><p>" + [consult.x.name, consult.x.minutes ? ctx.t("{n} min", { n: consult.x.minutes }) : "", consult.price].filter(Boolean).map(function (s) { return "<bdi>" + h(s) + "</bdi>"; }).join(", ") + '</p><div class="sm-btns">' + ask(consult, "", asking, "sm-p") + "</div></section>";
  return '<div class="' + skin + '">' + head + '<div class="sm-start' + (face ? "" : " sm-noface") + '">' + face + dates() + '</div><div class="sm-in">' + treatments + band + '<nav class="sm-rows">' + others.map(function (o) { return row(o); }).join("") + "</nav>" + banner + "</div></div>";
}
