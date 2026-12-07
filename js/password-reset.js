// forgot password on the login page. the URL hash picks the view: (none)/#login, #forgot, #pickup.
// the pickup code is kept in this browser so coming back on the same device needs no typing.
// server side: api/password_reset.php
(() => {
  const views = document.querySelectorAll("[data-auth-view]");
  if (!views.length) return;

  const SAVED_KEY = "studyhub.resetPickup";
  const $ = (sel) => document.querySelector(sel);

  function saved() {
    try {
      return JSON.parse(localStorage.getItem(SAVED_KEY) || "null");
    } catch {
      return null;
    }
  }

  function show(box, text, type = "error") {
    box.textContent = text;
    box.hidden = !text;
    box.classList.toggle("is-info", type === "info");
  }

  async function post(body) {
    try {
      const res = await fetch("api/password_reset.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const out = await res.json().catch(() => ({}));
      return res.ok ? out : { error: out.error || "Something went wrong. Please try again.", field: out.field };
    } catch {
      return { error: "Cannot reach the server. Is Apache/MySQL running?" };
    }
  }

  const when = (value) =>
    new Date(String(value).replace(" ", "T")).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });

  // views

  function route() {
    const name = { "#forgot": "forgot", "#pickup": "pickup" }[location.hash] ?? "login";
    views.forEach((view) => {
      view.hidden = view.dataset.authView !== name;
    });
    if (name === "forgot") openForgot();
    if (name === "pickup") openPickup();
    // move focus to the new heading so screen readers hear the change (not on first load)
    if (routed) document.querySelector(`[data-auth-view="${name}"] h1`)?.focus();
    routed = true;
  }
  let routed = false;

  function openForgot() {
    const email = $("#username").value.trim();
    if (email && !$("#forgot-email").value) $("#forgot-email").value = email;
  }

  function openPickup() {
    const keep = saved();
    if (keep && !$("#pickup-email").value) $("#pickup-email").value = keep.email;
    if (keep && !$("#pickup-code").value) $("#pickup-code").value = keep.code;
    $("#pickup-password-form").hidden = true;
    $("#pickup-form").hidden = false;
    show($("#pickup-message"), "");
  }

  // step 1: ask

  $("#forgot-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const box = $("#forgot-message");
    show(box, "");
    const email = $("#forgot-email").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return show(box, "Enter the email you sign in with.");

    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    const out = await post({ action: "request", email, note: $("#forgot-note").value });
    button.disabled = false;
    if (out.error) return show(box, out.error);

    localStorage.setItem(SAVED_KEY, JSON.stringify({ email, code: out.code }));
    $("#pickup-email").value = email;
    $("#pickup-code").value = out.code;
    $("#forgot-code").textContent = out.code;
    $("#forgot-form").hidden = true;
    $("#forgot-done").hidden = false;
    $("#forgot-copy").focus();
  });

  $("#forgot-copy").addEventListener("click", async () => {
    const button = $("#forgot-copy");
    try {
      await navigator.clipboard.writeText($("#forgot-code").textContent);
      button.textContent = "Copied";
    } catch {
      // clipboard blocked: select it so they can copy by hand
      getSelection().selectAllChildren($("#forgot-code"));
      button.textContent = "Selected";
    }
    setTimeout(() => (button.textContent = "Copy"), 2000);
  });

  // step 2: check, then set a password

  const STATE_TEXT = {
    pending: (r) =>
      `Still waiting for an administrator (asked ${when(r.requestedAt)}). Check back later. Ask your teacher or an administrator to look at it if it's urgent.`,
    declined: (r) => `An administrator declined this request.${r.reason ? ` Reason: ${r.reason}` : ""}`,
    used: () => "This code was already used to set a new password. Log in with that password, or ask again.",
    replaced: () => "You asked again after this, so this code no longer works. Use the newest code you got.",
    expired: () => "This request expired. Ask again to get a new code.",
    blocked: () => "This account can't sign in right now. Contact an administrator.",
  };

  $("#pickup-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const box = $("#pickup-message");
    show(box, "");
    const email = $("#pickup-email").value.trim().toLowerCase();
    const code = $("#pickup-code").value.trim();
    if (!email || !code) return show(box, "Enter your email and pickup code.");

    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    const out = await post({ action: "check", email, code });
    button.disabled = false;
    if (out.error) return show(box, out.error);

    if (out.state === "approved") {
      show(box, `Approved. Choose a new password before ${when(out.expiresAt)}.`, "info");
      $("#pickup-form").hidden = true;
      $("#pickup-password-form").hidden = false;
      $("#pickup-password").focus();
      return;
    }
    show(box, (STATE_TEXT[out.state] ?? (() => "This code can't be used."))(out), out.state === "pending" ? "info" : "error");
  });

  $("#pickup-password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const box = $("#pickup-message");
    const password = $("#pickup-password").value;
    if (password.length < 8) return show(box, "Your new password must be at least 8 characters.");
    if (password !== $("#pickup-confirm").value) return show(box, "The passwords don't match.");

    const email = $("#pickup-email").value.trim().toLowerCase();
    const button = event.target.querySelector('button[type="submit"]');
    button.disabled = true;
    const out = await post({ action: "complete", email, code: $("#pickup-code").value.trim(), password });
    button.disabled = false;
    if (out.error) return show(box, out.error);
    if (out.state) return show(box, (STATE_TEXT[out.state] ?? (() => "This code can't be used."))(out));

    localStorage.removeItem(SAVED_KEY);
    event.target.reset();
    $("#pickup-code").value = "";
    $("#username").value = email;
    location.hash = "#login";
    show($("#auth-message"), out.message, "info");
    $("#password").focus();
  });

  addEventListener("hashchange", route);
  route();
})();
