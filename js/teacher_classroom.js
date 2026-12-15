// teacher classroom page, two views inside #teacher-classroom:
//   class list - search + cards + create class
//   one class  - code banner + Stream / Classwork / People / Gradebook tabs
// classes are set up by an admin; the teacher runs them. deadlines, Missing, late penalties and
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
    var parts = String(name || "?").trim().split(/\s+/);
    return ((parts[0] || "?")[0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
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

  // "Dec 18, 5:00 PM"
  function dueText(dueAt) {
    var d = dueDate(dueAt);
    if (!d || isNaN(d)) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " +
      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }

  // for <input type="datetime-local">: "2026-12-18T17:00"
  function toLocalInput(dueAt) {
    return dueAt ? String(dueAt).replace(" ", "T").slice(0, 16) : "";
  }

  function policyText(t) {
    if (t.late_policy === "reject") return "No late work";
    if (t.late_policy === "accept") return "Late work accepted";
    return "Late: −" + Number(t.late_penalty_pct || 0) + "%/day";
  }

  function duePill(t) {
    if (!t.due_at) return '<span class="tc-pill">No due date</span>';
    var d = dueDate(t.due_at);
    var hours = (d - new Date()) / 3600000;
    if (t.closed_at || hours < 0) return '<span class="tc-pill tc-pill--danger">Closed · ' + esc(dueText(t.due_at)) + "</span>";
    if (hours <= 48) return '<span class="tc-pill tc-pill--warning">Due ' + esc(dueText(t.due_at)) + "</span>";
    return '<span class="tc-pill">Due ' + esc(dueText(t.due_at)) + "</span>";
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
            "No classes assigned to you yet",
            "An admin sets up classes and assigns a teacher. Once you're assigned, the class shows up here.",
            ""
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
          '    <div><dt>To review</dt><dd class="' + (pending ? "tc-attention" : "") + '">' + pending + "</dd></div>" +
          "  </dl>" +
          '  <div class="tc-card-foot">' +
          '    <span class="tc-code" title="Class code">' + esc(c.class_code) + "</span>" +
          '    <span class="tc-card-go" aria-hidden="true">Open' + icon("arrow-right") + "</span>" +
          "  </div>" +
          "</article>"
        );
      })
      .join("");
  }

  // rendering: one class

  function renderDetail(c) {
    $("tc-crumb-current").textContent = c.title;

    var meta = [c.subject, c.section, c.term].filter(Boolean).map(esc).join(" · ");
    $("tc-banner").innerHTML =
      '<div class="tc-banner-main">' +
      (meta ? '<p class="tc-eyebrow">' + meta + "</p>" : "") +
      '<h2 id="tc-class-title" tabindex="-1">' + esc(c.title) + "</h2>" +
      '<div class="tc-code-row">' +
      '  <span class="tc-code-label">Class code</span>' +
      '  <span class="tc-code tc-code--lg">' + esc(c.class_code) + "</span>" +
      '  <button type="button" class="btn tc-btn-sm" data-tc-copy="' + esc(c.class_code) + '">' + icon("copy") +
      '<span>Copy</span></button>' +
      "</div>" +
      "</div>" +
      '<div class="tc-banner-actions">' +
      '  <button type="button" class="btn" data-tc-edit-class>' + icon("edit") + "Edit</button>" +
      "</div>";

    var tasks = classTasks(c.id);
    var people = classStudents(c.id);
    $("tc-count-classwork").textContent = tasks.length ? String(tasks.length) : "";
    $("tc-count-people").textContent = people.length ? String(people.length) : "";

    renderStream(c);
    renderClasswork(c, tasks);
    renderPeople(c, people);
    renderGradebook(c);
    showTab(state.tab, false);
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
      '      <input id="tc-task-due" name="due_at" type="datetime-local" required /></div>' +
      '    <div class="tc-field"><label for="tc-task-max">Points</label>' +
      '      <input id="tc-task-max" name="max_score" type="number" min="1" max="1000" step="1" value="100" required /></div>' +
      latePolicyFields("tc-task", { late_policy: "penalty", late_penalty_pct: 10 }) +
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
              '    <span class="tc-avatar" aria-hidden="true">' + esc(initials(p.author_name)) + "</span>" +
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

  function renderClasswork(c, tasks) {
    var classSize = classStudents(c.id).length;
    var list = tasks.length
      ? '<ul class="tc-list">' +
        tasks
          .map(function (t) {
            var subs = submissionsFor(t.id);
            var turnedIn = subs.length;
            var toReview = subs.filter(function (s) { return s.status !== "graded"; }).length;
            var total = Math.max(classSize, Number(t.class_student_count || 0));
            var pct = total ? Math.min(100, Math.round((turnedIn / total) * 100)) : 0;
            return (
              '<li class="tc-task">' +
              '  <div class="tc-task-main">' +
              '    <h4 class="tc-task-title">' + esc(t.title) + "</h4>" +
              '    <div class="tc-task-meta">' + duePill(t) + '<span class="tc-pill">' + esc(policyText(t)) + '</span><span class="tc-pill">' + esc(points(t.max_score)) + "</span></div>" +
              '    <p class="tc-task-desc">' + esc(t.description) + "</p>" +
              (window.classroomTasks ? window.classroomTasks.attachmentsHtml(t, "Files for students") : "") +
              "  </div>" +
              '  <div class="tc-task-side">' +
              '    <div class="tc-progress" aria-label="' + turnedIn + " of " + total + ' students turned in">' +
              '      <div class="tc-progress-label"><strong>' + turnedIn + "/" + total + "</strong> turned in</div>" +
              '      <div class="tc-progress-track"><span style="width:' + pct + '%"></span></div>' +
              "    </div>" +
              '    <div class="tc-task-actions">' +
              '      <button type="button" class="btn tc-btn-sm" data-tc-review="' + esc(c.id) + '"' + (turnedIn ? "" : " disabled") + ">" +
                     (toReview ? toReview + " to review" : "View submissions") + "</button>" +
              '      <button type="button" class="tc-icon-btn" data-tc-edit-task="' + esc(t.id) +
                     '" aria-label="Edit task: ' + esc(t.title) + '">' + icon("edit") + "</button>" +
              '      <button type="button" class="tc-icon-btn tc-icon-btn--danger" data-tc-delete-task="' + esc(t.id) +
                     '" aria-label="Delete task: ' + esc(t.title) + '">' + icon("trash") + "</button>" +
              "    </div>" +
              "  </div>" +
              "</li>"
            );
          })
          .join("") +
        "</ul>"
      : emptyState("No tasks assigned yet", "Tasks you assign show up for every student in this class.", "");

    $("tc-panel-classwork").innerHTML =
      '<div class="tc-panel-head">' +
      "  <div><h3>Classwork</h3>" +
      '  <p class="section-note">' + (tasks.length ? plural(tasks.length, "task") + " · upcoming first" : "Assign work and track who turned it in.") + "</p></div>" +
      '  <button type="button" class="btn-primary" data-tc-expand="task">' + icon("plus") + "Assign task</button>" +
      "</div>" +
      composer("task", c) +
      list;
  }

  function renderPeople(c, people) {
    var tasks = classTasks(c.id);
    var body = people.length
      ? '<ul class="tc-list tc-people">' +
        people
          .map(function (s) {
            var mine = state.submissions.filter(function (x) {
              return String(x.student_id) === String(s.id) && String(x.classroom_id) === String(c.id);
            });
            var graded = mine.filter(function (x) { return x.status === "graded"; }).length;
            return (
              '<li class="tc-person">' +
              '  <span class="tc-avatar" aria-hidden="true">' + esc(initials(s.name)) + "</span>" +
              '  <span class="tc-person-name">' + esc(s.name) + "</span>" +
              '  <span class="section-note">' + mine.length + "/" + tasks.length + " turned in · " + graded + " graded</span>" +
              '  <button type="button" class="btn tc-btn-sm tc-person-remove" data-tc-remove-student="' + esc(s.id) + '" data-tc-name="' +
              esc(s.name) + '">Remove</button>' +
              "</li>"
            );
          })
          .join("") +
        "</ul>"
      : emptyState(
          "No students yet",
          "Students join by entering the class code " + c.class_code + " on their Classroom page.",
          '<button type="button" class="btn" data-tc-copy="' + esc(c.class_code) + '">' + icon("copy") + "<span>Copy code</span></button>"
        );

    // students who entered the code wait here until the teacher lets them in
    var waiting = state.requests.filter(function (r) { return String(r.classroom_id) === String(c.id); });
    var waitingHtml = waiting.length
      ? '<section class="tc-requests" aria-labelledby="tc-requests-title">' +
        '<h3 id="tc-requests-title">Waiting to join <span class="tc-tab-count">' + waiting.length + "</span></h3>" +
        '<p class="section-note">They entered the class code. They only see the class once you approve them.</p>' +
        '<ul class="tc-list tc-people">' +
        waiting.map(function (r) {
          return (
            '<li class="tc-person">' +
            '  <span class="tc-avatar" aria-hidden="true">' + esc(initials(r.student_name)) + "</span>" +
            '  <span class="tc-person-name">' + esc(r.student_name) + "</span>" +
            '  <span class="section-note">Asked ' + esc(niceDate(r.requested_at)) + "</span>" +
            '  <span class="tc-request-actions">' +
            '    <button type="button" class="btn tc-btn-sm" data-tc-decline="' + esc(r.id) + '">Decline</button>' +
            '    <button type="button" class="btn btn-primary tc-btn-sm" data-tc-approve="' + esc(r.id) + '">Approve</button>' +
            "  </span>" +
            "</li>"
          );
        }).join("") +
        "</ul></section>"
      : "";

    $("tc-panel-people").innerHTML =
      waitingHtml +
      '<div class="tc-panel-head"><div><h3>Students</h3>' +
      '<p class="section-note">' + (people.length ? plural(people.length, "student") + " in this class" : "Share the class code. Students ask to join with it, and you approve them here.") + "</p></div></div>" +
      body;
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
      '<div class="tc-field"><label for="' + prefix + '-pct">Penalty per day late (%)</label>' +
      '<input id="' + prefix + '-pct" name="late_penalty_pct" type="number" min="0" max="100" step="1" value="' +
      esc(String(t.late_penalty_pct != null ? Number(t.late_penalty_pct) : 10)) + '" /></div>'
    );
  }

  // rendering: gradebook (students x assignments, from api/gradebook.php)

  var gradebookSeq = 0;

  function gradebookCell(w, a, student) {
    if (!w) return '<td class="gb-cell gb-cell--none">–</td>';
    var label = w.status_label;
    var detail = "";
    if (w.status === "graded") {
      label = (Number.isInteger(w.score) ? w.score : w.score.toFixed(1)) + "/" + Number(w.max_score);
      if (w.correction) {
        // the super admin corrected it on the record; the teacher can no longer regrade it
        detail = "Corrected · was " + (w.correction.original_score == null ? "–" : w.correction.original_score);
      } else if (w.penalty_pct > 0) {
        detail = "−" + w.penalty_pct + "% late";
      }
    } else if (w.status === "submitted") {
      detail = w.is_late ? w.days_late + "d late" : "";
    }
    // turned-in work is graded right here, in the same dialog as the Submissions page
    var grade = w.status === "submitted"
      ? '<button type="button" class="btn tc-btn-sm gb-grade" data-tc-grade="' + esc(w.submission_id) +
        '" aria-label="Grade ' + esc(student.name + "'s " + a.title) + '">Grade</button>'
      : "";
    var excuse = (w.status === "assigned" || w.status === "missing")
      ? '<button type="button" class="gb-excuse" data-tc-excuse="' + esc(a.task_id + ":" + student.student_id) +
        '" data-tc-name="' + esc(student.name) + '" aria-label="Excuse ' + esc(student.name) + " from " + esc(a.title) + '">Excuse</button>'
      : "";
    var cls = "gb-cell gb-cell--" + w.status + (w.is_late ? " gb-cell--late" : "") + (w.correction ? " gb-cell--corrected" : "");
    var tip = student.name + " · " + a.title + ": " + w.status_label +
      (w.correction ? " · Corrected by the super admin: " + w.correction.reason : "");
    return (
      '<td class="' + cls + '" title="' + esc(tip) + '">' +
      '<span class="gb-value">' + esc(label) + "</span>" +
      (detail ? '<span class="gb-detail">' + esc(detail) + "</span>" : "") +
      grade + excuse +
      "</td>"
    );
  }

  function renderGradebook(c) {
    var panel = $("tc-panel-gradebook");
    var seq = ++gradebookSeq;
    if (!panel.innerHTML) panel.innerHTML = '<p class="section-note">Loading the gradebook…</p>';
    getJson(GRADEBOOK_API + "?view=class&class_id=" + encodeURIComponent(c.id))
      .then(function (data) {
        if (seq !== gradebookSeq) return;
        var atRisk = data.students.filter(function (s) { return s.at_risk.length; }).length;
        $("tc-count-gradebook").textContent = atRisk ? atRisk + " at risk" : "";
        var head =
          '<div class="tc-panel-head"><div><h3>Gradebook</h3>' +
          '<p class="section-note">Every status here is set by the system: deadlines close on time, unsubmitted work becomes ' +
          "Missing (0%), late penalties come off automatically. Standing = average of graded and missing work.</p></div></div>";
        if (!data.students.length || !data.assignments.length) {
          panel.innerHTML = head + emptyState(
            data.students.length ? "No assignments yet" : "No students yet",
            data.students.length ? "Assign work in Classwork and it appears here for every student." : "Students appear here once they join with the class code.",
            "");
          return;
        }
        var cols = data.assignments.map(function (a) {
          return '<th scope="col" class="gb-col"><span class="gb-col-title">' + esc(a.title) + "</span>" +
            '<span class="gb-col-due">' + (a.closed ? "Closed" : "Due") + " " + esc(dueText(a.due_at) || "—") + "</span></th>";
        }).join("");
        var rows = data.students.map(function (s) {
          // the percentage and one badge; why they're at risk is in the tooltip and for screen readers
          var why = s.at_risk.join(" · ");
          var risk = s.at_risk.length
            ? '<span class="gb-risk" title="' + esc(why) + '">At risk</span><span class="sr-only">: ' + esc(why) + "</span>"
            : "";
          return (
            '<tr class="' + (s.at_risk.length ? "gb-row--risk" : "") + '">' +
            '<th scope="row" class="gb-name">' + esc(s.name) + "</th>" +
            '<td class="gb-standing"><strong>' + (s.average == null ? "—" : esc(s.average) + "%") + "</strong>" +
            risk + (s.missing ? '<span class="gb-detail">' + plural(s.missing, "missing", "missing") + "</span>" : "") + "</td>" +
            data.assignments.map(function (a) { return gradebookCell(s.work[a.task_id], a, s); }).join("") +
            "</tr>"
          );
        }).join("");
        panel.innerHTML = head +
          '<div class="gb-legend" aria-hidden="true">' +
          '<span class="gb-key gb-cell--graded">Graded</span><span class="gb-key gb-cell--submitted">Turned in</span>' +
          '<span class="gb-key gb-cell--assigned">Assigned</span><span class="gb-key gb-cell--missing">Missing</span>' +
          '<span class="gb-key gb-cell--excused">Excused</span></div>' +
          '<div class="table-wrapper gb-wrap"><table class="gb-table">' +
          '<caption class="sr-only">Gradebook for ' + esc(data.class.title) + "</caption>" +
          '<thead><tr><th scope="col" class="gb-name">Student</th><th scope="col">Standing</th>' + cols + "</tr></thead>" +
          "<tbody>" + rows + "</tbody></table></div>";
      })
      .catch(function (err) {
        if (seq === gradebookSeq) panel.innerHTML = emptyState("Could not load the gradebook", err.message, "");
      });
  }

  // navigation

  function openClass(id, tab) {
    state.openClassId = String(id);
    state.tab = tab || "stream";
    render();
    window.scrollTo({ top: 0 });
    var heading = $("tc-class-title");
    if (heading) heading.focus({ preventScroll: true });
  }

  function backToList() {
    var lastId = state.openClassId;
    state.openClassId = null;
    render();
    var btn = document.querySelector('[data-tc-open="' + lastId + '"]');
    if (btn) btn.focus();
  }

  function showTab(name, focus) {
    state.tab = name;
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
    var trigger = document.querySelector('[data-tc-expand="' + kind + '"]');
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
      '<input id="tc-f-section" name="section" maxlength="60" placeholder="e.g. BSIT 2-A" value="' + esc(c.section) + '" /></div>'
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
        return post(CLASS_API, { action: "create_class", title: f.title, subject: f.subject, section: f.section })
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

      if (el.hasAttribute("data-tc-open")) return openClass(el.getAttribute("data-tc-open"));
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

      if (el.hasAttribute("data-tc-review")) {
        if (window.classroomTasks) window.classroomTasks.showSubmissions(el.getAttribute("data-tc-review"));
        var link = document.querySelector('.primary-nav a[href="#teacher-submissions"]');
        if (link) link.click();
      }
    });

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
    }
  };

  // load when the teacher opens the page and refresh every visit (grades might've changed). keeps the open class
  document.addEventListener("section:shown", function (e) {
    if (e.detail !== "teacher-classroom") return;
    bind();
    loadAll();
  });

  document.addEventListener("DOMContentLoaded", function () {
    bind();
    var section = $("teacher-classroom");
    if (section && !section.hidden) loadAll();
  });
})();
