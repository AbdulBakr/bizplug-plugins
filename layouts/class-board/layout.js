// Class board: when am I free, what can I do then, how hard is it, and what will it cost? Drawn from ctx.book.
// The plugin knows opening hours and open times, not a timetable: a class has a clock time here only when the business wrote
// a Times fact, and a time can be requested only after the look-up returned it. Without ctx.book it is a plain menu.
function render(ctx) {
  var h = ctx.h, b = ctx.business, B = ctx.book, ui = ctx.ui;
  var t = function (text, o) { return h(ctx.t(text, o)); };
  var DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"], NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], SHOWN = 8;

  // ---- The top: the name, and the loaded end of a barbell. ----
  var bar = '<svg class="cb-bar" viewBox="0 0 150 72" aria-hidden="true"><path class="cb-steel" d="M0 32h150v8H0z"/><rect class="cb-steel" x="30" y="26" width="7" height="20" rx="2"/>' +
    [[40, 22], [53, 34], [67, 48], [82, 62]].map(function (p, i) { return '<rect class="cb-p' + i + '" x="' + p[0] + '" y="' + (36 - p[1] / 2) + '" width="' + (10 + i) + '" height="' + p[1] + '" rx="3"/>'; }).join("") + '<rect class="cb-steel" x="98" y="24" width="8" height="24" rx="2"/></svg>';
  var logo = b.logo ? '<span class="cb-logo' + (b.logoWide ? " cb-wide" : "") + '"><img src="' + h(b.logo) + '" alt="' + (b.logoWide ? h(b.name) : "") + '" data-fallback="' + h(b.initials) + '"></span>' : "";
  var head = '<header class="cb-head"><div class="cb-id">' + logo + "<div>" + (b.logo && b.logoWide ? "" : "<h1>" + h(b.name) + "</h1>") + (b.subtitle ? "<p>" + h(b.subtitle) + "</p>" : "") + "</div></div>" + bar + "</header>";
  var banner = b.banner ? '<img class="cb-banner" src="' + h(b.banner) + '" alt="">' : "";
  var rows = function (list) {
    return '<div class="cb-opts">' + list.map(function (o) { return '<button class="cb-opt" data-open="' + o.index + '">' + o.icon + "<span><b>" + h(o.title) + "</b>" + (o.description ? "<small>" + h(o.description) + "</small>" : "") + "</span></button>"; }).join("") + "</div>";
  };
  var wrap = function (html) { return '<div class="cb">' + html + "</div>"; };
  if (!B) return wrap(head + '<div class="cb-in cb-menu">' + rows(ctx.options) + banner + "</div>");

  // ---- What the business wrote. A label is matched in any case; a value that cannot be read is shown as text, never guessed at. ----
  var norm = function (s) { return String(s).toLowerCase().replace(/[^a-z]+/g, " ").trim(); };
  var fact = function (x, label) { var f = x.facts.filter(function (y) { return norm(y.key) === label; })[0]; return f ? f.value : ""; };
  // "Mon 07:00, Wed 18:30", also "Mon-Fri 6:30 am" and a second time after a comma. One part it cannot read: null for all.
  var clock = function (s) {
    var m = /^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/i.exec(s), n = m ? +m[1] : 99;
    if (!m || +m[2] > 59 || (m[3] ? n < 1 || n > 12 : n > 23)) return "";
    if (m[3]) n = n % 12 + (/pm/i.test(m[3]) ? 12 : 0);
    return (n < 10 ? "0" : "") + n + ":" + m[2];
  };
  var dayNo = function (s) { var k = s.toLowerCase(), full = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]; return k.length < 3 ? -1 : full.map(function (f) { return f.indexOf(k) === 0; }).indexOf(true); };
  var timetable = function (value) {
    // A value of 400 characters was cut by the card, so its end may be missing.
    if (!value || value.length >= 400) return null;
    var out = [], on = null, parts = value.split(/[,;]/);
    for (var i = 0; i < parts.length; i++) {
      var s = parts[i].trim(), m = /^([a-z]+)\.?(?:\s*[-\u2013]\s*([a-z]+)\.?)?\s+(\d.*)$/i.exec(s);
      if (m) {
        var a = dayNo(m[1]), z = m[2] ? dayNo(m[2]) : a;
        if (a < 0 || z < 0) return null;
        for (on = [a]; a !== z; on.push(a)) a = (a + 1) % 7;
      }
      var at = clock(m ? m[3] : s);
      if (!on || !at) return null;
      on.forEach(function (d) { out.push({ day: d, time: at }); });
    }
    return out;
  };
  var effort = function (x) {
    var m = /^(\d{1,2})\s*(?:of|out of|\/)\s*(\d{1,2})(?!\d)/i.exec(fact(x, "effort"));
    return m && +m[1] >= 1 && +m[1] <= +m[2] && +m[2] <= 10 ? { n: +m[1], of: +m[2] } : null;
  };
  var cur = function (n) { return new Intl.NumberFormat("en-US", { style: "currency", currency: B.currency || "USD" }).format(n).replace(/\.00$/, ""); };
  var price = function (x) { return x.price ? x.price.replace(/\.00$/, "") : ""; };
  // An amount only when the whole text is a sum, in the business's own currency: "$49", "49 USD", "49".
  var amount = function (s) {
    var m = /^(\D*)(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(\D*)$/.exec(s.trim()), sign = m ? (m[1] + m[3]).trim() : "";
    return m && (!sign || sign === (B.currency || "USD") || sign === cur(1).replace("1", "").trim()) ? +m[2].replace(/,/g, "") : null;
  };
  var MONTHS = 3, WEEKS = 13;
  // A membership (Per month) or a pass (Classes: 10). month and pack stay empty when the price cannot be added up for certain.
  var planOf = function (x) {
    var per = fact(x, "per month"), n = /^\d+/.exec(fact(x, "classes")), many = n ? +n[0] : 0, month = null;
    if (!per && !many) return null;
    if (per) { month = /\d/.test(per) ? amount(per) : x.amount; if (x.amount && month !== x.amount) month = null; }
    var fee = fact(x, "joining fee"), add = fee ? amount(fee) : 0;
    return { x: x, month: month, many: many, pack: !per && x.amount ? x.amount : null, fee: add || 0, sure: add !== null };
  };
  var all = B.items.map(function (x, i) { return { i: i, x: x, plan: planOf(x), at: timetable(fact(x, "times")), eff: effort(x) }; });
  var classes = all.filter(function (c) { return !c.plan; }), plans = all.filter(function (c) { return c.plan; });
  var sums = plans.filter(function (c) { return c.plan.sure && (c.plan.month || c.plan.pack); });
  // Nothing but memberships: then they are what can be requested here.
  if (!classes.length) classes = plans;

  // ---- Days and the times of day. ----
  var FREE = { early: ["Before work", 0, 540], mid: ["Midday", 540, 960], late: ["After work", 960, 1440] }, free = FREE[ui.free] || null;
  var mins = function (s) { return +s.slice(0, 2) * 60 + +s.slice(3, 5); };
  var fits = function (time) { var m = mins(time); return !free || (m >= free[1] && m < free[2]); };
  var weekday = function (date) { return new Date(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)).getDay(); };
  var hours = function (d) { return d.open ? B.hours[DAYS[weekday(d.date)]] : null; };
  var now = new Date(), nowMin = now.getHours() * 60 + now.getMinutes();
  var ahead = function (date, time) { return date !== B.today || mins(time) > nowMin; };
  var listed = function (c, d) { return c.at && d.open ? c.at.filter(function (s) { return s.day === weekday(d.date) && ahead(d.date, s.time); }).map(function (s) { return s.time; }).sort() : []; };

  // ---- Small parts. ----
  var plates = function (e) {
    var o = "", w = 8, gap = 3;
    for (var i = 0; i < e.of; i++) { var y = 10 + 14 * (i + 1) / e.of; o += '<rect class="' + (i < e.n ? "cb-on" : "cb-off") + '" x="' + (5 + i * (w + gap)) + '" y="' + (13 - y / 2) + '" width="' + w + '" height="' + y + '" rx="1.500"/>'; }
    var wide = 7 + e.of * (w + gap);
    return '<svg class="cb-pl" viewBox="0 0 ' + wide + ' 26" width="' + wide + '" height="26" aria-hidden="true"><rect class="cb-rod" y="11.500" width="' + wide + '" height="3" rx="1"/>' + o + "</svg>";
  };
  var hard = function (c) { return c.eff ? '<span class="cb-eff">' + plates(c.eff) + "<span>" + t("Effort {n} of {t}", { n: c.eff.n, t: c.eff.of }) + "</span></span>" : ""; };
  var line = function (x) { return [x.minutes ? t("{n} min", { n: x.minutes }) : "", h(price(x))].filter(Boolean).join(" · "); };
  var pick = function (x) { return '<button class="cb-b" data-book="pick:' + h(x.id) + '" aria-pressed="' + x.picked + '">' + t(x.picked ? "On my list" : "Add to my list") + "</button>"; };
  var full = B.full ? '<p class="cb-say" role="status">' + t("Your list holds three. Remove one to add another.") + "</p>" : "";
  var ask = function (x, date, time, words) { return '<button class="' + (words ? "cb-b cb-go" : "cb-time") + '" data-book="time:' + h(x.id) + "@" + date + "@" + h(time) + '"' + (words ? "" : ' aria-label="' + t("Request {time}", { time: time }) + '"') + ">" + (words ? t("Request {time}", { time: time }) : h(time)) + "</button>"; };
  var look = function (x, date, label, cls, name) { return '<button class="' + cls + '" data-book="times:' + h(x.id) + "@" + date + '"' + (name ? ' aria-label="' + name + '"' : "") + ">" + label + "</button>"; };
  var asked = function (x, date) { return B.times && B.times.item === x.id && B.times.date === date ? B.times : null; };
  // What the look-up answered, under the class it was asked for. `want`: the time the business lists.
  var answer = function (x, date, want, extra) {
    var T = asked(x, date), s = "";
    if (!T) return "";
    if (T.busy) return '<div class="cb-ans"><p role="status">' + t("Looking…") + "</p></div>";
    if (T.error) return '<div class="cb-ans"><p role="status">' + t(T.error) + "</p>" + look(x, date, t("Try again"), "cb-b") + "</div>";
    var open = T.times.filter(function (y) { return ahead(date, y); }), fit = want ? open : open.filter(fits);
    if (want && open.indexOf(want) >= 0) s = '<div class="cb-btns">' + ask(x, date, want, true) + (extra ? pick(x) : "") + "</div>";
    else {
      // The other open times are not this class's listed ones, so they are left to the plain list.
      if (want) s = '<p role="status">' + t("{time} is not open that day.", { time: want }) + "</p>" + ctx.options.filter(function (o) { return o.kind === "lookup"; }).map(function (o) { return '<button class="cb-b" data-open="' + o.index + '">' + h(o.title) + "</button>"; }).join("");
      else if (!open.length) s = '<p role="status">' + t("No open times that day.") + "</p>";
      else if (!fit.length) s = "<p>" + t("Nothing at this time of day.") + '</p><button class="cb-b" data-lay="free:">' + t("Show the whole day") + "</button>";
      else s = "<h3>" + t("Open times") + '</h3><div class="cb-times">' + fit.map(function (y) { return ask(x, date, y); }).join("") + "</div>";
      if (extra) s += '<div class="cb-btns">' + pick(x) + "</div>";
    }
    return '<div class="cb-ans">' + s + (!want && fit.length || open.indexOf(want) >= 0 ? '<p class="cb-fine">' + t("{name} confirms each request.", { name: b.name }) + "</p>" : "") + "</div>";
  };
  var strip = function (days, on, button) {
    return '<div class="cb-week" role="group" aria-label="' + t("Day") + '">' + days.map(function (d) {
      return "<button " + button(d) + ' class="cb-day' + (d.open ? "" : " cb-shut") + '" aria-pressed="' + (d.date === on) + '" aria-label="' + h(d.label) + (d.open ? "" : ". " + t("Closed that day.")) + '"><span>' + t(NAMES[weekday(d.date)]) + "</span><b>" + +d.date.slice(8, 10) + "</b></button>";
    }).join("") + "</div>";
  };
  var span = function (d) { var o = hours(d); return o ? '<bdi dir="ltr">' + h(o[0]) + "\u2013" + h(o[1]) + "</bdi>" : ""; };
  var week = ui.w ? B.days.slice(7, 14) : B.days.slice(0, 7);
  var other = '<button class="cb-link" data-lay="w:' + (ui.w ? "" : "1") + ';d:">' + t("Other dates") + "</button>";
  var back = '<nav class="cb-nav"><button class="cb-link" data-lay="view:">' + ctx.icon("arrow") + "<span>" + t("All classes") + "</span></button></nav>";
  var open = function (c) { return 'data-lay="view:class;c:' + c.i + ';w:"'; };
  var name = function (c, text) {
    return '<button class="cb-name" ' + open(c) + "><b>" + h(c.x.name) + "</b>" + (line(c.x) ? "<span>" + line(c.x) + "</span>" : "") + hard(c) + (!c.eff && fact(c.x, "effort") ? "<span>" + h(fact(c.x, "effort")) + "</span>" : "") + (text && c.x.text ? '<span class="cb-text">' + h(c.x.text) + "</span>" : "") + "</button>";
  };

  // ---- One class. ----
  var cls = ui.view === "class" ? all[+ui.c] : null;
  if (cls) {
    var x = cls.x, used = ["effort"], when = "";
    var section = function (title, label) { var v = fact(x, label); used.push(label); return v ? '<section class="cb-qa"><h2>' + t(title) + "</h2><p>" + h(v) + "</p></section>" : ""; };
    if (cls.at) {
      // The business lists its times: the next ones, each with its own look-up.
      used.push("times");
      var next = [];
      B.days.forEach(function (d) { listed(cls, d).forEach(function (time) { next.push({ d: d, time: time }); }); });
      var few = ui.more ? next : next.slice(0, 5);
      when = few.map(function (s) {
        var mine = asked(x, s.d.date);
        return '<div class="cb-row"><b class="cb-t">' + h(s.time) + '</b><span class="cb-when">' + h(s.d.label) + "</span>" + (mine ? "" : look(x, s.d.date, t("Check"), "cb-b", t("Check") + ": " + h(s.d.label + " " + s.time))) + answer(x, s.d.date, s.time) + "</div>";
      }).join("") + (few.length < next.length ? '<button class="cb-link" data-lay="more:1">' + t("Show more") + "</button>" : "");
    }
    if (!when) {
      var got = B.times && B.times.item === x.id ? B.times.date : "";
      when = '<div class="cb-dayline"><p>' + t("Tap a day to see its open times.") + "</p>" + other + "</div>" + strip(week, got, function (d) { return d.open ? 'data-book="times:' + h(x.id) + "@" + d.date + '"' : "disabled"; }) + (got ? answer(x, got, "") : "");
    }
    var qa = (fact(x, "effort") ? '<section class="cb-qa"><h2>' + t("How hard is it?") + "</h2><p>" + (cls.eff ? plates(cls.eff) + " " : "") + h(fact(x, "effort")) + "</p></section>" : "") +
      section("What do I bring?", "bring") + section("Who runs it?", "coach") + section("Who is it for?", "good for");
    var left = x.facts.filter(function (f) { return used.indexOf(norm(f.key)) < 0; });
    var first = ui["note-First visit"], shot = x.image ? '<img class="cb-shot" src="' + h(x.image) + '" alt="">' : "";
    return wrap('<div class="cb-in">' + back + '<div class="cb-top"><div><h1>' + h(x.name) + "</h1>" + (line(x) ? '<p class="cb-line">' + line(x) + "</p>" : "") + (x.text ? "<p>" + h(x.text) + "</p>" : "") + "</div>" + shot + "</div>" +
      '<div class="cb-btns">' + pick(x) + '<button class="cb-b" data-lay="note-First visit:' + (first ? "" : "Yes") + '" aria-pressed="' + Boolean(first) + '">' + t("It is my first visit") + "</button></div>" + full +
      '<section class="cb-qa cb-open"><h2>' + t("When can I go?") + "</h2>" + when + "</section>" + qa +
      (left.length ? '<dl class="cb-facts">' + left.map(function (f) { return "<div><dt>" + h(f.label) + "</dt><dd>" + h(f.text) + "</dd></div>"; }).join("") + "</dl>" : "") +
      '<div class="cb-btns cb-end">' + (sums.length ? '<button class="cb-b" data-lay="view:cost;more:' + (!cls.plan && x.amount && !fact(x, "limit") ? ";k:" + cls.i : "") + '">' + t("What will it cost?") + "</button>" : "") + (x.link ? '<button class="cb-b" data-href="' + h(x.link) + '">' + t("Full details") + "</button>" : "") + "</div></div>");
  }

  // ---- Three months, added up from the listed prices only. ----
  if (ui.view === "cost" && sums.length) {
    var times = +ui.n || 2, visits = times * WEEKS;
    // A class with a Limit ("One per person") cannot be taken every week.
    var paid = classes.filter(function (c) { return !c.plan && c.x.amount && !fact(c.x, "limit"); });
    var chosen = paid.filter(function (c) { return String(c.i) === ui.k; })[0] || paid.filter(function (c) { return c.x.picked; })[0];
    var chips = ui.more || paid.length <= 6 ? paid : paid.slice(0, 5).concat(chosen && paid.indexOf(chosen) > 4 ? [chosen] : []);
    var pays = (chosen ? [{ name: ctx.t("Pay per class"), sum: visits * chosen.x.amount, how: ctx.t("{n} visits at {price}", { n: visits, price: price(chosen.x) }) + ", " + chosen.x.name, covers: visits }] : []).concat(sums.map(function (c) {
      var p = c.plan, packs = p.month ? 0 : Math.ceil(visits / p.many);
      return { c: c, name: c.x.name, sum: (p.month ? p.month * MONTHS : packs * p.pack) + p.fee, how: (p.month ? ctx.t("3 months at {price}", { price: cur(p.month) }) : packs + " \u00d7 " + price(c.x)) + (p.fee ? " + " + cur(p.fee) + " " + ctx.t("to join") : ""), covers: p.month && p.many ? Math.min(visits, p.many * MONTHS) : visits };
    }));
    // Totals are compared only where the business says the plan covers this class by name.
    var same = pays.filter(function (p) { return chosen && p.covers >= visits && (!p.c || fact(p.c.x, "covers").toLowerCase().indexOf(chosen.x.name.toLowerCase()) >= 0); });
    var least = same.length > 1 ? Math.min.apply(null, same.map(function (p) { return p.sum; })) : -1;
    var most = Math.max.apply(null, pays.map(function (p) { return p.sum; }));
    return wrap('<div class="cb-in">' + back + "<h1>" + t("Three months, added up") + "</h1>" +
      '<h2 class="cb-q">' + t("How often will you come?") + '</h2><div class="cb-seg">' + [1, 2, 3, 4].map(function (n) { return '<button data-lay="n:' + n + '" aria-pressed="' + (n === times) + '">' + (n === 1 ? t("Once a week") : t("{n} times a week", { n: n })) + "</button>"; }).join("") + "</div>" +
      (paid.length ? '<h2 class="cb-q">' + t("Which class?") + '</h2><div class="cb-chips">' + chips.map(function (c) { return '<button class="cb-b" data-lay="k:' + c.i + '" aria-pressed="' + (c === chosen) + '">' + h(c.x.name) + "</button>"; }).join("") + (chips.length < paid.length ? '<button class="cb-link" data-lay="more:1">' + t("Show more") + "</button>" : "") + "</div>" : "") +
      '<div class="cb-pays">' + pays.map(function (p) {
        var low = p.sum === least && same.indexOf(p) >= 0;
        return '<section class="cb-pay' + (low ? " cb-low" : "") + '"><div><h2>' + (p.c ? '<button class="cb-plan" ' + open(p.c) + ">" + h(p.name) + "</button>" : h(p.name)) + "</h2><b>" + h(cur(p.sum)) + '</b></div><i style="width:' + Math.max(2, Math.round(p.sum / most * 100)) + '%"></i><p>' + h(p.how) + "</p>" +
          (p.covers < visits ? "<p>" + t("Covers {n} of {t} visits", { n: p.covers, t: visits }) + "</p>" : "") + (low ? '<p class="cb-tag">' + t("Lowest total at this pace") + "</p>" : "") +
          (p.c ? p.c.x.facts.filter(function (f) { return ["per month", "classes", "joining fee"].indexOf(norm(f.key)) < 0; }).map(function (f) { return '<p class="cb-fine">' + h(f.label) + ": " + h(f.text) + "</p>"; }).join("") + '<div class="cb-btns">' + pick(p.c.x) + "</div>" : "") + "</section>";
      }).join("") + "</div>" + full + '<p class="cb-fine">' + t("Prices as listed, for 13 weeks. Ask which classes each one covers.") + "</p></div>");
  }

  // ---- The board. ----
  var light = function (c) { return c.eff && c.eff.n / c.eff.of <= 0.5; }, rated = classes.filter(function (c) { return c.eff; });
  var mixed = rated.some(light) && !rated.every(light), easy = mixed && ui.easy, shown = easy ? classes.filter(light) : classes;
  var board = function (d) {
    var l = [];
    shown.forEach(function (c) { listed(c, d).filter(fits).forEach(function (time) { l.push({ c: c, time: time }); }); });
    return l.sort(function (p, q) { return p.time < q.time ? -1 : p.time > q.time ? 1 : p.c.i - q.c.i; });
  };
  var loose = shown.filter(function (c) { return !c.at; });
  // Untimed classes can be looked up on a day the business is open at that time of day.
  var could = function (d) { var o = hours(d); return Boolean(o && loose.length && (!free || (mins(o[0]) < free[2] && mins(o[1]) > free[1]))); };
  var has = function (d) { return could(d) || board(d).length > 0; };
  // Without a choice: the first day from tomorrow that has something, since most of today is gone.
  var day = B.days.filter(function (d) { return d.date === ui.d; })[0] || week.filter(function (d, i) { return (ui.w || i) && has(d); })[0] || week.filter(function (d) { return d.open; })[0] || week[0];
  var on = board(day), rest = could(day) ? loose : [], cut = !ui.all && on.length + rest.length > SHOWN + 2;
  var later = B.days.filter(function (d) { return d.date > day.date && has(d); })[0], lots = on.length + rest.length;
  if (cut) { rest = rest.slice(0, Math.max(0, SHOWN - on.length)); on = on.slice(0, SHOWN); }
  // One open row at a time: a class listed twice on a day answers under both of its times.
  var list = on.map(function (r) {
    var x = r.c.x;
    return '<div class="cb-row"><b class="cb-t">' + h(r.time) + "</b>" + name(r.c) + (asked(x, day.date) ? "" : look(x, day.date, t("Check"), "cb-b", t("Check") + ": " + h(x.name + " " + r.time))) + answer(x, day.date, r.time, true) + "</div>";
  }).join("") + rest.map(function (c) {
    return '<div class="cb-row cb-any">' + name(c, true) + (asked(c.x, day.date) ? "" : look(c.x, day.date, t("Times"), "cb-b", t("Open times") + ": " + h(c.x.name))) + answer(c.x, day.date, "", true) + "</div>";
  }).join("");
  if (!lots) list = '<div class="cb-none"><p>' + t(day.open ? "Nothing at this time of day." : "Closed that day.") + '</p><div class="cb-btns">' + (day.open && (free || easy) ? '<button class="cb-b" data-lay="free:;easy:">' + t("Show the whole day") + "</button>" : "") +
    (later ? '<button class="cb-b" data-lay="d:' + later.date + ";w:" + (B.days.indexOf(later) > 6 ? 1 : "") + '">' + t("Next: {name}", { name: later.label }) + "</button>" : "") + "</div></div>";
  if (cut) list += '<button class="cb-link" data-lay="all:1">' + t("Show more") + " (" + lots + ")</button>";

  var mine = all.filter(function (c) { return c.x.picked; });
  var cost = sums.length ? '<button class="cb-b" data-lay="view:cost;more:">' + t("What will it cost?") + "</button>" : "";
  var slab = mine.length ? '<section class="cb-slab"><h2>' + t("My list") + "</h2><p>" + t("These names go with your request. Pick a time for one of them.") + "</p><ul>" + mine.map(function (c) {
    return "<li><button " + open(c) + ">" + h(c.x.name) + '</button><button data-book="pick:' + h(c.x.id) + '" aria-label="' + t("Remove") + ": " + h(c.x.name) + '">' + t("Remove") + "</button></li>";
  }).join("") + "</ul>" + cost + "</section>" : cost ? '<section class="cb-slab"><h2>' + t("What will it cost?") + "</h2><p>" + t("Three months of visits, from the listed prices.") + '</p><button class="cb-b" data-lay="view:cost;more:">' + t("Three months, added up") + "</button></section>" : "";
  // Memberships and passes whose price cannot be added up still have their own page.
  var more = plans.length && !sums.length && classes !== plans ? '<section class="cb-plans"><h2>' + t("Memberships and passes") + "</h2>" + plans.map(function (c) { return '<div class="cb-row cb-any">' + name(c, true) + "</div>"; }).join("") + "</section>" : "";
  var links = ctx.options.filter(function (o) { return o.kind !== "request"; });
  return wrap(head + '<div class="cb-free"><h2>' + t("When are you free?") + '</h2><div class="cb-seg">' + [["", "Any time"]].concat(Object.keys(FREE).map(function (k) { return [k, FREE[k][0]]; })).map(function (f) {
    return '<button data-lay="free:' + f[0] + '" aria-pressed="' + ((ui.free || "") === f[0]) + '">' + t(f[1]) + "</button>";
  }).join("") + "</div></div>" + strip(week, day.date, function (d) { return 'data-lay="d:' + d.date + '"'; }) +
    '<div class="cb-in"><div class="cb-dayline"><h2>' + h(day.label) + "<span>" + span(day) + "</span></h2>" + other + "</div>" +
    (mixed ? '<button class="cb-b cb-easy" data-lay="easy:' + (easy ? "" : "1") + '" aria-pressed="' + Boolean(easy) + '">' + t("Lighter effort only") + "</button>" : "") +
    list + full + more + slab + '<div class="cb-links">' + links.map(function (o) { return '<button data-open="' + o.index + '">' + h(o.title) + "</button>"; }).join("") + "</div>" + banner + "</div>");
}
