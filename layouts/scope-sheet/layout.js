// Scope sheet: what a consulting firm or an agency offers, from the client's side. It starts from the trouble (in the
// client's words) or from the price; where the business wrote no troubles, from what the client needs. It shows what an offer asks of the client week by week, and fills a one-page brief that goes with the
// request for a call. Everything about an offer is what the firm wrote as facts ("Label: value"); a part without its fact
// is left out. Read here: Trouble, Weeks, Your time, Plan, Your part, You get, Who, If it runs over, Not for, Work.
function render(ctx) {
  var h = ctx.h, b = ctx.business, B = ctx.book, ui = ctx.ui;
  var t = function (text, o) { return h(ctx.t(text, o)); };

  var logo = b.logo ? '<span class="sc-logo' + (b.logoWide ? " sc-wide" : "") + '"><img src="' + h(b.logo) + '" alt="' + (b.logoWide ? h(b.name) : "") + '" data-fallback="' + h(b.initials) + '"></span>' : "";
  var head = '<header class="sc-head">' + logo + "<div>" + (b.logo && b.logoWide ? "" : "<h1>" + h(b.name) + "</h1>") + (b.subtitle ? "<p>" + h(b.subtitle) + "</p>" : "") + "</div></header>";

  // The rest of the menu. With a book, the page itself is the request; the look-up stays as the plain list.
  var menu = function (full) {
    var list = ctx.options.filter(function (o) { return full || o.kind !== "request"; });
    return list.length ? '<div class="sc-menu' + (full ? " sc-full" : "") + '">' + list.map(function (o) {
      return '<button data-open="' + o.index + '"><span class="sc-ic">' + o.icon + "</span><span><b>" + h(o.title) + "</b>" + (full && o.description ? "<small>" + h(o.description) + "</small>" : "") + "</span></button>";
    }).join("") + "</div>" : "";
  };
  if (!B) return '<div class="sc">' + head + menu(true) + "</div>";

  // ---- What the firm wrote ----
  var all = function (x, label) { return x.facts.filter(function (f) { return f.key.trim().toLowerCase() === label; }).map(function (f) { return f.text; }); };
  // The card sends at most 400 characters of a fact. A longer one arrives cut: say so, and drop a list's cut last piece.
  var CUT = 400, whole = function (v) { return v.length < CUT ? v : v.replace(/\s+\S*$/, "") + "…"; };
  var fact = function (x, label) { return all(x, label).map(whole).join(", "); };
  // A list in one fact: split at ";" when there is one, else at ",". The same label may be used twice for a long list.
  var parts = function (x, label) {
    return all(x, label).reduce(function (out, v) { 
      var l = v.split(v.indexOf(";") >= 0 || label === "work" ? ";" : ",");
      if (v.length >= CUT) { if (l.length > 1) l.pop(); else l = [whole(v)]; }
      return out.concat(l);
    }, []).map(function (s) { return s.trim(); }).filter(Boolean);
  };
  // A number alone gets its unit; anything else ("Half a day") stays as the firm wrote it.
  var bare = /^\d+([.,]\d+)?(\s*[-–]\s*\d+([.,]\d+)?)?$/;
  var weeks = function (x) { var v = fact(x, "weeks"); return !v ? "" : v === "1" ? t("1 week") : bare.test(v) ? t("{n} weeks", { n: v }) : h(v); };
  var hours = function (x) { var v = fact(x, "your time"); return !v ? "" : v === "1" ? t("1 hour a week") : bare.test(v) ? t("{n} hours a week", { n: v }) : h(v); };
  var price = function (x) { return h(x.price || ""); };
  // "Interviews 1-2" is a step with its weeks. Null when one step has none: then the words are shown without a chart.
  var steps = function (x, label) {
    var bad = false, out = parts(x, label).map(function (s) {
      var m = /^(.*\S)\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/.exec(s), a = m ? +m[2] : 0, z = m ? +(m[3] || m[2]) : 0;
      if (!m || !a || z < a) bad = true;
      return { name: m ? m[1].replace(/\s*:$/, "") : s, a: a, z: z };
    });
    return bad ? null : out;
  };

  // The call: the item with that word in its name, else the first one. It is what the brief is sent with.
  var call = B.items.filter(function (x) { return /\b(call|consultation)\b/i.test(x.id + " " + x.name); })[0], named = Boolean(call);
  call = call || B.items[0];
  var offers = B.items.filter(function (x) { return !named || x !== call || B.items.length === 1; });
  var priced = offers.filter(function (x) { return x.amount !== null; }).length > 1;
  if (priced) offers = offers.slice().sort(function (x, y) { return (x.amount === null ? 1e12 : x.amount) - (y.amount === null ? 1e12 : y.amount); });
  var byId = function (id) { return B.items.filter(function (x) { return x.id === id; })[0]; };

  // Past work, "Client, what was done; Client, what was done", as the business wrote it. Each piece knows its service.
  var workOf = function (x) {
    return parts(x, "work").map(function (s) { var i = s.search(/[,\u060c]/); return { client: (i < 0 ? s : s.slice(0, i)).trim(), done: i < 0 ? "" : s.slice(i + 1).trim(), item: x }; });
  };
  var clients = [];
  B.items.forEach(function (x) {
    workOf(x).forEach(function (w) {
      var c = clients.filter(function (y) { return y.name.toLowerCase() === w.client.toLowerCase(); })[0];
      if (!c) clients.push(c = { name: w.client, work: [] });
      c.work.push(w);
    });
  });
  var works = function (list) {
    return '<ul class="sc-work">' + list.map(function (c) {
      return "<li><b>" + h(c.name) + "</b>" + c.work.map(function (w) { return '<button data-lay="view:offer;id:' + h(w.item.id) + '"><span>' + h(w.done) + '</span><em>' + h(w.item.name) + "</em></button>"; }).join("") + "</li>";
    }).join("") + "</ul>";
  };

  // The troubles, each once. The chosen one is the note itself, so clearing the brief also clears the list it opened.
  // ";" separates pairs in data-lay, so it cannot stay in a value.
  var troubleOf = function (x) { return fact(x, "trouble").replace(/\s*;\s*/g, ", "); };
  var troubles = B.items.map(troubleOf).filter(function (s, i, l) { return s && l.indexOf(s) === i; });
  // Without troubles the client starts from what they need, ticks it in the list, and writes a goal and a budget.
  var need = !troubles.length, SHOWN = need ? 10 : 6, box = need ? "Goal" : "What is going on";
  var mine = ui["note-Trouble"] || "", going = ui["note-" + box] || "", budget = need ? ui["note-Budget"] || "" : "", when = ui["note-By when"] || "";
  var picked = B.items.filter(function (x) { return x.picked; });

  // ---- Pieces used on more than one page ----
  // The call itself is not put in a brief: the brief goes with it.
  var isCall = function (x) { return x === call && (named || B.items.length === 1); };
  var askFor = function (x) { return '<button class="sc-btn sc-main" data-lay="view:brief;for:' + (x === call ? "" : h(x.id)) + '">' + t("{name}: choose a time", { name: x.name }) + "</button>"; };
  var row = function (x) {
    var sub = [weeks(x) || (x.minutes ? t("{n} min", { n: x.minutes }) : ""), hours(x) ? t("Your time") + ": " + hours(x) : ""].filter(Boolean).join(" · ");
    // Where the client picks from the list itself, a row has a tick box. With the brief full, the others have none to tap.
    var tick = !need || isCall(x) ? "" : x.picked || B.picks.length < B.max ? '<button class="sc-tick" data-book="pick:' + h(x.id) + '" aria-pressed="' + Boolean(x.picked) + '" aria-label="' + t("Add to my brief") + ": " + h(x.name) + '"><i></i></button>' : '<span class="sc-tick"></span>';
    var proof = workOf(x).map(function (w) { return h(w.client); }).slice(0, 3).join(", ");
    if (proof) proof = '<span class="sc-sub">' + t("Work") + ": " + proof + "</span>";
    return "<li" + (tick ? ' class="sc-pick"' : "") + ">" + tick + '<button class="sc-offer" data-lay="view:offer;id:' + h(x.id) + '"><span class="sc-line"><b>' + h(x.name) + "</b>" + (price(x) ? "<strong>" + price(x) + "</strong>" : "") + "</span>" + (x.text ? '<span class="sc-text">' + h(x.text) + "</span>" : "") + (sub || (x.picked && !need) ? '<span class="sc-sub">' + sub + (x.picked && !need ? (sub ? " · " : "") + "<em>" + t("My brief") + "</em>" : "") + "</span>" : "") + proof + "</button></li>";
  };
  var list = function (items) {
    var cut = !ui.all && items.length > SHOWN + 1;
    return '<ul class="sc-offers">' + (cut ? items.slice(0, SHOWN) : items).map(row).join("") + "</ul>" + (cut ? '<button class="sc-btn" data-lay="all:1">' + t("Show all {n}", { n: items.length }) + "</button>" : "");
  };
  var listed = priced ? '<p class="sc-fine">' + t("Prices as listed. The business confirms them.") + "</p>" : "";
  var bar = '<nav class="sc-bar"><button data-lay="view:;id:;for:"><span aria-hidden="true">' + ctx.icon("arrow") + "</span>" + t("Back") + "</button></nav>";

  // ---- One offer ----
  var shown = ui.view === "offer" ? byId(ui.id) : null;
  if (shown) {
    var x = shown, plan = steps(x, "plan"), you = steps(x, "your part");
    var section = function (title, body) { return body ? "<section><h3>" + t(title) + "</h3>" + body + "</section>" : ""; };
    var words = function (label) { var v = fact(x, label); return v ? "<p>" + h(v) + "</p>" : ""; };
    var sums = [[price(x), "Price"], [weeks(x) || (x.minutes ? t("{n} min", { n: x.minutes }) : ""), "How long"], [hours(x), "Your time"]].filter(function (c) { return c[0]; });

    // The week chart: one track per step, the firm's above the client's. The weeks are written out too, so the bars are
    // only a picture. Longer than 26 weeks, the bars would be slivers: the words are enough.
    var last = (plan || []).concat(you || []).reduce(function (n, s) { return Math.max(n, s.z); }, 0), said = /^\d+$/.test(fact(x, "weeks")) ? +fact(x, "weeks") : 0;
    var n = Math.max(last, last ? said : 0), drawn = last > 0 && n <= 26, every = n > 13 ? 4 : n > 8 ? 2 : 1;
    var cols = ' style="--n:' + n + '"', ruler = "";
    for (var i = 1; i <= n && drawn; i++) ruler += "<i>" + (i === 1 || i % every === 0 ? i : "") + "</i>";
    var group = function (title, rows, label, cls) {
      var plain = parts(x, label);
      if (!plain.length) return "";
      return '<div class="sc-group ' + cls + '"><h4>' + t(title) + "</h4>" + (rows ? "<ul>" + rows.map(function (s) {
        return "<li><span><b>" + h(s.name) + "</b> <small>" + (s.a === s.z ? t("Week {n}", { n: s.a }) : t("Weeks {a} to {b}", { a: s.a, b: s.z })) + "</small></span>" + (drawn ? '<span class="sc-track" aria-hidden="true"' + cols + '><i style="grid-column:' + s.a + "/" + (s.z + 1) + '"></i></span>' : "") + "</li>";
      }).join("") + "</ul>" : "<p>" + plain.map(h).join(", ") + "</p>") + "</div>";
    };
    var chart = group("We", plan, "plan", "sc-firm") + group("You", you, "your part", "sc-you");
    if (chart && drawn) chart = '<div class="sc-ruler" aria-hidden="true"><span></span><span class="sc-track"' + cols + ">" + ruler + "</span></div>" + chart;
    chart = chart ? '<div class="sc-chart">' + chart + "</div>" : "";

    var docs = parts(x, "you get").map(function (d) { return "<li><span>" + h(d) + '</span><i aria-hidden="true"></i></li>'; }).join("");
    // What else the firm wrote, under its own labels.
    var known = ["trouble", "weeks", "your time", "plan", "your part", "you get", "who", "if it runs over", "not for", "work"];
    var others = x.facts.filter(function (f) { return known.indexOf(f.key.trim().toLowerCase()) < 0; }).map(function (f) { return "<div><dt>" + h(f.label) + "</dt><dd>" + h(f.text) + "</dd></div>"; }).join("");
    var past = workOf(x);
    past = past.length ? '<ul class="sc-work">' + past.map(function (w) { return "<li><b>" + h(w.client) + "</b>" + (w.done ? "<p>" + h(w.done) + "</p>" : "") + "</li>"; }).join("") + "</ul>" + (clients.length > past.length ? '<button class="sc-link" data-lay="view:work">' + t("Show all {n}", { n: clients.length }) + "</button>" : "") : "";
    // A piece of work is agreed on the call; a session with a set length can also be asked for directly.
    var direct = !isCall(x) && !weeks(x) && x.minutes;
    return '<div class="sc">' + bar + '<div class="sc-page"><h2>' + h(x.name) + "</h2>" + (x.text ? '<p class="sc-lead">' + h(x.text) + "</p>" : "") +
      (sums.length ? '<dl class="sc-sums">' + sums.map(function (c) { return "<div" + (c[0].length > 24 ? ' class="sc-long"' : "") + "><dt>" + t(c[1]) + "</dt><dd>" + c[0] + "</dd></div>"; }).join("") + "</dl>" : "") +
      '<div class="sc-btns">' + (isCall(x) ? askFor(call) : '<button class="sc-btn' + (x.picked ? "" : " sc-main") + '" data-book="pick:' + h(x.id) + '" aria-pressed="' + Boolean(x.picked) + '">' + t(x.picked ? "Remove" : "Add to my brief") + "</button>" + (x.picked ? '<button class="sc-btn sc-main" data-lay="view:brief;for:">' + t("My brief") + "</button>" : "") + (direct ? '<button class="sc-btn" data-lay="view:brief;for:' + h(x.id) + '">' + t("{name}: choose a time", { name: x.name }) + "</button>" : "")) + "</div>" +
      (B.full ? '<p class="sc-note" role="status">' + t("A brief holds {n}. Take one out first.", { n: B.max }) + "</p>" : "") +
      (troubleOf(x) ? section("The trouble", "<p><mark>" + h(fact(x, "trouble")) + "</mark></p>") : "") +
      section("Work", past) + section("Week by week", chart) + section("What you get", docs ? '<ul class="sc-docs">' + docs + "</ul>" : "") +
      section("Who does the work", words("who")) + section("If it runs over", words("if it runs over")) + section("When it is the wrong choice", words("not for")) +
      (others ? '<section><dl class="sc-facts">' + others + "</dl></section>" : "") + (x.price && x.amount ? '<p class="sc-fine">' + t("Prices as listed. The business confirms them.") + "</p>" : "") + "</div></div>";
  }

  // ---- The work, by client ----
  if (ui.view === "work" && clients.length) return '<div class="sc">' + bar + '<div class="sc-page"><h2>' + t("Work") + "</h2>" + works(clients) + "</div></div>";

  // ---- The brief, and the open times it goes with ----
  if (ui.view === "brief") {
    var target = byId(ui["for"]) || call, T = B.times && B.times.item === target.id ? B.times : null;
    var days = B.days.filter(function (d) { return d.open; }).map(function (d) {
      return '<button data-book="times:' + h(target.id) + "@" + d.date + '" aria-pressed="' + Boolean(T && T.date === d.date) + '">' + h(d.label) + "</button>";
    }).join("");
    var times = !T ? "" : T.busy ? '<p role="status">' + t("Loading…") + "</p>" : T.error ? '<p class="sc-note" role="alert">' + t(T.error) + "</p>" : T.times.length ? '<div class="sc-chips sc-times">' + T.times.map(function (s) {
      return '<button data-book="time:' + h(target.id) + "@" + h(T.date) + "@" + h(s) + '">' + h(s) + "</button>";
    }).join("") + "</div>" : "<p>" + t("No open times that day.") + "</p>";
    var BY = ["This month", "In three months", "No rush"];
    return '<div class="sc">' + bar + '<div class="sc-page"><h2>' + t("My brief") + '</h2><div class="sc-sheet">' +
      (troubles.length ? "<div><h3>" + t("The trouble") + "</h3>" + (mine ? "<p><mark>" + h(mine) + '</mark></p><button class="sc-link" data-lay="view:;note-Trouble:">' + t("Change") + "</button>" : '<button class="sc-link" data-lay="view:">' + t("What is the trouble?") + "</button>") + "</div>" : "") +
      (B.items.length < 2 ? "" : "<div><h3>" + t("What I am looking at") + "</h3>" + (picked.length ? '<ul class="sc-picked">' + picked.map(function (x) {
        return "<li><span>" + h(x.name) + (price(x) ? " <small>" + price(x) + "</small>" : "") + '</span><button class="sc-link" data-book="pick:' + h(x.id) + '" aria-label="' + t("Remove") + ": " + h(x.name) + '">' + t("Remove") + "</button></li>";
      }).join("") + "</ul>" : '<button class="sc-link" data-lay="view:">' + t(need ? "What do you need?" : "What we offer") + "</button>") + "</div>") +
      '<div><h3 id="sc-going">' + t(box) + '</h3><textarea rows="4" maxlength="300" data-lay-note="' + box + '" aria-labelledby="sc-going" aria-describedby="sc-quiet">' + h(going) + '</textarea><p class="sc-fine" id="sc-quiet">' + t("Do not put confidential matters in this box.") + "</p></div>" +
      (need ? '<div><h3 id="sc-money">' + t("Budget (optional)") + '</h3><input type="text" maxlength="80" autocomplete="off" data-lay-note="Budget" aria-labelledby="sc-money" value="' + h(budget) + '"></div>' : "") +
      "<div><h3>" + t("By when") + '</h3><div class="sc-chips">' + BY.map(function (s) {
        return '<button data-lay="note-By when:' + (when === s ? "" : s) + '" aria-pressed="' + (when === s) + '">' + t(s) + "</button>";
      }).join("") + "</div></div></div>" +
      '<section class="sc-when"><h2>' + h(target.name) + "</h2>" + (target.minutes || price(target) ? '<p class="sc-sub">' + [target.minutes ? t("{n} min", { n: target.minutes }) : "", price(target)].filter(Boolean).join(" · ") + "</p>" : "") +
      (target.text ? "<p>" + h(target.text) + "</p>" : "") + (target !== call ? '<button class="sc-link" data-lay="for:">' + t("{name}: choose a time", { name: call.name }) + "</button>" : "") +
      "<h3>" + t("Choose a day") + '</h3><div class="sc-chips">' + days + '</div><div class="sc-open" aria-live="polite">' + times + '</div><p class="sc-fine">' + t("Your brief goes with the request. You see it before you send.") + "</p></section></div></div>";
  }

  // ---- The first page ----
  var filled = mine || picked.length || going.trim() || budget.trim() || when, body;
  if (mine && troubles.indexOf(mine) >= 0) {
    var fit = B.items.filter(function (x) { return troubleOf(x) === mine; });
    body = "<section><h2>" + t("The trouble") + '</h2><p class="sc-mine"><mark>' + h(mine) + '</mark></p><button class="sc-link" data-lay="note-Trouble:;all:">' + t("Change") + "</button></section><section><h2>" + t("What we offer") + "</h2>" + list(fit) + listed + "</section>";
  } else {
    var few = !ui.more && troubles.length > SHOWN + 1;
    body = (troubles.length ? "<section><h2>" + t("What is the trouble?") + '</h2><ul class="sc-troubles">' + (few ? troubles.slice(0, SHOWN) : troubles).map(function (s) {
      return '<li><button data-lay="note-Trouble:' + h(s) + ';all:">' + h(s) + "</button></li>";
    }).join("") + "</ul>" + (few ? '<button class="sc-link" data-lay="more:1">' + t("Show all {n}", { n: troubles.length }) + "</button>" : "") + "</section>" : "") +
      "<section><h2>" + t(need ? "What do you need?" : priced ? "Or start from the price" : "What we offer") + "</h2>" + (need && B.picks.length >= B.max ? '<p class="sc-fine">' + t("A brief holds {n}. Take one out first.", { n: B.max }) + "</p>" : "") + list(offers) + listed + "</section>";
  }
  // The brief so far, in one line each; empty, it is only the way to it.
  var so = [mine ? "<mark>" + h(mine) + "</mark>" : "", picked.map(function (x) { return h(x.name); }).join(", "), going.trim() ? h(going.trim().slice(0, 90)) + (going.trim().length > 90 ? "…" : "") : "", h(budget.trim()), when ? t(when) : ""].filter(Boolean);
  var brief = '<section class="sc-sheet sc-mini"><h2>' + t("My brief") + "</h2>" + (filled ? "<ul>" + so.map(function (s) { return "<li>" + s + "</li>"; }).join("") + "</ul>" : "<p>" + t("Your brief goes with the request. You see it before you send.") + "</p>") +
    (named && call.text ? '<p class="sc-sub">' + h(call.name) + ": " + h(call.text) + "</p>" : "") + '<div class="sc-btns">' + askFor(call) + "</div></section>";
  var proof = clients.length && !mine ? '<section><h2>' + t("Work") + "</h2>" + works(clients.slice(0, 3)) + (clients.length > 3 ? '<button class="sc-btn" data-lay="view:work">' + t("Show all {n}", { n: clients.length }) + "</button>" : "") + "</section>" : "";
  return '<div class="sc">' + head + body + brief + proof + menu(false) + "</div>";
}
