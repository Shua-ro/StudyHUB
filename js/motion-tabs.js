// Tab indicators, tab-panel slide, list FLIP.  window.motionFlip(container, updateFn)
(function () {
  "use strict";

  function reduced() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }
  var EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

  // ---------- tab rows ----------
  // kind = how the indicator looks; slide = the panel that enters from the side (null: none)
  var ROWS = [
    { sel: ".tc-tabs", kind: "line", panel: function (tab) { return byId(tab.getAttribute("aria-controls")); } },
    { sel: ".log-tabs", kind: "pill", panel: function (tab, row) {
        var p = byId(tab.getAttribute("aria-controls"));
        return p || (row.classList.contains("content-tabs") ? row.nextElementSibling : null);
      } },
    { sel: ".tg-seg", kind: "pill", panel: function (tab, row) { return row.id === "tg-state" ? byId("tg-list") : null; } },
    { sel: ".tg-ftabs", kind: "pill", panel: function () { return byId("tg-doc"); } },
    { sel: ".sc-switch", kind: "ring", panel: function () { return null; } } // the class expand covers this one
  ];
  var ROW_SEL = ROWS.map(function (r) { return r.sel; }).join(",");
  var SEL_TAB = '[aria-selected="true"],[aria-pressed="true"]';

  function byId(id) { return id ? document.getElementById(id) : null; }

  var rows = new WeakMap(); // row element -> { cfg, ind, idx }

  function setup(row) {
    if (rows.has(row)) return;
    var cfg = null;
    for (var i = 0; i < ROWS.length; i++) if (row.matches(ROWS[i].sel)) { cfg = ROWS[i]; break; }
    if (!cfg) return;
    var ind = document.createElement("span");
    ind.className = "mt-ind";
    ind.setAttribute("aria-hidden", "true");
    var rec = { cfg: cfg, ind: ind, idx: null, busy: false };
    rows.set(row, rec);
    row.classList.add("mt-row", "mt-" + cfg.kind);
    place(row, rec);
    new MutationObserver(function () { place(row, rec); })
      .observe(row, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "aria-pressed", "hidden"] });
    new ResizeObserver(function () { place(row, rec, true); }).observe(row);
  }

  function place(row, rec, still) {
    if (rec.busy) return;
    rec.busy = true;
    try {
      var ind = rec.ind;
      var tab = row.querySelector(SEL_TAB);
      if (!tab || !tab.offsetParent || !row.offsetParent) {
        ind.classList.remove("is-on", "is-ready");
        row.classList.remove("mt-on");
        rec.idx = null;
        return;
      }
      if (ind.parentNode !== row) row.appendChild(ind);
      var wasOn = ind.classList.contains("is-on");
      if (!wasOn || still || reduced()) ind.classList.remove("is-ready");

      var n = row.getBoundingClientRect(), r = tab.getBoundingClientRect();
      var x = r.left - n.left + row.scrollLeft - row.clientLeft;
      var y = r.top - n.top + row.scrollTop - row.clientTop;
      if (rec.cfg.kind === "line") {
        ind.style.transform = "translate(" + x + "px," + (y + r.height - 2) + "px) scaleX(" + (r.width / 100) + ")";
      } else {
        ind.style.width = r.width + "px";
        ind.style.height = r.height + "px";
        ind.style.borderRadius = getComputedStyle(tab).borderRadius;
        ind.style.transform = "translate(" + x + "px," + y + "px)";
      }
      ind.classList.add("is-on");
      row.classList.add("mt-on");
      if (!ind.classList.contains("is-ready") && !reduced()) {
        requestAnimationFrame(function () { requestAnimationFrame(function () { ind.classList.add("is-ready"); }); });
      }

      // which way did the selection move?
      var tabs = [].filter.call(row.children, function (c) { return c.tagName === "BUTTON" && c.offsetParent; });
      var idx = tabs.indexOf(tab);
      if (wasOn && !still && rec.idx !== null && idx !== -1 && idx !== rec.idx && !reduced()) {
        var panel = rec.cfg.panel(tab, row);
        if (panel) slide(panel, idx > rec.idx ? 1 : -1);
      }
      rec.idx = idx;
    } finally {
      rec.busy = false;
    }
  }

  // ---------- panel slide: 10px + opacity, 150ms, retargets from where it is ----------
  var sliding = new WeakMap();
  function slide(el, dir) {
    if (!el.animate) return;
    var prev = sliding.get(el);
    var from;
    if (prev && prev.playState === "running") {
      var cs = getComputedStyle(el);
      from = { transform: cs.transform, opacity: cs.opacity };
      prev.cancel();
    } else {
      from = { transform: "translateX(" + dir * 10 + "px)", opacity: 0 };
    }
    var a = el.animate([from, { transform: "none", opacity: 1 }], { duration: 150, easing: EASE });
    sliding.set(el, a);
  }

  // ---------- FLIP ----------
  var ITEM_SEL = "[data-flip-key], tr[data-id], tr[data-user-id], .tg-arow";
  function keyOf(el) {
    var k = el.getAttribute("data-flip-key") || el.getAttribute("data-id") || el.getAttribute("data-user-id");
    if (k) return k;
    var o = el.querySelector("[data-tg-open]");
    return o ? "tg:" + o.getAttribute("data-tg-open") : null;
  }

  window.motionFlip = function (container, updateFn) {
    if (!container || reduced() || !container.animate || !container.offsetParent) return updateFn();
    // where each row is on screen right now (mid-glide included), then drop running glides
    var first = {};
    [].forEach.call(container.querySelectorAll(ITEM_SEL), function (el) {
      var k = keyOf(el);
      if (k) first[k] = el.getBoundingClientRect();
    });
    [].forEach.call(container.querySelectorAll(ITEM_SEL), function (el) {
      el.getAnimations().forEach(function (a) { if (a.id === "mt-flip") a.cancel(); });
    });
    var result = updateFn();
    var moves = [];
    [].forEach.call(container.querySelectorAll(ITEM_SEL), function (el) {
      var k = keyOf(el);
      if (!k) return;
      var f = first[k];
      if (!f) { moves.push([el, null]); return; }
      var l = el.getBoundingClientRect();
      var dx = f.left - l.left, dy = f.top - l.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moves.push([el, "translate(" + dx + "px," + dy + "px)"]);
    });
    // enter-fade only when most rows already existed (a filter), not on a wholesale swap
    var kept = moves.filter(function (m) { return m[1]; }).length;
    var all = container.querySelectorAll(ITEM_SEL).length;
    moves.forEach(function (m) {
      var a;
      if (m[1]) {
        a = m[0].animate([{ transform: m[1] }, { transform: "none" }], { duration: 200, easing: EASE });
      } else if (all - moves.filter(function (x) { return !x[1]; }).length > 0) {
        a = m[0].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
      }
      if (a) a.id = "mt-flip";
    });
    return result;
  };

  // ---------- find rows, now and as pages render ----------
  var queued = false;
  function scan() {
    queued = false;
    [].forEach.call(document.querySelectorAll(ROW_SEL), setup);
  }
  function queue() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(scan);
  }
  function init() {
    scan();
    new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
