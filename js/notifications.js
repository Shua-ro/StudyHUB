// the bell in the header: unread count, a panel with the newest notifications,
// mark as read, and clicking one opens the item it's about (see "deep links" below).
// the count is polled every minute while the tab is visible (no websockets on XAMPP).
// notifications themselves are created on the server (includes/notifications.php)
(function () {
  const API = "api/notifications.php";
  const POLL_MS = 30 * 1000;

  const root = document.querySelector("#notif");
  if (!root) return;

  const $ = (sel) => root.querySelector(sel);
  const toggle = $("#notif-toggle");
  const panel = $("#notif-panel");
  const list = $("#notif-list");
  const badge = $("#notif-badge");
  const live = $("#notif-live");

  const state = { unread: null, items: [], page: 1, pages: 1, loading: false };

  // icon + colour per type
  const TYPES = {
    task_assigned: ["i-check", "info"],
    class_post: ["i-megaphone", "purple"],
    work_graded: ["i-check-circle", "brand"],
    work_due_soon: ["i-hourglass", "warning"],
    work_submitted: ["i-inbox", "info"],
    student_joined: ["i-users", "brand"],
    join_requested: ["i-users", "warning"],
    join_approved: ["i-check-circle", "brand"],
    join_declined: ["i-users", "danger"],
    removed_from_class: ["i-users", "danger"],
    content_removed: ["i-trash", "danger"],
    account_approved: ["i-shield", "brand"],
    role_changed: ["i-user", "warning"],
    teacher_pending: ["i-hourglass", "warning"],
    reset_requested: ["i-shield", "warning"],
  };

  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  // server time is the XAMPP machine's local time, like the rest of the app
  function timeAgo(value) {
    const then = new Date(String(value).replace(" ", "T"));
    const secs = Math.max(0, (Date.now() - then.getTime()) / 1000);
    if (secs < 60) return "Just now";
    if (secs < 3600) return `${Math.floor(secs / 60)} min ago`;
    if (secs < 86400) return `${Math.floor(secs / 3600)} h ago`;
    if (secs < 2 * 86400) return "Yesterday";
    if (secs < 7 * 86400) return `${Math.floor(secs / 86400)} days ago`;
    return then.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  async function api(method, body, query) {
    const res = await fetch(API + (query ? `?${query}` : ""), {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) throw new Error(data.message || "Couldn't load notifications.");
    return data;
  }

  // ---------- badge ----------

  function setUnread(n) {
    const previous = state.unread;
    state.unread = n;
    badge.hidden = n === 0;
    const shown = n > 9 ? "9+" : String(n);
    if (window.motionNumber) window.motionNumber(badge, shown, { key: "notif-badge" });
    else badge.textContent = shown;
    toggle.setAttribute("aria-label", n ? `Notifications, ${n} unread` : "Notifications");
    toggle.classList.toggle("has-unread", n > 0);
    $("#notif-read-all").hidden = n === 0;
    // announce new ones, not the count on page load
    if (previous !== null && n > previous) {
      live.textContent = n - previous === 1 ? "1 new notification" : `${n - previous} new notifications`;
    }
  }

  async function poll() {
    if (document.hidden) return;
    try {
      const data = await api("GET", null, "count=1");
      // something new while the panel is open: show it
      if (!panel.hidden && state.unread !== null && data.unread > state.unread) load(1);
      // something new arrived (approved, new work, a grade...): pages showing that data reload
      if (state.unread !== null && data.unread > state.unread) {
        document.dispatchEvent(new CustomEvent("notifications:new"));
      }
      setUnread(data.unread);
    } catch (e) {
      // signed out or offline: the rest of the page already handles that
    }
  }

  // ---------- panel ----------

  function itemHtml(n) {
    const [icon, tone] = TYPES[n.type] || ["i-bell", "brand"];
    return `<li>
      <button type="button" class="notif-item${n.read ? "" : " is-unread"}" data-notif-id="${n.id}">
        <span class="notif-icon notif-tone-${tone}" aria-hidden="true"><svg class="icon"><use href="#${icon}" /></svg></span>
        <span class="notif-text">
          <span class="notif-title">${esc(n.title)}</span>
          ${n.body ? `<span class="notif-body">${esc(n.body)}</span>` : ""}
          <span class="notif-time">${esc(timeAgo(n.createdAt))}${n.actor ? ` · ${esc(n.actor.name)}` : ""}</span>
        </span>
        ${n.read ? "" : `<span class="notif-dot"><span class="sr-only">Unread</span></span>`}
      </button>
    </li>`;
  }

  function render() {
    if (!state.items.length) {
      list.innerHTML = `<div class="notif-empty">
        <svg class="icon" aria-hidden="true"><use href="#i-bell" /></svg>
        <p class="notif-empty-title">You're all caught up</p>
        <p class="section-note">Grades, new tasks, class posts and account changes show up here.</p>
      </div>`;
    } else {
      list.innerHTML = `<ul role="list">${state.items.map(itemHtml).join("")}</ul>`;
    }
    $("#notif-foot").hidden = state.page >= state.pages;
  }

  async function load(page) {
    if (state.loading) return;
    state.loading = true;
    if (page === 1 && !state.items.length) list.innerHTML = `<p class="notif-loading">Loading…</p>`;
    try {
      const data = await api("GET", null, `page=${page}`);
      state.items = page === 1 ? data.items : state.items.concat(data.items);
      state.page = data.page;
      state.pages = data.pages;
      setUnread(data.unread);
      render();
    } catch (e) {
      list.innerHTML = `<p class="notif-loading">${esc(e.message)} <button type="button" class="notif-text-btn" data-notif-retry>Try again</button></p>`;
    } finally {
      state.loading = false;
    }
  }

  function open() {
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    document.querySelector("#user-menu")?.removeAttribute("open");
    $("#notif-title").focus();
    load(1);
  }

  function close(returnFocus) {
    if (panel.hidden) return;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (returnFocus) toggle.focus();
  }

  async function markRead(id) {
    const n = state.items.find((x) => x.id === id);
    if (!n || n.read) return;
    n.read = true;
    setUnread(Math.max(0, state.unread - 1));
    try {
      setUnread((await api("POST", { action: "read", id })).unread);
    } catch (e) {
      // it stays unread on the server; the next poll fixes the count
    }
  }

  async function markAllRead() {
    state.items.forEach((n) => (n.read = true));
    setUnread(0);
    render();
    $("#notif-title").focus();
    try {
      await api("POST", { action: "read_all" });
    } catch (e) {
      poll();
    }
  }

  // ---------- events ----------

  toggle.addEventListener("click", () => (panel.hidden ? open() : close(false)));
  $("#notif-read-all").addEventListener("click", markAllRead);
  $("#notif-more").addEventListener("click", () => load(state.page + 1));

  list.addEventListener("click", (e) => {
    if (e.target.closest("[data-notif-retry]")) {
      load(1);
      return;
    }
    const btn = e.target.closest("[data-notif-id]");
    if (!btn) return;
    const id = Number(btn.dataset.notifId);
    const n = state.items.find((x) => x.id === id);
    markRead(id);
    close(false);
    // open the item it's about, if this role has that page
    if (n?.link && openLink(n.link)) {
      // lets a page open the right tab (e.g. password requests on Users)
      document.dispatchEvent(new CustomEvent("notification:open", { detail: n }));
      window.scrollTo({ top: 0 });
    } else {
      toggle.focus();
    }
  });

  // ---------- deep links ----------
  // a notification's link is a hash: a page, or a page and an item in it. app.js (routeFromUrl) opens the
  // page, then each page opens the item, with the path after the page name:
  //   student-classroom/class/12/task/45      this file, below
  //   teacher-classroom/class/12/tab/people   js/teacher_classroom.js
  //   teacher-submissions/sub/88              this file, below
  // links saved before this existed are just a page name, which still works. so does a path
  // the page doesn't know: it shows the page.

  function openLink(link) {
    if (typeof routeFromUrl !== "function") return false;
    if (!document.querySelector(`#app > section[id="${link.split("/")[0]}"]`)) return false;   // this role doesn't have that page
    // a history step, so Back returns to where the bell was clicked
    if (location.hash !== "#" + link) history.pushState(null, "", "#" + link);
    routeFromUrl();
    return true;
  }

  // the student's Classroom page: that class, with the task's details open. the class list may still be
  // loading on the first visit, so try again for a few seconds, then settle for just the class
  function openStudentItem(path) {
    if (path[0] !== "class" || !path[1]) return;
    var classId = path[1];
    var taskId = path[2] === "task" ? path[3] : null;
    var tries = 0;
    (function attempt() {
      var done = taskId ? window.showClassroomTask?.(classId, taskId) : window.showClassroomClass?.(classId);
      if (done) return;
      if (++tries < 40) setTimeout(attempt, 100);
      else if (taskId) window.showClassroomClass?.(classId);
    })();
  }

  // the Grading page: the grader, on that piece of work
  function openGraderItem(path) {
    if (path[0] === "sub" && /^\d+$/.test(path[1] || "")) window.teacherGrading?.openSubmission(path[1]);
  }

  function openItem(target) {
    if (!target) return;
    if (target.section === "student-classroom") openStudentItem(target.path);
    else if (target.section === "teacher-submissions") openGraderItem(target.path);
  }
  document.addEventListener("route:path", (e) => openItem(e.detail));
  // the first page load: the router ran before the page scripts were there
  document.addEventListener("DOMContentLoaded", () => openItem(window.routeTarget));

  // closing the grader leaves the page's own link, so a refresh doesn't open it again
  let graderWasOpen = false;
  new MutationObserver(() => {
    const open = document.body.classList.contains("tg-open");
    if (graderWasOpen && !open && location.hash.indexOf("#teacher-submissions/") === 0) {
      history.replaceState(null, "", "#teacher-submissions");
    }
    graderWasOpen = open;
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !panel.hidden) {
      e.preventDefault();
      close(true);
    }
  });
  document.addEventListener("click", (e) => {
    if (!panel.hidden && !root.contains(e.target)) close(false);
  });
  // the user menu and the panel don't stay open together
  document.querySelector("#user-menu")?.addEventListener("toggle", (e) => {
    if (e.target.open) close(false);
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) poll();
  });
  setInterval(poll, POLL_MS);
  poll();
})();
