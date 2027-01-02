// Front desk: a dental practice from the patient's side, drawn from ctx.book. Why they come (pain first), what each visit
// costs, what happens in it, and its open times in place. The practice's facts drive it, each optional:
//   For: pain, check-up, child, new patient        the reasons on the first screen
//   Steps: Welcome 5, X-rays 10, Dentist 15        the visit in minutes
//   Bring: photo ID, insurance card
//   Price with <insurer>: $24
// Other facts show as written. The look-up, the request form and Send are the card's own. Without ctx.book: a plain menu.
function render(ctx) {
  var h = ctx.h, biz = ctx.business, b = ctx.book, ui = ctx.ui || {}, SHOWN = 8, DAYS = 6;
  var tx = function (s, o) { return ctx.t(s, o); };
  var t = function (s, o) { return h(ctx.t(s, o)); };
  var I = function (d) { return '<svg class="fd-i" viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; };
  var chev = I("m9 5 7 7-7 7");

  // ---- The practice's name, small: the first question is the patient's ----
  var logo = biz.logo ? '<span class="fd-logo' + (biz.logoWide ? " fd-wide" : "") + '"><img src="' + h(biz.logo) + '" alt="' + (biz.logoWide ? h(biz.name) : "") + '" data-fallback="' + h(biz.initials) + '"></span>' : "";
  var brand = '<div class="fd-brand">' + logo + "<div>" + (biz.logo && biz.logoWide ? "" : "<b>" + h(biz.name) + "</b>") + "HOURS</div></div>";
  var banner = biz.banner ? '<img class="fd-banner" src="' + h(biz.banner) + '" alt="">' : "";

  // The rest of the menu. The look-up stays: it is the plain list, also of what is not sent to the card.
  var menu = function (big) {
    var l = ctx.options.filter(function (o) { return big || o.kind !== "request"; });
    return l.length ? '<nav class="' + (big ? "fd-menu" : "fd-links") + '">' + l.map(function (o) {
      return '<button class="fd-opt" data-open="' + o.index + '"><span class="fd-ic">' + o.icon + "</span><span><b>" + h(o.title) + "</b>" + (big && o.description ? "<small>" + h(o.description) + "</small>" : "") + "</span></button>";
    }).join("") + "</nav>" : "";
  };
  if (!b || !b.items.length) return '<div class="fd"><header class="fd-hd">' + brand.replace("HOURS", biz.subtitle ? "<span>" + h(biz.subtitle) + "</span>" : "") + '</header><div class="fd-in">' + menu(true) + banner + "</div></div>";

  // ---- What the practice wrote ----
  var fact = function (x, re) { return (x.facts || []).filter(function (f) { return re.test(f.key.trim()); })[0]; };
  var parts = function (f) { return f ? f.value.split(",").map(function (s) { return s.trim(); }).filter(Boolean) : []; };
  var FOR = /^for$/i, STEPS = /^steps$/i, BRING = /^bring$/i, WITH = /^price with (.+)$/i;
  var WHY = [
    { id: "pain", re: /^pain$/i, text: tx("Something hurts") },
    { id: "check", re: /^check-?\s?ups?$/i, text: tx("I am due a check-up") },
    { id: "child", re: /^child(ren)?$/i, text: tx("It is for my child") },
    { id: "new", re: /^new( patients?)?$/i, text: tx("I am new here") }
  ];
  WHY.forEach(function (w) { w.items = b.items.filter(function (x) { return parts(fact(x, FOR)).some(function (p) { return w.re.test(p); }); }); });
  var reasons = WHY.filter(function (w) { return w.items.length; });
  var priced = b.items.some(function (x) { return x.price; });

  // ---- Notes: what is chosen is only what the note says, so the page and the form cannot differ ----
  // A semicolon separates pairs in data-lay, so no value may hold one.
  var safe = function (s) { return String(s).replace(/\s*;\s*/g, ", "); };
  var note = function (label) { return String(ui["note-" + label] || ""); };
  var has = function (label, v) { return (", " + note(label) + ", ").indexOf(", " + v + ", ") >= 0; };
  var press = function (cls, label, v, on, next, inner) { return '<button class="' + cls + '" aria-pressed="' + on + '" data-lay="' + h("note-" + label + ":" + next) + '"' + inner; };
  // One of these; tapped again it is taken back.
  var single = function (label, list) { return '<div class="fd-chips" role="group" aria-label="' + h(label) + '">' + list.map(function (s) { var v = safe(s), on = note(label) === v; return press("fd-chip", label, v, on, on ? "" : v, ">" + h(s) + "</button>"); }).join("") + "</div>"; };
  // Any of these, in the order they are listed.
  var many = function (label, list) {
    var vals = list.map(safe);
    return '<div class="fd-chips" role="group" aria-label="' + h(label) + '">' + vals.map(function (v) {
      var on = has(label, v), next = vals.filter(function (x) { return x === v ? !on : has(label, x); }).join(", ");
      return press("fd-chip", label, v, on, next, ">" + h(v) + "</button>");
    }).join("") + "</div>";
  };
  var going = function () {
    var l = Object.keys(ui).filter(function (k) { return k.indexOf("note-") === 0 && String(ui[k]).trim(); });
    return l.length ? '<section class="fd-notes"><div><h3>' + t("Goes with your request") + "</h3><dl>" + l.map(function (k) { return "<div><dt>" + h(k.slice(5)) + "</dt><dd>" + h(ui[k]) + "</dd></div>"; }).join("") + '</dl></div><button class="fd-text" data-book="clear">' + t("Remove") + "</button></section>" : "";
  };

  // ---- Prices: the listed one, or what the practice published for an insurer ----
  var INS = tx("Your insurance"), plans = [];
  b.items.forEach(function (x) { (x.facts || []).forEach(function (f) { var m = WITH.exec(f.key.trim()), n = m && safe(m[1].trim()); if (n && !plans.some(function (p) { return p.toLowerCase() === n.toLowerCase(); })) plans.push(n); }); });
  var plan = plans.filter(function (p) { return p === note(INS); })[0] || "";
  var withPlan = function (x) { return plan && (x.facts || []).filter(function (y) { var m = WITH.exec(y.key.trim()); return m && safe(m[1].trim()).toLowerCase() === plan.toLowerCase(); })[0]; };
  var price = function (x) {
    var f = withPlan(x);
    if (f) return "<b>" + h(f.value) + "</b><small>" + h(plan) + "</small>" + (x.price ? "<small>" + t("Listed price") + " " + h(x.price) + "</small>" : "");
    return x.price ? "<b>" + h(x.price) + "</b>" + (plan ? "<small>" + t("Listed price") + "</small>" : "") : "";
  };
  var picker = function () { return plans.length ? '<h3 class="fd-lab">' + h(INS) + "</h3>" + single(INS, plans) : ""; };
  var confirms = priced || plans.length ? '<p class="fd-fine">' + t("{name} confirms what you pay.", { name: biz.name }) + "</p>" : "";
  var mins = function (x) { return x.minutes ? t("{n} min", { n: x.minutes }) : ""; };

  var go = function (x) { return 'data-lay="' + h("view:visit;item:" + x.id + ";from:" + (ui.view && ui.view !== "visit" ? ui.view : "") + ";days:") + '"'; };
  var rows = function (list) {
    var cut = !ui.all && list.length > SHOWN + 1;
    return '<ul class="fd-rows">' + (cut ? list.slice(0, SHOWN) : list).map(function (x) {
      var p = price(x);
      return '<li><button class="fd-row" ' + go(x) + '><span class="fd-nm"><b>' + h(x.name) + "</b>" + (x.minutes ? "<small>" + mins(x) + "</small>" : "") + "</span>" + (p ? '<span class="fd-pr">' + p + "</span>" : "") + chev + "</button></li>";
    }).join("") + "</ul>" + (cut ? '<button class="fd-text" data-lay="all:1">' + t("Show more") + " (" + (list.length - SHOWN) + ")</button>" : "");
  };

  // ---- Open times of one visit, looked up by the card when asked ----
  var times = function (x) {
    var T = b.times && b.times.item === x.id ? b.times : null;
    if (!T) return '<button class="fd-go" data-book="times:' + h(x.id) + '">' + t("See the soonest times") + "</button>";
    var open = b.days.filter(function (d) { return d.open; }), at = open.map(function (d) { return d.date; }).indexOf(T.date);
    var cut = !ui.days && open.length > DAYS && at < DAYS, day = open[at];
    return '<section class="fd-times">' + (T.date ? "<h3>" + h(day ? day.label : T.date) + "</h3>" : "") + '<div class="fd-days">' + (cut ? open.slice(0, DAYS) : open).map(function (d) {
      return '<button class="fd-chip" aria-pressed="' + (d.date === T.date) + '" data-book="times:' + h(x.id + "@" + d.date) + '">' + h(d.label) + "</button>";
    }).join("") + "</div>" + (cut ? '<button class="fd-text" data-lay="days:1">' + t("Show more") + "</button>" : "") + '<div role="status">' +
      (T.busy ? '<p class="fd-mut">' + t("Looking…") + "</p>" : T.error ? "<p>" + t(T.error) + "</p>" : T.times.length ? '<div class="fd-slots">' + T.times.map(function (s) {
        return '<button class="fd-slot" data-book="time:' + h(x.id + "@" + T.date + "@" + s) + '">' + h(s) + "</button>";
      }).join("") + "</div>" : '<p class="fd-mut">' + t("No open times that day.") + "</p>") + "</div></section>";
  };

  var EASY = tx("To make it easier");
  var wishes = function () {
    return '<section><h3>' + h(EASY) + "</h3>" + many(EASY, [tx("Go slowly"), tx("Tell me before each step"), tx("Stop when I raise my hand")]) + '<p class="fd-fine">' + t("These are wishes. {name} confirms what it can do.", { name: biz.name }) + "</p></section>";
  };

  // ---- One visit ----
  var visit = function (x, tag) {
    var p = price(x), meta = mins(x);
    // "X-rays 10" or "X-rays: 10 min"; a step without a number is shown without one.
    var steps = parts(fact(x, STEPS)).map(function (s) { var m = /^(.*?)[\s:]+(\d{1,3})(\s*min[a-z]*\.?)?$/i.exec(s); return m && m[1] ? { n: m[1], m: Number(m[2]) } : { n: s, m: 0 }; });
    var timed = steps.length > 1 && steps.every(function (s) { return s.m; });
    var bring = parts(fact(x, BRING));
    var rest = (x.facts || []).filter(function (f) { var l = f.key.trim(); return !FOR.test(l) && !STEPS.test(l) && !BRING.test(l) && !WITH.test(l); });
    return '<div class="fd-top"><' + tag + ">" + h(x.name) + "</" + tag + ">" + (p || meta ? '<p class="fd-sum">' + (p ? '<span class="fd-pr">' + p + "</span>" : "") + (meta ? "<span>" + meta + "</span>" : "") + "</p>" : "") + (x.text ? "<p>" + h(x.text) + "</p>" : "") + "</div>" +
      picker() + (p ? confirms : "") + wishes() + going() + times(x) +
      (steps.length ? "<section><h3>" + t("What happens, in minutes") + "</h3>" + (timed ? '<div class="fd-strip" aria-hidden="true">' + steps.map(function (s) { return '<i style="flex-grow:' + s.m + '"></i>'; }).join("") + "</div>" : "") + '<ol class="fd-steps">' + steps.map(function (s) {
        return "<li><b>" + (s.m ? t("{n} min", { n: s.m }) : "") + "</b><span>" + h(s.n) + "</span></li>";
      }).join("") + "</ol></section>" : "") +
      (bring.length ? "<section><h3>" + t("What to bring") + '</h3><ul class="fd-bring">' + bring.map(function (s) { return "<li>" + I("m5 12.500 4.500 4.500L19 7.500") + "<span>" + h(s) + "</span></li>"; }).join("") + "</ul></section>" : "") +
      (rest.length ? '<dl class="fd-facts">' + rest.map(function (f) { return "<div><dt>" + h(f.label) + "</dt><dd>" + h(f.text) + "</dd></div>"; }).join("") + "</dl>" : "") +
      (x.image ? '<img class="fd-photo" src="' + h(x.image) + '" alt="">' : "");
  };

  // ---- The mouth as in a mirror. The drawing is a picture; real buttons lie over it, so it works without a mouse ----
  var WHERE = tx("Where it hurts");
  var ZONES = [["ul", tx("Upper left, back"), 30, 56, 82, 106], ["uf", tx("Upper front"), 112, 12, 136, 98], ["ur", tx("Upper right, back"), 248, 56, 82, 106], ["ll", tx("Lower left, back"), 30, 166, 82, 106], ["lf", tx("Lower front"), 112, 218, 136, 98], ["lr", tx("Lower right, back"), 248, 166, 82, 106]];
  var mouth = function () {
    var teeth = "", now = "";
    [1, 0].forEach(function (up) {
      for (var i = 0; i < 14; i++) {
        var a = Math.PI * (1 + (i + 0.5) / 14), back = i < 4 || i > 9, w = back ? 24 : i < 6 || i > 7 ? 18 : 21, hi = back ? 25 : 22;
        var z = (up ? "u" : "l") + (i < 4 ? "l" : i > 9 ? "r" : "f"), on = ZONES.some(function (q) { return q[0] === z && note(WHERE) === safe(q[1]); });
        teeth += '<g transform="translate(' + (180 + 118 * Math.cos(a)).toFixed(1) + " " + (up ? 150 + 108 * Math.sin(a) : 178 - 108 * Math.sin(a)).toFixed(1) + ") rotate(" + ((up ? 1 : -1) * ((i + 0.5) / 14 * 180 - 90)).toFixed(1) + ')"><rect class="fd-t' + (on ? " fd-on" : "") + '" x="' + -w / 2 + '" y="' + -hi / 2 + '" width="' + w + '" height="' + hi + '" rx="' + (back ? 7 : 6) + '"/>' + (back ? '<path class="fd-g" d="M' + -w / 4 + " 0h" + w / 2 + "M0 " + -hi / 5 + "v" + hi / 2.5 + '"/>' : "") + "</g>";
      }
    });
    var hits = ZONES.map(function (q) {
      var v = safe(q[1]), on = note(WHERE) === v;
      if (on) now = q[1];
      return press("fd-zone", WHERE, v, on, on ? "" : v, ' aria-label="' + h(q[1]) + '" style="left:' + ((q[2] - 30) / 3).toFixed(2) + "%;top:" + ((q[3] - 12) / 3.04).toFixed(2) + "%;width:" + (q[4] / 3).toFixed(2) + "%;height:" + (q[5] / 3.04).toFixed(2) + '%"></button>');
    }).join("");
    return '<div class="fd-mouth" role="group" aria-label="' + h(WHERE) + '"><svg viewBox="30 12 300 304" aria-hidden="true"><path class="fd-gum" d="M34 152C34 62 98 16 180 16s146 46 146 136H264c0-48-36-78-84-78s-84 30-84 78Z"/><path class="fd-gum" d="M34 176c0 90 64 136 146 136s146-46 146-136H264c0 48-36 78-84 78s-84-30-84-78Z"/><path class="fd-tongue" d="M118 250c-8-50 20-72 62-72s70 22 62 72c-18 14-40 18-62 18s-44-4-62-18Z"/><path class="fd-line" d="M180 192v50"/>' + teeth + "</svg>" + hits + '</div><p class="fd-now" role="status">' + (now ? h(now) : "") + "</p>";
  };

  var page = "", back = function (to) { return '<button class="fd-back" data-lay="' + h("view:" + to + ";item:;from:;days:;all:") + '">' + I("m15 5-7 7 7 7") + t("Back") + "</button>"; };
  var why = function (id) { return reasons.filter(function (w) { return w.id === id; })[0]; };
  var item = ui.view === "visit" ? b.items.filter(function (x) { return x.id === ui.item; })[0] : null;

  if (item) page = back(why(ui.from) ? ui.from : "") + visit(item, "h1");
  else if (ui.view === "pain" && why("pain")) {
    var list = why("pain").items, first = list[0], contact = ctx.options.filter(function (o) { return o.kind === "contact"; })[0];
    page = back("") + "<h1>" + t("Something hurts") + '</h1><section class="fd-now-box"><h2>' + t("Do not wait for a reply here") + "</h2><p>" + t("Call your local emergency number or go to an emergency department if swelling spreads or makes it hard to breathe or swallow, if bleeding does not stop, or after a blow to the face or head.") + "</p>" + (contact ? '<button class="fd-text" data-open="' + contact.index + '">' + h(contact.title) + "</button>" : "") + "</section>" +
      '<div class="fd-two"><section><h2>' + h(WHERE) + '</h2><p class="fd-mut">' + t("As in a mirror: your left is on the left. Tap the area, or leave it out.") + "</p>" + mouth() + "</section><section>" +
      "<h3>" + t("Since when") + "</h3>" + single(tx("Since when"), [tx("Today"), tx("A few days"), tx("Longer")]) +
      "<h3>" + t("How it feels") + "</h3>" + many(tx("How it feels"), [tx("Hurts when I bite"), tx("Hot or cold sets it off"), tx("A constant ache"), tx("Broken or chipped")]) +
      '<p class="fd-fine">' + t("These notes are for {name} only. You see them on the form before you send. Nothing is judged here.", { name: biz.name }) + "</p></section></div>" +
      (list.length === 1 ? '<section class="fd-one">' + rows(list) + "</section>" + wishes() + times(first) : "<h2>" + t("Visits") + "</h2>" + rows(list) + confirms);
  } else if (why(ui.view)) page = back("") + "<h1>" + h(why(ui.view).text) + "</h1>" + rows(why(ui.view).items) + picker() + confirms;
  if (page) return '<div class="fd"><div class="fd-in fd-page">' + page + "</div></div>";

  // ---- The first screen ----
  // Hours as published for the next day the practice opens.
  var next = b.days.filter(function (d) { return d.open; })[0];
  var hrs = next && b.hours[["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date(next.date + "T12:00:00Z").getUTCDay()]];
  brand = brand.replace("HOURS", hrs ? "<span>" + t("Opening hours {day}: {a} to {b}", { day: next.label, a: hrs[0], b: hrs[1] }) + "</span>" : "");
  var ART = {
    pain: '<path class="fd-a" d="M12 14c5-4 8-1 11-1s6-3 11 1c5 5 1 13-1 18-1 4-2 7-4 7-3 0-2-9-6-9s-3 9-6 9c-2 0-3-3-4-7-2-5-6-13-1-18Z"/><path d="m25 13-4 7 5 3-3 6"/>',
    check: '<path d="M9 37 26 20"/><circle class="fd-a" cx="31" cy="14" r="8.500"/><path d="M27 14a4.500 4.500 0 0 1 4-4.500"/>',
    child: '<rect x="19" y="21" width="8" height="19" rx="4"/><rect class="fd-a" x="15" y="6" width="16" height="13" rx="3"/><path d="M20 7v11M23 7v11M26 7v11"/>',
    "new": '<rect class="fd-a" x="10" y="9" width="26" height="31" rx="4"/><path d="M18 9V6h10v3M17 20h12M17 27h12M17 34h7"/>'
  };
  var alone = b.items.length === 1 && !reasons.length;
  return '<div class="fd"><header class="fd-hd">' + brand + (reasons.length ? "<h1>" + t("What brings you in?") + '</h1><div class="fd-why">' + reasons.map(function (w) {
    var x = w.items[0], lone = w.items.length === 1, f = lone && withPlan(x);
    var sub = lone ? [h(x.name), mins(x), f ? h(f.value + " (" + plan + ")") : x.price ? h(x.price) : ""].filter(Boolean) : w.items.map(function (y) { return h(y.name); });
    sub = sub.map(function (y) { return "<bdi>" + y + "</bdi>"; }).join(", ");
    return '<button class="fd-r' + (w.id === "pain" ? " fd-hurt" : "") + '" ' + (lone && w.id !== "pain" ? go(x) : 'data-lay="view:' + w.id + '"') + '><svg viewBox="0 0 46 46" aria-hidden="true">' + ART[w.id] + "</svg><span><b>" + h(w.text) + "</b><small>" + sub + "</small></span></button>";
  }).join("") + "</div>" : "") + '</header><div class="fd-in">' +
    (alone ? visit(b.items[0], "h2") : "<h2>" + t("Visits") + "</h2>" + picker() + rows(b.items) + confirms) + menu(false) + banner + "</div></div>";
}
