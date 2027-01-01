// Scope sheet: what a consulting firm or an agency offers, in the order a client asks. Do you know my problem? What would
// you do about it, what does it cost and what does it ask of me? When is it the wrong choice? What happens if I tap?
// The first page is the client's problem (or, where the business wrote no troubles, what they need). A problem opens the
// ways to work on it side by side. A brief fills in on the way and goes with the request for a call. Everything about an
// offer is what the firm wrote as facts ("Label: value"); a part without its fact is left out.
// Read here: Trouble, Weeks, Your time, Plan, Your part, You get, Who, If it runs over, Not for, Work.
function render(ctx) {
  var h = ctx.h, b = ctx.business, B = ctx.book, ui = ctx.ui;
  var t = function (text, o) { return h(ctx.t(text, o)); };

  var logo = b.logo ? '<span class="sc-logo' + (b.logoWide ? " sc-wide" : "") + '"><img src="' + h(b.logo) + '" alt="' + (b.logoWide ? h(b.name) : "") + '" data-fallback="' + h(b.initials) + '"></span>' : "";
  var head = '<header class="sc-head">' + logo + "<div>" + (b.logo && b.logoWide ? "" : "<h1>" + h(b.name) + "</h1>") + (b.subtitle ? "<p>" + h(b.subtitle) + "</p>" : "") + "</div></header>";

  // The rest of the menu. With a book, the page itself is the request and the open times, so neither is listed again.
  var menu = function (full) {
    var list = ctx.options.filter(function (o) { return full || (o.kind !== "request" && o.kind !== "lookup"); });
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
  // "$600.00" is read as "$600"; cents that say something stay.
  var short = function (v) { return String(v || "").replace(/[.,]00(?=\D*$)/, ""); };
  var price = function (x) { return h(short(x.price)); };
  var long = function (x) { return weeks(x) || (x.minutes ? t("{n} min", { n: x.minutes }) : ""); };
  // The lowest to the highest listed price of some offers. Empty when one of them has no price: the range would mislead.
  var range = function (items) {
    if (!items.length || items.some(function (x) { return x.amount === null || !x.price; })) return "";
    var l = items.slice().sort(function (x, y) { return x.amount - y.amount; }), a = price(l[0]), z = price(l[l.length - 1]);
    return a === z ? a : a + " – " + z;
  };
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
    var sub = [long(x), hours(x) ? t("Your time") + ": " + hours(x) : ""].filter(Boolean).join(" · ");
    // Where the client picks from the list itself, a row has a tick box. With the brief full, the others have none to tap.
    var tick = !need || isCall(x) ? "" : x.picked || B.picks.length < B.max ? '<button class="sc-tick" data-book="pick:' + h(x.id) + '" aria-pressed="' + Boolean(x.picked) + '" aria-label="' + t("Add to my brief") + ": " + h(x.name) + '"><i></i></button>' : '<span class="sc-tick"></span>';
    var proof = workOf(x).map(function (w) { return h(w.client); }).slice(0, 3).join(", ");
    if (proof) proof = '<span class="sc-sub">' + t("Work") + ": " + proof + "</span>";
    return "<li" + (tick ? ' class="sc-pick"' : "") + ">" + tick + '<button class="sc-offer" data-lay="view:offer;from:' + (ui.view === "prices" ? "prices" : "") + ';id:' + h(x.id) + '"><span class="sc-line"><b>' + h(x.name) + "</b>" + (price(x) ? "<strong>" + price(x) + "</strong>" : "") + "</span>" + (x.text ? '<span class="sc-text">' + h(x.text) + "</span>" : "") + (sub || (x.picked && !need) ? '<span class="sc-sub">' + sub + (x.picked && !need ? (sub ? " · " : "") + "<em>" + t("My brief") + "</em>" : "") + "</span>" : "") + proof + "</button></li>";
  };
  var list = function (items, full) {
    var cut = !full && !ui.all && items.length > SHOWN + 1;
    return '<ul class="sc-offers">' + (cut ? items.slice(0, SHOWN) : items).map(row).join("") + "</ul>" + (cut ? '<button class="sc-btn" data-lay="all:1">' + t("Show all {n}", { n: items.length }) + "</button>" : "");
  };
  var listed = priced ? '<p class="sc-fine">' + t("Prices as listed. The business confirms them.") + "</p>" : "";
  // Back goes one step: from an offer or the brief to the problem it came from, when there is one.
  var fits = mine ? B.items.filter(function (x) { return troubleOf(x) === mine; }) : [];
  var bar = '<nav class="sc-bar"><button data-lay="view:' + (fits.length && ui.view !== "fit" ? "fit" : ui.view === "offer" && ui.from === "prices" ? "prices" : "") + ';id:;for:"><span aria-hidden="true">' + ctx.icon("arrow") + "</span>" + t("Back") + "</button></nav>";

  // What a tap leads to, so nobody wonders whether they are committing to something.
  var next = function () {
    return '<div class="sc-next"><h3>' + t("What happens next") + "</h3><ol><li>" + t("Choose a time") + "</li><li>" + t("Next you add your name and check it all before it is sent.") + "</li><li>" + t("{name} confirms each request.", { name: b.name }) + "</li></ol></div>";
  };
  // The assistant can ask about the client's company and weigh the offers; the card only lists them.
  var help = function (items) {
    var q = mine ? 'My problem: "' + mine + '". ' + b.name + " lists these for it: " + items.map(function (x) { return x.name + " (" + [short(x.price), x.minutes ? x.minutes + " min" : fact(x, "weeks") ? "weeks: " + fact(x, "weeks") : ""].filter(Boolean).join(", ") + ")"; }).join("; ") + ". Ask me up to three short questions about my company, then say which fits me best, why, and when none of them does."
      : "Help me work out what I need from " + b.name + ". Ask me up to three short questions about my company and my problem, then say which of its listed services fits, why, and when none of them does.";
    return '<div class="sc-help"><span>' + t("Not sure what to choose?") + '</span><button class="sc-btn" data-ask="' + h(q + " Use only what " + b.name + " published for facts about it, and say which parts are your own view.") + '">' + t("Ask in the chat") + "</button></div>";
  };

  // ---- The brief so far, and the way to a call ----
  var filled = mine || picked.length || going.trim() || budget.trim() || when;
  var so = [mine ? "<mark>" + h(mine) + "</mark>" : "", picked.map(function (x) { return h(x.name); }).join(", "), going.trim() ? h(going.trim().slice(0, 90)) + (going.trim().length > 90 ? "…" : "") : "", h(budget.trim()), when ? t(when) : ""].filter(Boolean);
  var panel = '<section class="sc-call"><div class="sc-callt"><h2>' + h(call.name) + "</h2>" + (call.minutes || price(call) ? '<p class="sc-sub">' + [call.minutes ? t("{n} min", { n: call.minutes }) : "", price(call)].filter(Boolean).join(" · ") + "</p>" : "") + (call.text ? "<p>" + h(call.text) + "</p>" : "") + "</div>" +
    (filled ? '<div class="sc-so"><h3>' + t("My brief") + "</h3><ul>" + so.map(function (s) { return "<li>" + s + "</li>"; }).join("") + "</ul></div>" : "") +
    '<div class="sc-go"><button class="sc-btn sc-main" data-lay="view:brief;for:">' + t("Choose a time") + '</button><p class="sc-fine">' + t(filled ? "Your brief goes with the request. You see it before you send." : "{name} confirms each request.", { name: b.name }) + "</p></div></section>";

  // ---- One offer ----
  var shown = ui.view === "offer" ? byId(ui.id) : null;
  if (shown) {
    var x = shown, plan = steps(x, "plan"), you = steps(x, "your part");
    var section = function (title, body) { return body ? "<section><h3>" + t(title) + "</h3>" + body + "</section>" : ""; };
    var words = function (label) { var v = fact(x, label); return v ? "<p>" + h(v) + "</p>" : ""; };
    var sums = [[price(x), "Price"], [long(x), "How long"], [hours(x), "Your time"]].filter(function (c) { return c[0]; });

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

    var docs = parts(x, "you get").map(function (d) { return "<li>" + h(d) + "</li>"; }).join("");
    // What else the firm wrote, under its own labels.
    var known = ["trouble", "weeks", "your time", "plan", "your part", "you get", "who", "if it runs over", "not for", "work"];
    var others = x.facts.filter(function (f) { return known.indexOf(f.key.trim().toLowerCase()) < 0; }).map(function (f) { return "<div><dt>" + h(f.label) + "</dt><dd>" + h(f.text) + "</dd></div>"; }).join("");
    var past = workOf(x);
    past = past.length ? '<ul class="sc-work">' + past.map(function (w) { return "<li><b>" + h(w.client) + "</b>" + (w.done ? "<p>" + h(w.done) + "</p>" : "") + "</li>"; }).join("") + "</ul>" + (clients.length > past.length ? '<button class="sc-link" data-lay="view:work">' + t("Show all {n}", { n: clients.length }) + "</button>" : "") : "";
    // A piece of work is agreed on the call; a session with a set length can also be asked for directly.
    var direct = !isCall(x) && !weeks(x) && x.minutes;
    return '<div class="sc">' + bar + '<div class="sc-page">' + (troubleOf(x) ? '<p class="sc-said"><mark>' + h(fact(x, "trouble")) + "</mark></p>" : "") + "<h2>" + h(x.name) + "</h2>" + (x.text ? '<p class="sc-lead">' + h(x.text) + "</p>" : "") +
      (sums.length ? '<dl class="sc-sums">' + sums.map(function (c) { return "<div" + (c[0].length > 24 ? ' class="sc-long"' : "") + "><dt>" + t(c[1]) + "</dt><dd>" + c[0] + "</dd></div>"; }).join("") + "</dl>" : "") +
      '<div class="sc-btns">' + (isCall(x) ? askFor(call) : '<button class="sc-btn' + (x.picked ? "" : " sc-main") + '" data-book="pick:' + h(x.id) + '" aria-pressed="' + Boolean(x.picked) + '">' + t(x.picked ? "Remove" : "Add to my brief") + "</button>" + (x.picked ? '<button class="sc-btn sc-main" data-lay="view:brief;for:">' + t("My brief") + "</button>" : "") + (direct ? '<button class="sc-btn" data-lay="view:brief;for:' + h(x.id) + '">' + t("{name}: choose a time", { name: x.name }) + "</button>" : "")) + "</div>" +
      (B.full ? '<p class="sc-note" role="status">' + t("A brief holds {n}. Take one out first.", { n: B.max }) + "</p>" : "") +
      section("What you get", docs ? '<ul class="sc-gets">' + docs + "</ul>" : "") + section("Week by week", chart) +
      section("When it is the wrong choice", words("not for")) + section("Who does the work", words("who")) + section("If it runs over", words("if it runs over")) + section("Work", past) +
      (others ? '<section><dl class="sc-facts">' + others + "</dl></section>" : "") + (x.price && x.amount ? '<p class="sc-fine">' + t("Prices as listed. The business confirms them.") + "</p>" : "") + (isCall(x) ? "" : panel) + "</div></div>";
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
    return '<div class="sc">' + bar + '<div class="sc-page"><h2>' + h(target.name) + '</h2><p class="sc-lead">' + [target.minutes ? t("{n} min", { n: target.minutes }) : "", price(target)].filter(Boolean).join(" · ") + (target.text ? (target.minutes || price(target) ? " · " : "") + h(target.text) : "") + '</p><div class="sc-two"><div class="sc-sheet"><h3 class="sc-top">' + t("My brief") + "</h3>" +
      (troubles.length ? "<div><h3>" + t("The trouble") + "</h3>" + (mine ? "<p><mark>" + h(mine) + '</mark></p><button class="sc-link" data-lay="view:;note-Trouble:">' + t("Change") + "</button>" : '<button class="sc-link" data-lay="view:">' + t("What is the trouble?") + "</button>") + "</div>" : "") +
      (B.items.length < 2 ? "" : "<div><h3>" + t("What I am looking at") + "</h3>" + (picked.length ? '<ul class="sc-picked">' + picked.map(function (x) {
        return "<li><span>" + h(x.name) + (price(x) ? " <small>" + price(x) + "</small>" : "") + '</span><button class="sc-link" data-book="pick:' + h(x.id) + '" aria-label="' + t("Remove") + ": " + h(x.name) + '">' + t("Remove") + "</button></li>";
      }).join("") + "</ul>" : '<button class="sc-link" data-lay="view:' + (need ? "" : fits.length ? "fit" : "prices") + '">' + t(need ? "What do you need?" : "What we offer") + "</button>") + "</div>") +
      '<div><h3 id="sc-going">' + t(box) + '</h3><textarea rows="4" maxlength="300" data-lay-note="' + box + '" aria-labelledby="sc-going" aria-describedby="sc-quiet">' + h(going) + '</textarea><p class="sc-fine" id="sc-quiet">' + t("Do not put confidential matters in this box.") + "</p></div>" +
      (need ? '<div><h3 id="sc-money">' + t("Budget (optional)") + '</h3><input type="text" maxlength="80" autocomplete="off" data-lay-note="Budget" aria-labelledby="sc-money" value="' + h(budget) + '"></div>' : "") +
      "<div><h3>" + t("By when") + '</h3><div class="sc-chips">' + BY.map(function (s) {
        return '<button data-lay="note-By when:' + (when === s ? "" : s) + '" aria-pressed="' + (when === s) + '">' + t(s) + "</button>";
      }).join("") + "</div></div></div>" +
      '<section class="sc-when">' + (target !== call ? '<button class="sc-link" data-lay="for:">' + t("{name}: choose a time", { name: call.name }) + "</button>" : "") +
      "<h3>" + t("Choose a day") + '</h3><div class="sc-chips sc-days">' + days + '</div><div class="sc-open" aria-live="polite">' + times + "</div>" + next() + "</section></div></div></div>";
  }

  // ---- The ways to work on one problem, side by side ----
  if (ui.view === "fit" && fits.length) {
    var col = function (x) {
      var gets = parts(x, "you get"), not = fact(x, "not for"), proof = workOf(x)[0];
      var say = [[long(x), "How long"], [hours(x), "Your time"]].filter(function (c) { return c[0]; });
      return '<li class="sc-col' + (x.picked ? " sc-on" : "") + '"><h3>' + h(x.name) + "</h3>" + (price(x) ? '<p class="sc-price">' + price(x) + "</p>" : "") + (x.text ? "<p>" + h(x.text) + "</p>" : "") +
        (say.length ? "<dl>" + say.map(function (c) { return "<div><dt>" + t(c[1]) + "</dt><dd>" + c[0] + "</dd></div>"; }).join("") + "</dl>" : "") +
        (gets.length ? "<h4>" + t("What you get") + '</h4><ul class="sc-gets">' + gets.map(function (g) { return "<li>" + h(g) + "</li>"; }).join("") + "</ul>" : "") +
        (not ? "<h4>" + t("When it is the wrong choice") + '</h4><p class="sc-not">' + h(not) + "</p>" : "") +
        (proof ? "<h4>" + t("Work") + "</h4><p>" + h(proof.client) + (proof.done ? ": " + h(proof.done) : "") + "</p>" : "") +
        '<div class="sc-btns">' + (isCall(x) ? "" : '<button class="sc-btn" data-book="pick:' + h(x.id) + '" aria-pressed="' + Boolean(x.picked) + '" aria-label="' + t(x.picked ? "Remove" : "Add to my brief") + ": " + h(x.name) + '">' + t(x.picked ? "Remove" : "Add to my brief") + "</button>") + '<button class="sc-link" data-lay="view:offer;from:;id:' + h(x.id) + '" aria-label="' + t("Details") + ": " + h(x.name) + '">' + t("Details") + "</button></div></li>";
    };
    return '<div class="sc">' + bar + '<div class="sc-page"><h2 class="sc-quote"><mark>' + h(mine) + "</mark></h2>" + (B.full ? '<p class="sc-note" role="status">' + t("A brief holds {n}. Take one out first.", { n: B.max }) + "</p>" : "") +
      '<ul class="sc-cols">' + fits.slice().sort(function (x, y) { return (x.amount === null ? 1e12 : x.amount) - (y.amount === null ? 1e12 : y.amount); }).map(col).join("") + "</ul>" + listed + help(fits) + panel + "</div></div>";
  }

  // ---- Every offer with its price ----
  if (ui.view === "prices") return '<div class="sc">' + bar + '<div class="sc-page"><h2>' + t(priced ? "Prices" : "What we offer") + "</h2>" + list(offers, true) + listed + panel + "</div></div>";

  // ---- The first page: one question ----
  var arrow = '<span class="sc-arrow" aria-hidden="true">' + ctx.icon("arrow") + "</span>", body;
  if (need) body = '<section><h2 class="sc-ask">' + t("What do you need?") + "</h2>" + (B.full || B.picks.length >= B.max ? '<p class="sc-fine">' + t("A brief holds {n}. Take one out first.", { n: B.max }) + "</p>" : "") + list(offers) + listed + "</section>" + panel + help(offers);
  else {
    var few = !ui.more && troubles.length > SHOWN + 1, span = range(offers);
    body = '<section><h2 class="sc-ask">' + t("What do you need help with?") + '</h2><ul class="sc-troubles">' + (few ? troubles.slice(0, SHOWN) : troubles).map(function (s) {
      var to = B.items.filter(function (x) { return troubleOf(x) === s; }), r = range(to);
      return '<li><button data-lay="view:fit;note-Trouble:' + h(s) + '"' + (s === mine ? ' class="sc-on"' : "") + "><span><b>" + h(s) + "</b><small>" + (r || h(to.map(function (x) { return x.name; }).join(", "))) + "</small></span>" + arrow + "</button></li>";
    }).join("") + "</ul>" + (few ? '<button class="sc-link" data-lay="more:1">' + t("Show all {n}", { n: troubles.length }) + "</button>" : "") +
      '<button class="sc-all" data-lay="view:prices"><b>' + t(priced ? "Prices" : "What we offer") + "</b><span>" + (span || h(offers.length)) + "</span>" + arrow + "</button></section>" + help(offers) + panel;
  }
  var proof = clients.length ? '<section><h2>' + t("Work") + "</h2>" + works(clients.slice(0, 3)) + (clients.length > 3 ? '<button class="sc-btn" data-lay="view:work">' + t("Show all {n}", { n: clients.length }) + "</button>" : "") + "</section>" : "";
  return '<div class="sc">' + head + body + proof + menu(false) + "</div>";
}
