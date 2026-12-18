// Files page: every submission attachment you're allowed to see (api/files.php decides what that is).
// search, type chips, class filter, sort, grid/list, pages, preview (classroom_tasks.js viewer),
// download, and delete (students before grading, admins with a reason)
(function () {
  const API = "api/files.php";
  const section = document.querySelector("#files");
  if (!section) return;

  const TYPES = [
    { key: "", label: "All", icon: "i-folder" },
    { key: "image", label: "Images", icon: "i-image" },
    { key: "pdf", label: "PDFs", icon: "i-file" },
    { key: "doc", label: "Documents", icon: "i-file" },
    { key: "code", label: "Code and data", icon: "i-code" },
    { key: "zip", label: "Archives", icon: "i-archive" },
  ];
  const TYPE_ICON = { image: "i-image", pdf: "i-file", doc: "i-file", code: "i-code", zip: "i-archive", other: "i-file" };

  const VIEW_KEY = "studyhub-files-view";
  const state = {
    loaded: false,
    loading: false,
    q: "",
    type: "",
    classId: "",
    sort: "new",
    page: 1,
    view: readView(),
    data: null,
    deleting: null,
    requestId: 0,
  };

  const $ = (sel) => section.querySelector(sel);
  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function readView() {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === "grid" || saved === "list") return saved;
    } catch (e) {}
    return window.matchMedia && window.matchMedia("(max-width: 640px)").matches ? "list" : "grid";
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
    return `${(n / 1024 ** 3).toFixed(2)} GB`;
  }

  function formatDate(value) {
    const d = new Date(String(value || "").replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  function fileUrl(id, inline) {
    return `api/submission_file.php?id=${encodeURIComponent(id)}${inline ? "&inline=1" : ""}`;
  }

  function ext(name) {
    const s = String(name || "");
    return s.includes(".") ? s.split(".").pop().toUpperCase().slice(0, 5) : "FILE";
  }

  function plural(n, word) {
    return `${n} ${word}${n === 1 ? "" : "s"}`;
  }

  function setMessage(text, isError) {
    const el = $("#files-message");
    el.textContent = text || "";
    el.hidden = !text;
    el.classList.toggle("is-error", Boolean(isError));
  }

  // ---------- loading ----------

  async function load() {
    const id = ++state.requestId;
    state.loading = true;
    if (!state.data) $("#files-results").innerHTML = `<p class="files-loading">Loading files…</p>`;
    section.setAttribute("aria-busy", "true");

    const params = new URLSearchParams({ sort: state.sort, page: String(state.page) });
    if (state.q) params.set("q", state.q);
    if (state.type) params.set("type", state.type);
    if (state.classId) params.set("class_id", state.classId);

    try {
      const res = await fetch(`${API}?${params}`, { credentials: "same-origin" });
      const data = await res.json();
      if (id !== state.requestId) return; // a newer search already went out
      if (!res.ok || !data.ok) throw new Error(data.message || "Couldn't load files.");
      state.data = data;
      state.page = data.page;
      state.loaded = true;
      render();
    } catch (err) {
      if (id !== state.requestId) return;
      $("#files-results").innerHTML = `
        <div class="files-empty">
          <p class="files-empty-title">Couldn't load your files</p>
          <p class="section-note">${esc(err.message)} Check your connection and try again.</p>
          <button type="button" class="btn" data-files-retry>Try again</button>
        </div>`;
    } finally {
      if (id === state.requestId) {
        state.loading = false;
        section.removeAttribute("aria-busy");
      }
    }
  }

  // ---------- rendering ----------

  function render() {
    const d = state.data;
    const role = d.role;
    const isStaff = role === "admin" || role === "super_admin";

    const intro = isStaff
      ? "Every file turned in on StudyHub"
      : role === "teacher"
        ? "Files students turned in to your classes"
        : "Everything you've turned in";
    let sub = `${intro} · ${plural(d.stats.files, "file")}, ${formatBytes(d.stats.bytes)}`;
    // profile photos and disk space aren't submission files, so they go here, not in the cards
    if (isStaff && d.stats.avatars) {
      sub += ` · ${plural(d.stats.avatars.files, "profile photo")}, ${formatBytes(d.stats.avatars.bytes)}`;
      if (d.stats.diskFree != null) sub += ` · ${formatBytes(d.stats.diskFree)} free on disk`;
    }
    $("#files-sub").textContent = sub;
    $("#files-q").placeholder = role === "student" ? "File or task name" : "File, task or student name";

    renderStats(d, isStaff);
    renderClassOptions(d.classes);
    renderChips(d.stats.byType);
    renderResults(d, role);
    renderPagination(d);

    if (window.classroomTasks?.registerFiles) {
      window.classroomTasks.registerFiles(
        d.files.map((f) => ({
          id: f.id,
          file_name: f.name,
          file_size: f.size,
          // shown under the name in the preview, so staff know whose file it is
          context: [f.student?.name, f.task].filter(Boolean).join(" · "),
        })),
      );
    }
  }

  function renderStats(d, isStaff) {
    const box = $("#files-stats");
    box.hidden = !isStaff;
    if (!isStaff) return;
    const t = d.stats.byType || {};
    const card = (icon, label, value, note) => `
      <article class="stat-card">
        <span class="stat-icon" aria-hidden="true"><svg class="icon"><use href="#${icon}" /></svg></span>
        <h3>${esc(label)}</h3>
        <strong>${esc(value)}</strong>
        ${note ? `<p class="stat-note">${esc(note)}</p>` : ""}
      </article>`;
    // the last three cards add up to the first one
    const sum = (keys, field) => keys.reduce((n, k) => n + (t[k]?.[field] || 0), 0);
    const group = (keys) => [sum(keys, "files").toLocaleString(), formatBytes(sum(keys, "bytes"))];
    box.innerHTML =
      card("i-folder", "Submission files", d.stats.files.toLocaleString(), formatBytes(d.stats.bytes)) +
      card("i-image", "Images", ...group(["image"])) +
      card("i-file", "Documents and PDFs", ...group(["doc", "pdf"])) +
      card("i-code", "Code and other", ...group(["code", "zip", "other"]));
  }

  function renderClassOptions(classes) {
    const select = $("#files-class");
    const current = state.classId;
    select.innerHTML =
      `<option value="">All classes</option>` +
      classes.map((c) => `<option value="${c.id}">${esc(c.code)} · ${esc(c.title)}</option>`).join("");
    select.value = classes.some((c) => String(c.id) === current) ? current : "";
    select.closest("div").hidden = classes.length === 0;
  }

  function renderChips(byType) {
    $("#files-types").innerHTML = TYPES.map((t) => {
      const count = t.key ? byType?.[t.key]?.files : null;
      const pressed = state.type === t.key;
      return `<button type="button" class="files-chip" data-files-type="${t.key}" aria-pressed="${pressed}">
        <svg class="icon" aria-hidden="true"><use href="#${t.icon}" /></svg>${esc(t.label)}${
          count != null ? `<span class="files-chip-count">${count}</span>` : ""
        }</button>`;
    }).join("");
  }

  function statusBadge(f) {
    return f.graded
      ? `<span class="files-badge is-graded">Graded</span>`
      : `<span class="files-badge">Submitted</span>`;
  }

  function actionsHtml(f) {
    const download = `<a class="btn files-icon-btn" href="${fileUrl(f.id, false)}" aria-label="Download ${esc(f.name)}" title="Download"><svg class="icon" aria-hidden="true"><use href="#i-download" /></svg></a>`;
    const del = f.canDelete
      ? `<button type="button" class="btn files-icon-btn files-delete-btn" data-files-delete="${f.id}" aria-label="Remove ${esc(f.name)}" title="Remove"><svg class="icon" aria-hidden="true"><use href="#i-trash" /></svg></button>`
      : "";
    return download + del;
  }

  function ownerHtml(f) {
    if (!f.student) return "";
    const avatar = window.StudyHubAvatar
      ? window.StudyHubAvatar.html(f.student.name, f.student.avatarUrl, "avatar avatar-xs")
      : "";
    return `<span class="files-owner">${avatar}${esc(f.student.name)}</span>`;
  }

  function thumbHtml(f, group) {
    const attrs = `data-preview-file="${f.id}" data-preview-group="${group}" aria-label="Preview ${esc(f.name)}"`;
    if (f.type === "image") {
      return `<button type="button" class="files-thumb" ${attrs}><img src="${fileUrl(f.id, true)}" alt="" loading="lazy" /></button>`;
    }
    return `<button type="button" class="files-thumb files-tone-${f.type}" ${attrs}>
      <svg class="icon" aria-hidden="true"><use href="#${TYPE_ICON[f.type] || "i-file"}" /></svg>
      <span class="files-ext">${esc(ext(f.name))}</span></button>`;
  }

  function renderResults(d, role) {
    const box = $("#files-results");
    if (!d.files.length) {
      box.innerHTML = emptyHtml(d, role);
      return;
    }
    const group = d.files.map((f) => f.id).join(",");
    const nameLink = (f) =>
      `<a class="files-name" href="${fileUrl(f.id, false)}" data-preview-file="${f.id}" data-preview-group="${group}" title="${esc(f.name)}">${esc(f.name)}</a>`;

    if (state.view === "grid") {
      box.innerHTML = `<ul class="files-grid" role="list">${d.files
        .map(
          (f) => `<li class="files-card">
            ${thumbHtml(f, group)}
            <div class="files-card-body">
              ${nameLink(f)}
              ${ownerHtml(f)}
              <p class="files-meta" title="${esc(f.task)} · ${esc(f.className)} (${esc(f.classCode)})">${esc(f.task)} · ${esc(f.className)}</p>
              <p class="files-meta">${formatBytes(f.size)} · ${formatDate(f.uploadedAt)}</p>
              <div class="files-card-foot">${statusBadge(f)}<span class="files-actions">${actionsHtml(f)}</span></div>
            </div>
          </li>`,
        )
        .join("")}</ul>`;
    } else {
      box.innerHTML = `<ul class="files-list" role="list">${d.files
        .map(
          (f) => `<li class="files-row">
            ${thumbHtml(f, group)}
            <div class="files-row-main">
              <div class="files-row-title">${nameLink(f)}</div>
              <p class="files-meta">${statusBadge(f)}${f.student ? ownerHtml(f) : ""}<span class="files-row-detail" title="${esc(f.task)} · ${esc(f.className)} (${esc(f.classCode)})">${esc(f.task)} · ${esc(f.className)}</span></p>
            </div>
            <span class="files-row-size">${formatBytes(f.size)}<br /><span>${formatDate(f.uploadedAt)}</span></span>
            <span class="files-actions">${actionsHtml(f)}</span>
          </li>`,
        )
        .join("")}</ul>`;
    }
  }

  function emptyHtml(d, role) {
    const filtered = state.q || state.type || state.classId;
    if (filtered) {
      const what = state.q ? `“${esc(state.q)}”` : "these filters";
      return `<div class="files-empty">
        <svg class="icon files-empty-icon" aria-hidden="true"><use href="#i-search" /></svg>
        <p class="files-empty-title">No files match ${what}</p>
        <p class="section-note">Try a task name${role === "student" ? "" : " or a student's name"}, or clear the filters.</p>
        <button type="button" class="btn" data-files-clear>Clear search and filters</button>
      </div>`;
    }
    if (role === "student") {
      return `<div class="files-empty">
        <svg class="icon files-empty-icon" aria-hidden="true"><use href="#i-folder" /></svg>
        <p class="files-empty-title">Files you turn in show up here</p>
        <p class="section-note">Attach files when you submit a classroom task, and you can find them all in one place.</p>
        <button type="button" class="btn" data-go="student-classroom">Go to Classroom</button>
      </div>`;
    }
    return `<div class="files-empty">
      <svg class="icon files-empty-icon" aria-hidden="true"><use href="#i-folder" /></svg>
      <p class="files-empty-title">No files yet</p>
      <p class="section-note">${
        role === "teacher"
          ? "When students attach files to their work in your classes, they'll show up here."
          : "When students attach files to their work, they'll show up here."
      }</p>
    </div>`;
  }

  function renderPagination(d) {
    const box = $("#files-pagination");
    if (d.pages <= 1) {
      box.innerHTML = d.total ? `<span>${plural(d.total, "file")}</span>` : "";
      return;
    }
    const first = (d.page - 1) * d.perPage + 1;
    const last = Math.min(d.total, d.page * d.perPage);
    box.innerHTML = `
      <button type="button" data-files-page="${d.page - 1}" ${d.page <= 1 ? "disabled" : ""}>Previous</button>
      <span>${first}–${last} of ${d.total}</span>
      <button type="button" data-files-page="${d.page + 1}" ${d.page >= d.pages ? "disabled" : ""}>Next</button>`;
  }

  // ---------- delete ----------

  const dialog = $("#files-delete-dialog");

  function openDelete(id) {
    const f = state.data?.files.find((x) => x.id === id);
    if (!f) return;
    state.deleting = f;
    $("#files-delete-meta").textContent =
      `${f.name}${f.student ? ` from ${f.student.name}` : ""} · ${f.task}. This can't be undone.`;
    $("#files-delete-graded").hidden = !f.graded;
    $("#files-delete-reason-field").hidden = !f.deleteNeedsReason;
    $("#files-delete-reason").value = "";
    $("#files-delete-message").hidden = true;
    const confirm = $("#files-delete-confirm");
    confirm.disabled = false;
    confirm.textContent = "Remove file";
    dialog.showModal();
    (f.deleteNeedsReason ? $("#files-delete-reason") : $("[data-files-cancel]")).focus();
  }

  function deleteError(text) {
    const el = $("#files-delete-message");
    el.textContent = text;
    el.hidden = false;
  }

  async function confirmDelete() {
    const f = state.deleting;
    if (!f) return;
    const reason = $("#files-delete-reason").value.trim();
    if (f.deleteNeedsReason && reason.length < 3) {
      deleteError("Give a reason of at least 3 characters.");
      $("#files-delete-reason").focus();
      return;
    }
    const confirm = $("#files-delete-confirm");
    confirm.disabled = true;
    confirm.textContent = "Removing…";
    try {
      const res = await fetch(API, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", id: f.id, reason }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "Couldn't remove the file.");
      dialog.close();
      setMessage(data.message, false);
      if (typeof showToast === "function") showToast("File removed");
      await load();
    } catch (err) {
      deleteError(err.message);
      confirm.disabled = false;
      confirm.textContent = "Remove file";
    }
  }

  // ---------- events ----------

  let searchTimer = null;
  $("#files-q").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.q = e.target.value.trim();
      state.page = 1;
      load();
    }, 250);
  });
  $("#files-filters").addEventListener("submit", (e) => e.preventDefault());
  $("#files-class").addEventListener("change", (e) => {
    state.classId = e.target.value;
    state.page = 1;
    load();
  });
  $("#files-sort").addEventListener("change", (e) => {
    state.sort = e.target.value;
    state.page = 1;
    load();
  });

  function syncViewButtons() {
    section.querySelectorAll("[data-files-view]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.filesView === state.view));
    });
  }
  syncViewButtons();

  section.addEventListener("click", (e) => {
    const viewBtn = e.target.closest("[data-files-view]");
    if (viewBtn) {
      state.view = viewBtn.dataset.filesView;
      try {
        localStorage.setItem(VIEW_KEY, state.view);
      } catch (err) {}
      syncViewButtons();
      if (state.data) renderResults(state.data, state.data.role);
      return;
    }
    const chip = e.target.closest("[data-files-type]");
    if (chip) {
      state.type = chip.dataset.filesType;
      state.page = 1;
      load();
      return;
    }
    const pageBtn = e.target.closest("[data-files-page]");
    if (pageBtn && !pageBtn.disabled) {
      state.page = Number(pageBtn.dataset.filesPage);
      load().then(() => $("#files-title").scrollIntoView({ block: "start" }));
      return;
    }
    if (e.target.closest("[data-files-clear]")) {
      state.q = state.type = state.classId = "";
      state.page = 1;
      $("#files-q").value = "";
      load();
      return;
    }
    if (e.target.closest("[data-files-retry]")) {
      load();
      return;
    }
    const del = e.target.closest("[data-files-delete]");
    if (del) openDelete(Number(del.dataset.filesDelete));
  });

  $("[data-files-cancel]").addEventListener("click", () => dialog.close());
  $("#files-delete-confirm").addEventListener("click", confirmDelete);
  $("#files-delete-reason").addEventListener("input", () => ($("#files-delete-message").hidden = true));
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => (state.deleting = null));

  // load the first time the page is opened, refresh on later visits
  document.addEventListener("section:shown", (e) => {
    if (e.detail !== "files") return;
    setMessage("");
    load();
  });

  // a refresh on #files shows the page before this script runs, so the event above was missed
  const filesSection = document.getElementById("files");
  if (filesSection && !filesSection.hidden) load();
})();
