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

  function empty(text) {
    return '<p class="th-empty">' + esc(text) + "</p>";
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

  function render(data) {
    // the class name only helps when there is more than one class
    var manyClasses = (data.classes || []).length > 1;
    var cls = function (title) { return manyClasses ? title : ""; };
    var grading = data.needs_grading || [];
    $("th-grading-count").textContent = grading.length ? String(grading.length) : "";
    $("th-grading").innerHTML = grading.length
      ? '<ul class="th-list">' + grading.slice(0, 8).map(function (w) {
          return (
            '<li class="th-item">' +
            '<div class="th-item-main"><strong>' + esc(w.student_name) + "</strong>" +
            note([w.title, cls(w.class_title)]) + "</div>" +
            (w.is_late ? '<span class="th-tag th-tag--late">' + esc(w.days_late) + "d late</span>" : '<span class="th-tag">On time</span>') +
            '<button type="button" class="btn tc-btn-sm" data-th-grade="' + esc(w.classroom_id) + '">Grade</button>' +
            "</li>"
          );
        }).join("") + "</ul>" +
        (grading.length > 8 ? '<p class="section-note">and ' + (grading.length - 8) + " more on the Submissions page.</p>" : "")
      : empty("Nothing waiting. Turned-in work shows up here.");

    var risk = data.at_risk || [];
    $("th-risk-count").textContent = risk.length ? String(risk.length) : "";
    $("th-risk").innerHTML = risk.length
      ? '<ul class="th-list">' + risk.map(function (s) {
          return (
            '<li class="th-item th-item--risk">' +
            '<div class="th-item-main"><strong>' + esc(s.name) + "</strong>" +
            note([cls(s.class_title)].concat(s.at_risk)) + "</div>" +
            '<span class="th-avg">' + (s.average == null ? "—" : esc(s.average) + "%") + "</span>" +
            '<button type="button" class="btn tc-btn-sm" data-th-gradebook="' + esc(s.classroom_id) + '">Gradebook</button>' +
            "</li>"
          );
        }).join("") + "</ul>"
      : empty("No one is at risk right now.");

    var upcoming = data.upcoming || [];
    $("th-upcoming").innerHTML = upcoming.length
      ? '<ul class="th-list th-list--deadlines">' + upcoming.map(function (u) {
          var pct = u.students ? Math.round((u.turned_in / u.students) * 100) : 0;
          return (
            '<li class="th-item">' +
            '<div class="th-item-main"><strong>' + esc(u.title) + "</strong>" +
            note([cls(u.class_title), "Due " + when(u.due_at), u.due_at ? timeLeft(u.due_at) : ""]) + "</div>" +
            '<div class="th-progress" aria-label="' + u.turned_in + " of " + u.students + ' turned in">' +
            '<span class="th-progress-text">' + u.turned_in + "/" + u.students + " turned in</span>" +
            '<span class="tc-progress-track"><span style="width:' + pct + '%"></span></span></div>' +
            "</li>"
          );
        }).join("") + "</ul>"
      : empty("No open assignments. Assign work from a class's Classwork tab.");
  }

  function load() {
    var box = $("teacher-home");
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
        $("th-grading").innerHTML = empty(err.message);
      });
  }

  document.addEventListener("click", function (e) {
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
