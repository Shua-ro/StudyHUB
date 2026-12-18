// teacher classroom page, two views inside #teacher-classroom:
//   class list - search + cards + create class
//   one class  - header with the class code + Stream / Classwork / People / Gradebook tabs
// a teacher creates and runs their own classes (an admin can move one to another teacher). deadlines, Missing, late penalties and
// at-risk flags are decided on the server (includes/assignment_rules.php), this page only shows them
// grading lives on the Submissions page (classroom_tasks.js), the Review buttons jump there
(function () {
  "use strict";

  var CLASS_API = "api/classroom.php";
  var TASK_API = "api/classroom_tasks.php";
  var GRADEBOOK_API = "api/gradebook.php";
  var TABS = ["stream", "classwork", "people", "gradebook"];

  var state = {
    loaded: false,
    classes: [],      // from classroom.php (respects the search box)
    posts: [],
    students: [],     // one row per (student, class)
    requests: [],     // students waiting to join, approved or declined here
    tasks: [],        // from classroom_tasks.php
    submissions: [],
    query: "",
    openClassId: null,
    tab: "stream",
    gb: null,           // api/gradebook.php?view=class for the open class: feeds the figures, progress, roster
    gbFilter: "all",    // all | risk | missing
    preselected: false, // another page asked for this class, so the next visit keeps it open
    route: null,        // a link (#teacher-classroom/class/12/tab/people) waiting for the class list to load
    searchTimer: null,
    searchSeq: 0
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function icon(name) {
    return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '" /></svg>';
  }

  function toast(message) {
    if (typeof window.showToast === "function") window.showToast(message, 3200);
  }

  function initials(name) {
    // "Alex Santos (Demo)" -> AS: skip parenthesized parts and anything that isn't a letter
    var parts = String(name || "").replace(/\(.*?\)/g, " ").split(/\s+/)
      .map(function (w) { return w.replace(/[^\p{L}]/gu, ""); })
      .filter(Boolean);
    if (!parts.length) return "?";
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function plural(n, word, many) {
    return n + " " + (n === 1 ? word : many || word + "s");
  }

  // "2026-11-26 23:19:09" -> "Nov 26, 2026"
  function niceDate(value) {
    if (!value) return "";
    var d = new Date(String(value).replace(" ", "T"));
    if (isNaN(d)) return String(value);
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  // "2026-12-18 17:00:00" -> Date (the server's local time)
  function dueDate(dueAt) {
    return dueAt ? new Date(String(dueAt).replace(" ", "T")) : null;
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  // "9:36 am"
  function clock(d) {
    return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
      .replace(/\s*([AP])M/i, function (m, x) { return " " + x.toLowerCase() + "m"; });
  }

  // "Dec 5"
  function shortDate(d) {
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  // "Fri, Dec 18"
  function longDate(d) {
    return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  }

  // "2 hours ago", "yesterday", "3 days ago", "Dec 5"
  function agoText(value) {
    var d = dueDate(value);
    if (!d || isNaN(d)) return "";
    var mins = Math.floor((Date.now() - d) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return plural(mins, "minute") + " ago";
    if (mins < 60 * 24 && sameDay(d, new Date())) return plural(Math.floor(mins / 60), "hour") + " ago";
    var days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    if (days <= 0) return plural(Math.max(1, Math.floor(mins / 60)), "hour") + " ago";
    if (days === 1) return "yesterday";
    if (days < 7) return days + " days ago";
    return shortDate(d);
  }

  // for "turned in ...": today / yesterday / 3 days ago
  function sinceText(value) {
    var d = dueDate(value);
    if (!d || isNaN(d)) return "";
    return sameDay(d, new Date()) ? "today" : agoText(value);
  }

  // for <input type="datetime-local">: "2026-12-18T17:00"
  function toLocalInput(dueAt) {
    return dueAt ? String(dueAt).replace(" ", "T").slice(0, 16) : "";
  }

  function points(value) {
    var n = Number(value);
    return (Number.isInteger(n) ? String(n) : n.toFixed(1)) + " pts";
  }

  // server

  function getJson(url) {
    return fetch(url, { credentials: "same-origin" }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || !data.ok) throw new Error((data && data.message) || "Could not load the classroom.");
        return data;
      });
    });
  }

  function post(url, payload) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || !data.ok) throw new Error((data && data.message) || "Something went wrong.");
        return data;
      });
    });
  }

  // multipart, for a task with files attached
  function postForm(url, formData) {
    return fetch(url, { method: "POST", credentials: "same-origin", body: formData }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok || !data || !data.ok) throw new Error((data && data.message) || "Something went wrong.");
        return data;
      });
    });
  }

  function loadAll() {
    var classUrl = CLASS_API + (state.query ? "?q=" + encodeURIComponent(state.query) : "");
    return Promise.all([getJson(classUrl), getJson(TASK_API)])
      .then(function (results) {
        var c = results[0];
        var t = results[1];
        state.classes = c.classrooms || [];
        state.posts = c.posts || [];
        state.students = c.students || [];
        state.requests = c.join_requests || [];
        state.tasks = t.tasks || [];
        state.submissions = t.submissions || [];
        state.loaded = true;
        takeRoute();
        render();
      })
      .catch(function (err) {
        $("tc-class-grid").innerHTML = emptyState("Could not load your classes", err.message, "");
        $("tc-class-grid").removeAttribute("aria-busy");
      });
  }

  // search hits the db, debounced
  function searchClasses(query) {
    state.query = query;
    var seq = ++state.searchSeq;
    var url = CLASS_API + (query ? "?q=" + encodeURIComponent(query) : "");
    return getJson(url)
      .then(function (data) {
        if (seq !== state.searchSeq) return;   // newer search already going
        state.classes = data.classrooms || [];
        renderList();
      })
      .catch(function (err) {
        toast(err.message);
      });
  }

  // dashboard numbers on other pages need a refresh too after grading/assigning
  function syncOtherPages() {
    if (window.classroomTasks && typeof window.classroomTasks.reload === "function") {
      window.classroomTasks.reload();
    }
  }

  // derived data

  function findClass(id) {
    for (var i = 0; i < state.classes.length; i++) {
      if (String(state.classes[i].id) === String(id)) return state.classes[i];
    }
    return null;
  }

  function classTasks(id) {
    return state.tasks
      .filter(function (t) { return String(t.classroom_id) === String(id); })
      .sort(function (a, b) {
        // open ones by deadline, then closed ones newest first, then no date
        if (!a.due_at && !b.due_at) return b.id - a.id;
        if (!a.due_at) return 1;
        if (!b.due_at) return -1;
        var ca = Boolean(a.closed_at);
        var cb = Boolean(b.closed_at);
        if (ca !== cb) return ca ? 1 : -1;
        return ca ? (a.due_at < b.due_at ? 1 : -1) : (a.due_at < b.due_at ? -1 : 1);
      });
  }

  function classPosts(id) {
    return state.posts.filter(function (p) { return String(p.classroom_id) === String(id); });
  }

  function classStudents(id) {
    var seen = {};
    return state.students
      .filter(function (s) {
        if (String(s.classroom_id) !== String(id) || seen[s.id]) return false;
        seen[s.id] = true;
        return true;
      })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  }

  function submissionsFor(taskId) {
    return state.submissions.filter(function (s) { return String(s.task_id) === String(taskId); });
  }

  function pendingCount(classId) {
    return state.submissions.filter(function (s) {
      return String(s.classroom_id) === String(classId) && s.status !== "graded";
    }).length;
  }

  // rendering: shared

  function emptyState(title, text, actionHtml) {
    return (
      '<div class="tc-empty">' +
      "<strong>" + esc(title) + "</strong>" +
      (text ? "<p>" + esc(text) + "</p>" : "") +
      (actionHtml || "") +
      "</div>"
    );
  }

  function render() {
    var open = state.openClassId && findClass(state.openClassId);
    if (state.openClassId && !open) state.openClassId = null;   // deleted / filtered away
    $("tc-list-view").hidden = Boolean(open);
    $("tc-detail-view").hidden = !open;
    if (open) renderDetail(open);
    else renderList();
    syncNav();
  }

  // the sidebar: the open class is the selected link; the list view selects All classes
  function syncNav() {
    var nav = document.querySelector(".primary-nav");
    var section = $("teacher-classroom");
    if (!nav || !section) return;
    var shown = !section.hidden;
    var openId = shown && state.openClassId && !$("tc-detail-view").hidden ? String(state.openClassId) : null;
    nav.querySelectorAll("#nav-classes a[data-class-id]").forEach(function (a) {
      if (openId !== null && a.getAttribute("data-class-id") === openId) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    var all = nav.querySelector('a[href="#teacher-classroom"]');
    if (!all) return;
    if (shown && openId === null) all.setAttribute("aria-current", "page");
    else all.removeAttribute("aria-current");
  }

  // rendering: class list

  function renderList() {
    var grid = $("tc-class-grid");
    var count = $("tc-count");
    grid.removeAttribute("aria-busy");

    if (!state.classes.length) {
      count.textContent = "";
      grid.innerHTML = state.query
        ? emptyState(
            'No classes match "' + state.query + '"',
            "Try a class code like CLS-WEB221, a subject, or a section.",
            '<button type="button" class="btn" data-tc-clear-search>Clear search</button>'
          )
        : emptyState(
            "No classes yet",
            "Create your first class, then share its code so students can ask to join.",
            '<button type="button" class="btn btn-primary" data-tc-create>Create class</button>'
          );
      return;
    }

    count.textContent = state.query
      ? plural(state.classes.length, "class", "classes") + ' found for "' + state.query + '"'
      : plural(state.classes.length, "class", "classes");

    grid.innerHTML = state.classes
      .map(function (c) {
        var students = classStudents(c.id).length;
        var tasks = classTasks(c.id).length;
        var pending = pendingCount(c.id);
        var waiting = requestsFor(c.id).length;
        var meta = [c.subject, c.section].filter(Boolean).map(esc).join(" · ");
        return (
          '<article class="tc-card">' +
          '  <div class="tc-card-head">' +
          '    <h3 class="tc-card-title"><button type="button" class="tc-card-open" data-tc-open="' + esc(c.id) + '">' +
                 esc(c.title) + "</button></h3>" +
          '    <p class="tc-card-meta">' + (meta || "&nbsp;") + "</p>" +
          "  </div>" +
          '  <dl class="tc-card-stats">' +
          "    <div><dt>Students</dt><dd>" + students + "</dd></div>" +
          "    <div><dt>Tasks</dt><dd>" + tasks + "</dd></div>" +
          '    <div><dt>To grade</dt><dd class="' + (pending ? "tc-attention" : "") + '">' + pending + "</dd></div>" +
          "  </dl>" +
          (waiting ? '  <p class="tc-card-req">' + esc(plural(waiting, "join request")) + " waiting</p>" : "") +
          '  <div class="tc-card-foot">' +
          '    <span class="tc-code" title="Class code">Code <code>' + esc(c.class_code) + "</code></span>" +
          '    <span class="tc-card-go" aria-hidden="true">Open</span>' +
          "  </div>" +
          "</article>"
        );
      })
      .join("");
  }

  // rendering: one class

  // one neutral avatar for everyone (the Today page uses the same)
  function avatar(name, extra) {
    return '<span class="tt-av' + (extra ? " " + extra : "") + '" aria-hidden="true">' +
      window.StudyHubAvatar.svg(name) + "</span>";
  }

  function fmt(n) {
    n = Number(n);
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  function requestsFor(classId) {
    return state.requests.filter(function (r) { return String(r.classroom_id) === String(classId); });
  }

  // the gradebook of the open class, once it has loaded
  function gbFor(classId) {
    return state.gb && String(state.gb.class.id) === String(classId) ? state.gb : null;
  }

  // share of the work on closed assignments (turned in or missing) that came in on time
  function onTimePct(gb) {
    if (!gb) return null;
    var closed = {};
    gb.assignments.forEach(function (a) { if (a.closed) closed[a.task_id] = true; });
    var total = 0;
    var onTime = 0;
    gb.students.forEach(function (s) {
      Object.keys(s.work || {}).forEach(function (id) {
        var w = s.work[id];
        if (!closed[id] || !w) return;
        if (w.status === "graded" || w.status === "submitted") {
          total++;
          if (!w.is_late) onTime++;
        } else if (w.status === "missing") {
          total++;
        }
      });
    });
    return total ? Math.round((onTime / total) * 100) : null;
  }

  // one task as the gradebook sees it: turned in, missing, waiting for a grade
  function taskStats(t, classSize) {
    var gb = gbFor(t.classroom_id);
    if (!gb) {
      var subs = submissionsFor(t.id);
      return {
        known: false,
        inCount: subs.length,
        missing: 0,
        toGrade: subs.filter(function (s) { return s.status !== "graded"; }).length,
        total: Math.max(classSize, Number(t.class_student_count || 0))
      };
    }
    var out = { known: true, inCount: 0, missing: 0, toGrade: 0, total: 0 };
    gb.students.forEach(function (s) {
      var w = s.work && s.work[t.id];
      if (!w || w.status === "excused") return;
      out.total++;
      if (w.status === "graded" || w.status === "submitted") out.inCount++;
      if (w.status === "submitted") out.toGrade++;
      if (w.status === "missing") out.missing++;
    });
    return out;
  }

  // "5 students · 70% on time · 2 at risk": text in the meta row, the at-risk part opens the Gradebook
  function renderFigs(c) {
    var box = $("tc-figs");
    if (!box) return;
    var gb = gbFor(c.id);
    var risk = gb ? gb.students.filter(function (s) { return s.at_risk.length; }).length : null;
    var onTime = onTimePct(gb);
    var n = gb ? gb.students.length : classStudents(c.id).length;
    var parts = ["<span><b>" + n + "</b> " + (n === 1 ? "student" : "students") + "</span>"];
    if (onTime != null) parts.push("<span><b>" + onTime + "%</b> on time</span>");
    if (risk > 0) {
      parts.push('<button type="button" class="tc-risk-link" data-tc-risk-link aria-label="Show ' + risk +
        (risk === 1 ? " student" : " students") + ' at risk in the gradebook"><b>' + risk + "</b> at risk</button>");
    } else if (risk === 0) {
      parts.push("<span><b>0</b> at risk</span>");
    }
    box.innerHTML = parts.join('<span class="tc-dot" aria-hidden="true">·</span>');
  }

  function renderCounts(c) {
    var tasks = classTasks(c.id);
    var people = classStudents(c.id);
    var waiting = requestsFor(c.id).length;
    $("tc-count-classwork").textContent = tasks.length ? String(tasks.length) : "";
    var pc = $("tc-count-people");
    pc.textContent = waiting ? plural(waiting, "request") : (people.length ? String(people.length) : "");
    pc.classList.toggle("is-alert", waiting > 0);
  }

  function renderDetail(c) {
    closeMenus();
    var meta = [c.subject, c.section, c.term].filter(Boolean).map(esc).join(" · ");
    $("tc-crumb-current").innerHTML = meta || esc(c.class_code);
    $("tc-banner").innerHTML =
      '<div class="tc-head-main">' +
      '<h2 id="tc-class-title" class="tc-head-title" tabindex="-1">' + esc(c.title) + "</h2>" +
      '<div class="tc-meta">' +
      '<span class="tc-code" title="Class code">Code <code>' + esc(c.class_code) + "</code>" +
      '<button type="button" class="tc-copy" data-tc-copy="' + esc(c.class_code) + '" aria-label="Copy class code ' + esc(c.class_code) + '">' + icon("copy") + "<span>Copy</span></button></span>" +
      (c.teacher_name ? "<span>" + esc(c.teacher_name) + "</span>" : "") +
      '<span class="tc-stats" id="tc-figs"></span>' +
      '<button type="button" class="btn tc-btn-sm tc-edit" data-tc-edit-class>Edit class</button>' +
      '<button type="button" class="btn tc-btn-sm tc-edit gr-open" data-tc-grading>Grading</button>' +
      "</div></div>";

    if (!gbFor(c.id)) state.gb = null;   // another class's numbers
    $("tc-assign").hidden = false;       // the forms below are rebuilt closed
    renderFigs(c);
    renderCounts(c);
    renderStream(c);
    renderClasswork(c);
    renderPeople(c);
    renderGradebook(c);
    showTab(state.tab, false);
  }

  // the next day at 11:59 PM, for <input type="datetime-local">
  function defaultDeadline() {
    var d = new Date();
    d.setDate(d.getDate() + 1);
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + "T23:59";
  }

  // the late rule of the class's newest task, so a teacher who always uses one rule sets it once
  function lastLateRule(classId) {
    var last = null;
    classTasks(classId).forEach(function (t) { if (!last || Number(t.id) > Number(last.id)) last = t; });
    return {
      late_policy: last && last.late_policy ? last.late_policy : "penalty",
      late_penalty_pct: last && last.late_penalty_pct != null ? Number(last.late_penalty_pct) : 10
    };
  }

  function composer(kind, c) {
    if (kind === "post") {
      return (
        '<div class="tc-composer" data-tc-composer="post">' +
        '  <button type="button" class="tc-composer-trigger" data-tc-expand="post">' +
        '    <span class="tc-avatar" aria-hidden="true">' + icon("megaphone") + "</span>" +
        "    <span>Share an announcement or material with " + esc(c.title) + "…</span>" +
        "  </button>" +
        '  <form class="tc-form-grid tc-composer-form" data-tc-form="post" hidden novalidate>' +
        '    <div class="tc-field tc-field--full"><label for="tc-post-title">Title</label>' +
        '      <input id="tc-post-title" name="title" maxlength="150" required placeholder="e.g. Week 4 lecture slides" /></div>' +
        '    <div class="tc-field tc-field--full"><label for="tc-post-content">Message</label>' +
        '      <textarea id="tc-post-content" name="content" rows="4" required placeholder="What do students need to know?"></textarea></div>' +
        '    <div class="tc-field tc-field--full"><label for="tc-post-link">Resource link <span class="tc-optional">optional</span></label>' +
        '      <input id="tc-post-link" name="resource_link" type="url" maxlength="255" placeholder="https://…" /></div>' +
        '    <p class="form-message is-error tc-field--full" role="alert" hidden></p>' +
        '    <div class="tc-form-actions">' +
        '      <button type="button" class="btn" data-tc-collapse="post">Cancel</button>' +
        '      <button type="submit">Post to class</button>' +
        "    </div>" +
        "  </form>" +
        "</div>"
      );
    }
    return (
      '  <form class="tc-form-grid tc-composer-form tc-card-box" data-tc-form="task" hidden novalidate>' +
      '    <h4 class="tc-field--full">New task for ' + esc(c.title) + "</h4>" +
      '    <div class="tc-field tc-field--full"><label for="tc-task-title">Title</label>' +
      '      <input id="tc-task-title" name="title" maxlength="150" required placeholder="e.g. Lab exercise 3" /></div>' +
      '    <div class="tc-field"><label for="tc-task-due">Deadline</label>' +
      '      <input id="tc-task-due" name="due_at" type="datetime-local" required value="' + defaultDeadline() + '" /></div>' +
      '    <div class="tc-field"><label for="tc-task-max">Points</label>' +
      '      <input id="tc-task-max" name="max_score" type="number" min="1" max="1000" step="1" value="100" required /></div>' +
      latePolicyFields("tc-task", lastLateRule(c.id)) +
      categoryField("tc-task", c, null) +
      '    <div class="tc-field tc-field--full"><label for="tc-task-desc">Instructions</label>' +
      '      <textarea id="tc-task-desc" name="description" rows="4" required placeholder="What should students submit?"></textarea></div>' +
      '    <div class="tc-field tc-field--full"><span class="tc-label" id="tc-task-files-label">Files for students <span class="tc-optional">optional</span></span>' +
      '      <div data-tc-task-files role="group" aria-labelledby="tc-task-files-label"></div></div>' +
      '    <p class="form-message is-error tc-field--full" role="alert" hidden></p>' +
      '    <div class="tc-form-actions">' +
      '      <button type="button" class="btn" data-tc-collapse="task">Cancel</button>' +
      '      <button type="submit">Assign task</button>' +
      "    </div>" +
      "  </form>"
    );
  }

  // a ⋯ button with a small menu (Edit, Delete, Remove, Excuse). the items are normal buttons
  // with data-tc-* attributes, so the one click handler below runs them
  function menu(label, itemsHtml) {
    return (
      '<span class="tc-menu-wrap">' +
      '<button type="button" class="tc-kebab" data-tc-menu aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(label) + '">&#8943;</button>' +
      '<span class="tc-menu" role="menu" hidden>' + itemsHtml + "</span>" +
      "</span>"
    );
  }

  function menuItem(attrs, label, danger) {
    return '<button type="button" role="menuitem" class="tc-menu-item' + (danger ? " is-danger" : "") + '" ' + attrs + ">" + esc(label) + "</button>";
  }

  function closeMenus(refocus) {
    document.querySelectorAll("#teacher-classroom .tc-kebab[aria-expanded='true']").forEach(function (btn) {
      btn.setAttribute("aria-expanded", "false");
      if (btn.nextElementSibling) btn.nextElementSibling.hidden = true;
      if (refocus) btn.focus();
    });
  }

  function toggleMenu(btn) {
    var wasOpen = btn.getAttribute("aria-expanded") === "true";
    closeMenus();
    if (wasOpen) return;
    var list = btn.nextElementSibling;
    list.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    // fixed, so a scrolling table or the screen edge can't clip it
    var r = btn.getBoundingClientRect();
    var w = list.offsetWidth;
    var h = list.offsetHeight;
    var top = r.bottom + 4;
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    list.style.top = top + "px";
    list.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + "px";
    var first = list.querySelector("button");
    if (first) first.focus();
  }

  // rendering: stream

  function renderStream(c) {
    var posts = classPosts(c.id);
    var list = posts.length
      ? '<ul class="tc-list">' +
        posts
          .map(function (p) {
            var link = p.resource_link
              ? '<a class="tc-link-chip" href="' + esc(p.resource_link) + '" target="_blank" rel="noopener noreferrer">' +
                icon("link") + "<span>" + esc(p.resource_link.replace(/^https?:\/\//i, "")) + "</span></a>"
              : "";
            return (
              '<li class="tc-post">' +
              '  <div class="tc-post-head">' +
              avatar(p.author_name) +
              '    <div class="tc-post-who"><strong>' + esc(p.author_name || "Teacher") + "</strong>" +
              '      <span class="section-note">' + esc(niceDate(p.created_at)) + "</span></div>" +
              '    <button type="button" class="tc-icon-btn tc-icon-btn--danger" data-tc-delete-post="' + esc(p.id) +
                   '" aria-label="Delete post: ' + esc(p.title) + '">' + icon("trash") + "</button>" +
              "  </div>" +
              '  <h4 class="tc-post-title">' + esc(p.title) + "</h4>" +
              '  <p class="tc-post-body">' + esc(p.content) + "</p>" +
              link +
              "</li>"
            );
          })
          .join("") +
        "</ul>"
      : emptyState("Nothing posted yet", "Announcements and materials you share appear here for your students.", "");

    $("tc-panel-stream").innerHTML = composer("post", c) + list;
  }

  // rendering: classwork (Open / Closed groups)

  function isClosed(t) {
    if (t.closed_at) return true;
    var d = dueDate(t.due_at);
    return Boolean(d && !isNaN(d) && d < new Date());
  }

  function timeLeft(d) {
    var ms = d - Date.now();
    if (ms <= 0) return "closing";
    var m = Math.floor(ms / 60000);
    var h = Math.floor(m / 60);
    if (h >= 24) return Math.floor(h / 24) + "d " + (h % 24) + "h left";
    if (h >= 1) return h + "h " + (m % 60) + "m left";
    return Math.max(1, m) + "m left";
  }

  function lateRule(t) {
    if (t.late_policy === "reject") return "no late work";
    if (t.late_policy === "accept") return "late work accepted";
    return "late work loses " + Number(t.late_penalty_pct || 0) + "% a day";
  }

  // "Closed" only when late work is refused. a late-penalty task is "Past due" while work is still taken,
  // and once the penalty has reached 100% a late turn-in is worth 0
  function pastDueRule(t, d) {
    var pct = Number(t.late_penalty_pct || 0);
    if (t.late_policy === "penalty" && pct > 0 && d && !isNaN(d)) {
      var days = Math.ceil((Date.now() - d) / 86400000);
      if (days * pct >= 100) return "late work now earns 0";
    }
    return lateRule(t);
  }

  function taskMeta(t, closed) {
    var d = dueDate(t.due_at);
    var valid = d && !isNaN(d);
    var word = t.late_policy === "reject" ? "Closed" : "Past due";
    var when;
    if (!valid) when = closed ? "Closed" : "No deadline";
    else if (closed) when = word + " " + (sameDay(d, new Date()) ? "today " + clock(d) : shortDate(d));
    else when = "Due " + longDate(d) + " · " + clock(d);
    return when + " · " + (closed ? pastDueRule(t, d) : lateRule(t)) + " · " + points(t.max_score);
  }

  // weighted class: which category the task is in
  function categoryTag(c, t) {
    var g = gradingOf(c);
    if (g.mode !== "weighted") return "";
    var name = t.category_name;
    if (!name && t.category_id != null) {
      var hit = g.categories.filter(function (k) { return String(k.id) === String(t.category_id); })[0];
      name = hit ? hit.name : "";
    }
    return ' <span class="gr-cat-tag' + (name ? "" : " is-none") + '">' + esc(name || "No category") + "</span>";
  }

  function taskRow(c, t, classSize) {
    var closed = isClosed(t);
    var d = dueDate(t.due_at);
    var valid = d && !isNaN(d);
    var st = taskStats(t, classSize);
    var pctIn = st.total ? Math.min(100, Math.round((st.inCount / st.total) * 100)) : 0;
    var pctMiss = st.total ? Math.min(100 - pctIn, Math.round((st.missing / st.total) * 100)) : 0;
    var left;
    var right;
    if (!closed) {
      left = st.inCount + " of " + st.total + " turned in";
      right = valid ? timeLeft(d) : "";
    } else if (st.known) {
      left = st.inCount + " in · " + st.missing + " missing";
      right = st.toGrade ? st.toGrade + " to grade" : (st.inCount ? "all graded" : "");
    } else {
      left = st.inCount + " of " + st.total + " turned in";
      right = st.toGrade ? st.toGrade + " to grade" : "";
    }
    var grade = st.toGrade ? "Grade " + st.toGrade : "View";
    var files = window.classroomTasks ? window.classroomTasks.attachmentsHtml(t, "Files for students") : "";
    return (
      '<li class="tcw-row">' +
      '<div class="tcw-date' + (closed ? "" : " is-open") + '" aria-hidden="true">' +
      (valid
        ? "<small>" + esc(d.toLocaleDateString(undefined, { weekday: "short" })) + "</small><b>" + d.getDate() + "</b>"
        : "<small>No</small><b>–</b>") +
      "</div>" +
      '<div class="tcw-main"><h4 class="tcw-title">' + esc(t.title) + "</h4>" +
      '<p class="tcw-meta">' + esc(taskMeta(t, closed)) + categoryTag(c, t) + "</p>" + files + "</div>" +
      '<div class="tcw-prog"><p><span>' + esc(left) + "</span>" +
      (right ? '<span class="' + (closed && !st.toGrade ? "is-quiet" : "") + '">' + esc(right) + "</span>" : "") + "</p>" +
      '<div class="tcw-bar" role="img" aria-label="' + st.inCount + " of " + st.total + " turned in" + (st.missing ? ", " + st.missing + " missing" : "") + '">' +
      '<i style="width:' + pctIn + '%"></i><u style="width:' + pctMiss + '%"></u></div></div>' +
      '<div class="tcw-acts">' +
      '<button type="button" class="btn tc-btn-sm tcw-grade" data-tc-review="' + esc(c.id) + '"' +
        (st.inCount ? "" : " disabled") + ' aria-label="' + esc(grade + ": " + t.title) + '">' + esc(grade) + "</button>" +
      menu("Actions for " + t.title,
        menuItem('data-tc-edit-task="' + esc(t.id) + '"', "Edit task") +
        menuItem('data-tc-delete-task="' + esc(t.id) + '"', "Delete task", true)) +
      "</div>" +
      "</li>"
    );
  }

  function renderClasswork(c) {
    $("tc-panel-classwork").innerHTML = composer("task", c) + '<div id="tc-cw-list"></div>';
    renderClassworkList(c);
  }

  function renderClassworkList(c) {
    var box = $("tc-cw-list");
    if (!box) return;
    var tasks = classTasks(c.id);
    if (!tasks.length) {
      box.innerHTML = emptyState("No tasks assigned yet", "Tasks you assign show up for every student in this class.", "");
      return;
    }
    var size = classStudents(c.id).length;
    var group = function (label, list) {
      if (!list.length) return "";
      return '<section class="tcw-group"><h3 class="tc-label-up">' + label + "</h3>" +
        '<ul class="tcw-list">' + list.map(function (t) { return taskRow(c, t, size); }).join("") + "</ul></section>";
    };
    box.innerHTML =
      group("Open", tasks.filter(function (t) { return !isClosed(t); })) +
      group("Past due", tasks.filter(isClosed));
  }

  // rendering: people (join requests, then the roster)

  function renderPeople(c) {
    var people = classStudents(c.id);
    var gb = gbFor(c.id);
    var standing = {};
    if (gb) gb.students.forEach(function (s) { standing[s.student_id] = s; });
    var total = gb ? gb.assignments.length : classTasks(c.id).length;

    // students who entered the code wait here until the teacher lets them in
    var waitingList = requestsFor(c.id);
    var waitingHead = waitingList.length > 1
      ? '<div class="tcp-req-head"><b>' + esc(plural(waitingList.length, "join request")) + "</b>" +
        '<button type="button" class="btn btn-primary tc-btn-sm" data-tc-approve-all>Approve all (' + waitingList.length + ")</button></div>"
      : "";
    var waitingHtml = waitingHead + waitingList.map(function (r) {
      return (
        '<div class="tcp-req" role="group" aria-label="Join request from ' + esc(r.student_name) + '">' +
        avatar(r.student_name) +
        '<div class="tcp-req-txt"><b>' + esc(r.student_name) + " wants to join</b>" +
        "<small>" + (r.student_email ? esc(r.student_email) + " · " : "") + "asked " + esc(agoText(r.requested_at)) +
        " · open work will be assigned, past work excused</small></div>" +
        '<div class="tcp-req-acts">' +
        '<button type="button" class="btn tc-btn-sm" data-tc-decline="' + esc(r.id) + '">Decline</button>' +
        '<button type="button" class="btn btn-primary tc-btn-sm" data-tc-approve="' + esc(r.id) + '">Approve</button>' +
        "</div></div>"
      );
    }).join("");

    var body;
    if (!people.length) {
      body = emptyState(
        "No students yet",
        "Students join by entering the class code " + c.class_code + " on their Classroom page.",
        '<button type="button" class="btn" data-tc-copy="' + esc(c.class_code) + '">' + icon("copy") + "<span>Copy code</span></button>"
      );
    } else {
      body =
        '<div class="tcp-panel">' +
        '<div class="tcp-row tcp-head" aria-hidden="true"><span>' + plural(people.length, "student") +
        "</span><span>Turned in</span><span>Average</span><span>Status</span><span></span></div>" +
        '<ul class="tcp-list">' +
        people.map(function (s) {
          var g = standing[s.id];
          var turned = "—";
          var avg = "—";
          var status = '<span class="tcp-ok">—</span>';
          if (g) {
            var inN = 0;
            Object.keys(g.work || {}).forEach(function (k) {
              var w = g.work[k];
              if (w && (w.status === "graded" || w.status === "submitted")) inN++;
            });
            turned = inN + " of " + total;
            avg = g.average == null ? "—" : fmt(g.average) + "%";
            status = g.at_risk.length
              ? '<span class="tcp-risk" title="' + esc(g.at_risk.join(" · ")) + '">At risk' +
                (g.missing ? " · " + g.missing + " missing" : "") + "</span>"
              : '<span class="tcp-ok">On track</span>';
          }
          return (
            '<li class="tcp-row">' +
            '<div class="tcp-who">' + avatar(s.name) + "<div><b>" + esc(s.name) + "</b>" +
            (s.email ? "<small>" + esc(s.email) + "</small>" : "") + "</div></div>" +
            '<span class="tcp-nums">' +
            '<span class="tcp-num" data-label="Turned in">' + esc(turned) + '<i class="sr-only"> turned in</i></span>' +
            '<span class="tcp-num" data-label="Average">' + esc(avg) + '<i class="sr-only"> average</i></span>' +
            "</span>" +
            '<span class="tcp-status">' + status + "</span>" +
            '<span class="tcp-menu">' +
            menu("Actions for " + s.name, menuItem('data-tc-remove-student="' + esc(s.id) + '" data-tc-name="' + esc(s.name) + '"', "Remove from class", true)) +
            "</span></li>"
          );
        }).join("") +
        "</ul></div>";
    }

    $("tc-panel-people").innerHTML = waitingHtml + body;
  }

  // the late rule for a task. the server applies it; the form only sets it
  function latePolicyFields(prefix, t) {
    var policy = t.late_policy || "penalty";
    var opt = function (value, label) {
      return '<option value="' + value + '"' + (policy === value ? " selected" : "") + ">" + label + "</option>";
    };
    return (
      '<div class="tc-field"><label for="' + prefix + '-policy">Late work</label>' +
      '<select id="' + prefix + '-policy" name="late_policy">' +
      opt("penalty", "Accept with a penalty") + opt("accept", "Accept, no penalty") + opt("reject", "Don't accept") +
      "</select></div>" +
      '<div class="tc-field" data-tc-pct-field' + (policy === "penalty" ? "" : " hidden") + '><label for="' + prefix + '-pct">Penalty per day late (%)</label>' +
      '<input id="' + prefix + '-pct" name="late_penalty_pct" type="number" min="0" max="100" step="1" value="' +
      esc(String(t.late_penalty_pct != null ? Number(t.late_penalty_pct) : 10)) + '" /></div>'
    );
  }

  // rendering: gradebook (students x assignments, from api/gradebook.php)

  var gradebookSeq = 0;

  function lateTag(w) {
    var parts = [w.days_late > 0 ? plural(w.days_late, "day") + " late" : "Late"];
    if (w.penalty_pct > 0) parts.push("−" + fmt(w.penalty_pct) + "%");
    return '<span class="tcg-late">' + esc(parts.join(" · ")) + "</span>";
  }

  function gradebookCell(w, a, student) {
    if (!w) return '<td class="tcg-c"><div class="tcg-cell"><span class="tcg-quiet">–</span></div></td>';
    var body = "";
    var actions = "";
    var who = student.name + "'s " + a.title;
    if (w.status === "graded") {
      body = '<span class="tcg-score">' + esc(fmt(w.score)) + "<small> /" + esc(fmt(w.max_score)) + "</small></span>";
      if (w.correction) {
        // the super admin corrected it on the record; the teacher can no longer regrade it
        body += '<span class="tcg-quiet">Corrected · was ' + esc(w.correction.original_score == null ? "–" : fmt(w.correction.original_score)) + "</span>";
      } else if (w.is_late || w.penalty_pct > 0) {
        body += lateTag(w);
      }
    } else if (w.status === "submitted") {
      // turned-in work is graded right here, in the same dialog as the Submissions page
      body = '<button type="button" class="tcg-grade" data-tc-grade="' + esc(w.submission_id) + '" aria-label="Grade ' + esc(who) + '">Grade</button>' +
        '<span class="tcg-quiet">turned in ' + esc(sinceText(w.submitted_at)) + "</span>" + (w.is_late ? lateTag(w) : "");
    } else if (w.status === "missing") {
      body = '<span class="tcg-miss">Missing</span>';
    } else if (w.status === "excused") {
      body = '<span class="tcg-quiet">Excused</span>';
      actions = menu("Actions for " + who,
        menuItem('data-tc-unexcuse="' + esc(a.task_id + ":" + student.student_id) + '" data-tc-name="' + esc(student.name) + '"', "Undo excuse"));
    } else {
      body = '<span class="tcg-quiet">Not turned in yet</span>';
    }
    if (w.status === "assigned" || w.status === "missing") {
      actions = menu("Actions for " + who,
        menuItem('data-tc-excuse="' + esc(a.task_id + ":" + student.student_id) + '" data-tc-name="' + esc(student.name) + '"', "Excuse"));
    }
    var tip = student.name + " · " + a.title + ": " + w.status_label +
      (w.correction ? " · Corrected by the super admin: " + w.correction.reason : "");
    return '<td class="tcg-c" title="' + esc(tip) + '"><div class="tcg-cell">' + body + "</div>" + actions + "</td>";
  }

  // "Past due Dec 5 · −10%/day" / "Closed Dec 5 · no late work" / "Due Fri 9:36 am · no late work"
  function columnNote(a) {
    var d = dueDate(a.due_at);
    var valid = d && !isNaN(d);
    var rule = a.late_policy === "reject" ? "no late work"
      : a.late_policy === "accept" ? "late work accepted"
      : "−" + Number(a.late_penalty_pct || 0) + "%/day";
    var when;
    if (!valid) when = a.closed ? "Closed" : "No deadline";
    else if (a.closed) when = (a.late_policy === "reject" ? "Closed " : "Past due ") + (sameDay(d, new Date()) ? "today " + clock(d) : shortDate(d));
    else when = "Due " + d.toLocaleDateString(undefined, { weekday: "short" }) + " " + clock(d);
    return when + " · " + rule;
  }

  // the category of a gradebook column: from the column itself, else its task, else the class's list
  function categoryNameOf(a, grading) {
    if (a.category_name) return a.category_name;
    var id = a.category_id;
    if (id == null) {
      var t = state.tasks.filter(function (x) { return String(x.id) === String(a.task_id); })[0];
      if (t) { if (t.category_name) return t.category_name; id = t.category_id; }
    }
    var hit = id == null ? null : grading.categories.filter(function (k) { return String(k.id) === String(id); })[0];
    return hit ? hit.name : "";
  }

  // hover text for a standing: each category's average
  function standTip(s) {
    if (s.mode !== "weighted" || !Array.isArray(s.categories) || !s.categories.length) return "";
    var tip = s.categories.map(function (k) {
      return k.name + " (" + k.weight + "%): " + (k.average == null ? "nothing yet" : fmt(k.average) + "%");
    }).join("\n");
    return ' title="' + esc(tip) + '"';
  }

  function gradebookHtml(data) {
    var atRisk = data.students.filter(function (s) { return s.at_risk.length; }).length;
    var grading = gradingOf(data.grading ? data : findClass(data.class && data.class.id));
    var weighted = grading.mode === "weighted";
    var cols = data.assignments.map(function (a) {
      var cat = weighted ? categoryNameOf(a, grading) : "";
      return '<th scope="col" class="tcg-col"><span class="tcg-col-title">' + esc(a.title) + "</span>" +
        (weighted ? '<small class="gr-col-cat' + (cat ? "" : " is-none") + '">' + esc(cat || "No category") + "</small>" : "") +
        "<small>" + esc(columnNote(a)) + "</small></th>";
    }).join("");
    var uncat = weighted ? Number(data.uncategorized_tasks || 0) : 0;
    var warn = uncat > 0
      ? '<p class="gr-warn" role="status">' + (uncat === 1
          ? "1 assignment has no category, so it doesn't count. Open Grading to put it in one."
          : uncat + " assignments have no category, so they don't count. Open Grading to put them in one.") + "</p>"
      : "";

    var rows = data.students.map(function (s) {
      // why they're at risk is in the tooltip and for screen readers
      var why = s.at_risk.join(" · ");
      var risk = s.at_risk.length
        ? '<span class="tc-tag tc-tag--risk" title="' + esc(why) + '">At risk</span><span class="sr-only">: ' + esc(why) + "</span>"
        : "";
      var avg = s.average == null ? null : Number(s.average);
      var bar = '<span class="tcg-bar' + (s.at_risk.length ? " is-warn" : "") + '"><i style="width:' + (avg == null ? 0 : Math.max(2, Math.min(100, avg))) + '%"></i></span>';
      return (
        '<tr data-risk="' + (s.at_risk.length ? "1" : "0") + '" data-missing="' + (s.missing ? "1" : "0") + '">' +
        '<th scope="row" class="tcg-who"><div class="tcg-who-in">' + avatar(s.name) + "<div><b>" + esc(s.name) + "</b> " + risk +
        '<div class="tcg-stand">' + bar + "<span" + standTip(s) + ">" + (avg == null ? "No grades yet" : esc(fmt(avg)) + "%" + (s.college ? " · " + esc(s.college) : "")) +
        (s.missing ? " · " + s.missing + " missing" : "") + "</span></div></div></div></th>" +
        data.assignments.map(function (a) { return gradebookCell(s.work[a.task_id], a, s); }).join("") +
        "</tr>"
      );
    }).join("");

    var foot = data.assignments.map(function (a) {
      var inN = 0;
      var total = 0;
      var pcts = [];
      data.students.forEach(function (s) {
        var w = s.work[a.task_id];
        if (!w || w.status === "excused") return;
        total++;
        if (w.status === "graded" || w.status === "submitted") inN++;
        if (w.status === "graded" && Number(w.max_score) > 0) pcts.push((Number(w.score) / Number(w.max_score)) * 100);
      });
      var avg = pcts.length ? Math.round(pcts.reduce(function (x, y) { return x + y; }, 0) / pcts.length) + "%" : "—";
      return "<td>" + esc(avg) + " · " + inN + " of " + total + " in</td>";
    }).join("");

    var seg = function (key, label) {
      return '<button type="button" data-tc-filter="' + key + '" aria-pressed="' + (state.gbFilter === key ? "true" : "false") + '">' + label + "</button>";
    };
    return (
      warn +
      '<div class="tcg-tools">' +
      '<div class="tcg-seg" role="group" aria-label="Filter students">' +
      seg("all", "All students") + seg("risk", "At risk · " + atRisk) + seg("missing", "Has missing work") + "</div>" +
      '<div class="tcg-legend" aria-hidden="true"><span><i class="is-grade"></i>Needs grading</span><span><i class="is-late"></i>Late</span><span><i class="is-miss"></i>Missing</span></div>' +
      "</div>" +
      '<div class="tc-panel-box tcg-panel"><div class="tcg-scroll"><table class="tcg-table">' +
      '<caption class="sr-only">Gradebook for ' + esc(data.class.title) + "</caption>" +
      '<thead><tr><th scope="col" class="tcg-corner" title="' + (weighted ? "Standing = weighted average of the categories" : "Standing = average of graded and missing work") + '">Student</th>' + cols + "</tr></thead>" +
      "<tbody>" + rows + '<tr class="tcg-empty" hidden><td colspan="' + (data.assignments.length + 1) + '">No students match this filter.</td></tr></tbody>' +
      '<tfoot><tr><th scope="row" class="tcg-foot-label">Class average</th>' + foot + "</tr></tfoot>" +
      "</table></div></div>"
    );
  }

  function applyFilter() {
    var panel = $("tc-panel-gradebook");
    var f = state.gbFilter;
    var shown = 0;
    panel.querySelectorAll("tbody tr[data-risk]").forEach(function (tr) {
      var show = f === "all" ||
        (f === "risk" && tr.getAttribute("data-risk") === "1") ||
        (f === "missing" && tr.getAttribute("data-missing") === "1");
      tr.hidden = !show;
      if (show) shown++;
    });
    var none = panel.querySelector(".tcg-empty");
    if (none) none.hidden = shown > 0;
    panel.querySelectorAll("[data-tc-filter]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-tc-filter") === f ? "true" : "false");
    });
  }

  function drawGradebook(data) {
    var panel = $("tc-panel-gradebook");
    if (!data.students.length || !data.assignments.length) {
      panel.innerHTML = emptyState(
        data.students.length ? "No assignments yet" : "No students yet",
        data.students.length ? "Assign work in Classwork and it appears here for every student." : "Students appear here once they join with the class code.",
        "");
      return;
    }
    panel.innerHTML = gradebookHtml(data);
    applyFilter();
  }

  // the gradebook feeds the header figures, the progress in Classwork and the roster too
  function renderGradebook(c) {
    var panel = $("tc-panel-gradebook");
    var seq = ++gradebookSeq;
    var cached = gbFor(c.id);
    if (cached) drawGradebook(cached);
    else panel.innerHTML = '<p class="section-note">Loading the gradebook…</p>';
    getJson(GRADEBOOK_API + "?view=class&class_id=" + encodeURIComponent(c.id))
      .then(function (data) {
        if (seq !== gradebookSeq) return;
        closeMenus();
        state.gb = data;
        renderFigs(c);
        renderClassworkList(c);
        renderPeople(c);
        drawGradebook(data);
      })
      .catch(function (err) {
        if (seq === gradebookSeq && !cached) panel.innerHTML = emptyState("Could not load the gradebook", err.message, "");
      });
  }

  // navigation

  // the URL follows the open class and tab (#teacher-classroom/class/12/tab/people), so refresh and
  // Back keep your place. a new class is a history step, a tab change replaces the current one
  function syncHash(replace) {
    var section = $("teacher-classroom");
    if (!section || section.hidden || !state.openClassId) return;
    var hash = "#teacher-classroom/class/" + state.openClassId + (state.tab && state.tab !== "stream" ? "/tab/" + state.tab : "");
    if (location.hash !== hash) history[replace ? "replaceState" : "pushState"](null, "", hash);
  }

  // a link to a class opens it once the class list is here; one that doesn't match (an old or deleted class) just shows the list
  function takeRoute() {
    var r = state.route;
    state.route = null;
    if (r && findClass(r.id)) {
      state.openClassId = String(r.id);
      state.tab = r.tab;
    }
  }

  function routeTo(target) {
    var p = target && target.section === "teacher-classroom" ? target.path : null;
    if (!p || p[0] !== "class" || !p[1]) return;
    state.route = { id: p[1], tab: p[2] === "tab" && TABS.indexOf(p[3]) !== -1 ? p[3] : "stream" };
    if (state.loaded) { takeRoute(); render(); }
  }

  function openClass(id, tab) {
    state.openClassId = String(id);
    state.tab = tab || "stream";
    syncHash(false);
    render();
    window.scrollTo({ top: 0 });
    var heading = $("tc-class-title");
    if (heading) heading.focus({ preventScroll: true });
  }

  function backToList() {
    var lastId = state.openClassId;
    state.openClassId = null;
    if (location.hash.indexOf("#teacher-classroom/") === 0) history.pushState(null, "", "#teacher-classroom");
    render();
    var btn = document.querySelector('[data-tc-open="' + lastId + '"]');
    if (btn) btn.focus();
  }

  function showTab(name, focus) {
    state.tab = name;
    syncHash(true);
    TABS.forEach(function (t) {
      var tab = $("tc-tab-" + t);
      var panel = $("tc-panel-" + t);
      var on = t === name;
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.tabIndex = on ? 0 : -1;
      panel.hidden = !on;
    });
    if (focus) $("tc-tab-" + name).focus();
  }

  // forms

  function formError(form, message) {
    var el = form.querySelector(".form-message");
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  function fieldError(form, input, message) {
    formError(form, message);
    input.setAttribute("aria-invalid", "true");
    input.addEventListener("input", function clear() {
      input.removeAttribute("aria-invalid");
      input.removeEventListener("input", clear);
    });
    input.focus();
  }

  function busy(form, isBusy, label) {
    var btn = form.querySelector('button[type="submit"]');
    if (!btn) return;
    if (isBusy) {
      btn.dataset.label = btn.textContent;
      btn.textContent = label || "Saving…";
    } else if (btn.dataset.label) {
      btn.textContent = btn.dataset.label;
    }
    btn.disabled = isBusy;
  }

  function expand(kind) {
    var form = document.querySelector('[data-tc-form="' + kind + '"]');
    if (!form) return;
    form.hidden = false;
    // the task form's file box (the form is rebuilt on every render, so is the picker)
    var filesBox = form.querySelector("[data-tc-task-files]");
    if (filesBox && window.classroomTasks && !filesBox.dataset.ready) {
      filesBox.dataset.ready = "1";
      state.taskFiles = window.classroomTasks.filePicker(filesBox, function (message) {
        formError(form, message);
      });
    }
    var trigger = document.querySelector('[data-tc-expand="' + kind + '"]');
    if (trigger) trigger.hidden = true;   // the open form replaces its button
    $("tc-assign").hidden = true;         // its Post / Assign button is the green one now
    var first = form.querySelector("input, textarea");
    if (first) first.focus();
  }

  function collapse(kind) {
    var form = document.querySelector('[data-tc-form="' + kind + '"]');
    if (!form) return;
    form.reset();
    formError(form, "");
    if (kind === "task" && state.taskFiles) state.taskFiles.reset();
    form.hidden = true;
    $("tc-assign").hidden = false;
    var trigger = kind === "task" ? $("tc-assign") : document.querySelector('[data-tc-expand="' + kind + '"]');
    if (trigger) {
      trigger.hidden = false;
      trigger.focus();
    }
  }

  function submitPost(form) {
    var f = form.elements;
    var data = {
      action: "create_post",
      classroom_id: Number(state.openClassId),
      title: f.title.value.trim(),
      content: f.content.value.trim(),
      resource_link: f.resource_link.value.trim()
    };
    if (!data.title) return fieldError(form, f.title, "Give the post a title.");
    if (!data.content) return fieldError(form, f.content, "Write a message for your students.");
    formError(form, "");
    busy(form, true, "Posting…");
    post(CLASS_API, data)
      .then(function () {
        toast("Posted to the class.");
        state.tab = "stream";
        return loadAll();
      })
      .catch(function (err) {
        busy(form, false);
        formError(form, err.message);
      });
  }

  function submitTask(form) {
    var f = form.elements;
    var data = {
      action: "create_task",
      classroom_id: Number(state.openClassId),
      title: f.title.value.trim(),
      due_at: f.due_at.value,
      late_policy: f.late_policy.value,
      late_penalty_pct: f.late_penalty_pct.value,
      max_score: f.max_score.value,
      description: f.description.value.trim()
    };
    if (!data.title) return fieldError(form, f.title, "Give the task a title.");
    if (!data.due_at) return fieldError(form, f.due_at, "Set a deadline. Work not turned in by then is marked Missing.");
    if (!(Number(data.max_score) >= 1)) return fieldError(form, f.max_score, "Points must be at least 1.");
    if (!data.description) return fieldError(form, f.description, "Add instructions so students know what to submit.");
    if (f.category_id) {
      if (!f.category_id.value) return fieldError(form, f.category_id, "Pick a category. This class is graded by category.");
      data.category_id = Number(f.category_id.value);
    }
    formError(form, "");
    var files = state.taskFiles ? state.taskFiles.files() : [];
    var request;
    if (files.length) {
      var body = new FormData();
      Object.keys(data).forEach(function (k) { body.append(k, data[k]); });
      files.forEach(function (file) { body.append("files[]", file); });
      request = postForm(TASK_API, body);
    } else {
      request = post(TASK_API, data);
    }
    busy(form, true, files.length ? "Uploading…" : "Assigning…");
    request
      .then(function () {
        toast("Task assigned.");
        state.tab = "classwork";
        syncOtherPages();
        return loadAll();
      })
      .catch(function (err) {
        busy(form, false);
        formError(form, err.message);
      });
  }

  // dialog (create / edit class, confirm deletes)

  var dialogSave = null;

  function openDialog(opts) {
    var dialog = $("tc-dialog");
    $("tc-dialog-title").textContent = opts.title;
    $("tc-dialog-sub").textContent = opts.subtitle || "";
    $("tc-dialog-sub").hidden = !opts.subtitle;
    $("tc-dialog-fields").innerHTML = opts.fieldsHtml || "";
    $("tc-dialog-error").hidden = true;
    var save = $("tc-dialog-save");
    save.textContent = opts.saveLabel || "Save";
    save.disabled = false;
    save.classList.toggle("tc-btn-danger-solid", Boolean(opts.danger));
    dialogSave = opts.onSave;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    var first = $("tc-dialog-fields").querySelector("input, textarea");
    (first || save).focus();
  }

  function closeDialog() {
    var dialog = $("tc-dialog");
    if (dialog.open) dialog.close();
    dialogSave = null;
  }

  function dialogFail(message) {
    var el = $("tc-dialog-error");
    el.textContent = message;
    el.hidden = false;
    $("tc-dialog-save").disabled = false;
  }

  function classFields(c) {
    c = c || {};
    return (
      '<div class="tc-field tc-field--full"><label for="tc-f-title">Class name</label>' +
      '<input id="tc-f-title" name="title" maxlength="150" required placeholder="e.g. Data Structures" value="' + esc(c.title) + '" /></div>' +
      '<div class="tc-field"><label for="tc-f-subject">Subject</label>' +
      '<input id="tc-f-subject" name="subject" maxlength="100" placeholder="e.g. CMPE 201" value="' + esc(c.subject) + '" /></div>' +
      '<div class="tc-field"><label for="tc-f-section">Section <span class="tc-optional">optional</span></label>' +
      '<input id="tc-f-section" name="section" maxlength="60" placeholder="e.g. BSIT 2-A" value="' + esc(c.section) + '" /></div>' +
      (c.id ? "" :
        '<div class="tc-field"><label for="tc-f-term">Term <span class="tc-optional">optional</span></label>' +
        '<input id="tc-f-term" name="term" maxlength="40" placeholder="e.g. 2nd Sem 2026-2027" /></div>')
    );
  }

  function readClassFields() {
    return {
      title: $("tc-f-title").value.trim(),
      subject: $("tc-f-subject").value.trim(),
      section: $("tc-f-section").value.trim()
    };
  }

  function createClassDialog() {
    openDialog({
      title: "Create class",
      subtitle: "Students join with the code you get after creating it.",
      saveLabel: "Create class",
      fieldsHtml: classFields(),
      onSave: function () {
        var f = readClassFields();
        if (!f.title) return dialogFail("Enter a class name.");
        var term = $("tc-f-term") ? $("tc-f-term").value.trim() : "";
        return post(CLASS_API, { action: "create_class", title: f.title, subject: f.subject, section: f.section, term: term })
          .then(function (data) {
            closeDialog();
            toast("Class created. Share code " + data.class_code + " with your students.");
            return loadAll().then(function () { openClass(data.id, "people"); });
          });
      }
    });
  }

  function editClassDialog(c) {
    openDialog({
      title: "Edit class",
      subtitle: "The class code stays the same.",
      saveLabel: "Save changes",
      fieldsHtml: classFields(c),
      onSave: function () {
        var f = readClassFields();
        if (!f.title) return dialogFail("Enter a class name.");
        if (!f.subject) return dialogFail("Enter a subject.");
        return post(CLASS_API, { action: "update_class", id: Number(c.id), title: f.title, subject: f.subject, section: f.section })
          .then(function () {
            closeDialog();
            toast("Class updated.");
            return loadAll();
          });
      }
    });
  }

  // grading: how a class turns grades into a standing (simple average or weighted by category)

  var GRADING_PRESETS = [
    { label: "Class standing 60 / Major exams 40", rows: [["Class standing", 60], ["Major exams", 40]] },
    { label: "Quizzes 30 / Participation 10 / Projects 20 / Major exam 40", rows: [["Quizzes", 30], ["Participation", 10], ["Projects", 20], ["Major exam", 40]] },
    { label: "Written works 30 / Performance tasks 50 / Quarterly assessment 20", rows: [["Written works", 30], ["Performance tasks", 50], ["Quarterly assessment", 20]] }
  ];
  var MAX_CATEGORIES = 8;

  // a class that hasn't got the field yet (older server) is a simple average
  function gradingOf(c) {
    var g = c && c.grading;
    return {
      mode: g && g.mode === "weighted" ? "weighted" : "average",
      scale: g && g.scale === "college" ? "college" : "percent",
      categories: g && Array.isArray(g.categories) ? g.categories : []
    };
  }

  // the Category select on the assignment forms: only for a weighted class
  function categoryField(prefix, c, selected) {
    var g = gradingOf(c);
    if (g.mode !== "weighted" || !g.categories.length) return "";
    var opts = '<option value="">Choose a category</option>' + g.categories.map(function (k) {
      return '<option value="' + esc(k.id) + '"' + (selected != null && String(selected) === String(k.id) ? " selected" : "") + ">" +
        esc(k.name) + " (" + esc(k.weight) + "%)</option>";
    }).join("");
    return '<div class="tc-field"><label for="' + prefix + '-cat">Category</label>' +
      '<select id="' + prefix + '-cat" name="category_id" required>' + opts + "</select></div>";
  }

  function gradingDialog(c) {
    var g = gradingOf(c);
    var mode = g.mode;
    var scale = g.scale;
    var rows = g.categories.map(function (k) {
      return { id: k.id, name: k.name, weight: k.weight, tasks: Number(k.task_count || 0) };
    });
    if (!rows.length) rows = [{ id: null, name: "", weight: "", tasks: 0 }];

    function total() {
      return rows.reduce(function (sum, r) { return sum + (Number(r.weight) || 0); }, 0);
    }

    function rowsHtml() {
      return rows.map(function (r, i) {
        return '<div class="gr-row">' +
          '<label class="sr-only" for="gr-name-' + i + '">Category ' + (i + 1) + " name</label>" +
          '<input id="gr-name-' + i + '" class="gr-name" data-gr-name="' + i + '" maxlength="40" placeholder="e.g. Quizzes" value="' + esc(r.name) + '" />' +
          '<label class="sr-only" for="gr-weight-' + i + '">Category ' + (i + 1) + " weight in percent</label>" +
          '<span class="gr-weight"><input id="gr-weight-' + i + '" data-gr-weight="' + i + '" type="number" inputmode="numeric" min="1" max="100" step="1" value="' + esc(r.weight) + '" /><span aria-hidden="true">%</span></span>' +
          '<button type="button" class="gr-remove" data-gr-remove="' + i + '" aria-label="Remove ' + esc(r.name || "category " + (i + 1)) + '"' +
          (r.tasks ? ' title="' + esc(plural(r.tasks, "assignment") + " will have no category") + '"' : "") + ">Remove</button>" +
          "</div>";
      }).join("");
    }

    function totalHtml() {
      var t = total();
      return t === 100 ? "Total: 100%" : "Total: " + t + "%. It needs to be 100%.";
    }

    function paintTotal() {
      var el = $("gr-total");
      if (!el) return;
      el.textContent = totalHtml();
      el.classList.toggle("is-error", total() !== 100);
    }

    function paint() {
      $("gr-rows").innerHTML = rowsHtml();
      $("gr-add").hidden = rows.length >= MAX_CATEGORIES;
      paintTotal();
      paintAssign();
    }

    // assignments with no category (or whose category was just removed): the teacher can file them here,
    // and they are saved together with the categories
    var cTasks = classTasks(c.id);
    var assign = {};   // task id -> the category row chosen for it

    function uncategorized() {
      return cTasks.filter(function (t) {
        return t.category_id == null || !rows.some(function (r) { return r.id && String(r.id) === String(t.category_id); });
      });
    }

    function paintAssign() {
      var box = $("gr-assign");
      if (!box) return;
      var list = mode === "weighted" ? uncategorized() : [];
      if (!list.length) { box.innerHTML = ""; return; }
      var named = rows.filter(function (r) { return String(r.name).trim(); });
      box.innerHTML =
        '<div class="gr-assign"><h4 class="gr-assign-title">Put existing assignments in a category</h4>' +
        '<p class="gr-help">' + (list.length === 1 ? "This assignment has" : "These assignments have") +
        " no category, so they don't count toward the standing until they get one. They are saved together with the categories.</p>" +
        list.map(function (t) {
          var opts = '<option value="">' + (named.length ? "No category yet" : "Name a category above first") + "</option>" +
            rows.map(function (r, i) {
              var label = String(r.name).trim();
              if (!label) return "";
              return '<option value="' + i + '"' + (assign[t.id] === r ? " selected" : "") + ">" + esc(label) + (r.weight ? " (" + esc(r.weight) + "%)" : "") + "</option>";
            }).join("");
          return '<div class="gr-assign-row"><label for="gr-as-' + esc(t.id) + '">' + esc(t.title) + "</label>" +
            '<select id="gr-as-' + esc(t.id) + '" data-gr-assign="' + esc(t.id) + '"' + (named.length ? "" : " disabled") + ">" + opts + "</select></div>";
        }).join("") + "</div>";
    }

    function setMode(m) {
      mode = m;
      $("gr-weighted").hidden = m !== "weighted";
      paintAssign();
      if (m === "weighted") { var first = $("gr-name-0"); if (first && !first.value) first.focus(); }
    }

    openDialog({
      title: "Grading",
      subtitle: c.title,
      saveLabel: "Save grading",
      fieldsHtml:
        '<div class="gr tc-field--full">' +
        '<fieldset class="gr-set"><legend>How is the standing worked out?</legend>' +
        '<label class="gr-choice"><input type="radio" name="gr-mode" value="average"' + (mode === "average" ? " checked" : "") + ' /><span><b>Simple average</b><small>Every assignment counts the same, by its percentage.</small></span></label>' +
        '<label class="gr-choice"><input type="radio" name="gr-mode" value="weighted"' + (mode === "weighted" ? " checked" : "") + ' /><span><b>Weighted by category (your own %)</b><small>Make your own categories and set how much each counts, like Quizzes 20 / Recitation 10 / Projects 30 / Major exams 40.</small></span></label>' +
        "</fieldset>" +
        '<div id="gr-weighted"' + (mode === "weighted" ? "" : " hidden") + ">" +
        '<p class="gr-help">Type your categories and their percentages. They need to add up to 100%.</p>' +
        '<div class="gr-head" aria-hidden="true"><span>Category</span><span>Weight</span><span></span></div>' +
        '<div id="gr-rows"></div>' +
        '<div class="gr-foot"><button type="button" class="btn tc-btn-sm" id="gr-add" data-gr-add>Add category</button>' +
        '<span id="gr-total" class="gr-total" role="status"></span></div>' +
        '<div class="gr-presets" role="group" aria-label="Fill in a common split">' +
        '<span class="gr-presets-label">Or fill in a common split (you can still change the numbers)</span>' +
        GRADING_PRESETS.map(function (p, i) { return '<button type="button" class="gr-preset" data-gr-preset="' + i + '">' + esc(p.label) + "</button>"; }).join("") +
        "</div>" +
        '<p class="gr-help">Missing work counts as 0 in its category. Excused work doesn\'t count. Categories with nothing graded yet are skipped until they have work.</p>' +
        '<div id="gr-assign"></div>' +
        "</div>" +
        '<fieldset class="gr-set"><legend>Scale</legend>' +
        '<label class="gr-choice"><input type="radio" name="gr-scale" value="percent"' + (scale === "percent" ? " checked" : "") + ' /><span><b>Percentage</b></span></label>' +
        '<label class="gr-choice"><input type="radio" name="gr-scale" value="college"' + (scale === "college" ? " checked" : "") + ' /><span><b>Also show college 1.0–5.0</b><small>Shown next to the percentage. 75% is 3.00; below 75% is 5.00.</small></span></label>' +
        "</fieldset></div>",
      onSave: function () {
        var cats = [];
        if (mode === "weighted") {
          var seen = {};
          for (var i = 0; i < rows.length; i++) {
            var name = String(rows[i].name).trim();
            var w = Number(rows[i].weight);
            if (!name) return dialogFail("Give every category a name, or remove the empty row.");
            if (seen[name.toLowerCase()]) return dialogFail("Two categories are named " + name + ". Names must be different.");
            if (!Number.isInteger(w) || w < 1 || w > 100) return dialogFail(name + " needs a whole-number weight from 1 to 100.");
            seen[name.toLowerCase()] = true;
          }
          if (total() !== 100) return dialogFail("The weights total " + total() + "%. They need to total 100%.");
        }
        rows.forEach(function (r) {
          var name = String(r.name).trim();
          if (!name || !Number(r.weight)) return;   // an unused blank row in simple-average mode
          var k = { name: name, weight: Number(r.weight) };
          if (r.id) k.id = Number(r.id);
          cats.push(k);
        });
        var picks = mode === "weighted"
          ? uncategorized().filter(function (t) { return assign[t.id] && rows.indexOf(assign[t.id]) !== -1 && String(assign[t.id].name).trim(); })
          : [];
        return post(CLASS_API, { action: "set_grading", id: Number(c.id), mode: mode, scale: scale, categories: cats })
          .then(function (data) {
            // set_grading doesn't take assignments: file each one with update_task, using the ids it just returned
            var ids = {};
            ((data.grading && data.grading.categories) || []).forEach(function (k) { ids[String(k.name).trim().toLowerCase()] = k.id; });
            var filed = 0;
            var failed = 0;
            var lastError = "";
            return picks.reduce(function (chain, t) {
              return chain.then(function () {
                var id = ids[String(assign[t.id].name).trim().toLowerCase()];
                if (!id) { failed++; return null; }
                return post(TASK_API, {
                  action: "update_task",
                  id: Number(t.id),
                  title: t.title,
                  description: t.description,
                  due_at: toLocalInput(t.due_at),
                  late_policy: t.late_policy,
                  late_penalty_pct: t.late_penalty_pct,
                  max_score: t.max_score,
                  category_id: Number(id),
                  remove_files: []
                }).then(function () { filed++; }).catch(function (err) { failed++; lastError = err.message; });
              });
            }, Promise.resolve()).then(function () {
              closeDialog();
              var msg = data.message || "Grading saved.";
              if (filed) msg += " " + plural(filed, "assignment") + " put in a category.";
              if (failed) msg += " " + plural(failed, "assignment") + " could not be moved" + (lastError ? ": " + lastError : ".");
              toast(msg);
              syncOtherPages();
              return loadAll();
            });
          });
      }
    });

    paint();
    var box = $("tc-dialog-fields").querySelector(".gr");   // rebuilt on every open, so no listeners pile up
    box.addEventListener("input", function (e) {
      var n = e.target.getAttribute("data-gr-name");
      var w = e.target.getAttribute("data-gr-weight");
      if (n != null) { rows[Number(n)].name = e.target.value; paintAssign(); }
      if (w != null) { rows[Number(w)].weight = e.target.value; paintTotal(); paintAssign(); }
    });
    box.addEventListener("change", function (e) {
      if (e.target.name === "gr-mode") setMode(e.target.value);
      if (e.target.name === "gr-scale") scale = e.target.value;
      var pick = e.target.getAttribute && e.target.getAttribute("data-gr-assign");
      if (pick != null) assign[pick] = e.target.value === "" ? null : rows[Number(e.target.value)];
    });
    box.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b || !box.contains(b)) return;
      if (b.hasAttribute("data-gr-add")) {
        if (rows.length >= MAX_CATEGORIES) return;
        rows.push({ id: null, name: "", weight: "", tasks: 0 });
        paint();
        var last = $("gr-name-" + (rows.length - 1));
        if (last) last.focus();
      } else if (b.hasAttribute("data-gr-remove")) {
        var at = Number(b.getAttribute("data-gr-remove"));
        rows.splice(at, 1);
        if (!rows.length) rows.push({ id: null, name: "", weight: "", tasks: 0 });
        paint();
        var next = $("gr-name-" + Math.min(at, rows.length - 1));
        if (next) next.focus();
      } else if (b.hasAttribute("data-gr-preset")) {
        var preset = GRADING_PRESETS[Number(b.getAttribute("data-gr-preset"))];
        // a category with the same name keeps its id, so its assignments stay in it
        var old = {};
        rows.forEach(function (r) { if (r.id) old[String(r.name).trim().toLowerCase()] = r; });
        var picked = {};
        Object.keys(assign).forEach(function (k) { if (assign[k]) picked[k] = String(assign[k].name).trim().toLowerCase(); });
        rows = preset.rows.map(function (p) {
          var prev = old[p[0].toLowerCase()];
          return { id: prev ? prev.id : null, name: p[0], weight: p[1], tasks: prev ? prev.tasks : 0 };
        });
        // a choice follows its category by name; one whose name is gone is dropped
        Object.keys(picked).forEach(function (k) {
          assign[k] = rows.filter(function (r) { return r.name.toLowerCase() === picked[k]; })[0] || null;
        });
        paint();
      }
    });
  }

  // edit a posted task: details, keep or remove its files, add new ones
  function editTaskDialog(t) {
    var removed = [];
    var files = Array.isArray(t.attachments) ? t.attachments : [];
    var fileRows = files
      .map(function (f) {
        return (
          '<div class="ctask-file-chip" data-tc-file-row="' + esc(f.id) + '">' +
          '<span class="ctask-file-name">' + esc(f.file_name) + "</span>" +
          '<button type="button" class="classroom-button" data-tc-file-toggle="' + esc(f.id) +
          '" aria-label="Remove ' + esc(f.file_name) + '">Remove</button></div>'
        );
      })
      .join("");
    openDialog({
      title: "Edit task",
      subtitle: "Students see the changes right away. A later deadline reopens a closed task: Missing work becomes Assigned again.",
      saveLabel: "Save changes",
      fieldsHtml:
        '<div class="tc-field tc-field--full"><label for="tc-e-title">Title</label>' +
        '<input id="tc-e-title" maxlength="150" required value="' + esc(t.title) + '" /></div>' +
        '<div class="tc-field"><label for="tc-e-due">Deadline</label>' +
        '<input id="tc-e-due" type="datetime-local" required value="' + esc(toLocalInput(t.due_at)) + '" /></div>' +
        '<div class="tc-field"><label for="tc-e-max">Points</label>' +
        '<input id="tc-e-max" type="number" min="1" max="1000" step="1" required value="' + esc(String(Number(t.max_score) || 100)) + '" /></div>' +
        latePolicyFields("tc-e", t) +
        categoryField("tc-e", findClass(t.classroom_id), t.category_id) +
        '<div class="tc-field tc-field--full"><label for="tc-e-desc">Instructions</label>' +
        '<textarea id="tc-e-desc" rows="4" required>' + esc(t.description) + "</textarea></div>" +
        (files.length
          ? '<div class="tc-field tc-field--full"><span class="tc-label">Attached files</span>' +
            '<div class="ctask-file-list" data-tc-file-list>' + fileRows + "</div></div>"
          : "") +
        '<div class="tc-field tc-field--full"><span class="tc-label" id="tc-e-files-label">' +
        (files.length ? "Add files" : "Files for students") + ' <span class="tc-optional">optional</span></span>' +
        '<div data-tc-edit-files role="group" aria-labelledby="tc-e-files-label"></div></div>',
      onSave: function () {
        var title = $("tc-e-title").value.trim();
        var maxScore = $("tc-e-max").value;
        var description = $("tc-e-desc").value.trim();
        if (!title) return dialogFail("Give the task a title.");
        if (!$("tc-e-due").value) return dialogFail("Set a deadline.");
        if (!(Number(maxScore) >= 1)) return dialogFail("Points must be at least 1.");
        if (!description) return dialogFail("Add instructions so students know what to submit.");
        if ($("tc-e-cat") && !$("tc-e-cat").value) return dialogFail("Pick a category. This class is graded by category.");

        var data = {
          action: "update_task",
          id: Number(t.id),
          title: title,
          due_at: $("tc-e-due").value,
          late_policy: $("tc-e-policy").value,
          late_penalty_pct: $("tc-e-pct").value,
          max_score: maxScore,
          description: description
        };
        if ($("tc-e-cat")) data.category_id = Number($("tc-e-cat").value);
        var added = picker ? picker.files() : [];
        var request;
        if (added.length) {
          var body = new FormData();
          Object.keys(data).forEach(function (k) { body.append(k, data[k]); });
          removed.forEach(function (id) { body.append("remove_files[]", id); });
          added.forEach(function (file) { body.append("files[]", file); });
          $("tc-dialog-save").textContent = "Uploading…";
          request = postForm(TASK_API, body);
        } else {
          data.remove_files = removed;
          request = post(TASK_API, data);
        }
        return request
          .then(function () {
            closeDialog();
            toast("Task updated.");
            syncOtherPages();
            return loadAll();
          })
          .catch(function (err) {
            $("tc-dialog-save").textContent = "Save changes";
            throw err;
          });
      }
    });

    // Remove toggles to Undo, so a misclick is easy to take back
    var list = document.querySelector("[data-tc-file-list]");
    if (list) {
      list.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-tc-file-toggle]");
        if (!btn) return;
        var id = Number(btn.getAttribute("data-tc-file-toggle"));
        var row = btn.closest("[data-tc-file-row]");
        var name = row.querySelector(".ctask-file-name");
        var i = removed.indexOf(id);
        if (i === -1) removed.push(id);
        else removed.splice(i, 1);
        var gone = i === -1;
        row.classList.toggle("is-removed", gone);
        btn.textContent = gone ? "Undo" : "Remove";
        btn.setAttribute("aria-label", (gone ? "Keep " : "Remove ") + name.textContent);
        name.setAttribute("aria-label", name.textContent + (gone ? " (will be removed)" : ""));
        if (picker) picker.refresh();   // the file count and limit change
      });
    }
    var box = document.querySelector("[data-tc-edit-files]");
    var picker = box && window.classroomTasks
      ? window.classroomTasks.filePicker(
          box,
          function (message) {
            var el = $("tc-dialog-error");
            el.textContent = message;
            el.hidden = !message;
          },
          // files the task keeps count toward its 10
          function () { return files.length - removed.length; }
        )
      : null;
  }

  function confirmDialog(title, message, saveLabel, run) {
    openDialog({
      title: title,
      fieldsHtml: '<p class="tc-field--full tc-confirm-text">' + esc(message) + "</p>",
      saveLabel: saveLabel,
      danger: true,
      onSave: run
    });
  }

  // events

  function copyCode(code, btn) {
    var done = function () {
      var label = btn.querySelector("span");
      if (!label) return;
      var old = label.textContent;
      label.textContent = "Copied";
      setTimeout(function () { label.textContent = old; }, 1600);
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(code).then(done, function () { toast("Class code: " + code); });
    } else {
      toast("Class code: " + code);
    }
  }

  function bind() {
    var section = $("teacher-classroom");
    if (!section || section.dataset.tcBound) return;
    section.dataset.tcBound = "1";

    $("tc-search").addEventListener("input", function (e) {
      var q = e.target.value.trim();
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(function () { searchClasses(q); }, 250);
    });

    section.addEventListener("click", function (e) {
      var el = e.target.closest("button, a");
      if (!el || !section.contains(el)) return;
      var c = state.openClassId ? findClass(state.openClassId) : null;

      if (el.hasAttribute("data-tc-menu")) return toggleMenu(el);
      if (el.closest(".tc-menu")) closeMenus();   // an item was picked; its action runs below

      if (el.hasAttribute("data-tc-assign")) {
        showTab("classwork", false);
        return expand("task");
      }
      if (el.hasAttribute("data-tc-risk-link")) {
        showTab("gradebook", false);
        state.gbFilter = "risk";
        applyFilter();
        return;
      }
      if (el.hasAttribute("data-tc-filter")) {
        state.gbFilter = el.getAttribute("data-tc-filter");
        return applyFilter();
      }
      if (el.hasAttribute("data-tc-open")) { var oid = el.getAttribute("data-tc-open"); var go = function () { openClass(oid); }; return window.motionExpand ? window.motionExpand(el.closest(".tc-card") || el, go, "#tc-banner") : go(); }
      if (el.hasAttribute("data-tc-back")) return backToList();
      if (el.hasAttribute("data-tc-create")) return createClassDialog();
      if (el.hasAttribute("data-tc-clear-search")) {
        $("tc-search").value = "";
        $("tc-search").focus();
        return searchClasses("");
      }
      if (el.hasAttribute("data-tc-tab")) return showTab(el.getAttribute("data-tc-tab"), false);
      if (el.hasAttribute("data-tc-copy")) return copyCode(el.getAttribute("data-tc-copy"), el);
      if (el.hasAttribute("data-tc-expand")) return expand(el.getAttribute("data-tc-expand"));
      if (el.hasAttribute("data-tc-collapse")) return collapse(el.getAttribute("data-tc-collapse"));
      if (el.hasAttribute("data-tc-dialog-close")) return closeDialog();

      if (el.hasAttribute("data-tc-edit-class") && c) return editClassDialog(c);
      if (el.hasAttribute("data-tc-grading") && c) return gradingDialog(c);

      if (el.hasAttribute("data-tc-delete-class") && c) {
        return confirmDialog(
          "Delete " + c.title + "?",
          "This removes the class, its posts, its tasks and every student submission. Students lose access. This cannot be undone.",
          "Delete class",
          function () {
            return post(CLASS_API, { action: "delete_class", id: Number(c.id) }).then(function () {
              closeDialog();
              toast("Class deleted.");
              state.openClassId = null;
              syncOtherPages();
              return loadAll();
            });
          }
        );
      }

      if (el.hasAttribute("data-tc-approve-all") && c) {
        var queue = requestsFor(c.id);
        var okCount = 0;
        var failCount = 0;
        var lastError = "";
        el.disabled = true;
        el.textContent = "Approving…";
        return queue.reduce(function (chain, r) {
          return chain.then(function () {
            return post(CLASS_API, { action: "approve_join", request_id: Number(r.id) })
              .then(function () { okCount++; })
              .catch(function (err) { failCount++; lastError = err.message; });
          });
        }, Promise.resolve()).then(function () {
          toast(failCount
            ? "Approved " + okCount + " of " + queue.length + ". " + lastError
            : "Approved " + plural(okCount, "student") + ".");
          return loadAll();
        });
      }

      if (el.hasAttribute("data-tc-approve") || el.hasAttribute("data-tc-decline")) {
        var approve = el.hasAttribute("data-tc-approve");
        el.disabled = true;
        return post(CLASS_API, {
          action: approve ? "approve_join" : "decline_join",
          request_id: Number(el.getAttribute(approve ? "data-tc-approve" : "data-tc-decline"))
        })
          .then(function (data) {
            toast(data.message || (approve ? "Approved." : "Declined."));
            return loadAll();
          })
          .catch(function (err) {
            el.disabled = false;
            toast(err.message);
          });
      }

      if (el.hasAttribute("data-tc-remove-student") && c) {
        var studentId = Number(el.getAttribute("data-tc-remove-student"));
        var who = el.getAttribute("data-tc-name") || "this student";
        return confirmDialog(
          "Remove " + who + " from " + c.title + "?",
          "They lose access to the class. Work they haven't turned in is cleared, so it stops counting as missing. " +
            "Work they turned in and their grades stay on record. They can ask to join again with the class code.",
          "Remove student",
          function () {
            return post(CLASS_API, { action: "remove_student", classroom_id: Number(c.id), student_id: studentId }).then(function (data) {
              closeDialog();
              toast(data.message || "Removed.");
              return loadAll();
            });
          }
        );
      }

      if (el.hasAttribute("data-tc-delete-post")) {
        var postId = Number(el.getAttribute("data-tc-delete-post"));
        return confirmDialog("Delete this post?", "Students will no longer see it.", "Delete post", function () {
          return post(CLASS_API, { action: "delete_post", id: postId }).then(function () {
            closeDialog();
            toast("Post deleted.");
            return loadAll();
          });
        });
      }

      if (el.hasAttribute("data-tc-edit-task")) {
        var editing = state.tasks.find(function (x) { return String(x.id) === el.getAttribute("data-tc-edit-task"); });
        if (editing) editTaskDialog(editing);
        return;
      }

      if (el.hasAttribute("data-tc-delete-task")) {
        var taskId = Number(el.getAttribute("data-tc-delete-task"));
        var subs = submissionsFor(taskId).length;
        return confirmDialog(
          "Delete this task?",
          subs
            ? "This also deletes " + plural(subs, "student submission") + " and their grades. This cannot be undone."
            : "Students will no longer see it. This cannot be undone.",
          "Delete task",
          function () {
            return post(TASK_API, { action: "delete_task", id: taskId }).then(function () {
              closeDialog();
              toast("Task deleted.");
              syncOtherPages();
              return loadAll();
            });
          }
        );
      }

      if (el.hasAttribute("data-tc-grade")) {
        if (window.classroomTasks && window.classroomTasks.grade) window.classroomTasks.grade(Number(el.getAttribute("data-tc-grade")));
        return;
      }

      if (el.hasAttribute("data-tc-excuse") && c) {
        var parts = el.getAttribute("data-tc-excuse").split(":");
        return confirmDialog(
          "Excuse " + el.getAttribute("data-tc-name") + "?",
          "This assignment won't count toward their standing, and it can't be marked Missing.",
          "Excuse",
          function () {
            return post(TASK_API, { action: "excuse_work", task_id: Number(parts[0]), student_id: Number(parts[1]) }).then(function () {
              closeDialog();
              toast("Excused.");
              syncOtherPages();
              return loadAll();
            });
          }
        );
      }

      if (el.hasAttribute("data-tc-unexcuse") && c) {
        var uparts = el.getAttribute("data-tc-unexcuse").split(":");
        return confirmDialog(
          "Undo excuse for " + el.getAttribute("data-tc-name") + "?",
          "The assignment counts toward their standing again. If the deadline has passed, it shows as Missing.",
          "Undo excuse",
          function () {
            return post(TASK_API, { action: "unexcuse_work", task_id: Number(uparts[0]), student_id: Number(uparts[1]) }).then(function () {
              closeDialog();
              toast("Excuse removed.");
              syncOtherPages();
              return loadAll();
            });
          }
        );
      }

      if (el.hasAttribute("data-tc-review")) {
        if (window.classroomTasks) window.classroomTasks.showSubmissions(el.getAttribute("data-tc-review"));
        var link = document.querySelector('.primary-nav a[href="#teacher-submissions"]');
        if (link) link.click();
      }
    });

    // the penalty per day only means something for "Accept with a penalty"
    document.addEventListener("change", function (e) {
      var sel = e.target;
      if (!sel || !sel.matches || !sel.matches('select[name="late_policy"]')) return;
      var input = $(String(sel.id).replace(/-policy$/, "-pct"));
      var field = input && input.closest("[data-tc-pct-field]");
      if (field) field.hidden = sel.value !== "penalty";
    });

    // a click anywhere else closes an open ⋯ menu
    section.addEventListener("click", function (e) {
      if (!e.target.closest(".tc-menu-wrap")) closeMenus();
    });
    section.addEventListener("keydown", function (e) {
      var item = e.target.closest ? e.target.closest(".tc-menu") : null;
      if (e.key === "Escape" && document.querySelector(".tc-kebab[aria-expanded='true']")) {
        e.preventDefault();
        closeMenus(true);
      } else if (item && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        var all = Array.prototype.slice.call(item.querySelectorAll("button"));
        var i = all.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1);
        all[(i + all.length) % all.length].focus();
      } else if (item && e.key === "Tab") {
        closeMenus(true);
      }
    });
    window.addEventListener("scroll", function () { closeMenus(); }, true);
    window.addEventListener("resize", function () { closeMenus(); });

    section.addEventListener("submit", function (e) {
      var form = e.target;
      if (form.matches('[data-tc-form="post"]')) {
        e.preventDefault();
        submitPost(form);
      } else if (form.matches('[data-tc-form="task"]')) {
        e.preventDefault();
        submitTask(form);
      }
    });

    // arrow keys between tabs
    section.querySelector(".tc-tabs").addEventListener("keydown", function (e) {
      var order = TABS;
      var i = order.indexOf(state.tab);
      if (e.key === "ArrowRight") i = (i + 1) % order.length;
      else if (e.key === "ArrowLeft") i = (i + order.length - 1) % order.length;
      else if (e.key === "Home") i = 0;
      else if (e.key === "End") i = order.length - 1;
      else return;
      e.preventDefault();
      showTab(order[i], true);
    });

    // one save handler, whatever dialog is open decides what it does
    $("tc-dialog-form").addEventListener("submit", function (e) {
      e.preventDefault();
      if (!dialogSave) return closeDialog();
      $("tc-dialog-error").hidden = true;
      $("tc-dialog-save").disabled = true;
      var result = dialogSave();
      if (result && typeof result.then === "function") {
        result.catch(function (err) { dialogFail(err.message); });
      }
    });
  }

  // other pages (the teacher home) open a class on a given tab: the next visit to this page shows it
  // a grade saved from the gradebook: redraw it so the cell and the standing update
  window.addEventListener("studyhub:work-graded", function () {
    var c = state.openClassId ? findClass(state.openClassId) : null;
    if (c) renderGradebook(c);
  });

  window.teacherClassroom = {
    preselect: function (classId, tab) {
      state.openClassId = String(classId);
      state.tab = TABS.indexOf(tab) === -1 ? "stream" : tab;
      state.preselected = true;
    },
    syncNav: syncNav
  };

  // load when the teacher opens the page and refresh every visit (grades might've changed).
  // a class link (sidebar, Today page) opens that class; the All classes link shows the list
  document.addEventListener("section:shown", function (e) {
    if (e.detail !== "teacher-classroom") return;
    bind();
    if (state.preselected) state.preselected = false;
    else state.openClassId = null;
    if (state.loaded) render();   // show the right view now, the refresh follows
    else syncNav();
    loadAll();
  });

  // a link to a class (the bell, a shared URL); on first load the router ran before this script did
  document.addEventListener("route:path", function (e) { routeTo(e.detail); });

  // a live refresh waits while a dialog is open or someone is typing, so nothing they're doing is redrawn
  function busyEditing() {
    var a = document.activeElement;
    if (document.querySelector("dialog[open], #ctask-modal-overlay:not([hidden])")) return true;
    return !!(a && (a.tagName === "TEXTAREA" || (a.tagName === "INPUT" && a.type !== "checkbox" && a.type !== "radio") || a.isContentEditable));
  }
  // live page: a new turn-in or join request (the bell's poll) reloads the open class
  document.addEventListener("notifications:new", function () {
    var section = $("teacher-classroom");
    if (section && !section.hidden && !document.hidden && !busyEditing()) loadAll();
  });

  document.addEventListener("DOMContentLoaded", function () {
    bind();
    routeTo(window.routeTarget);
    var section = $("teacher-classroom");
    if (section && !section.hidden) loadAll();
  });
})();
