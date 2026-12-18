// StudyHub feedback motion, kept small on purpose:
//   window.motionUndo({ message, commit, restore })  remove first, real delete after 5s unless Undo
//   window.motionUndoFlush()                         commit everything pending now (logout, pagehide)
//   window.motionRestore(el)                         grow a restored item back into its old spot
//   window.motionNumber(el, value, { key })          roll a number that changes while you watch it
// Expanding buttons (Join a class, New announcement) are wired at the bottom.
// Under prefers-reduced-motion everything is instant (undo still works, just no movement).
(function () {
  "use strict";

  var mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return !!(mq && mq.matches); }
  var EASE = "cubic-bezier(0.2, 0, 0, 1)";

  // ---------- 1. undo instead of a confirm dialog ----------
  var UNDO_MS = 5000;
  var pending = []; // { commit, done }
  var visible = []; // entries whose toast is showing, newest last (Ctrl/Cmd+Z undoes the newest)
  var isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
  var KEY_LABEL = isMac ? "Cmd+Z" : "Ctrl+Z";

  function toastBox() { return document.getElementById("toast-container"); }

  function motionUndo(opts) {
    var box = toastBox();
    var entry = { commit: opts.commit, done: false };
    var remaining = UNDO_MS, startedAt = 0, timer = null, bar = null, barAnim = null;

    function finish(run) {
      if (entry.done) return false;
      entry.done = true;
      clearTimeout(timer);
      var i = pending.indexOf(entry);
      if (i >= 0) pending.splice(i, 1);
      var v = visible.indexOf(entry);
      if (v >= 0) visible.splice(v, 1);
      if (run) run();
      if (toast) {
        toast.classList.remove("toast-show");
        toast.classList.add("toast-hide");
        setTimeout(function () { if (toast.parentNode) toast.remove(); }, reduced() ? 0 : 220);
      }
      return true;
    }
    // flush = page is going away: the delete must go out now, with keepalive
    entry.flush = function () { finish(function () { opts.commit({ keepalive: true }); }); };
    pending.push(entry);

    var toast = null;
    if (!box) {            // no place to show the toast: don't make deletes undoable at all
      entry.flush();
      return;
    }
    toast = document.createElement("div");
    toast.className = "toast mf-undo";
    toast.setAttribute("role", "status");
    var msg = document.createElement("span");
    msg.className = "mf-undo-msg";
    msg.textContent = opts.message;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "mf-undo-btn";
    btn.textContent = "Undo";
    // the name says what Undo does and which key does the same
    btn.setAttribute("aria-label", "Undo: " + String(opts.message || "").replace(/\.$/, "") + ". Shortcut " + KEY_LABEL);
    btn.setAttribute("aria-keyshortcuts", isMac ? "Meta+Z" : "Control+Z");
    var hint = document.createElement("kbd");
    hint.className = "mf-undo-key";
    hint.setAttribute("aria-hidden", "true");   // already in the button name; shown on wide screens only
    hint.textContent = KEY_LABEL;
    bar = document.createElement("i");
    bar.className = "mf-undo-bar";
    bar.setAttribute("aria-hidden", "true");
    toast.append(msg, hint, btn, bar);
    entry.undo = function () { finish(function () { opts.restore(); }); };
    visible.push(entry);
    box.appendChild(toast);
    requestAnimationFrame(function () { toast.classList.add("toast-show"); });

    function arm() {
      startedAt = Date.now();
      timer = setTimeout(function () { finish(function () { opts.commit({}); }); }, remaining);
      if (!reduced() && bar.animate) {
        barAnim = bar.animate([{ transform: "scaleX(" + remaining / UNDO_MS + ")" }, { transform: "scaleX(0)" }],
          { duration: remaining, easing: "linear", fill: "forwards" });
      }
    }
    // hover or keyboard focus on the toast pauses the countdown (WCAG 2.2.1)
    function pause() {
      if (entry.done || !timer) return;
      clearTimeout(timer); timer = null;
      remaining = Math.max(1000, remaining - (Date.now() - startedAt));
      if (barAnim) barAnim.cancel();
      bar.style.transform = "scaleX(" + remaining / UNDO_MS + ")";
    }
    function resume() { if (!entry.done && !timer) arm(); }
    toast.addEventListener("pointerenter", pause);
    toast.addEventListener("pointerleave", function () { if (!toast.contains(document.activeElement)) resume(); });
    toast.addEventListener("focusin", pause);
    toast.addEventListener("focusout", function () { if (!toast.matches(":hover")) resume(); });

    btn.addEventListener("click", entry.undo);
    arm();
  }
  // Ctrl/Cmd+Z while a toast is showing. Left alone in text fields (that is the field's own undo).
  document.addEventListener("keydown", function (e) {
    if (e.key !== "z" && e.key !== "Z") return;
    if (!(isMac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey || e.defaultPrevented) return;
    var t = e.target;
    if (t && (t.isContentEditable || (t.closest && t.closest("input, textarea, select, [contenteditable]")))) return;
    var entry = visible[visible.length - 1];
    if (!entry) return;
    e.preventDefault();
    entry.undo();
  });
  motionUndo.flush = function () { pending.slice().forEach(function (e) { e.flush(); }); };
  window.motionUndo = motionUndo;
  window.motionUndoFlush = motionUndo.flush;
  window.addEventListener("pagehide", motionUndo.flush);

  // a restored item grows back into its old spot (rows only fade: table rows can't change height)
  window.motionRestore = function (el) {
    if (!el || reduced() || !el.animate) return;
    if (el.tagName === "TR") {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: EASE });
      return;
    }
    var h = el.getBoundingClientRect().height;
    if (!h) return;
    var prev = el.style.overflow;
    el.style.overflow = "hidden";
    var a = el.animate([{ height: "0px", opacity: 0 }, { height: h + "px", opacity: 1 }],
      { duration: 220, easing: EASE });
    var done = function () { el.style.overflow = prev; };
    a.onfinish = done; a.oncancel = done;
  };

  // ---------- 2. numbers that change in place ----------
  var last = new Map();   // key -> last value shown
  var quietUntil = 0;     // a section switch re-renders everything: never animate then
  function quiet() { quietUntil = Date.now() + 800; }
  document.addEventListener("section:shown", quiet);
  window.addEventListener("hashchange", quiet);
  document.addEventListener("click", function (e) {
    if (e.target.closest && e.target.closest(".primary-nav a, [data-goto-section]")) quiet();
  }, true);

  window.motionNumber = function (el, value, opts) {
    if (!el) return;
    var v = String(value);
    var key = (opts && opts.key) || el.id || null;
    var prev = key != null ? last.get(key) : el.getAttribute("data-mf-v");
    if (key != null) last.set(key, v); else el.setAttribute("data-mf-v", v);
    el.classList.add("mf-num");
    var token = (el.__mfToken = (el.__mfToken || 0) + 1);
    var visible = el.isConnected && el.getClientRects().length > 0;
    if (prev == null || prev === v || reduced() || document.hidden || Date.now() < quietUntil ||
        !visible || !el.animate) {
      el.textContent = v;
      return;
    }
    var up = Number(v) >= Number(prev) || isNaN(Number(v)) || isNaN(Number(prev));
    var from = document.createElement("span"), to = document.createElement("span");
    from.textContent = prev; to.textContent = v;
    from.setAttribute("aria-hidden", "true");
    el.classList.add("mf-rolling");
    el.replaceChildren(from, to);
    var dir = up ? 1 : -1, opt = { duration: 250, easing: EASE, fill: "both" };
    from.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(" + -dir * 55 + "%)", opacity: 0 }], opt);
    var a = to.animate([{ transform: "translateY(" + dir * 55 + "%)", opacity: 0 }, { transform: "translateY(0)", opacity: 1 }], opt);
    var settle = function () {
      if (el.__mfToken !== token) return;
      el.classList.remove("mf-rolling");
      el.textContent = v;
    };
    a.onfinish = settle;
    setTimeout(settle, 350);
  };

  // error shake: a short side-to-side shake on the thing that was refused, so the eye
  // lands on the error. horizontal only, about a third of a second
  window.motionShake = function (el) {
    if (!el || !el.animate || reduced()) return;
    el.animate(
      [{ transform: "translateX(0)" }, { transform: "translateX(-6px)" }, { transform: "translateX(6px)" },
       { transform: "translateX(-4px)" }, { transform: "translateX(3px)" }, { transform: "translateX(0)" }],
      { duration: 320, easing: "ease-out" }
    );
  };

  // count up: the numbers inside `el` run from 0 to their value once, when a figure first
  // appears (the deadline countdown). only bare digit text nodes move; units stay put
  window.motionCountUp = function (el, duration) {
    if (!el || reduced() || document.hidden) return;
    var nodes = [];
    el.childNodes.forEach(function (n) {
      if (n.nodeType === 3 && /^\d+$/.test(n.nodeValue.trim())) nodes.push({ n: n, to: Number(n.nodeValue.trim()) });
    });
    if (!nodes.length) return;
    var ms = duration || 700, start = performance.now();
    var token = (el.__mfCount = (el.__mfCount || 0) + 1);
    nodes.forEach(function (o) { o.n.nodeValue = "0"; });
    (function frame(now) {
      if (el.__mfCount !== token) return;
      var t = Math.min(1, (now - start) / ms), e = 1 - Math.pow(1 - t, 3);
      nodes.forEach(function (o) { if (o.n.isConnected) o.n.nodeValue = String(Math.round(o.to * e)); });
      if (t < 1) requestAnimationFrame(frame);
    })(start);
  };

  // ---------- 3. buttons that expand into their form ----------
  // The form is shown by the app's own code (it removes `hidden`). This only animates that moment:
  // a clip grows from the button's footprint to the full form (~250ms). Cancel and Esc shrink it back.
  function expander(toggleSel, panelSel, cancelSel) {
    var toggle = document.querySelector(toggleSel), panel = document.querySelector(panelSel);
    var cancel = document.querySelector(cancelSel);
    if (!toggle || !panel || panel.dataset.mfExpand) return;
    panel.dataset.mfExpand = "1";
    var fromButton = false, closing = false;

    function clip(from) {
      var p = panel.getBoundingClientRect(), b = toggle.getBoundingClientRect();
      // the button's box, in the panel's coordinates, pinned to the panel's top edge
      var left = Math.max(0, Math.min(p.width, b.left - p.left));
      var right = Math.max(0, Math.min(p.width, p.right - b.right));
      var bottom = Math.max(0, p.height - Math.min(p.height, b.height));
      return from ? "inset(0px " + right + "px " + bottom + "px " + left + "px round 10px)" : "inset(0px 0px 0px 0px round 10px)";
    }
    // keep aria-expanded in step with the form, whoever shows or hides it
    toggle.setAttribute("aria-controls", panel.id);
    function sync() { toggle.setAttribute("aria-expanded", String(!panel.hidden)); }
    sync();
    new MutationObserver(sync).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    toggle.addEventListener("click", function () { fromButton = true; setTimeout(function () { fromButton = false; }, 50); }, true);

    new MutationObserver(function () {
      if (panel.hidden || !fromButton || reduced() || !panel.animate) return;
      fromButton = false;
      panel.animate([{ clipPath: clip(true), opacity: 0.4 }, { clipPath: clip(false), opacity: 1 }],
        { duration: 250, easing: EASE });
    }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });

    function collapse(done) {
      if (closing) return;
      if (reduced() || !panel.animate || panel.hidden) { done(); return; }
      closing = true;
      var a = panel.animate([{ clipPath: clip(false), opacity: 1 }, { clipPath: clip(true), opacity: 0 }],
        { duration: 180, easing: EASE });
      var finished = false;
      var fin = function () { if (finished) return; finished = true; closing = false; done(); };
      a.onfinish = a.oncancel = fin;
      setTimeout(fin, 300); // never leave the form stuck open if the finish event is late
    }
    if (cancel) {
      var bypass = false;
      cancel.addEventListener("click", function (e) {
        if (bypass) return;
        // nothing to animate: let the app close the form itself (a nested cancel.click() from
        // inside this handler is ignored by the browser, which left the form open before)
        if (reduced() || !panel.animate || panel.hidden) return;
        e.stopImmediatePropagation(); e.preventDefault();
        collapse(function () { bypass = true; cancel.click(); bypass = false; });
      }, true);
      panel.addEventListener("keydown", function (e) {
        if (e.key !== "Escape" || e.defaultPrevented || panel.hidden) return;
        e.preventDefault(); e.stopPropagation();
        cancel.click();
        if (toggle.offsetParent) toggle.focus();
      });
    }
  }
  function setUp() {
    expander("#class-join-toggle", "#class-join-form", "#class-join-cancel");
    expander("#ann-new", "#ann-form", "#ann-cancel");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setUp);
  else setUp();
  // classroom.js binds its handlers after load; the observers above don't depend on that
})();
