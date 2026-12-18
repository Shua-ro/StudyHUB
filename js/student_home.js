// student home (#dashboard): the student's homework across their classes.
//   left: one tile per class, then the homework table: overdue or missing, due today, due this week,
//         and (folded away) later work and what's already turned in or graded
//   right: the one piece of homework to do next, and the standing in each class
// the student can't change any of these: deadlines, Missing, late penalties and the standing
// are decided on the server (includes/assignment_rules.php) and come from api/gradebook.php
(function () {
  "use strict";

  var API = "api/gradebook.php?view=student";
  var SOON_HOURS = 48;     // due within this: shown in the warning colour
  var WEEK_DAYS = 7;       // due more than this many days from today: folded under "Later"
  var GRADED_SHOWN = 3;    // most recent grades shown in the table
  var TILE_TONES = 4;      // class tiles cycle through this many colours

  var ICONS = {
    todo: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    turned_in: '<path d="M5 12l5 5 9-10"/>',
    missing: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
    closed: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    graded: '<path d="M4 20h16"/><path d="M6 16l4-11 4 11M7.5 12h5"/><path d="M17 8v6M14 11h6"/>'
  };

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

  function hoursLeft(value) {
    var d = toDate(value);
    return d ? (d - new Date()) / 3600000 : Infinity;
  }

  function num(n) {
    return Number.isInteger(n) ? String(n) : Number(n).toFixed(1);
  }

  // "Today, 6:14 PM", "Tomorrow, 6:14 PM", "Tue, Dec 15" (with the time when asked)
  function dayText(value, withTime) {
    var d = toDate(value);
    if (!d || isNaN(d)) return "No deadline";
    var now = new Date();
    var days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) -
      new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    var day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday"
      : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    var clock = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return withTime || Math.abs(days) <= 1 ? day + ", " + clock : day;
  }

  function lower(text) {
    return /^(Today|Tomorrow|Yesterday)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
  }

  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' +
      ICONS[name] + "</svg>";
  }

  // what the late rule means for this piece of work, in a few words
  function lateRule(w) {
    if (w.late_policy === "reject") return "Late work isn't accepted.";
    if (w.late_policy === "penalty" && w.late_penalty_pct > 0) return "Late work loses " + w.late_penalty_pct + "% per day.";
    return "Late work is accepted.";
  }

  // ---- homework rows ----

  // whole calendar days from today to the deadline (0 = today, negative = already past, Infinity = no deadline)
  function daysAway(value) {
    var d = toDate(value);
    if (!d || isNaN(d)) return Infinity;
    var now = new Date();
    return Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) -
      new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  }

  function collect(classes) {
    var missingOpen = [], missingClosed = [], overdue = [], today = [], week = [], later = [], turnedIn = [], graded = [];
    classes.forEach(function (c) {
      c.missing.forEach(function (w) { (w.can_submit ? missingOpen : missingClosed).push(w); });
      c.due_soon.forEach(function (w) {
        var days = daysAway(w.due_at);
        // a deadline that just passed but hasn't been marked Missing yet still belongs with the overdue work
        (hoursLeft(w.due_at) < 0 ? overdue : days <= 0 ? today : days <= WEEK_DAYS ? week : later).push(w);
      });
      (c.turned_in || []).forEach(function (w) { turnedIn.push(w); });
      c.returned.forEach(function (w) { graded.push(w); });
    });
    var byDue = function (a, b) { return String(a.due_at || "9999").localeCompare(String(b.due_at || "9999")); };
    missingOpen.sort(byDue); missingClosed.sort(byDue); overdue.sort(byDue); today.sort(byDue); week.sort(byDue); later.sort(byDue);
    turnedIn.sort(function (a, b) { return String(b.submitted_at).localeCompare(String(a.submitted_at)); });
    graded.sort(function (a, b) { return String(b.graded_at).localeCompare(String(a.graded_at)); });
    return { missingOpen: missingOpen, missingClosed: missingClosed, overdue: overdue, today: today, week: week,
      later: later, turnedIn: turnedIn, graded: graded.slice(0, GRADED_SHOWN) };
  }

  function row(w, kind) {
    var status, due, dueClass = "";
    if (kind === "missing") {
      status = "Missing";
      due = "Was due " + lower(dayText(w.due_at));
      dueClass = " is-missing";
    } else if (kind === "closed") {
      status = "Missing, closed";
      due = "Was due " + lower(dayText(w.due_at));
    } else if (kind === "todo") {
      status = "To do";
      due = dayText(w.due_at, true);
      if (hoursLeft(w.due_at) < 0) dueClass = " is-missing";
      else if (hoursLeft(w.due_at) < SOON_HOURS) dueClass = " is-soon";
    } else if (kind === "turned_in") {
      status = w.is_late ? "Turned in late" : "Turned in";
      due = "Turned in " + lower(dayText(w.submitted_at));
    } else {
      status = num(w.score) + "/" + num(w.max_score);
      due = w.correction ? "Grade corrected"
        : w.penalty_pct > 0 ? "After " + num(w.penalty_pct) + "% late penalty"
        : "Graded " + lower(dayText(w.graded_at));
    }
    return (
      "<tr>" +
      '<td class="sh-hw-title"><button type="button" class="sh-hw-open" data-sh-open data-sh-class="' + esc(w.classroom_id) + '">' +
      esc(w.title) + "</button>" +
      '<span class="sh-hw-class">' + esc(w.class_title) + "</span></td>" +
      '<td class="sh-hw-status"><span class="sh-status sh-status--' + kind + '">' + icon(kind) + esc(status) + "</span></td>" +
      '<td class="sh-hw-due' + dueClass + '">' + esc(due) + "</td>" +
      "</tr>"
    );
  }

  var HEAD = '<thead><tr><th scope="col">Homework</th><th scope="col">Status</th>' +
    '<th scope="col" class="sh-hw-due">Due</th></tr></thead>';

  function table(rows) {
    return '<table class="sh-hw">' + HEAD + "<tbody>" + rows.join("") + "</tbody></table>";
  }

  // one table so the columns line up, with a heading row for each group that has work in it
  function groupBody(title, items, tone) {
    return '<tbody><tr class="sh-hw-group' + (tone ? " is-" + tone : "") + '"><th scope="colgroup" colspan="3">' + esc(title) +
      ' <span class="sh-hw-count">' + items.length + "</span></th></tr>" + items.join("") + "</tbody>";
  }

  function homework(h) {
    var overdue = h.missingOpen.map(function (w) { return row(w, "missing"); })
      .concat(h.overdue.map(function (w) { return row(w, "todo"); }))
      .concat(h.missingClosed.map(function (w) { return row(w, "closed"); }));
    var today = h.today.map(function (w) { return row(w, "todo"); });
    var week = h.week.map(function (w) { return row(w, "todo"); });
    var done = h.turnedIn.map(function (w) { return row(w, "turned_in"); })
      .concat(h.graded.map(function (w) { return row(w, "graded"); }));
    var html = "";
    if (overdue.length || today.length || week.length) {
      html = '<table class="sh-hw">' + HEAD +
        (overdue.length ? groupBody("Overdue / Missing", overdue, "overdue") : "") +
        (today.length ? groupBody("Due today", today) : "") +
        (week.length ? groupBody("Due this week", week) : "") + "</table>";
    } else if (h.later.length || done.length) {
      html = '<p class="sh-hw-empty">Nothing is due in the next ' + WEEK_DAYS + " days.</p>";
    } else {
      html = '<p class="sh-hw-empty">No homework right now. New work from your teachers shows up here.</p>';
    }
    if (h.later.length) {
      html += '<details class="sh-later"><summary>Later (' + h.later.length + ")</summary>" +
        table(h.later.map(function (w) { return row(w, "todo"); })) + "</details>";
    }
    if (done.length) {
      html += '<details class="sh-later"><summary>Turned in and graded (' + done.length + ")</summary>" + table(done) + "</details>";
    }
    return html;
  }

  // ---- the one thing to do next: missing work that's still accepted, else the next deadline ----

  function nextUp(h) {
    var box = $("sh-next");
    box.hidden = false;
    var w = h.missingOpen[0];
    var missing = !!w;
    if (!w) w = h.overdue.concat(h.today, h.week, h.later).filter(function (x) { return x.can_submit; })[0];
    box.classList.toggle("is-missing", missing);
    box.classList.toggle("is-done", !w);
    if (!w) {
      box.innerHTML = '<span class="sh-next-tag">All caught up</span>' +
        "<h3>Nothing to turn in right now</h3>" +
        "<p>New homework from your teachers shows up here.</p>";
      return;
    }
    var detail = missing
      ? "It was due " + lower(dayText(w.due_at)) + ". You can still turn it in." +
        (w.late_policy === "penalty" && w.late_penalty_pct > 0 ? " It loses " + w.late_penalty_pct + "% for each day late." : "")
      : "Due " + lower(dayText(w.due_at, true)) + ". " + lateRule(w);
    box.innerHTML =
      '<span class="sh-next-tag">' + (missing ? "Missing" : "Next up") + "</span>" +
      "<h3>" + esc(w.title) + "</h3>" +
      "<p>" + esc(w.class_title) + ". " + esc(detail) + "</p>" +
      '<button type="button" class="sh-next-btn" data-sh-turn-in="' + esc(w.task_id) + '" data-sh-class="' + esc(w.classroom_id) + '">' +
      (missing ? "Turn in late" : "Turn in") + "</button>";
  }

  // ---- class tiles and standing ----

  function tile(c, i) {
    var parts = [];
    if (c.missing.length) parts.push(c.missing.length + " missing");
    if (c.due_soon.length) parts.push(c.due_soon.length + " to do");
    return (
      '<button type="button" class="sh-tile sh-tile--' + (i % TILE_TONES) + '" data-sh-open data-sh-class="' + esc(c.id) + '">' +
      (c.subject ? '<span class="sh-tile-code">' + esc(c.subject) + "</span>" : "") +
      '<strong class="sh-tile-name">' + esc(c.title) + "</strong>" +
      '<span class="sh-tile-meta">' + esc(parts.length ? parts.join(", ") : "All caught up") +
      (c.teacher_name ? ". " + esc(c.teacher_name) : "") + "</span>" +
      "</button>"
    );
  }

  function standing(classes) {
    var anyRisk = false;
    var bars = classes.map(function (c) {
      var avg = c.standing.average;
      var risk = c.at_risk.length > 0;
      anyRisk = anyRisk || risk;
      var college = c.standing.college || c.college || "";
      var sofar = c.standing.mode === "weighted" && c.standing.partial && avg != null ? " so far" : "";
      var value = avg == null ? "No grades yet" : esc(avg) + "%" + (college ? " · " + esc(college) : "") + sofar + (risk ? ", at risk" : "");
      return (
        '<div class="sh-bar-row' + (risk ? " is-risk" : "") + '"' + (risk ? ' title="' + esc(c.at_risk.join(". ")) + '"' : "") + ">" +
        '<div class="sh-bar-label"><span>' + esc(c.title) + "</span><span>" + value + "</span></div>" +
        '<div class="sh-bar" aria-hidden="true"><i style="width:' + Math.max(0, Math.min(100, avg || 0)) + '%"></i></div>' +
        "</div>"
      );
    }).join("");
    var note = anyRisk
      ? "At risk means 2 or more missing, or an average below 75%. Turn in missing work your teacher still accepts, or talk to your teacher."
      : classes.some(function (c) { return c.standing.average != null; })
        ? "Your average counts graded work, and missing work as 0."
        : "Your average shows here once your teachers return grades.";
    return bars + '<p class="sh-note">' + esc(note) + "</p>";
  }

  function render(data) {
    var classes = data.classes;
    var has = classes.length > 0;
    $("sh-homework-head").hidden = !has;
    $("sh-standing-head").hidden = !has;
    $("sh-standing").hidden = !has;
    if (!has) {
      $("sh-next").hidden = true;
      $("sh-homework").innerHTML = "";
      $("sh-tiles").innerHTML =
        '<section class="content-card sh-join"><h3>Join your first class</h3>' +
        '<p class="section-note">Ask your teacher for the class code, then join on the Classroom page. ' +
        "Your homework, deadlines and grades will show up here.</p>" +
        '<button type="button" class="btn btn-primary" data-sh-open>Join a class</button></section>';
      return;
    }
    var h = collect(classes);
    $("sh-tiles").innerHTML = classes.map(tile).join("");
    $("sh-homework").innerHTML = homework(h);
    $("sh-standing").innerHTML = standing(classes);
    nextUp(h);
  }

  function load() {
    var box = $("student-home");
    if (!box) return;
    fetch(API, { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        box.removeAttribute("aria-busy");
        if (!data || !data.ok) throw new Error((data && data.message) || "Couldn't load your homework.");
        render(data);
      })
      .catch(function (err) {
        box.removeAttribute("aria-busy");
        $("sh-homework").innerHTML = '<p class="form-message is-error" role="alert">' + esc(err.message) +
          " Refresh the page to try again.</p>";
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

  // work turned in from Classroom: Today shows it as turned in the next time it's opened
  // (and straight away if it's open)
  window.addEventListener("studyhub:class-task-submitted", function () {
    load();
  });

  document.addEventListener("section:shown", function (e) {
    if (e.detail === "dashboard") load();
  });

  document.addEventListener("DOMContentLoaded", function () {
    var section = $("dashboard");
    if (section && !section.hidden) load();
  });
})();
