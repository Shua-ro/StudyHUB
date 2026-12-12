// teacher home (#teacher-dashboard): what the classes need from the teacher today.
//   Needs grading      work students turned in, oldest first
//   Students at risk   flagged by the rules on the server (2+ missing or average below passing)
//   Upcoming deadlines open assignments and how many have turned in so far
// everything comes from api/gradebook.php?view=teacher; this page decides nothing itself
(function () {
  "use strict";

  var API = "api/gradebook.php?view=teacher";

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function initials(name) {
    var parts = String(name || "?").trim().split(/\s+/);
    return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function when(value) {
    if (!value) return "";
    var d = new Date(String(value).replace(" ", "T"));
    if (isNaN(d)) return String(value);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " +
      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  function timeLeft(value) {
    var hours = (new Date(String(value).replace(" ", "T")) - new Date()) / 3600000;
    if (hours < 1) return Math.max(1, Math.round(hours * 60)) + " min left";
    if (hours < 48) return Math.round(hours) + " h left";
    return Math.round(hours / 24) + " days left";
  }

  function isSoon(value) {
    if (!value) return false;
    var hours = (new Date(String(value).replace(" ", "T")) - new Date()) / 3600000;
    return hours >= 0 && hours <= 48;
  }

  function empty(text) {
    return '<div class="th-empty-box"><p class="th-empty">' + esc(text) + "</p></div>";
  }

  function go(sectionId) {
    var link = document.querySelector('.primary-nav a[href="#' + sectionId + '"]');
    if (link) link.click();
  }

  // a second line under a name. the full text is in the tooltip in case a narrow card cuts it
  function note(parts) {
    var text = parts.filter(Boolean).join(" · ");
    return '<span class="section-note" title="' + esc(text) + '">' + esc(text) + "</span>";
  }

  function setStat(id, value) {
    var el = $(id);
    if (el) el.textContent = String(value);
  }

  function render(data) {
    var classes = data.classes || [];
    var grading = data.needs_grading || [];
    var risk = data.at_risk || [];
    var upcoming = data.upcoming || [];

    // Populate KPI strip
    setStat("th-stat-grading", grading.length);
    setStat("th-stat-risk", risk.length);
    setStat("th-stat-upcoming", upcoming.length);
    setStat("th-stat-classes", classes.length);

    var lateCount = grading.filter(function (w) { return w.is_late; }).length;
    var gradingSub = $("th-stat-grading-sub");
    if (gradingSub) {
      gradingSub.textContent = lateCount
        ? lateCount + " submitted late"
        : (grading.length ? "All turned in on time" : "Caught up");
    }

    var riskCard = document.querySelector('#th-stats [data-stat="risk"]');
    if (riskCard) riskCard.classList.toggle("is-alert", risk.length > 0);

    var gradingCard = document.querySelector('#th-stats [data-stat="grading"]');
    if (gradingCard) gradingCard.classList.toggle("is-active", grading.length > 0);

    // the class name only helps when there is more than one class
    var manyClasses = classes.length > 1;
    var cls = function (title) { return manyClasses ? title : ""; };

    $("th-grading-count").textContent = grading.length ? String(grading.length) : "";
    $("th-grading").innerHTML = grading.length
      ? '<ul class="th-list">' + grading.slice(0, 8).map(function (w) {
          return (
            '<li class="th-item">' +
            '<span class="th-avatar" aria-hidden="true">' + esc(initials(w.student_name)) + "</span>" +
            '<div class="th-item-main"><strong>' + esc(w.student_name) + "</strong>" +
            note([w.title, cls(w.class_title)]) + "</div>" +
            '<div class="th-item-right">' +
            (w.is_late
              ? '<span class="th-tag th-tag--late">' + esc(w.days_late) + "d late</span>"
              : '<span class="th-tag th-tag--ontime">On time</span>') +
            '<button type="button" class="btn tc-btn-sm" data-th-grade="' + esc(w.classroom_id) + '">Grade</button>' +
            "</div>" +
            "</li>"
          );
        }).join("") + "</ul>" +
        (grading.length > 8
          ? '<p class="section-note th-more-note">and ' + (grading.length - 8) + " more on the Submissions page.</p>"
          : "")
      : empty("Nothing waiting. Turned-in work shows up here.");

    $("th-risk-count").textContent = risk.length ? String(risk.length) : "";
    $("th-risk").innerHTML = risk.length
      ? '<ul class="th-list">' + risk.map(function (s) {
          return (
            '<li class="th-item th-item--risk">' +
            '<span class="th-avatar th-avatar--danger" aria-hidden="true">' + esc(initials(s.name)) + "</span>" +
            '<div class="th-item-main"><strong>' + esc(s.name) + "</strong>" +
            note([cls(s.class_title)].concat(s.at_risk)) + "</div>" +
            '<div class="th-item-right">' +
            '<span class="th-avg">' + (s.average == null ? "—" : esc(s.average) + "%") + "</span>" +
            '<button type="button" class="btn tc-btn-sm" data-th-gradebook="' + esc(s.classroom_id) + '">Gradebook</button>' +
            "</div>" +
            "</li>"
          );
        }).join("") + "</ul>"
      : empty("No one is at risk right now.");

    $("th-upcoming").innerHTML = upcoming.length
      ? '<ul class="th-list th-list--deadlines">' + upcoming.map(function (u) {
          var pct = u.students ? Math.min(100, Math.round((u.turned_in / u.students) * 100)) : 0;
          var soon = isSoon(u.due_at);
          return (
            '<li class="th-item th-item--deadline">' +
            '<div class="th-item-main">' +
            '<div class="th-deadline-title"><strong>' + esc(u.title) + "</strong>" +
            (soon ? '<span class="th-tag th-tag--late">' + esc(timeLeft(u.due_at)) + "</span>" : "") +
            "</div>" +
            note([cls(u.class_title), "Due " + when(u.due_at), !soon && u.due_at ? timeLeft(u.due_at) : ""]) +
            "</div>" +
            '<div class="th-progress" aria-label="' + u.turned_in + " of " + u.students + ' turned in">' +
            '<div class="th-progress-head"><span class="th-progress-text"><strong>' + u.turned_in + "/" + u.students + "</strong> turned in</span>" +
            '<span class="th-progress-pct">' + pct + "%</span></div>" +
            '<span class="tc-progress-track"><span style="width:' + pct + '%"></span></span></div>' +
            "</li>"
          );
        }).join("") + "</ul>"
      : empty("No open assignments. Assign work from a class's Classwork tab.");
  }

  function setHeaderDate() {
    var el = $("th-today-date");
    if (!el) return;
    el.textContent = new Date().toLocaleDateString(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric"
    });
  }

  function load() {
    var box = $("teacher-home");
    if (!box) return;
    setHeaderDate();
    fetch(API, { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        box.removeAttribute("aria-busy");
        if (!data || !data.ok) throw new Error((data && data.message) || "Could not load your classes.");
        render(data);
      })
      .catch(function (err) {
        box.removeAttribute("aria-busy");
        $("th-grading").innerHTML = empty(err.message);
      });
  }

  document.addEventListener("click", function (e) {
    var navBtn = e.target.closest("[data-th-nav]");
    if (navBtn && $("teacher-dashboard") && $("teacher-dashboard").contains(navBtn)) {
      go(navBtn.getAttribute("data-th-nav"));
      return;
    }

    var btn = e.target.closest("[data-th-grade], [data-th-gradebook]");
    if (!btn || !$("teacher-home") || !$("teacher-home").contains(btn)) return;
    if (btn.hasAttribute("data-th-grade")) {
      if (window.classroomTasks) window.classroomTasks.showSubmissions(btn.getAttribute("data-th-grade"));
      go("teacher-submissions");
    } else {
      if (window.teacherClassroom) window.teacherClassroom.preselect(btn.getAttribute("data-th-gradebook"), "gradebook");
      go("teacher-classroom");
    }
  });

  document.addEventListener("section:shown", function (e) {
    if (e.detail === "teacher-dashboard") load();
  });

  document.addEventListener("DOMContentLoaded", function () {
    var section = $("teacher-dashboard");
    if (section && !section.hidden) load();
  });
})();