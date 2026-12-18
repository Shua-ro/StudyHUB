/* UX laws helper (Doherty threshold). Any button that starts a write request
   (POST/PUT/PATCH/DELETE) is marked busy right away, so a second click or Enter
   can't send it twice. The spinner only shows if the wait passes ~100 ms, so quick
   saves don't flicker. It skips buttons the page already disables itself.
   Load before js/app.js. Styles: css/ux-laws.css */
(function () {
  "use strict";

  var SPIN_AFTER = 100;    // ms before the spinner shows (feels instant under this)
  var SPIN_MIN = 300;      // once shown, keep it at least this long so it doesn't blink
  var FAILSAFE = 30000;    // never leave a button stuck if a request hangs
  var CLICK_WINDOW = 500;  // a request counts as "from the click" if it starts this soon after

  var trigger = null;
  var triggerAt = 0;

  function remember(el) {
    if (!el || !el.closest) return;
    var b = el.closest("button, input[type=submit], input[type=button], [role=button]");
    if (b) { trigger = b; triggerAt = performance.now(); }
  }

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-ux-hold]");
    if (b) { e.preventDefault(); e.stopImmediatePropagation(); return; }   // already working
    remember(e.target);
  }, true);

  document.addEventListener("submit", function (e) {
    if (e.target.hasAttribute && e.target.hasAttribute("data-ux-hold")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.submitter) remember(e.submitter);
  }, true);

  function hold(btn) {
    var form = btn.form || null;
    var shown = 0;
    var spin = setTimeout(function () {
      shown = performance.now();
      btn.setAttribute("data-ux-busy", (btn.textContent || "").trim() ? "text" : "icon");
    }, SPIN_AFTER);
    btn.setAttribute("aria-busy", "true");
    btn.setAttribute("data-ux-hold", "");
    if (form) form.setAttribute("data-ux-hold", "");

    var released = false;
    function release() {
      if (released) return;
      released = true;
      clearTimeout(spin);
      clearTimeout(guard);
      var wait = shown ? Math.max(0, SPIN_MIN - (performance.now() - shown)) : 0;
      setTimeout(function () {
        btn.removeAttribute("aria-busy");
        btn.removeAttribute("data-ux-hold");
        btn.removeAttribute("data-ux-busy");
        if (form) form.removeAttribute("data-ux-hold");
      }, wait);
    }
    var guard = setTimeout(release, FAILSAFE);
    return release;
  }

  var nativeFetch = window.fetch;
  if (typeof nativeFetch !== "function") return;

  window.fetch = function (input, init) {
    var promise = nativeFetch.apply(this, arguments);
    var method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    var btn = trigger;
    if (method === "GET" || method === "HEAD" || !btn) return promise;
    if (performance.now() - triggerAt > CLICK_WINDOW) return promise;
    trigger = null;   // one click, one held button
    if (!btn.isConnected || btn.disabled || btn.hasAttribute("data-ux-hold")) return promise;
    var release = hold(btn);
    promise.then(release, release);
    return promise;
  };
})();

// Log tabs: the markup has role=tab but no panel. The log table is the one panel for both tabs,
// so point both tabs at it and keep its label on whichever tab is selected.
(function () {
  "use strict";
  function setUp() {
    var tabs = document.querySelector("#logs .log-tabs");
    var panel = document.querySelector("#logs .table-wrapper");
    if (!tabs || !panel) return;
    panel.id = panel.id || "logs-panel";
    panel.setAttribute("role", "tabpanel");
    function sync() {
      var sel = tabs.querySelector('[role="tab"][aria-selected="true"]');
      tabs.querySelectorAll('[role="tab"]').forEach(function (t) { t.setAttribute("aria-controls", panel.id); });
      if (sel && sel.id) panel.setAttribute("aria-labelledby", sel.id);
    }
    sync();
    new MutationObserver(sync).observe(tabs, { attributes: true, attributeFilter: ["aria-selected"], subtree: true });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", setUp);
  else setUp();
})();
