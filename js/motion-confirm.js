// Pulse to confirm + expand the same element.
// window.motionPulse(el)                      one ring over el, call only on success
// window.motionExpand(fromEl, updateFn, sel)  fromEl grows into the element matching sel
(function () {
  "use strict";

  function reduced() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  window.motionPulse = function (el) {
    if (!el || reduced() || !el.getBoundingClientRect) return;
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var ring = document.createElement("span");
    ring.className = "mx-pulse-ring";
    ring.setAttribute("aria-hidden", "true");
    ring.style.left = r.left + "px";
    ring.style.top = r.top + "px";
    ring.style.width = r.width + "px";
    ring.style.height = r.height + "px";
    ring.style.borderRadius = getComputedStyle(el).borderRadius;
    document.body.appendChild(ring);
    var done = function () { if (ring.parentNode) ring.parentNode.removeChild(ring); };
    ring.addEventListener("animationend", done);
    setTimeout(done, 800);
  };

  var NAME = "mx-class";

  window.motionExpand = function (fromEl, updateFn, targetSelector) {
    if (typeof document.startViewTransition !== "function" || reduced() || !fromEl || !targetSelector) {
      return updateFn();
    }
    var target = null;
    fromEl.style.viewTransitionName = NAME;
    var vt;
    try {
      vt = document.startViewTransition(function () {
        fromEl.style.viewTransitionName = "";
        updateFn();
        target = document.querySelector(targetSelector);
        if (target) target.style.viewTransitionName = NAME;
      });
    } catch (e) {
      fromEl.style.viewTransitionName = "";
      return updateFn();
    }
    var cleanup = function () {
      fromEl.style.viewTransitionName = "";
      if (target) target.style.viewTransitionName = "";
    };
    vt.finished.then(cleanup, cleanup);
  };
})();
