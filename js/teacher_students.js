// teacher Students page (#teacher-students): one row per student per class, with a slide-over
// record for the row you click. everything comes from api/gradebook.php?view=roster, which uses
// the same rules as the gradebook; this page only filters, sorts and shows it.
(function () {
  "use strict";

  var API = "api/gradebook.php?view=roster";
  var PER = 25;
  var LABEL = { at_risk: "At risk", watch: "Watch", on_track: "On track" };
  var ORDER = { at_risk: 0, watch: 1, on_track: 2 };

  var S = {
    ready: false,
    error: false,
    loading: null,
    now: "",
    classes: [],
    rows: [],
    cls: "",          // a class id, or "all"
    q: "",
    show: "all",      // all | risk | miss
    sort: "need",     // need | name | std
    page: 0,
    sig: "",
    open: null        // "classId:studentId" of the row whose record is open
  };

  var root = null;
  var drawer = null;
  var scrim = null;
  var opener = null;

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

  function key(r) { return r.classroom_id + ":" + r.student_id; }

  function classById(id) {
    for (var i = 0; i < S.classes.length; i++) if (String(S.classes[i].id) === String(id)) return S.classes[i];
    return null;
  }

  function classLabel(c) { return c ? c.title + (c.section ? " · " + c.section : "") : ""; }

  function pct(r) { return r.average == null ? null : Math.round(r.average); }

  // "2026-12-15 09:30:00" -> a Date at that wall time (the server's clock, read as UTC on both sides)
  function when(v) {
    var m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d):(\d\d)/.exec(v || "");
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])) : null;
  }

  function shortDate(v) {
    var d = when(v);
    return d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
  }

  function daysAgo(v) {
    var d = when(v), n = when(S.now);
    if (!d || !n) return null;
    var a = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    var b = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
    return Math.max(0, Math.round((b - a) / 86400000));
  }

  function lastText(v) {
    var n = daysAgo(v);
    if (n === null) return "Nothing yet";
    return n === 0 ? "Today" : n === 1 ? "Yesterday" : n + " days ago";
  }

  // ---------- data ----------

  function load() {
    if (S.loading) return S.loading;
    S.loading = fetch(API, { credentials: "same-origin" })
      .then(function (res) { return res.json().catch(function () { return {}; }); })
      .then(function (data) {
        if (!data || !data.ok) throw new Error("load");
        S.now = data.now || "";
        S.classes = data.classes || [];
        S.rows = data.students || [];
        S.error = false;
        S.ready = true;
        if (S.cls !== "all" && !classById(S.cls)) S.cls = defaultClass();
        return true;
      })
      .catch(function () { S.error = true; return false; })
      .then(function (ok) { S.loading = null; return ok; });
    return S.loading;
  }

  // the class with the most students at risk; the first class when nobody is
  function defaultClass() {
    var best = null, bestN = 0;
    S.classes.forEach(function (c) {
      var n = S.rows.filter(function (r) { return r.classroom_id === c.id && r.status === "at_risk"; }).length;
      if (n > bestN) { best = c; bestN = n; }
    });
    var pick = best || S.classes[0];
    return pick ? String(pick.id) : "all";
  }

  function inClass() {
    return S.rows.filter(function (r) { return S.cls === "all" || String(r.classroom_id) === S.cls; });
  }

  function shownRows(base) {
    var q = S.q;
    var list = base.filter(function (r) {
      if (S.show === "risk" && r.status !== "at_risk") return false;
      if (S.show === "miss" && !r.missing) return false;
      if (q && (r.name + " " + r.email).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    list.sort(function (a, b) {
      var an = a.average == null ? 101 : a.average, bn = b.average == null ? 101 : b.average;
      var byName = a.name.localeCompare(b.name) || a.classroom_id - b.classroom_id;
      if (S.sort === "name") return byName;
      if (S.sort === "std") return an - bn || byName;
      return ORDER[a.status] - ORDER[b.status] || b.missing - a.missing || an - bn || byName;
    });
    return list;
  }

  // ---------- the page ----------

  function build() {
    root.innerHTML =
      '<header class="ts-head"><h2 class="ts-title" id="ts-title">Students</h2><p class="ts-sum" id="ts-sum" aria-live="polite"></p></header>' +
      '<div id="ts-body"></div>';
  }

  function show() {
    if (!root) return;
    if (!S.ready) {
      $("ts-body").innerHTML = '<p class="ts-empty">' + (S.error ? "" : "Loading students…") + "</p>";
      $("ts-sum").textContent = "";
    }
    load().then(function () { render(); });
  }

  function summary() {
    var risk = S.rows.filter(function (r) { return r.status === "at_risk"; });
    var counts = {};
    risk.forEach(function (r) { counts[r.classroom_id] = (counts[r.classroom_id] || 0) + 1; });
    var top = null;
    S.classes.forEach(function (c) { if (counts[c.id] && (!top || counts[c.id] > counts[top.id])) top = c; });
    var titles = S.classes.filter(function (c) { return top && c.title === top.title; }).length;
    var where = top ? (titles > 1 ? classLabel(top) : top.title) : "";
    return "<b>" + plural(S.rows.length, "enrolment") + "</b> across " + plural(S.classes.length, "class", "classes") + ". " +
      (risk.length
        ? '<b class="ts-risk">' + risk.length + " at risk</b>, most in " + esc(where) + "."
        : "No one is at risk.");
  }

  function render() {
    if (!root) return;
    var body = $("ts-body");

    if (S.error) {
      $("ts-sum").textContent = "";
      body.innerHTML = '<p class="ts-empty">Couldn’t load students. <button type="button" class="ts-link" id="ts-retry">Try again</button></p>';
      return;
    }
    if (!S.classes.length) {
      $("ts-sum").textContent = "";
      body.innerHTML = '<p class="ts-empty">You don’t have any classes yet.</p>';
      return;
    }
    if (!S.rows.length) {
      $("ts-sum").textContent = "";
      body.innerHTML = '<p class="ts-empty">No students have joined your classes yet.</p>';
      return;
    }

    $("ts-sum").innerHTML = summary();
    // the class picker lists counts, so rebuild it when classes or enrolments changed since the last visit
    var sig = S.classes.map(function (c) {
      return c.id + ":" + S.rows.filter(function (r) { return r.classroom_id === c.id; }).length;
    }).join(",");
    if (!$("ts-cls") || S.sig !== sig) { S.sig = sig; buildFrame(); }

    var base = inClass();
    var risk = base.filter(function (r) { return r.status === "at_risk"; }).length;
    var miss = base.filter(function (r) { return r.missing; }).length;

    var meta;
    if (S.cls === "all") meta = "Each row is one student in one class, so numbers never mix.";
    else {
      var avgs = base.filter(function (r) { return r.average != null; });
      var avg = avgs.length ? Math.round(avgs.reduce(function (t, r) { return t + r.average; }, 0) / avgs.length) : null;
      meta = "<b>" + plural(base.length, "student") + "</b>" + (avg === null ? "" : " · class average " + avg + "%") +
        " · <b>" + risk + "</b> at risk";
    }
    $("ts-meta").innerHTML = meta;
    $("ts-c-all").textContent = base.length;
    $("ts-c-risk").textContent = risk;
    $("ts-c-miss").textContent = miss;
    $("ts-cls").value = S.cls;

    var list = shownRows(base);
    var pages = Math.max(1, Math.ceil(list.length / PER));
    if (S.page >= pages) S.page = pages - 1;
    var slice = list.slice(S.page * PER, S.page * PER + PER);

    $("ts-head-row").hidden = !slice.length;
    $("ts-rows").innerHTML = slice.length
      ? slice.map(rowHtml).join("")
      : '<p class="ts-empty">' + (base.length ? "No students match." : "No students have joined this class yet.") + "</p>";

    var pager = $("ts-pager");
    if (list.length > PER) {
      pager.innerHTML = "<span>" + (S.page * PER + 1) + "–" + Math.min(list.length, S.page * PER + PER) + " of " + list.length + "</span>" +
        '<div><button type="button" class="ts-btn" data-ts-page="-1"' + (S.page ? "" : " disabled") + ">Previous</button>" +
        '<button type="button" class="ts-btn" data-ts-page="1"' + (S.page < pages - 1 ? "" : " disabled") + ">Next</button></div>";
    } else {
      pager.innerHTML = list.length ? "<span>" + plural(list.length, "student") + "</span>" : "";
    }
  }

  function buildFrame() {
    var opts = S.classes.map(function (c) {
      var n = S.rows.filter(function (r) { return r.classroom_id === c.id; }).length;
      return '<option value="' + esc(c.id) + '">' + esc(classLabel(c)) + "  (" + n + ")</option>";
    }).join("");
    $("ts-body").innerHTML =
      '<div class="ts-classbar"><div class="ts-picker"><select id="ts-cls" aria-label="Class">' + opts +
      '<option value="all">All classes  (' + plural(S.rows.length, "enrolment") + ")</option></select></div>" +
      '<span class="ts-meta" id="ts-meta"></span></div>' +
      '<div class="ts-tools">' +
      '<input type="search" id="ts-q" class="ts-search" placeholder="Search by name or email" aria-label="Search students" autocomplete="off">' +
      '<div class="ts-seg" role="group" aria-label="Show">' +
      '<button type="button" data-ts-show="all">Everyone<i id="ts-c-all"></i></button>' +
      '<button type="button" data-ts-show="risk">At risk<i id="ts-c-risk"></i></button>' +
      '<button type="button" data-ts-show="miss">Missing work<i id="ts-c-miss"></i></button></div>' +
      '<div class="ts-seg ts-seg--end" role="group" aria-label="Sort">' +
      '<button type="button" data-ts-sort="need">Needs attention</button>' +
      '<button type="button" data-ts-sort="name">Name</button>' +
      '<button type="button" data-ts-sort="std">Standing</button></div></div>' +
      '<div class="ts-cols" id="ts-head-row"><span>Student</span><span>Standing</span><span>Missing</span><span>Late</span><span>Last turned in</span><span>Status</span></div>' +
      '<div id="ts-rows"></div><div class="ts-pager" id="ts-pager"></div>';
    $("ts-q").value = S.q;
    syncSeg();
  }

  function syncSeg() {
    root.querySelectorAll("[data-ts-show]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-ts-show") === S.show));
    });
    root.querySelectorAll("[data-ts-sort]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.getAttribute("data-ts-sort") === S.sort));
    });
  }

  function rowHtml(r) {
    var p = pct(r);
    var n = daysAgo(r.last_submitted_at);
    var sub = S.cls === "all" ? classLabel(classById(r.classroom_id)) : r.email;
    var cls = { at_risk: "risk", watch: "watch", on_track: "ok" }[r.status];
    return '<button type="button" class="ts-row' + (S.open === key(r) ? " is-open" : "") + '" data-ts-key="' + esc(key(r)) + '">' +
      '<span class="ts-who"><span class="ts-av" aria-hidden="true">' + window.StudyHubAvatar.svg(r.name) + "</span>" +
      "<span><b>" + esc(r.name) + "</b><small>" + esc(sub) + "</small></span></span>" +
      '<span class="ts-num ts-std' + (p === null ? " ts-zero" : "") + '">' + (p === null ? "—" : p + "%") + "</span>" +
      '<span class="ts-num' + (r.missing ? " ts-miss" : " ts-zero") + '">' + (r.missing || "—") + "</span>" +
      '<span class="ts-num' + (r.late ? "" : " ts-zero") + '">' + (r.late || "—") + "</span>" +
      '<span class="' + (n !== null && n > 6 ? "ts-miss" : n === null ? "ts-zero" : "") + '">' + lastText(r.last_submitted_at) + "</span>" +
      '<span class="ts-st ts-st--' + cls + '">' + LABEL[r.status] + "</span></button>";
  }

  // ---------- the student's record ----------

  function ensureDrawer() {
    if (drawer) return;
    scrim = document.createElement("div");
    scrim.id = "ts-scrim";
    scrim.className = "ts-scrim";
    drawer = document.createElement("aside");
    drawer.id = "ts-drawer";
    drawer.className = "ts-drawer";
    drawer.setAttribute("role", "dialog");
    drawer.setAttribute("aria-modal", "true");
    drawer.setAttribute("aria-labelledby", "ts-d-name");
    drawer.hidden = true;
    document.body.appendChild(scrim);
    document.body.appendChild(drawer);
    scrim.addEventListener("click", function () { closeDrawer(true); });
    drawer.addEventListener("click", onDrawerClick);
    drawer.addEventListener("keydown", trapTab);
  }

  function findRow(k) {
    for (var i = 0; i < S.rows.length; i++) if (key(S.rows[i]) === k) return S.rows[i];
    return null;
  }

  function why(r) {
    var p = pct(r);
    if (r.status === "at_risk") {
      var reasons = (r.reasons || []).map(function (t) { return t.charAt(0).toLowerCase() + t.slice(1); });
      return "<b>At risk:</b> " + esc(reasons.join(" and ")) + "." +
        (r.missing ? " Missing work counts as zero until it’s turned in or excused." : "");
    }
    if (r.status === "watch") return "<b>Worth a look:</b> " + plural(r.missing, "missing assignment") + ".";
    return p === null ? "On track. Nothing is graded yet in this class." : "On track in this class.";
  }

  function workHtml(w) {
    var right, small, cls = "";
    var pctLate = w.is_late ? ' <span class="ts-late">late</span>' : "";
    if (w.status === "graded") {
      right = (w.score == null ? "—" : String(Math.round(w.score * 100) / 100) + "/" + Math.round(w.max_score * 100) / 100) + pctLate;
      small = "Turned in " + shortDate(w.submitted_at);
    } else if (w.status === "submitted") {
      right = '<button type="button" class="ts-link" data-ts-grade="' + esc(w.submission_id) + '">Grade</button>';
      cls = " is-wait";
      small = "Turned in " + shortDate(w.submitted_at) + (w.is_late ? " · late" : "");
    } else if (w.status === "missing") {
      right = "Missing";
      cls = " is-missing";
      small = (w.due_at ? "Was due " + shortDate(w.due_at) + " · " : "") + "nothing turned in";
    } else if (w.status === "excused") {
      right = "Excused";
      cls = " is-up";
      small = "Doesn’t count toward standing";
    } else {
      right = w.due_at ? "Due " + shortDate(w.due_at) : "No due date";
      cls = " is-up";
      small = "Not due yet";
    }
    return '<div class="ts-task"><b>' + esc(w.title) + "</b><small>" + esc(small) + '</small><span class="ts-r' + cls + '">' + right + "</span></div>";
  }

  function openDrawer(k, from) {
    var r = findRow(k);
    if (!r) return;
    ensureDrawer();
    if (from) opener = from;
    S.open = k;
    root.querySelectorAll(".ts-row").forEach(function (b) { b.classList.toggle("is-open", b.getAttribute("data-ts-key") === k); });

    var c = classById(r.classroom_id);
    var p = pct(r);
    var waiting = r.work.filter(function (w) { return w.status === "submitted"; });
    var others = S.rows.filter(function (o) { return o.student_id === r.student_id && o.classroom_id !== r.classroom_id; });

    drawer.innerHTML =
      '<div class="ts-dh"><span class="ts-av ts-av--lg" aria-hidden="true">' + window.StudyHubAvatar.svg(r.name) + "</span>" +
      '<div><h2 id="ts-d-name">' + esc(r.name) + "</h2><p>" + esc(classLabel(c)) + " · " + esc(r.email) + "</p></div>" +
      '<button type="button" class="ts-x" id="ts-d-x" aria-label="Close">×</button></div>' +
      '<div class="ts-db"><div class="ts-facts"><div><small>Standing</small><b>' + (p === null ? "—" : p + "%") + "</b></div>" +
      "<div><small>Missing</small><b>" + r.missing + "</b></div><div><small>Late</small><b>" + r.late + "</b></div></div>" +
      '<p class="ts-say">' + why(r) + "</p>" +
      '<p class="ts-h3">Work in this class</p>' +
      (r.work.length ? r.work.map(workHtml).join("") : '<p class="ts-none">No assignments yet.</p>') +
      (others.length
        ? '<p class="ts-also">Also in ' + others.map(function (o) {
            return '<button type="button" class="ts-link ts-link--u" data-ts-key="' + esc(key(o)) + '">' + esc(classLabel(classById(o.classroom_id))) + "</button>";
          }).join(", ") + ", with its own record.</p>"
        : "") +
      "</div>" +
      '<div class="ts-df">' +
      (waiting.length ? '<button type="button" class="ts-btn ts-btn--pri" data-ts-grade="' + esc(waiting[0].submission_id) + '">Grade waiting work</button>' : "") +
      '<button type="button" class="ts-btn" data-ts-gradebook="' + esc(r.classroom_id) + '">Open gradebook</button></div>';

    drawer.hidden = false;
    // let the browser paint the closed state first so the slide runs
    void drawer.offsetWidth;
    drawer.classList.add("is-on");
    scrim.classList.add("is-on");
    $("ts-d-x").focus();
  }

  function closeDrawer(restore) {
    if (!drawer || drawer.hidden) return;
    drawer.classList.remove("is-on");
    scrim.classList.remove("is-on");
    drawer.hidden = true;
    S.open = null;
    if (root) root.querySelectorAll(".ts-row.is-open").forEach(function (b) { b.classList.remove("is-open"); });
    if (restore && opener) {
      // the list may have been redrawn since: find the same row again
      var k = opener.getAttribute("data-ts-key");
      var again = k && root.querySelector('.ts-row[data-ts-key="' + k + '"]');
      (again || (document.body.contains(opener) ? opener : null) || { focus: function () {} }).focus();
    }
    opener = null;
  }

  function onDrawerClick(e) {
    if (e.target.closest("#ts-d-x")) { closeDrawer(true); return; }
    var other = e.target.closest("[data-ts-key]");
    if (other) { openDrawer(other.getAttribute("data-ts-key")); return; }
    var grade = e.target.closest("[data-ts-grade]");
    if (grade) {
      var id = grade.getAttribute("data-ts-grade");
      closeDrawer(false);
      if (window.teacherGrading) window.teacherGrading.openSubmission(id);
      return;
    }
    var book = e.target.closest("[data-ts-gradebook]");
    if (book) {
      var cid = book.getAttribute("data-ts-gradebook");
      closeDrawer(false);
      if (window.teacherClassroom) window.teacherClassroom.preselect(cid, "gradebook");
      var link = document.querySelector('.primary-nav a[href="#teacher-classroom"]');
      if (link) link.click();
    }
  }

  function trapTab(e) {
    if (e.key !== "Tab") return;
    var items = Array.prototype.slice.call(drawer.querySelectorAll("button:not(:disabled), a[href]"));
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  // ---------- events ----------

  function init() {
    root = $("teacher-students-root");
    if (!root) return;
    build();

    root.addEventListener("click", function (e) {
      if (e.target.closest("#ts-retry")) { S.error = false; show(); return; }
      var row = e.target.closest(".ts-row");
      if (row) { openDrawer(row.getAttribute("data-ts-key"), row); return; }
      var sh = e.target.closest("[data-ts-show]");
      if (sh) { S.show = sh.getAttribute("data-ts-show"); S.page = 0; syncSeg(); render(); return; }
      var so = e.target.closest("[data-ts-sort]");
      if (so) { S.sort = so.getAttribute("data-ts-sort"); S.page = 0; syncSeg(); render(); return; }
      var pg = e.target.closest("[data-ts-page]");
      if (pg) { S.page += Number(pg.getAttribute("data-ts-page")); render(); window.scrollTo(0, 0); }
    });
    root.addEventListener("change", function (e) {
      if (e.target.id === "ts-cls") { S.cls = e.target.value; S.page = 0; render(); }
    });
    root.addEventListener("input", function (e) {
      if (e.target.id === "ts-q") { S.q = e.target.value.trim().toLowerCase(); S.page = 0; render(); }
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && drawer && !drawer.hidden) { e.preventDefault(); closeDrawer(true); }
    });
    document.addEventListener("section:shown", function (e) {
      if (e.detail === "teacher-students") show();
      else closeDrawer(false);
    });
    // grades changed: the numbers here are stale
    window.addEventListener("studyhub:work-graded", function () {
      S.ready = false;
      var section = $("teacher-students");
      if (section && !section.hidden) load().then(function () { render(); });
    });
    // opened straight from a link or a reload: the app showed the section before this ran
    var start = $("teacher-students");
    if (start && !start.hidden) show();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
