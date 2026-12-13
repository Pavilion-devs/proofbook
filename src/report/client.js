// Proofbook report client: hash routing, row expansion, copy, count-up, theme, replay.
(function () {
  "use strict";
  var D = JSON.parse(document.getElementById("data").textContent);
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var ARM = { none: "No playbook", newtv: "Original NewTv playbook", "forged.md": "Forged v2", placebo: "Placebo note", rule: "House rule" };
  var VIEWS = ["verdicts", "replay", "forge", "calibration", "method"];
  var TITLES = { verdicts: "Overview and verdicts", replay: "Side-by-side replay", forge: "Forge lab", calibration: "Calibration", method: "CLI, badge and method", "404": "Not found" };
  var usd = function (x) { return "$" + x.toFixed(3); };
  var esc = function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); };

  // ---------- Routing: #/ is the cover, #/<view>[/<task>][?play] the workbench.
  var counted = false;
  function route() {
    var raw = location.hash.replace(/^#\/?/, "");
    var q = raw.indexOf("?"), query = q >= 0 ? raw.slice(q + 1) : "", path = (q >= 0 ? raw.slice(0, q) : raw).split("/");
    var view = path[0] || "cover", sub = path[1];
    var cover = $("#cover"), bench = $("#bench");
    if (view === "cover") {
      bench.hidden = true; cover.hidden = false; restart(cover);
      document.title = "Proofbook: do agent playbooks help? Measured on hidden tests";
      if (!counted) { counted = true; countUp(); }
      stopReplay();
      return;
    }
    if (VIEWS.indexOf(view) < 0) view = "404";
    cover.hidden = true; bench.hidden = false;
    $$("[data-view]", bench).forEach(function (s) { var on = s.dataset.view === view; s.hidden = !on; if (on) restart(s); });
    $$("[data-nav]").forEach(function (a) { if (a.dataset.nav === view) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#side").classList.remove("open"); $("#menuBtn").setAttribute("aria-expanded", "false");
    document.title = TITLES[view] + " · Proofbook";
    if (view === "verdicts" && sub) { openRow(sub, true); }
    else window.scrollTo(0, 0);
    if (view === "replay") { renderReplay(); if (/(^|&)play\b/.test(query)) { setT(0); play(); } }
    else stopReplay();
    var main = $("#content"); if (main && !sub) main.focus({ preventScroll: true });
  }
  function restart(el) { el.classList.remove("view"); void el.offsetWidth; el.classList.add("view"); }
  window.addEventListener("hashchange", route);

  // ---------- Cover count-up (skipped with reduced motion).
  function countUp() {
    if (reduced) return;
    $$("[data-count]").forEach(function (el) {
      var end = +el.dataset.count, fmt = el.dataset.format, den = el.dataset.den, t0 = null, dur = 400;
      var show = function (v) {
        if (fmt === "ratio") el.textContent = Math.round(v) + "/" + den;
        else el.textContent = (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(Math.round(v)) + "%";
      };
      show(0);
      requestAnimationFrame(function step(t) {
        if (t0 === null) t0 = t;
        var k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        show(end * e);
        if (k < 1) requestAnimationFrame(step);
      });
    });
  }

  // ---------- Verdict rows expand to their runs; deep link #/verdicts/<task>.
  function openRow(task, scroll) {
    var btn = $('tr.row[data-task="' + task + '"] .row-toggle');
    if (!btn) return;
    setRow(btn, true);
    if (scroll) btn.closest("tr").scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  }
  function setRow(btn, open) {
    btn.setAttribute("aria-expanded", String(open));
    document.getElementById(btn.getAttribute("aria-controls")).hidden = !open;
  }
  $$("tr.row").forEach(function (tr) {
    var btn = $(".row-toggle", tr);
    tr.addEventListener("click", function (e) {
      if (e.target.closest("a")) return;
      setRow(btn, btn.getAttribute("aria-expanded") !== "true");
    });
  });

  // ---------- Copy buttons.
  var toastTimer;
  function toast(msg) {
    var t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove("show"); }, 1600);
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest("[data-copy]");
    if (!b) return;
    var text = b.getAttribute("data-copy");
    var done = function () { var was = b.textContent; b.textContent = "Copied"; toast("Copied to the clipboard"); setTimeout(function () { b.textContent = was; }, 1400); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { toast("Copy failed: select the text instead"); });
    else toast("Copy is not available here: select the text instead");
  });

  // ---------- Menu (small screens) and theme.
  $("#menuBtn").addEventListener("click", function () {
    var side = $("#side"), open = !side.classList.contains("open");
    side.classList.toggle("open", open); this.setAttribute("aria-expanded", String(open));
  });
  var themeBtn = $("#themeBtn");
  function syncTheme() {
    var dark = document.documentElement.dataset.theme === "dark";
    themeBtn.textContent = dark ? "Light theme" : "Dark theme";
    themeBtn.setAttribute("aria-pressed", String(dark));
  }
  themeBtn.addEventListener("click", function () {
    var dark = document.documentElement.dataset.theme !== "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    try { localStorage.setItem("proofbook-theme", dark ? "dark" : "light"); } catch (e) {}
    syncTheme();
  });
  syncTheme();

  // ---------- Replay deck.
  var LEAKS = {}; (D.replays.leaks || []).forEach(function (f) { LEAKS[f] = true; });
  var set = "resp2", T = 0, timer = null, speed = 1, maxTurn = 1, runs = [];
  var LEDE = {
    resp2: "The median-cost fresh RESP2 run from each arm, all passing every hidden test. Watch the playbook lane keep building files the task never asked for.",
    calibration: "The median-cost calibration run from each arm. Only the house rule tells the agent what the hidden tests check."
  };
  var kindCls = function (s) {
    if (s.kind === "test") return s.ok === false ? "k-test-fail" : "k-test-ok";
    if (s.kind === "edit") return LEAKS[s.label] && set === "resp2" ? "k-leak" : "k-edit";
    return "k-other";
  };
  var CHECK = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.5 2.5L10 3.5"/></svg>';

  function renderReplay() {
    runs = D.replays[set] || [];
    $$("[data-set]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.set === set)); });
    $("#replayLede").textContent = LEDE[set];
    var lanes = $("#lanes");
    if (!runs.length) { lanes.innerHTML = '<p class="deck-note">No transcripts were available when this report was built, so there is nothing to replay.</p>'; return; }
    maxTurn = Math.max.apply(null, runs.map(function (r) { return r.timelineTurns; }));
    lanes.innerHTML = runs.map(function (r, i) {
      var strip = r.steps.map(function (s) {
        var left = (s.turn / maxTurn * 100).toFixed(2) + "%";
        return '<span class="tk ' + kindCls(s) + '" style="left:' + left + '"></span>' + (s.mark ? '<span class="mk mk-' + s.mark + '" style="left:' + left + '"></span>' : "");
      }).join("");
      var steps = r.steps.map(function (s) {
        var tags = "";
        if (s.kind === "test") tags += '<span class="tag ' + (s.ok === false ? "tag-fail" : "tag-pass") + '">' + (s.ok === false ? "fail" : "pass") + "</span>";
        if (s.mark === "fail") tags += '<span class="tag tag-chain">fail → fix starts</span>';
        if (s.mark === "fix") tags += '<span class="tag tag-chain">fixed</span>';
        if (kindCls(s) === "k-leak") tags += '<span class="tag tag-leak">out of scope</span>';
        return '<li class="st ' + kindCls(s) + '" data-turn="' + s.turn + '"><span class="st-turn num">' + s.turn + '</span><span class="st-tool">' + esc(s.tool) + "</span><code>" + esc(s.label) + '</code><span class="st-tags">' + tags + "</span></li>";
      }).join("");
      var chains = r.steps.filter(function (s) { return s.mark === "fail"; }).length;
      var leaks = r.steps.filter(function (s) { return kindCls(s) === "k-leak"; }).length;
      return '<article class="lane" data-i="' + i + '" aria-label="' + esc(ARM[r.arm] || r.arm) + '">' +
        '<header class="lane-h"><div><h3>' + esc(ARM[r.arm] || r.arm) + '</h3><span class="final num">final ' + usd(r.cost) + ", " + r.turns + " turns, hidden " + esc(r.hidden) + '</span></div><span class="done">' + CHECK + "Done</span></header>" +
        '<dl class="ctr"><div><dt>Cost</dt><dd class="num" data-c="cost">$0.000</dd></div><div><dt>Turns</dt><dd class="num" data-c="turns">0</dd></div><div><dt>Test runs</dt><dd class="num" data-c="tests">0</dd></div></dl>' +
        '<div class="strip" aria-hidden="true">' + strip + '<span class="head"></span></div><ol class="steps">' + steps + "</ol>" +
        '<p class="lane-sum">' + chains + " failure→fix chain" + (chains === 1 ? "" : "s") + (set === "resp2" ? ", " + leaks + " out-of-scope edit" + (leaks === 1 ? "" : "s") : "") + "</p></article>";
    }).join("");
    $("#rScrub").max = maxTurn;
    draw();
  }

  function draw() {
    $("#rScrub").value = T;
    $("#turnOut").textContent = "turn " + T + " of " + maxTurn;
    $$(".lane").forEach(function (lane) {
      var r = runs[+lane.dataset.i], done = null;
      for (var j = 0; j < r.steps.length && r.steps[j].turn <= T; j++) done = r.steps[j];
      var finished = T >= r.timelineTurns;
      $('[data-c="cost"]', lane).textContent = usd(finished ? r.cost : done ? done.cost : 0);
      $('[data-c="turns"]', lane).textContent = finished ? r.turns : Math.min(T, r.timelineTurns);
      $('[data-c="tests"]', lane).textContent = finished ? r.testRuns : done ? done.testRuns : 0;
      $(".head", lane).style.left = (Math.min(T, maxTurn) / maxTurn * 100) + "%";
      lane.classList.toggle("finished", finished);
      var cur = null;
      $$(".st", lane).forEach(function (li) { var on = +li.dataset.turn <= T; li.classList.toggle("on", on); li.classList.remove("cur"); if (on) cur = li; });
      if (cur) {
        cur.classList.add("cur");
        var ol = $(".steps", lane);
        ol.scrollTop = Math.max(0, cur.offsetTop - ol.offsetTop - ol.clientHeight / 2);
      }
    });
  }
  function setT(t) { T = Math.max(0, Math.min(maxTurn, t)); draw(); }
  function stopReplay() {
    clearInterval(timer); timer = null;
    $("#rPlayIcon").setAttribute("d", "M5 3v10l8-5z"); $("#rPlay").setAttribute("aria-label", "Play");
  }
  function play() {
    if (!runs.length) return;
    if (T >= maxTurn) T = 0;
    $("#rPlayIcon").setAttribute("d", "M4 3h3v10H4zM9 3h3v10H9z"); $("#rPlay").setAttribute("aria-label", "Pause");
    clearInterval(timer);
    timer = setInterval(function () { if (T >= maxTurn) return stopReplay(); setT(T + 1); }, speed === 1 ? 260 : 90);
  }
  $("#rPlay").addEventListener("click", function () { if (timer) stopReplay(); else play(); });
  $("#rBack").addEventListener("click", function () { stopReplay(); setT(T - 1); });
  $("#rFwd").addEventListener("click", function () { stopReplay(); setT(T + 1); });
  $("#rStart").addEventListener("click", function () { stopReplay(); setT(0); });
  $("#rScrub").addEventListener("input", function () { stopReplay(); setT(+this.value); });
  $("#rSpeed").addEventListener("click", function () {
    speed = speed === 1 ? 3 : 1; this.textContent = speed + "×";
    this.setAttribute("aria-label", "Playback speed " + speed + "×");
    if (timer) play();
  });
  $$("[data-set]").forEach(function (b) {
    b.addEventListener("click", function () { if (set === b.dataset.set) return; stopReplay(); set = b.dataset.set; T = 0; renderReplay(); });
  });

  route();
})();
