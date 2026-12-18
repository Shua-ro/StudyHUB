// workflow order
const WORKFLOW_PATH = ["To do", "In progress", "In review", "Done", "Archived"];

// archived task waiting on a delete confirm (or null)
let archiveDeleteId = null;

// archived doesn't count for progress, it's always 100%
const PROGRESS_PATH = WORKFLOW_PATH.filter((status) => status !== "Archived");
function getDaysRemaining(task) {
  if (!task.dueDate) return Infinity;
  const due = new Date(task.dueDate + "T00:00:00");
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((due - today) / 86400000);
}

function getIsOverdue(task) {
  return !isFinished(task) && task.dueDate && getDaysRemaining(task) < 0;
}
function getDaysLabel(task) {
  if (isFinished(task)) return "Finished";
  if (!task.dueDate) return "No due date";
  const d = getDaysRemaining(task);
  if (d < 0) return `${Math.abs(d)} day(s) overdue`;
  if (d === 0) return "Due today";
  return `${d} day(s) left`;
}

function getStatusClass(status) {
  return "status-" + String(status).toLowerCase().replace(/\s+/g, "-");
}

function getStudyHours(task) {
  return (task.estimatedMinutes || 0) / 60;
}
function isFinished(task) {
  return task.status === "Done" || task.status === "Archived";
}

// a task copied from the student's class (includes/tasks.php keeps it in step).
// the teacher owns title, instructions and due date; turning work in moves it to
// In review and the grade moves it to Done, so by hand it can only be started,
// put back, or archived once graded
const CLASS_TASK_MOVES = new Set([
  "To do>In progress",
  "In progress>To do",
  "Done>Archived",
]);
function isClassTask(task) {
  return Boolean(task?.classroomAssignmentId);
}
function classTaskMoveAllowed(task, nextStatus) {
  return !isClassTask(task) || CLASS_TASK_MOVES.has(`${task.status}>${nextStatus}`);
}
function classChipHTML(task) {
  return isClassTask(task)
    ? `<span class="class-task-chip"><svg class="icon" aria-hidden="true"><use href="#i-users" /></svg>Class task</span>`
    : "";
}
// "Turn in" while there's still work to do, nothing once it's turned in
function turnInButtonHTML(task, className = "") {
  if (!isClassTask(task) || task.classroomId == null) return "";
  if (task.status !== "To do" && task.status !== "In progress") return "";
  return `<button type="button" class="${className}" data-action="open-class" data-class-id="${escapeHTML(task.classroomId)}" aria-label="Turn in ${escapeHTML(task.title)} in Classroom">Turn in</button>`;
}

// allowed status moves. personal tasks are a simple to-do: done or not done, and done ones
// can be archived. (class work isn't here: its status is set by the class rules on the server.)
// In progress / In review only exist on tasks from the old 5-step workflow; they can still finish.
const MARK_DONE = { actionLabel: "Mark done", condition: "hasTaskBasics", row: true, emphasis: true };
const MARK_NOT_DONE = { actionLabel: "Mark not done", condition: "hasTaskBasics", row: true, emphasis: false };
const TRANSITION_MATRIX = {
  "To do": { Done: MARK_DONE },
  "In progress": { Done: MARK_DONE, "To do": MARK_NOT_DONE },
  "In review": { Done: MARK_DONE, "To do": MARK_NOT_DONE },
  Done: {
    "To do": MARK_NOT_DONE,
    Archived: { actionLabel: "Archive", condition: "isDone", row: true, emphasis: false },
  },
  // archived is final
  Archived: {},
};

const TRANSITION_CONDITIONS = {
  hasTaskBasics: (task) =>
    Boolean(
      String(task.title ?? "").trim() &&
      String(task.subject ?? "").trim() &&
      (task.dueDate || task.classroomAssignmentId),
    ),

  // archiving a done task only needs title + subject
  isDone: (task) =>
    Boolean(
      String(task.title ?? "").trim() && String(task.subject ?? "").trim(),
    ),
};

const AUTH = window.StudyHubAuth;
const ROLES = AUTH.ROLES;

// session's dead (suspended, banned, logged out everywhere)? go to login and say why,
// instead of saves just failing quietly
const LOGIN_NOTICES = ["suspended", "banned", "pending", "signed_out"];
const nativeFetch = window.fetch.bind(window);
window.fetch = async (...args) => {
  const response = await nativeFetch(...args);
  const url = String(args[0]?.url ?? args[0] ?? "");
  if (response.status === 401 && url.includes("api/")) {
    let code = "";
    try {
      code = (await response.clone().json()).code ?? "";
    } catch {
      /* not JSON, just redirect */
    }
    const notice = LOGIN_NOTICES.includes(code) ? `?notice=${code}` : "";
    window.location.replace(`login.html${notice}`);
  }
  // after an admin reset nothing works until they pick a new password
  if (response.status === 403 && url.includes("api/")) {
    try {
      if ((await response.clone().json()).code === "must_change_password") {
        showPasswordChangeRequired();
      }
    } catch {
      /* not JSON */
    }
  }
  return response;
};

// dev role override (?dev=1 + a saved role)
let devRoleOverride = null;
if (new URLSearchParams(location.search).has("dev")) {
  devRoleOverride = sessionStorage.getItem("devRoleOverride");
  console.log(
    "[dev-startup] devRoleOverride from sessionStorage:",
    devRoleOverride,
  );
}

let currentUser = null;
try {
  currentUser = AUTH.getSessionUser();
} catch (error) {
  const message = document.querySelector("#app-message");
  if (message) {
    message.textContent = error.message;
    message.hidden = false;
  }
}

console.log("[dev-startup] currentUser before override:", currentUser?.role);

if (devRoleOverride && currentUser) {
  currentUser = { ...currentUser, role: devRoleOverride };
  console.log("[dev-startup] currentUser after override:", currentUser.role);
}

let currentView = currentUser
  ? (ROLES[currentUser.role]?.view ?? "student")
  : "guest";
const session = {
  userId: currentUser?.id ?? null,
  displayName: currentUser?.displayName ?? "Guest",
  role: currentUser?.role ?? null,
};

const CAPABILITIES = {
  // Tasks
  TASK_VIEW_OWN: "task:view-own",
  TASK_CREATE: "task:create",
  TASK_EDIT_OWN: "task:edit-own",
  TASK_STATUS: "task:status",
  TASK_ARCHIVE: "task:archive",
  TASK_VIEW_ALL: "task:view-all",
  // Users / Admin
  USER_MANAGE: "user:manage",
  // Classrooms
  CLASS_CREATE: "class:create",
  CLASS_JOIN: "class:join",
  CLASS_GRADE: "class:grade",
  // Analytics / Dashboards
  ANALYTICS_VIEW: "analytics:view",
  // Features
  POMODORO_USE: "pomodoro:use",
};

const ROLE_PERMISSIONS = {
  student: new Set([
    CAPABILITIES.TASK_VIEW_OWN,
    CAPABILITIES.TASK_CREATE,
    CAPABILITIES.TASK_EDIT_OWN,
    CAPABILITIES.TASK_STATUS,
    CAPABILITIES.TASK_ARCHIVE,
    CAPABILITIES.CLASS_JOIN,
    CAPABILITIES.CLASS_CREATE,
    CAPABILITIES.POMODORO_USE,
  ]),
  teacher: new Set([
    CAPABILITIES.TASK_VIEW_OWN,
    CAPABILITIES.CLASS_CREATE,
    CAPABILITIES.CLASS_GRADE,
    CAPABILITIES.ANALYTICS_VIEW,
  ]),
  admin: new Set(Object.values(CAPABILITIES)),
  super_admin: new Set(Object.values(CAPABILITIES)),
};

// heads up: this only decides what to SHOW. the real checks are server side
// (permissions.php + auth.php), don't rely on this for security

function allowed(capability) {
  return ROLE_PERMISSIONS[session.role]?.has(capability) ?? false;
}

// same thing but checks ownership too
function allowedOn(capability, task) {
  if (!allowed(capability)) return false;
  if (capability === CAPABILITIES.TASK_EDIT_OWN) return canEditTask(task);
  if (capability === CAPABILITIES.TASK_STATUS) return canEditTask(task);
  if (capability === CAPABILITIES.TASK_ARCHIVE) return task.status === "Done";
  return true;
}

if (!currentUser) {
  window.location.replace("login.html");
}

// hide whatever this role can't use, then show the page
function applyRoleView() {
  console.log(
    "[applyRoleView] currentView:",
    currentView,
    "currentUser.role:",
    currentUser?.role,
  );
  document.querySelectorAll("[data-view]").forEach((element) => {
    if (!element.dataset.view.split(/\s+/).includes(currentView)) {
      element.remove();
    }
  });

  const root = document.documentElement;
  root.dataset.appView = currentView;
  if (currentUser) root.dataset.role = currentUser.role;
  console.log(
    "[applyRoleView] root.dataset.appView set to:",
    root.dataset.appView,
    "root.dataset.role:",
    root.dataset.role,
  );

  if (currentUser) {
    setLabel("#user-label", currentUser.displayName);
    setLabel("#user-role", ROLES[currentUser.role]?.label ?? currentUser.role);
    renderAvatar(
      document.querySelector("#user-initials"),
      currentUser.displayName,
      window.STUDYHUB_USER?.avatarUrl,
    );
  }

  if (currentView === "admin") {
    setLabel("#admin-name", currentUser.displayName);
    const adminSection = document.querySelector("#admin-dashboard");
    if (adminSection) adminSection.hidden = false;
    document
      .querySelector(".primary-nav a")
      ?.setAttribute("aria-current", "page");
    loadAdminOverview();
    loadAdminReports();
  }

  if (currentView === "teacher") {
    const teacherSection = document.querySelector("#teacher-dashboard");
    if (teacherSection) teacherSection.hidden = false;
    document
      .querySelector('.primary-nav a[href="#teacher-dashboard"]')
      ?.setAttribute("aria-current", "page");
  }

  root.dataset.ready = "true";
}

// default avatar: a small geometric mark generated from the name, so the same person
// always gets the same one. no network, no stored file. colors are fixed (not theme
// tokens) so a person looks the same in light and dark mode.
const AVATAR_PALETTES = [
  ["#1f4d3f", "#8fd4b5", "#f2c45a"],
  ["#23395b", "#7cb6f2", "#f4a582"],
  ["#4a2f5c", "#c3a1f2", "#8fd4b5"],
  ["#5c3a1e", "#f2c45a", "#7cc6dc"],
  ["#2e4a4f", "#7cc6dc", "#f47c7c"],
  ["#3d3f2a", "#c9d68a", "#c3a1f2"],
  ["#5a2a2a", "#f4a582", "#f2e3c4"],
  ["#263238", "#b0bec5", "#8fd4b5"],
];
function avatarHash(text) {
  let h = 2166136261;
  for (const ch of String(text ?? "").trim().toLowerCase()) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function avatarSVG(name) {
  const h = avatarHash(name);
  const [bg, a, b] = AVATAR_PALETTES[h % AVATAR_PALETTES.length];
  const rot = ((h >>> 3) % 4) * 90;
  const shapes = [
    `<circle cx="0" cy="0" r="26" fill="${a}"/><circle cx="29" cy="29" r="7" fill="${b}"/>`,
    `<path d="M0 40 L40 0 L40 40Z" fill="${a}"/><circle cx="13" cy="13" r="7" fill="${b}"/>`,
    `<path d="M0 20 A20 20 0 0 1 40 20Z" fill="${a}"/><rect x="12" y="24" width="16" height="8" rx="4" fill="${b}"/>`,
    `<circle cx="20" cy="20" r="13" fill="none" stroke="${a}" stroke-width="6"/><circle cx="20" cy="20" r="4" fill="${b}"/>`,
    `<rect x="0" y="0" width="20" height="40" fill="${a}"/><circle cx="20" cy="20" r="9" fill="${b}"/>`,
  ][(h >>> 5) % 5];
  return `<svg class="av-gen" viewBox="0 0 40 40" aria-hidden="true" focusable="false"><rect width="40" height="40" fill="${bg}"/><g transform="rotate(${rot} 20 20)">${shapes}</g></svg>`;
}

// profile photo if there is one, otherwise the generated mark. used by the header, user list and Files page
function avatarHTML(name, avatarUrl, className = "avatar") {
  const inner = avatarUrl
    ? `<img src="${escapeHTML(avatarUrl)}" alt="" loading="lazy" />`
    : avatarSVG(name);
  return `<span class="${escapeHTML(className)}${avatarUrl ? " has-photo" : ""}" aria-hidden="true">${inner}</span>`;
}

function renderAvatar(element, name, avatarUrl) {
  if (!element) return;
  element.classList.toggle("has-photo", Boolean(avatarUrl));
  element.innerHTML = avatarUrl
    ? `<img src="${escapeHTML(avatarUrl)}" alt="" />`
    : avatarSVG(name);
}
window.StudyHubAvatar = { html: avatarHTML, render: renderAvatar, svg: avatarSVG };

function setLabel(selector, text) {
  const element = document.querySelector(selector);
  if (element) element.textContent = text;
}

// "Ana Bautista" -> "AB"
function initialsOf(name) {
  return (
    String(name ?? "")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "?"
  );
}

// admin dashboard usage report + sign-ins chart.
// careful: this runs from applyRoleView() at startup, so don't touch any const
// declared further down this file before the first await
async function loadAdminReports() {
  let data;
  try {
    const response = await fetch("api/admin.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "reports" }),
    });
    data = await response.json();
  } catch {
    return;
  }
  if (!data?.ok) return;

  const { accounts, content, security, signIns } = data;
  setLabel("#report-active7", String(accounts.active7));
  setLabel("#report-new7", String(accounts.new7));
  setLabel("#report-new30", `${accounts.new30} in the last 30 days`);
  setLabel("#report-tasks7", String(content.tasksCreated7));
  setLabel("#report-completion", `${content.completionRate}%`);
  setLabel("#report-tasks-total", `of ${content.tasks} task${content.tasks === 1 ? "" : "s"} finished`);
  // classrooms teachers run; "classes" from the API are students' timetable entries
  setLabel("#report-classes", String(content.classrooms ?? 0));
  setLabel("#report-schedules", `${content.classes} schedule entr${content.classes === 1 ? "y" : "ies"}`);
  setLabel("#report-notes", String(content.notes));

  // only super admins get the security numbers
  const securityBlock = document.querySelector("#report-security");
  if (securityBlock) securityBlock.hidden = !security;
  if (security) {
    setLabel("#report-failed7", String(security.failed7));
    setLabel("#report-blocked7", String(security.blocked7));
    setLabel("#report-denied7", String(security.denied7));
  }

  renderSignInChart(signIns);
}

// simple bar chart, plain html/css, no library. labels on the busiest day + today,
// tooltip on hover/focus, and a hidden table for screen readers
function renderSignInChart(days) {
  const chart = document.querySelector("#signins-chart");
  if (!chart) return;
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const max = Math.max(...days.map((day) => day.count));
  setLabel("#signins-total", `${total} sign-in${total === 1 ? "" : "s"} in total`);
  document.querySelector("#signins-empty").hidden = total > 0;
  chart.hidden = total === 0;

  // round the scale up to 1, 2, 5, 10, 20, 50...
  const niceMax = (() => {
    if (max <= 4) return 4;
    const power = 10 ** Math.floor(Math.log10(max));
    return [1, 2, 5, 10].map((step) => step * power).find((value) => value >= max);
  })();

  const label = (iso, options) =>
    new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, options);
  const lastIndex = days.length - 1;
  const busiest = days.findIndex((day) => day.count === max);

  const columns = days
    .map((day, index) => {
      const height = (day.count / niceMax) * 100;
      const isToday = index === lastIndex;
      const showValue = day.count > 0 && (index === busiest || isToday);
      const full = `${label(day.date, { weekday: "short", month: "short", day: "numeric" })}: ${day.count} sign-in${day.count === 1 ? "" : "s"}`;
      const axis = isToday ? "Today" : label(day.date, index === 0 ? { month: "short", day: "numeric" } : { day: "numeric" });
      return `
        <div class="bar-col" tabindex="0" data-tip="${escapeHTML(full)}" aria-label="${escapeHTML(full)}">
          <div class="bar-plot">
            ${showValue ? `<span class="bar-value">${day.count}</span>` : ""}
            <span class="bar-mark" style="height:${height}%"></span>
          </div>
          <span class="bar-x${isToday ? " is-today" : ""}">${escapeHTML(axis)}</span>
        </div>`;
    })
    .join("");

  chart.innerHTML = `
    <div class="bar-grid" aria-hidden="true">
      <span style="bottom:100%">${niceMax}</span>
      <span style="bottom:50%">${niceMax / 2}</span>
    </div>
    <div class="bar-cols">${columns}</div>
    <div class="chart-tooltip" role="presentation" hidden></div>`;

  document.querySelector("#signins-table").innerHTML = days
    .map(
      (day) =>
        `<tr><td>${escapeHTML(label(day.date, { weekday: "short", month: "short", day: "numeric" }))}</td><td>${day.count}</td></tr>`,
    )
    .join("");

  const tooltip = chart.querySelector(".chart-tooltip");
  const show = (col) => {
    tooltip.textContent = col.dataset.tip;
    tooltip.hidden = false;
    const chartBox = chart.getBoundingClientRect();
    const colBox = col.getBoundingClientRect();
    const center = colBox.left - chartBox.left + colBox.width / 2;
    tooltip.style.left = `${Math.min(Math.max(center, 80), chartBox.width - 80)}px`;
    chart.querySelectorAll(".bar-col.is-active").forEach((c) => c.classList.remove("is-active"));
    col.classList.add("is-active");
  };
  const hide = () => {
    tooltip.hidden = true;
    chart.querySelectorAll(".bar-col.is-active").forEach((c) => c.classList.remove("is-active"));
  };
  chart.querySelectorAll(".bar-col").forEach((col) => {
    col.addEventListener("mouseenter", () => show(col));
    col.addEventListener("focus", () => show(col));
    col.addEventListener("blur", hide);
  });
  chart.addEventListener("mouseleave", hide);
}

// System checks page: when the deadline check last ran and when the last backup was taken
async function loadSystemStatus() {
  const error = document.querySelector("#sys-status-error");
  if (!document.querySelector("#admin-system-status")) return;
  const when = (value) =>
    value
      ? new Date(String(value).replace(" ", "T")).toLocaleString(undefined, {
          month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
        })
      : null;
  try {
    const response = await fetch("api/admin.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "system_status" }),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "Could not load the system status.");
    setLabel("#sys-sweep-last", when(data.lastSweepAt) ?? "Not yet");
    const n = data.closed7;
    setLabel(
      "#sys-sweep-closed",
      n === 0
        ? "Nothing closed"
        : `${n} assignment${n === 1 ? "" : "s"}, ${data.missing7} piece${data.missing7 === 1 ? "" : "s"} of work marked missing`,
    );
    setLabel("#sys-backup-last", when(data.lastBackupAt) ?? "No backup taken yet");
    if (error) error.hidden = true;
  } catch (problem) {
    if (error) {
      error.textContent = problem.message;
      error.hidden = false;
    }
  }
}

document.addEventListener("section:shown", (event) => {
  if (event.detail === "system-checks") loadSystemStatus();
});

// admin dashboard account counts
async function loadAdminOverview() {
  const error = document.querySelector("#admin-overview-error");
  try {
    const response = await fetch("api/admin.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "overview" }),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "Could not load the overview.");

    const { byRole, byStatus } = data;
    setLabel("#admin-stat-total", String(data.total));
    setLabel("#admin-stat-student", String(byRole.student ?? 0));
    setLabel("#admin-stat-teacher", String(byRole.teacher ?? 0));
    setLabel(
      "#admin-stat-staff",
      String((byRole.admin ?? 0) + (byRole.super_admin ?? 0)),
    );
    setLabel("#admin-stat-pending", String(byStatus.pending ?? 0));
    setLabel(
      "#admin-stat-blocked",
      String((byStatus.suspended ?? 0) + (byStatus.banned ?? 0)),
    );
    // only highlight approvals if someone's waiting
    document
      .querySelector('[data-stat="pending"]')
      ?.classList.toggle("has-items", (byStatus.pending ?? 0) > 0);
    const review = document.querySelector("#admin-review-pending");
    if (review) review.hidden = !((byStatus.pending ?? 0) > 0);
    if (error) error.hidden = true;
  } catch (problem) {
    if (error) {
      error.textContent = problem.message;
      error.hidden = false;
    }
  }
}

// the Overview is loaded once at sign-in, so it came back with old counts after a class or an
// account was added elsewhere. Load it again each time the page is shown.
document.addEventListener("section:shown", (event) => {
  if (event.detail !== "admin-dashboard" || currentView !== "admin") return;
  loadAdminOverview();
  loadAdminReports();
});

const logoutButton = document.querySelector("#logout-btn");

if (logoutButton) {
  logoutButton.addEventListener("click", () => {
    window.motionUndoFlush?.(); // a delete still counting down goes out before the session ends
    try {
      AUTH.clearSession();
    } catch (error) {
      const message = document.querySelector("#app-message");
      if (message) {
        message.textContent = error.message;
        message.hidden = false;
      }
      return;
    }
    window.location.href = "logout.php";
  });
}

applyRoleView();

const state = {
  // tasks/classes/notes come from the db via index.php, no sample data here
  records: [],

  query: "",

  filters: {
    status: "ALL",
    priority: "ALL",
  },

  sort: {
    key: "dueDate",
    direction: "asc",
  },

  page: 1,
  pageSize: 5,
  selectedRecord: null,
  editingRecord: null,
  archivedRecords: [],

  schedules: [],
  editingSchedule: null,

  notes: [],
  editingNote: null,

  auditLog: [],
  preferences: {
    theme: null,
  },
};

// backup format version. bump it when the format changes (data.php rejects versions it doesn't know)
const SCHEMA_VERSION = 1;
let pendingImport = null;

// old builds kept a copy of everything in localStorage. the db is the only copy now so
// clear the leftover, otherwise it'd stick around on shared computers after logout
try {
  localStorage.removeItem("studyhub-state-v1");
} catch {
  /* storage blocked, nothing to clean */
}

function showStorageStatus(message, isError = false) {
  const status = document.querySelector("#storage-status-message");
  if (!status) return;

  status.textContent = message;
  status.hidden = !message;
  status.setAttribute("role", isError ? "alert" : "status");
}

function hasUniqueIds(items) {
  return (
    Array.isArray(items) &&
    items.every((item) => item && typeof item.id === "string" && item.id) &&
    new Set(items.map((item) => item.id)).size === items.length
  );
}

function isValidPayload(payload) {
  if (
    !payload ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    payload.schemaVersion !== SCHEMA_VERSION ||
    typeof payload.savedAt !== "string" ||
    Number.isNaN(Date.parse(payload.savedAt)) ||
    !["super_admin", "admin", "student", "teacher"].includes(payload.activeRole) ||
    (payload.preferences !== undefined &&
      (typeof payload.preferences !== "object" ||
        !["dark", "light", "system"].includes(payload.preferences.theme) ||
        !payload.preferences.filters ||
        !["ALL", ...WORKFLOW_PATH].includes(
          payload.preferences.filters.status,
        ) ||
        !["ALL", "High", "Medium", "Low"].includes(
          payload.preferences.filters.priority,
        ) ||
        !payload.preferences.sort ||
        ![
          "title",
          "subject",
          "dueDate",
          "createdAt",
          "priority",
          "status",
        ].includes(payload.preferences.sort.key) ||
        !["asc", "desc"].includes(payload.preferences.sort.direction) ||
        ![5, 10, 15].includes(payload.preferences.pageSize))) ||
    !Array.isArray(payload.records) ||
    !Array.isArray(payload.archivedRecords) ||
    !Array.isArray(payload.schedules) ||
    !Array.isArray(payload.notes) ||
    (payload.auditLog !== undefined && !Array.isArray(payload.auditLog))
  ) {
    return false;
  }

  const allTasks = [...payload.records, ...payload.archivedRecords];
  if (
    !hasUniqueIds(payload.records) ||
    !hasUniqueIds(payload.archivedRecords) ||
    new Set(allTasks.map((task) => task.id)).size !== allTasks.length ||
    allTasks.some(
      (task) =>
        typeof task.title !== "string" ||
        typeof task.subject !== "string" ||
        typeof task.description !== "string" ||
        typeof task.dueDate !== "string" ||
        !["High", "Medium", "Low"].includes(task.priority) ||
        !WORKFLOW_PATH.includes(task.status) ||
        typeof task.createdAt !== "string" ||
        !Number.isFinite(task.estimatedMinutes) ||
        !Array.isArray(task.workflowHistory),
    ) ||
    payload.schedules.some(
      (item) =>
        !item ||
        typeof item.id !== "string" ||
        ![
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
          "Sunday",
        ].includes(item.day) ||
        typeof item.startTime !== "string" ||
        typeof item.endTime !== "string" ||
        typeof item.className !== "string" ||
        typeof item.courseCode !== "string" ||
        typeof item.instructor !== "string",
    ) ||
    !hasUniqueIds(payload.schedules) ||
    payload.notes.some(
      (item) =>
        !item ||
        typeof item.id !== "string" ||
        typeof item.title !== "string" ||
        typeof item.body !== "string" ||
        typeof item.remark !== "string",
    ) ||
    !hasUniqueIds(payload.notes) ||
    (Array.isArray(payload.auditLog) &&
      payload.auditLog.some(
        (entry) =>
          !entry ||
          typeof entry.timestamp !== "string" ||
          Number.isNaN(Date.parse(entry.timestamp)) ||
          typeof entry.actor !== "string" ||
          typeof entry.action !== "string" ||
          typeof entry.targetId !== "string" ||
          typeof entry.details !== "string",
      ))
  ) {
    return false;
  }

  return true;
}

// export file. import checks it with isValidPayload()
function createBackupPayload() {
  return {
    schemaVersion: SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
    records: state.records,
    archivedRecords: state.archivedRecords,
    schedules: state.schedules,
    notes: state.notes,
    preferences: {
      theme: state.preferences.theme,
      filters: state.filters,
      sort: state.sort,
      pageSize: state.pageSize,
    },
    activeRole: session.role,
    // audit log lives on the server now
  };
}

// all of these come from the db (index.php sets them)
if (Array.isArray(window.STUDYHUB_TASKS)) {
  state.records = window.STUDYHUB_TASKS.filter((t) => t.status !== "Archived");
  state.archivedRecords = window.STUDYHUB_TASKS.filter(
    (t) => t.status === "Archived",
  );
}

if (Array.isArray(window.STUDYHUB_SCHEDULES)) {
  state.schedules = window.STUDYHUB_SCHEDULES;
}

if (Array.isArray(window.STUDYHUB_NOTES)) {
  state.notes = window.STUDYHUB_NOTES;
}

if (Array.isArray(window.STUDYHUB_AUDIT)) {
  state.auditLog = window.STUDYHUB_AUDIT;
}

// prefs: theme, filters, sort, page size
if (
  window.STUDYHUB_PREFERENCES &&
  typeof window.STUDYHUB_PREFERENCES === "object"
) {
  state.preferences.theme = window.STUDYHUB_PREFERENCES.theme ?? "system";
  state.filters = window.STUDYHUB_PREFERENCES.filters ?? {
    status: "ALL",
    priority: "ALL",
  };
  state.sort = window.STUDYHUB_PREFERENCES.sort ?? {
    key: "dueDate",
    direction: "asc",
  };
  state.pageSize = window.STUDYHUB_PREFERENCES.pageSize ?? 5;
}

function normalize(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase();
}

function canEditTask(task) {
  return !isFinished(task);
}

function showMessage(message) {
  const messageRegion = document.querySelector("#app-message");
  if (!messageRegion) return;

  messageRegion.textContent = message;
  messageRegion.hidden = false;

  // it floats over the page so clear it after a bit
  clearTimeout(showMessage.timer);
  showMessage.timer = setTimeout(() => {
    messageRegion.hidden = true;
  }, 4500);
}

// toast
function showToast(message, duration = 2000) {
  const container = document.querySelector("#toast-container");
  if (!container) return;

  const toast = document.createElement("div");
  toast.className = "toast";
  toast.setAttribute("role", "alert");
  toast.setAttribute("aria-live", "polite");
  toast.textContent = message;

  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add("toast-show");
  });

  setTimeout(() => {
    toast.classList.remove("toast-show");
    toast.classList.add("toast-hide");
    toast.addEventListener("transitionend", () => toast.remove(), {
      once: true,
    });
  }, duration);
}

// search: every word has to match somewhere (title, subject, desc, id, tags, priority, status, due).
// ignores case, accents and extra spaces
function searchText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function searchTokens(query) {
  return searchText(query).split(" ").filter(Boolean);
}

// relevance score, -1 = no match
function taskSearchScore(task, tokens) {
  if (!tokens.length) return 0;

  const title = searchText(task.title);
  const subject = searchText(task.subject);
  const others = [
    task.id,
    task.description,
    task.priority,
    task.status,
    task.dueDate,
    Array.isArray(task.tags) ? task.tags.join(" ") : task.tags,
  ].map(searchText);

  let score = 0;

  for (const token of tokens) {
    if (title.startsWith(token)) score += 100;
    else if (title.split(" ").some((word) => word.startsWith(token))) score += 80;
    else if (title.includes(token)) score += 60;
    else if (subject.includes(token)) score += 30;
    else if (others.some((value) => value.includes(token))) score += 10;
    else return -1;
  }

  return score;
}

// db search results (api/tasks.php?q=). while the db is still answering,
// the local match gets used so typing doesn't lag
const dbTaskSearch = {
  query: null,       // the query this answer belongs to
  classes: [],       // the student's classes that match (api/search.php)
  work: [],          // class work that matches
  order: new Map(),  // task id -> rank (0 = best match)
  archived: 0,       // matching tasks that are in Archives
  pending: null,     // query being fetched right now
  timer: null,
  seq: 0,
};

function dbSearchReady(query) {
  return dbTaskSearch.query !== null && dbTaskSearch.query === query.trim();
}

function forgetDbSearch() {
  dbTaskSearch.query = null;
  dbTaskSearch.classes = [];
  dbTaskSearch.work = [];
  dbTaskSearch.order = new Map();
  dbTaskSearch.archived = 0;
}

// ask the db what matches, onDone() only fires if it's still the latest request
async function fetchDbSearch(query, onDone) {
  const q = query.trim();
  if (!q) {
    forgetDbSearch();
    onDone?.();
    return;
  }
  if (dbSearchReady(q) || dbTaskSearch.pending === q) return;

  const seq = ++dbTaskSearch.seq;
  dbTaskSearch.pending = q;
  try {
    const response = await fetch(`api/search.php?q=${encodeURIComponent(q)}`, {
      credentials: "same-origin",
    });
    const data = await response.json();
    if (seq !== dbTaskSearch.seq) return;   // stale, newer search going
    if (!data.ok) throw new Error(data.message || "Search failed.");
    dbTaskSearch.query = q;
    dbTaskSearch.classes = data.classes || [];
    dbTaskSearch.work = data.work || [];
    dbTaskSearch.order = new Map((data.checklist?.ids || []).map((id, rank) => [id, rank]));
    dbTaskSearch.archived = Number(data.checklist?.archived) || 0;
    onDone?.();
  } catch (error) {
    console.warn("[search] database search failed, using local match:", error);
  } finally {
    if (seq === dbTaskSearch.seq) dbTaskSearch.pending = null;
  }
}

// debounced
function scheduleDbSearch(query, onDone) {
  clearTimeout(dbTaskSearch.timer);
  dbTaskSearch.timer = setTimeout(() => fetchDbSearch(query, onDone), 200);
}

function matchesQuery(task) {
  const q = state.query.trim();
  if (!q) return true;
  if (dbSearchReady(q)) return dbTaskSearch.order.has(task.id);
  return taskSearchScore(task, searchTokens(q)) >= 0;
}

function matchesFilters(task) {
  const statusMatches =
    state.filters.status === "ALL" || task.status === state.filters.status;

  const priorityMatches =
    state.filters.priority === "ALL" ||
    task.priority === state.filters.priority;

  return statusMatches && priorityMatches && matchesDueRange(task);
}

// inclusive due-date range (YYYY-MM-DD strings compare correctly); an empty end is open.
// tasks with no due date drop out once any end is set. from > to is invalid, so no filtering.
function matchesDueRange(task) {
  const from = state.dueFrom || "";
  const to = state.dueTo || "";
  if (!from && !to) return true;
  if (from && to && from > to) return true;
  if (!task.dueDate) return false;
  if (from && task.dueDate < from) return false;
  if (to && task.dueDate > to) return false;
  return true;
}

function updateDueRangeError() {
  const error = document.querySelector("#due-range-error");
  const from = document.querySelector("#due-from-filter");
  const to = document.querySelector("#due-to-filter");
  const bad = Boolean(state.dueFrom && state.dueTo && state.dueFrom > state.dueTo);
  if (error) error.textContent = bad ? "“Due from” must be on or before “Due to”." : "";
  [from, to].forEach((el) => {
    if (el) el.setAttribute("aria-invalid", bad ? "true" : "false");
  });
}

function priorityRank(priority) {
  const ranks = {
    High: 3,
    Medium: 2,
    Low: 1,
  };

  return ranks[priority] ?? 0;
}

function compareRecords(a, b) {
  const { key, direction } = state.sort;
  let result = 0;

  if (key === "priority") {
    result = priorityRank(a.priority) - priorityRank(b.priority);
  } else if (key === "dueDate" || key === "createdAt") {
    result = new Date(a[key]) - new Date(b[key]);
  } else {
    result = String(a[key]).localeCompare(String(b[key]));
  }

  if (result === 0) {
    result = a.id.localeCompare(b.id);
  }

  return direction === "desc" ? -result : result;
}

function getVisibleRecords() {
  return [...state.records]
    .filter(matchesQuery)
    .filter(matchesFilters)
    .sort(compareRecords);
}

function getCurrentPageRecords(records) {
  const start = (state.page - 1) * state.pageSize;
  return records.slice(start, start + state.pageSize);
}

function getAvailableTransitions(task) {
  const transitions = Object.hasOwn(TRANSITION_MATRIX, task.status)
    ? TRANSITION_MATRIX[task.status]
    : {};

  return Object.entries(transitions).filter(
    ([nextStatus, transition]) =>
      classTaskMoveAllowed(task, nextStatus) &&
      TRANSITION_CONDITIONS[transition.condition](task),
  );
}

function getWorkflowProgress(status) {
  if (status === "Archived") return 100;

  const stageIndex = PROGRESS_PATH.indexOf(status);
  const finalStageIndex = PROGRESS_PATH.length - 1;

  if (stageIndex < 0) return null;

  return Math.round((stageIndex / finalStageIndex) * 100);
}

function evaluateTransition(task, nextStatus) {
  const availableTransitions = Object.hasOwn(TRANSITION_MATRIX, task.status)
    ? TRANSITION_MATRIX[task.status]
    : {};
  const transition = Object.hasOwn(availableTransitions, nextStatus)
    ? availableTransitions[nextStatus]
    : null;

  if (!transition) {
    return {
      allowed: false,
      message: `Transition from "${task.status}" to "${nextStatus}" is not allowed.`,
    };
  }

  if (!classTaskMoveAllowed(task, nextStatus)) {
    return {
      allowed: false,
      message: "Turn in your work in Classroom; this task moves on its own when you do.",
    };
  }

  const condition = TRANSITION_CONDITIONS[transition.condition];

  if (!condition(task)) {
    return {
      allowed: false,
      message: `Cannot ${transition.actionLabel.toLowerCase()}: required task details are missing.`,
    };
  }

  return { allowed: true, transition };
}

function attemptTransition(
  task,
  nextStatus,
  timestamp = new Date().toISOString(),
) {
  const result = evaluateTransition(task, nextStatus);

  if (!result.allowed) return result;

  const historyEntry = {
    timestamp,
    previousStatus: task.status,
    nextStatus,
    actionLabel: result.transition.actionLabel,
  };

  return {
    allowed: true,
    record: {
      ...task,
      status: nextStatus,
      workflowHistory: [...(task.workflowHistory ?? []), historyEntry],
    },
    historyEntry,
  };
}

function renderRecords(records) {
  const tableBody = document.querySelector("#task-table-body");

  if (!tableBody) return;

  const pageRecords = getCurrentPageRecords(records);

  tableBody.innerHTML = pageRecords
    .map((task) => {
      const overdue = getIsOverdue(task);

      return `
        <tr data-id="${task.id}">
          <td>${escapeHTML(task.title)}${classChipHTML(task)}</td>
          <td>${escapeHTML(task.subject)}</td>
          <td>${escapeHTML(task.dueDate)}</td>
          <td>${escapeHTML(task.priority)}</td>
          <td><span class="status-pill ${getStatusClass(task.status)}">${escapeHTML(task.status)}</span></td>
          <td class="${overdue ? "badge-overdue" : ""}">${escapeHTML(getDaysLabel(task))}</td>
          <td>
            <div class="task-actions">
              <button type="button" data-action="view" data-id="${escapeHTML(task.id)}">View</button>
              ${allowedOn(CAPABILITIES.TASK_EDIT_OWN, task) && canEditTask(task) ? `<button type="button" data-action="edit" data-id="${escapeHTML(task.id)}">Edit</button>` : ""}
              ${getAvailableTransitions(task)
                .filter(([, transition]) => transition.row)
                .map(
                  ([nextStatus, transition]) => `
                    <button
                      type="button"
                      class="${transition.emphasis ? "primary-action" : ""}"
                      data-action="transition"
                      data-id="${escapeHTML(task.id)}"
                      data-next-status="${escapeHTML(nextStatus)}"
                    >${escapeHTML(transition.actionLabel)}</button>
                  `,
                )
                .join("")}
              ${turnInButtonHTML(task)}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderSummary(records) {
  const total = records.length;
  const completed = records.filter(isFinished).length;
  const pending = records.filter((task) => !isFinished(task));

  const priorityTask = [...pending].sort((a, b) => {
    const priorityDifference =
      priorityRank(b.priority) - priorityRank(a.priority);
    if (priorityDifference !== 0) return priorityDifference;
    return new Date(a.dueDate) - new Date(b.dueDate);
  })[0];

  const upcomingCount = records.filter((task) => {
    const days = getDaysRemaining(task);
    return !isFinished(task) && days >= 0 && days <= 7;
  }).length;

  const totalStudyMinutes = records.reduce(
    (sum, task) => sum + task.estimatedMinutes,
    0,
  );

  setText("#summary-total", String(total));
  setText("#summary-completed", String(completed));
  setText("#summary-upcoming", `${upcomingCount} due within 7 days`);
  setText(
    "#summary-priority",
    priorityTask
      ? `${priorityTask.title} (${priorityTask.priority})`
      : "No pending tasks",
  );
  setText(
    "#summary-study-time",
    `${(totalStudyMinutes / 60).toFixed(1)} hours`,
  );
}

// dashboard next up: 3 most urgent unfinished tasks
function getDueBadge(task) {
  if (!task.dueDate) return { text: "No due date", tone: "muted" };
  const days = getDaysRemaining(task);
  if (days < 0) {
    const n = Math.abs(days);
    return { text: `Overdue · ${n} day${n === 1 ? "" : "s"}`, tone: "danger" };
  }
  if (days === 0) return { text: "Due today", tone: "warning" };
  if (days === 1) return { text: "Due tomorrow", tone: "warning" };
  const date = new Date(task.dueDate + "T00:00:00").toLocaleDateString(
    undefined,
    { weekday: "short", month: "short", day: "numeric" },
  );
  return { text: `Due ${date}`, tone: "neutral" };
}

function renderNextUp() {
  const list = document.querySelector("#next-up-list");
  if (!list) return;

  const upcoming = state.records
    .filter((task) => !isFinished(task))
    .sort((a, b) => {
      const dueA = getDaysRemaining(a);
      const dueB = getDaysRemaining(b);
      if (dueA !== dueB) return dueA < dueB ? -1 : 1;
      return priorityRank(b.priority) - priorityRank(a.priority);
    })
    .slice(0, 3);

  if (!upcoming.length) {
    list.innerHTML = `
      <li class="next-up-empty">
        <p><strong>You're all caught up.</strong> Add a task to plan your next study session.</p>
      </li>`;
    return;
  }

  list.innerHTML = upcoming
    .map((task) => {
      const badge = getDueBadge(task);
      const [nextStatus, transition] =
        (allowedOn(CAPABILITIES.TASK_STATUS, task) &&
          getAvailableTransitions(task).find(([, t]) => t.row && t.emphasis)) ||
        [];
      return `
        <li class="next-up-item">
          <div class="next-up-text">
            <p class="next-up-title">${escapeHTML(task.title)}${classChipHTML(task)}</p>
            <p class="next-up-meta">${escapeHTML(task.subject)} · ${escapeHTML(task.status)}</p>
          </div>
          <span class="due-badge" data-tone="${badge.tone}">${escapeHTML(badge.text)}</span>
          ${
            transition
              ? `<button type="button" class="btn" data-action="transition" data-id="${escapeHTML(task.id)}" data-next-status="${escapeHTML(nextStatus)}">${escapeHTML(transition.actionLabel)}</button>`
              : turnInButtonHTML(task, "btn")
          }
        </li>`;
    })
    .join("");
}

function percentOf(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

function computeMetrics(records) {
  const total = records.length;
  // completion = done or archived / all
  const done = records.filter(isFinished).length;
  // in progress count
  const inProgress = records.filter(
    (task) => task.status === "In progress",
  ).length;
  // pending = not done/archived yet
  const pending = records.filter((task) => !isFinished(task));
  // overdue rate = overdue pending / pending
  const overdue = pending.filter(getIsOverdue).length;
  // avg study time = pending est. minutes / pending count
  const pendingMinutes = pending.reduce(
    (sum, task) => sum + task.estimatedMinutes,
    0,
  );

  return {
    total,
    done,
    inProgress,
    pendingCount: pending.length,
    overdue,
    pendingMinutes,
    completionRate: percentOf(done, total),
    overdueRate: percentOf(overdue, pending.length),
    avgMinutes:
      pending.length > 0 ? Math.round(pendingMinutes / pending.length) : 0,
    byStatus: WORKFLOW_PATH.map((label) => ({
      label,
      count: records.filter((task) => task.status === label).length,
    })),
    byPriority: ["High", "Medium", "Low"].map((label) => ({
      label,
      count: records.filter((task) => task.priority === label).length,
    })),
  };
}

function runDashboardMetricAssertions() {
  const fixture = [
    {
      status: "Done",
      priority: "High",
      dueDate: "2999-01-01",
      estimatedMinutes: 30,
    },
    {
      status: "Archived",
      priority: "Medium",
      dueDate: "2999-01-01",
      estimatedMinutes: 60,
    },
    {
      status: "In progress",
      priority: "Low",
      dueDate: "2000-01-01",
      estimatedMinutes: 60,
    },
    {
      status: "To do",
      priority: "High",
      dueDate: "2999-01-01",
      estimatedMinutes: 30,
    },
  ];
  const metrics = computeMetrics(fixture);
  const emptyMetrics = computeMetrics([]);

  const checks = [
    metrics.total === 4,
    metrics.done === 2,
    metrics.completionRate === 50,
    metrics.pendingCount === 2,
    metrics.inProgress === 1,
    metrics.overdue === 1,
    metrics.overdueRate === 50,
    metrics.avgMinutes === 45,
    metrics.byStatus.reduce((sum, row) => sum + row.count, 0) === metrics.total,
    metrics.byPriority.reduce((sum, row) => sum + row.count, 0) ===
      metrics.total,
    emptyMetrics.total === 0 &&
      emptyMetrics.completionRate === 0 &&
      emptyMetrics.overdueRate === 0 &&
      emptyMetrics.avgMinutes === 0 &&
      [...emptyMetrics.byStatus, ...emptyMetrics.byPriority].every(
        (row) => row.count === 0,
      ),
  ];

  checks.forEach((passed, index) => {
    console.assert(passed, `Unit 9 metric assertion ${index + 1} failed.`);
  });
  console.log(
    `Unit 9 dashboard assertions completed (${checks.length} checks).`,
  );
}

const QA_WEIGHTS = {
  F: 0.3,
  R: 0.2,
  A: 0.2,
  V: 0.15,
  C: 0.15,
};

function computeQualityScore(results) {
  const grouped = Object.fromEntries(
    Object.keys(QA_WEIGHTS).map((category) => [category, []]),
  );

  results.forEach((entry) => {
    if (grouped[entry.category]) grouped[entry.category].push(entry.passed);
  });

  const categoryScore = (category) => {
    const checks = grouped[category];
    if (!checks || checks.length === 0) return 100;
    const passed = checks.filter(Boolean).length;
    return (passed / checks.length) * 100;
  };

  const score = Object.entries(QA_WEIGHTS).reduce(
    (total, [category, weight]) => total + categoryScore(category) * weight,
    0,
  );

  return Math.round(score);
}

function computeCategoryScores(results) {
  return Object.fromEntries(
    Object.keys(QA_WEIGHTS).map((category) => {
      const categoryResults = results.filter(
        (entry) => entry.category === category,
      );
      const passed = categoryResults.filter((entry) => entry.passed).length;
      const score = categoryResults.length
        ? Math.round((passed / categoryResults.length) * 100)
        : 100;
      return [category, score];
    }),
  );
}

function runQualityAssuranceSuite() {
  const runTest = (
    testId,
    category,
    precondition,
    action,
    expected,
    evaluator,
  ) => {
    let passed = false;
    try {
      passed = Boolean(evaluator());
    } catch (error) {
      console.error(`QA test ${testId} failed to complete.`, error);
    }
    return {
      id: testId,
      category,
      precondition,
      action,
      expected,
      passed,
    };
  };

  const results = [
    runTest(
      "F-01",
      "F",
      "Fresh task list",
      "Attempt invalid transition: To do → Archived",
      "Rejected",
      () =>
        !evaluateTransition(
          {
            status: "To do",
            title: "Task",
            subject: "Math",
            dueDate: "2026-10-30",
          },
          "Archived",
        ).allowed,
    ),
    runTest(
      "F-02",
      "F",
      "Task with required fields",
      "Allow valid transition: To do → Done",
      "Accepted",
      () =>
        evaluateTransition(
          {
            status: "To do",
            title: "Task",
            subject: "Math",
            dueDate: "2026-10-30",
          },
          "Done",
        ).allowed,
    ),
    runTest(
      "R-01",
      "R",
      "Corrupt or outdated backup file",
      "Validate it before Import",
      "File rejected; current data untouched",
      () => {
        const good = createBackupPayload();
        const wrongVersion = { ...good, schemaVersion: SCHEMA_VERSION + 1 };
        const missingNotes = { ...good };
        delete missingNotes.notes;
        let unparsable = false;
        try {
          JSON.parse("{bad json");
        } catch {
          unparsable = true;
        }
        return (
          isValidPayload(good) &&
          !isValidPayload(wrongVersion) &&
          !isValidPayload(missingNotes) &&
          unparsable
        );
      },
    ),
    runTest(
      "A-01",
      "A",
      "Generic system event",
      "Log an audit entry",
      "Entry recorded with actor and timestamp",
      () => {
        const before = [...state.auditLog];
        try {
          logAudit("STATUS_CHANGE", "QA-TEST", "Admin QA pass");
          const entry = state.auditLog[0];
          return (
            state.auditLog.length === Math.min(before.length + 1, 200) &&
            entry.action === "STATUS_CHANGE" &&
            entry.targetId === "QA-TEST" &&
            entry.actor === session.displayName &&
            Number.isFinite(Date.parse(entry.timestamp))
          );
        } finally {
          state.auditLog = before;
        }
      },
    ),
    runTest(
      "V-01",
      "V",
      "Unsupported schema payload",
      "Validate imported data",
      "Rejected as invalid",
      () =>
        !isValidPayload({
          schemaVersion: 999,
          records: [],
          archivedRecords: [],
          schedules: [],
          notes: [],
          preferences: {
            theme: "light",
            filters: { status: "ALL", priority: "ALL" },
            sort: { key: "dueDate", direction: "asc" },
            pageSize: 10,
          },
          activeRole: "student",
          auditLog: [],
        }),
    ),
    runTest(
      "V-02",
      "V",
      "Duplicate task IDs in payload",
      "Reject invalid record set",
      "Rejected before import",
      () =>
        !isValidPayload({
          schemaVersion: 1,
          savedAt: new Date().toISOString(),
          records: [
            {
              id: "TASK-1",
              title: "X",
              subject: "Math",
              description: "First duplicate",
              dueDate: "2026-10-30",
              priority: "High",
              status: "To do",
              createdAt: "2026-10-16T00:00:00.000Z",
              estimatedMinutes: 30,
              workflowHistory: [],
            },
            {
              id: "TASK-1",
              title: "Y",
              subject: "Math",
              description: "Second duplicate",
              dueDate: "2026-10-30",
              priority: "High",
              status: "Done",
              createdAt: "2026-10-16T00:00:00.000Z",
              estimatedMinutes: 30,
              workflowHistory: [],
            },
          ],
          archivedRecords: [],
          schedules: [],
          notes: [],
          preferences: {
            theme: "light",
            filters: { status: "ALL", priority: "ALL" },
            sort: { key: "dueDate", direction: "asc" },
            pageSize: 10,
          },
          activeRole: "student",
          auditLog: [],
        }),
    ),
    runTest(
      "C-01",
      "C",
      "Empty task collection",
      "Compute dashboard totals",
      "Zero figures and no NaN/Infinity",
      () => {
        const empty = computeMetrics([]);
        return (
          empty.total === 0 &&
          empty.completionRate === 0 &&
          empty.overdueRate === 0 &&
          empty.avgMinutes === 0 &&
          Number.isFinite(empty.completionRate) &&
          Number.isFinite(empty.overdueRate) &&
          Number.isFinite(empty.avgMinutes)
        );
      },
    ),
  ];

  const score = computeQualityScore(results);
  return { results, score, categoryScores: computeCategoryScores(results) };
}

function renderAdminQA(suite) {
  if (!suite) return;

  const scoreElement = document.querySelector("#admin-qa-quality-score");
  const resultBody = document.querySelector("#admin-qa-test-results-body");
  const lastRun = document.querySelector("#admin-qa-last-run");

  if (scoreElement) {
    scoreElement.textContent = `${suite.score}%`;
  }

  Object.entries(suite.categoryScores).forEach(([category, score]) => {
    const element = document.querySelector(
      `[data-qa-category-score="${category}"]`,
    );
    if (element) element.textContent = `${score}%`;
  });

  if (lastRun) {
    const passedCount = suite.results.filter((entry) => entry.passed).length;
    lastRun.textContent = `Last run: ${new Date().toLocaleString()}. ${passedCount} of ${suite.results.length} checks passed.`;
  }

  if (!resultBody) return;

  resultBody.innerHTML = suite.results
    .map(
      (entry) => `
        <tr>
          <td>${escapeHTML(entry.id)}</td>
          <td>${escapeHTML(entry.category)}</td>
          <td>${escapeHTML(entry.precondition)}</td>
          <td>${escapeHTML(entry.action)}</td>
          <td>${escapeHTML(entry.expected)}</td>
          <td>
            <span class="status-pill ${entry.passed ? "status-done" : "status-archived"}">
              ${entry.passed ? "Pass" : "Fail"}
            </span>
          </td>
        </tr>
      `,
    )
    .join("");
}

document.querySelector("#admin-qa-run")?.addEventListener("click", () => {
  renderAdminQA(runQualityAssuranceSuite());
});

// bar colours by label, matches [data-tone] in the css
const BAR_TONES = {
  "To do": "neutral",
  "In progress": "info",
  "In review": "purple",
  Done: "success",
  Archived: "muted",
  High: "danger",
  Medium: "warning",
  Low: "info",
};

function renderDistributionBars(selector, rows, total) {
  const container = document.querySelector(selector);
  if (!container) return;

  container.innerHTML = rows
    .map(({ label, count }) => {
      const percent = percentOf(count, total);
      return `
        <div class="bar-row" data-tone="${BAR_TONES[label] ?? "brand"}">
          <span class="bar-label">${escapeHTML(label)}</span>
          <div class="bar-track" role="img" aria-label="${escapeHTML(label)}: ${count} of ${total} tasks (${percent}%)">
            <span class="bar-fill" style="width: ${percent}%"></span>
          </div>
          <span class="bar-count">${count} <small>${percent}%</small></span>
        </div>
      `;
    })
    .join("");
}

function setMeter(selector, percent) {
  const element = document.querySelector(selector);
  if (element) element.style.width = `${percent}%`;
}

function renderMetrics(records) {
  const m = computeMetrics(records);

  setText("#metric-completion-rate", `${m.completionRate}%`);
  setText("#metric-avg-time", `${m.avgMinutes} min`);
  setText("#metric-overdue-rate", `${m.overdueRate}%`);
  setText("#metric-in-progress-count", String(m.inProgress));
  setMeter("#metric-completion-meter", m.completionRate);
  setMeter("#metric-overdue-meter", m.overdueRate);

  renderDistributionBars("#status-distribution-bars", m.byStatus, m.total);
  renderDistributionBars("#priority-distribution-bars", m.byPriority, m.total);
}

function renderArchives() {
  setText("#open-archives", `Archives (${state.archivedRecords.length})`);

  const body = document.querySelector("#archive-table-body");
  if (!body) return;

  const archivedAt = (task) => task.workflowHistory?.at(-1)?.timestamp ?? "";
  // newest first. reverse before the sort (it's stable) so ties go to the one archived later
  const rows = [...state.archivedRecords]
    .reverse()
    .sort((a, b) => archivedAt(b).localeCompare(archivedAt(a)));

  const empty = document.querySelector("#archive-empty-state");
  const wrapper = document.querySelector("#archive-table-wrapper");
  if (empty) empty.hidden = rows.length > 0;
  if (wrapper) wrapper.hidden = rows.length === 0;

  body.innerHTML = rows
    .map((task) => {
      const history = task.workflowHistory ?? [];
      const when = archivedAt(task);

      // 2nd click: the row turns into a confirm
      if (archiveDeleteId === task.id) {
        return `
        <tr data-id="${escapeHTML(task.id)}" class="archive-confirm-row">
          <td colspan="7">
            <div class="archive-confirm">
              <p>
                <strong>Delete “${escapeHTML(task.title)}” permanently?</strong>
                Its history will be removed and it will no longer count toward
                your total tasks or completion rate. This can't be undone.
              </p>
              <div class="task-actions">
                <button type="button" data-archive-action="cancel">Cancel</button>
                <button type="button" class="btn-danger" data-archive-action="confirm" data-id="${escapeHTML(task.id)}">Delete permanently</button>
              </div>
            </div>
          </td>
        </tr>
      `;
      }

      return `
        <tr data-id="${escapeHTML(task.id)}">
          <td>${escapeHTML(task.title)}</td>
          <td>${escapeHTML(task.subject)}</td>
          <td>${escapeHTML(task.dueDate)}</td>
          <td>${escapeHTML(task.priority)}</td>
          <td class="nowrap">${when ? escapeHTML(new Date(when).toLocaleString()) : "—"}</td>
          <td>
            <details class="archive-history">
              <summary>History (${history.length})</summary>
              <ol>
                ${history
                  .map(
                    (entry) =>
                      `<li>${escapeHTML(new Date(entry.timestamp).toLocaleString())}: ${historyEntryText(entry)}</li>`,
                  )
                  .join("")}
              </ol>
            </details>
          </td>
          <td>
            ${
              isClassTask(task)
                ? `<span class="section-note">Kept with your class</span>`
                : `<button type="button" class="btn-danger" data-archive-action="delete" data-id="${escapeHTML(task.id)}" aria-label="Delete ${escapeHTML(task.title)}">Delete</button>`
            }
          </td>
        </tr>
      `;
    })
    .join("");
}

// deleting archived tasks

function setArchiveStatus(message, isError = false) {
  const status = document.querySelector("#archive-status");
  if (!status) return;
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle("is-error", isError);
}

// re-render the archive table + put focus somewhere that makes sense
function rerenderArchives(focusSelector) {
  renderArchives();
  const body = document.querySelector("#archive-table-body");
  const target =
    (focusSelector && body?.querySelector(focusSelector)) ||
    body?.querySelector('[data-archive-action="delete"]') ||
    document.querySelector("#close-archives");
  target?.focus();
}

async function deleteArchivedTask(id) {
  const task = state.archivedRecords.find((record) => record.id === id);
  if (!task) return;

  if (!allowed(CAPABILITIES.TASK_ARCHIVE)) {
    setArchiveStatus("You don't have permission to delete tasks.", true);
    return;
  }

  const confirmButton = document.querySelector(
    '#archive-table-body [data-archive-action="confirm"]',
  );
  if (confirmButton) {
    confirmButton.disabled = true;
    confirmButton.textContent = "Deleting…";
  }

  // it's permanent so wait for the server, only remove it here once the db actually did
  let message = "";
  try {
    const response = await fetch("api/tasks.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ action: "delete", id }),
    });
    const data = await response.json();
    if (!data.ok) message = data.message || "Delete failed.";
  } catch {
    message = "Could not reach the server.";
  }

  if (message) {
    setArchiveStatus(`Could not delete the task: ${message}`, true);
    rerenderArchives('[data-archive-action="confirm"]');
    return;
  }

  state.archivedRecords = state.archivedRecords.filter(
    (record) => record.id !== id,
  );
  archiveDeleteId = null;
  refreshDbSearchAfterChange();
  logAudit("DELETE", id, `Deleted archived task: ${task.title}`);
  render();
  setArchiveStatus(`Deleted “${task.title}”.`);
  rerenderArchives();
}

document.querySelector("#archive-table-body")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-archive-action]");
  if (!button) return;

  const { archiveAction, id } = button.dataset;

  if (archiveAction === "delete") {
    archiveDeleteId = id;
    setArchiveStatus("");
    rerenderArchives('[data-archive-action="cancel"]');
  }

  if (archiveAction === "cancel") {
    const cancelledId = archiveDeleteId;
    archiveDeleteId = null;
    rerenderArchives(`[data-archive-action="delete"][data-id="${cancelledId}"]`);
  }

  if (archiveAction === "confirm") {
    deleteArchivedTask(id);
  }
});

function renderEmptyState(records) {
  const emptyState = document.querySelector("#task-empty-state");
  const taskList = document.querySelector("#task-list");

  if (!emptyState || !taskList) return;

  const isEmpty = records.length === 0;

  // keep the header + Archives button, only hide the table/pagination when it's empty
  taskList.querySelector(".table-wrapper").hidden = isEmpty;
  taskList.querySelector("#task-pagination").hidden = isEmpty;
  taskList.querySelector("#task-result-count").hidden = isEmpty;

  emptyState.hidden = !isEmpty;
  if (isEmpty) {
    emptyState.textContent =
      state.records.length === 0
        ? "No active tasks. Finished tasks you archived are in Archives."
        : "No tasks match the current search or filters.";
  }
}

// one line of a task's history: a status change, or a saved edit (the server fills in details)
function historyEntryText(entry) {
  if (entry.details) {
    return `<strong>${escapeHTML(entry.actionLabel || "Edited")}</strong>: ${escapeHTML(entry.details)}`;
  }
  return `${escapeHTML(entry.previousStatus)} &rarr; ${escapeHTML(entry.nextStatus)} (${escapeHTML(entry.actionLabel)})`;
}

function renderDetails() {
  const details = document.querySelector("#task-details");

  if (!details) return;

  if (!state.selectedRecord) {
    details.innerHTML = "";
    closeTaskDetails();
    return;
  }

  const task = state.records.find(
    (record) => record.id === state.selectedRecord,
  );

  if (!task) {
    state.selectedRecord = null;
    renderDetails();
    return;
  }

  const progress = getWorkflowProgress(task.status) ?? 0;
  const history = [...(task.workflowHistory ?? [])].reverse();
  const progressMarkup = `
          <label for="workflow-progress">${progress}% complete</label>
          <progress id="workflow-progress" max="100" value="${progress}">${progress}%</progress>
          <p>Step ${WORKFLOW_PATH.indexOf(task.status) + 1} of ${WORKFLOW_PATH.length}: ${escapeHTML(task.status)}.</p>
        `;
  const historyMarkup = history.length
    ? `<ol>
        ${history
          .map(
            (entry) => `
              <li>
                <time datetime="${escapeHTML(entry.timestamp)}">${escapeHTML(
                  new Date(entry.timestamp).toLocaleString(),
                )}</time>:
                ${historyEntryText(entry)}
              </li>
            `,
          )
          .join("")}
      </ol>`
    : "<p>No changes yet.</p>";
  const editing = state.editingRecord === task.id && canEditTask(task);
  const priorityOptions = ["Low", "Medium", "High"]
    .map(
      (priority) =>
        `<option value="${priority}" ${task.priority === priority ? "selected" : ""}>${priority}</option>`,
    )
    .join("");
  const editMarkup = editing && isClassTask(task)
    ? `
        <form id="task-edit-form" data-id="${escapeHTML(task.id)}">
          <p class="section-note">Your teacher sets the title, instructions and due date. You choose the priority.</p>
          <label for="edit-priority">Priority</label>
          <select id="edit-priority" name="priority">${priorityOptions}</select>
          <button type="submit">Save changes</button>
          <button type="button" data-action="cancel-edit">Cancel</button>
        </form>
      `
    : editing
    ? `
        <form id="task-edit-form" data-id="${escapeHTML(task.id)}">
          <label for="edit-title">Title</label>
          <input id="edit-title" name="title" required value="${escapeHTML(task.title)}" />
          <label for="edit-subject">Subject</label>
          <input id="edit-subject" name="subject" required value="${escapeHTML(task.subject)}" />
          <label for="edit-due-date">Due date</label>
          <input id="edit-due-date" name="dueDate" type="date" required value="${escapeHTML(task.dueDate)}" />
          <label for="edit-priority">Priority</label>
          <select id="edit-priority" name="priority">
            ${["Low", "Medium", "High"]
              .map(
                (priority) =>
                  `<option value="${priority}" ${task.priority === priority ? "selected" : ""}>${priority}</option>`,
              )
              .join("")}
          </select>
          <label for="edit-description">Description</label>
          <textarea id="edit-description" name="description" rows="3">${escapeHTML(task.description)}</textarea>
          <button type="submit">Save changes</button>
          <button type="button" data-action="cancel-edit">Cancel</button>
        </form>
      `
    : "";

  const transitionMarkup = editing
    ? ""
    : `<div class="task-actions detail-actions">
        ${getAvailableTransitions(task)
          .map(
            ([nextStatus, transition]) => `
              <button type="button" class="${transition.emphasis ? "primary-action" : ""}" data-action="transition" data-id="${escapeHTML(task.id)}" data-next-status="${escapeHTML(nextStatus)}">${escapeHTML(transition.actionLabel)}</button>
            `,
          )
          .join("")}
        ${allowedOn(CAPABILITIES.TASK_EDIT_OWN, task) && canEditTask(task) ? `<button type="button" data-action="edit" data-id="${escapeHTML(task.id)}">${isClassTask(task) ? "Change priority" : "Edit task"}</button>` : ""}
        ${isClassTask(task) && task.classroomId != null ? `<button type="button" data-action="open-class" data-class-id="${escapeHTML(task.classroomId)}">Open in Classroom</button>` : ""}
      </div>`;
  const classNote = isClassTask(task)
    ? `<p class="class-task-note">${classChipHTML(task)} From your class. Turning in your work moves it to In review, and your grade moves it to Done.</p>`
    : "";

  details.innerHTML = `
    ${classNote}
    <dl>
      <dt>ID</dt>
      <dd>${escapeHTML(task.id)}</dd>

      <dt>Title</dt>
      <dd>${escapeHTML(task.title)}</dd>

      <dt>Subject</dt>
      <dd>${escapeHTML(task.subject)}</dd>

      <dt>Description</dt>
      <dd>${escapeHTML(task.description)}</dd>

      <dt>Due date</dt>
      <dd>${escapeHTML(task.dueDate || "No due date")}</dd>

      <dt>Priority</dt>
      <dd>${escapeHTML(task.priority)}</dd>

      <dt>Status</dt>
      <dd><span class="status-pill ${getStatusClass(task.status)}">${escapeHTML(task.status)}</span></dd>

      <dt>Created</dt>
      <dd>${escapeHTML(task.createdAt)}</dd>

      <dt>Estimated study time</dt>
      <dd>${getStudyHours(task).toFixed(1)} hours</dd>

      <dt>Time left</dt>
      <dd>${escapeHTML(getDaysLabel(task))}</dd>
    </dl>
    <section class="workflow-history" aria-labelledby="workflow-history-title">
      <h4 id="workflow-history-title">Progress</h4>
      ${progressMarkup}
      <h4>History</h4>
      ${historyMarkup}
    </section>
    ${transitionMarkup}
    ${editMarkup}
  `;
  keepDetailsFocus();
}

// task details live in a modal dialog
// a function, not a const: render() can run before this line is reached
function getTaskDetailsDialog() {
  return document.querySelector("#task-details-dialog");
}

function openTaskDetails() {
  const taskDetailsDialog = getTaskDetailsDialog();
  if (!taskDetailsDialog || taskDetailsDialog.open) return;
  if (typeof taskDetailsDialog.showModal === "function") taskDetailsDialog.showModal();
  else taskDetailsDialog.setAttribute("open", "");
  keepDetailsFocus();
}

function closeTaskDetails() {
  const taskDetailsDialog = getTaskDetailsDialog();
  if (!taskDetailsDialog?.open) return;
  if (typeof taskDetailsDialog.close === "function") taskDetailsDialog.close();
  else taskDetailsDialog.removeAttribute("open");
}

// re-rendering destroys the focused button, so put focus somewhere useful inside the dialog
function keepDetailsFocus() {
  const taskDetailsDialog = getTaskDetailsDialog();
  if (!taskDetailsDialog?.open) return;
  const active = document.activeElement;
  // the edit form just opened: start on its first field
  const form = taskDetailsDialog.querySelector("#task-edit-form");
  if (form) {
    if (!form.contains(active)) form.querySelector("input, select")?.focus();
    return;
  }
  // otherwise only step in when the focused button was replaced by the re-render
  if (active && active !== document.body && taskDetailsDialog.contains(active) && active.isConnected) return;
  taskDetailsDialog.querySelector("#close-task-details")?.focus();
}

function renderPagination(totalRecords) {
  const pagination = document.querySelector("#task-pagination");
  if (!pagination) return;

  const totalPages = Math.max(1, Math.ceil(totalRecords / state.pageSize));

  if (state.page > totalPages) {
    state.page = totalPages;
  }

  pagination.innerHTML = `
    <button type="button" data-page-action="previous" ${state.page === 1 ? "disabled" : ""}>
      Previous
    </button>
    <span>Page ${state.page} of ${totalPages}</span>
    <button type="button" data-page-action="next" ${state.page === totalPages ? "disabled" : ""}>
      Next
    </button>
  `;
}

function renderResultCount(totalRecords) {
  const count = document.querySelector("#task-result-count");
  if (!count) return;

  if (totalRecords === 0) {
    count.textContent = "Showing 0 matching tasks.";
    return;
  }

  const start = (state.page - 1) * state.pageSize + 1;
  const end = Math.min(state.page * state.pageSize, totalRecords);

  count.textContent = `Showing ${start}-${end} of ${totalRecords} matching tasks.`;
}

function render() {
  const visibleRecords = getVisibleRecords();

  renderSummary(getAllTasks());
  renderNextUp();
  renderMetrics(getAllTasks());
  renderEmptyState(visibleRecords);
  renderRecords(visibleRecords);
  renderPagination(visibleRecords.length);
  renderResultCount(visibleRecords.length);
  renderDetails();
  renderArchives();
  renderAuditLog();
  renderSchedules();
  renderNotes();
}

// active + archived (archived are stored separately but still count)
function getAllTasks() {
  return [...state.records, ...state.archivedRecords];
}

function generateTaskId() {
  const numericIds = getAllTasks()
    .map((task) => Number(task.id.replace("TASK-", "")))
    .filter(Number.isFinite);

  const nextNumber = (numericIds.length ? Math.max(...numericIds) : 0) + 1;
  return `TASK-${String(nextNumber).padStart(3, "0")}`;
}

// save a task change (api/tasks.php). returns the response, or null if it failed
async function saveToServer(payload) {
  try {
    const response = await fetch("api/tasks.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "Save failed.");
    refreshDbSearchAfterChange();
    return data;
  } catch (error) {
    showMessage(`Could not save to the database: ${error.message}`);
    return null;
  }
}

// task changed, last search result might be stale
function refreshDbSearchAfterChange() {
  forgetDbSearch();
  dbTaskSearch.seq++;   // drop any response still in flight
  dbTaskSearch.pending = null;
  const q = state.query.trim() || searchInput?.value.trim() || "";
  if (q) fetchDbSearch(q, () => render());
}

// same for schedules
async function saveScheduleToServer(payload, opts) {
  try {
    const response = await fetch("api/schedules.php", {
      method: "POST",
      keepalive: !!(opts && opts.keepalive),
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "Save failed.");
    return data;
  } catch (error) {
    showMessage(`Could not save to the database: ${error.message}`);
    return null;
  }
}

// same for notes
async function saveNoteToServer(payload, opts) {
  try {
    const response = await fetch("api/notes.php", {
      method: "POST",
      keepalive: !!(opts && opts.keepalive),
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "Save failed.");
    return data;
  } catch (error) {
    showMessage(`Could not save to the database: ${error.message}`);
    return null;
  }
}

// same for preferences
async function savePreferencesToServer(payload) {
  try {
    const response = await fetch("api/preferences.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "Save failed.");
    return data;
  } catch (error) {
    showMessage(`Could not save preferences: ${error.message}`);
    return null;
  }
}

function addTask(task) {
  if (!allowed(CAPABILITIES.TASK_CREATE)) {
    showMessage("You don't have permission to create tasks.");
    return false;
  }

  state.records = [...state.records, task];
  logAudit("CREATE", task.id, task.title);
  state.page = 1;
  render();

  // save it, PHP gives it the real id
  saveToServer({ action: "create", task }).then((data) => {
    if (data && data.id && data.id !== task.id) {
      state.records = state.records.map((record) =>
        record.id === task.id ? { ...record, id: data.id } : record,
      );
      render();
    }
  });
  return true;
}

function updateTask(id, updates) {
  const task = state.records.find((record) => record.id === id);

  if (!task || !allowedOn(CAPABILITIES.TASK_EDIT_OWN, task)) {
    showMessage("Completed tasks can't be edited.");
    return false;
  }

  // a classroom task: only the priority is the student's
  if (isClassTask(task)) {
    updates = { priority: updates.priority };
  } else if (!updates.title.trim() || !updates.subject.trim() || !updates.dueDate) {
    showMessage("Title, subject, and due date are required.");
    return false;
  }

  state.records = state.records.map((record) =>
    record.id === id ? { ...record, ...updates } : record,
  );
  state.editingRecord = null;
  logAudit("UPDATE", id, "Task details edited");
  showMessage(`${id} was updated.`);
  render();
  saveToServer({ action: "update", id, updates });
  return true;
}

function transitionTask(id, nextStatus) {
  const task = state.records.find((record) => record.id === id);

  if (!task) {
    showMessage(
      state.archivedRecords.some((record) => record.id === id)
        ? "Archived tasks can't be changed."
        : `Task "${id}" was not found.`,
    );
    return false;
  }

  const isArchiving = nextStatus === "Archived";
  const requiredCapability = isArchiving
    ? CAPABILITIES.TASK_ARCHIVE
    : CAPABILITIES.TASK_STATUS;

  if (!allowedOn(requiredCapability, task)) {
    showMessage("You don't have permission to change this task's status.");
    return false;
  }

  const result = attemptTransition(task, nextStatus);

  if (!result.allowed) {
    showWorkflowMessage(`${result.message} No change was made.`);
    return false;
  }

  const archiving = result.record.status === "Archived";

  if (archiving) {
    // archived = end of the workflow, it leaves the list and goes to Archives (history and all)
    state.records = state.records.filter((record) => record.id !== id);
    state.archivedRecords = [...state.archivedRecords, result.record];

    if (state.selectedRecord === id) {
      state.selectedRecord = null;
      state.editingRecord = null;
    }
  } else {
    state.records = state.records.map((record) =>
      record.id === id ? result.record : record,
    );
  }

  logAudit(
    archiving ? "ARCHIVE" : "STATUS_CHANGE",
    id,
    `${result.historyEntry.previousStatus} → ${result.historyEntry.nextStatus}`,
  );
  showWorkflowMessage(
    `${id}: ${result.historyEntry.previousStatus} → ${result.historyEntry.nextStatus} (${result.historyEntry.actionLabel}).${archiving ? " Moved to Archives." : ""}`,
  );
  render();
  saveToServer({
    action: "status",
    id,
    status: result.record.status,
    actionLabel: result.historyEntry.actionLabel,
  });
  return true;
}

function logAudit(action, targetId, details) {
  const entry = {
    timestamp: new Date().toISOString(),
    actor: session.displayName,
    action,
    targetId,
    details,
  };

  state.auditLog = [entry, ...state.auditLog].slice(0, 200);
}

// "ARCHIVE" -> "Archive", "MODERATION_DELETE" -> "Moderation delete"
function auditActionLabel(action) {
  const text = String(action ?? "").toLowerCase().replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// entries made in this visit don't have a server name yet: guess the kind from the id
// and find the name in the tasks already loaded
function auditTypeFromId(id) {
  const text = String(id ?? "");
  if (text.startsWith("CTASK-")) return "classroom_task";
  if (text.startsWith("TASK-")) return "task";
  if (text.startsWith("CLASS-")) return "classroom";
  return "";
}

function auditLocalName(id) {
  if (!id) return null;
  const all = [...state.records, ...state.archivedRecords];
  const task = all.find((record) => record.id === id || record.classroomAssignmentId === id);
  return task ? task.title : null;
}

function renderAuditLog() {
  const body = document.querySelector("#audit-log-body");
  if (!body) return;

  body.innerHTML = state.auditLog.length
    ? state.auditLog
        .map(
          (entry) => `
            <tr>
              <td class="nowrap">${escapeHTML(
                new Date(entry.timestamp).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
              )}</td>
              <td>${escapeHTML(entry.actor)}</td>
              <td>${escapeHTML(auditActionLabel(entry.action))}</td>
              <td>${logItemCell(entry.targetType ?? auditTypeFromId(entry.targetId), entry.targetName ?? auditLocalName(entry.targetId), entry.targetId)}</td>
              <td>${escapeHTML(entry.details)}</td>
            </tr>
          `,
        )
        .join("")
    : `<tr><td colspan="5">No actions recorded yet.</td></tr>`;
}

const SCHEDULE_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

function formatTime(value) {
  const [h, m] = String(value).split(":").map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  const suffix = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

function generateScheduleId() {
  const numbers = [...state.schedules.map((item) => item.id), ...pendingUndoIds]
    .map((id) => Number(String(id).replace("SCH-", "")))
    .filter(Number.isFinite);
  const next = (numbers.length ? Math.max(...numbers) : 0) + 1;
  return `SCH-${String(next).padStart(3, "0")}`;
}

// error string, or "" if it's fine
function validateSchedule(entry, ignoreId = null) {
  if (!SCHEDULE_DAYS.includes(entry.day)) return "Choose a valid day.";
  if (!entry.startTime || !entry.endTime)
    return "Start and end time are required.";
  if (!entry.className) return "Class name is required.";
  if (entry.endTime <= entry.startTime)
    return "End time must be after the start time.";

  const clash = state.schedules.find(
    (item) =>
      item.id !== ignoreId &&
      item.day === entry.day &&
      entry.startTime < item.endTime &&
      entry.endTime > item.startTime,
  );

  if (clash) {
    return `This overlaps with ${clash.className} (${formatTime(clash.startTime)}–${formatTime(clash.endTime)}) on ${clash.day}.`;
  }

  return "";
}

function addSchedule(entry) {
  if (!allowed(CAPABILITIES.CLASS_CREATE)) return "Not permitted.";

  const error = validateSchedule(entry);
  if (error) return error;

  const record = { id: generateScheduleId(), ...entry };
  state.schedules = [...state.schedules, record];
  logAudit(
    "CREATE",
    record.id,
    `Schedule: ${record.className} (${record.day})`,
  );
  showMessage(`${record.id} was added.`);
  render();
  renderScheduleForm();

  // save it, PHP gives it the real id
  saveScheduleToServer({ action: "create", schedule: record }).then((data) => {
    if (data && data.id && data.id !== record.id) {
      state.schedules = state.schedules.map((s) =>
        s.id === record.id ? { ...s, id: data.id } : s,
      );
      render();
    }
  });

  return "";
}

function updateSchedule(id, updates) {
  if (!allowed(CAPABILITIES.CLASS_CREATE)) return "Not permitted.";

  const existing = state.schedules.find((item) => item.id === id);
  if (!existing) return `Schedule "${id}" was not found.`;

  const error = validateSchedule(updates, id);
  if (error) return error;

  state.schedules = state.schedules.map((item) =>
    item.id === id ? { ...item, ...updates } : item,
  );
  state.editingSchedule = null;
  logAudit("UPDATE", id, `Schedule: ${updates.className} (${updates.day})`);
  showMessage(`${id} was updated.`);
  render();
  renderScheduleForm();

  saveScheduleToServer({ action: "update", id, updates });

  return "";
}

function deleteSchedule(id) {
  if (!allowed(CAPABILITIES.CLASS_CREATE)) return false;

  const existing = state.schedules.find((item) => item.id === id);
  if (!existing) {
    showMessage(`Schedule "${id}" was not found.`);
    return false;
  }

  const wasEditing = state.editingSchedule === id;
  state.schedules = state.schedules.filter((item) => item.id !== id);
  if (wasEditing) state.editingSchedule = null;
  logAudit("DELETE", id, `Schedule: ${existing.className} (${existing.day})`);
  showMessage(`${id} was deleted.`);
  render();
  if (wasEditing) renderScheduleForm();

  saveScheduleToServer({ action: "delete", id });

  return true;
}

function renderScheduleForm() {
  const form = document.querySelector("#schedule-form");
  if (!form) return;

  const editing = state.schedules.find(
    (item) => item.id === state.editingSchedule,
  );
  const submit = document.querySelector("#schedule-submit");
  const cancel = document.querySelector("#schedule-cancel");
  const title = document.querySelector("#schedule-form-title");

  if (editing) {
    form.elements.id.value = editing.id;
    form.elements.day.value = editing.day;
    form.elements.startTime.value = editing.startTime;
    form.elements.endTime.value = editing.endTime;
    form.elements.className.value = editing.className;
    form.elements.courseCode.value = editing.courseCode;
    form.elements.instructor.value = editing.instructor;
  } else {
    form.reset();
    form.elements.id.value = "";
  }

  if (submit) submit.textContent = editing ? "Save changes" : "Add class";
  if (cancel) cancel.hidden = !editing;
  if (title)
    title.textContent = editing ? `Edit class (${editing.id})` : "Add class";
}

function renderSchedules() {
  const body = document.querySelector("#schedule-table-body");
  if (!body) return;

  const actions = (item) => `
    <td class="schedule-actions-column">
      <div class="task-actions">
        <button type="button" data-schedule-action="edit" data-id="${escapeHTML(item.id)}">Edit</button>
        <button type="button" class="btn-danger" data-schedule-action="delete" data-id="${escapeHTML(item.id)}">Delete</button>
      </div>
    </td>`;

  const rows = [];

  SCHEDULE_DAYS.forEach((day) => {
    const items = state.schedules
      .filter((item) => item.day === day)
      .sort((a, b) => a.startTime.localeCompare(b.startTime));

    // only show sunday if there's classes that day
    if (!items.length && day === "Sunday") return;

    if (!items.length) {
      rows.push(`
        <tr>
          <th scope="row">${day}</th>
          <td colspan="5">No classes</td>
        </tr>`);
      return;
    }

    items.forEach((item, index) => {
      rows.push(`
        <tr>
          ${index === 0 ? `<th scope="rowgroup" rowspan="${items.length}">${day}</th>` : ""}
          <td class="nowrap">${formatTime(item.startTime)}–${formatTime(item.endTime)}</td>
          <td>${escapeHTML(item.className)}</td>
          <td>${escapeHTML(item.courseCode || "—")}</td>
          <td>${escapeHTML(item.instructor || "TBA")}</td>
          ${actions(item)}
        </tr>`);
    });
  });

  body.innerHTML = rows.join("");
}

function showScheduleError(message) {
  const box = document.querySelector("#schedule-error-summary");
  if (!box) return;
  box.textContent = message;
  box.hidden = !message;
}

const scheduleForm = document.querySelector("#schedule-form");

if (scheduleForm) {
  scheduleForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const data = new FormData(scheduleForm);
    const entry = {
      day: String(data.get("day") ?? ""),
      startTime: String(data.get("startTime") ?? ""),
      endTime: String(data.get("endTime") ?? ""),
      className: String(data.get("className") ?? "").trim(),
      courseCode: String(data.get("courseCode") ?? "").trim(),
      instructor: String(data.get("instructor") ?? "").trim(),
    };

    const id = String(data.get("id") ?? "");
    const error = id ? updateSchedule(id, entry) : addSchedule(entry);

    showScheduleError(error);
  });
}

const scheduleCancel = document.querySelector("#schedule-cancel");

if (scheduleCancel) {
  scheduleCancel.addEventListener("click", () => {
    state.editingSchedule = null;
    showScheduleError("");
    renderScheduleForm();
  });
}

const scheduleBody = document.querySelector("#schedule-table-body");

const scheduleActionsToggle = document.querySelector(
  "#schedule-actions-toggle",
);
const scheduleTable = document.querySelector("#schedule-table");

if (scheduleActionsToggle && scheduleTable) {
  scheduleActionsToggle.addEventListener("click", () => {
    const showActions =
      scheduleTable.classList.toggle("schedule-actions-hidden") === false;
    scheduleActionsToggle.setAttribute("aria-pressed", String(showActions));
    scheduleActionsToggle.textContent = showActions
      ? "Hide actions"
      : "Show actions";
  });
}

if (scheduleBody) {
  scheduleBody.addEventListener("click", (event) => {
    const button = event.target.closest("[data-schedule-action]");
    if (!button) return;

    const { scheduleAction, id } = button.dataset;
    const item = state.schedules.find((entry) => entry.id === id);

    if (scheduleAction === "edit" && item) {
      state.editingSchedule = id;
      showScheduleError("");
      renderScheduleForm();
      document.querySelector("#schedule-class")?.focus();
    }

    if (scheduleAction === "delete" && item) {
      // low risk and frequent: remove now, offer Undo (motion-feedback.js); the confirm dialog stays as the fallback
      if (window.motionUndo) {
        softDeleteSchedule(id);
      } else {
        confirmAction(`Delete ${item.className}?`, `The ${item.day} class is removed from your schedule.`, "Delete class time").then((yes) => {
          if (!yes) return;
          showScheduleError("");
          deleteSchedule(id);
        });
      }
    }
  });
}

// delete with Undo. The item leaves the screen at once, but the database delete only goes out when the
// toast runs out (motion-feedback.js), or right away if the page closes. Undo puts it back locally and
// nothing was ever sent, so a reload mid-countdown can't lose or double anything: the server still has it
// until the delete is committed.
const pendingUndoIds = new Set(); // ids waiting on a delete, kept out of the id generators' reach

function softDeleteSchedule(id) {
  if (!allowed(CAPABILITIES.CLASS_CREATE)) return;
  const index = state.schedules.findIndex((item) => item.id === id);
  if (index < 0) return;
  const item = state.schedules[index];
  if (state.editingSchedule === id) {
    state.editingSchedule = null;
    renderScheduleForm();
  }
  state.schedules = state.schedules.filter((entry) => entry.id !== id);
  pendingUndoIds.add(id);
  showScheduleError("");
  render();
  window.motionUndo({
    message: `${item.className} deleted`,
    commit: (opts) => {
      pendingUndoIds.delete(id);
      logAudit("DELETE", id, `Schedule: ${item.className} (${item.day})`);
      return saveScheduleToServer({ action: "delete", id }, opts);
    },
    restore: () => {
      pendingUndoIds.delete(id);
      if (state.schedules.some((entry) => entry.id === id)) return;
      state.schedules.splice(Math.min(index, state.schedules.length), 0, item);
      state.schedules = [...state.schedules];
      render();
      const row = document.querySelector(`[data-schedule-action="edit"][data-id="${CSS.escape(id)}"]`)?.closest("tr");
      window.motionRestore?.(row);
    },
  });
}

function softDeleteNote(id) {
  const index = state.notes.findIndex((item) => item.id === id);
  if (index < 0) return;
  const item = state.notes[index];
  const wasEditing = state.editingNote === id;
  if (wasEditing) state.editingNote = null;
  state.notes = state.notes.filter((entry) => entry.id !== id);
  pendingUndoIds.add(id);
  showNoteError("");
  render();
  if (wasEditing) renderNoteForm();
  window.motionUndo({
    message: "Note deleted",
    commit: (opts) => {
      pendingUndoIds.delete(id);
      logAudit("DELETE", id, `Note: ${item.title}`);
      return saveNoteToServer({ action: "delete", id }, opts);
    },
    restore: () => {
      pendingUndoIds.delete(id);
      if (state.notes.some((entry) => entry.id === id)) return;
      state.notes.splice(Math.min(index, state.notes.length), 0, item);
      state.notes = [...state.notes];
      render();
      const card = document.querySelector(`[data-note-action="edit"][data-id="${CSS.escape(id)}"]`)?.closest("article");
      window.motionRestore?.(card);
    },
  });
}

// styled replacement for window.confirm: resolves true only when the red button is pressed.
// Cancel, Esc and clicking outside all count as no. focus starts on Cancel so Enter can't delete by accident
function confirmAction(title, message, okLabel) {
  const dialog = document.getElementById("confirm-dialog");
  if (!dialog || typeof dialog.showModal !== "function") {
    return Promise.resolve(window.confirm(`${title}\n\n${message}`));
  }
  document.getElementById("confirm-dialog-title").textContent = title;
  document.getElementById("confirm-dialog-text").textContent = message;
  const ok = document.getElementById("confirm-dialog-ok");
  ok.textContent = okLabel;
  return new Promise((resolve) => {
    let answer = false;
    const onClick = (event) => {
      if (event.target === ok) { answer = true; dialog.close(); }
      else if (event.target.closest("[data-confirm-cancel]") || event.target === dialog) dialog.close();
    };
    dialog.addEventListener("click", onClick);
    dialog.addEventListener("close", () => {
      dialog.removeEventListener("click", onClick);
      resolve(answer);
    }, { once: true });
    dialog.showModal();
    dialog.querySelector("[data-confirm-cancel]").focus();
  });
}
window.confirmAction = confirmAction;

function generateNoteId() {
  const numbers = [...state.notes.map((item) => item.id), ...pendingUndoIds]
    .map((id) => Number(String(id).replace("NOTE-", "")))
    .filter(Number.isFinite);
  const next = (numbers.length ? Math.max(...numbers) : 0) + 1;
  return `NOTE-${String(next).padStart(3, "0")}`;
}

function validateNote(entry) {
  if (!entry.title) return "A note title is required.";
  if (!entry.body) return "The note text is required.";
  return "";
}

function addNote(entry) {
  const error = validateNote(entry);
  if (error) return error;

  const record = { id: generateNoteId(), ...entry };
  state.notes = [...state.notes, record];
  logAudit("CREATE", record.id, `Note: ${record.title}`);
  showMessage(`${record.id} was added.`);
  render();
  renderNoteForm();

  // save it, PHP gives it the real id
  saveNoteToServer({ action: "create", note: record }).then((data) => {
    if (data && data.id && data.id !== record.id) {
      state.notes = state.notes.map((n) =>
        n.id === record.id ? { ...n, id: data.id } : n,
      );
      render();
    }
  });

  return "";
}

function updateNote(id, updates) {
  if (!state.notes.some((item) => item.id === id)) {
    return `Note "${id}" was not found.`;
  }

  const error = validateNote(updates);
  if (error) return error;

  state.notes = state.notes.map((item) =>
    item.id === id ? { ...item, ...updates } : item,
  );
  state.editingNote = null;
  logAudit("UPDATE", id, `Note: ${updates.title}`);
  showMessage(`${id} was updated.`);
  render();
  renderNoteForm();

  saveNoteToServer({ action: "update", id, updates });

  return "";
}

function deleteNote(id) {
  const existing = state.notes.find((item) => item.id === id);
  if (!existing) {
    showMessage(`Note "${id}" was not found.`);
    return false;
  }

  const wasEditing = state.editingNote === id;
  state.notes = state.notes.filter((item) => item.id !== id);
  if (wasEditing) state.editingNote = null;
  logAudit("DELETE", id, `Note: ${existing.title}`);
  showMessage(`${id} was deleted.`);
  render();
  if (wasEditing) renderNoteForm();

  saveNoteToServer({ action: "delete", id });

  return true;
}

// fill the form when the edit target changes (not on render, so drafts don't get wiped)
function renderNoteForm() {
  const form = document.querySelector("#note-form");
  if (!form) return;

  const editing = state.notes.find((item) => item.id === state.editingNote);

  if (editing) {
    form.elements.id.value = editing.id;
    form.elements.title.value = editing.title;
    form.elements.body.value = editing.body;
    form.elements.remark.value = editing.remark;
  } else {
    form.reset();
    form.elements.id.value = "";
  }

  const submit = document.querySelector("#note-submit");
  const cancel = document.querySelector("#note-cancel");
  const title = document.querySelector("#note-form-title");
  if (submit) submit.textContent = editing ? "Save changes" : "Add note";
  if (cancel) cancel.hidden = !editing;
  if (title)
    title.textContent = editing ? `Edit note (${editing.id})` : "Add note";
}

function renderNotes() {
  const list = document.querySelector("#note-list");
  if (!list) return;

  list.innerHTML = state.notes
    .map(
      (note) => `
        <article class="info-entry">
          <h4>${escapeHTML(note.title)}</h4>
          <p>${escapeHTML(note.body)}</p>
          ${note.remark ? `<p class="section-note">${escapeHTML(note.remark)}</p>` : ""}
          <div class="task-actions">
            <button type="button" data-note-action="edit" data-id="${escapeHTML(note.id)}">Edit</button>
            <button type="button" class="btn-danger" data-note-action="delete" data-id="${escapeHTML(note.id)}">Delete</button>
          </div>
        </article>`,
    )
    .join("");

  const empty = document.querySelector("#note-empty-state");
  if (empty) empty.hidden = state.notes.length > 0;
}

function showNoteError(message) {
  const box = document.querySelector("#note-error-summary");
  if (!box) return;
  box.textContent = message;
  box.hidden = !message;
}

const noteForm = document.querySelector("#note-form");

if (noteForm) {
  noteForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const data = new FormData(noteForm);
    const entry = {
      title: String(data.get("title") ?? "").trim(),
      body: String(data.get("body") ?? "").trim(),
      remark: String(data.get("remark") ?? "").trim(),
    };

    const id = String(data.get("id") ?? "");
    showNoteError(id ? updateNote(id, entry) : addNote(entry));
  });
}

const noteCancel = document.querySelector("#note-cancel");

if (noteCancel) {
  noteCancel.addEventListener("click", () => {
    state.editingNote = null;
    showNoteError("");
    renderNoteForm();
  });
}

const noteList = document.querySelector("#note-list");

if (noteList) {
  noteList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-note-action]");
    if (!button) return;

    const { noteAction, id } = button.dataset;
    const item = state.notes.find((entry) => entry.id === id);
    if (!item) return;

    if (noteAction === "edit") {
      state.editingNote = id;
      showNoteError("");
      renderNoteForm();
      document.querySelector("#note-title")?.focus();
    }

    if (noteAction === "delete" && item) {
      if (window.motionUndo) {
        softDeleteNote(id);
      } else {
        confirmAction(`Delete "${item.title}"?`, "This note is removed for good.", "Delete note").then((yes) => {
          if (!yes) return;
          showNoteError("");
          deleteNote(id);
        });
      }
    }
  });
}

const taskList = document.querySelector("#task-list");

if (taskList) {
  taskList.addEventListener("click", (event) => {
    const actionButton = event.target.closest("[data-action]");

    if (actionButton) {
      const { action, id } = actionButton.dataset;

      if (action === "view") {
        const task = state.records.find((record) => record.id === id);
        if (!task) {
          showMessage(`Task "${id}" was not found.`);
          return;
        }
        state.selectedRecord = id;
        state.editingRecord = null;
        renderDetails();
        openTaskDetails();
      }

      if (action === "edit") {
        const task = state.records.find((record) => record.id === id);
        if (!task) {
          showMessage(`Task "${id}" was not found.`);
          return;
        }
        // permission check
        if (!allowedOn(CAPABILITIES.TASK_EDIT_OWN, task)) {
          showMessage("You don't have permission to edit this task.");
          return;
        }
        // status check
        if (!canEditTask(task)) {
          showMessage("Completed tasks can't be edited.");
          return;
        }
        state.selectedRecord = id;
        state.editingRecord = id;
        renderDetails();
        openTaskDetails();
      }

      if (action === "cancel-edit") {
        state.editingRecord = null;
        renderDetails();
      }

      if (action === "transition") {
        transitionTask(id, actionButton.dataset.nextStatus);
      }

      return;
    }

    const pageButton = event.target.closest("[data-page-action]");

    if (pageButton) {
      const visibleRecords = getVisibleRecords();
      const totalPages = Math.max(
        1,
        Math.ceil(visibleRecords.length / state.pageSize),
      );

      if (pageButton.dataset.pageAction === "previous" && state.page > 1) {
        state.page -= 1;
      }

      if (pageButton.dataset.pageAction === "next" && state.page < totalPages) {
        state.page += 1;
      }

      render();
    }
  });
}

const taskDetails = document.querySelector("#task-details");

if (taskDetails) {
  taskDetails.addEventListener("submit", (event) => {
    if (event.target.id !== "task-edit-form") return;
    event.preventDefault();

    const formData = new FormData(event.target);
    updateTask(event.target.dataset.id, {
      title: String(formData.get("title") ?? "").trim(),
      subject: String(formData.get("subject") ?? "").trim(),
      dueDate: String(formData.get("dueDate") ?? ""),
      priority: String(formData.get("priority") ?? "Medium"),
      description: String(formData.get("description") ?? "").trim(),
    });
  });

  taskDetails.addEventListener("click", (event) => {
    const cancelButton = event.target.closest('[data-action="cancel-edit"]');
    if (cancelButton) {
      state.editingRecord = null;
      renderDetails();
      return;
    }

    const transitionButton = event.target.closest('[data-action="transition"]');
    if (transitionButton) {
      transitionTask(
        transitionButton.dataset.id,
        transitionButton.dataset.nextStatus,
      );
      return;
    }

    const actionButton = event.target.closest('[data-action="edit"]');
    if (!actionButton) return;

    const task = state.records.find(
      (record) => record.id === actionButton.dataset.id,
    );
    if (!task) return;

    // permission check
    if (!allowedOn(CAPABILITIES.TASK_EDIT_OWN, task)) {
      showMessage("You don't have permission to edit this task.");
      return;
    }
    // status check
    if (!canEditTask(task)) {
      showMessage("Completed tasks can't be edited.");
      return;
    }

    state.selectedRecord = task.id;
    state.editingRecord = task.id;
    renderDetails();
  });
}

const taskDetailsDialog = getTaskDetailsDialog();
if (taskDetailsDialog) {
  document
    .querySelector("#close-task-details")
    ?.addEventListener("click", closeTaskDetails);

  // backdrop clicks hit the <dialog> itself, not what's inside
  taskDetailsDialog.addEventListener("click", (event) => {
    if (event.target === taskDetailsDialog) closeTaskDetails();
    // Open in Classroom leaves the Tasks page, so don't leave the dialog over it
    if (event.target.closest('[data-action="open-class"]')) closeTaskDetails();
  });

  // Close, backdrop and Esc all end here
  taskDetailsDialog.addEventListener("close", () => {
    const id = state.selectedRecord;
    state.selectedRecord = null;
    state.editingRecord = null;
    // the View button may have been re-rendered, so focus its row's button by id
    const active = document.activeElement;
    if (id && (!active || active === document.body)) {
      document
        .querySelector(`#task-table-body tr[data-id="${CSS.escape(id)}"] [data-action="view"]`)
        ?.focus();
    }
  });

  document.addEventListener("section:shown", closeTaskDetails);
}

// unit 4 - task form validation

// no past dates
function setMinDateToday() {
  const today = new Date().toISOString().split("T")[0];
  const dueInput = document.querySelector("#task-due");
  const reminderInput = document.querySelector("#task-reminder-date");
  if (dueInput) dueInput.min = today;
  if (reminderInput) reminderInput.min = today;
}

// reminder date only shows when the checkbox is on
function initReminderToggle() {
  const checkbox = document.querySelector("#task-has-reminder");
  const reminderField = document.querySelector("#reminder-date-field");
  const reminderInput = document.querySelector("#task-reminder-date");

  if (checkbox && reminderField) {
    checkbox.addEventListener("change", () => {
      const show = checkbox.checked;
      reminderField.hidden = !show;
      reminderInput.required = show;
      if (!show) {
        reminderInput.value = "";
        clearInlineError("task-reminder-date");
      }
    });
  }
}

function clearInlineError(fieldId) {
  const errorEl = document.querySelector(`#${fieldId}-error`);
  if (errorEl) errorEl.textContent = "";
  const field = document.getElementById(fieldId);
  if (field) field.removeAttribute("aria-invalid");
}

function clearAllInlineErrors() {
  document.querySelectorAll(".inline-error").forEach((el) => {
    el.textContent = "";
    const field = document.getElementById(el.id.replace(/-error$/, ""));
    if (field) field.removeAttribute("aria-invalid");
  });
}

function setInlineError(fieldId, message) {
  const errorEl = document.querySelector(`#${fieldId}-error`);
  if (errorEl) errorEl.textContent = message;
  const field = document.getElementById(fieldId);
  if (field) field.setAttribute("aria-invalid", "true");
}

// error summary w/ links to the fields
function showErrorSummary(errors) {
  const summary = document.querySelector("#task-error-summary");
  if (!summary) return;

  if (!errors || errors.length === 0) {
    summary.hidden = true;
    summary.innerHTML = "";
    return;
  }

  const title = document.createElement("strong");
  const issueLabel = errors.length === 1 ? "issue" : "issues";
  title.textContent = `Fix ${errors.length} ${issueLabel} to add this task`;

  const description = document.createElement("p");
  description.textContent =
    "Choose an item below to jump to the field that needs attention.";

  const list = document.createElement("ul");
  errors.forEach((err) => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = `#${err.field}`;
    link.textContent = err.message;
    item.append(link);
    list.append(item);
  });

  summary.replaceChildren(title, description, list);
  summary.hidden = false;
  summary.focus();
}

function hideErrorSummary() {
  const summary = document.querySelector("#task-error-summary");
  if (summary) {
    summary.hidden = true;
    summary.replaceChildren();
  }
}

function validateTaskForm(formData) {
  const errors = [];
  const now = new Date();
  const today = now.toISOString().split("T")[0];

  const title = String(formData.get("title") ?? "").trim();
  const subject = String(formData.get("subject") ?? "").trim();
  const dueDate = String(formData.get("dueDate") ?? "");
  const priority = String(formData.get("priority") ?? "");
  const estimatedHours = String(formData.get("estimatedHours") ?? "");
  const tags = String(formData.get("tags") ?? "").trim();
  const hasReminder = formData.get("hasReminder") === "1";
  const reminderDate = String(formData.get("reminderDate") ?? "");
  const notes = String(formData.get("notes") ?? "").trim();

  // browser handles the basic html5 stuff, custom rules below

  // field rules (need 4+)

  // 1. title: required, not just symbols, sane length
  if (!title) {
    errors.push({ field: "task-title", message: "Title is required." });
    setInlineError("task-title", "Required.");
  } else if (title.length < 3) {
    errors.push({
      field: "task-title",
      message: "Title must be at least 3 characters.",
    });
    setInlineError("task-title", "At least 3 characters required.");
  } else if (title.length > 100) {
    errors.push({
      field: "task-title",
      message: "Title cannot exceed 100 characters.",
    });
    setInlineError("task-title", "Maximum 100 characters.");
  } else {
    clearInlineError("task-title");
  }

  // 2. subject: required, letters/numbers/spaces
  if (!subject) {
    errors.push({ field: "task-subject", message: "Subject is required." });
    setInlineError("task-subject", "Required.");
  } else if (subject.length < 2) {
    errors.push({
      field: "task-subject",
      message: "Subject must be at least 2 characters.",
    });
    setInlineError("task-subject", "At least 2 characters required.");
  } else if (subject.length > 80) {
    errors.push({
      field: "task-subject",
      message: "Subject cannot exceed 80 characters.",
    });
    setInlineError("task-subject", "Maximum 80 characters.");
  } else {
    clearInlineError("task-subject");
  }

  // 3. due date: required, not in the past
  if (!dueDate) {
    errors.push({ field: "task-due", message: "Due date is required." });
    setInlineError("task-due", "Required.");
  } else if (dueDate < today) {
    errors.push({
      field: "task-due",
      message: "Due date cannot be in the past.",
    });
    setInlineError("task-due", "Due date must be today or later.");
  } else {
    clearInlineError("task-due");
  }

  // 4. priority: required
  if (!priority) {
    errors.push({ field: "task-priority", message: "Priority is required." });
    setInlineError("task-priority", "Required.");
  } else {
    clearInlineError("task-priority");
  }

  // 5. hours: required, valid number in range
  if (!estimatedHours) {
    errors.push({
      field: "task-estimated",
      message: "Estimated hours is required.",
    });
    setInlineError("task-estimated", "Required.");
  } else {
    const estHours = parseFloat(estimatedHours);
    if (isNaN(estHours) || estHours < 0.25 || estHours > 100) {
      errors.push({
        field: "task-estimated",
        message: "Estimated hours must be between 0.25 and 100.",
      });
      setInlineError("task-estimated", "Enter 0.25 to 100 hours.");
    } else {
      clearInlineError("task-estimated");
    }
  }

  // 6. tags: comma separated, hyphen is the only special char allowed
  if (tags && !/^[\w\s,-]+$/.test(tags)) {
    errors.push({
      field: "task-tags",
      message:
        "Tags can only contain letters, numbers, spaces, commas, and hyphens.",
    });
    setInlineError("task-tags", "Invalid characters in tags.");
  } else {
    clearInlineError("task-tags");
  }

  // cross-field rules (need 2+)

  // 7. reminder date can't be in the past
  if (hasReminder && reminderDate && reminderDate < today) {
    errors.push({
      field: "task-reminder-date",
      message: "Reminder date cannot be in the past.",
    });
    setInlineError(
      "task-reminder-date",
      "Reminder date must be today or later.",
    );
  }

  // 8. reminder has to be on or before the due date
  if (hasReminder && reminderDate && dueDate && reminderDate > dueDate) {
    errors.push({
      field: "task-reminder-date",
      message: "Reminder date must be on or before the due date.",
    });
    setInlineError("task-reminder-date", "Reminder cannot be after due date.");
  } else {
    // don't clear it if the other reminder check already set an error
    if (!(hasReminder && reminderDate && reminderDate < today)) {
      clearInlineError("task-reminder-date");
    }
  }

  // conditional required

  // 9. reminder date required if the checkbox is on
  if (hasReminder && !reminderDate) {
    errors.push({
      field: "task-reminder-date",
      message: "Reminder date is required when reminder is enabled.",
    });
    setInlineError("task-reminder-date", "Please select a reminder date.");
  }

  // duplicates

  // 10. same title + subject + due date = duplicate
  const isDuplicate = state.records.some(
    (task) =>
      task.title.toLowerCase() === title.toLowerCase() &&
      task.subject.toLowerCase() === subject.toLowerCase() &&
      task.dueDate === dueDate,
  );

  if (isDuplicate) {
    errors.push({
      field: "task-title",
      message: "A task with this title, subject, and due date already exists.",
    });
    setInlineError("task-title", "Duplicate task detected.");
  }

  // notes length
  if (notes.length > 500) {
    errors.push({
      field: "task-notes",
      message: "Notes cannot exceed 500 characters.",
    });
    setInlineError("task-notes", "Maximum 500 characters.");
  } else {
    clearInlineError("task-notes");
  }

  return errors;
}

const taskForm = document.querySelector("#task-form");

if (taskForm) {
  setMinDateToday();
  initReminderToggle();

  const resetBtn = document.querySelector("#task-form-reset");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      taskForm.reset();
      clearAllInlineErrors();
      hideErrorSummary();
      setMinDateToday();
      const reminderField = document.querySelector("#reminder-date-field");
      if (reminderField) reminderField.hidden = true;
      const checkbox = document.querySelector("#task-has-reminder");
      if (checkbox) checkbox.checked = false;
    });
  }

  taskForm.addEventListener("submit", (event) => {
    event.preventDefault();

    clearAllInlineErrors();

    const formData = new FormData(taskForm);
    const errors = validateTaskForm(formData);

    if (errors.length > 0) {
      showErrorSummary(errors);
      return;
    }

    // all good
    hideErrorSummary();

    const title = String(formData.get("title") ?? "").trim();
    const subject = String(formData.get("subject") ?? "").trim();
    const dueDate = String(formData.get("dueDate") ?? "");
    const priority = String(formData.get("priority") ?? "Medium");
    const estimatedHours = parseFloat(
      String(formData.get("estimatedHours") ?? "1"),
    );
    const tags = String(formData.get("tags") ?? "").trim();
    const hasReminder = formData.get("hasReminder") === "1";
    const reminderDate = hasReminder
      ? String(formData.get("reminderDate") ?? "")
      : "";
    const notes = String(formData.get("notes") ?? "").trim();

    const added = addTask({
      id: generateTaskId(),
      title,
      subject,
      description: notes || "Added from the task form.",
      dueDate,
      priority,
      status: "To do",
      createdAt: new Date().toISOString(),
      estimatedMinutes: Math.round(estimatedHours * 60),
      workflowHistory: [],
      // extra fields
      tags: tags
        ? tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [],
      hasReminder,
      reminderDate: reminderDate || null,
    });

    if (added) {
      showToast(`Task "${title}" added successfully!`);
      taskForm.reset();
      // reset wipes the min dates, put them back
      setMinDateToday();
      // hide the reminder field again
      const reminderField = document.querySelector("#reminder-date-field");
      if (reminderField) reminderField.hidden = true;
      const checkbox = document.querySelector("#task-has-reminder");
      if (checkbox) checkbox.checked = false;
    }
  });
}

// search dropdown
const searchInput = document.querySelector("#global-search");
const searchForm = document.querySelector("#search-form");
const searchResults = document.querySelector("#search-results");
const searchStatus = document.querySelector("#search-status");
const SEARCH_MAX_RESULTS = 6;

let searchHits = [];
let searchActiveIndex = -1;

function highlightMatch(text, tokens) {
  const value = String(text ?? "");
  if (!tokens.length) return escapeHTML(value);

  const pattern = new RegExp(
    `(${tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );

  return value
    .split(pattern)
    .map((part, index) =>
      index % 2 === 1
        ? `<mark>${escapeHTML(part)}</mark>`
        : escapeHTML(part),
    )
    .join("");
}

function setSearchOpen(isOpen) {
  if (!searchResults || !searchInput) return;
  searchResults.hidden = !isOpen;
  searchInput.setAttribute("aria-expanded", String(isOpen));
  if (!isOpen) {
    searchActiveIndex = -1;
    searchInput.removeAttribute("aria-activedescendant");
  }
}

function setActiveSearchItem(index) {
  const items = searchResults.querySelectorAll(".search-item");
  searchActiveIndex = items.length ? (index + items.length) % items.length : -1;

  items.forEach((item, i) => {
    const active = i === searchActiveIndex;
    item.classList.toggle("is-active", active);
    item.setAttribute("aria-selected", String(active));
    if (active) {
      searchInput.setAttribute("aria-activedescendant", item.id);
      item.scrollIntoView({ block: "nearest" });
    }
  });
}

// "Fri 10:01 am" from a MySQL 'Y-m-d H:i:s' time
function searchDueText(dueAt) {
  if (!dueAt) return "no due date";
  const d = new Date(String(dueAt).replace(" ", "T"));
  if (Number.isNaN(d.getTime())) return "no due date";
  const day = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).toLowerCase();
  return `due ${day} ${time}`;
}

// one dropdown row; index is its place across all groups (arrow keys walk them in order)
function searchItemHtml(item, index, tokens) {
  const attrs = `class="search-item" id="search-item-${index}" role="option" aria-selected="false" data-index="${index}"`;
  if (item.type === "class") {
    const meta = [item.subject, item.section, item.teacher].filter(Boolean).map(escapeHTML).join(" · ");
    return `<div ${attrs}>
        <span class="search-item-title">${highlightMatch(item.title, tokens)}</span>
        <span class="search-item-meta">${meta}</span>
      </div>`;
  }
  if (item.type === "work") {
    return `<div ${attrs}>
        <span class="search-item-title">${highlightMatch(item.title, tokens)}</span>
        <span class="search-item-meta">${escapeHTML(item.classTitle)} · ${escapeHTML(searchDueText(item.dueAt))} ·
          <span class="search-state--${escapeHTML(item.state)}">${escapeHTML(item.stateLabel)}</span></span>
      </div>`;
  }
  const task = item.task;
  return `<div ${attrs}>
        <span class="search-item-title">${highlightMatch(task.title, tokens)}</span>
        <span class="search-item-meta">
          ${escapeHTML(task.subject || "No subject")} · Due ${escapeHTML(task.dueDate || "—")} ·
          ${escapeHTML(task.priority)} ·
          <span class="status-pill ${getStatusClass(task.status)}">${escapeHTML(task.status)}</span>
        </span>
      </div>`;
}

let checklistHitCount = 0;

function renderSearchDropdown() {
  if (!searchResults || !searchInput) return;

  const rawQuery = searchInput.value.trim();

  if (!rawQuery) {
    searchHits = [];
    searchResults.innerHTML = "";
    setSearchOpen(false);
    if (searchStatus) searchStatus.textContent = "";
    return;
  }

  const tokens = searchTokens(rawQuery);
  const fromDb = dbSearchReady(rawQuery);

  let checklist;
  if (fromDb) {
    // results + order come from the db
    checklist = state.records
      .filter((task) => dbTaskSearch.order.has(task.id))
      .sort((a, b) => dbTaskSearch.order.get(a.id) - dbTaskSearch.order.get(b.id));
  } else {
    // db hasn't answered yet: only the checklist can be matched locally, classes wait for the server
    checklist = state.records
      .map((task) => ({ task, score: taskSearchScore(task, tokens) }))
      .filter((hit) => hit.score >= 0)
      .sort(
        (a, b) =>
          b.score - a.score || String(a.task.dueDate).localeCompare(String(b.task.dueDate)),
      )
      .map((hit) => hit.task);
  }
  checklistHitCount = checklist.length;

  const groups = [
    ["Classes", fromDb ? dbTaskSearch.classes.map((c) => ({ type: "class", ...c })) : []],
    ["Class work", fromDb ? dbTaskSearch.work.map((w) => ({ type: "work", ...w })) : []],
    ["Checklist", checklist.slice(0, SEARCH_MAX_RESULTS).map((task) => ({ type: "task", task }))],
  ].filter(([, items]) => items.length);

  searchHits = groups.flatMap(([, items]) => items);

  if (!searchHits.length) {
    const archivedMatches = fromDb
      ? dbTaskSearch.archived
      : (state.archivedRecords || []).filter(
          (task) => taskSearchScore(task, tokens) >= 0,
        ).length;

    searchResults.innerHTML = `
      <div class="search-empty" role="option" aria-selected="false">
        <strong>No results for “${escapeHTML(rawQuery)}”</strong>
        <span>${
          archivedMatches
            ? `${archivedMatches} matching ${archivedMatches === 1 ? "task is" : "tasks are"} in Archives.`
            : "Try a class name, an assignment title or a teacher."
        }</span>
      </div>`;
    if (searchStatus) searchStatus.textContent = `No results for ${rawQuery}.`;
    setSearchOpen(true);
    return;
  }

  let index = 0;
  searchResults.innerHTML =
    groups
      .map(
        ([label, items], g) => `
      <div class="search-group" role="group" aria-labelledby="search-group-${g}">
        <div class="search-group-label" id="search-group-${g}">${label}</div>
        ${items.map((item) => searchItemHtml(item, index++, tokens)).join("")}
      </div>`,
      )
      .join("") +
    (checklistHitCount
      ? `<button type="button" class="search-all" data-search-all>
       See all ${checklistHitCount} in Checklist
     </button>`
      : "");

  if (searchStatus) {
    searchStatus.textContent = `${searchHits.length} ${searchHits.length === 1 ? "result" : "results"} found.`;
  }

  setSearchOpen(true);
  searchActiveIndex = -1;   // fresh list, nothing highlighted yet
  searchInput.removeAttribute("aria-activedescendant");
}

// open a class (or one assignment in it) in the student Classroom page. the class list may
// still be loading when Classroom is opened for the first time, so try again for a few seconds
function openClassroomFromSearch(classId, taskId) {
  searchInput.value = "";
  setSearchOpen(false);
  if (state.query) {
    state.query = "";
    state.page = 1;
    render();
  }
  if (!goToSection("student-classroom")) return;
  window.scrollTo({ top: 0 });
  let tries = 0;
  (function attempt() {
    const done = taskId
      ? window.showClassroomTask?.(classId, taskId)
      : window.showClassroomClass?.(classId);
    if (!done && ++tries < 40) setTimeout(attempt, 100);
  })();
}

function openSearchItem(item) {
  if (!item) return;
  if (item.type === "class") openClassroomFromSearch(item.id, null);
  else if (item.type === "work") openClassroomFromSearch(item.classId, item.id);
  else openTaskFromSearch(item.task.id);
}

// jump to a task: show it in the list, open details, flash the row
function openTaskFromSearch(id) {
  const task = state.records.find((record) => record.id === id);
  if (!task) return;

  state.query = "";
  state.filters.status = "ALL";
  state.filters.priority = "ALL";
  const statusSelect = document.querySelector("#status-filter");
  const prioritySelect = document.querySelector("#priority-filter");
  if (statusSelect) statusSelect.value = "ALL";
  if (prioritySelect) prioritySelect.value = "ALL";
  state.dueFrom = "";
  state.dueTo = "";
  const dueFromInput = document.querySelector("#due-from-filter");
  const dueToInput = document.querySelector("#due-to-filter");
  if (dueFromInput) dueFromInput.value = "";
  if (dueToInput) dueToInput.value = "";
  updateDueRangeError();

  const index = getVisibleRecords().findIndex((record) => record.id === id);
  state.page = index >= 0 ? Math.floor(index / state.pageSize) + 1 : 1;
  state.selectedRecord = id;
  state.editingRecord = null;

  searchInput.value = "";
  setSearchOpen(false);

  goToSection("tasks");
  render();

  const row = document.querySelector(`#task-table-body tr[data-id="${CSS.escape(id)}"]`);
  if (row) {
    row.scrollIntoView({ block: "center", behavior: "smooth" });
    row.classList.add("search-hit");
    setTimeout(() => row.classList.remove("search-hit"), 2200);
  }
}

// show all matches in the tasks list
function showAllSearchResults() {
  state.query = searchInput.value.trim();
  state.page = 1;
  setSearchOpen(false);
  goToSection("tasks");
  render();
  window.scrollTo({ top: 0 });
}

if (searchInput && searchResults) {
  searchInput.addEventListener("input", () => {
    renderSearchDropdown();

    // ask the db, redraw when it answers
    scheduleDbSearch(searchInput.value, () => {
      if (document.activeElement === searchInput) renderSearchDropdown();
      if (state.query.trim()) render();
    });

    // tasks list already open? filter it live
    const tasksVisible = !document.querySelector("#tasks")?.hidden;
    if (tasksVisible || !searchInput.value.trim()) {
      const next = searchInput.value.trim();
      if (state.query !== next) {
        state.query = next;
        state.page = 1;
        render();
      }
    }
  });

  searchInput.addEventListener("focus", () => {
    if (searchInput.value.trim()) renderSearchDropdown();
  });

  searchInput.addEventListener("keydown", (event) => {
    const open = !searchResults.hidden;

    if (event.key === "ArrowDown" && open) {
      event.preventDefault();
      setActiveSearchItem(searchActiveIndex + 1);
    } else if (event.key === "ArrowUp" && open) {
      event.preventDefault();
      setActiveSearchItem(searchActiveIndex - 1);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setSearchOpen(false);
    }
  });

  searchResults.addEventListener("mousedown", (event) => {
    // keep focus in the input so the dropdown doesn't close before the click lands
    event.preventDefault();
  });

  searchResults.addEventListener("click", (event) => {
    if (event.target.closest("[data-search-all]")) {
      showAllSearchResults();
      return;
    }
    const item = event.target.closest(".search-item");
    if (item) openSearchItem(searchHits[Number(item.dataset.index)]);
  });

  document.addEventListener("click", (event) => {
    if (searchForm && !searchForm.contains(event.target)) setSearchOpen(false);
  });
}

if (searchForm) {
  searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!searchInput.value.trim()) return;

    if (searchActiveIndex >= 0 && searchHits[searchActiveIndex]) {
      openSearchItem(searchHits[searchActiveIndex]);
    } else if (searchHits.length) {
      // nothing highlighted: the best match, or the whole list when only the checklist matched
      if (searchHits.every((hit) => hit.type === "task")) showAllSearchResults();
      else openSearchItem(searchHits[0]);
    } else {
      renderSearchDropdown();
    }
  });
}

bindSelect("#status-filter", (value) => {
  state.filters.status = value;
});

bindSelect("#priority-filter", (value) => {
  state.filters.priority = value;
});

bindSelect("#due-from-filter", (value) => {
  state.dueFrom = value;
  updateDueRangeError();
});

bindSelect("#due-to-filter", (value) => {
  state.dueTo = value;
  updateDueRangeError();
});

bindSelect("#sort-key", (value) => {
  state.sort.key = value;
});

bindSelect("#sort-direction", (value) => {
  state.sort.direction = value;
});

bindSelect("#page-size", (value) => {
  state.pageSize = Number(value);
});

function bindSelect(selector, updateState) {
  const element = document.querySelector(selector);

  if (!element) return;

  element.addEventListener("change", (event) => {
    updateState(event.target.value);
    state.page = 1;
    window.motionFlip ? window.motionFlip(document.querySelector("#task-table-body"), render) : render();
  });
}

const nav = document.querySelector(".primary-nav");

// the selected nav item's green pill is one element that slides between items.
// follows aria-current however it gets set (goToSection, the class list, routing).
(function navIndicator() {
  if (!nav) return;
  const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  // two green blobs, a head and a tail. at rest they sit on top of each other and
  // look like one pill. on a move the head runs ahead and the tail follows a beat
  // later; the goo filter (blur, then a hard alpha cut) melts them together, so the
  // green flows between items like a drop of liquid instead of sliding as a block
  const layer = document.createElement("span");
  layer.className = "nav-goo";
  layer.setAttribute("aria-hidden", "true");
  const tail = document.createElement("span");
  tail.className = "nav-indicator nav-indicator--tail";
  const pill = document.createElement("span");
  pill.className = "nav-indicator";
  layer.append(tail, pill);
  nav.prepend(layer);
  nav.classList.add("has-indicator");

  if (!document.getElementById("nav-goo-filter")) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "0");
    svg.setAttribute("height", "0");
    svg.setAttribute("aria-hidden", "true");
    svg.style.position = "absolute";
    svg.innerHTML =
      '<filter id="nav-goo-filter"><feGaussianBlur in="SourceGraphic" stdDeviation="7" result="b"/>' +
      '<feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" result="g"/>' +
      '<feComposite in="SourceGraphic" in2="g" operator="atop"/></filter>';
    document.body.append(svg);
  }

  let last = null; // where the pill sat before, to flow from
  let moves = 0;

  function place() {
    const link = nav.querySelector('a[aria-current="page"]');
    if (!link || !link.offsetParent) {
      pill.classList.remove("is-on");
      tail.classList.remove("is-on");
      last = null;
      return;
    }
    const n = nav.getBoundingClientRect();
    const r = link.getBoundingClientRect();
    const x = r.left - n.left + nav.scrollLeft;
    const y = r.top - n.top + nav.scrollTop;
    const to = `translate(${x}px, ${y}px)`;
    [pill, tail].forEach((el) => {
      el.style.width = r.width + "px";
      el.style.height = r.height + "px";
      el.style.transform = to;
      el.classList.add("is-on");
    });
    if (last && last.y !== y && pill.classList.contains("is-ready") && !calm()) {
      const from = `translate(${x}px, ${last.y}px)`;
      const id = ++moves;
      layer.classList.add("is-moving");
      pill.animate([{ transform: from }, { transform: to }], {
        duration: 360,
        easing: "cubic-bezier(.45,0,.2,1)",
      });
      // the tail is the neck: it stays joined to where the pill was, stretches to
      // the head, thins in the middle like a pulled drop, then snaps in behind it
      const h = r.height;
      const top = Math.min(last.y, y);
      const span = Math.abs(y - last.y) + h;
      const at = (t, hh, sx) => ({ transform: `translate(${x}px, ${t}px) scaleX(${sx})`, height: hh + "px" });
      tail
        .animate([at(last.y, h, 1), { ...at(top, span, 0.55), offset: 0.45 }, { ...at(y, h, 0.8), offset: 0.8 }, at(y, h, 1)], {
          duration: 420,
          easing: "cubic-bezier(.5,0,.3,1)",
        })
        .finished.then(() => {
          if (id === moves) layer.classList.remove("is-moving");
        })
        .catch(() => {});
    }
    last = { y };
  }

  place();
  // first position without moving, then let moves animate
  requestAnimationFrame(() => requestAnimationFrame(() => pill.classList.add("is-ready")));

  new MutationObserver(place).observe(nav, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["aria-current", "hidden"],
  });
  new ResizeObserver(() => {
    pill.classList.remove("is-ready");
    place();
    requestAnimationFrame(() => pill.classList.add("is-ready"));
  }).observe(nav);
})();

// switch section + mark the nav link
function goToSection(targetId) {
  if (!document.querySelector(`#app > section[id="${targetId}"]`)) return false;

  if (document.body.classList.contains("focus-mode")) {
    document.querySelector("#focus-toggle")?.click();
  }

  document.querySelectorAll("#app > section").forEach((section) => {
    section.hidden = section.id !== targetId;
  });
  // lets a page change the main area itself (the student Today page uses more width)
  document.getElementById("app").dataset.section = targetId;

  nav?.querySelectorAll("a").forEach((navLink) => {
    if (navLink.getAttribute("href") === `#${targetId}`) {
      navLink.setAttribute("aria-current", "page");
    } else {
      navLink.removeAttribute("aria-current");
    }
  });

  // keep the page in the URL, so refresh, Back and shared links land on the same page
  if (!routingFromUrl && location.hash !== `#${targetId}`) {
    history.pushState(null, "", `#${targetId}`);
  }
  if (!routingFromUrl) window.routeTarget = null; // a click on the nav isn't a link to an item

  // tell lazy-loading sections (like Users) they're showing
  document.dispatchEvent(new CustomEvent("section:shown", { detail: targetId }));
  return true;
}

// true while we're following the URL, so goToSection doesn't push it again
var routingFromUrl = false; // var: safe even if goToSection runs before this line

function roleHomeSection() {
  if (currentView === "admin") return "admin-dashboard";
  if (currentView === "teacher") return "teacher-dashboard";
  return "dashboard";
}

// open the page the URL names. pages this role doesn't have (they're removed from the DOM),
// typos and the logo's #dashboard for teachers/admins all go to the role's home page.
//
// the hash is  #section  or  #section/path/to/item, e.g.
//   #teacher-classroom/class/12/tab/people   #student-classroom/class/12/task/45   #teacher-submissions/sub/88
// this only opens the section. the rest of the path goes to the page's own script: it is
// kept in window.routeTarget = { section, path: ["class", "12", ...] } (for scripts that load
// after this ran) and announced with a "route:path" event. a path a page doesn't understand
// (an old link) is ignored, so the section just shows.
function routeFromUrl() {
  let hash = "";
  try {
    hash = decodeURIComponent(location.hash.slice(1));
  } catch (e) {
    // a broken % escape in the URL: treated as no page
  }
  const parts = hash.split("/");
  const wanted = parts[0];
  routingFromUrl = true;
  const found = wanted !== "" && goToSection(wanted);
  if (!found) goToSection(roleHomeSection());
  routingFromUrl = false;
  if (!found && hash !== "") history.replaceState(null, "", `#${roleHomeSection()}`);
  const path = found ? parts.slice(1).filter(Boolean) : [];
  window.routeTarget = path.length ? { section: wanted, path } : null;
  if (window.routeTarget) document.dispatchEvent(new CustomEvent("route:path", { detail: window.routeTarget }));
}

window.addEventListener("hashchange", () => {
  routeFromUrl();
  window.scrollTo({ top: 0 });
});

if (nav) {
  nav.addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="#"]');
    if (!link) return;

    event.preventDefault();
    if (goToSection(link.getAttribute("href").slice(1))) {
      window.scrollTo({ top: 0 });
    }
  });
}

// in-page links like "See all tasks" and Settings in the user menu
document.addEventListener("click", (event) => {
  const shortcut = event.target.closest("[data-go]");
  if (!shortcut) return;
  event.preventDefault();
  document.querySelector("#user-menu")?.removeAttribute("open");
  if (goToSection(shortcut.dataset.go)) window.scrollTo({ top: 0 });
});

// close the user menu on outside click / Esc
const userMenu = document.querySelector("#user-menu");
if (userMenu) {
  document.addEventListener("click", (event) => {
    if (userMenu.open && !userMenu.contains(event.target)) {
      userMenu.removeAttribute("open");
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && userMenu.open) {
      userMenu.removeAttribute("open");
      userMenu.querySelector("summary")?.focus();
    }
  });
}

// next up status buttons use the normal transition
document.querySelector("#next-up-list")?.addEventListener("click", (event) => {
  const button = event.target.closest('[data-action="transition"]');
  if (button) transitionTask(button.dataset.id, button.dataset.nextStatus);
});

// "Turn in" / "Open in Classroom" on a classroom task: its class, in Classroom
document.addEventListener("click", (event) => {
  const button = event.target.closest('[data-action="open-class"]');
  if (!button || !goToSection("student-classroom")) return;
  window.showClassroomClass?.(button.dataset.classId);
  window.scrollTo({ top: 0 });
});

// work turned in from Classroom: the task's copy here moves to In review right away
// (the server has already done the same, see sync_class_tasks)
window.addEventListener("studyhub:class-task-submitted", (event) => {
  const key = `CTASK-${event.detail?.taskId}`;
  const task = state.records.find((record) => record.classroomAssignmentId === key);
  if (!task || (task.status !== "To do" && task.status !== "In progress")) return;
  state.records = state.records.map((record) =>
    record === task
      ? {
          ...record,
          status: "In review",
          workflowHistory: [
            ...(record.workflowHistory ?? []),
            {
              timestamp: new Date().toISOString(),
              previousStatus: record.status,
              nextStatus: "In review",
              actionLabel: "Turned in",
            },
          ],
        }
      : record,
  );
  render();
});

// start focus opens the timer
document.querySelector("#dash-start-focus")?.addEventListener("click", () => {
  const toggle = document.querySelector("#focus-toggle");
  if (toggle && toggle.getAttribute("aria-pressed") !== "true") toggle.click();
  window.scrollTo({ top: 0 });
});

setText(
  "#dash-date",
  new Date().toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }),
);

// profile (everyone edits their own account)

const profileUser = { ...(window.STUDYHUB_USER ?? {}) };

function setFormMessage(selector, text, isError = false) {
  const box = document.querySelector(selector);
  if (!box) return;
  box.textContent = text;
  box.hidden = !text;
  box.classList.toggle("is-error", isError);
}

async function postProfile(body) {
  const response = await fetch("api/profile.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  return response.json();
}

// highlight whatever field the server complained about
function markField(form, fieldName) {
  form.querySelectorAll("[aria-invalid]").forEach((field) => {
    field.removeAttribute("aria-invalid");
  });
  const field = fieldName && form.elements[fieldName];
  if (field) {
    field.setAttribute("aria-invalid", "true");
    field.focus();
  }
}

const detailsForm = document.querySelector("#profile-details-form");
if (detailsForm) {
  const emailInput = detailsForm.elements.email;
  const emailPasswordField = document.querySelector("#profile-email-password-field");

  const fillDetails = () => {
    detailsForm.elements.name.value = profileUser.name ?? "";
    emailInput.value = profileUser.username ?? "";
    detailsForm.elements.currentPassword.value = "";
    if (emailPasswordField) emailPasswordField.hidden = true;
  };
  fillDetails();
  setLabel("#profile-role", ROLES[profileUser.role]?.label ?? profileUser.role ?? "—");

  // only ask for the password if the email changed
  emailInput.addEventListener("input", () => {
    const changed =
      emailInput.value.trim().toLowerCase() !== String(profileUser.username ?? "");
    if (emailPasswordField) emailPasswordField.hidden = !changed;
  });

  detailsForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = detailsForm.querySelector('button[type="submit"]');
    const body = {
      action: "update_details",
      name: detailsForm.elements.name.value.trim(),
      email: emailInput.value.trim().toLowerCase(),
      currentPassword: detailsForm.elements.currentPassword.value,
    };
    if (!body.name) {
      markField(detailsForm, "name");
      return setFormMessage("#profile-details-message", "Enter your full name.", true);
    }

    button.disabled = true;
    try {
      const data = await postProfile(body);
      if (!data.ok) {
        markField(detailsForm, data.field);
        return setFormMessage("#profile-details-message", data.message, true);
      }
      markField(detailsForm, null);
      profileUser.name = data.name;
      profileUser.username = data.email;
      // update the name in the header too
      setLabel("#user-label", data.name);
      if (!document.querySelector("#user-initials.has-photo")) renderAvatar(document.querySelector("#user-initials"), data.name, "");
      setLabel("#admin-name", data.name);
      fillDetails();
      setFormMessage("#profile-details-message", data.message);
    } catch {
      setFormMessage("#profile-details-message", "Could not reach the server. Nothing was changed.", true);
    } finally {
      button.disabled = false;
    }
  });
}

const passwordForm = document.querySelector("#profile-password-form");
if (passwordForm) {
  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = passwordForm.querySelector('button[type="submit"]');
    const { currentPassword, newPassword, confirmPassword } = passwordForm.elements;

    if (!currentPassword.value) {
      markField(passwordForm, "currentPassword");
      return setFormMessage("#profile-password-message", "Enter your current password.", true);
    }
    if (newPassword.value.length < 8) {
      markField(passwordForm, "newPassword");
      return setFormMessage("#profile-password-message", "Your new password must be at least 8 characters.", true);
    }
    if (newPassword.value !== confirmPassword.value) {
      markField(passwordForm, "confirmPassword");
      return setFormMessage("#profile-password-message", "The new passwords don't match.", true);
    }

    button.disabled = true;
    try {
      const data = await postProfile({
        action: "change_password",
        currentPassword: currentPassword.value,
        newPassword: newPassword.value,
      });
      if (!data.ok) {
        markField(passwordForm, data.field);
        return setFormMessage("#profile-password-message", data.message, true);
      }
      markField(passwordForm, null);
      passwordForm.reset();
      profileUser.mustChangePassword = false;
      document.querySelector("#profile-password-note")?.classList.remove("is-required");
      setFormMessage("#profile-password-message", data.message);
    } catch {
      setFormMessage("#profile-password-message", "Could not reach the server. Nothing was changed.", true);
    } finally {
      button.disabled = false;
    }
  });
}

// after an admin reset they have to pick a new password, the server blocks everything else till then
function showPasswordChangeRequired() {
  if (!goToSection("profile")) return;
  const note = document.querySelector("#profile-password-note");
  if (note) {
    note.textContent =
      "An administrator reset your password. Enter the temporary password as your current password, then choose a new one to keep using StudyHub.";
    note.classList.add("is-required");
  }
  document.querySelector("#profile-current-password")?.focus();
}

if (profileUser.mustChangePassword) showPasswordChangeRequired();

// users (admin / super admin)
// server sends user.can (like ["edit","suspend"]) and we only show those. admin.php checks again anyway

const usersState = { search: "", role: "", status: "", page: 1, users: [], viewer: null };
const ACCOUNT_STATUS_LABELS = {
  active: "Active",
  pending: "Waiting for approval",
  suspended: "Suspended",
  banned: "Banned",
};

async function postAdmin(body) {
  const response = await fetch("api/admin.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify(body),
  });
  return response.json();
}

// "2026-11-26 11:05:35" (database time) -> "Nov 26, 2026"
function formatAccountDate(value, withTime = false) {
  if (!value) return "Never";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return "—";
  return withTime
    ? date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function renderUserRow(user) {
  const reason = user.statusReason ? ` title="${escapeHTML(user.statusReason)}"` : "";
  const canApprove = user.can.includes("approve");
  return `
    <tr data-user-id="${user.id}">
      <td>
        <div class="user-cell">
          ${avatarHTML(user.name, user.avatarUrl, "avatar avatar-sm")}
          <div>
            <strong>${escapeHTML(user.name)}</strong>${user.isMe ? ' <span class="you-tag">You</span>' : ""}
            <span class="user-email">${escapeHTML(user.email)}</span>
          </div>
        </div>
      </td>
      <td><span class="role-pill" data-role="${escapeHTML(user.role)}">${escapeHTML(user.roleLabel)}</span></td>
      <td><span class="account-status" data-status="${escapeHTML(user.status)}"${reason}>${escapeHTML(ACCOUNT_STATUS_LABELS[user.status] ?? user.status)}</span></td>
      <td class="nowrap">${escapeHTML(formatAccountDate(user.lastLogin, true))}</td>
      <td>
        <div class="task-actions row-actions">
          ${canApprove ? `<button type="button" class="primary-action" data-user-act="approve" data-id="${user.id}">Approve</button>` : ""}
          <button type="button" data-user-act="manage" data-id="${user.id}">${user.can.length ? "Manage" : "View"}</button>
        </div>
      </td>
    </tr>`;
}

async function loadUsers() {
  const body = document.querySelector("#users-table-body");
  if (!body) return;

  const [data, overview] = await Promise.all([
    postAdmin({
      action: "list_users",
      search: usersState.search,
      role: usersState.role,
      status: usersState.status,
      page: usersState.page,
    }),
    postAdmin({ action: "overview" }),
  ]);
  if (!data.ok) {
    setFormMessage("#users-message", data.message, true);
    return;
  }

  usersState.users = data.users;
  usersState.viewer = data.viewer;
  usersState.page = data.page;

  const fillUsers = () => { body.innerHTML = data.users.map(renderUserRow).join(""); }; window.motionFlip ? window.motionFlip(body, fillUsers) : fillUsers();
  refreshResetCount();
  document.querySelector("#users-empty").hidden = data.users.length > 0;
  setLabel("#users-count", `${data.total} account${data.total === 1 ? "" : "s"}`);
  document.querySelector("#users-create-btn").hidden = !data.viewer.canCreate;

  // "2 accounts waiting for approval" banner, hidden if already filtering by pending
  const pending = overview.ok ? overview.byStatus.pending ?? 0 : 0;
  const note = document.querySelector("#users-pending-note");
  note.hidden = pending === 0 || usersState.status === "pending";
  setLabel(
    "#users-pending-text",
    `${pending} account${pending === 1 ? " is" : "s are"} waiting for approval.`,
  );

  const pagination = document.querySelector("#users-pagination");
  pagination.innerHTML =
    data.pages > 1
      ? `<button type="button" data-users-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Previous</button>
         <span>Page ${data.page} of ${data.pages}</span>
         <button type="button" data-users-page="${data.page + 1}" ${data.page >= data.pages ? "disabled" : ""}>Next</button>`
      : "";
}

// forgot-password requests (api/password_reset.php makes them, admin.php answers them).
// own tab on the Users page so 50 of them don't bury the account list
const resetState = { search: "", page: 1, total: 0 };

// the number on the tab, the nav item and the Accounts banner
function showResetCount(total) {
  resetState.total = total;
  const label = total > 99 ? "99+" : String(total);
  for (const id of ["#nav-reset-count", "#reset-tab-count"]) {
    const el = document.querySelector(id);
    if (!el) continue;
    el.hidden = total === 0;
    el.textContent = label;
  }
  setLabel("#nav-reset-count-text", total ? `, ${total} password request${total === 1 ? "" : "s"} waiting` : "");
  const note = document.querySelector("#users-reset-note");
  if (note) note.hidden = total === 0;
  setLabel(
    "#users-reset-text",
    `${total} password reset request${total === 1 ? " is" : "s are"} waiting.`,
  );
}

async function refreshResetCount() {
  if (!document.querySelector("#nav-reset-count")) return;
  const data = await postAdmin({ action: "reset_requests", countOnly: true }).catch(() => null);
  if (data?.ok) showResetCount(data.total);
}

function setUsersTab(tab) {
  const resets = tab === "resets";
  document.querySelectorAll("[data-users-tab][role=tab]").forEach((button) => {
    button.setAttribute("aria-selected", String(button.dataset.usersTab === tab));
  });
  document.querySelector("#users-panel-accounts").hidden = resets;
  document.querySelector("#users-panel-resets").hidden = !resets;
  if (resets) loadResetRequests();
}

async function loadResetRequests() {
  const body = document.querySelector("#reset-requests-list");
  if (!body) return;
  const data = await postAdmin({ action: "reset_requests", search: resetState.search, page: resetState.page });
  if (!data.ok) {
    setFormMessage("#reset-requests-message", data.message, true);
    return;
  }
  resetState.page = data.page;
  setLabel("#reset-pickup-hours", String(data.pickupHours));
  if (!resetState.search) showResetCount(data.total);

  body.innerHTML = data.requests
    .map(
      (r) => `
      <tr data-request-id="${r.id}">
        <td class="reset-who">
          <span class="person"><strong>${escapeHTML(r.user.name)}</strong><span class="user-email">${escapeHTML(r.user.email)}</span></span>
          <span class="role-pill" data-role="${escapeHTML(r.user.role)}">${escapeHTML(r.user.roleLabel)}</span>
        </td>
        <td class="reset-when nowrap">
          ${logTime(r.requestedAt)}
          ${r.ip ? `<span class="reset-sub">from ${escapeHTML(r.ip)}</span>` : ""}
          ${r.replaces ? `<span class="reset-sub reset-flag">Asked again</span>` : ""}
        </td>
        <td class="reset-note">${r.note ? escapeHTML(r.note) : `<span class="muted-cell">No message</span>`}</td>
        <td class="reset-actions-cell">
          <div class="task-actions reset-actions">
            <button type="button" class="primary-action" data-reset-act="approve">Approve</button>
            <button type="button" data-reset-act="decline">Decline</button>
          </div>
          <form class="reset-decline" hidden>
            <label for="reset-reason-${r.id}">Reason (they see it when they check their code)</label>
            <input id="reset-reason-${r.id}" maxlength="255" placeholder="e.g. Couldn't confirm it was you" />
            <div class="task-actions">
              <button type="button" class="btn-danger" data-reset-act="confirm">Decline request</button>
              <button type="button" data-reset-act="cancel">Cancel</button>
            </div>
          </form>
        </td>
      </tr>`,
    )
    .join("");

  setLabel(
    "#reset-empty",
    resetState.search ? "No password requests match this search." : "No password requests are waiting.",
  );
  document.querySelector("#reset-empty").hidden = data.requests.length > 0;
  document.querySelector("#reset-pagination").innerHTML =
    data.pages > 1
      ? `<button type="button" data-reset-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Previous</button>
         <span>Page ${data.page} of ${data.pages}</span>
         <button type="button" data-reset-page="${data.page + 1}" ${data.page >= data.pages ? "disabled" : ""}>Next</button>`
      : "";
}

document.querySelector("#users")?.addEventListener("click", (event) => {
  const tab = event.target.closest("[data-users-tab]");
  if (tab) setUsersTab(tab.dataset.usersTab);
});

document.querySelector("#reset-pagination")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-reset-page]");
  if (!button) return;
  resetState.page = Number(button.dataset.resetPage);
  loadResetRequests();
});

const resetFilters = document.querySelector("#reset-filters");
if (resetFilters) {
  let resetSearchTimer = null;
  resetFilters.addEventListener("submit", (event) => event.preventDefault());
  resetFilters.addEventListener("input", () => {
    clearTimeout(resetSearchTimer);
    resetSearchTimer = setTimeout(() => {
      resetState.search = document.querySelector("#reset-search").value.trim();
      resetState.page = 1;
      loadResetRequests();
    }, 300);
  });
}

document.querySelector("#reset-requests-list")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-reset-act]");
  if (!button) return;
  const row = button.closest("tr");
  const form = row.querySelector(".reset-decline");
  const act = button.dataset.resetAct;

  if (act === "confirm") {
    form.requestSubmit();
    return;
  }
  if (act === "decline" || act === "cancel") {
    form.hidden = act === "cancel";
    row.querySelector(".reset-actions").hidden = act === "decline";
    if (act === "decline") form.querySelector("input").focus();
    else row.querySelector('[data-reset-act="decline"]').focus();
    return;
  }
  button.disabled = true;
  const data = await postAdmin({ action: "approve_reset", requestId: Number(row.dataset.requestId) });
  setFormMessage("#reset-requests-message", data.message ?? "Something went wrong.", !data.ok);
  await loadResetRequests();
  refreshResetCount();
});

document.querySelector("#reset-requests-list")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const row = event.target.closest("tr");
  const input = event.target.querySelector("input");
  const button = event.target.querySelector('[data-reset-act="confirm"]');
  button.disabled = true;
  const data = await postAdmin({
    action: "decline_reset",
    requestId: Number(row.dataset.requestId),
    reason: input.value,
  });
  button.disabled = false;
  setFormMessage("#reset-requests-message", data.message ?? "Something went wrong.", !data.ok);
  if (!data.ok && data.field === "reason") {
    input.focus();
    return;
  }
  await loadResetRequests();
  refreshResetCount();
});

// the bell's "X forgot their password" opens the requests tab
document.addEventListener("notification:open", (event) => {
  if (event.detail?.type === "reset_requested") setUsersTab("resets");
});

// badge on the Users nav item, kept fresh like the bell (once a minute while the tab is visible)
if (["admin", "super_admin"].includes(currentUser?.role)) {
  refreshResetCount();
  setInterval(() => {
    if (!document.hidden) refreshResetCount();
  }, 60000);
}

// refresh everything an account change could affect
async function refreshAfterUserChange() {
  await loadUsers();
  loadAdminOverview();
}

// manage dialog

const userDialog = document.querySelector("#user-dialog");
let dialogUserId = null;

function dialogSection(title, body, extraClass = "") {
  return `<section class="dialog-section ${extraClass}"><h4>${title}</h4>${body}</section>`;
}

function renderUserDialog(user) {
  setLabel("#user-dialog-title", user.name);
  setLabel(
    "#user-dialog-meta",
    `${user.email} · ${user.roleLabel} · ${ACCOUNT_STATUS_LABELS[user.status] ?? user.status}` +
      (user.statusReason ? ` (${user.statusReason})` : "") +
      ` · Joined ${formatAccountDate(user.createdAt)}`,
  );

  const can = new Set(user.can);
  const parts = [];

  // links to this person's history. security log is super admin only, and admins
  // only see student/teacher activity, so only show it where it exists
  const showActivity =
    currentUser?.role === "super_admin" || ["student", "teacher"].includes(user.role);
  parts.push(
    `<div class="dialog-links">
       ${showActivity ? `<button type="button" class="btn" data-open-log="activity">View activity</button>` : ""}
       ${currentUser?.role === "super_admin" ? `<button type="button" class="btn" data-open-log="security">View security log</button>` : ""}
     </div>`,
  );

  if (!can.size) {
    parts.push(`<p class="locked-note">${escapeHTML(user.lockedReason || "You can't change this account.")}</p>`);
  }

  if (can.has("view_content")) {
    parts.push(
      dialogSection(
        "Content",
        `<p class="section-note">See this person's tasks, classes and notes, and remove anything that breaks the rules.</p>
         <div class="task-actions"><button type="button" data-open-content>Review content</button></div>`,
      ),
    );
  }

  if (can.has("approve")) {
    parts.push(
      dialogSection(
        "Approval",
        `<p class="section-note">This teacher signed up and is waiting for approval.</p>
         <div class="task-actions"><button type="button" class="primary-action" data-dialog-act="approve">Approve account</button></div>`,
      ),
    );
  }

  if (can.has("edit")) {
    parts.push(
      dialogSection(
        "Details",
        `<div class="dialog-fields">
           <div><label for="dlg-name">Full name</label><input id="dlg-name" data-field="name" maxlength="100" value="${escapeHTML(user.name)}" /></div>
           <div><label for="dlg-email">Email</label><input id="dlg-email" data-field="email" type="email" maxlength="190" value="${escapeHTML(user.email)}" /></div>
         </div>
         <div class="task-actions"><button type="button" data-dialog-act="edit">Save details</button></div>`,
      ),
    );
  }

  if (can.has("suspend") || can.has("ban") || can.has("reactivate")) {
    const restrict = can.has("suspend") || can.has("ban");
    parts.push(
      dialogSection(
        "Account status",
        (restrict
          ? `<div><label for="dlg-status-reason">Reason (shown to the user)</label>
               <input id="dlg-status-reason" data-field="reason" maxlength="255" placeholder="e.g. Posting spam in class" /></div>`
          : "") +
          `<div class="task-actions">
             ${can.has("suspend") ? `<button type="button" data-dialog-act="suspend">Suspend</button>` : ""}
             ${can.has("ban") ? `<button type="button" class="btn-danger" data-dialog-act="ban">Ban</button>` : ""}
             ${can.has("reactivate") ? `<button type="button" class="primary-action" data-dialog-act="reactivate">Reactivate</button>` : ""}
           </div>
           <p class="section-note">Suspend is temporary; ban is for serious cases. Both sign the user out at once.</p>`,
      ),
    );
  }

  if (can.has("reset_password")) {
    parts.push(
      dialogSection(
        "Password",
        `<div><label for="dlg-reset-reason">Reason</label>
           <input id="dlg-reset-reason" data-field="reason" maxlength="255" placeholder="e.g. Forgot password, asked in person" /></div>
         <div class="task-actions"><button type="button" data-dialog-act="reset_password">Reset password</button></div>
         <p class="section-note">Creates a temporary password. They are signed out and must choose a new one when they next sign in.</p>`,
      ),
    );
  }

  if (can.has("change_role")) {
    const options = (usersState.viewer?.assignableRoles ?? [])
      .map(
        (role) =>
          `<option value="${escapeHTML(role.value)}" ${role.value === user.role ? "selected" : ""}>${escapeHTML(role.label)}</option>`,
      )
      .join("");
    parts.push(
      dialogSection(
        "Role",
        `<div class="dialog-fields">
           <div><label for="dlg-role">Role</label><select id="dlg-role" data-field="role">${options}</select></div>
           <div><label for="dlg-role-reason">Note (optional)</label><input id="dlg-role-reason" data-field="reason" maxlength="200" /></div>
         </div>
         <div class="task-actions"><button type="button" data-dialog-act="change_role">Change role</button></div>`,
      ),
    );
  }

  if (can.has("delete")) {
    parts.push(
      dialogSection(
        "Delete account",
        `<p class="section-note">Permanently deletes this account and all of its tasks, classes and notes. The logs are kept. This can't be undone.</p>
         <div class="dialog-fields">
           <div><label for="dlg-delete-reason">Reason</label><input id="dlg-delete-reason" data-field="reason" maxlength="255" /></div>
           <div><label for="dlg-delete-confirm">Type <strong>${escapeHTML(user.email)}</strong> to confirm</label>
             <input id="dlg-delete-confirm" data-field="confirmEmail" autocomplete="off" spellcheck="false" /></div>
         </div>
         <div class="task-actions"><button type="button" class="btn-danger" data-dialog-act="delete">Delete account</button></div>`,
        "danger-zone",
      ),
    );
  }

  document.querySelector("#user-dialog-content").innerHTML = parts.join("");
}

function openUserDialog(id) {
  const user = usersState.users.find((u) => u.id === id);
  if (!user || !userDialog) return;
  dialogUserId = id;
  setFormMessage("#user-dialog-message", "");
  renderUserDialog(user);
  if (!userDialog.open) userDialog.showModal();
}

// show the temp password once w/ a copy button
function secretBox(password) {
  return `<div class="secret-box">
      <code id="secret-value">${escapeHTML(password)}</code>
      <button type="button" data-copy-secret>Copy</button>
    </div>`;
}

document.addEventListener("click", async (event) => {
  const copy = event.target.closest("[data-copy-secret]");
  if (copy) {
    const value = copy.parentElement.querySelector("code")?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(value);
      copy.textContent = "Copied";
    } catch {
      window.getSelection()?.selectAllChildren(copy.parentElement.querySelector("code"));
      copy.textContent = "Press Ctrl+C";
    }
    return;
  }

  // dialog close buttons
  const close = event.target.closest("[data-close-dialog]");
  if (close) close.closest("dialog")?.close();
});

// click the backdrop to close
document.querySelectorAll(".admin-dialog").forEach((dialog) => {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
});

async function runUserAction(id, act, section) {
  const field = (name) => section?.querySelector(`[data-field="${name}"]`)?.value ?? "";
  const requests = {
    approve: { action: "approve" },
    edit: { action: "edit_user", name: field("name").trim(), email: field("email").trim() },
    suspend: { action: "set_status", status: "suspended", reason: field("reason") },
    ban: { action: "set_status", status: "banned", reason: field("reason") },
    reactivate: { action: "set_status", status: "active" },
    reset_password: { action: "reset_password", reason: field("reason") },
    change_role: { action: "change_role", role: field("role"), reason: field("reason") },
    delete: { action: "delete_user", reason: field("reason"), confirmEmail: field("confirmEmail") },
  };
  const body = requests[act];
  if (!body) return null;
  return postAdmin({ ...body, id });
}

document.querySelector("#user-dialog-content")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-dialog-act]");
  if (!button || dialogUserId === null) return;
  const act = button.dataset.dialogAct;
  const section = button.closest(".dialog-section");

  button.disabled = true;
  try {
    const data = await runUserAction(dialogUserId, act, section);
    if (!data?.ok) {
      setFormMessage("#user-dialog-message", data?.message ?? "Something went wrong.", true);
      if (data?.field) section?.querySelector(`[data-field="${data.field}"]`)?.focus();
      return;
    }

    if (act === "delete") {
      userDialog.close();
      setFormMessage("#users-message", data.message);
      await refreshAfterUserChange();
      return;
    }

    await refreshAfterUserChange();
    const fresh = usersState.users.find((u) => u.id === dialogUserId);
    if (fresh) renderUserDialog(fresh);
    setFormMessage("#user-dialog-message", data.message);

    // temp password goes right under the message
    if (data.temporaryPassword) {
      document
        .querySelector("#user-dialog-message")
        .insertAdjacentHTML("afterend", `<div id="user-dialog-secret">${secretBox(data.temporaryPassword)}</div>`);
    }
  } catch {
    setFormMessage("#user-dialog-message", "Could not reach the server. Nothing was changed.", true);
  } finally {
    button.disabled = false;
  }
});

// clear the temp password when the dialog closes
userDialog?.addEventListener("close", () => {
  document.querySelector("#user-dialog-secret")?.remove();
  dialogUserId = null;
});

// table: approve, manage, paging

document.querySelector("#users-table-body")?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-user-act]");
  if (!button) return;
  const id = Number(button.dataset.id);

  if (button.dataset.userAct === "manage") {
    openUserDialog(id);
    return;
  }
  if (button.dataset.userAct === "approve") {
    button.disabled = true;
    const data = await runUserAction(id, "approve");
    setFormMessage("#users-message", data?.message ?? "Something went wrong.", !data?.ok);
    await refreshAfterUserChange();
  }
});

document.querySelector("#users-pagination")?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-users-page]");
  if (!button) return;
  usersState.page = Number(button.dataset.usersPage);
  loadUsers();
});

// filters

const usersFilters = document.querySelector("#users-filters");
if (usersFilters) {
  let searchTimer = null;
  usersFilters.addEventListener("submit", (event) => event.preventDefault());
  usersFilters.addEventListener("input", (event) => {
    if (event.target.name !== "search") return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      usersState.search = event.target.value.trim();
      usersState.page = 1;
      loadUsers();
    }, 250);
  });
  usersFilters.addEventListener("change", (event) => {
    if (event.target.name === "role" || event.target.name === "status") {
      usersState[event.target.name] = event.target.value;
      usersState.page = 1;
      loadUsers();
    }
  });
}

function showPendingUsers() {
  usersState.status = "pending";
  usersState.page = 1;
  const select = document.querySelector("#users-status");
  if (select) select.value = "pending";
  if (!goToSection("users")) return;
}

document.querySelector("#users-show-pending")?.addEventListener("click", () => {
  showPendingUsers(); // section:shown reloads the list
});
document.querySelector("#admin-review-pending")?.addEventListener("click", (event) => {
  event.preventDefault();
  showPendingUsers(); // section:shown loads the list
});

document.addEventListener("section:shown", (event) => {
  if (event.detail === "users") loadUsers();
});

// create account (super admin)

const createDialog = document.querySelector("#user-create-dialog");
const createForm = document.querySelector("#user-create-form");

document.querySelector("#users-create-btn")?.addEventListener("click", () => {
  if (!createDialog || !createForm) return;
  createForm.reset();
  createForm.hidden = false;
  document.querySelector("#user-create-result").hidden = true;
  setFormMessage("#user-create-message", "");
  createForm.elements.role.innerHTML = (usersState.viewer?.assignableRoles ?? [])
    .map((role) => `<option value="${escapeHTML(role.value)}">${escapeHTML(role.label)}</option>`)
    .join("");
  createDialog.showModal();
});

createForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = createForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = await postAdmin({
      action: "create_user",
      name: createForm.elements.name.value.trim(),
      email: createForm.elements.email.value.trim(),
      role: createForm.elements.role.value,
    });
    if (!data.ok) {
      setFormMessage("#user-create-message", data.message, true);
      if (data.field) createForm.elements[data.field]?.focus();
      return;
    }
    createForm.hidden = true;
    setFormMessage("#user-create-message", data.message);
    const result = document.querySelector("#user-create-result");
    result.innerHTML = secretBox(data.temporaryPassword);
    result.hidden = false;
    await refreshAfterUserChange();
  } catch {
    setFormMessage("#user-create-message", "Could not reach the server. Nothing was changed.", true);
  } finally {
    button.disabled = false;
  }
});

// same for the create dialog
createDialog?.addEventListener("close", () => {
  const result = document.querySelector("#user-create-result");
  if (result) result.innerHTML = "";
});

// dashboard announcements (all roles). text only + escaped, important/newest first.
// dismissing saves the version, so if it gets edited it shows up again

const DISMISSED_KEY = `studyhub-dismissed-announcements-${currentUser?.id ?? "guest"}`;

function readDismissed() {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function renderAnnouncements() {
  const dismissed = readDismissed();
  const visible = (window.STUDYHUB_ANNOUNCEMENTS ?? []).filter(
    (a) => dismissed[a.id] !== a.version,
  );
  const html = visible
    .map(
      (a) => `<div class="announcement" data-importance="${a.importance === "important" ? "important" : "info"}" role="note">
        <svg class="icon" aria-hidden="true"><use href="#${a.importance === "important" ? "i-alert" : "i-megaphone"}" /></svg>
        <div class="announcement-text">
          <strong>${a.importance === "important" ? '<span class="sr-only">Important: </span>' : ""}${escapeHTML(a.title)}</strong>
          <p>${escapeHTML(a.body)}</p>
        </div>
        <button type="button" class="announcement-dismiss" data-dismiss-announcement="${a.id}" aria-label="Dismiss announcement: ${escapeHTML(a.title)}">
          <svg class="icon" aria-hidden="true"><use href="#i-x" /></svg>
        </button>
      </div>`,
    )
    .join("");
  document.querySelectorAll(".announcements").forEach((box) => {
    box.innerHTML = html;
  });
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-dismiss-announcement]");
  if (!button) return;
  const id = Number(button.dataset.dismissAnnouncement);
  const announcement = (window.STUDYHUB_ANNOUNCEMENTS ?? []).find((a) => a.id === id);
  if (!announcement) return;
  const dismissed = readDismissed();
  dismissed[id] = announcement.version;
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed));
  } catch {
    /* storage blocked, just hides for now */
  }
  renderAnnouncements();
});

renderAnnouncements();

// admin settings: announcements, signups, backup (last two are super admin only)

const annForm = document.querySelector("#ann-form");
let annItems = [];
let annConfirmDelete = null;

const ANN_STATE_LABELS = { live: "Live", scheduled: "Scheduled", ended: "Ended" };
const ANN_AUDIENCE_LABELS = { all: "Everyone", student: "Students", teacher: "Teachers" };

// "2026-12-01 08:00:00" -> "2026-12-01T08:00" for <input type="datetime-local">
const toLocalInput = (value) => (value ? String(value).replace(" ", "T").slice(0, 16) : "");

function renderAnnouncementList() {
  const list = document.querySelector("#ann-list");
  if (!list) return;
  if (!annItems.length) {
    list.innerHTML = `<li class="content-empty">No announcements yet. Post one when everyone needs to know something, like a holiday or a changed deadline.</li>`;
    return;
  }
  list.innerHTML = annItems
    .map((a) => {
      const window_ = [
        a.startsAt ? `from ${formatAccountDate(a.startsAt, true)}` : "",
        a.endsAt ? `until ${formatAccountDate(a.endsAt, true)}` : "",
      ]
        .filter(Boolean)
        .join(" ");
      const meta = [ANN_AUDIENCE_LABELS[a.audience], a.importance === "important" ? "Important" : "", window_, `by ${a.author}`]
        .filter(Boolean)
        .join(" · ");
      const confirming = annConfirmDelete === a.id;
      return `<li class="content-item">
        <div class="content-main">
          <strong>${escapeHTML(a.title)} <span class="ann-state" data-state="${escapeHTML(a.state)}">${escapeHTML(ANN_STATE_LABELS[a.state] ?? a.state)}</span></strong>
          <span class="content-meta">${escapeHTML(meta)}</span>
          <p class="content-body">${escapeHTML(a.body)}</p>
        </div>
        <div class="task-actions">
          <button type="button" data-ann-edit="${a.id}">Edit</button>
          <button type="button" class="${confirming ? "btn-danger" : ""}" data-ann-delete="${a.id}">${confirming ? "Confirm delete" : "Delete"}</button>
        </div>
      </li>`;
    })
    .join("");
}

async function loadAnnouncementsAdmin() {
  const data = await postAdmin({ action: "list_announcements" });
  if (!data.ok) return setFormMessage("#ann-message", data.message, true);
  annItems = data.announcements;
  renderAnnouncementList();
}

function openAnnouncementForm(item = null) {
  if (!annForm) return;
  annForm.reset();
  annForm.elements.id.value = item?.id ?? "";
  annForm.elements.title.value = item?.title ?? "";
  annForm.elements.body.value = item?.body ?? "";
  annForm.elements.audience.value = item?.audience ?? "all";
  annForm.elements.importance.value = item?.importance ?? "info";
  annForm.elements.startsAt.value = toLocalInput(item?.startsAt);
  annForm.elements.endsAt.value = toLocalInput(item?.endsAt);
  annForm.hidden = false;
  setFormMessage("#ann-message", "");
  annForm.elements.title.focus();
}

document.querySelector("#ann-new")?.addEventListener("click", () => openAnnouncementForm());
document.querySelector("#ann-cancel")?.addEventListener("click", () => {
  annForm.hidden = true;
});

annForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const f = annForm.elements;
  const button = annForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const data = await postAdmin({
      action: "save_announcement",
      id: Number(f.id.value) || 0,
      title: f.title.value.trim(),
      body: f.body.value.trim(),
      audience: f.audience.value,
      importance: f.importance.value,
      startsAt: f.startsAt.value,
      endsAt: f.endsAt.value,
    });
    if (!data.ok) {
      setFormMessage("#ann-message", data.message, true);
      if (data.field) f[data.field]?.focus();
      return;
    }
    annForm.hidden = true;
    setFormMessage("#ann-message", data.message);
    await loadAnnouncementsAdmin();
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#ann-list")?.addEventListener("click", async (event) => {
  const edit = event.target.closest("[data-ann-edit]");
  if (edit) {
    openAnnouncementForm(annItems.find((a) => a.id === Number(edit.dataset.annEdit)));
    return;
  }
  const del = event.target.closest("[data-ann-delete]");
  if (!del) return;
  const id = Number(del.dataset.annDelete);
  if (annConfirmDelete !== id) {
    // click once to arm, again to delete
    annConfirmDelete = id;
    renderAnnouncementList();
    document.querySelector(`[data-ann-delete="${id}"]`)?.focus();
    return;
  }
  annConfirmDelete = null;
  const data = await postAdmin({ action: "delete_announcement", id });
  setFormMessage("#ann-message", data.message, !data.ok);
  await loadAnnouncementsAdmin();
});

const signupForm = document.querySelector("#signup-settings-form");

async function loadGlobalSettings() {
  const data = await postAdmin({ action: "get_settings" });
  if (!data.ok || !signupForm) return;
  signupForm.elements.allowSignups.checked = data.settings.allowSignups;
  signupForm.elements.allowTeacherSignups.checked = data.settings.allowTeacherSignups;
}

signupForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = await postAdmin({
    action: "save_settings",
    allowSignups: signupForm.elements.allowSignups.checked,
    allowTeacherSignups: signupForm.elements.allowTeacherSignups.checked,
  });
  setFormMessage("#signup-settings-message", data.message, !data.ok);
});

if (document.querySelector("#admin-settings")) {
  const isSuper = currentUser?.role === "super_admin";
  document.querySelector("#signup-settings").hidden = !isSuper;
  document.querySelector("#backup-settings").hidden = !isSuper;
  document.addEventListener("section:shown", (event) => {
    if (event.detail !== "admin-settings") return;
    loadAnnouncementsAdmin();
    if (isSuper) loadGlobalSettings();
  });
}

// moderation: view + remove w/ a reason, no editing. server checks rank + ownership,
// logs the viewing and tells the owner about removals

const contentDialog = document.querySelector("#content-dialog");
const contentState = { userId: 0, canDelete: false, tab: "tasks", data: null, confirming: null };

function contentItemHTML(kind, item) {
  const confirming = contentState.confirming === `${kind}:${item.id}`;
  let title = "";
  let meta = "";
  let body = "";
  if (kind === "tasks") {
    title = item.title;
    meta = [item.subject, item.status, item.priority + " priority", item.dueDate ? `Due ${item.dueDate}` : ""]
      .filter(Boolean)
      .join(" · ");
    body = item.description;
  } else if (kind === "classes") {
    title = item.title;
    meta = [`${item.day} ${item.time}`, item.courseCode, item.instructor].filter(Boolean).join(" · ");
  } else {
    title = item.title;
    meta = item.remark ? `Reminder: ${item.remark}` : "";
    body = item.body;
  }

  const action = !contentState.canDelete
    ? ""
    : confirming
      ? `<div class="content-confirm">
           <label for="content-reason">Reason (the owner will see it)</label>
           <input id="content-reason" data-content-reason maxlength="255" placeholder="e.g. Offensive language" />
           <div class="task-actions">
             <button type="button" data-content-cancel>Cancel</button>
             <button type="button" class="btn-danger" data-content-remove="${kind}:${item.id}">Remove</button>
           </div>
         </div>`
      : `<button type="button" class="content-remove-btn" data-content-ask="${kind}:${item.id}">Remove</button>`;

  return `<li class="content-item${confirming ? " is-confirming" : ""}">
      <div class="content-main">
        <strong>${escapeHTML(title)}</strong>
        ${meta ? `<span class="content-meta">${escapeHTML(meta)}</span>` : ""}
        ${body ? `<p class="content-body">${escapeHTML(body)}</p>` : ""}
      </div>
      ${action}
    </li>`;
}

function renderContentList() {
  const data = contentState.data;
  if (!data) return;
  ["tasks", "classes", "notes"].forEach((kind) => {
    const count = contentDialog.querySelector(`[data-count="${kind}"]`);
    if (count) count.textContent = `(${data[kind].length})`;
  });
  contentDialog.querySelectorAll("[data-content-tab]").forEach((tab) => {
    tab.setAttribute("aria-selected", String(tab.dataset.contentTab === contentState.tab));
  });
  const items = data[contentState.tab];
  const empty = { tasks: "No tasks.", classes: "No classes.", notes: "No notes." }[contentState.tab];
  document.querySelector("#content-list").innerHTML = items.length
    ? items.map((item) => contentItemHTML(contentState.tab, item)).join("")
    : `<li class="content-empty">${empty}</li>`;
  contentDialog.querySelector("[data-content-reason]")?.focus();
}

async function openContentDialog(user) {
  if (!contentDialog) return;
  contentState.userId = user.id;
  contentState.canDelete = user.can.includes("delete_content");
  contentState.tab = "tasks";
  contentState.confirming = null;
  contentState.data = null;
  setLabel("#content-dialog-title", `${user.name}'s content`);
  setFormMessage("#content-dialog-message", "Loading…");
  document.querySelector("#content-list").innerHTML = "";
  contentDialog.showModal();

  const data = await postAdmin({ action: "user_content", id: user.id });
  if (!data.ok) {
    setFormMessage("#content-dialog-message", data.message, true);
    return;
  }
  setFormMessage("#content-dialog-message", "");
  contentState.data = data;
  renderContentList();
}

contentDialog?.addEventListener("click", async (event) => {
  const tab = event.target.closest("[data-content-tab]");
  if (tab) {
    contentState.tab = tab.dataset.contentTab;
    contentState.confirming = null;
    renderContentList();
    return;
  }
  const ask = event.target.closest("[data-content-ask]");
  if (ask) {
    contentState.confirming = ask.dataset.contentAsk;
    setFormMessage("#content-dialog-message", "");
    renderContentList();
    return;
  }
  if (event.target.closest("[data-content-cancel]")) {
    contentState.confirming = null;
    renderContentList();
    return;
  }
  const remove = event.target.closest("[data-content-remove]");
  if (!remove) return;

  const [kind, rawId] = remove.dataset.contentRemove.split(":");
  const itemId = Number(rawId);
  const reason = contentDialog.querySelector("[data-content-reason]")?.value ?? "";
  remove.disabled = true;
  const data = await postAdmin({
    action: "delete_content",
    id: contentState.userId,
    type: { tasks: "task", classes: "class", notes: "note" }[kind],
    itemId,
    reason,
  });
  if (!data.ok) {
    remove.disabled = false;
    setFormMessage("#content-dialog-message", data.message, true);
    contentDialog.querySelector("[data-content-reason]")?.focus();
    return;
  }
  // remove it locally, refetching would log another "viewed"
  contentState.data[kind] = contentState.data[kind].filter((item) => item.id !== itemId);
  contentState.confirming = null;
  renderContentList();
  setFormMessage("#content-dialog-message", data.message);
  loadAdminReports();
});

// manage dialog -> review content
document.querySelector("#user-dialog-content")?.addEventListener("click", (event) => {
  if (!event.target.closest("[data-open-content]")) return;
  const user = usersState.users.find((u) => u.id === dialogUserId);
  userDialog.close();
  if (user) openContentDialog(user);
});

// logs. activity = what people did, security = sign-ins + account changes (super admin only)

const isSuperAdmin = currentUser?.role === "super_admin";
const logsState = { tab: "activity", search: "", type: "", period: "7", page: 1, userId: 0, userName: "" };

const ACTIVITY_LABELS = {
  CREATE: "Created",
  UPDATE: "Edited",
  DELETE: "Deleted",
  STATUS_CHANGE: "Changed status",
  ARCHIVE: "Archived",
  IMPORT: "Imported a backup",
  RESET: "Reset their data",
  MODERATION_DELETE: "Removed by an admin",
  // class work: plain past-tense words, same as the ones above
  GRADE: "Graded",
  GRADING: "Changed grading rules",
  AUTO_CLOSE: "Closed deadline",
  ASSIGN_TEACHER: "Moved class",
  SUBMIT: "Turned in",
  EXCUSE: "Excused work",
  UNEXCUSE: "Removed an excuse",
  JOIN_REQUEST: "Asked to join",
  JOIN_APPROVED: "Approved a join request",
  JOIN_DECLINED: "Declined a join request",
  STUDENT_REMOVED: "Removed a student",
};
// announcement/settings events get added to SECURITY_LABELS further down
const SECURITY_LABELS = {
  LOGIN: "Signed in",
  LOGOUT: "Signed out",
  SIGNUP: "Signed up",
  LOGIN_FAILED: "Failed sign-in",
  LOGIN_BLOCKED: "Blocked sign-in",
  LOGIN_LOCKED: "Locked out",
  SESSION_ENDED: "Signed out automatically",
  PERMISSION_DENIED: "Refused action",
  NAME_CHANGED: "Changed name",
  EMAIL_CHANGED: "Changed email",
  PASSWORD_CHANGED: "Changed password",
  PHOTO_CHANGED: "Changed profile photo",
  PHOTO_REMOVED: "Removed profile photo",
  PASSWORD_CHECK_FAILED: "Wrong current password",
  PASSWORD_RESET: "Password reset",
  USER_APPROVED: "Account approved",
  STATUS_CHANGE: "Status changed",
  ROLE_CHANGE: "Role changed",
  USER_EDITED: "Account edited",
  USER_CREATED: "Account created",
  USER_DELETED: "Account deleted",
  CONTENT_VIEWED: "Content reviewed",
  CONTENT_DELETED: "Content removed",
  ANNOUNCEMENT_SAVED: "Announcement saved",
  ANNOUNCEMENT_DELETED: "Announcement removed",
  SETTINGS_CHANGED: "Settings changed",
  BACKUP_DOWNLOADED: "Backup downloaded",
  GRADE_CORRECTED: "Grade corrected",
  RESET_REQUESTED: "Asked for a password reset",
  RESET_APPROVED: "Password reset approved",
  RESET_DECLINED: "Password reset declined",
  RESET_COMPLETED: "Password reset finished",
};
// sus events get a warning tint (still with the text label)
const ALERT_EVENTS = new Set([
  "LOGIN_FAILED",
  "LOGIN_BLOCKED",
  "LOGIN_LOCKED",
  "PERMISSION_DENIED",
  "PASSWORD_CHECK_FAILED",
]);

function personCell(person) {
  // the deadline check acts on its own: shown as the system, not as a person
  if (person?.system) {
    return `<span class="person"><strong>${escapeHTML(person.name)}</strong><span class="user-email">${escapeHTML(person.email)}</span></span>`;
  }
  if (!person) return `<span class="muted-cell">Not signed in</span>`;
  return `<span class="person"><strong>${escapeHTML(person.name)}</strong>${
    person.email ? `<span class="user-email">${escapeHTML(person.email)}</span>` : ""
  }</span>`;
}

function logTime(value) {
  const date = new Date(String(value).replace(" ", "T"));
  return `<time datetime="${escapeHTML(value)}" title="${escapeHTML(date.toLocaleString())}">${escapeHTML(
    date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }),
  )}</time>`;
}

// what kind of thing a log entry is about, in plain words
const LOG_ITEM_KINDS = {
  task: "Task",
  classroom_task: "Class task",
  classroom: "Class",
  classroom_post: "Class post",
  classroom_submission: "Submission",
  file: "File",
  app: "All data",
};

function logItemKind(type) {
  const key = String(type ?? "").trim();
  if (!key) return "All data";
  return LOG_ITEM_KINDS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");
}

// the item's name with its kind underneath; the internal id (TASK-41) only as a tooltip.
// items deleted since have no name, so they show just their kind
function logItemCell(type, name, id) {
  const kind = logItemKind(type);
  const tip = id ? ` title="${escapeHTML(id)}"` : "";
  if (!name) return `<span${tip}>${escapeHTML(kind)}</span>`;
  return `<span class="person"${tip}><strong>${escapeHTML(name)}</strong><span class="user-email">${escapeHTML(kind)}</span></span>`;
}

function renderLogRows(rows) {
  const head = document.querySelector("#logs-head");
  const body = document.querySelector("#logs-body");
  if (logsState.tab === "activity") {
    head.innerHTML = "<tr><th>When</th><th>Who</th><th>Action</th><th>Item</th><th>Details</th></tr>";
    body.innerHTML = rows
      .map(
        (r) => `<tr>
          <td class="nowrap">${logTime(r.time)}</td>
          <td>${personCell(r.user)}</td>
          <td class="nowrap">${escapeHTML(ACTIVITY_LABELS[r.type] ?? r.type)}</td>
          <td>${logItemCell(r.targetType ?? String(r.target ?? "").split(" ")[0], r.targetName, String(r.target ?? "").split(" ")[1])}</td>
          <td class="log-details">${escapeHTML(r.details ?? "")}</td>
        </tr>`,
      )
      .join("");
  } else {
    // IP goes under the time, 6 columns don't fit next to the sidebar
    head.innerHTML = "<tr><th>When</th><th>Event</th><th>By</th><th>Account</th><th>Details</th></tr>";
    body.innerHTML = rows
      .map(
        (r) => `<tr>
          <td class="nowrap">${logTime(r.time)}${r.ip ? `<span class="log-ip" title="IP address">${escapeHTML(r.ip)}</span>` : ""}</td>
          <td><span class="log-event" data-tone="${ALERT_EVENTS.has(r.type) ? "alert" : "neutral"}">${escapeHTML(SECURITY_LABELS[r.type] ?? r.type)}</span></td>
          <td>${personCell(r.actor)}</td>
          <td>${personCell(r.target)}</td>
          <td class="log-details">${escapeHTML(r.details ?? "")}</td>
        </tr>`,
      )
      .join("");
  }
}

async function loadLogs() {
  if (!document.querySelector("#logs-body")) return;
  const data = await postAdmin({
    action: logsState.tab === "activity" ? "activity_log" : "security_log",
    search: logsState.search,
    type: logsState.type,
    period: logsState.period,
    userId: logsState.userId,
    page: logsState.page,
  });
  const message = document.querySelector("#logs-message");
  if (!data.ok) {
    message.textContent = data.message;
    message.hidden = false;
    return;
  }
  message.hidden = true;
  logsState.page = data.page;

  renderLogRows(data.rows);
  document.querySelector("#logs-empty").hidden = data.rows.length > 0;
  setLabel("#logs-count", `${data.total} entr${data.total === 1 ? "y" : "ies"}`);

  // type filter, only types that actually show up
  const labels = logsState.tab === "activity" ? ACTIVITY_LABELS : SECURITY_LABELS;
  document.querySelector("#logs-type").innerHTML =
    `<option value="">All types</option>` +
    data.types
      .map(
        (t) =>
          `<option value="${escapeHTML(t)}" ${t === logsState.type ? "selected" : ""}>${escapeHTML(labels[t] ?? t)}</option>`,
      )
      .join("");

  document.querySelector("#logs-pagination").innerHTML =
    data.pages > 1
      ? `<button type="button" data-logs-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Previous</button>
         <span>Page ${data.page} of ${data.pages}</span>
         <button type="button" data-logs-page="${data.page + 1}" ${data.page >= data.pages ? "disabled" : ""}>Next</button>`
      : "";
}

function setLogTab(tab) {
  logsState.tab = tab === "security" && isSuperAdmin ? "security" : "activity";
  logsState.type = "";
  logsState.page = 1;
  document.querySelectorAll("[data-log-tab]").forEach((button) => {
    button.setAttribute("aria-selected", String(button.dataset.logTab === logsState.tab));
  });
  setLabel(
    "#logs-scope-note",
    logsState.tab === "security"
      ? "Sign-ins, failed sign-ins and every change to an account. Only Super Admins can see this log."
      : isSuperAdmin
        ? "What everyone did with their tasks, classes and notes."
        : "What students, teachers and admins did with their tasks, classes and notes, including class moves and deletes.",
  );
  setLabel("#logs-caption", logsState.tab === "security" ? "Security log" : "Activity log");
}

function setLogUser(id, name) {
  logsState.userId = id || 0;
  logsState.userName = name || "";
  logsState.page = 1;
  document.querySelector("#logs-user-filter").hidden = !logsState.userId;
  setLabel("#logs-user-name", logsState.userName);
}

// open logs on a tab, optionally for one person
function openLogs(tab, userId = 0, userName = "") {
  setLogTab(tab);
  setLogUser(userId, userName);
  if (userId) {
    // no 7 day limit when looking at one person
    logsState.period = "";
    const period = document.querySelector("#logs-period");
    if (period) period.value = "";
  }
  goToSection("logs"); // fires section:shown -> loadLogs()
}

if (document.querySelector("#logs")) {
  document.querySelector("#logs-tab-security").hidden = !isSuperAdmin;
  // one tab is not a choice: admins only have the activity log, so the tab row is dropped
  const logTabRow = document.querySelector("#logs .log-tabs");
  if (logTabRow) logTabRow.hidden = !isSuperAdmin;
  setLogTab("activity");

  // scoped: the content dialog and classroom tabs reuse the .log-tabs look
  document.querySelector("#logs .log-tabs")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-log-tab]");
    if (!button) return;
    setLogTab(button.dataset.logTab);
    loadLogs();
  });

  const logsFilters = document.querySelector("#logs-filters");
  let logsSearchTimer = null;
  logsFilters.addEventListener("submit", (event) => event.preventDefault());
  logsFilters.addEventListener("input", (event) => {
    if (event.target.name !== "search") return;
    clearTimeout(logsSearchTimer);
    logsSearchTimer = setTimeout(() => {
      logsState.search = event.target.value.trim();
      logsState.page = 1;
      loadLogs();
    }, 250);
  });
  logsFilters.addEventListener("change", (event) => {
    if (event.target.name === "type" || event.target.name === "period") {
      logsState[event.target.name] = event.target.value;
      logsState.page = 1;
      loadLogs();
    }
  });

  document.querySelector("#logs-clear-user")?.addEventListener("click", () => {
    setLogUser(0, "");
    loadLogs();
  });
  document.querySelector("#logs-pagination")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-logs-page]");
    if (!button) return;
    logsState.page = Number(button.dataset.logsPage);
    loadLogs();
  });
  document.querySelector("#report-open-security")?.addEventListener("click", (event) => {
    event.preventDefault();
    openLogs("security");
  });

  // manage dialog -> their history
  document.querySelector("#user-dialog")?.addEventListener("click", (event) => {
    const link = event.target.closest("[data-open-log]");
    if (!link) return;
    const user = usersState.users.find((u) => u.id === dialogUserId);
    userDialog.close();
    if (user) openLogs(link.dataset.openLog, user.id, user.name);
  });

  document.addEventListener("section:shown", (event) => {
    if (event.detail === "logs") loadLogs();
  });
}

const archivesDialog = document.querySelector("#archives-dialog");
const openArchivesButton = document.querySelector("#open-archives");

if (archivesDialog && openArchivesButton) {
  const closeArchives = () => {
    if (typeof archivesDialog.close === "function") archivesDialog.close();
    else archivesDialog.removeAttribute("open");
  };

  openArchivesButton.addEventListener("click", () => {
    if (archivesDialog.hasAttribute("open")) return;
    // reset leftover state from last time
    archiveDeleteId = null;
    setArchiveStatus("");
    renderArchives();

    if (typeof archivesDialog.showModal === "function")
      archivesDialog.showModal();
    else archivesDialog.setAttribute("open", "");
  });

  document
    .querySelector("#close-archives")
    ?.addEventListener("click", closeArchives);

  // backdrop clicks hit the <dialog> itself, not what's inside
  archivesDialog.addEventListener("click", (event) => {
    if (event.target === archivesDialog) closeArchives();
  });
}

const focusToggle = document.querySelector("#focus-toggle");

if (focusToggle) {
  focusToggle.addEventListener("click", () => {
    const isPressed = focusToggle.getAttribute("aria-pressed") === "true";
    const nextPressed = !isPressed;
    focusToggle.setAttribute("aria-pressed", String(nextPressed));
    // only the label: the button also holds an icon
    const label = focusToggle.querySelector(".btn-label") ?? focusToggle;
    label.textContent = nextPressed ? "Exit focus" : "Focus mode";
    document.body.classList.toggle("focus-mode", nextPressed);
  });
}

function setText(selector, value) {
  const element = document.querySelector(selector);
  if (element) element.textContent = value;
}

function showTaskError(message) {
  const errorSummary = document.querySelector("#task-error-summary");
  if (!errorSummary) return;

  errorSummary.textContent = message;
  errorSummary.hidden = false;
}

function hideTaskError() {
  const errorSummary = document.querySelector("#task-error-summary");
  if (!errorSummary) return;

  errorSummary.hidden = true;
  errorSummary.textContent = "";
}

function showWorkflowMessage(message) {
  const messageRegion = document.querySelector("#workflow-message");
  if (!messageRegion) return;

  messageRegion.textContent = message;
  messageRegion.hidden = false;

  // fades after a few secs, a new message restarts it
  clearTimeout(showWorkflowMessage.timer);
  messageRegion.classList.remove("is-leaving");
  showWorkflowMessage.timer = setTimeout(() => {
    messageRegion.classList.add("is-leaving");
    showWorkflowMessage.timer = setTimeout(() => {
      messageRegion.hidden = true;
      messageRegion.classList.remove("is-leaving");
    }, 250);
  }, 4000);
}

function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function runStableIdAssertions() {
  const originalRecords = state.records.map((record) => ({ ...record }));
  const originalIds = originalRecords.map((record) => record.id);

  console.assert(
    new Set(originalIds).size === originalIds.length,
    "Assertion 1 failed: every task must have a unique stable ID.",
  );

  const sortedIds = [...originalRecords]
    .sort((a, b) => a.title.localeCompare(b.title))
    .map((record) => record.id);

  console.assert(
    originalIds.every((id) => sortedIds.includes(id)) &&
      sortedIds.every((id) => originalIds.includes(id)),
    "Assertion 2 failed: sorting changed the set of stable IDs.",
  );

  const deletedId = originalRecords[0]?.id;
  const recordsAfterDelete = deletedId
    ? originalRecords.filter((record) => record.id !== deletedId)
    : [];

  console.assert(
    deletedId
      ? !recordsAfterDelete.some((record) => record.id === deletedId) &&
          recordsAfterDelete.every((record) => originalIds.includes(record.id))
      : recordsAfterDelete.length === 0,
    "Assertion 3 failed: deleting one record affected other stable IDs.",
  );

  console.log("Unit 3 stable-ID assertions completed.");
}

function runWorkflowTransitionAssertions() {
  const illegalCases = [
    ["To do", "In progress"],
    ["To do", "In review"],
    ["To do", "Archived"],
    ["In progress", "Archived"],
    ["In review", "Archived"],
    ["Done", "In progress"],
    ["Done", "In review"],
    ["Archived", "To do"],
    ["Archived", "Done"],
    ["Archived", "In progress"],
    ["To do", "To do"],
    ["Done", "Done"],
    ["Archived", "Archived"],
    ["In progress", "Blocked"],
    ["To do", "toString"],
    ["To do", "__proto__"],
  ];

  illegalCases.forEach(([status, nextStatus], index) => {
    const record = {
      id: `WORKFLOW-TEST-${index + 1}`,
      title: "Workflow test",
      subject: "Workflow testing",
      description: "Record used to verify rejected transitions.",
      dueDate: "2026-12-31",
      status,
      workflowHistory: [],
    };
    const before = JSON.stringify(record);
    const result = attemptTransition(
      record,
      nextStatus,
      "2026-10-02T00:00:00.000Z",
    );

    console.assert(
      !result.allowed && JSON.stringify(record) === before,
      `Workflow assertion ${index + 1} failed: rejected ${status} → ${nextStatus} changed the record.`,
    );
  });

  const legalCases = [
    ["To do", "Done"],
    ["Done", "To do"],
    ["Done", "Archived"],
    ["In progress", "Done"],
    ["In review", "Done"],
    ["In progress", "To do"],
  ];

  legalCases.forEach(([status, nextStatus], index) => {
    const record = {
      id: `WORKFLOW-OK-${index + 1}`,
      title: "Workflow test",
      subject: "Workflow testing",
      description: "Record used to verify allowed transitions.",
      dueDate: "2026-12-31",
      status,
      workflowHistory: [],
    };
    const result = attemptTransition(
      record,
      nextStatus,
      "2026-10-02T00:00:00.000Z",
    );

    console.assert(
      result.allowed &&
        result.record.status === nextStatus &&
        result.record.workflowHistory.length === 1 &&
        record.status === status,
      `Workflow assertion failed: allowed ${status} → ${nextStatus} did not apply cleanly.`,
    );
  });

  console.log(
    `Workflow assertions completed (${illegalCases.length} rejected, ${legalCases.length} allowed).`,
  );
}

const THEME_KEY = "studyhub-theme";
const THEME_CHOICES = {
  dark: "Dark",
  light: "Light",
  system: "Match my device",
};

function getStoredTheme() {
  if (Object.hasOwn(THEME_CHOICES, state.preferences.theme)) {
    return state.preferences.theme;
  }

  try {
    const stored = localStorage.getItem(THEME_KEY);
    return Object.hasOwn(THEME_CHOICES, stored) ? stored : "dark";
  } catch {
    return "dark"; /* storage blocked */
  }
}

function storeTheme(choice) {
  state.preferences.theme = choice;
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    showStorageStatus(
      "Theme changed for this session, but browser storage could not save it.",
      true,
    );
  }
}

const lightQuery = window.matchMedia
  ? window.matchMedia("(prefers-color-scheme: light)")
  : null;

function resolveTheme(choice) {
  if (choice === "system")
    return lightQuery && lightQuery.matches ? "light" : "dark";
  return choice === "light" ? "light" : "dark";
}

function applyTheme(choice) {
  document.documentElement.setAttribute("data-theme", resolveTheme(choice));
}

// a theme picked in Settings opens as a circle from the option that was clicked.
// the browser snapshots the old page, draws the new theme under it, and the
// circle on the new snapshot grows until it covers the farthest corner
function switchTheme(choice, originEl) {
  const html = document.documentElement;
  const changes = resolveTheme(choice) !== html.getAttribute("data-theme");
  const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!changes || calm || !document.startViewTransition || !originEl) {
    applyTheme(choice);
    return;
  }
  const r = originEl.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  html.classList.add("theme-wipe");
  const t = document.startViewTransition(() => applyTheme(choice));
  t.ready
    .then(() => {
      html.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 500, easing: "cubic-bezier(.65,0,.35,1)", pseudoElement: "::view-transition-new(root)" },
      );
    })
    .catch(() => {});
  t.finished.finally(() => html.classList.remove("theme-wipe"));
}

const themeOptions = document.querySelectorAll('input[name="theme"]');

if (themeOptions.length) {
  const current = getStoredTheme();
  state.preferences.theme = current;
  themeOptions.forEach((input) => {
    input.checked = input.value === current;
  });

  themeOptions.forEach((input) => {
    input.addEventListener("change", () => {
      if (!input.checked || !Object.hasOwn(THEME_CHOICES, input.value)) return;
      storeTheme(input.value);
      switchTheme(input.value, input.closest("label") || input);
      showMessage(`Theme set to ${THEME_CHOICES[input.value]}.`);
    });
  });

  // "match my device" follows the OS live
  if (lightQuery) {
    lightQuery.addEventListener("change", () => {
      if (getStoredTheme() === "system") applyTheme("system");
    });
  }
}

function updateThemeControls() {
  themeOptions.forEach((input) => {
    input.checked = input.value === state.preferences.theme;
  });
  applyTheme(state.preferences.theme);
}

function updatePreferenceControls() {
  const controls = [
    ["#status-filter", state.filters.status],
    ["#priority-filter", state.filters.priority],
    ["#sort-key", state.sort.key],
    ["#sort-direction", state.sort.direction],
    ["#page-size", String(state.pageSize)],
  ];
  controls.forEach(([selector, value]) => {
    const control = document.querySelector(selector);
    if (control) control.value = value;
  });
}

function closeImportPreview() {
  pendingImport = null;
  const preview = document.querySelector("#import-preview-box");
  if (preview) preview.hidden = true;
}

// import/reset replace everything in the db (data.php), then reload so the page matches
const FLASH_KEY = "studyhub-flash";

async function replaceDataOnServer(body, button, busyLabel) {
  const buttons = document.querySelectorAll(
    "#system-data button, #system-data .button-file-label",
  );
  const originalLabel = button?.textContent;
  buttons.forEach((b) => b.setAttribute("aria-disabled", "true"));
  buttons.forEach((b) => (b.disabled = true));
  if (button) button.textContent = busyLabel;

  try {
    const response = await fetch("api/data.php", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || "The server refused the change.");
    return data;
  } catch (error) {
    showStorageStatus(
      `${error.message || "Could not reach the server."} Your data was not changed.`,
      true,
    );
    buttons.forEach((b) => {
      b.disabled = false;
      b.removeAttribute("aria-disabled");
    });
    if (button) button.textContent = originalLabel;
    return null;
  }
}

// reload, and carry a confirm message across it
function reloadWithMessage(message, theme) {
  try {
    sessionStorage.setItem(FLASH_KEY, message);
    if (theme) localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* storage blocked, reload still works */
  }
  window.location.reload();
}

function showFlashMessage() {
  try {
    const message = sessionStorage.getItem(FLASH_KEY);
    if (message) {
      sessionStorage.removeItem(FLASH_KEY);
      showMessage(message);
    }
  } catch {
    /* storage blocked */
  }
}

function runPersistenceAssertions() {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const valid = createBackupPayload();

  console.assert(
    isValidPayload(valid),
    "Persistence assertion 1 failed: a valid payload was rejected.",
  );
  console.assert(
    (() => {
      try {
        return isValidPayload(JSON.parse("{"));
      } catch {
        return false;
      }
    })() === false,
    "Persistence assertion 2 failed: malformed JSON was not rejected.",
  );

  const wrongVersion = clone(valid);
  wrongVersion.schemaVersion += 1;
  console.assert(
    !isValidPayload(wrongVersion),
    "Persistence assertion 3 failed: an unsupported schema version was accepted.",
  );

  const missingCollection = clone(valid);
  delete missingCollection.notes;
  console.assert(
    !isValidPayload(missingCollection),
    "Persistence assertion 4 failed: a missing required collection was accepted.",
  );

  // valid test task for the checks below
  const testTask = {
    id: "TASK-TEST",
    title: "Persistence test task",
    subject: "Testing",
    description: "",
    dueDate: "2026-12-31",
    priority: "Medium",
    status: "To do",
    createdAt: "2026-01-01T00:00:00",
    estimatedMinutes: 30,
    workflowHistory: [],
  };

  // sanity check: the test task alone passes, so any fail below is from the dup id / missing field
  const singleTask = clone(valid);
  singleTask.records = [clone(testTask)];
  console.assert(
    isValidPayload(singleTask),
    "Persistence assertion 5a failed: a valid single task was rejected.",
  );

  const duplicateIds = clone(valid);
  duplicateIds.records = [clone(testTask), clone(testTask)];
  console.assert(
    !isValidPayload(duplicateIds),
    "Persistence assertion 5 failed: duplicate record IDs were accepted.",
  );

  const missingTaskField = clone(valid);
  missingTaskField.records = [clone(testTask)];
  delete missingTaskField.records[0].title;
  console.assert(
    !isValidPayload(missingTaskField),
    "Persistence assertion 6 failed: a task with a missing field was accepted.",
  );

  const emptyPayload = clone(valid);
  for (const collection of [
    "records",
    "archivedRecords",
    "schedules",
    "notes",
    "auditLog",
  ]) {
    emptyPayload[collection] = [];
  }
  console.assert(
    isValidPayload(emptyPayload),
    "Persistence assertion 7 failed: valid empty collections were rejected.",
  );

  console.log("Backup format assertions completed (7 checks).");
}

document.querySelector("#btn-export-json")?.addEventListener("click", () => {
  const payload = createBackupPayload();
  const file = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `studyhub-backup-${new Date()
    .toISOString()
    .slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  showStorageStatus("JSON backup exported.");
});

document
  .querySelector("#import-json-file")
  ?.addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    closeImportPreview();

    try {
      const payload = JSON.parse(await file.text());
      if (!isValidPayload(payload)) {
        throw new Error(
          "The file is malformed, incomplete, or uses an unsupported schema version.",
        );
      }

      pendingImport = payload;
      const count = payload.records.length + payload.archivedRecords.length;
      const previewText = document.querySelector("#import-preview-text");
      const preview = document.querySelector("#import-preview-box");
      if (previewText) {
        previewText.textContent = `This backup from ${new Date(payload.savedAt).toLocaleString()} has ${count} task(s) (${payload.records.length} active, ${payload.archivedRecords.length} archived), ${payload.schedules.length} class(es) and ${payload.notes.length} note(s). Importing it permanently replaces all of your current tasks, classes and notes.`;
      }
      if (preview) preview.hidden = false;
      showStorageStatus(
        "Import validated. Review the preview before replacing data.",
      );
    } catch (error) {
      console.error("Unable to read the selected StudyHub backup.", error);
      showStorageStatus(
        `Import was not prepared: ${error.message || "the file could not be read."}`,
        true,
      );
    } finally {
      input.value = "";
    }
  });

document.querySelector("#btn-confirm-import")?.addEventListener("click", async (event) => {
  if (!pendingImport || !isValidPayload(pendingImport)) {
    showStorageStatus("There is no valid import to confirm.", true);
    closeImportPreview();
    return;
  }

  showStorageStatus("Importing backup…");
  const result = await replaceDataOnServer(
    { action: "import", data: pendingImport },
    event.currentTarget,
    "Importing…",
  );
  if (!result) return;

  const { tasks, schedules, notes } = result.counts;
  reloadWithMessage(
    `Backup imported: ${tasks} task(s), ${schedules} class(es) and ${notes} note(s).`,
    result.theme,
  );
});

document.querySelector("#btn-cancel-import")?.addEventListener("click", () => {
  closeImportPreview();
  showStorageStatus("Import cancelled. Current data was not changed.");
});

document.querySelector("#btn-reset-data")?.addEventListener("click", () => {
  const box = document.querySelector("#reset-confirm-box");
  const input = document.querySelector("#reset-confirm-input");
  if (box) box.hidden = false;
  if (input) {
    input.value = "";
    input.focus();
  }
  showStorageStatus(
    "Export a backup first if you may need to recover this data. Type RESET to continue.",
  );
});

document.querySelector("#btn-cancel-reset")?.addEventListener("click", () => {
  const box = document.querySelector("#reset-confirm-box");
  const input = document.querySelector("#reset-confirm-input");
  if (box) box.hidden = true;
  if (input) input.value = "";
  showStorageStatus("Reset cancelled. Current data was not changed.");
});

document.querySelector("#btn-confirm-reset")?.addEventListener("click", async (event) => {
  const input = document.querySelector("#reset-confirm-input");
  if (input?.value !== "RESET") {
    showStorageStatus('Type "RESET" exactly to confirm the data reset.', true);
    input?.focus();
    return;
  }

  closeImportPreview();
  showStorageStatus("Resetting your data…");
  const result = await replaceDataOnServer(
    { action: "reset" },
    event.currentTarget,
    "Resetting…",
  );
  if (!result) return;

  reloadWithMessage(
    "Your data was reset. All tasks, classes and notes were deleted and settings restored to defaults.",
    result.theme,
  );
});

runPersistenceAssertions();
runDashboardMetricAssertions();
updatePreferenceControls();
render();
showFlashMessage();
if (currentView === "admin") {
  renderAdminQA(runQualityAssuranceSuite());
}
runStableIdAssertions();
runWorkflowTransitionAssertions();

const CLASSROOMS_KEY = "studyhub-classes-v1";
const LEGACY_CLASSROOM_KEY = "studyhub-classroom-v1";

function readClassrooms() {
  try {
    const saved = localStorage.getItem(CLASSROOMS_KEY);
    if (saved === null) return [];
    const classes = JSON.parse(saved);
    if (!Array.isArray(classes)) {
      throw new Error("Saved classrooms must be a list.");
    }
    return classes;
  } catch (error) {
    console.error("Unable to load classroom data for teacher views.", error);
    showMessage("Classroom data could not be loaded.");
    return [];
  }
}

function getTeacherStudentNames() {
  try {
    const users = JSON.parse(localStorage.getItem("studyhub-users") || "[]");
    return new Map(
      users
        .filter((user) => user && typeof user.id === "string")
        .map((user) => [user.id, user.displayName || user.name || "Student"]),
    );
  } catch (error) {
    console.error("Unable to load classroom student names.", error);
    return new Map();
  }
}

function classroomStudentName(id, names) {
  return (
    names.get(id) ||
    (id === "student-001" ? "Student" : `Student (${id.slice(0, 8)})`)
  );
}

function clearLegacyTeacherSamples() {
  try {
    const raw = localStorage.getItem(LEGACY_CLASSROOM_KEY);
    if (raw === null) return;
    const saved = JSON.parse(raw);
    if (
      !saved ||
      !Array.isArray(saved.students) ||
      !Array.isArray(saved.assignments) ||
      !Array.isArray(saved.submissions)
    ) {
      return;
    }

    const cleaned = {
      ...saved,
      students: saved.students.filter(
        (student) =>
          !(
            (student?.id === "STU-001" && student.name === "Student") ||
            (student?.id === "STU-002" && student.name === "Student 002") ||
            (student?.id === "STU-003" && student.name === "Student 003")
          ),
      ),
      assignments: saved.assignments.filter(
        (assignment) =>
          !(
            assignment?.id === "ASG-001" &&
            assignment.title === "Circuit Analysis Practice" &&
            assignment.subject === "Fundamentals of Electrical Circuits"
          ),
      ),
      submissions: saved.submissions.filter(
        (submission) =>
          !(
            submission?.id === "SUB-001" &&
            submission.assignmentId === "ASG-001" &&
            submission.studentId === "STU-002" &&
            submission.response ===
              "Sample demonstration response for circuit analysis practice."
          ),
      ),
    };
    if (
      cleaned.students.length !== saved.students.length ||
      cleaned.assignments.length !== saved.assignments.length ||
      cleaned.submissions.length !== saved.submissions.length
    ) {
      localStorage.setItem(LEGACY_CLASSROOM_KEY, JSON.stringify(cleaned));
    }
  } catch (error) {
    console.error("Unable to clear built-in teacher sample data.", error);
    showMessage("Built-in teacher sample data could not be cleared.");
  }
}

function renderClassroom() {
  const classes = readClassrooms().filter(
    (classroom) => classroom?.teacherId === session.userId,
  );
  const studentNames = getTeacherStudentNames();
  const students = new Map();
  const assignments = [];
  const submissions = [];

  for (const classroom of classes) {
    const studentIds = Array.isArray(classroom.studentIds)
      ? [
          ...new Set(
            classroom.studentIds.filter((id) => typeof id === "string"),
          ),
        ]
      : [];
    const posts = Array.isArray(classroom.posts) ? classroom.posts : [];
    const classSubmissions = Array.isArray(classroom.submissions)
      ? classroom.submissions
      : [];

    for (const studentId of studentIds) {
      if (!students.has(studentId)) {
        students.set(studentId, {
          id: studentId,
          name: classroomStudentName(studentId, studentNames),
          submitted: 0,
          reviewed: 0,
        });
      }
    }

    for (const post of posts) {
      if (
        !post ||
        post.type !== "Assignment" ||
        typeof post.id !== "string" ||
        typeof post.title !== "string"
      ) {
        continue;
      }

      const assignment = {
        classId: classroom.id,
        className: classroom.name || "Classroom",
        postId: post.id,
        title: post.title,
        studentCount: studentIds.length,
        submissions: [],
      };

      for (const submission of classSubmissions) {
        if (
          !submission ||
          submission.postId !== post.id ||
          typeof submission.studentId !== "string" ||
          !studentIds.includes(submission.studentId)
        ) {
          continue;
        }

        const hasScore =
          submission.score !== null &&
          submission.score !== undefined &&
          submission.score !== "" &&
          Number.isFinite(Number(submission.score));
        const student = students.get(submission.studentId);
        const normalized = {
          ...submission,
          classId: classroom.id,
          className: assignment.className,
          assignmentId: post.id,
          assignmentTitle: post.title,
          studentName:
            student?.name ||
            classroomStudentName(submission.studentId, studentNames),
          reviewed: hasScore,
        };
        assignment.submissions.push(normalized);
        submissions.push(normalized);
        if (student) {
          student.submitted += 1;
          if (hasScore) student.reviewed += 1;
        }
      }

      assignments.push(assignment);
    }
  }

  const reviewed = submissions.filter((submission) => submission.reviewed);
  const studentList = [...students.values()];
  setText("#teacher-total-students", studentList.length);
  setText("#teacher-active-assignments", assignments.length);
  setText("#teacher-total-submissions", submissions.length);
  setText("#teacher-pending-reviews", submissions.length - reviewed.length);
  const recent = document.querySelector("#teacher-recent-submissions");
  if (recent)
    recent.innerHTML = submissions.length
      ? [...submissions]
          .sort(
            (a, b) =>
              (Date.parse(b.submittedAt) || 0) -
              (Date.parse(a.submittedAt) || 0),
          )
          .slice(0, 5)
          .map(
            (submission) =>
              `<div class="teacher-list-item"><strong>${escapeHTML(submission.studentName)}</strong><p>${escapeHTML(submission.assignmentTitle)} · ${escapeHTML(submission.className)} · ${submission.reviewed ? "Reviewed" : "Pending review"}</p></div>`,
          )
          .join("")
      : "<p>No submissions yet.</p>";
 const apiStudents = (window.classroomState && Array.isArray(window.classroomState.students))
        ? window.classroomState.students
        : [];
      const effectiveStudents = (Array.isArray(studentList) && studentList.length)
        ? studentList
        : apiStudents;
  const subr = document.querySelector("#teacher-submission-rows");
  if (subr)
    subr.innerHTML =
      submissions
        .slice()
        .sort(
          (a, b) =>
            (Date.parse(b.submittedAt) || 0) - (Date.parse(a.submittedAt) || 0),
        )
        .map((submission) => {
          const submittedAt = Date.parse(submission.submittedAt);
          const submittedLabel = Number.isNaN(submittedAt)
            ? "Unknown date"
            : new Date(submittedAt).toLocaleString();
          return `<tr><td>${escapeHTML(submission.studentName)}</td><td>${escapeHTML(submission.className)}</td><td>${escapeHTML(submission.assignmentTitle)}</td><td>${escapeHTML(submittedLabel)}</td><td>${submission.reviewed ? "Reviewed" : "Pending review"}</td><td><details><summary>${submission.reviewed ? "View grade" : "Review submission"}</summary><p>${escapeHTML(submission.response)}</p><form class="teacher-grade-form" data-class-submission-id="${escapeHTML(submission.id)}" data-class-id="${escapeHTML(submission.classId)}"><div><label>Score (0–100)</label><input type="number" name="score" min="0" max="100" required value="${submission.reviewed ? escapeHTML(submission.score) : ""}"></div><div><label>Feedback</label><textarea name="feedback" rows="2" maxlength="1000">${escapeHTML(submission.feedback || "")}</textarea></div><button type="submit">Save review</button></form></details></td></tr>`;
        })
        .join("") || '<tr><td colspan="6">No submissions yet.</td></tr>';
  const fr = document.querySelector("#teacher-feedback-rows");
  if (fr)
    fr.innerHTML =
      reviewed
        .map(
          (submission) =>
            `<tr><td>${escapeHTML(submission.studentName)}</td><td>${escapeHTML(submission.className)}</td><td>${escapeHTML(submission.assignmentTitle)}</td><td>${escapeHTML(submission.score)}/100</td><td>${escapeHTML(submission.feedback || "—")}</td></tr>`,
        )
        .join("") ||
      '<tr><td colspan="5">No reviewed submissions yet.</td></tr>';
  const possible = assignments.reduce(
    (total, assignment) => total + assignment.studentCount,
    0,
  );
  setText(
    "#teacher-submission-rate",
    `${possible ? Math.min(100, Math.round((submissions.length / possible) * 100)) : 0}%`,
  );
  setText(
    "#teacher-review-rate",
    `${submissions.length ? Math.round((reviewed.length / submissions.length) * 100) : 0}%`,
  );
  setText(
    "#teacher-average-grade",
    reviewed.length
      ? `${Math.round(reviewed.reduce((sum, s) => sum + Number(s.score), 0) / reviewed.length)}/100`
      : "—",
  );
  const bars = document.querySelector("#teacher-analytics-bars");
  if (bars)
    bars.innerHTML =
      assignments
        .map((assignment) => {
          const count = assignment.submissions.length;
          const pct = assignment.studentCount
            ? Math.min(100, Math.round((count / assignment.studentCount) * 100))
            : 0;
          return `<div class="bar-row"><span class="bar-label">${escapeHTML(assignment.title)} · ${escapeHTML(assignment.className)}</span><div class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></div><span class="bar-count">${count}/${assignment.studentCount}</span></div>`;
        })
        .join("") || "<p>No assignments yet.</p>";
}

document.querySelector("#app")?.addEventListener("submit", (e) => {
  const form = e.target;
  if (form.matches("[data-class-submission-id]") && currentView === "teacher") {
    e.preventDefault();
    const data = new FormData(form);
    const score = Number(data.get("score"));
    if (!Number.isFinite(score) || score < 0 || score > 100) {
      showMessage("Enter a score from 0 to 100.");
      return;
    }

    try {
      const classes = readClassrooms();
      const classroom = classes.find(
        (item) =>
          item?.id === form.dataset.classId &&
          item.teacherId === session.userId,
      );
      const submission = classroom?.submissions?.find(
        (item) => item.id === form.dataset.classSubmissionId,
      );
      if (!classroom || !submission) {
        showMessage("That classroom submission could not be found.");
        return;
      }

      submission.score = score;
      submission.feedback = String(data.get("feedback") || "").trim();
      localStorage.setItem(CLASSROOMS_KEY, JSON.stringify(classes));
    } catch (error) {
      console.error("Unable to save classroom submission review.", error);
      showMessage("The submission review could not be saved.");
      return;
    }

    window.dispatchEvent(new Event("studyhub:classrooms-updated"));
    showMessage("Submission reviewed and graded.");
  }
});
window.addEventListener("storage", (e) => {
  if (e.key === CLASSROOMS_KEY && currentView === "teacher") renderClassroom();
});
window.addEventListener("studyhub:classrooms-updated", () => {
  if (currentView === "teacher") renderClassroom();
});
clearLegacyTeacherSamples();
renderClassroom();

// dev role switch (?dev=1)
if (new URLSearchParams(location.search).has("dev")) {
  const devSwitch = document.querySelector("#dev-role-switch");
  const devSelect = document.querySelector("#dev-role");
  if (devSwitch && devSelect) {
    devSwitch.style.display = "flex";
    // show the current role (real or override)
    devSelect.value = session.role;
    devSelect.addEventListener("change", () => {
      const role = devSelect.value;
      if (role === "__clear__") {
        // back to the real role
        sessionStorage.removeItem("devRoleOverride");
        // update the session now so the guards work right away
        const realUser = AUTH.getSessionUser();
        if (realUser) {
          session.role = realUser.role;
          currentUser = { ...realUser };
        }
        showMessage("Dev override cleared. Reloading as real role…");
      } else {
        // save it so it survives a reload
        sessionStorage.setItem("devRoleOverride", role);
        // sync now so allowed() works before the reload
        session.role = role;
        currentUser = { ...currentUser, role };
        showMessage(`Dev role → ${role}. Guards active. Reloading in 10s…`);
      }
      // small delay, then reload
      setTimeout(() => {
        try {
          // reload() even if the url didn't change
          console.log("[dev-switch] Forcing reload...");
          location.reload();
        } catch (e) {
          console.error("[dev-switch] Reload failed:", e);
          showMessage("Reload failed. Check console.");
        }
      }, 15000);
    });
  }
}

// phones: tables marked .stack-sm turn each row into a card (see style.css). label every
// cell with its column heading so the card still says what each value is
function labelStackedTable(table) {
  const heads = [...table.querySelectorAll("thead th")].map((th) => th.textContent.trim());
  table.querySelectorAll("tbody tr").forEach((row) => {
    let col = 0;
    [...row.children].forEach((cell) => {
      const span = Number(cell.getAttribute("colspan") || 1);
      const head = heads[col] ?? "";
      if (span === 1) {
        if (col === 0) cell.classList.add("stack-title");
        else if (!head || /^actions$/i.test(head)) cell.classList.add("stack-actions");
        else cell.dataset.label = head;
      }
      col += span;
    });
  });
}

document.querySelectorAll("table.stack-sm").forEach((table) => {
  labelStackedTable(table);
  // rows are re-rendered all the time; only watch for added rows, not our own attribute changes
  new MutationObserver(() => labelStackedTable(table)).observe(table, {
    childList: true,
    subtree: true,
  });
});

// Task controls fold away on phones (closed to start) and stay open on bigger screens
const taskControlsPanel = document.querySelector("#task-controls-panel");
if (taskControlsPanel) {
  const phone = window.matchMedia("(max-width: 760px)");
  const summary = taskControlsPanel.querySelector("summary");
  const syncTaskControls = () => {
    taskControlsPanel.open = !phone.matches;
    // on desktop the summary is just a heading, so keep it out of the tab order
    if (summary) summary.tabIndex = phone.matches ? 0 : -1;
  };
  syncTaskControls();
  phone.addEventListener("change", syncTaskControls);
}

// a refresh or shared link with #page opens that page instead of the dashboard
if (location.hash.length > 1) routeFromUrl();
// with no #page the default section is already showing, but the main area still needs
// to know which one it is (the student Today page uses more width)
else {
  const shown = document.querySelector("#app > section:not([hidden])");
  if (shown) document.getElementById("app").dataset.section = shown.id;
}

