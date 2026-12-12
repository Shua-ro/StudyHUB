// student home (#dashboard): where each class stands for this student.
//   per class: standing, at-risk warning, one to-do list (missing first, then due soon), latest grade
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

  // "today 6:14 PM", "tomorrow 6:14 PM", "Tue, Dec 15, 10:14 PM"
  function dueText(value) {
    var d = toDate(value);
    if (!d || isNaN(d)) return "no deadline";
    var time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    var today = new Date();
    var days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) -
      new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
    if (days === 0) return "today " + time;
    if (days === 1) return "tomorrow " + time;
    if (days === -1) return "yesterday " + time;
    return when(value);
  }

  function turnInButton(w, label) {
    return '<button type="button" class="btn tc-btn-sm sh-turn-in" data-sh-turn-in="' + esc(w.task_id) +
      '" data-sh-class="' + esc(w.classroom_id) + '" aria-label="' + esc(label + ": " + w.title) + '">' +
      esc(label) + "</button>";
  }

  // one to-do row: the title, one line of what it means, and its action
  function todo(w, isMissing) {
    var parts;
    var action = "";
    if (isMissing) {
      parts = ["Was due " + dueText(w.due_at)];
      if (!w.can_submit) parts.push("closed, counts as 0");
      else if (w.late_policy === "penalty" && w.late_penalty_pct > 0) parts.push("late: −" + w.late_penalty_pct + "% per day");
      else parts.push("late work accepted");
      if (w.can_submit) action = turnInButton(w, "Turn in late");
    } else {
      var h = hoursLeft(w.due_at);
      parts = ["Due " + dueText(w.due_at)];
      if (h < 48) parts.push(h < 1 ? "under an hour left" : Math.round(h) + " h left");
      if (w.late_policy === "reject") parts.push("no late work");
      action = turnInButton(w, "Turn in");
    }
    var soon = !isMissing && hoursLeft(w.due_at) < 48;
    return (
      '<li class="sh-item' + (isMissing ? " sh-item--missing" : "") + '">' +
      '<div class="sh-item-main"><strong>' + esc(w.title) +
      (isMissing ? ' <span class="sh-tag">Missing</span>' : "") + "</strong>" +
      '<span class="section-note' + (soon ? " sh-soon" : "") + '">' + esc(parts.join(" · ")) + "</span></div>" +
      action + "</li>"
    );
  }

  function classCard(c) {
    var s = c.standing;
    var meta = [c.subject, c.section, c.teacher_name].filter(Boolean).map(esc).join(" · ");
    // what to do: missing work first (it costs points every day), then what is due soon
    var items = c.missing.map(function (w) { return todo(w, true); })
      .concat(c.due_soon.map(function (w) { return todo(w, false); }));
    var latest = c.returned[0];
    var latestPct = latest && latest.max_score ? Math.round((latest.score / latest.max_score) * 100) : 0;
    return (
      '<section class="content-card sh-class" aria-labelledby="sh-class-' + c.id + '">' +
      '<div class="sh-class-head">' +
      '<div><h3 id="sh-class-' + c.id + '">' + esc(c.title) + "</h3>" +
      (meta ? '<p class="section-note">' + meta + "</p>" : "") + "</div>" +
      (s.average == null
        ? '<p class="sh-standing sh-standing--none">No grades yet</p>'
        : '<div class="sh-standing"><strong>' + esc(s.average) + "%</strong><span>Your standing</span></div>") +
      "</div>" +
      (c.at_risk.length
        ? '<p class="sh-risk" role="status"><strong>You are at risk in this class:</strong> ' + esc(c.at_risk.join(" · ")) +
          ". Turn in missing work your teacher still accepts, or talk to your teacher.</p>"
        : "") +
      (items.length
        ? '<ul class="sh-list sh-todo">' + items.join("") + "</ul>"
        : '<p class="sh-caught-up">All caught up. Nothing due or missing.</p>') +
      '<div class="sh-foot">' +
      (latest
        ? '<p class="sh-latest">Latest grade: <strong>' + esc(latest.title) + "</strong> · " +
          esc(num(latest.score)) + "/" + esc(num(latest.max_score)) + " (" + latestPct + "%)" +
          (latest.correction
            ? " · corrected from " + esc(num(latest.correction.original_score)) + ": " + esc(latest.correction.reason)
            : latest.penalty_pct > 0 ? " after a " + esc(num(latest.penalty_pct)) + "% late penalty" : "") + "</p>"
        : '<p class="sh-latest">No grades returned yet.</p>') +
      '<button type="button" class="sh-open-link" data-sh-open data-sh-class="' + esc(c.id) + '">Open in Classroom</button>' +
      "</div></section>"
    );
  }

  // a count is coloured only when it is worth attention: red for missing work, green for grades back
  function setStat(id, value, tone) {
    var el = $(id);
    el.textContent = String(value);
    el.parentNode.classList.toggle("sh-stat--" + tone, value > 0);
    el.parentNode.classList.toggle("sh-stat--zero", value === 0);
  }

  function render(data) {
    setStat("sh-due-count", data.totals.due_soon, "due");
    setStat("sh-missing-count", data.totals.missing, "danger");
    setStat("sh-returned-count", data.totals.returned, "brand");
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

  function openClassroom(classId) {
    var link = document.querySelector('.primary-nav a[href="#student-classroom"]');
    if (link) link.click();
    if (classId && window.showClassroomClass) window.showClassroomClass(classId);
  }

  // Turn in: open Classroom on that class and open the task's own submit dialog.
  // the class's task list may still be loading, so wait for its button (up to ~4 s)
  function openTurnIn(classId, taskId) {
    openClassroom(classId);
    var tries = 0;
    (function find() {
      var target = document.querySelector('#student-classroom [data-submit-ctask="' + taskId + '"]');
      if (target) {
        target.scrollIntoView({ block: "center" });
        target.click();
      } else if (++tries < 40) {
        if (tries === 10 && window.showClassroomClass) window.showClassroomClass(classId);
        setTimeout(find, 100);
      }
    })();
  }

  document.addEventListener("click", function (e) {
    var turnIn = e.target.closest("[data-sh-turn-in]");
    if (turnIn) return openTurnIn(turnIn.getAttribute("data-sh-class"), turnIn.getAttribute("data-sh-turn-in"));
    var btn = e.target.closest("[data-sh-open]");
    if (btn) openClassroom(btn.getAttribute("data-sh-class"));
  });

  document.addEventListener("section:shown", function (e) {
    if (e.detail === "dashboard") load();
  });

  document.addEventListener("DOMContentLoaded", function () {
    var section = $("dashboard");
    if (section && !section.hidden) load();
  });
})();
