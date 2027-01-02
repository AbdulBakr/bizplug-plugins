// Viewing tray: a jeweler's pieces as the first screen, from the buyer's side. Look at pieces with their prices, open one
// (its size on a finger or a wrist, what its grades usually mean, what proves it), put up to three on the tray, compare,
// and ask to see them. Everything is what the store published (ctx.book.lists); a fact it left out is said or left out,
// never guessed. Sizes are read from the store's own text ("9.0 by 6.5 mm"). Without ctx.book it is a plain menu.
function render(ctx) {
  var h = ctx.h, b = ctx.business, B = ctx.book, u = ctx.ui, SHOWN = 6;
  var t = function (text, o) { return h(ctx.t(text, o)); };
  var lay = function (s) { return ' data-lay="' + h(s) + '"'; };
  var low = function (s) { return String(s || "").toLowerCase(); };

  // ---- the header and the plain menu ----
  var logo = b.logo ? '<span class="vt-logo' + (b.logoWide ? " vt-wide" : "") + '"><img src="' + h(b.logo) + '" alt="' + (b.logoWide ? h(b.name) : "") + '" data-fallback="' + h(b.initials) + '"></span>' : "";
  var name = b.logo && b.logoWide ? "" : '<h1 class="vt-name">' + h(b.name) + "</h1>";
  var rows = function (list) {
    return list.length ? '<nav class="vt-more">' + list.map(function (o) { return '<button class="vt-row" data-open="' + o.index + '"><span>' + h(o.title) + "</span>" + ctx.icon("chev") + "</button>"; }).join("") + "</nav>" : "";
  };
  var head = function (extra) { return '<header class="vt-top">' + logo + "<div>" + name + (b.subtitle ? "<p>" + h(b.subtitle) + "</p>" : "") + "</div>" + (extra || "") + "</header>"; };
  var banner = b.banner ? '<img class="vt-banner" src="' + h(b.banner) + '" alt="">' : "";
  var lists = B ? B.lists : [];
  if (!B) return '<div class="vt">' + banner + head() + rows(ctx.options) + "</div>";

  // ---- the pieces ----
  var all = [];
  lists.forEach(function (l) { l.rows.forEach(function (x) { all.push({ id: x.id, name: x.name, v: x.values, n: x.nums, w: x.asWritten || x.values, picked: x.picked, list: l }); }); });
  var by = function (id) { return all.filter(function (x) { return x.id === id; })[0]; };
  var picks = B.picks.map(by).filter(Boolean);
  // The viewing is the item that says so, else the first thing that can be booked.
  var visit = B.items.filter(function (x) { return /view|showroom|appointment/i.test(x.id + " " + x.name); })[0] || B.items[0];
  var money = function (n) {
    try { return new Intl.NumberFormat("en-US", B.currency ? { style: "currency", currency: B.currency, maximumFractionDigits: 0 } : {}).format(n); } catch (e) { return String(n); }
  };
  var price = function (x) { return x.v.price ? (/^\d+$/.test(x.v.price) ? money(x.n.price) : x.v.price) : ctx.t("Price on request"); };
  var isStone = function (x) { return Boolean(x.v.carat || x.v.clarity); };
  var shape = function (x) { return x.w.shape || ""; };
  var isWatch = function (x) { return x.list.key === "watches"; };
  // A size only as the store wrote it: "9.0 by 6.5 mm", "6.4 mm across", "41 mm".
  var size = function (x) {
    var s = (x.v.about || "") + " " + x.name, two = /(\d+(?:\.\d+)?)\s*(?:mm\s*)?(?:by|x|×)\s*(\d+(?:\.\d+)?)\s*mm/i.exec(s), lone = two ? null : /(\d+(?:\.\d+)?)\s*-?\s*mm/i.exec(s);
    var a = two ? [Number(two[1]), Number(two[2])] : lone ? [Number(lone[1]), Number(lone[1])] : null;
    if (!a) return null;
    var L = Math.max(a[0], a[1]), W = Math.min(a[0], a[1]);
    if (isWatch(x) ? L < 20 || L > 60 : !isStone(x) || L < 2 || L > 25) return null;
    return { L: L, W: W, text: two ? a[0] + " × " + a[1] + " mm" : a[0] + " mm" };
  };

  // ---- drawings: outlines and facets, so nobody takes them for a photo of the piece ----
  var ring = function (n, rx, ry, turn, pow) {
    var p = [];
    for (var i = 0; i < n; i++) {
      var a = (i / n) * 2 * Math.PI + (turn || 0), c = Math.cos(a), s = Math.sin(a), k = pow || 1;
      p.push([rx * (c < 0 ? -1 : 1) * Math.pow(Math.abs(c), k), ry * (s < 0 ? -1 : 1) * Math.pow(Math.abs(s), k)]);
    }
    return p;
  };
  var line = function (p) { return "M" + p.map(function (q) { return q[0].toFixed(1) + " " + q[1].toFixed(1); }).join("L") + "Z"; };
  var web = function (from, to) { return from.map(function (q, i) { return "M" + q[0].toFixed(1) + " " + q[1].toFixed(1) + "L" + to[i % to.length][0].toFixed(1) + " " + to[i % to.length][1].toFixed(1); }).join(""); };
  // The stone at r = half its length and half its width, in the units of its box.
  var stone = function (shape, hy, hx) {
    var s = low(shape), out, table, lines, i;
    if (/emerald|asscher|radiant|baguette/.test(s)) {
      var oct = function (k) { var x = hx * k, y = hy * k, c = Math.min(hx, hy) * 0.32 * k; return [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c]]; };
      out = oct(1); table = oct(0.52); lines = line(oct(0.84)) + line(oct(0.68)) + web(out, table);
    } else if (/princess|cushion|square/.test(s)) {
      out = ring(32, hx, hy, 0, /princess/.test(s) ? 0.12 : 0.55); table = ring(4, hx * 0.62, hy * 0.62, Math.PI / 4); lines = web(ring(4, hx * 0.96, hy * 0.96, Math.PI / 4, 0.2), table) + web(ring(4, hx * 0.98, hy * 0.98), ring(4, hx * 0.45, hy * 0.45));
    } else {
      out = ring(48, hx, hy); table = ring(8, hx * 0.56, hy * 0.56, Math.PI / 8);
      var girdle = ring(8, hx, hy), star = ring(8, hx * 0.78, hy * 0.78, 0);
      var bend = function (p) {
        return p.map(function (q) {
          var y = q[1] / hy;
          if (/marquise/.test(s)) return [q[0] * Math.sqrt(Math.max(0, 1 - Math.abs(y))) * 1.15, q[1]];
          if (/pear/.test(s)) return [q[0] * (y < 0 ? 1 - 0.62 * y * y : 1), q[1]];
          if (/heart/.test(s)) return [q[0] * (y > 0 ? 1 - 0.45 * y : 1), y < 0 ? q[1] * (0.55 + 0.45 * Math.min(1, Math.abs(q[0] / hx) * 1.7)) : q[1]];
          return q;
        });
      };
      out = bend(out); table = bend(table); girdle = bend(girdle); star = bend(star);
      lines = web(girdle, star);
      for (i = 0; i < 8; i++) lines += "M" + star[i].map(function (z) { return z.toFixed(1); }).join(" ") + "L" + table[i].map(function (z) { return z.toFixed(1); }).join(" ") + "L" + star[(i + 1) % 8].map(function (z) { return z.toFixed(1); }).join(" ");
    }
    return '<path class="vt-st" d="' + line(out) + '"/><path class="vt-tb" d="' + line(table) + '"/><path class="vt-ln" d="' + lines + line(table) + '"/>';
  };
  // A watch as an outline 80 units across: nothing on it that the store did not say.
  var watch = '<path class="vt-ln" d="M-19-33L-15-62H15L19-33M-19 33L-15 62H15L19 33"/><circle class="vt-st" r="40"/><circle class="vt-ln" r="34"/><path class="vt-ln" d="M0-34v6M34 0h-6M0 34v-6M-34 0h6M17-29.400l-2.500 4.300M29.400-17l-4.300 2.500M29.400 17l-4.300-2.500M17 29.400l-2.500-4.300M-17 29.400l2.500-4.300M-29.400 17l4.300-2.500M-29.400-17l4.300 2.500M-17-29.400l2.500 4.300M40-4h5v8h-5"/><path class="vt-hd" d="M0 0L-13-9M0 0L19-14"/>';
  var jewel = '<circle class="vt-ln" cy="12" r="27"/><circle class="vt-ln" cy="12" r="22.500"/><g transform="translate(0 -21)">' + stone("round", 12, 12) + "</g>";
  // One scale for every stone in the list: 12 mm fills the box.
  var draw = function (x) {
    var z = size(x), k = 7;
    if (isWatch(x)) return '<svg viewBox="-50 -64 100 128" aria-hidden="true"><g transform="scale(' + (z ? z.L / 42 : 1).toFixed(2) + ')">' + watch + "</g></svg>";
    if (!isStone(x)) return '<svg viewBox="-50 -50 100 100" aria-hidden="true">' + jewel + "</svg>";
    return '<svg viewBox="-50 -50 100 100" aria-hidden="true">' + (z ? stone(shape(x), z.L * k / 2, z.W * k / 2) : stone(shape(x), 30, /round|cushion|princess|asscher|heart/.test(low(shape(x))) ? 30 : 21)) + "</svg>";
  };
  // The photo lies over the drawing, so a picture that does not load leaves the drawing.
  var pic = function (x) { return draw(x) + (x.v.photo ? '<img src="' + h(x.v.photo) + '" alt="" loading="lazy">' : ""); };

  // ---- parts ----
  var PEEK = /^(name|price|about|photo|report|page|report_link)$/;
  var facts = function (x) { return x.list.columns.filter(function (c) { return !PEEK.test(c.key) && c.type !== "image" && c.type !== "link" && c.type !== "longtext" && x.v[c.key]; }); };
  var brief = function (x) {
    var keys = isStone(x) ? ["origin", "color", "clarity"] : isWatch(x) ? ["condition", "year", "set"] : ["kind", "metal", "stones"];
    return keys.map(function (k) { return x.v[k]; }).filter(Boolean).join(", ");
  };
  var put = function (x, cls) { return '<button class="' + (cls || "vt-put") + (x.picked ? " vt-on" : "") + '" data-book="pick:' + h(x.id) + '" aria-pressed="' + x.picked + '" aria-label="' + t(x.picked ? "On your tray" : "Put on tray") + ": " + h(x.name) + '">' + t(x.picked ? "On your tray" : "Put on tray") + "</button>"; };
  var open = function (x, from) { return lay("view:piece;id:" + x.id + ";from:" + (from || "")); };
  var full = B.full ? '<p class="vt-note" role="status">' + t("Your tray holds {n} pieces. Take one off to add another.", { n: B.max }) + "</p>" : "";
  var count = picks.length ? '<button class="vt-count"' + lay("view:tray") + ">" + t("Tray") + ": " + picks.length + "</button>" : "";
  var bar = function (back, to) { return '<div class="vt-bar"><button class="vt-back"' + lay(to) + ">" + ctx.icon("arrow") + "<span>" + t(back) + "</span></button>" + (u.view === "tray" ? "" : count) + "</div>"; };
  var see = '<button class="vt-b vt-p"' + lay("view:see") + ">" + t("See in person") + "</button>";
  var tray = function () {
    var slots = "";
    for (var i = 0; i < B.max; i++) slots += picks[i] ? '<button class="vt-slot"' + open(picks[i]) + ' aria-label="' + h(picks[i].name) + '">' + pic(picks[i]) + "</button>" : '<span class="vt-slot"></span>';
    return '<section class="vt-tray"><h2>' + t("Your tray") + '</h2><div class="vt-slots">' + slots + "</div>" + (picks.length ? '<div class="vt-btns">' + see + (picks.length > 1 ? '<button class="vt-b"' + lay("view:tray") + ">" + t("Compare") + "</button>" : "") + "</div>" : "<p>" + t("Put up to {n} pieces here to compare them or see them in person.", { n: B.max }) + "</p>") + "</section>";
  };
  var qa = function (title, body) { return '<section class="vt-qa"><h3>' + t(title) + "</h3>" + body + "</section>"; };

  // ---- one piece ----
  var piece = function (x) {
    var z = size(x), stoneOn = isStone(x), w = Number(u.wrist) || 17, body = "", scale = "";
    if (z && stoneOn) scale = '<svg viewBox="-17 -24 34 40" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><path class="vt-skin" d="M-8.500 40V-12a8.500 8.500 0 0 1 17 0V40Z"/><path class="vt-ln vt-thin" d="M-4.500-19.500Q0-22.500 4.500-19.500M-5 9.500Q0 11 5 9.500"/><path class="vt-band" d="M-8.600-1Q0 1.500 8.600-1V.800Q0 3.300-8.600.800Z"/><g class="vt-thin">' + stone(shape(x), z.L / 2, z.W / 2) + "</g></svg>";
    if (z && isWatch(x)) scale = '<svg viewBox="-42 -48 84 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect class="vt-skin" x="' + -w * 1.725 + '" y="-80" width="' + w * 3.45 + '" height="160"/><g transform="scale(' + z.L / 80 + ')">' + watch + "</g></svg>";
    if (z) body += qa("How big will it look?", "<p>" + h(z.text) + ". " + t(stoneOn ? "Drawn to scale on a finger 17 mm wide." : "Drawn to scale on your wrist size.") + "</p>" + (stoneOn ? "" : '<div class="vt-chips">' + [15, 16, 17, 18, 19, 20].map(function (n) { return '<button class="vt-ch"' + lay("wrist:" + n) + ' aria-pressed="' + (n === w) + '">' + n + " cm</button>"; }).join("") + "</div>"));
    if (stoneOn) {
      var c = String(x.v.color || "").trim().toUpperCase(), q = String(x.v.clarity || "").trim().toUpperCase();
      var says = [/^[DEF]$/.test(c) ? "Graded {g}: such a stone usually looks white in any metal." : /^[GH]$/.test(c) ? "Graded {g}: such a stone usually looks white once it is set." : /^[I-M]$/.test(c) ? "Graded {g}: such a stone usually shows a faint warmth, which yellow gold hides well." : "", /^(FL|IF|VVS[12]?)$/.test(q) ? "Graded {g}: its marks are usually hard to find even with a loupe." : /^VS[12]?$/.test(q) ? "Graded {g}: its marks are usually small, and most people need a loupe to see them." : /^(SI[123]?|I[123])$/.test(q) ? "Graded {g}: its marks may show to the eye. Look at it in daylight." : ""];
      if (says[0] || says[1]) body += qa("Will I see color or marks?", (says[0] ? "<p>" + t(says[0], { g: c }) + "</p>" : "") + (says[1] ? "<p>" + t(says[1], { g: q }) + "</p>" : ""));
      var lab = /\b(GIA|IGI|AGS|HRD|GCAL)\b/.exec(x.name + " " + (x.v.about || "") + " " + (x.v.cut || ""));
      body += qa("What proves it?", x.v.report ? '<button class="vt-ch" data-href="' + h(x.v.report) + '">' + t("Open the laboratory report") + "</button>" : "<p>" + (lab ? t("The store names a {lab} report. Ask to check its number against the stone.", { lab: lab[1] }) : t("The store lists no laboratory report here. Ask who graded the stone.")) + "</p>");
      if (/lab|grown/i.test(x.w.origin || "")) body += '<p class="vt-note">' + t("Lab-grown and natural stones are priced differently. Compare this price with other lab-grown stones.") + "</p>";
    } else if (isWatch(x) && !x.v.set) body += qa("What comes with it?", "<p>" + t("The store does not say if the box and papers are included. Ask before you decide.") + "</p>");
    var f = facts(x);
    return '<div class="vt-in">' + bar(u.from === "tray" ? "Your tray" : "All pieces", u.from === "tray" ? "view:tray" : "view:") +
      '<div class="vt-big' + (scale ? "" : " vt-one") + '"><div class="vt-pic">' + pic(x) + "</div>" + (scale ? '<div class="vt-scale">' + scale + "</div>" : "") + "</div>" + (x.v.photo ? "" : '<p class="vt-small">' + t("A drawing, not a photo of the piece.") + "</p>") +
      '<div class="vt-head"><h2>' + h(x.name) + "</h2><strong>" + h(price(x)) + "</strong></div>" + (x.v.about ? "<p>" + h(x.v.about) + "</p>" : "") +
      '<div class="vt-btns">' + (x.picked ? see : "") + put(x, "vt-b" + (x.picked ? "" : " vt-p")) + "</div>" + full +
      (f.length ? '<dl class="vt-dl">' + f.map(function (col) { return "<div><dt>" + h(col.label) + "</dt><dd>" + h(x.v[col.key]) + "</dd></div>"; }).join("") + "</dl>" : "") + body +
      '<div class="vt-more"><button class="vt-row" data-book="row:' + h(x.list.key) + ":" + h(x.id) + '"><span>' + t("More about this piece") + "</span>" + ctx.icon("chev") + "</button></div></div>";
  };

  // ---- the tray, side by side ----
  var compare = function () {
    if (!picks.length) return '<div class="vt-in">' + bar("All pieces", "view:") + tray() + "</div>";
    var cols = [], cell = function (label, f) { return '<div class="vt-l">' + label + "</div>" + picks.map(function (x) { return '<div class="vt-v">' + h(f(x) || "–") + "</div>"; }).join(""); };
    picks.forEach(function (x) { facts(x).forEach(function (c) { if (!cols.some(function (y) { return y.key === c.key; })) cols.push(c); }); });
    var origins = picks.filter(isStone).map(function (x) { return /lab|grown/i.test(x.w.origin || ""); });
    return '<div class="vt-in">' + bar("All pieces", "view:") + "<h2>" + t("Your tray") + '</h2><div class="vt-cmp vt-c' + picks.length + '">' +
      picks.map(function (x) { return '<div class="vt-t"><button class="vt-pic"' + open(x, "tray") + ' aria-label="' + h(x.name) + '">' + pic(x) + "</button><b>" + h(x.name) + '</b><button class="vt-off" data-book="pick:' + h(x.id) + '" aria-label="' + t("Remove") + ": " + h(x.name) + '">' + t("Remove") + "</button></div>"; }).join("") +
      cell(t("Price"), price) + (picks.some(size) ? cell(t("Size"), function (x) { var z = size(x); return z && z.text; }) : "") + cols.map(function (c) { return cell(h(c.label), function (x) { return x.v[c.key]; }); }).join("") + "</div>" +
      (origins.indexOf(true) >= 0 && origins.indexOf(false) >= 0 ? '<p class="vt-note">' + t("Lab-grown and natural stones are priced differently, so compare their looks here, not their prices.") + "</p>" : "") +
      '<div class="vt-btns">' + see + "</div></div>";
  };

  // ---- a viewing: the day and the open times; the card's own form does the rest ----
  var viewing = function () {
    var T = B.times && B.times.item === visit.id ? B.times : null, days = B.days.filter(function (d) { return d.open; }).slice(0, 8);
    var ask = [picks.some(function (x) { return x.v.report; }) ? "Can I check the report number against the stone?" : "", picks.some(isStone) ? "Can I see it in daylight, away from the shop lights?" : "", picks.some(isWatch) ? "Which parts were replaced, and is there a service record?" : "", "What is the return policy, in writing?"].filter(Boolean);
    return '<div class="vt-in">' + bar("All pieces", "view:") + "<h2>" + t("See in person") + "</h2>" +
      (picks.length ? '<div class="vt-see">' + picks.map(function (x) { return '<div><span class="vt-pic">' + pic(x) + "</span><b>" + h(x.name) + "</b></div>"; }).join("") + '</div><p class="vt-mut">' + t("These go with your request. The store confirms the time and whether they are still available.") + "</p>" : '<p class="vt-mut">' + t("The store confirms the time.") + "</p>") +
      "<p><b>" + h(visit.name) + "</b>" + (visit.minutes || visit.price ? '<span class="vt-mut"> · ' + [visit.minutes ? t("{n} min", { n: visit.minutes }) : "", h(visit.price)].filter(Boolean).join(" · ") + "</span>" : "") + "</p>" +
      "<h3>" + t("Day") + '</h3><div class="vt-chips">' + days.map(function (d) { return '<button class="vt-ch" data-book="times:' + h(visit.id) + "@" + d.date + '" aria-pressed="' + Boolean(T && T.date === d.date) + '">' + h(d.label) + "</button>"; }).join("") + "</div>" +
      (T ? "<h3>" + t("Time") + "</h3>" + '<div role="status">' + (T.busy ? '<p class="vt-mut">' + t("Looking…") + "</p>" : T.error ? '<p class="vt-mut">' + t(T.error) + "</p>" : T.times.length ? '<div class="vt-chips">' + T.times.map(function (x) { return '<button class="vt-ch" data-book="time:' + h(visit.id) + "@" + h(T.date) + "@" + h(x) + '">' + h(x) + "</button>"; }).join("") + "</div>" : '<p class="vt-mut">' + t("No open times that day.") + "</p>") + "</div>" : "") +
      (picks.length ? qa("Questions to bring", "<ul>" + ask.map(function (q) { return "<li>" + t(q) + "</li>"; }).join("") + "</ul>") : "") + "</div>";
  };

  var wrap = function (s) { return '<div class="vt">' + s + "</div>"; };
  if (u.view === "piece" && by(u.id)) return wrap(piece(by(u.id)));
  if (u.view === "tray") return wrap(compare());
  if (u.view === "see") return wrap(viewing());

  // ---- the first screen ----
  // Every menu option that is not one of the lists or the booking itself, which this page replaces.
  var titles = lists.map(function (l) { return l.title; });
  var rest = ctx.options.filter(function (o) { return o.kind !== "request" && !(o.kind === "collection" && titles.indexOf(o.title) >= 0); });
  var L = lists.filter(function (l) { return l.key === u.list; })[0] || lists[0];
  if (!L) return wrap(banner + head() + '<div class="vt-in"><div class="vt-btns">' + see + "</div></div>" + rows(rest));
  var mine = all.filter(function (x) { return x.list === L; });
  // The filters: the list's own choice columns with more than one value, and a highest price from its own prices.
  var filters = L.columns.filter(function (c) { return c.type === "choice"; }).map(function (c) {
    var vals = [];
    mine.forEach(function (x) { if (x.v[c.key] && vals.indexOf(x.v[c.key]) < 0) vals.push(x.v[c.key]); });
    return { key: L.key + "." + c.key, col: c.key, label: c.label, vals: vals };
  }).filter(function (f) { return f.vals.length > 1; }).slice(0, 3);
  var prices = mine.map(function (x) { return x.n.price; }).filter(Boolean).sort(function (a, c) { return a - c; }), caps = [];
  if (prices.length > 1 && prices[0] !== prices[prices.length - 1]) [0.25, 0.5, 0.75].forEach(function (k) {
    var p = prices[Math.min(prices.length - 2, Math.floor(prices.length * k))], step = Math.pow(10, Math.floor(Math.log(p) / Math.LN10)) / 2, c = Math.ceil(p / step) * step;
    if (caps.indexOf(c) < 0 && c < prices[prices.length - 1]) caps.push(c);
  });
  var capKey = L.key + ".max", cap = Number(u[capKey]) || 0;
  var fits = function (x, noCap) { return filters.every(function (f) { return !u[f.key] || x.v[f.col] === u[f.key]; }) && (noCap || !cap || (x.n.price && x.n.price <= cap)); };
  var found = mine.filter(function (x) { return fits(x); }), shown = u.all ? found : found.slice(0, SHOWN);
  var ctl = function (key, label, value) { var on = u.f === key; return '<button class="vt-f' + (value ? " vt-set" : "") + '"' + lay("f:" + (on ? "" : key)) + ' aria-expanded="' + on + '"><small>' + label + "</small><span>" + (value ? h(value) : t("All")) + "</span></button>"; };
  var choice = function (key, value, label) { return '<button class="vt-ch"' + lay(key + ":" + value + ";f:;all:") + ' aria-pressed="' + ((u[key] || "") === String(value)) + '">' + label + "</button>"; };
  var openF = filters.filter(function (f) { return f.key === u.f; })[0];
  var filterBar = filters.length || caps.length ? '<div class="vt-fs">' + filters.map(function (f) { return ctl(f.key, h(f.label), u[f.key]); }).join("") + (caps.length ? ctl(capKey, t("Highest price"), cap ? money(cap) : "") : "") + "</div>" +
    (openF ? '<div class="vt-chips vt-pick">' + choice(openF.key, "", t("All")) + openF.vals.map(function (v) { return choice(openF.key, v, h(v)); }).join("") + "</div>" : u.f === capKey ? '<div class="vt-chips vt-pick">' + choice(capKey, "", t("All")) + caps.map(function (c) { return choice(capKey, c, h(money(c))); }).join("") + "</div>" : "") : "";
  var clear = filters.map(function (f) { return f.key + ":"; }).concat([capKey + ":", "f:"]).join(";");
  var near = found.length ? null : mine.filter(function (x) { return fits(x, true) && x.n.price; }).sort(function (a, c) { return a.n.price - c.n.price; })[0];
  var scaled = shown.length > 1 && shown.every(function (x) { return isStone(x) && size(x) && !x.v.photo; });
  var grid = found.length ? (scaled ? '<p class="vt-small">' + t("Drawings, all at the same scale.") + "</p>" : "") + '<div class="vt-grid">' + shown.map(function (x) {
    return '<div class="vt-pc"><button class="vt-pic"' + open(x) + ' aria-label="' + h(x.name) + '">' + pic(x) + '</button><button class="vt-nm"' + open(x) + "><strong>" + h(price(x)) + "</strong><b>" + h(x.name) + "</b><span>" + h(brief(x)) + "</span></button>" + put(x) + "</div>";
  }).join("") + "</div>" + (found.length > shown.length ? '<button class="vt-b vt-wide"' + lay("all:1") + ">" + t("Show more") + " (" + (found.length - shown.length) + ")</button>" : "")
    : '<div class="vt-none"><p>' + (near ? t("Nothing up to that price. The closest is {p}.", { p: price(near) }) : t("Nothing in the list matches that.")) + '</p><div class="vt-btns">' + (near ? '<button class="vt-b vt-p"' + open(near) + ">" + h(near.name) + "</button>" : "") + '<button class="vt-b"' + lay(clear) + ">" + t("← Show all") + "</button></div></div>";
  // A longer list than the card was sent opens as the plain list, which searches all of it.
  var plain = ctx.options.filter(function (o) { return o.kind === "collection" && o.title === L.title; })[0];
  var whole = L.total > L.rows.length && plain ? '<button class="vt-b vt-wide" data-open="' + plain.index + '">' + t("Search all {n}", { n: L.total }) + "</button>" : "";
  var tabs = lists.length > 1 ? '<div class="vt-tabs">' + lists.map(function (l) { return '<button class="vt-tab"' + lay("list:" + l.key + ";f:;all:") + ' aria-pressed="' + (l === L) + '">' + h(l.title) + "</button>"; }).join("") + "</div>" : "<h2>" + h(L.title) + "</h2>";
  return wrap(banner + head(count) + '<div class="vt-in">' + tabs + filterBar + grid + whole + full + tray() + "</div>" + rows(rest));
}
