// teacher Grading page: the list of assignments that have work waiting (#teacher-grading),
// and the full-screen grader that opens over the app while you work through one assignment.
// data comes from api/classroom_tasks.php (tasks + submissions), grades are saved through its
// grade_submission action, the "earlier in this class" rail comes from api/gradebook.php
(function () {
  "use strict";

  var API = "api/classroom_tasks.php";
  var GRADEBOOK = "api/gradebook.php";

  var IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp"];
  var TEXT_EXT = ["txt", "md", "csv", "json", "py", "java", "c", "cpp", "h", "cs", "js", "ts", "html", "css", "php", "sql"];
  var PHRASES = ["Nice work", "Add more detail", "Check the instructions", "Well organized"];
  var MINUS = "−";

  var S = {
    ready: false,
    error: false,
    loading: null,
    classes: [],
    tasks: [],
    subs: [],
    view: "class",      // class | oldest
    state: "todo",      // todo | done
    cls: "",
    q: "",
    idleOpen: false,
    keepClass: false,   // showClass() set the class filter, so the next visit keeps it
    standing: {}        // class id -> promise of api/gradebook.php?view=class
  };
  var G = null;         // the open grader: { taskId, mode, queue, idx, file, drafts, ... }

  var root = null;
  var grader = null;
  var toastTimer = 0;

  function $(id) { return document.getElementById(id); }

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }

  // "Alex Santos (Demo)" -> AS: text in parentheses and anything that isn't a letter is ignored
  function initials(name) {
    var parts = String(name || "").replace(/\(.*?\)/g, " ").split(/\s+/)
      .map(function (w) { return w.replace(/[^\p{L}]/gu, ""); })
      .filter(Boolean);
    if (!parts.length) return "?";
    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
  }

  function num(v) { var n = Number(v); return isNaN(n) ? 0 : n; }

  function scoreText(v) {
    var n = Number(v);
    return isNaN(n) ? String(v == null ? "" : v) : String(Math.round(n * 100) / 100);
  }

  function parseDate(d) {
    if (!d) return null;
    var t = new Date(String(d).replace(" ", "T"));
    return isNaN(t) ? null : t;
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function clock(t) {
    return t.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/AM|PM/, function (m) { return m.toLowerCase(); });
  }

  function shortDate(t) {
    return t.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  // "Today, 9:01 am" / "Yesterday, 4:20 pm" / "Dec 14, 8:51 pm"
  function when(d) {
    var t = parseDate(d);
    if (!t) return "";
    var now = new Date();
    var yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (sameDay(t, now)) return "Today, " + clock(t);
    if (sameDay(t, yest)) return "Yesterday, " + clock(t);
    return shortDate(t) + ", " + clock(t);
  }

  function daysAgo(d) {
    var t = parseDate(d);
    if (!t) return 0;
    var now = new Date();
    var a = new Date(t.getFullYear(), t.getMonth(), t.getDate());
    var b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.max(0, Math.round((b - a) / 86400000));
  }

  function ageText(d) {
    var n = daysAgo(d);
    return n === 0 ? "today" : plural(n, "day");
  }

  // "Closed Dec 12 · -10%/day" / "Open until Fri · no late work"
  function ruleText(t) {
    var parts = [];
    var due = parseDate(t.due_at);
    if (!due) {
      parts.push("No deadline");
    } else {
      var now = new Date();
      if (due.getTime() <= now.getTime()) {
        var yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        parts.push("Closed " + (sameDay(due, now) ? "today" : sameDay(due, yest) ? "yesterday" : shortDate(due)));
      } else {
        var soon = due.getTime() - now.getTime() < 6 * 86400000;
        parts.push("Open until " + (soon ? due.toLocaleDateString(undefined, { weekday: "short" }) : shortDate(due)));
      }
    }
    var policy = t.late_policy;
    var pct = num(t.late_penalty_pct);
    if (policy === "reject") parts.push("no late work");
    else if (policy === "penalty" && pct > 0) parts.push(MINUS + pct + "%/day");
    else if (policy === "accept" || (policy === "penalty" && !pct)) parts.push("late work accepted");
    return parts.join(" · ");
  }

  // the same arithmetic as apply_late_penalty() in includes/assignment_rules.php
  function latePct(t, daysLate) {
    var perDay = num(t.late_penalty_pct);
    if (t.late_policy !== "penalty" || daysLate <= 0 || perDay <= 0) return 0;
    return Math.min(100, daysLate * perDay);
  }

  function finalScore(raw, pct) {
    return Math.round(raw * (1 - pct / 100) * 100) / 100;
  }

  function post(payload) {
    return fetch(API, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || !data.ok) throw new Error((data && data.message) || "Could not save that grade.");
        return data;
      }, function () { throw new Error("Could not save that grade."); });
    });
  }

  // ---------- data ----------

  function load() {
    if (S.loading) return S.loading;
    S.loading = fetch(API, { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (d) {
        S.loading = null;
        if (!d || !d.ok || d.role !== "teacher") return false;
        S.classes = Array.isArray(d.classrooms) ? d.classrooms : [];
        S.tasks = Array.isArray(d.tasks) ? d.tasks : [];
        S.subs = Array.isArray(d.submissions) ? d.submissions : [];
        S.standing = {};
        S.ready = true;
        S.error = false;
        return true;
      })
      .catch(function () {
        S.loading = null;
        S.error = true;
        return false;
      });
    return S.loading;
  }

  function bySubmitted(a, b) {
    return String(a.submitted_at || "").localeCompare(String(b.submitted_at || "")) || num(a.id) - num(b.id);
  }

  // one entry per assignment that has any work turned in
  function model() {
    var byTask = {};
    S.subs.forEach(function (s) {
      var k = String(s.task_id);
      (byTask[k] = byTask[k] || []).push(s);
    });
    var classMap = {};
    S.classes.forEach(function (c) { classMap[String(c.id)] = c; });
    var out = [];
    S.tasks.forEach(function (t) {
      var subs = byTask[String(t.id)] || [];
      if (!subs.length) return;
      var waiting = subs.filter(function (s) { return s.status === "submitted"; }).sort(bySubmitted);
      var graded = subs.filter(function (s) { return s.status === "graded"; });
      var latest = graded.reduce(function (m, s) { return String(s.graded_at || "") > m ? String(s.graded_at) : m; }, "");
      out.push({
        t: t,
        cls: classMap[String(t.classroom_id)] || { id: t.classroom_id, title: t.classroom_title, section: "" },
        subs: subs,
        waiting: waiting,
        graded: graded,
        total: Math.max(num(t.class_student_count), subs.length),
        oldest: waiting.length ? String(waiting[0].submitted_at || "") : "",
        latest: latest
      });
    });
    return out;
  }

  function classTag(c) {
    return c.section ? c.title + " · " + c.section : c.title;
  }

  function findTask(id) {
    for (var i = 0; i < S.tasks.length; i++) if (String(S.tasks[i].id) === String(id)) return S.tasks[i];
    return null;
  }

  // ---------- the list ----------

  function buildSkeleton() {
    root.innerHTML =
      '<header class="tg-head"><h2 class="tg-title" id="teacher-grading-title">Grading</h2><p class="tg-sum" id="tg-sum" aria-live="polite"></p></header>' +
      '<div class="tg-tools">' +
      '<div class="tg-seg" id="tg-view" role="group" aria-label="Order"><button type="button" data-tg-view="class" aria-pressed="true">By class</button><button type="button" data-tg-view="oldest" aria-pressed="false">Oldest first</button></div>' +
      '<select class="tg-select" id="tg-class" aria-label="Class"></select>' +
      '<input class="tg-search" id="tg-q" type="search" placeholder="Search assignments or students" aria-label="Search assignments or students" autocomplete="off">' +
      '<div class="tg-seg tg-seg--end" id="tg-state" role="group" aria-label="Show"><button type="button" data-tg-state="todo" aria-pressed="true">To grade</button><button type="button" data-tg-state="done" aria-pressed="false">Graded</button></div>' +
      "</div>" +
      '<div id="tg-list"></div>';

    root.addEventListener("click", onListClick);
    $("tg-class").addEventListener("change", function () { S.cls = this.value; renderList(); });
    $("tg-q").addEventListener("input", function () { S.q = this.value.trim().toLowerCase(); renderList(); });
  }

  function syncTools() {
    var sel = $("tg-class");
    if (!sel) return;
    sel.innerHTML = '<option value="">All classes · ' + S.classes.length + "</option>" +
      S.classes.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(classTag(c)) + "</option>";
      }).join("");
    if (S.cls && !S.classes.some(function (c) { return String(c.id) === String(S.cls); })) S.cls = "";
    sel.value = S.cls;
    $("tg-q").value = S.q;
    [].forEach.call(root.querySelectorAll("[data-tg-view]"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-tg-view") === S.view ? "true" : "false");
    });
    [].forEach.call(root.querySelectorAll("[data-tg-state]"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-tg-state") === S.state ? "true" : "false");
    });
  }

  function matches(a) {
    if (S.cls && String(a.cls.id) !== String(S.cls)) return false;
    if (S.q) {
      var hay = (a.t.title + " " + a.cls.title + " " + a.subs.map(function (s) { return s.student_name; }).join(" ")).toLowerCase();
      if (hay.indexOf(S.q) < 0) return false;
    }
    return S.state === "todo" ? a.waiting.length > 0 : a.waiting.length === 0 && a.graded.length > 0;
  }

  function rowHtml(a, showClass, first) {
    var waiting = a.waiting.length;
    var graded = a.graded.length;
    var lateN = a.waiting.filter(function (s) { return num(s.days_late) > 0; }).length;
    var sub = (showClass ? '<span class="tg-tag">' + esc(classTag(a.cls)) + "</span> · " : "") + esc(ruleText(a.t)) +
      (lateN ? ' · <span class="tg-late">' + lateN + " late</span>" : "");
    var stack = a.waiting.slice(0, 3).map(function (s) {
      return '<span class="tg-av" aria-hidden="true">' + window.StudyHubAvatar.svg(s.student_name) + "</span>";
    }).join("");
    var btn;
    if (S.state === "done") {
      btn = '<button type="button" class="tg-btn tg-btn--ghost" data-tg-open="' + esc(a.t.id) + '">Review grades</button>';
    } else {
      btn = '<button type="button" class="tg-btn' + (first ? " tg-btn--pri" : "") + '" data-tg-open="' + esc(a.t.id) + '">' +
        (first ? "Start grading" : "Grade " + waiting) + "</button>";
    }
    return '<div class="tg-arow"><div class="tg-amain"><b>' + esc(a.t.title) + "</b><small>" + sub + "</small></div>" +
      '<div class="tg-stack">' + stack + "<em>" + (waiting ? waiting + " waiting" : "All graded") + "</em></div>" +
      '<div class="tg-pg"><small>' + graded + " of " + a.total + ' graded</small><div class="tg-bar"><i style="width:' +
      Math.min(100, graded / (a.total || 1) * 100) + '%"></i><u style="width:' + Math.min(100, waiting / (a.total || 1) * 100) + '%"></u></div></div>' +
      btn + "</div>";
  }

  function renderList() {
    if (!root || !$("tg-list")) return;
    syncTools();
    var list = $("tg-list");
    var sum = $("tg-sum");
    if (!S.ready) {
      sum.textContent = "";
      list.innerHTML = '<p class="tg-quiet tg-quiet--bare">' + (S.error ? "Couldn’t load your submissions. Try again in a moment." : "Loading…") + "</p>";
      return;
    }
    var all = model();
    var waitingA = all.filter(function (a) { return a.waiting.length; });
    var total = waitingA.reduce(function (n, a) { return n + a.waiting.length; }, 0);
    var classIds = {};
    waitingA.forEach(function (a) { classIds[String(a.cls.id)] = 1; });
    var classN = Object.keys(classIds).length;
    if (!total) {
      sum.textContent = "Nothing is waiting to be graded.";
    } else {
      var oldest = waitingA.slice().sort(function (x, y) { return x.oldest.localeCompare(y.oldest); })[0];
      sum.innerHTML = '<b><span class="mf-n"></span> ' + (total === 1 ? "submission" : "submissions") + "</b> waiting in " + plural(waitingA.length, "assignment") +
        " across " + plural(classN, "class", "classes") + ". Oldest: " + esc(oldest.t.title) + " in " + esc(oldest.cls.title) + ", " + ageText(oldest.oldest) + ".";
    }

    if (total) {
      if (window.motionNumber) window.motionNumber(sum.querySelector(".mf-n"), total, { key: "tg-sum" });
      else sum.querySelector(".mf-n").textContent = total;
    }

    var shown = all.filter(matches);
    var html = "";
    var first = S.state === "todo";
    var idle = [];

    if (S.view === "oldest") {
      shown.sort(function (x, y) {
        return S.state === "todo" ? x.oldest.localeCompare(y.oldest) : y.latest.localeCompare(x.latest);
      });
      if (shown.length) {
        html = '<section class="tg-cls">' + shown.map(function (a) {
          var h = rowHtml(a, true, first);
          first = false;
          return h;
        }).join("") + "</section>";
      }
    } else {
      var groups = {};
      shown.forEach(function (a) { (groups[String(a.cls.id)] = groups[String(a.cls.id)] || { cls: a.cls, rows: [] }).rows.push(a); });
      var order = Object.keys(groups).map(function (k) { return groups[k]; });
      order.forEach(function (g) {
        g.rows.sort(function (x, y) {
          return S.state === "todo" ? x.oldest.localeCompare(y.oldest) : y.latest.localeCompare(x.latest);
        });
      });
      order.sort(function (x, y) {
        return S.state === "todo"
          ? x.rows[0].oldest.localeCompare(y.rows[0].oldest)
          : String(x.cls.title).localeCompare(String(y.cls.title));
      });
      order.forEach(function (g) {
        html += '<section class="tg-cls"><div class="tg-cls-h"><h3>' + esc(g.cls.title) + "</h3>" +
          (g.cls.section ? "<span>" + esc(g.cls.section) + "</span>" : "") + "</div>" +
          g.rows.map(function (a) {
            var h = rowHtml(a, false, first);
            first = false;
            return h;
          }).join("") + "</section>";
      });
    }

    if (!html) {
      html = '<p class="tg-quiet tg-quiet--bare">' +
        (S.q || S.cls ? "No assignments match." : S.state === "todo" ? "Nothing waiting here." : "Nothing graded yet.") + "</p>";
    }

    if (S.state === "todo" && !S.cls && !S.q) {
      S.classes.forEach(function (c) {
        if (!classIds[String(c.id)]) idle.push(c);
      });
      if (idle.length) {
        html += '<p class="tg-quiet">' + (S.idleOpen
          ? esc(idle.map(function (c) { return classTag(c); }).join(" · "))
          : (idle.length === 1 ? "1 class has" : idle.length + " classes have") + ' nothing to grade right now.<button type="button" data-tg-idle="1">Show</button>') + "</p>";
      }
    }
    list.innerHTML = html;
  }

  function onListClick(e) {
    var open = e.target.closest("[data-tg-open]");
    if (open) {
      openTask(open.getAttribute("data-tg-open"), S.state, "list", open);
      return;
    }
    var v = e.target.closest("[data-tg-view]");
    if (v) { S.view = v.getAttribute("data-tg-view"); window.motionFlip ? window.motionFlip($("tg-list"), renderList) : renderList(); return; }
    var st = e.target.closest("[data-tg-state]");
    if (st) { S.state = st.getAttribute("data-tg-state"); renderList(); return; }
    if (e.target.closest("[data-tg-idle]")) { S.idleOpen = true; renderList(); }
  }

  // ---------- the grader ----------

  function ensureGrader() {
    if (grader) return;
    grader = document.createElement("div");
    grader.id = "tg-grader";
    grader.className = "tg-grader";
    grader.setAttribute("role", "dialog");
    grader.setAttribute("aria-modal", "true");
    grader.setAttribute("aria-label", "Grading");
    grader.tabIndex = -1;
    grader.hidden = true;
    grader.innerHTML =
      '<header class="tg-top">' +
      '<div class="tg-ttl"><button type="button" class="tg-btn tg-btn--ghost" data-tg="back">← Grading</button><b id="tg-task"></b><span id="tg-rule"></span></div>' +
      '<div class="tg-switch" id="tg-switch"><button type="button" class="tg-ib" data-tg="prev" aria-label="Previous student">‹</button>' +
      '<div class="tg-who"><span class="tg-av" id="tg-av" aria-hidden="true"></span><b id="tg-name"></b><small id="tg-pos"></small></div>' +
      '<button type="button" class="tg-ib" data-tg="next" aria-label="Next student">›</button></div>' +
      '<div class="tg-gprog"><span id="tg-done"></span><div class="tg-bar"><i id="tg-bar"></i></div></div>' +
      "</header>" +
      '<div class="tg-body">' +
      '<section class="tg-viewer" aria-label="Student work"><div class="tg-ftabs" id="tg-ftabs" role="tablist"></div><div class="tg-doc" id="tg-doc"></div></section>' +
      '<aside class="tg-rail" aria-label="Grade">' +
      '<div class="tg-rail-in">' +
      '<div class="tg-meta" id="tg-meta"></div>' +
      '<div><label class="tg-h3" for="tg-score">Score</label><div class="tg-sbox"><input id="tg-score" type="text" inputmode="decimal" autocomplete="off" placeholder="—"><span id="tg-max"></span></div><div class="tg-final" id="tg-final" aria-live="polite"></div></div>' +
      '<div><label class="tg-h3" for="tg-fb">Feedback</label><textarea id="tg-fb" placeholder="What worked, what to fix next time"></textarea>' +
      '<div class="tg-chips">' + PHRASES.map(function (p) { return '<button type="button" data-tg-chip="' + esc(p) + '">' + esc(p) + "</button>"; }).join("") + "</div></div>" +
      '<div class="tg-hist" id="tg-hist" hidden></div>' +
      "</div>" +
      '<div class="tg-rail-foot"><p class="tg-err" id="tg-err" role="alert"></p><button type="button" class="tg-btn tg-btn--pri" id="tg-ret" data-tg="return">Return and next</button>' +
      '<p class="tg-keys"><kbd>Ctrl</kbd> <kbd>Enter</kbd> return · <kbd>J</kbd> <kbd>K</kbd> switch student</p></div>' +
      "</aside></div>" +
      '<div class="tg-toast" id="tg-toast" role="status"></div>';
    document.body.appendChild(grader);

    grader.addEventListener("click", onGraderClick);
    $("tg-score").addEventListener("input", function () { $("tg-err").textContent = ""; showFinal(); });
    $("tg-fb").addEventListener("input", function () { $("tg-err").textContent = ""; });
  }

  function toast(msg) {
    var el = $("tg-toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("is-on"); }, 2200);
  }

  function taskSubs(taskId, status) {
    return S.subs.filter(function (s) { return String(s.task_id) === String(taskId) && s.status === status; });
  }

  // open the grader on one assignment: its waiting work (or, for review, its graded work)
  function openTask(taskId, mode, origin, opener, subId) {
    var t = findTask(taskId);
    if (!t) return;
    var queue = taskSubs(taskId, mode === "done" ? "graded" : "submitted");
    if (mode === "done") {
      queue.sort(function (a, b) { return String(a.student_name).localeCompare(String(b.student_name)); });
    } else {
      queue.sort(bySubmitted);
    }
    if (!queue.length) return;
    var idx = 0;
    if (subId != null) {
      for (var i = 0; i < queue.length; i++) if (String(queue[i].id) === String(subId)) idx = i;
    }
    G = {
      taskId: String(taskId),
      mode: mode,
      queue: queue,
      idx: idx,
      file: 0,
      drafts: {},
      texts: {},
      token: 0,
      saving: false,
      origin: origin || "list",
      opener: opener || null
    };
    ensureGrader();
    grader.classList.remove("tg-grader--done");
    grader.hidden = false;
    document.body.classList.add("tg-open");
    showStudent();
    if (!window.matchMedia("(max-width: 760px)").matches) {
      $("tg-score").focus();
    } else {
      grader.focus();
    }
  }

  function closeGrader() {
    if (!grader || !G) return;
    var opener = G.opener;
    G = null;
    grader.hidden = true;
    document.body.classList.remove("tg-open");
    renderList();
    if (opener && document.body.contains(opener)) {
      // the row may have moved to the other tab, so the same button might be gone
      opener.focus();
    }
  }

  function cur() { return G && G.queue[G.idx]; }

  function curTask() { return G ? findTask(G.taskId) : null; }

  function saveDraft() {
    var s = cur();
    if (!s || !grader || grader.classList.contains("tg-grader--done")) return;
    G.drafts[s.id] = { score: $("tg-score").value, fb: $("tg-fb").value };
  }

  function move(d) {
    if (!G || G.queue.length < 2 || G.saving || grader.classList.contains("tg-grader--done")) return;
    saveDraft();
    G.idx = (G.idx + d + G.queue.length) % G.queue.length;
    G.file = 0;
    showStudent();
  }

  function progress(t) {
    var subs = S.subs.filter(function (s) { return String(s.task_id) === String(t.id); });
    var graded = subs.filter(function (s) { return s.status === "graded"; }).length;
    var total = Math.max(num(t.class_student_count), subs.length) || 1;
    return { graded: graded, total: total };
  }

  function paintTop() {
    var t = curTask();
    if (!t) return;
    $("tg-task").textContent = t.title;
    $("tg-rule").textContent = ruleText(t);
    var p = progress(t);
    var doneEl = $("tg-done");
    doneEl.innerHTML = '<span class="mf-n"></span> of ' + p.total + " graded";
    if (window.motionNumber) window.motionNumber(doneEl.firstChild, p.graded, { key: "tg-done:" + t.id });
    else doneEl.firstChild.textContent = p.graded;
    $("tg-bar").style.width = Math.min(100, p.graded / p.total * 100) + "%";
  }

  function showStudent() {
    var s = cur();
    var t = curTask();
    if (!s || !t) return;
    G.token++;
    grader.classList.remove("tg-grader--done");
    paintTop();
    $("tg-av").innerHTML = window.StudyHubAvatar.svg(s.student_name);
    $("tg-name").textContent = s.student_name;
    $("tg-pos").textContent = (G.idx + 1) + " of " + G.queue.length + (G.mode === "done" ? " graded" : " waiting");
    var multi = G.queue.length > 1;
    [].forEach.call(grader.querySelectorAll('[data-tg="prev"],[data-tg="next"]'), function (b) { b.disabled = !multi; });

    G.files = filesFor(s);
    renderViewer();
    renderRail(s, t);
  }

  // ---- what the student turned in ----

  function extOf(name) {
    var n = String(name || "");
    return n.indexOf(".") < 0 ? "" : n.split(".").pop().toLowerCase();
  }

  function kindOf(name) {
    var e = extOf(name);
    if (IMAGE_EXT.indexOf(e) >= 0) return "image";
    if (e === "pdf") return "pdf";
    if (TEXT_EXT.indexOf(e) >= 0) return "text";
    return "other";
  }

  function hostOf(url) {
    try { return new URL(url).host.replace(/^www\./, ""); } catch (e) { return ""; }
  }

  function filesFor(s) {
    var out = (s.files || []).map(function (f) {
      return { kind: kindOf(f.file_name), id: f.id, name: f.file_name, size: num(f.file_size) };
    });
    var text = String(s.submission_text || "");
    var urls = (text.match(/https?:\/\/[^\s<>"']+/gi) || []).map(function (u) { return u.replace(/[.,;:!?)\]]+$/, ""); });
    urls = urls.filter(function (u, i) { return urls.indexOf(u) === i; });
    urls.forEach(function (u) { out.push({ kind: "link", name: "Link", url: u, host: hostOf(u) }); });
    var rest = text;
    urls.forEach(function (u) { rest = rest.split(u).join(" "); });
    s._note = /[\p{L}\p{N}]/u.test(rest) ? text.trim() : "";
    if (!out.length && s._note) {
      out.push({ kind: "response", name: "Response", text: s._note });
      s._note = "";
    }
    return out;
  }

  function fileSrc(f, inline) {
    return "api/submission_file.php?id=" + encodeURIComponent(f.id) + (inline ? "&inline=1" : "");
  }

  function sizeText(n) {
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1024 / 1024).toFixed(1) + " MB";
  }

  function renderViewer() {
    var tabs = $("tg-ftabs");
    var files = G.files;
    if (!files.length) {
      tabs.innerHTML = "";
      $("tg-doc").innerHTML = '<p class="tg-empty">Nothing was attached to this submission.</p>';
      return;
    }
    if (G.file >= files.length) G.file = 0;
    var f = files[G.file];
    var html = files.map(function (x, i) {
      return '<button type="button" role="tab" class="tg-ftab" data-tg-file="' + i + '" aria-selected="' + (i === G.file) + '">' + esc(x.name) +
        (x.kind === "link" && x.host ? " <small>" + esc(x.host) + "</small>" : "") + "</button>";
    }).join("");
    if (f.kind === "image" || f.kind === "pdf" || f.kind === "text") {
      html += '<a class="tg-btn tg-btn--ghost tg-open" href="' + esc(fileSrc(f, true)) + '" target="_blank" rel="noopener">Open in new tab</a>';
    }
    tabs.innerHTML = html;
    renderDoc(f);
  }

  function renderDoc(f) {
    var doc = $("tg-doc");
    doc.className = "tg-doc";
    if (f.kind === "link") {
      doc.innerHTML = '<div class="tg-linkcard"><b>' + esc(f.url) + "</b><small>Link · opens in a new tab</small>" +
        '<a class="tg-btn" href="' + esc(f.url) + '" target="_blank" rel="noopener noreferrer">Open in new tab</a></div>';
    } else if (f.kind === "image") {
      doc.classList.add("tg-doc--media");
      doc.innerHTML = '<img src="' + esc(fileSrc(f, true)) + '" alt="' + esc(f.name) + '">';
    } else if (f.kind === "pdf") {
      doc.classList.add("tg-doc--frame");
      doc.innerHTML = '<iframe src="' + esc(fileSrc(f, true)) + '" title="' + esc(f.name) + '"></iframe>';
    } else if (f.kind === "response") {
      doc.innerHTML = '<pre class="tg-plain">' + esc(f.text) + "</pre>";
    } else if (f.kind === "text") {
      showText(f);
    } else {
      doc.innerHTML = '<div class="tg-linkcard"><b>' + esc(f.name) + "</b><small>" + esc(sizeText(f.size)) + " · can’t be shown here</small>" +
        '<a class="tg-btn" href="' + esc(fileSrc(f, false)) + '" download>Download</a></div>';
    }
  }

  function codeHtml(text, truncated) {
    var lines = String(text).replace(/\r\n?/g, "\n").split("\n");
    if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
    return '<pre class="tg-code">' + lines.map(function (l) { return '<span class="tg-l">' + esc(l) + "</span>"; }).join("") + "</pre>" +
      (truncated ? '<p class="tg-cut">Showing the first 200 KB of this file.</p>' : "");
  }

  function showText(f) {
    var doc = $("tg-doc");
    var key = String(f.id);
    if (G.texts[key]) {
      doc.innerHTML = codeHtml(G.texts[key].text, G.texts[key].truncated);
      return;
    }
    var token = G.token;
    doc.innerHTML = '<p class="tg-empty">Loading…</p>';
    fetch(API + "?action=file_text&id=" + encodeURIComponent(f.id), { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (d) {
        if (!G || token !== G.token || G.files[G.file] !== f) return;
        if (!d || !d.ok) throw new Error((d && d.message) || "Could not read this file.");
        G.texts[key] = { text: d.text, truncated: !!d.truncated };
        $("tg-doc").innerHTML = codeHtml(d.text, d.truncated);
      })
      .catch(function (err) {
        if (!G || token !== G.token) return;
        $("tg-doc").innerHTML = '<p class="tg-empty">' + esc(err.message || "Could not read this file.") + "</p>";
      });
  }

  // ---- the rail ----

  function renderRail(s, t) {
    var days = num(s.days_late);
    var pct = latePct(t, days);
    var meta = '<div><span>Turned in</span><b>' + esc(when(s.submitted_at)) + "</b></div>";
    if (days > 0) {
      meta += '<div class="tg-warn"><span>Late</span><b>' + plural(days, "day") + (pct ? " · " + MINUS + scoreText(pct) + "%" : "") + "</b></div>";
    } else {
      meta += "<div><span>Timing</span><b>On time</b></div>";
    }
    if (s._note) meta += '<p class="tg-note">“' + esc(s._note) + "”</p>";
    $("tg-meta").innerHTML = meta;

    var max = t.max_score != null && t.max_score !== "" ? num(t.max_score) : 100;
    $("tg-max").textContent = "/ " + scoreText(max);

    var d = G.drafts[s.id];
    var existing = s.status === "graded";
    var scoreVal = d ? d.score : existing ? scoreText(s.raw_score != null ? s.raw_score : s.score) : "";
    var fbVal = d ? d.fb : existing && s.feedback ? String(s.feedback) : "";
    $("tg-score").value = scoreVal;
    $("tg-fb").value = fbVal;
    $("tg-err").textContent = "";
    $("tg-ret").textContent = G.mode === "done" ? "Update grade" : "Return and next";
    $("tg-ret").disabled = false;
    showFinal();
    renderHistory(s, t);
  }

  function showFinal() {
    var s = cur();
    var t = curTask();
    if (!s || !t) return;
    var pct = latePct(t, num(s.days_late));
    var el = $("tg-final");
    var raw = $("tg-score").value.trim().replace(",", ".");
    var v = raw === "" ? NaN : Number(raw);
    var max = t.max_score != null && t.max_score !== "" ? num(t.max_score) : 100;
    if (isNaN(v)) {
      el.textContent = pct ? MINUS + scoreText(pct) + "% late penalty applies" : "";
      return;
    }
    if (v < 0 || v > max) {
      el.textContent = "Score must be between 0 and " + scoreText(max) + ".";
      return;
    }
    el.innerHTML = pct
      ? "Final <b>" + scoreText(finalScore(v, pct)) + "</b> after " + MINUS + scoreText(pct) + "% late"
      : "Final <b>" + scoreText(v) + "</b>";
  }

  function standingFor(classId) {
    var k = String(classId);
    if (!S.standing[k]) {
      S.standing[k] = fetch(GRADEBOOK + "?view=class&class_id=" + encodeURIComponent(k), { credentials: "same-origin" })
        .then(function (res) { return res.json(); })
        .then(function (d) { return d && d.ok ? d : null; })
        .catch(function () { return null; });
    }
    return S.standing[k];
  }

  function renderHistory(s, t) {
    var box = $("tg-hist");
    box.hidden = true;
    box.innerHTML = "";
    var token = G.token;
    standingFor(t.classroom_id).then(function (d) {
      if (!d || !G || token !== G.token) return;
      var me = (d.students || []).filter(function (x) { return String(x.student_id) === String(s.student_id); })[0];
      if (!me) return;
      var work = me.work || {};
      var rows = Object.keys(work).map(function (k) { return work[k]; }).filter(function (w) {
        return w.status === "graded" && w.score != null && String(w.task_id) !== String(t.id);
      }).sort(function (a, b) { return String(a.graded_at || "").localeCompare(String(b.graded_at || "")); }).slice(-3);
      var html = rows.map(function (w) {
        return "<div><span>" + esc(w.title) + "</span><span>" + scoreText(w.score) +
          (num(w.max_score) !== 100 ? " / " + scoreText(w.max_score) : "") + "</span></div>";
      }).join("");
      if (me.average != null) html += "<div><span>Standing</span><span>" + scoreText(me.average) + "%</span></div>";
      if (!html) return;
      box.innerHTML = '<span class="tg-h3">Earlier in this class</span>' + html;
      box.hidden = false;
    });
  }

  // ---- returning a grade ----

  function ret() {
    if (!G || G.saving || grader.classList.contains("tg-grader--done")) return;
    var s = cur();
    var t = curTask();
    if (!s || !t) return;
    var err = $("tg-err");
    var raw = $("tg-score").value.trim().replace(",", ".");
    var v = raw === "" ? NaN : Number(raw);
    var max = t.max_score != null && t.max_score !== "" ? num(t.max_score) : 100;
    if (isNaN(v)) {
      err.textContent = "Enter a score first.";
      $("tg-score").focus();
      return;
    }
    if (v < 0 || v > max) {
      err.textContent = "Score must be between 0 and " + scoreText(max) + ".";
      $("tg-score").focus();
      return;
    }
    err.textContent = "";
    var token = G.token;
    var wasUpdate = G.mode === "done";
    G.saving = true;
    $("tg-ret").disabled = true;
    post({ action: "grade_submission", submission_id: Number(s.id), score: String(v), feedback: $("tg-fb").value.trim() })
      .then(function (data) {
        if (!G) return;
        G.saving = false;
        s.status = "graded";
        s.raw_score = v;
        s.score = data.final_score;
        s.penalty_pct = data.penalty_pct;
        s.feedback = $("tg-fb").value.trim();
        s.graded_at = new Date().toISOString().slice(0, 19).replace("T", " ");
        delete G.drafts[s.id];
        if (wasUpdate) delete S.standing[String(t.classroom_id)];
        toast((wasUpdate ? "Updated " : "Returned to ") + s.student_name); if (window.motionPulse) window.motionPulse($("tg-ret"));
        window.dispatchEvent(new CustomEvent("studyhub:work-graded", { detail: { submissionId: Number(s.id) } }));
        if (window.classroomTasks && window.classroomTasks.reload) window.classroomTasks.reload();
        advance(s, wasUpdate);
      })
      .catch(function (e) {
        if (!G) return;
        G.saving = false;
        $("tg-ret").disabled = false;
        if (token === G.token) err.textContent = e.message || "Could not save that grade.";
      });
  }

  function advance(done, wasUpdate) {
    if (wasUpdate) {
      // regrading keeps the queue as it is
      if (G.queue.length > 1 && G.idx < G.queue.length - 1) {
        G.idx++;
        G.file = 0;
      }
      showStudent();
      return;
    }
    G.queue.splice(G.idx, 1);
    if (!G.queue.length) {
      showDone();
      return;
    }
    if (G.idx >= G.queue.length) G.idx = 0;
    G.file = 0;
    showStudent();
    if (!window.matchMedia("(max-width: 760px)").matches) $("tg-score").focus();
  }

  function nextAssignment(exceptId) {
    return model().filter(function (a) {
      return a.waiting.length && String(a.t.id) !== String(exceptId);
    }).sort(function (x, y) { return x.oldest.localeCompare(y.oldest); })[0] || null;
  }

  function showDone() {
    var t = curTask();
    paintTop();
    grader.classList.add("tg-grader--done");
    $("tg-ftabs").innerHTML = "";
    var next = nextAssignment(G.taskId);
    G.nextId = next ? String(next.t.id) : "";
    var html = '<div class="tg-next"><h3>' + esc(t.title) + " is done</h3><p>Every submission for it is graded and returned.</p>";
    if (next) {
      html += '<div class="tg-nextbox"><span class="tg-av" aria-hidden="true">' + esc(initials(next.cls.title)) + '</span><div><b>' + esc(next.t.title) +
        "</b><small>" + esc(next.cls.title) + " · " + next.waiting.length + " waiting · oldest " + esc(ageText(next.oldest)) + "</small></div></div>" +
        '<button type="button" class="tg-btn tg-btn--pri tg-wide" data-tg="next-task">Grade next assignment</button>' +
        '<button type="button" class="tg-btn tg-btn--ghost tg-wide" data-tg="back">Back to Grading</button>';
    } else {
      html += '<button type="button" class="tg-btn tg-btn--pri tg-wide" data-tg="back">Back to Grading</button>';
    }
    $("tg-doc").className = "tg-doc tg-doc--plain";
    $("tg-doc").innerHTML = html + "</div>";
    var focus = grader.querySelector(".tg-next .tg-btn--pri");
    if (focus) focus.focus();
  }

  function onGraderClick(e) {
    var chip = e.target.closest("[data-tg-chip]");
    if (chip) {
      var ta = $("tg-fb");
      ta.value = (ta.value && !/\s$/.test(ta.value) ? ta.value + " " : ta.value) + chip.getAttribute("data-tg-chip") + ".";
      ta.focus();
      return;
    }
    var tab = e.target.closest("[data-tg-file]");
    if (tab) {
      G.file = Number(tab.getAttribute("data-tg-file"));
      renderViewer();
      return;
    }
    var act = e.target.closest("[data-tg]");
    if (!act) return;
    var a = act.getAttribute("data-tg");
    if (a === "back") closeGrader();
    else if (a === "prev") move(-1);
    else if (a === "next") move(1);
    else if (a === "return") ret();
    else if (a === "next-task") {
      var id = G.nextId;
      if (id) openTask(id, "todo", G.origin, G.opener);
    }
  }

  document.addEventListener("keydown", function (e) {
    if (!G || !grader || grader.hidden) return;
    var tag = e.target && e.target.tagName;
    var typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      ret();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (typing) e.target.blur();
      else closeGrader();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "j" || e.key === "J") move(1);
    else if (e.key === "k" || e.key === "K") move(-1);
  });

  // ---------- public + wiring ----------

  function isTeacher() {
    return !!document.querySelector('.primary-nav a[href="#teacher-submissions"]');
  }

  function init() {
    root = $("teacher-grading");
    if (!root || !isTeacher()) return;
    buildSkeleton();
    renderList();
    var section = $("teacher-submissions");
    if (section && !section.hidden) show();
  }

  function show() {
    if (G) return;   // the grader is open over the page; it has its own data
    if (!S.keepClass) S.cls = "";
    S.keepClass = false;
    renderList();
    load().then(renderList);
  }

  document.addEventListener("section:shown", function (e) {
    if (e.detail === "teacher-submissions" && root) show();
  });

  document.addEventListener("DOMContentLoaded", init);

  window.teacherGrading = {
    // the class page and Today: the Grading list, showing only this class's waiting work
    showClass: function (classId) {
      S.cls = classId ? String(classId) : "";
      S.state = "todo";
      S.view = "class";
      S.q = "";
      S.keepClass = true;
      if (root) renderList();
    },
    // the gradebook's Grade button: open the grader straight on one submission
    openSubmission: function (submissionId) {
      if (!root) return;
      var go = function () {
        var sub = null;
        S.subs.forEach(function (s) { if (String(s.id) === String(submissionId)) sub = s; });
        if (!sub) return;
        var section = $("teacher-submissions");
        openTask(sub.task_id, sub.status === "graded" ? "done" : "todo", section && !section.hidden ? "list" : "outside", null, sub.id);
      };
      var known = S.ready && S.subs.some(function (s) { return String(s.id) === String(submissionId); });
      if (known && G === null) go();
      else load().then(function (ok) { if (ok) go(); });
    }
  };
})();
