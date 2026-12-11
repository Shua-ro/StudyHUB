// student home (#dashboard): where each class stands for this student.
//   per class: standing, at-risk warning, Due soon / Missing / Returned
// the student can't change any of these: deadlines, Missing, late penalties and the standing
// are decided on the server (includes/assignment_rules.php) and come from api/gradebook.php
(function () {
  "use strict";

  var API = "api/gradebook.php?view=student";

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function toDate(value) {
    return value ? new Date(String(value).replace(" ", "T")) : null;
  }

  function when(value) {
    var d = toDate(value);
    if (!d || isNaN(d)) return "No deadline";
    return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) + ", " +
      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function hoursLeft(value) {
    var d = toDate(value);
    return d ? (d - new Date()) / 3600000 : Infinity;
  }

  function num(n) {
    return Number.isInteger(n) ? String(n) : Number(n).toFixed(1);
  }

  function emptyLine(text) {
    return '<p class="sh-empty">' + esc(text) + "</p>";
  }

  function dueItem(w) {
    var h = hoursLeft(w.due_at);
    var soon = h < 48;
    var left = h < 1 ? "less than an hour left" : h < 48 ? Math.round(h) + " h left" : "";
    return (
      '<li class="sh-item">' +
      '<div class="sh-item-main"><strong>' + esc(w.title) + "</strong>" +
      '<span class="section-note">' + esc(when(w.due_at)) + (w.late_policy === "reject" ? " · no late work" : "") + "</span></div>" +
      (left ? '<span class="sh-when' + (soon ? " sh-when--soon" : "") + '">' + esc(left) + "</span>" : "") +
      "</li>"
    );
  }

  function missingItem(w) {
    return (
      '<li class="sh-item">' +
      '<div class="sh-item-main"><strong>' + esc(w.title) + "</strong>" +
      '<span class="section-note">Was due ' + esc(when(w.due_at)) + "</span></div>" +
      '<span class="sh-when">' + (w.can_submit ? "Late work still accepted" : "Closed · counts as 0") + "</span>" +
      "</li>"
    );
  }

  function returnedItem(w) {
    var pct = w.max_score ? Math.round((w.score / w.max_score) * 100) : 0;
    return (
      '<li class="sh-item">' +
      '<div class="sh-item-main"><strong>' + esc(w.title) + "</strong>" +
      '<span class="section-note">' +
      (w.penalty_pct > 0 ? esc(num(w.raw_score)) + " − " + esc(num(w.penalty_pct)) + "% late penalty" : "On time") +
      (w.feedback ? " · “" + esc(w.feedback) + "”" : "") + "</span></div>" +
      '<span class="sh-score">' + esc(num(w.score)) + "/" + esc(num(w.max_score)) + " (" + pct + "%)</span>" +
      "</li>"
    );
  }

  function column(title, cls, items, render, emptyText) {
    return (
      '<div class="sh-col ' + cls + '"><h4>' + esc(title) + (items.length ? " · " + items.length : "") + "</h4>" +
      (items.length ? '<ul class="sh-list">' + items.map(render).join("") + "</ul>" : emptyLine(emptyText)) +
      "</div>"
    );
  }

  function classCard(c) {
    var s = c.standing;
    var meta = [c.subject, c.section, c.teacher_name].filter(Boolean).map(esc).join(" · ");
    return (
      '<section class="content-card sh-class" aria-labelledby="sh-class-' + c.id + '">' +
      '<div class="sh-class-head">' +
      '<div><h3 id="sh-class-' + c.id + '">' + esc(c.title) + "</h3>" +
      (meta ? '<p class="section-note">' + meta + "</p>" : "") + "</div>" +
      '<div class="sh-standing"><strong>' + (s.average == null ? "—" : esc(s.average) + "%") + "</strong>" +
      "<span>" + (s.average == null ? "No grades yet" : "Your standing") + "</span></div>" +
      "</div>" +
      (c.at_risk.length
        ? '<p class="sh-risk" role="status"><strong>You are at risk in this class:</strong> ' + esc(c.at_risk.join(" · ")) +
          ". Turn in missing work your teacher still accepts, or talk to your teacher.</p>"
        : "") +
      '<div class="sh-columns">' +
      column("Due soon", "sh-col--due", c.due_soon, dueItem, "Nothing due. You're caught up.") +
      column("Missing", "sh-col--missing", c.missing, missingItem, "Nothing missing.") +
      column("Returned", "sh-col--returned", c.returned, returnedItem, "No graded work yet.") +
      "</div>" +
      '<div class="sh-open"><button type="button" class="btn" data-sh-open>Open Classroom to turn in work</button></div>' +
      "</section>"
    );
  }

  function render(data) {
    $("sh-due-count").textContent = String(data.totals.due_soon);
    $("sh-missing-count").textContent = String(data.totals.missing);
    $("sh-returned-count").textContent = String(data.totals.returned);
    $("sh-classes").innerHTML = data.classes.length
      ? data.classes.map(classCard).join("")
      : '<section class="content-card"><h3>You are not in a class yet</h3>' +
        '<p class="section-note">Ask your teacher for the class code, then join on the Classroom page. ' +
        "Your assignments, deadlines and grades will show up here.</p>" +
        '<button type="button" class="btn btn-primary" data-sh-open>Join a class</button></section>';
  }

  function load() {
    var box = $("student-home");
    if (!box) return;
    fetch(API, { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        box.removeAttribute("aria-busy");
        if (!data || !data.ok) throw new Error((data && data.message) || "Could not load your classes.");
        render(data);
      })
      .catch(function (err) {
        box.removeAttribute("aria-busy");
        $("sh-classes").innerHTML = '<p class="form-message is-error" role="alert">' + esc(err.message) + "</p>";
      });
  }

  document.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-sh-open]");
    if (!btn) return;
    var link = document.querySelector('.primary-nav a[href="#student-classroom"]');
    if (link) link.click();
  });

  document.addEventListener("section:shown", function (e) {
    if (e.detail === "dashboard") load();
  });

  document.addEventListener("DOMContentLoaded", function () {
    var section = $("dashboard");
    if (section && !section.hidden) load();
  });
})();
