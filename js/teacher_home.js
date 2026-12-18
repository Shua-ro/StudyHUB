// teacher home (#teacher-dashboard) and the teacher sidebar (Grading badge + "Your classes").
//   Needs grading   work students turned in, with a client-side sort/filter
//   This week       a Mon-Sun strip with the deadlines, then the list of open deadlines
//   Focus card      the nearest deadline: live countdown and who hasn't turned in yet
//   At risk         flagged by the rules on the server (2+ missing or average below passing)
// everything comes from api/gradebook.php?view=teacher; this page decides nothing itself.
// the sidebar needs the same response, so it is fetched once on page load and refreshed later
(function () {
  "use strict";

  var API = "api/gradebook.php?view=teacher";
  var MAX_GRADING_ROWS = 5;
  var MAX_SEGMENTS = 20;       // more students than this: one bar instead of one segment each
  var DAY = 86400000;

  // muted colours that read on the light and the dark sidebar. a class keeps its colour from its id
  var CLASS_COLORS = ["#2f9e7a", "#c98a2b", "#6f7fb8", "#b5649a", "#3f93ad", "#b8704a"];

  var state = {
    data: null,
    offset: 0,          // server clock minus the browser clock, so countdowns follow the server
    sort: "oldest",
    timer: null,
    inflight: null,
    loadedAt: 0
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function initials(name) {
    var parts = String(name || "?").replace(/\(.*?\)/g, " ").trim().split(/\s+/);
    return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function classColor(id) {
    var n = Math.abs(parseInt(id, 10)) || 0;
    return CLASS_COLORS[n % CLASS_COLORS.length];
  }

  function avatar(name, extra) {
    return '<span class="tt-av' + (extra ? " " + extra : "") +
      '" aria-hidden="true">' + window.StudyHubAvatar.svg(name) + "</span>";
  }

  function parse(value) {
    if (!value) return null;
    var d = new Date(String(value).replace(" ", "T"));
    return isNaN(d) ? null : d;
  }

  // what time it is on the server
  function nowMs() {
    return Date.now() + state.offset;
  }

  function fmtTime(d) {
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase();
  }

  function fmtDayTime(d) {
    return d.toLocaleDateString(undefined, { weekday: "short" }) + " " + fmtTime(d);
  }

  function startOfDay(ms) {
    var d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function timeAgo(value) {
    var d = parse(value);
    if (!d) return "";
    var diff = Math.max(0, nowMs() - d.getTime());
    var days = Math.round((startOfDay(nowMs()) - startOfDay(d.getTime())) / DAY);
    if (diff < 3600000) {
      var mins = Math.max(1, Math.round(diff / 60000));
      return mins === 1 ? "a minute ago" : mins + " minutes ago";
    }
    if (days < 1) {
      var hrs = Math.round(diff / 3600000);
      return hrs === 1 ? "an hour ago" : hrs + " hours ago";
    }
    if (days === 1) return "yesterday";
    return days + " days ago";
  }

  function ruleText(u) {
    if (u.late_policy === "penalty") return "late work loses " + (u.late_penalty_pct || 0) + "% a day";
    if (u.late_policy === "accept") return "late work accepted";
    return "no late work";
  }

  // "3h" / "2d" / "42m" for the page head, split into parts for the big card
  function countdownParts(ms) {
    var mins = Math.floor(ms / 60000);
    var days = Math.floor(mins / 1440);
    var hours = Math.floor((mins % 1440) / 60);
    var m = mins % 60;
    if (days >= 1) return [[days, "d"], [hours, "h"]];
    if (hours >= 1) return [[hours, "h"], [m, "m"]];
    return [[Math.max(0, m), "m"]];
  }

  function countdownShort(ms) {
    var p = countdownParts(ms)[0];
    return p[0] + p[1];
  }

  function empty(text) {
    return '<p class="tt-empty">' + esc(text) + "</p>";
  }

  function go(sectionId) {
    var link = document.querySelector('.primary-nav a[href="#' + sectionId + '"]');
    if (link) link.click();
  }

  // ---------- sidebar ----------

  function renderNav(data) {
    var classes = data.classes || [];
    var toGrade = (data.needs_grading || []).length;

    var badge = $("nav-grading-count");
    if (badge) {
      badge.textContent = toGrade > 99 ? "99+" : String(toGrade);
      badge.hidden = toGrade === 0;
      var text = $("nav-grading-count-text");
      if (text) text.textContent = toGrade ? toGrade + " to grade" : "";
    }

    var list = $("nav-classes");
    if (!list) return;
    var label = document.querySelector(".nav-classes-label");
    if (label) label.hidden = classes.length === 0;
    list.innerHTML = classes.map(function (c) {
      var pill = "";
      var sr = "";
      if (c.pending_requests > 0) {
        pill = '<b class="nav-n nav-n--new" title="' + esc(c.pending_requests) + ' join request(s)">' + esc(c.pending_requests) + " new</b>";
        sr = ", " + c.pending_requests + " join requests";
      } else if (c.to_grade > 0) {
        pill = '<b class="nav-n" title="' + esc(c.to_grade) + ' to grade">' + esc(c.to_grade) + "</b>";
        sr = ", " + c.to_grade + " to grade";
      }
      return (
        '<li><a href="#class-' + esc(c.id) + '" data-class-id="' + esc(c.id) + '" title="' + esc(c.title) + '">' +
        '<i class="nav-dot" style="background:' + classColor(c.id) + '" aria-hidden="true"></i>' +
        '<span class="nav-cls-title">' + esc(c.title) + "</span>" + pill +
        '<i class="sr-only">' + esc(sr) + "</i></a></li>"
      );
    }).join("");
    // the list was rebuilt: mark the open class again
    if (window.teacherClassroom && window.teacherClassroom.syncNav) window.teacherClassroom.syncNav();
  }

  // ---------- Today page ----------

  function renderHead(data) {
    var grading = data.needs_grading || [];
    var risk = data.at_risk || [];
    var next = nextDeadline(data);

    var dateEl = $("th-today-date");
    if (dateEl) {
      dateEl.textContent = new Date(nowMs()).toLocaleDateString(undefined, {
        weekday: "long", month: "long", day: "numeric"
      });
    }

    // one sentence instead of three figures; parts that are zero are left out
    var sum = $("tt-sum");
    if (!sum) return;
    var parts = [];
    if (grading.length) parts.push("<b>" + grading.length + "</b> to grade");
    if (risk.length) {
      parts.push('<span class="tt-sum-risk"><b>' + risk.length + "</b> " +
        (risk.length === 1 ? "student" : "students") + " at risk</span>");
    }
    var due = next ? parse(next.due_at) : null;
    if (next && due) parts.push(esc(next.title) + " closes " + esc(dayWord(due)));
    sum.innerHTML = parts.length ? parts.join(" · ") : "You're caught up.";
  }

  function nextDeadline(data) {
    var list = (data.upcoming || []).filter(function (u) { return parse(u.due_at); });
    if (!list.length) return null;
    var future = list.filter(function (u) { return parse(u.due_at).getTime() >= nowMs(); });
    return (future.length ? future : list)[0];
  }

  function gradingRows(data) {
    var rows = (data.needs_grading || []).slice();
    if (state.sort === "late") {
      rows = rows.filter(function (w) { return w.is_late; });
    } else if (state.sort === "class") {
      rows.sort(function (a, b) {
        return String(a.class_title).localeCompare(String(b.class_title)) ||
          String(a.submitted_at).localeCompare(String(b.submitted_at));
      });
    }
    return rows;
  }

  function lateTag(w) {
    if (!w.is_late) return '<span class="tt-quiet">on time</span>';
    var days = w.days_late > 0 ? w.days_late + (w.days_late === 1 ? " day late" : " days late") : "late";
    var pct = Number(w.penalty_pct) > 0 ? " · −" + Math.round(w.penalty_pct) + "%" : "";
    return '<span class="tt-late">' + esc(days + pct) + "</span>";
  }

  function renderGrading(data) {
    var all = data.needs_grading || [];
    var rows = gradingRows(data);
    var shown = rows.slice(0, MAX_GRADING_ROWS);
    var more = rows.length - shown.length;

    var segs = [["oldest", "Oldest first"], ["class", "By class"], ["late", "Late only"]].map(function (s) {
      return '<button type="button" data-tt-sort="' + s[0] + '" aria-pressed="' + (state.sort === s[0]) + '">' + s[1] + "</button>";
    }).join("");

    var body;
    if (!all.length) {
      body = empty("You're caught up. Turned-in work shows up here.");
    } else if (!rows.length) {
      body = empty("No late work in the queue.");
    } else {
      body = shown.map(function (w, i) {
        return (
          '<div class="tt-row">' +
          avatar(w.student_name) +
          '<div class="tt-who"><p><b>' + esc(w.student_name) + "</b> · " + esc(w.title) + "</p>" +
          "<small>" + esc(w.class_title) + " · turned in " + esc(timeAgo(w.submitted_at)) + "</small></div>" +
          '<div class="tt-row-tag">' + lateTag(w) + "</div>" +
          '<button type="button" class="tt-btn' + (i === 0 ? " tt-btn--pri" : "") + '" data-th-grade="' + esc(w.classroom_id) + '">Grade</button>' +
          "</div>"
        );
      }).join("") +
        (more > 0
          ? '<a class="tt-more" href="#teacher-submissions" data-th-nav="teacher-submissions">' + more + " more in the queue</a>"
          : "");
    }

    $("tt-grading").innerHTML =
      '<div class="tt-ph"><h2 id="tt-grading-title">Needs grading' + (all.length ? "<em>" + all.length + "</em>" : "") + "</h2>" +
      '<a class="tt-link" href="#teacher-submissions" data-th-nav="teacher-submissions">Open queue</a></div>' +
      (all.length ? '<div class="tt-seg" role="group" aria-label="Order the queue">' + segs + "</div>" : "") +
      body;
  }

  function renderWeek(data) {
    var upcoming = data.upcoming || [];
    var today = startOfDay(nowMs());
    var dow = (new Date(today).getDay() + 6) % 7;      // Monday = 0
    var monday = today - dow * DAY;
    var days = "";
    for (var i = 0; i < 7; i++) {
      var d = new Date(monday + i * DAY);
      var key = startOfDay(d.getTime());
      var pips = upcoming.filter(function (u) {
        var due = parse(u.due_at);
        return due && startOfDay(due.getTime()) === key;
      }).map(function (u) {
        return '<i style="background:' + classColor(u.classroom_id) + '"></i>';
      }).join("");
      days +=
        '<div class="tt-day' + (key === today ? " is-today" : "") + '"' + (key === today ? ' aria-current="date"' : "") + ">" +
        "<small>" + esc(d.toLocaleDateString(undefined, { weekday: "short" })) + "</small>" +
        "<b>" + d.getDate() + "</b><div class=\"tt-pips\" aria-hidden=\"true\">" + pips + "</div></div>";
    }

    var list = upcoming.length
      ? upcoming.map(function (u) {
          var due = parse(u.due_at);
          return (
            '<div class="tt-dl"><div class="tt-who"><p><b>' + esc(u.title) + "</b></p>" +
            "<small>" + esc(u.class_title) + " · " + (due ? esc(fmtDayTime(due)) : "no due date") + " · " + esc(ruleText(u)) + "</small></div>" +
            '<span class="tt-quiet">' + u.turned_in + " of " + u.students + " in</span></div>"
          );
        }).join("")
      : empty("No open deadlines. Assign work from a class's Classwork tab.");

    $("tt-week").innerHTML =
      '<div class="tt-ph"><h2 id="tt-week-title">This week</h2></div>' +
      '<div class="tt-week">' + days + "</div>" + list;
  }

  function dayWord(due) {
    var diff = Math.round((startOfDay(due.getTime()) - startOfDay(nowMs())) / DAY);
    if (diff <= 0) return "today";
    if (diff === 1) return "tomorrow";
    if (diff < 7) return due.toLocaleDateString(undefined, { weekday: "long" });
    return due.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function countHtml(ms) {
    return countdownParts(ms).map(function (p) { return p[0] + "<i>" + p[1] + "</i>"; }).join("");
  }

  function renderFocus(data) {
    var el = $("tt-focus");
    var next = nextDeadline(data);
    state.focusDue = null;
    if (!next) {
      el.innerHTML =
        '<div class="tt-ph"><h2>No open deadlines</h2></div>' +
        '<p class="tt-focus-quiet">No open deadlines. Assign work from a class\'s Classwork tab.</p>';
      return;
    }
    var due = parse(next.due_at);
    state.focusDue = due.getTime();
    var students = next.students || 0;
    var done = Math.min(next.turned_in, students);
    var waiting = next.waiting || [];
    var seg;
    if (students > MAX_SEGMENTS) {
      seg = '<div class="tt-prog tt-prog--one"><span class="in" style="width:' + Math.round(done / students * 100) + '%"></span></div>';
    } else {
      seg = '<div class="tt-prog">';
      for (var i = 0; i < students; i++) seg += '<span class="' + (i < done ? "in" : "") + '"></span>';
      seg += "</div>";
    }
    var stack = waiting.length
      ? '<div class="tt-stack">' +
        waiting.slice(0, 5).map(function (n) { return avatar(n, "tt-av--sm"); }).join("") +
        (waiting.length > 5 ? '<span class="tt-stack-more">+' + (waiting.length - 5) + "</span>" : "") +
        '<span class="tt-stack-txt">' + (waiting.length === 1 ? "hasn't" : "haven't") + " turned it in</span></div>"
      : "";
    el.innerHTML =
      '<div class="tt-ph"><h2>' + esc(next.title) + " closes " + esc(dayWord(due)) + "</h2></div>" +
      "<small>" + esc(next.class_title) + " · " + esc(fmtTime(due)) + "</small>" +
      '<div class="tt-count" id="tt-count" aria-live="off"></div>' +
      '<small id="tt-count-note"></small>' +
      '<div role="img" aria-label="' + done + " of " + students + ' turned in">' + seg + "</div>" +
      '<div class="tt-legend"><span>' + done + " of " + students + " turned in</span><span>" + (students - done) + " not yet</span></div>" +
      stack +
      '<div class="tt-rule"><span>Late rule</span><span>' + esc(ruleText(next)) + "</span></div>";
    tick();
    // the countdown counts up once when the card appears; the 30s ticks after that stay still
    if (window.motionCountUp) window.motionCountUp($("tt-count"));
  }

  // the countdown follows the server clock, so a wrong laptop clock doesn't matter
  function tick() {
    if (state.focusDue == null) return;
    var ms = state.focusDue - nowMs();
    var count = $("tt-count");
    var note = $("tt-count-note");
    if (!count) return;
    if (ms <= 0) {
      count.innerHTML = '<span class="tt-count-done">Closing now — refresh to see Missing work</span>';
      if (note) note.textContent = "";
      return;
    }
    count.innerHTML = countHtml(ms);
    if (note) note.textContent = "until unsubmitted work is marked Missing";
  }

  function renderRisk(data) {
    var risk = data.at_risk || [];
    var manyClasses = (data.classes || []).length > 1;
    var rows = risk.length
      ? risk.map(function (s) {
          var reasons = (s.at_risk || []).slice();
          if (manyClasses) reasons.unshift(s.class_title);
          return (
            '<div class="tt-risk">' + avatar(s.name) +
            '<div class="tt-who"><p><b>' + esc(s.name) + "</b></p><small>" + esc(reasons.join(" · ")) + "</small></div>" +
            '<span class="tt-avg">' + (s.average == null ? "—" : esc(Math.round(s.average)) + "%") + "</span>" +
            '<button type="button" class="tt-textbtn" data-th-gradebook="' + esc(s.classroom_id) + '">Gradebook</button>' +
            "</div>"
          );
        }).join("")
      : empty("No one is at risk right now.");
    $("tt-risk").innerHTML =
      '<div class="tt-ph"><h2 id="tt-risk-title">At risk' + (risk.length ? "<em>" + risk.length + "</em>" : "") + "</h2>" +
      '<a class="tt-link" href="#teacher-students" data-th-nav="teacher-students">Roster</a></div>' + rows;
  }

  function render(data) {
    renderHead(data);
    renderGrading(data);
    renderWeek(data);
    renderFocus(data);
    renderRisk(data);
    if (state.timer) clearInterval(state.timer);
    state.timer = setInterval(tick, 30000);
  }

  // ---------- loading ----------

  function fetchData() {
    if (state.inflight) return state.inflight;
    state.inflight = fetch(API, { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        state.inflight = null;
        if (!data || !data.ok) throw new Error((data && data.message) || "Could not load your classes.");
        var server = parse(data.now);
        state.offset = server ? server.getTime() - Date.now() : 0;
        state.data = data;
        state.loadedAt = Date.now();
        renderNav(data);
        return data;
      }, function (err) {
        state.inflight = null;
        throw err;
      });
    return state.inflight;
  }

  function load() {
    var box = $("teacher-home");
    fetchData()
      .then(function (data) {
        if (!box) return;
        box.removeAttribute("aria-busy");
        render(data);
      })
      .catch(function (err) {
        if (!box) return;
        box.removeAttribute("aria-busy");
        $("tt-grading").innerHTML = empty(err.message);
      });
  }

  // ---------- events ----------

  document.addEventListener("click", function (e) {
    // a class in the sidebar: open it on its Classwork tab
    var cls = e.target.closest("#nav-classes a[data-class-id]");
    if (cls) {
      e.preventDefault();
      if (window.teacherClassroom) window.teacherClassroom.preselect(cls.getAttribute("data-class-id"), "classwork");
      go("teacher-classroom");
      return;
    }

    var home = $("teacher-dashboard");
    if (!home) return;

    var navBtn = e.target.closest("[data-th-nav]");
    if (navBtn && home.contains(navBtn)) {
      e.preventDefault();
      go(navBtn.getAttribute("data-th-nav"));
      return;
    }

    var sort = e.target.closest("[data-tt-sort]");
    if (sort && home.contains(sort) && state.data) {
      state.sort = sort.getAttribute("data-tt-sort");
      renderGrading(state.data);
      var again = home.querySelector('[data-tt-sort="' + state.sort + '"]');
      if (again) again.focus();
      return;
    }

    var btn = e.target.closest("[data-th-grade], [data-th-gradebook]");
    if (!btn || !home.contains(btn)) return;
    if (btn.hasAttribute("data-th-grade")) {
      if (window.classroomTasks) window.classroomTasks.showSubmissions(btn.getAttribute("data-th-grade"));
      go("teacher-submissions");
    } else {
      if (window.teacherClassroom) window.teacherClassroom.preselect(btn.getAttribute("data-th-gradebook"), "gradebook");
      go("teacher-classroom");
    }
  });

  document.addEventListener("section:shown", function (e) {
    if (!isTeacher()) return;
    if (e.detail === "teacher-dashboard") load();
    else if (Date.now() - state.loadedAt > 15000) load();   // keep the sidebar counts fresh
  });

  window.addEventListener("studyhub:work-graded", function () {
    if (isTeacher()) load();
  });

  function isTeacher() {
    return !!document.querySelector('.primary-nav a[href="#teacher-dashboard"]');
  }

  document.addEventListener("DOMContentLoaded", function () {
    // the sidebar needs the classes even when Today isn't the first page shown
    if (isTeacher()) load();
  });
})();
