// StudyHub micro-interaction: crossfade icons with blur (used for copy class code -> check).
// Under prefers-reduced-motion it is an instant swap.
(function () {
  "use strict";

  var mq = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  function reduced() { return !!(mq && mq.matches); }

  // container holds only the icon. the old node blurs/shrinks out on top,
  // the new one fades in sharp in flow.
  function motionSwapIcon(container, newHtml) {
    if (!container) return;
    container.classList.add("mi-swap");
    container.querySelectorAll(":scope > .mi-old").forEach(function (n) { n.remove(); });
    var old = container.querySelector(":scope > .mi-new, :scope > :first-child");
    var tpl = document.createElement("template");
    tpl.innerHTML = String(newHtml).trim();
    var fresh = tpl.content.firstElementChild;
    if (!fresh) { var s = document.createElement("span"); s.append(tpl.content); fresh = s; }
    if (reduced() || !old) { container.replaceChildren(fresh); return; }
    old.classList.remove("mi-new");
    old.style.left = old.offsetLeft + "px";
    old.style.top = old.offsetTop + "px";
    old.style.width = old.offsetWidth + "px";
    old.style.height = old.offsetHeight + "px";
    old.classList.add("mi-old");
    old.setAttribute("aria-hidden", "true");
    fresh.classList.add("mi-new");
    container.appendChild(fresh);
    setTimeout(function () { old.remove(); }, 220);
  }
  window.motionSwapIcon = motionSwapIcon;

  function sym(name) { return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '" /></svg>'; }

  // wrap the first icon of a button in a swap container (once)
  function iconHost(btn) {
    var host = btn.querySelector(":scope > .mi-swap");
    if (host) return host;
    var svg = btn.querySelector(":scope > svg");
    if (!svg) return null;
    host = document.createElement("span");
    svg.replaceWith(host);
    host.appendChild(svg);
    host.classList.add("mi-swap");
    return host;
  }

  // Copy class code: copy -> check, back after the label reverts (1.6s)
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-tc-copy]");
    if (!btn || btn.dataset.miBusy) return;
    if (!(navigator.clipboard && window.isSecureContext)) return; // app shows a toast instead
    var host = iconHost(btn);
    if (!host) return;
    btn.dataset.miBusy = "1";
    var original = host.innerHTML, failed = false;
    setTimeout(function () {
      var lbl = btn.querySelector("span:not(.mi-swap)");
      if (lbl && lbl.textContent !== "Copied") { failed = true; delete btn.dataset.miBusy; return; } // copy failed: no check
      motionSwapIcon(host, sym("check"));
    }, 150);
    setTimeout(function () {
      if (failed) return;
      motionSwapIcon(host, original);
      delete btn.dataset.miBusy;
    }, 1600);
  });
})();
