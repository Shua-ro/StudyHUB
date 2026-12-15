// class tasks + submissions: teacher dashboard numbers, students, submissions, grades,
// analytics, and the student task list
(function () {
  var API_URL = "api/classroom_tasks.php";

  var taskState = {
    role: "student",
    classrooms: [],
    students: [],
    tasks: [],
    submissions: [],
    metrics: {},
    selectedClassId: "",
    subClassFilter: "",
    subStatusFilter: "",
    fbClassFilter: "",
    fbStatusFilter: ""
  };

  var subPage = 1;
  var SUB_PAGE_SIZE = 10;

  window.classroomTaskState = taskState;

  // the Tasks page's "Turn in" button: show just this class's tasks
  // (app.js has already switched to the Classroom page)
  window.showClassroomClass = function (classId) {
    if (!classId || !findClassById(classId)) return;
    taskState.selectedClassId = String(classId);
    syncAllClassSelects();
    updateCardHighlights();
    filterOtherPostsBySelectedClass();
    renderTeacherTaskSections();
    renderStudentTaskSection();
  };

  // student list: how many tasks each group shows before "Show more", and how many tiles per submission
  // (to do items are full cards, so fewer of them; done ones are one-line rows)
  var TASKS_PER_STEP = { todo: 5, turned: 10, graded: 5 };
  var FILES_SHOWN = 4;
  taskState.studentShown = { todo: TASKS_PER_STEP.todo, turned: TASKS_PER_STEP.turned, graded: TASKS_PER_STEP.graded };
  taskState.studentOpen = { turned: false, graded: false };

  function byId(id) {
    return document.getElementById(id);
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function injectStyles() {
    if (byId("ctask-polish-styles")) return;
    var style = document.createElement("style");
    style.id = "ctask-polish-styles";
    style.textContent = [
      ".ctask-pill { display:inline-flex; align-items:center; gap:0.35rem; padding:0.2rem 0.6rem; border-radius:999px; font-size:0.78rem; font-weight:600; white-space:nowrap; background:var(--surface-hover); color:var(--text-2); }",
      ".ctask-pill--green { background:var(--brand-soft); color:var(--brand); }",
      ".ctask-pill--amber { background:var(--warning-soft); color:var(--warning); }",
      ".ctask-pill--red { background:var(--danger-soft); color:var(--danger); }",
      ".ctask-pill--muted { background:var(--surface-hover); color:var(--text-3); }",
      ".ctask-filter-bar { display:flex; flex-wrap:wrap; gap:0.75rem; align-items:center; margin-bottom:1rem; padding:0.75rem 1rem; border-radius:12px; background:var(--surface); border:1px solid var(--border); }",
      ".ctask-filter-bar .ctask-filter-field { display:grid; gap:4px; flex:1 1 200px; min-width:0; margin:0; }",
      ".ctask-filter-bar .ctask-filter-field > span { color:var(--text-3); font-size:0.8125rem; font-weight:500; }",
      ".ctask-filter-bar select { width:100%; min-width:0; }",
      ".ctask-workspace-banner { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:1rem; padding:1rem 1.25rem; border-radius:14px; background:var(--brand-soft); border:1px solid var(--border); margin-bottom:1rem; }",
      ".ctask-meter-track { width:100%; height:10px; border-radius:999px; background:var(--surface-hover); overflow:hidden; margin-top:0.4rem; }",
      ".ctask-meter-fill { display:block; height:100%; border-radius:999px; background:var(--brand); transition:width 0.3s ease; }",
      ".ctask-class-card-active { outline:2px solid var(--brand) !important; outline-offset:2px; }",
      ".ctask-dropzone { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:0.3rem; padding:1.1rem 1rem; border:2px dashed var(--border); border-radius:12px; background:var(--surface); text-align:center; cursor:pointer; transition:border-color 0.15s ease, background 0.15s ease; }",
      ".ctask-dropzone:hover, .ctask-dropzone:focus-visible { border-color:var(--brand); outline:none; }",
      ".ctask-dropzone.is-dragover { border-color:var(--brand); background:var(--brand-soft); }",
      ".ctask-dropzone[hidden] { display:none; }",
      ".ctask-file-list { display:grid; gap:0.4rem; margin-top:0.5rem; }",
      ".ctask-file-list:empty { display:none; }",
      ".ctask-file-chip { display:flex; align-items:center; justify-content:space-between; gap:0.75rem; padding:0.5rem 0.8rem; border-radius:10px; background:var(--brand-soft); border:1px solid var(--border); }",
      ".ctask-file-chip .ctask-file-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }",
      ".ctask-files { display:flex; flex-wrap:wrap; gap:0.5rem; }",
      ".ctask-file-tile { display:inline-flex; align-items:center; gap:0.6rem; max-width:100%; min-height:44px; padding:4px 12px 4px 4px; border:1px solid var(--border); border-radius:var(--r-md); background:var(--surface); color:var(--text); text-decoration:none; }",
      ".ctask-file-tile:hover { border-color:var(--brand); }",
      ".ctask-file-tile:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }",
      ".ctask-file-thumb { flex:none; display:grid; place-items:center; width:36px; height:36px; border-radius:8px; overflow:hidden; background:var(--surface-hover); color:var(--text-3); }",
      ".ctask-file-thumb img { width:100%; height:100%; object-fit:cover; display:block; }",
      ".ctask-file-thumb .icon { width:18px; height:18px; }",
      ".ctask-file-text { display:grid; min-width:0; line-height:1.3; }",
      ".ctask-file-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:0.875rem; font-weight:600; }",
      ".ctask-file-size { color:var(--text-3); font-size:0.75rem; }",
      /* student task cards */
      ".ctask-section-title { margin:1.5rem 0 0.75rem; font-size:1.05rem; }",
      ".ctask-filter-note { padding:0.5rem 0.5rem 0.5rem 1rem; border-radius:var(--r-md); }",
      ".ctask-filter-note p { margin:0; font-size:0.875rem; }",
      ".ctask-card { display:grid; gap:0.75rem; margin-top:0.75rem; }",
      ".ctask-card-head { display:flex; justify-content:space-between; align-items:flex-start; gap:0.75rem; }",
      ".ctask-card-head h4 { margin:0; font-size:1rem; }",
      ".ctask-meta { margin:0.2rem 0 0; color:var(--text-3); font-size:0.8125rem; }",
      ".ctask-meta .is-late { color:var(--danger); font-weight:600; }",
      ".ctask-meta .is-today { color:var(--warning); font-weight:600; }",
      ".ctask-desc { margin:0; color:var(--text-2); white-space:pre-wrap; overflow-wrap:anywhere; }",
      ".ctask-block { display:grid; gap:0.5rem; padding:0.75rem; border-radius:var(--r-md); background:var(--surface-hover); }",
      ".ctask-block--feedback { background:var(--brand-soft); }",
      ".ctask-block-label { display:flex; justify-content:space-between; gap:0.75rem; margin:0; color:var(--text-3); font-size:0.75rem; font-weight:700; letter-spacing:0.04em; text-transform:uppercase; }",
      ".ctask-block-label span { font-weight:500; letter-spacing:0; text-transform:none; }",
      ".ctask-block p:not(.ctask-block-label) { margin:0; white-space:pre-wrap; overflow-wrap:anywhere; }",
      ".ctask-card-actions { display:flex; }",
      ".ctask-group { margin-top:1rem; }",
      ".ctask-group-title { display:flex; align-items:center; gap:0.5rem; margin:0 0 0.25rem; font-size:0.9375rem; font-weight:700; }",
      "summary.ctask-group-title { min-height:44px; padding:0 0.25rem; border-radius:var(--r-md); cursor:pointer; list-style:none; }",
      "summary.ctask-group-title::-webkit-details-marker, .ctask-row > summary::-webkit-details-marker { display:none; }",
      "summary.ctask-group-title:focus-visible, .ctask-row > summary:focus-visible { outline:2px solid var(--brand); outline-offset:2px; }",
      ".ctask-count { min-width:1.5rem; padding:0.05rem 0.45rem; border-radius:999px; background:var(--surface-hover); color:var(--text-2); font-size:0.75rem; text-align:center; }",
      ".ctask-row-chevron { flex:none; width:18px; height:18px; color:var(--text-3); transition:transform 0.15s ease; }",
      "summary.ctask-group-title .ctask-row-chevron { margin-left:auto; }",
      "details[open] > summary > .ctask-row-chevron { transform:rotate(180deg); }",
      ".ctask-rows { border:1px solid var(--border); border-radius:var(--r-lg); background:var(--surface); overflow:hidden; }",
      ".ctask-row + .ctask-row { border-top:1px solid var(--border); }",
      ".ctask-row > summary { align-items:center; padding:0.75rem 1rem; cursor:pointer; list-style:none; }",
      ".ctask-row > summary:hover { background:var(--surface-hover); }",
      ".ctask-row > summary h4 { font-size:0.9375rem; }",
      ".ctask-row > summary > div { flex:1; min-width:0; }",
      ".ctask-row-body { display:grid; gap:0.75rem; padding:0 1rem 1rem; }",
      ".ctask-more { margin-top:0.75rem; }",
      ".ctask-class-block + .ctask-class-block { margin-top:1.25rem; }",
      ".ctask-class-title { margin:0.5rem 0 0.5rem 0.25rem; color:var(--text-2); font-size:0.8125rem; font-weight:700; }",
      ".ctask-more span { color:var(--text-3); font-weight:500; }",
      "#student-classroom .ctask-files-more { min-height:44px; padding:0 0.9rem; border:1px dashed var(--border); border-radius:var(--r-md); background:transparent; color:var(--text-2); font-weight:600; cursor:pointer; }",
      "#student-classroom .ctask-files-more:hover { border-color:var(--brand); color:var(--text); }",
      "@media (prefers-reduced-motion: reduce) { .ctask-row-chevron { transition:none; } }",
      "@media (max-width: 560px) { .ctask-card-head { flex-direction:column; } .ctask-row > summary { flex-direction:row; flex-wrap:wrap; } }",
      "#ctask-preview { position:fixed; inset:0; z-index:10001; background:rgba(5,8,7,0.95); display:flex; flex-direction:column; }",
      "#ctask-preview[hidden] { display:none; }",
      ".ctask-pv-bar { display:flex; align-items:center; gap:0.75rem; padding:0.75rem 1rem; background:rgba(0,0,0,0.5); border-bottom:1px solid rgba(255,255,255,0.1); }",
      ".ctask-pv-title { flex:1; min-width:0; }",
      ".ctask-pv-name { font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }",
      ".ctask-pv-actions { display:flex; gap:0.5rem; flex-shrink:0; }",
      ".ctask-pv-actions a { text-decoration:none; } #ctask-preview .ctask-pv-actions .btn { min-height:40px; } #ctask-preview .ctask-pv-icon { width:40px; min-width:40px; padding:0; }",
      ".ctask-pv-stage { position:relative; flex:1; min-height:0; display:flex; align-items:center; justify-content:center; padding:1rem 3.5rem; }",
      ".ctask-pv-stage img { max-width:100%; max-height:100%; object-fit:contain; border-radius:6px; background:repeating-conic-gradient(#2a2a2a 0 25%, #333 0 50%) 0 0/20px 20px; }",
      ".ctask-pv-stage iframe { width:100%; height:100%; border:0; border-radius:6px; background:#fff; }",
      ".ctask-pv-stage pre { width:100%; height:100%; margin:0; overflow:auto; padding:1rem; border-radius:8px; background:#0d1117; color:#e6edf3; font-size:0.85rem; line-height:1.5; white-space:pre-wrap; word-break:break-word; tab-size:4; }",
      ".ctask-pv-msg { text-align:center; display:grid; gap:0.6rem; justify-items:center; max-width:420px; }",
      ".ctask-pv-nav { position:absolute; top:50%; transform:translateY(-50%); width:44px; height:44px; display:grid; place-items:center; padding:0; border-radius:999px; border:1px solid rgba(255,255,255,0.2); background:rgba(0,0,0,0.55); color:#fff; font-size:1.3rem; cursor:pointer; }",
      ".ctask-pv-nav:hover, .ctask-pv-nav:focus-visible { border-color:#2ee59d; outline:none; }",
      ".ctask-pv-prev { left:0.6rem; } .ctask-pv-next { right:0.6rem; }",
      "@media (max-width: 640px) { .ctask-pv-stage { padding:0.5rem; } .ctask-pv-nav { top:auto; bottom:0.75rem; transform:none; } .ctask-pv-actions .ctask-pv-newtab { display:none; } }"
    ].join("\n");
    document.head.appendChild(style);
  }

  function showToast(message, isError) {
    var toast = byId("ctask-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.id = "ctask-toast";
      toast.style.cssText = [
        "position:fixed",
        "bottom:1.25rem",
        "right:1.25rem",
        "z-index:10000",
        "padding:0.75rem 1.1rem",
        "border-radius:10px",
        "font-size:0.9rem",
        "font-weight:600",
        "box-shadow:0 12px 30px rgba(0,0,0,0.45)",
        "transition:opacity 0.2s ease"
      ].join(";");
      document.body.appendChild(toast);
    }
    toast.textContent = message;
    toast.style.background = isError ? "#7f1d1d" : "#065f46";
    toast.style.color = "#ecfdf5";
    toast.style.border = isError ? "1px solid #f87171" : "1px solid #2ee59d";
    toast.style.opacity = "1";
    toast.hidden = false;

    clearTimeout(toast._timer);
    toast._timer = setTimeout(function () {
      toast.style.opacity = "0";
      setTimeout(function () {
        toast.hidden = true;
      }, 220);
    }, 3200);
  }

  function showNotice(el, message, isError) {
    if (el) {
      el.textContent = message;
      el.hidden = false;
      el.dataset.tone = isError ? "error" : "success";
    }
    showToast(message, isError);
  }

  // keep these in sync with includes/submission_files.php
  var MAX_FILE_BYTES = 10 * 1024 * 1024;
  var MAX_FILES = 10;
  var MAX_BATCH_BYTES = 35 * 1024 * 1024; // stays under PHP's post_max_size (40M on XAMPP)
  var ALLOWED_EXT = [
    "pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "odt", "ods", "odp", "rtf",
    "txt", "md", "csv",
    "png", "jpg", "jpeg", "gif", "webp",
    "zip", "rar", "7z",
    "py", "java", "c", "cpp", "h", "cs", "js", "ts", "html", "css", "php", "sql", "json"
  ];

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  // which files the in-page viewer can show. keep in sync with includes/submission_files.php
  var PREVIEW_IMAGE = ["png", "jpg", "jpeg", "gif", "webp"];
  var PREVIEW_TEXT = ["txt", "md", "csv", "json", "py", "java", "c", "cpp", "h", "cs", "js", "ts", "html", "css", "php", "sql"];
  var TEXT_PREVIEW_LIMIT = 300000; // characters

  // every attachment rendered so far, by id, so the viewer knows names/sizes
  var fileRegistry = {};

  function fileExt(name) {
    var s = String(name || "");
    return s.indexOf(".") === -1 ? "" : s.split(".").pop().toLowerCase();
  }

  function previewKind(name) {
    var ext = fileExt(name);
    if (PREVIEW_IMAGE.indexOf(ext) !== -1) return "image";
    if (ext === "pdf") return "pdf";
    if (PREVIEW_TEXT.indexOf(ext) !== -1) return "text";
    return "";
  }

  // ids starting with "t" are files the teacher attached to a task (see attachmentsOf),
  // the rest are students' submission files
  function fileUrl(id, inline) {
    var s = String(id);
    var query = s.charAt(0) === "t" ? "task_file=" + encodeURIComponent(s.slice(1)) : "id=" + encodeURIComponent(s);
    return "api/submission_file.php?" + query + (inline ? "&inline=1" : "");
  }

  // the teacher's files on a task, with ids the viewer can't mix up with submission files
  function attachmentsOf(t) {
    return (Array.isArray(t && t.attachments) ? t.attachments : []).map(function (f) {
      return { id: "t" + f.id, file_name: f.file_name, file_size: f.file_size };
    });
  }

  // "Files from your teacher" block on a task, or "" when there are none
  function attachmentsHtml(t, label, max) {
    var files = attachmentsOf(t);
    if (!files.length) return "";
    return (
      '<div class="ctask-block"><p class="ctask-block-label">' + escapeHtml(label) +
      "<span>" + files.length + (files.length === 1 ? " file" : " files") + "</span></p>" +
      fileLinksHtml(files, max) +
      "</div>"
    );
  }

  // a "drag files here or browse" box with a list of picked files, for any form.
  // returns { files(): File[], reset(), refresh() }. onError(message) shows problems ("" clears them).
  // existing(): how many files the thing already has (Edit task), so the 10-file limit counts them too;
  // call refresh() when that number changes
  function createFilePicker(container, onError, existing) {
    var already = function () { return existing ? Math.max(0, existing()) : 0; };
    var overLimit = false;
    var inputId = "ctask-picker-" + Math.random().toString(36).slice(2, 8);
    var picked = [];
    container.innerHTML =
      '<div class="ctask-dropzone" role="button" tabindex="0" aria-describedby="' + inputId + '-hint">' +
      '  <svg class="icon" aria-hidden="true"><use href="#i-file" /></svg>' +
      "  <div><strong>Drag files here</strong> or click to browse</div>" +
      '  <div class="section-note" id="' + inputId + '-hint"></div>' +
      "</div>" +
      '<input id="' + inputId + '" type="file" multiple hidden accept="' +
      ALLOWED_EXT.map(function (e) { return "." + e; }).join(",") + '" />' +
      '<div class="ctask-file-list"></div>';
    var dropzone = container.querySelector(".ctask-dropzone");
    var input = container.querySelector("input[type=file]");
    var list = container.querySelector(".ctask-file-list");
    var hint = byId(inputId + "-hint");

    function render() {
      list.innerHTML = picked
        .map(function (f, i) {
          return (
            '<div class="ctask-file-chip"><span class="ctask-file-name">' + escapeHtml(f.name) +
            ' <span class="section-note">(' + formatBytes(f.size) + ")</span></span>" +
            '<button type="button" class="classroom-button" data-picker-remove="' + i +
            '" aria-label="Remove ' + escapeHtml(f.name) + '">Remove</button></div>'
          );
        })
        .join("");
      var total = already() + picked.length;
      dropzone.hidden = total >= MAX_FILES;
      dropzone.setAttribute("aria-label", "Choose files to attach, or drag them here");
      hint.textContent =
        "PDF, Word, PowerPoint, Excel, images, code or ZIP · up to 10 MB each" +
        (total ? " · " + total + " of " + MAX_FILES + " files" : "");
      // removing an existing file can leave too many new ones picked
      if (total > MAX_FILES) {
        overLimit = true;
        onError("A task can have up to " + MAX_FILES + " files. Remove " + (total - MAX_FILES) + " or put them in a ZIP.");
      } else if (overLimit) {
        overLimit = false;
        onError("");
      }
    }

    function take(fileList) {
      var problems = [];
      var bytes = picked.reduce(function (sum, f) { return sum + f.size; }, 0);
      Array.prototype.slice.call(fileList || []).forEach(function (file) {
        var problem = checkFile(file);
        if (!problem && already() + picked.length >= MAX_FILES) problem = "You can attach up to " + MAX_FILES + " files. Put the rest in a ZIP.";
        if (!problem && bytes + file.size > MAX_BATCH_BYTES) problem = "That's too much to upload at once (35 MB max). Put some files in a ZIP or share a link instead.";
        var dup = picked.some(function (f) { return f.name === file.name && f.size === file.size; });
        if (problem) {
          if (problems.indexOf(problem) === -1) problems.push(problem);
        } else if (!dup) {
          picked.push(file);
          bytes += file.size;
        }
      });
      onError(problems.join(" "));
      render();
    }

    dropzone.addEventListener("click", function () { input.click(); });
    dropzone.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener("change", function () {
      take(input.files);
      input.value = "";
    });
    ["dragenter", "dragover"].forEach(function (evt) {
      dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        dropzone.classList.add("is-dragover");
      });
    });
    ["dragleave", "drop"].forEach(function (evt) {
      dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        dropzone.classList.remove("is-dragover");
      });
    });
    dropzone.addEventListener("drop", function (e) { take(e.dataTransfer && e.dataTransfer.files); });
    list.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-picker-remove]");
      if (!btn) return;
      picked.splice(Number(btn.getAttribute("data-picker-remove")), 1);
      onError("");
      render();
      (list.querySelector("[data-picker-remove]") || dropzone).focus();
    });
    render();

    return {
      files: function () { return picked.slice(); },
      reset: function () {
        picked = [];
        render();
      },
      refresh: render
    };
  }

  // f = { id, file_name, file_size } from the API. group = ids the viewer can flip through.
  // one tile per file: a thumbnail for images, a file icon otherwise. clicking opens the viewer
  function fileLinkHtml(f, group) {
    if (!f || !f.id) return "";
    fileRegistry[f.id] = f;
    var thumb =
      previewKind(f.file_name) === "image"
        ? '<img loading="lazy" alt="" src="' + fileUrl(f.id, true) + '">'
        : '<svg class="icon" aria-hidden="true"><use href="#i-file" /></svg>';
    return (
      '<a class="ctask-file-tile" href="' +
      fileUrl(f.id, false) +
      '" data-preview-file="' +
      escapeHtml(f.id) +
      '" data-preview-group="' +
      escapeHtml((group || [f.id]).join(",")) +
      '" title="' +
      escapeHtml(f.file_name) +
      '"><span class="ctask-file-thumb">' +
      thumb +
      '</span><span class="ctask-file-text"><span class="ctask-file-name">' +
      escapeHtml(f.file_name) +
      "</span>" +
      (f.file_size ? '<span class="ctask-file-size">' + formatBytes(f.file_size) + "</span>" : "") +
      "</span></a>"
    );
  }

  // max = how many tiles to show before a "+N more" button (the viewer still flips through all of them)
  function fileLinksHtml(files, max) {
    if (!Array.isArray(files) || !files.length) return "";
    var group = files.map(function (f) { return f.id; });
    var extra = max && files.length > max + 1 ? files.length - max : 0;
    return (
      '<div class="ctask-files">' +
      files
        .map(function (f, i) {
          var tile = fileLinkHtml(f, group);
          return extra && i >= max ? tile.replace("<a ", "<a hidden ") : tile;
        })
        .join("") +
      (extra ? '<button type="button" class="ctask-files-more" data-ctask-files-more>+' + extra + " more</button>" : "") +
      "</div>"
    );
  }

  // 100.00 -> "100", 92.50 -> "92.5"
  function scoreText(v) {
    var n = Number(v);
    return isNaN(n) ? String(v == null ? "" : v) : String(Math.round(n * 100) / 100);
  }

  // YYYY-MM-DD on this device's clock
  function localToday() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // "2026-12-12" -> "Dec 12, 2026"
  function dateText(d) {
    var t = new Date(String(d) + "T00:00:00");
    return isNaN(t) ? String(d) : t.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }

  // "2026-12-06 15:06:14" -> "Dec 6, 3:06 PM", like the Logs page
  function dateTimeText(d) {
    if (!d) return "";
    var t = new Date(String(d).replace(" ", "T"));
    return isNaN(t)
      ? String(d)
      : t.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }

  var preview = { group: [], index: 0, token: 0, returnFocus: null };

  function ensurePreviewRoot() {
    var root = byId("ctask-preview");
    if (root) return root;
    root = document.createElement("div");
    root.id = "ctask-preview";
    root.hidden = true;
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-labelledby", "ctask-pv-name");
    root.innerHTML = [
      '<div class="ctask-pv-bar">',
      '  <div class="ctask-pv-title">',
      '    <div class="ctask-pv-name" id="ctask-pv-name"></div>',
      '    <div class="section-note" id="ctask-pv-meta"></div>',
      "  </div>",
      '  <div class="ctask-pv-actions">',
      '    <a class="btn ctask-pv-newtab" id="ctask-pv-newtab" target="_blank" rel="noopener"><svg class="icon" aria-hidden="true"><use href="#i-link" /></svg>Open in new tab</a>',
      '    <a class="btn" id="ctask-pv-download"><svg class="icon" aria-hidden="true"><use href="#i-download" /></svg>Download</a>',
      '    <button type="button" class="btn ctask-pv-icon" id="ctask-pv-close" aria-label="Close preview"><svg class="icon" aria-hidden="true"><use href="#i-x" /></svg></button>',
      "  </div>",
      "</div>",
      '<div class="ctask-pv-stage" id="ctask-pv-stage">',
      '  <button type="button" class="ctask-pv-nav ctask-pv-prev" id="ctask-pv-prev" aria-label="Previous file"><svg class="icon" aria-hidden="true"><use href="#i-arrow-left" /></svg></button>',
      '  <div id="ctask-pv-content" style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;"></div>',
      '  <button type="button" class="ctask-pv-nav ctask-pv-next" id="ctask-pv-next" aria-label="Next file"><svg class="icon" aria-hidden="true"><use href="#i-arrow-right" /></svg></button>',
      "</div>"
    ].join("\n");
    document.body.appendChild(root);

    byId("ctask-pv-close").addEventListener("click", closePreview);
    byId("ctask-pv-prev").addEventListener("click", function () { stepPreview(-1); });
    byId("ctask-pv-next").addEventListener("click", function () { stepPreview(1); });
    // click on the dark area around the file closes it
    byId("ctask-pv-stage").addEventListener("click", function (e) {
      if (e.target === this || e.target.id === "ctask-pv-content") closePreview();
    });
    document.addEventListener("keydown", function (e) {
      if (root.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        closePreview();
      } else if (e.key === "ArrowLeft") {
        stepPreview(-1);
      } else if (e.key === "ArrowRight") {
        stepPreview(1);
      }
    });
    return root;
  }

  function previewMessageHtml(icon, text, id) {
    return (
      '<div class="ctask-pv-msg"><div style="font-size:2.4rem;line-height:1;">' +
      icon +
      "</div><div>" +
      text +
      '</div><a class="classroom-button classroom-primary" href="' +
      fileUrl(id, false) +
      '">Download file</a></div>'
    );
  }

  function renderPreview() {
    var id = preview.group[preview.index];
    var f = fileRegistry[id] || { id: id, file_name: "File", file_size: 0 };
    var kind = previewKind(f.file_name);
    var token = ++preview.token;
    var content = byId("ctask-pv-content");

    byId("ctask-pv-name").textContent = f.file_name;
    byId("ctask-pv-meta").textContent =
      (f.context ? f.context + " • " : "") +
      (f.file_size ? formatBytes(f.file_size) : "") +
      (preview.group.length > 1 ? (f.file_size ? " • " : "") + (preview.index + 1) + " of " + preview.group.length : "");
    byId("ctask-pv-download").href = fileUrl(id, false);
    var newTab = byId("ctask-pv-newtab");
    // style.display, not hidden: .btn sets its own display
    newTab.style.display = kind ? "" : "none";
    newTab.href = kind ? fileUrl(id, true) : "#";
    var navDisplay = preview.group.length < 2 ? "none" : "";
    byId("ctask-pv-prev").style.display = navDisplay;
    byId("ctask-pv-next").style.display = navDisplay;

    var cantShow = function () {
      if (token !== preview.token) return;
      content.innerHTML = previewMessageHtml("⚠️", "This file couldn't be previewed. You can still download it.", id);
    };

    if (kind === "image") {
      var img = document.createElement("img");
      img.alt = f.file_name;
      img.onerror = cantShow;
      img.src = fileUrl(id, true);
      content.innerHTML = "";
      content.appendChild(img);
    } else if (kind === "pdf") {
      var frame = document.createElement("iframe");
      frame.title = f.file_name;
      frame.src = fileUrl(id, true);
      content.innerHTML = "";
      content.appendChild(frame);
    } else if (kind === "text") {
      content.innerHTML = '<div class="section-note">Loading preview…</div>';
      fetch(fileUrl(id, true), { credentials: "same-origin" })
        .then(function (res) {
          if (!res.ok || (res.headers.get("Content-Type") || "").indexOf("text/plain") !== 0) {
            throw new Error("no preview");
          }
          return res.text();
        })
        .then(function (text) {
          if (token !== preview.token) return;
          var pre = document.createElement("pre");
          pre.textContent =
            text.length > TEXT_PREVIEW_LIMIT
              ? text.slice(0, TEXT_PREVIEW_LIMIT) + "\n\n… (preview cut off here, download the file to see the rest)"
              : text;
          content.innerHTML = "";
          content.appendChild(pre);
        })
        .catch(cantShow);
    } else {
      var ext = fileExt(f.file_name);
      content.innerHTML = previewMessageHtml(
        "📄",
        "Preview isn't available for " + (ext ? "." + escapeHtml(ext) + " files" : "this file") + ". Download it to open it.",
        id
      );
    }
  }

  function openPreview(fileId, group) {
    var root = ensurePreviewRoot();
    preview.group = group && group.length ? group : [fileId];
    preview.index = Math.max(0, preview.group.indexOf(String(fileId)));
    if (!root.hidden) {
      renderPreview();
      return;
    }
    preview.returnFocus = document.activeElement;
    root.hidden = false;
    document.body.style.overflow = "hidden";
    renderPreview();
    byId("ctask-pv-close").focus();
  }

  function stepPreview(delta) {
    if (preview.group.length < 2) return;
    preview.index = (preview.index + delta + preview.group.length) % preview.group.length;
    renderPreview();
  }

  function closePreview() {
    var root = byId("ctask-preview");
    if (!root || root.hidden) return;
    preview.token++;
    root.hidden = true;
    byId("ctask-pv-content").innerHTML = ""; // stops a PDF/large image from staying loaded
    document.body.style.overflow = "";
    if (preview.returnFocus && preview.returnFocus.focus) preview.returnFocus.focus();
  }

  // any attachment link or thumbnail on the page opens the viewer. ctrl/cmd/shift/middle click
  // still behave like a normal link (download)
  document.addEventListener("click", function (e) {
    var trigger = e.target.closest && e.target.closest("[data-preview-file]");
    if (!trigger) return;
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    var group = String(trigger.getAttribute("data-preview-group") || "")
      .split(",")
      .filter(Boolean);
    openPreview(String(trigger.getAttribute("data-preview-file")), group);
  });

  function checkFile(file) {
    var label = '"' + file.name + '"';
    var ext = String(file.name || "").split(".").pop().toLowerCase();
    if (file.name.indexOf(".") === -1 || ALLOWED_EXT.indexOf(ext) === -1) {
      return label + " is a file type that is not allowed. Try PDF, Word, PowerPoint, Excel, images, text/code or a ZIP.";
    }
    if (file.size <= 0) return label + " is empty.";
    if (file.size > MAX_FILE_BYTES) return label + " is too big. The limit is 10 MB per file.";
    return "";
  }

  function postTaskAction(payload) {
    var isForm = typeof FormData !== "undefined" && payload instanceof FormData;
    return fetch(API_URL, {
      method: "POST",
      headers: isForm ? {} : { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: isForm ? payload : JSON.stringify(payload)
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok || !data || !data.ok) {
          throw new Error((data && data.message) ? data.message : "Request failed.");
        }
        return data;
      });
    });
  }

  function ensureModalRoot() {
    var overlay = byId("ctask-modal-overlay");
    if (overlay) return overlay;

    overlay = document.createElement("div");
    overlay.id = "ctask-modal-overlay";
    overlay.hidden = true;
    overlay.style.cssText = [
      "position:fixed",
      "inset:0",
      "z-index:9999",
      "background:rgba(0,0,0,0.74)",
      "display:none",
      "align-items:center",
      "justify-content:center",
      "padding:1rem"
    ].join(";");

    overlay.innerHTML = [
      '<div id="ctask-modal-card" class="content-card classroom-form" style="width:100%;max-width:520px;margin:0;box-shadow:0 20px 50px rgba(0,0,0,0.65);">',
      '  <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;">',
      '    <h3 id="ctask-modal-title" style="margin:0;"></h3>',
      '    <button type="button" id="ctask-modal-close" class="classroom-button" aria-label="Close">✕</button>',
      "  </div>",
      '  <p id="ctask-modal-subtitle" class="section-note" style="margin:0;"></p>',
      '  <p id="ctask-modal-error" class="section-note" style="display:none;color:#f87171;margin:0;"></p>',
      '  <div id="ctask-modal-body" style="display:grid;gap:0.85rem;"></div>',
      '  <div style="display:flex;justify-content:flex-end;gap:0.6rem;margin-top:0.5rem;">',
      '    <button type="button" id="ctask-modal-cancel" class="classroom-button">Cancel</button>',
      '    <button type="button" id="ctask-modal-save" class="classroom-button classroom-primary">Save</button>',
      "  </div>",
      "</div>"
    ].join("\n");

    document.body.appendChild(overlay);

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closeModal();
    });
    // a file dropped just outside the drop box would otherwise open in the tab and lose the form
    ["dragover", "drop"].forEach(function (evt) {
      overlay.addEventListener(evt, function (e) {
        e.preventDefault();
      });
    });
    byId("ctask-modal-close").addEventListener("click", closeModal);
    byId("ctask-modal-cancel").addEventListener("click", closeModal);

    return overlay;
  }

  function closeModal() {
    var overlay = byId("ctask-modal-overlay");
    if (!overlay) return;
    overlay.hidden = true;
    overlay.style.display = "none";
  }

  function setModalError(msg) {
    var errEl = byId("ctask-modal-error");
    if (!errEl) return;
    if (!msg) {
      errEl.style.display = "none";
      errEl.textContent = "";
    } else {
      errEl.style.display = "block";
      errEl.textContent = msg;
    }
  }

  function openModal(opts) {
    var overlay = ensureModalRoot();
    setModalError("");
    byId("ctask-modal-title").textContent = opts.title || "";
    var subEl = byId("ctask-modal-subtitle");
    subEl.textContent = opts.subtitle || "";
    subEl.style.display = opts.subtitle ? "block" : "none";

    var bodyEl = byId("ctask-modal-body");
    bodyEl.innerHTML = opts.bodyHtml || "";

    var saveBtn = byId("ctask-modal-save");
    saveBtn.textContent = opts.saveLabel || "Save";
    saveBtn.style.background = opts.danger ? "#991b1b" : "";
    saveBtn.style.borderColor = opts.danger ? "#f87171" : "";
    saveBtn.onclick = function () {
      setModalError("");
      if (typeof opts.onSave === "function") {
        opts.onSave(bodyEl);
      }
    };

    overlay.hidden = false;
    overlay.style.display = "flex";

    var firstInput = bodyEl.querySelector("textarea, input");
    if (firstInput) {
      setTimeout(function () {
        firstInput.focus();
      }, 30);
    }
  }

  function getAvailableClasses() {
    if (Array.isArray(taskState.classrooms) && taskState.classrooms.length) {
      return taskState.classrooms;
    }
    if (window.classroomState && Array.isArray(window.classroomState.classrooms)) {
      return window.classroomState.classrooms;
    }
    return [];
  }

  function getAvailableStudents() {
    if (Array.isArray(taskState.students) && taskState.students.length) {
      return taskState.students;
    }
    if (window.classroomState && Array.isArray(window.classroomState.students)) {
      return window.classroomState.students;
    }
    return [];
  }

  function findClassById(id) {
    var classes = getAvailableClasses();
    for (var i = 0; i < classes.length; i++) {
      if (String(classes[i].id) === String(id)) return classes[i];
    }
    return null;
  }

  function duePillHtml(dueDate, isCompleted) {
    if (!dueDate) {
      return '<span class="ctask-pill ctask-pill--muted">No due date</span>';
    }
    if (isCompleted) {
      return '<span class="ctask-pill ctask-pill--green">Due ' + escapeHtml(dateText(dueDate)) + "</span>";
    }
    var today = localToday();
    if (dueDate < today) {
      return '<span class="ctask-pill ctask-pill--red">Past due • ' + escapeHtml(dateText(dueDate)) + "</span>";
    }
    if (dueDate === today) {
      return '<span class="ctask-pill ctask-pill--amber">Due today' + "</span>";
    }
    return '<span class="ctask-pill ctask-pill--muted">Due ' + escapeHtml(dateText(dueDate)) + "</span>";
  }

  // due date as text for a meta line: red when late, amber when due today (only while not done)
  function dueTextHtml(dueDate, isCompleted) {
    if (!dueDate) return "No due date";
    var today = localToday();
    if (!isCompleted && dueDate < today) return '<span class="is-late">Past due · ' + escapeHtml(dateText(dueDate)) + "</span>";
    if (!isCompleted && dueDate === today) return '<span class="is-today">Due today</span>';
    return "Due " + escapeHtml(dateText(dueDate));
  }

  function syncAllClassSelects() {
    var classes = getAvailableClasses();
    var assignSelect = byId("ctask-classroom-id");
    if (assignSelect) {
      var desiredVal = taskState.selectedClassId || assignSelect.value;
      if (!classes.length) {
        assignSelect.innerHTML = '<option value="">Create a class first</option>';
      } else {
        assignSelect.innerHTML = classes
          .map(function (c) {
            return (
              '<option value="' +
              escapeHtml(c.id) +
              '">' +
              escapeHtml(c.class_code) +
              " — " +
              escapeHtml(c.title) +
              "</option>"
            );
          })
          .join("");
        if (desiredVal) assignSelect.value = String(desiredVal);
      }
    }

    var postSelect = byId("post-classroom-id");
    if (postSelect && taskState.selectedClassId) {
      postSelect.value = String(taskState.selectedClassId);
    }
  }

  function updateCardHighlights() {
    var cards = document.querySelectorAll("#student-classroom .content-card");
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      var cid = card.dataset.ctaskClassId;
      if (!cid) continue;
      var active = !!taskState.selectedClassId && String(taskState.selectedClassId) === String(cid);
      card.classList.toggle("ctask-class-card-active", active);
      card.setAttribute("aria-pressed", active ? "true" : "false");
    }
  }

  function filterOtherPostsBySelectedClass() {
    var containers = [byId("teacher-post-list"), byId("student-post-list")];
    var selected = taskState.selectedClassId ? findClassById(taskState.selectedClassId) : null;

    for (var c = 0; c < containers.length; c++) {
      var list = containers[c];
      if (!list) continue;
      var items = list.children;
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (!selected) {
          item.style.display = "";
        } else {
          var txt = item.textContent || "";
          var matches =
            txt.indexOf(selected.class_code) !== -1 || txt.indexOf(selected.title) !== -1;
          item.style.display = matches ? "" : "none";
        }
      }
    }
  }

  function bindClassCards() {
    var cards = document.querySelectorAll("#student-classroom .content-card");
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      if (card.dataset.ctaskBound === "1") continue;

      // class cards carry data-class-id (js/classroom.js)
      var found = card.dataset.classId ? findClassById(card.dataset.classId) : null;
      if (!found) continue;

      card.dataset.ctaskBound = "1";
      card.dataset.ctaskClassId = String(found.id);
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.setAttribute("aria-label", found.title + ": show only this class's tasks");

      (function (el, classObj) {
        el.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            el.click();
          }
        });
        el.addEventListener("click", function (e) {
          if (e.target && e.target.closest("button, a, input, select, textarea")) return;
          var nextId = String(classObj.id);
          taskState.selectedClassId = taskState.selectedClassId === nextId ? "" : nextId;
          syncAllClassSelects();
          updateCardHighlights();
          filterOtherPostsBySelectedClass();
          renderTeacherTaskSections();
          renderStudentTaskSection();
        });
      })(card, found);
    }
    updateCardHighlights();
    filterOtherPostsBySelectedClass();
  }

  function renderWorkspaceBanner(targetParent, isTeacher) {
    if (!targetParent) return;
    var bannerId = isTeacher ? "teacher-class-workspace-banner" : "student-class-workspace-banner";
    var banner = byId(bannerId);

    if (!taskState.selectedClassId) {
      if (banner) banner.remove();
      return;
    }

    var cls = findClassById(taskState.selectedClassId);
    if (!cls) {
      if (banner) banner.remove();
      return;
    }

    if (!banner) {
      banner = document.createElement("div");
      banner.id = bannerId;
      banner.className = "ctask-workspace-banner";
      targetParent.insertBefore(banner, targetParent.firstChild);
    }

    var classTasks = taskState.tasks.filter(function (t) {
      return String(t.classroom_id) === String(cls.id);
    });

    var metaParts = [escapeHtml(cls.class_code)];
    if (cls.subject) metaParts.push(escapeHtml(cls.subject));
    if (cls.section) metaParts.push(escapeHtml(cls.section));
    metaParts.push(classTasks.length + " assigned task" + (classTasks.length === 1 ? "" : "s"));

    // students get a slim filter line: the class card above is already highlighted
    if (!isTeacher) {
      banner.className = "ctask-workspace-banner ctask-filter-note";
      banner.innerHTML =
        "<p>Showing <strong>" + escapeHtml(cls.title) + "</strong> · " +
        classTasks.length + " task" + (classTasks.length === 1 ? "" : "s") + "</p>" +
        '<button type="button" class="classroom-button" data-clear-class-ws="1">Show all classes</button>';
    } else banner.innerHTML = [
      "<div>",
      '  <div class="section-note" style="margin-bottom:0.2rem;">Active class workspace</div>',
      '  <h3 style="margin:0 0 0.25rem 0;">' + escapeHtml(cls.title) + "</h3>",
      '  <div class="section-note">' + metaParts.join(" • ") + "</div>",
      "</div>",
      '<div style="display:flex;gap:0.5rem;align-items:center;">',
      '  <button type="button" class="classroom-button" data-clear-class-ws="1">Show all classes</button>',
      "</div>"
    ].join("\n");

    var clearBtn = banner.querySelector("[data-clear-class-ws]");
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        taskState.selectedClassId = "";
        syncAllClassSelects();
        updateCardHighlights();
        filterOtherPostsBySelectedClass();
        renderTeacherTaskSections();
        renderStudentTaskSection();
      });
    }
  }

  function handleGradeSubmission(submissionId) {
    var sub = null;
    for (var i = 0; i < taskState.submissions.length; i++) {
      if (Number(taskState.submissions[i].id) === Number(submissionId)) {
        sub = taskState.submissions[i];
        break;
      }
    }
    if (!sub) return;

    var maxScore = sub.max_score != null ? sub.max_score : 100;
    // the teacher grades the work itself; the system takes any late penalty off afterwards
    var defaultScore = sub.raw_score != null ? String(Number(sub.raw_score)) : sub.score != null ? String(sub.score) : "";
    var latePct = Number(sub.is_late) && sub.late_policy === "penalty"
      ? Math.min(100, Number(sub.days_late) * Number(sub.late_penalty_pct || 0)) : 0;
    var defaultFeedback = sub.feedback != null ? String(sub.feedback) : "";

    openModal({
      title: "Review & Grade Submission",
      subtitle: sub.student_name + " • " + sub.classroom_title + " • " + sub.task_title,
      saveLabel: "Save Grade",
      bodyHtml: [
        '<div style="padding:0.75rem;border-radius:8px;background:rgba(255,255,255,0.04);">',
        '  <div class="section-note" style="margin-bottom:0.35rem;">Student Submission</div>',
        sub.submission_text
          ? '  <div style="white-space:pre-wrap;word-break:break-word;">' + escapeHtml(sub.submission_text) + "</div>"
          : "",
        sub.files && sub.files.length
          ? '  <div style="margin-top:' + (sub.submission_text ? "0.6rem" : "0") + ';">' +
            fileLinksHtml(sub.files) +
            "</div>"
          : "",
        "</div>",
        "<div>",
        Number(sub.is_late)
          ? '  <p class="ctask-late-note" role="note">Turned in ' + escapeHtml(sub.days_late) + " day(s) late. " +
            (latePct ? "The system takes " + latePct + "% off the score you give (" + escapeHtml(sub.late_penalty_pct) + "% per day)." : "No late penalty for this task.") + "</p>"
          : "",
        '  <label for="ctask-modal-score">Score for the work (0 – ' + escapeHtml(maxScore) + ")</label>",
        '  <input id="ctask-modal-score" type="number" min="0" max="' + escapeHtml(maxScore) + '" step="0.5" value="' + escapeHtml(defaultScore) + '" required />',
        latePct ? '  <p class="section-note" id="ctask-modal-final" aria-live="polite"></p>' : "",
        "</div>",
        "<div>",
        '  <label for="ctask-modal-feedback">Feedback (optional)</label>',
        '  <textarea id="ctask-modal-feedback" rows="3" placeholder="Add comments or grade notes...">' + escapeHtml(defaultFeedback) + "</textarea>",
        "</div>"
      ].join("\n"),
      onSave: function () {
        var scoreVal = ((byId("ctask-modal-score") || {}).value || "").trim();
        var feedbackVal = ((byId("ctask-modal-feedback") || {}).value || "").trim();
        var notice = byId("classroom-notice");

        postTaskAction({
          action: "grade_submission",
          submission_id: Number(submissionId),
          score: scoreVal,
          feedback: feedbackVal
        })
          .then(function (data) {
            closeModal();
            showNotice(notice, data.message || "Grade saved!", false);
            // the gradebook (teacher_classroom.js) redraws on this
            window.dispatchEvent(new CustomEvent("studyhub:work-graded", { detail: { submissionId: Number(submissionId) } }));
            return loadClassroomTasks();
          })
          .catch(function (err) {
            setModalError(err.message);
          });
      }
    });

    // late work: show the final score the system will record as the teacher types
    var scoreInput = byId("ctask-modal-score");
    var finalNote = byId("ctask-modal-final");
    if (latePct && scoreInput && finalNote) {
      var showFinal = function () {
        var raw = Number(scoreInput.value);
        finalNote.textContent = scoreInput.value === "" || isNaN(raw)
          ? "Final score after the " + latePct + "% late penalty appears here."
          : "Final score: " + (Math.round(raw * (1 - latePct / 100) * 100) / 100) + " / " + maxScore +
            " (" + raw + " − " + latePct + "% late penalty)";
      };
      scoreInput.addEventListener("input", showFinal);
      showFinal();
    }
  }

  function getFilteredTasks() {
    if (!taskState.selectedClassId) return taskState.tasks;
    return taskState.tasks.filter(function (t) {
      return String(t.classroom_id) === String(taskState.selectedClassId);
    });
  }

  function ensureTableFilterBar(tableEl, barId, classStateKey, statusStateKey, onChange) {
    if (!tableEl || !tableEl.parentNode) return;
    var bar = byId(barId);
    var classes = getAvailableClasses();

    if (!bar) {
      bar = document.createElement("div");
      bar.id = barId;
      bar.className = "ctask-filter-bar";
      tableEl.parentNode.insertBefore(bar, tableEl);
    }

    var classOptions = ['<option value="">All Classes</option>']
      .concat(
        classes.map(function (c) {
          return (
            '<option value="' +
            escapeHtml(c.id) +
            '">' +
            escapeHtml(c.class_code) +
            " — " +
            escapeHtml(c.title) +
            "</option>"
          );
        })
      )
      .join("");

    bar.innerHTML = [
      '<label class="ctask-filter-field">',
      '  <span>Class</span>',
      '  <select data-filter-class="1">' + classOptions + "</select>",
      "</label>",
      '<label class="ctask-filter-field">',
      '  <span>Status</span>',
      '  <select data-filter-status="1">',
      '    <option value="">All Statuses</option>',
      '    <option value="submitted">Pending Review</option>',
      '    <option value="graded">Graded</option>',
      "  </select>",
      "</label>"
    ].join("\n");

    var clsSelect = bar.querySelector("[data-filter-class]");
    var stSelect = bar.querySelector("[data-filter-status]");
    clsSelect.value = taskState[classStateKey] || "";
    stSelect.value = taskState[statusStateKey] || "";

    clsSelect.addEventListener("change", function () {
      taskState[classStateKey] = this.value;
      if (classStateKey === "subClassFilter") subPage = 1;
      onChange();
    });
    stSelect.addEventListener("change", function () {
      taskState[statusStateKey] = this.value;
      if (statusStateKey === "subStatusFilter") subPage = 1;
      onChange();
    });
  }

  function paginateSubmissions(items, renderRowsFn) {
    var total = items.length;
    var totalPages = Math.max(1, Math.ceil(total / SUB_PAGE_SIZE));
    if (subPage > totalPages) subPage = totalPages;
    if (subPage < 1) subPage = 1;

    var start = (subPage - 1) * SUB_PAGE_SIZE;
    var slice = items.slice(start, start + SUB_PAGE_SIZE);

    renderRowsFn(slice);

    var pager = byId("teacher-submissions-pagination");
    if (!pager) return;

    if (total <= SUB_PAGE_SIZE) {
      pager.innerHTML = "";
      return;
    }

    pager.innerHTML =
      '<button type="button" class="btn" data-sub-page="' + (subPage - 1) + '"' + (subPage <= 1 ? " disabled" : "") + ">Previous</button>" +
      "<span>Page " + subPage + " of " + totalPages + " (" + total + " submissions)</span>" +
      '<button type="button" class="btn" data-sub-page="' + (subPage + 1) + '"' + (subPage >= totalPages ? " disabled" : "") + ">Next</button>";
  }

  function renderDeduplicatedStudents() {
    var studentRowsEl = byId("teacher-student-rows");
    if (!studentRowsEl) return;

    var roster = getAvailableStudents();

    if (!roster.length) {
      studentRowsEl.innerHTML =
        '<tr><td colspan="3" class="section-note">No students have joined your classes yet.</td></tr>';
      return;
    }

    var byStudent = {};
    var order = [];

    for (var i = 0; i < roster.length; i++) {
      var st = roster[i];
      var sid = String(st.id);
      if (!byStudent[sid]) {
        byStudent[sid] = {
          id: st.id,
          name: st.name,
          classes: [],
          classIds: {}
        };
        order.push(sid);
      }
      var cid = String(st.classroom_id || "");
      if (cid && !byStudent[sid].classIds[cid]) {
        byStudent[sid].classIds[cid] = true;
        byStudent[sid].classes.push(st.classroom_title || "Class #" + cid);
      }
    }

    studentRowsEl.innerHTML = order
      .map(function (sid) {
        var entry = byStudent[sid];
        var subCount = 0;
        var revCount = 0;
        var assignedTotal = 0;

        for (var t = 0; t < taskState.tasks.length; t++) {
          if (entry.classIds[String(taskState.tasks[t].classroom_id)]) {
            assignedTotal++;
          }
        }

        for (var j = 0; j < taskState.submissions.length; j++) {
          var item = taskState.submissions[j];
          if (Number(item.student_id) === Number(entry.id)) {
            subCount++;
            if (item.status === "graded") revCount++;
          }
        }

        var badgesHtml = entry.classes
          .map(function (cTitle) {
            return '<span class="ctask-pill ctask-pill--muted">' + escapeHtml(cTitle) + "</span>";
          })
          .join(" ");

        var submittedText =
          assignedTotal > 0 ? subCount + " / " + assignedTotal : String(subCount);

        return [
          "<tr>",
          "  <td>",
          "    <div><strong>" + escapeHtml(entry.name) + "</strong></div>",
          '    <div style="display:flex;flex-wrap:wrap;gap:0.35rem;margin-top:0.3rem;">' + badgesHtml + "</div>",
          "  </td>",
          "  <td>" + submittedText + "</td>",
          "  <td>" + revCount + "</td>",
          "</tr>"
        ].join("\n");
      })
      .join("");
  }

  function renderTeacherTaskSections() {
    var m = taskState.metrics || {};
    var setText = function (id, val) {
      var el = byId(id);
      if (el) el.textContent = String(val);
    };

    setText("teacher-total-students", m.total_students != null ? m.total_students : 0);
    setText("teacher-active-assignments", m.active_assignments != null ? m.active_assignments : 0);
    setText("teacher-total-submissions", m.total_submissions != null ? m.total_submissions : 0);
    setText("teacher-pending-reviews", m.pending_reviews != null ? m.pending_reviews : 0);
    setText("teacher-submission-rate", m.submission_rate || "0%");
    setText("teacher-review-rate", m.review_rate || "0%");
    setText("teacher-average-grade", m.average_grade || "—");

    var recentEl = byId("teacher-recent-submissions");
    if (recentEl) {
      if (!taskState.submissions.length) {
        recentEl.innerHTML = '<p class="section-note">No student submissions yet.</p>';
      } else {
        recentEl.innerHTML = taskState.submissions
          .slice(0, 5)
          .map(function (s) {
            var badge =
              s.status === "graded"
                ? '<span class="ctask-pill ctask-pill--green">Graded • ' +
                  escapeHtml(s.score) +
                  "/" +
                  escapeHtml(s.max_score) +
                  "</span>"
                : '<span class="ctask-pill ctask-pill--amber">Pending review</span>';
            return (
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:0.75rem;padding:0.55rem 0;border-bottom:1px solid rgba(255,255,255,0.08);">' +
              "<div><strong>" +
              escapeHtml(s.student_name) +
              "</strong> submitted <strong>" +
              escapeHtml(s.task_title) +
              '</strong> <span class="section-note">(' +
              escapeHtml(s.classroom_title) +
              ")</span></div>" +
              badge +
              "</div>"
            );
          })
          .join("");
      }
    }

    var subRowsEl = byId("teacher-submission-rows");
    if (subRowsEl) {
      var subTable = subRowsEl.closest("table");
      ensureTableFilterBar(
        subTable,
        "ctask-sub-filter-bar",
        "subClassFilter",
        "subStatusFilter",
        renderTeacherTaskSections
      );

      var filteredSubs = taskState.submissions.filter(function (s) {
        if (taskState.subClassFilter && String(s.classroom_id) !== String(taskState.subClassFilter)) {
          return false;
        }
        if (taskState.subStatusFilter && String(s.status) !== String(taskState.subStatusFilter)) {
          return false;
        }
        return true;
      });

      if (!filteredSubs.length) {
        subRowsEl.innerHTML =
          '<tr><td colspan="6" class="section-note">No matching student submissions.</td></tr>';
        var emptyPager = byId("teacher-submissions-pagination");
        if (emptyPager) emptyPager.innerHTML = "";
      } else {
        paginateSubmissions(filteredSubs, function (pageItems) {
          subRowsEl.innerHTML = pageItems
            .map(function (s) {
              var statusBadge =
                s.status === "graded"
                  ? '<span class="ctask-pill ctask-pill--green">Graded (' +
                    escapeHtml(s.score) +
                    "/" +
                    escapeHtml(s.max_score) +
                    ")</span>"
                  : '<span class="ctask-pill ctask-pill--amber">Pending review</span>';
              if (Number(s.is_late)) {
                statusBadge += ' <span class="ctask-pill ctask-pill--red">' + escapeHtml(s.days_late) + ' day(s) late</span>';
              }
              var btnLabel = s.status === "graded" ? "Edit grade" : "Review submission";
              var preview = String(s.submission_text || "");
              if (preview.length > 90) preview = preview.slice(0, 90) + "…";
              var nFiles = s.files ? s.files.length : 0;
              if (nFiles) {
                preview =
                  (preview ? preview + " • " : "") +
                  "📎 " +
                  (nFiles === 1 ? s.files[0].file_name : nFiles + " files");
              }

              return [
                "<tr>",
                "  <td><strong>" + escapeHtml(s.student_name) + "</strong></td>",
                "  <td>" + escapeHtml(s.classroom_title) + "</td>",
                "  <td><strong>" +
                  escapeHtml(s.task_title) +
                  '</strong><br><small class="section-note">' +
                  escapeHtml(preview) +
                  "</small></td>",
                '  <td class="nowrap">' + escapeHtml(dateTimeText(s.submitted_at)) + "</td>",
                "  <td>" + statusBadge + "</td>",
                '  <td><button type="button" class="classroom-button" data-grade-sub="' +
                  escapeHtml(s.id) +
                  '">' +
                  btnLabel +
                  "</button></td>",
                "</tr>"
              ].join("\n");
            })
            .join("");

          var gradeBtns = subRowsEl.querySelectorAll("[data-grade-sub]");
          for (var g = 0; g < gradeBtns.length; g++) {
            gradeBtns[g].addEventListener("click", function () {
              handleGradeSubmission(Number(this.getAttribute("data-grade-sub")));
            });
          }
        });
      }
    }

    var fbRowsEl = byId("teacher-feedback-rows");
    if (fbRowsEl) {
      var fbTable = fbRowsEl.closest("table");
      ensureTableFilterBar(
        fbTable,
        "ctask-fb-filter-bar",
        "fbClassFilter",
        "fbStatusFilter",
        renderTeacherTaskSections
      );

      var filteredFb = taskState.submissions.filter(function (s) {
        if (taskState.fbClassFilter && String(s.classroom_id) !== String(taskState.fbClassFilter)) {
          return false;
        }
        if (taskState.fbStatusFilter && String(s.status) !== String(taskState.fbStatusFilter)) {
          return false;
        }
        return true;
      });

      if (!filteredFb.length) {
        fbRowsEl.innerHTML =
          '<tr><td colspan="5" class="section-note">No matching grades or feedback.</td></tr>';
      } else {
        fbRowsEl.innerHTML = filteredFb
          .map(function (s) {
            var scoreCell = '<span class="ctask-pill ctask-pill--amber">Not graded</span>';
            if (s.score != null && Number(s.max_score) > 0) {
              var pct = Math.round((Number(s.score) / Number(s.max_score)) * 100);
              scoreCell =
                '<span class="ctask-pill ctask-pill--green">' +
                escapeHtml(s.score) +
                " / " +
                escapeHtml(s.max_score) +
                " (" +
                pct +
                "%)</span>";
            }
            var fbCell = s.feedback ? escapeHtml(s.feedback) : "—";
            return [
              "<tr>",
              "  <td><strong>" + escapeHtml(s.student_name) + "</strong></td>",
              "  <td>" + escapeHtml(s.classroom_title) + "</td>",
              "  <td>" + escapeHtml(s.task_title) + "</td>",
              "  <td>" + scoreCell + "</td>",
              "  <td>" + fbCell + "</td>",
              "</tr>"
            ].join("\n");
          })
          .join("");
      }
    }

    renderDeduplicatedStudents();

    var barsEl = byId("teacher-analytics-bars");
    if (barsEl) {
      var bars = Array.isArray(m.analytics_bars) ? m.analytics_bars : [];
      if (!bars.length) {
        barsEl.innerHTML = '<p class="section-note">Assign tasks to see submission progress.</p>';
      } else {
        barsEl.innerHTML = bars
          .map(function (b) {
            return [
              '<div class="distribution-row" style="margin-bottom:0.9rem;">',
              '  <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">',
              "    <span><strong>" +
                escapeHtml(b.title) +
                '</strong> <span class="section-note">(' +
                escapeHtml(b.classroom_title) +
                ")</span></span>",
              "    <span><strong>" +
                escapeHtml(b.submissions) +
                "/" +
                escapeHtml(b.students) +
                "</strong> (" +
                escapeHtml(b.percent) +
                "%)</span>",
              "  </div>",
              '  <div class="ctask-meter-track"><span class="ctask-meter-fill" style="width:' +
                escapeHtml(b.percent) +
                '%;"></span></div>',
              "</div>"
            ].join("\n");
          })
          .join("");
      }
    }
  }

  // ---- student Classroom page: class switcher, class header, work grouped by what's left, posts and grade ----

  var SC_TONES = 4;            // class colours cycle through this many (same order as the Today tiles: by title)
  var SC_SOON_HOURS = 48;      // due within this: amber, and its Turn in button is the primary one
  var SC_POSTS_SHOWN = 3;      // posts in the side column before "Show all"
  taskState.studentItemOpen = {};
  taskState.studentPostsAll = false;
  taskState.studentStanding = null;   // api/gradebook.php?view=student, per class id

  var SC_ICONS = {
    todo: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    missing: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
    closed: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    turned: '<path d="M5 12l5 5 9-10"/>',
    graded: '<path d="M4 20h16"/><path d="M6 16l4-11 4 11M7.5 12h5"/><path d="M17 8v6M14 11h6"/>',
    excused: '<path d="M5 12h14"/>'
  };

  function scIcon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">' + SC_ICONS[name] + "</svg>";
  }

  function scDate(value) {
    return value ? new Date(String(value).replace(" ", "T")) : null;
  }

  function scHoursLeft(value) {
    var d = scDate(value);
    return d && !isNaN(d) ? (d - new Date()) / 3600000 : Infinity;
  }

  // "Today, 6:14 PM", "Tomorrow, 6:14 PM", "Wed, Dec 16, 12:31 PM" (time only when asked, or near today)
  function scDayText(value, withTime) {
    var d = scDate(value);
    if (!d || isNaN(d)) return "No deadline";
    var now = new Date();
    var days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) -
      new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
    var day = days === 0 ? "Today" : days === 1 ? "Tomorrow" : days === -1 ? "Yesterday"
      : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    var clock = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return withTime || Math.abs(days) <= 1 ? day + ", " + clock : day;
  }

  function scLower(text) {
    return /^(Today|Tomorrow|Yesterday)/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
  }

  function scLateRule(t) {
    if (t.late_policy === "reject") return "Late work isn't accepted";
    if (t.late_policy === "penalty" && Number(t.late_penalty_pct) > 0) return "Late work loses " + scoreText(t.late_penalty_pct) + "% a day";
    return "Late work is accepted";
  }

  // where each piece of work belongs on the page. excused needs nothing from the student and doesn't count
  function scKind(t) {
    var s = t.submission_status;
    if (s === "graded") return "graded";
    if (s === "submitted") return "turned";
    if (s === "excused") return "excused";
    if (s === "missing") return t.can_submit === false ? "closed" : "missing";
    return "todo";
  }

  // the classes in title order, so each keeps the same colour as on the Today page
  function scClasses() {
    var list = (window.classroomState && window.classroomState.classrooms && window.classroomState.classrooms.length)
      ? window.classroomState.classrooms : getAvailableClasses();
    return list.slice().sort(function (a, b) { return String(a.title).localeCompare(String(b.title)); });
  }

  function scTone(classId) {
    var list = scClasses();
    for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(classId)) return i % SC_TONES;
    return 0;
  }

  function scLeft(tasks) {
    return tasks.filter(function (t) { var k = scKind(t); return k === "todo" || k === "missing"; }).length;
  }

  function scPostDate(value) {
    var d = scDate(value);
    return d && !isNaN(d) ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "";
  }

  function renderStudentSwitcher() {
    var el = byId("student-class-cards");
    if (!el) return;
    var classes = scClasses();
    if (!classes.length) {
      el.innerHTML = "";
      return;
    }
    var sel = String(taskState.selectedClassId || "");
    var allLeft = scLeft(taskState.tasks);
    var tab = function (id, sq, sqClass, name, sub, left) {
      return (
        '<button type="button" role="tab" class="sc-tab" data-sc-class="' + escapeHtml(id) + '" aria-selected="' + (sel === String(id)) + '">' +
        '<span class="sc-sq ' + sqClass + '" aria-hidden="true">' + escapeHtml(sq) + "</span>" +
        '<span class="sc-tab-text"><span class="sc-tab-name">' + escapeHtml(name) + "</span><small>" + escapeHtml(sub) + "</small></span>" +
        (left ? '<span class="sc-badge" title="' + left + ' to do">' + left + "</span>" : "") +
        "</button>"
      );
    };
    el.innerHTML =
      tab("", "All", "sc-sq--all", "All classes", allLeft ? allLeft + " to do" : "All caught up", 0) +
      classes.map(function (c) {
        var mine = taskState.tasks.filter(function (t) { return String(t.classroom_id) === String(c.id); });
        var code = String(c.subject || c.title || "").trim().split(/\s+/)[0].slice(0, 3);
        return tab(c.id, code, "sc-sq--" + scTone(c.id), c.title,
          [c.subject, c.teacher_name].filter(Boolean).join(". "), scLeft(mine));
      }).join("");
  }

  function renderStudentBanner() {
    var el = byId("student-class-banner");
    if (!el) return;
    var cls = taskState.selectedClassId ? findClassById(taskState.selectedClassId) : null;
    var full = cls && window.classroomState
      ? (window.classroomState.classrooms || []).filter(function (c) { return String(c.id) === String(cls.id); })[0] || cls
      : cls;
    if (!full) {
      el.hidden = true;
      el.innerHTML = "";
      return;
    }
    el.hidden = false;
    el.className = "sc-banner sc-tone--" + scTone(full.id);
    el.innerHTML =
      "<div>" +
      (full.subject ? '<span class="sc-pill">' + escapeHtml(full.subject) + "</span>" : "") +
      "<h3>" + escapeHtml(full.title) + "</h3>" +
      "<p>" + [full.section, full.teacher_name].filter(Boolean).map(escapeHtml).join(". ") + "</p>" +
      "</div>" +
      '<div class="sc-code"><small>Class code</small><strong>' + escapeHtml(full.class_code) + "</strong></div>";
  }

  function renderStudentSide() {
    var el = byId("student-class-detail");
    if (!el) return;
    var cls = taskState.selectedClassId ? findClassById(taskState.selectedClassId) : null;
    if (!scClasses().length) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    var posts = ((window.classroomState && window.classroomState.posts) || []).filter(function (p) {
      return !cls || String(p.classroom_id) === String(cls.id);
    });
    var shownPosts = taskState.studentPostsAll ? posts : posts.slice(0, SC_POSTS_SHOWN);
    var postsHtml = posts.length
      ? '<div class="sc-card">' + shownPosts.map(function (p) {
          var pc = findClassById(p.classroom_id);
          var meta = [cls ? "" : (pc ? pc.title : ""), p.author_name, scPostDate(p.created_at)].filter(Boolean).map(escapeHtml).join(". ");
          return '<article class="sc-post"><h4>' + escapeHtml(p.title) + '</h4><p class="sc-meta">' + meta + "</p>" +
            '<p class="sc-post-body">' + escapeHtml(p.content) + "</p></article>";
        }).join("") +
        (posts.length > SC_POSTS_SHOWN && !taskState.studentPostsAll
          ? '<button type="button" class="sc-link" data-sc-posts-all>Show all ' + posts.length + " posts</button>" : "") +
        "</div>"
      : '<p class="sc-empty">' + (cls ? "Nothing posted in this class yet." : "Nothing posted yet.") +
        " Announcements from your teachers show up here.</p>";

    // the standing comes from the same rules as the Today page (api/gradebook.php)
    var gradeHtml = "";
    if (cls && taskState.studentStanding) {
      var st = taskState.studentStanding[String(cls.id)];
      if (st) {
        var avg = st.standing.average;
        var risk = st.at_risk.length > 0;
        gradeHtml =
          '<section class="sc-side-block"><h3 class="sc-side-title">Your grade</h3><div class="sc-card' + (risk ? " is-risk" : "") + '">' +
          '<div class="sc-grade-row"><span>' + (avg == null ? "No grades yet" : "Average") + "</span>" +
          "<strong>" + (avg == null ? "" : escapeHtml(avg) + "%" + (risk ? ", at risk" : "")) + "</strong></div>" +
          '<div class="sc-bar" aria-hidden="true"><i style="width:' + Math.max(0, Math.min(100, avg || 0)) + '%"></i></div>' +
          '<p class="sc-note">' + escapeHtml(risk ? st.at_risk.join(". ") + "." : avg == null
            ? "Your average shows here once your teacher returns grades."
            : "Counts graded work, and missing work as 0.") + "</p></div></section>";
      }
    }
    el.innerHTML =
      '<section class="sc-side-block"><h3 class="sc-side-title">' + (cls ? "Posts" : "Latest posts") + "</h3>" + postsHtml + "</section>" +
      gradeHtml;
  }

  function loadStudentStanding() {
    if (taskState.studentStandingLoading) return;
    taskState.studentStandingLoading = true;
    fetch("api/gradebook.php?view=student", { credentials: "same-origin" })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        if (!data || !data.ok) return;
        var map = {};
        (data.classes || []).forEach(function (c) { map[String(c.id)] = c; });
        taskState.studentStanding = map;
        renderStudentSide();
      })
      .catch(function () {})
      .then(function () { taskState.studentStandingLoading = false; });
  }

  // one set of click/key handlers for the whole student Classroom page
  function bindStudentClassroom(studentSection) {
    if (studentSection.dataset.scBound) return;
    var shown = taskState.studentShown;
    studentSection.dataset.scBound = "1";
    studentSection.addEventListener("click", function (e) {
      var tab = e.target.closest("[data-sc-class]");
      if (tab) {
        taskState.selectedClassId = tab.getAttribute("data-sc-class");
        taskState.studentPostsAll = false;
        renderStudentTaskSection();
        var again = studentSection.querySelector('[data-sc-class="' + taskState.selectedClassId + '"]');
        if (again) again.focus();
        return;
      }
      var toggle = e.target.closest("[data-sc-toggle]");
      if (toggle) {
        var tid = toggle.getAttribute("data-sc-toggle");
        var panel = byId("sc-detail-" + tid);
        var nowOpen = toggle.getAttribute("aria-expanded") !== "true";
        taskState.studentItemOpen[tid] = nowOpen;
        toggle.setAttribute("aria-expanded", String(nowOpen));
        if (panel) panel.hidden = !nowOpen;
        return;
      }
      if (e.target.closest("[data-sc-posts-all]")) {
        taskState.studentPostsAll = true;
        renderStudentSide();
        return;
      }
      if (e.target.closest("[data-ctask-more]")) {
        shown.graded = (shown.graded || TASKS_PER_STEP.graded) + TASKS_PER_STEP.graded;
        renderStudentTaskSection();
        return;
      }
      var filesMore = e.target.closest("[data-ctask-files-more]");
      if (filesMore) {
        var hiddenTiles = filesMore.parentNode.querySelectorAll(".ctask-file-tile[hidden]");
        for (var h = 0; h < hiddenTiles.length; h++) hiddenTiles[h].hidden = false;
        if (hiddenTiles[0]) hiddenTiles[0].focus();
        filesMore.remove();
      }
    });
    // arrow keys move between class tabs
    studentSection.addEventListener("keydown", function (e) {
      var tab = e.target.closest("[data-sc-class]");
      if (!tab || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
      var tabs = Array.prototype.slice.call(studentSection.querySelectorAll("[data-sc-class]"));
      var next = tabs[(tabs.indexOf(tab) + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
      if (next) { e.preventDefault(); next.focus(); }
    });
}

  // classroom.js calls this once the classes and posts are in
  window.renderStudentClassroom = function () {
    renderStudentTaskSection();
  };

  function renderStudentTaskSection() {
    var studentSection = byId("student-classroom");
    if (!studentSection) return;
    var box = byId("student-ctask-workspace");
    var listHolder = byId("student-ctask-list-holder");
    if (!box || !listHolder) return;
    var isStudent = document.documentElement.dataset.role === "student";
    if (!isStudent) return;

    bindStudentClassroom(studentSection);
    renderStudentSwitcher();
    renderStudentBanner();
    renderStudentSide();
    if (!taskState.studentStanding) loadStudentStanding();

    var selectedCls = taskState.selectedClassId ? findClassById(taskState.selectedClassId) : null;
    var visibleTasks = getFilteredTasks();

    if (!scClasses().length) {
      listHolder.innerHTML = "";
      return;
    }
    if (!visibleTasks.length) {
      listHolder.innerHTML = '<p class="sc-empty">No work assigned ' + (selectedCls ? "in this class " : "") +
        "yet. New work shows up here and in your notifications.</p>";
      return;
    }

    function itemHtml(t) {
      var kind = scKind(t);
      var id = String(t.id);
      var open = !!taskState.studentItemOpen[id];
      var meta = [selectedCls ? "" : escapeHtml(t.classroom_title), escapeHtml(scoreText(t.max_score)) + " pts"];
      var when = "", whenClass = "", small = "", act = "";
      var submitBtn = function (label, primary) {
        return '<button type="button" class="sc-act' + (primary ? " sc-act--primary" : "") + '" data-submit-ctask="' +
          escapeHtml(t.id) + '">' + label + "</button>";
      };

      if (kind === "todo") {
        when = scDayText(t.due_at, true);
        small = scLateRule(t);
        if (scHoursLeft(t.due_at) < SC_SOON_HOURS) whenClass = " is-soon";
        act = t.can_submit === false ? "" : submitBtn("Turn in", scHoursLeft(t.due_at) < SC_SOON_HOURS);
      } else if (kind === "missing") {
        when = "Was due " + scLower(scDayText(t.due_at));
        whenClass = " is-missing";
        small = t.late_policy === "penalty" && Number(t.late_penalty_pct) > 0
          ? "Loses " + scoreText(t.late_penalty_pct) + "% a day late" : "Late work is accepted";
        act = submitBtn("Turn in late", true);
      } else if (kind === "closed") {
        when = "Was due " + scLower(scDayText(t.due_at));
        small = "Closed. Late work isn't accepted";
      } else if (kind === "turned") {
        when = scDayText(t.submitted_at, true);
        small = (Number(t.is_late) ? "Turned in late. " : "") + "Waiting for a grade";
        if (t.files && t.files.length) meta.push(t.files.length === 1 ? escapeHtml(t.files[0].file_name) : t.files.length + " files");
        act = t.can_submit ? submitBtn("Update", false) : "";
      } else if (kind === "graded") {
        when = "Graded " + scLower(scDayText(t.graded_at));
        small = Number(t.penalty_pct) > 0 ? "After " + scoreText(t.penalty_pct) + "% late penalty" : (t.feedback ? "Feedback from your teacher" : "");
        act = '<span class="sc-score">' + escapeHtml(scoreText(t.score)) + "<small>/" + escapeHtml(scoreText(t.max_score)) + "</small></span>";
      } else {
        when = "Excused";
        meta.push(t.due_at ? "Was due " + escapeHtml(scLower(scDayText(t.due_at))) : "");
      }

      var hasWork = t.submission_text || (t.files && t.files.length);
      var detail =
        (t.description ? '<p class="ctask-desc">' + escapeHtml(t.description) + "</p>" : "") +
        attachmentsHtml(t, "From your teacher", FILES_SHOWN) +
        (hasWork
          ? '<div class="ctask-block"><p class="ctask-block-label">Your work' +
            (t.files && t.files.length ? "<span>" + t.files.length + (t.files.length === 1 ? " file" : " files") + "</span>" : "") + "</p>" +
            (t.submission_text ? "<p>" + escapeHtml(t.submission_text) + "</p>" : "") + fileLinksHtml(t.files, FILES_SHOWN) + "</div>"
          : "") +
        (kind === "graded" && t.feedback
          ? '<div class="ctask-block ctask-block--feedback"><p class="ctask-block-label">Teacher feedback</p><p>' + escapeHtml(t.feedback) + "</p></div>"
          : "") +
        (kind === "excused" ? '<p class="sc-note">Your teacher excused this. It doesn\'t count toward your grade.</p>' : "");
      if (!detail) detail = '<p class="sc-note">No instructions were added.</p>';

      return (
        '<article class="sc-item sc-item--' + kind + '">' +
        '<div class="sc-row">' +
        '<span class="sc-ic sc-ic--' + kind + '">' + scIcon(kind) + "</span>" +
        '<div class="sc-main"><button type="button" class="sc-title" data-sc-toggle="' + escapeHtml(id) + '" aria-expanded="' + open +
        '" aria-controls="sc-detail-' + escapeHtml(id) + '">' + escapeHtml(t.title) + "</button>" +
        '<p class="sc-meta">' + meta.filter(Boolean).join(". ") + "</p></div>" +
        '<div class="sc-when' + whenClass + '">' + escapeHtml(when) + (small ? "<small>" + escapeHtml(small) + "</small>" : "") + "</div>" +
        '<div class="sc-actions">' + act + "</div>" +
        "</div>" +
        '<div class="sc-detail" id="sc-detail-' + escapeHtml(id) + '"' + (open ? "" : " hidden") + ">" + detail + "</div>" +
        "</article>"
      );
    }

    var byDue = function (a, b) { return String(a.due_at || "9999").localeCompare(String(b.due_at || "9999")); };
    var newest = function (field) { return function (a, b) { return String(b[field] || "").localeCompare(String(a[field] || "")); }; };
    var groups = [
      ["missing", "Missing", function (t) { var k = scKind(t); return k === "missing" || k === "closed"; }, byDue, ""],
      ["todo", "To do", function (t) { return scKind(t) === "todo"; }, byDue, ""],
      ["turned", "Turned in", function (t) { return scKind(t) === "turned"; }, newest("submitted_at"), ""],
      ["graded", "Graded", function (t) { return scKind(t) === "graded"; }, newest("graded_at"), ""],
      ["excused", "Excused", function (t) { return scKind(t) === "excused"; }, byDue,
        (selectedCls ? "Your teacher excused these." : "Your teachers excused these.") + " They don't count toward your grade."]
    ];
    var shown = taskState.studentShown;

    var html = groups.map(function (g) {
      var list = visibleTasks.filter(g[2]).sort(g[3]);
      if (!list.length) {
        return g[0] === "todo"
          ? '<section class="sc-group"><div class="sc-group-head"><h3>To do</h3><span class="sc-count">0</span></div>' +
            '<p class="sc-empty">You\'re all caught up' + (selectedCls ? " in this class" : "") + ".</p></section>"
          : "";
      }
      var limit = g[0] === "graded" ? (shown.graded || TASKS_PER_STEP.graded) : list.length;
      var head = "<h3>" + g[1] + '</h3><span class="sc-count">' + list.length + "</span>";
      var body = (g[4] ? '<p class="sc-group-note">' + g[4] + "</p>" : "") +
        '<div class="sc-list">' + list.slice(0, limit).map(itemHtml).join("") + "</div>" +
        (list.length > limit ? '<button type="button" class="sc-link" data-ctask-more="graded">Show ' +
          Math.min(TASKS_PER_STEP.graded, list.length - limit) + " more</button>" : "");
      if (g[0] === "excused") {
        return '<details class="sc-group"' + (taskState.studentOpen.excused ? " open" : "") + ' data-sc-group="excused">' +
          '<summary class="sc-group-head">' + head +
          '<svg class="sc-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>' +
          body + "</details>";
      }
      return '<section class="sc-group sc-group--' + g[0] + '"><div class="sc-group-head">' + head + "</div>" + body + "</section>";
    }).join("");

    listHolder.innerHTML = html;

    var excusedEl = listHolder.querySelector('[data-sc-group="excused"]');
    if (excusedEl) {
      excusedEl.addEventListener("toggle", function () { taskState.studentOpen.excused = excusedEl.open; });
    }

    var subBtns = listHolder.querySelectorAll("[data-submit-ctask]");
    for (var i = 0; i < subBtns.length; i++) {
      subBtns[i].addEventListener("click", function () {
        var taskId = Number(this.getAttribute("data-submit-ctask"));
        var target = null;
        for (var k = 0; k < taskState.tasks.length; k++) {
          if (Number(taskState.tasks[k].id) === taskId) {
            target = taskState.tasks[k];
            break;
          }
        }
        if (!target || target.submission_status === "graded") return;

        var existing = target.submission_text ? String(target.submission_text) : "";
        var existingFiles = Array.isArray(target.files) ? target.files.slice() : [];
        var removedIds = [];
        var pickedFiles = [];
        var saving = false;

        var keptFiles = function () {
          return existingFiles.filter(function (f) {
            return removedIds.indexOf(f.id) === -1;
          });
        };

        openModal({
          title: "Submit Work — " + target.title,
          subtitle:
            target.class_code +
            " • " +
            target.classroom_title +
            " • Max: " +
            target.max_score +
            " pts",
          saveLabel: "Turn In Work",
          bodyHtml: [
            '<div style="padding:0.75rem;border-radius:8px;background:rgba(255,255,255,0.04);">',
            '  <div class="section-note" style="margin-bottom:0.25rem;">Instructions</div>',
            "  <div>" + escapeHtml(target.description) + "</div>",
            "</div>",
            attachmentsHtml(target, "From your teacher"),
            '<p class="section-note" style="margin:0;">Type an answer, attach files, or both. You need at least one.</p>',
            "<div>",
            '  <label for="ctask-modal-submission">Your answer, notes, or link</label>',
            '  <textarea id="ctask-modal-submission" rows="4" placeholder="Type your answer or paste a Google Drive / GitHub link...">' +
              escapeHtml(existing) +
              "</textarea>",
            "</div>",
            "<div>",
            '  <label for="ctask-file-input">Attach files</label>',
            '  <div id="ctask-dropzone" class="ctask-dropzone" role="button" tabindex="0" aria-label="Choose files to attach, or drag them here">',
            '    <div style="font-size:1.4rem;line-height:1;">📄</div>',
            "    <div><strong>Drag files here</strong> or click to browse</div>",
            '    <div class="section-note" id="ctask-dropzone-hint"></div>',
            "  </div>",
            '  <input id="ctask-file-input" type="file" multiple hidden accept="' +
              ALLOWED_EXT.map(function (e) { return "." + e; }).join(",") +
              '" />',
            '  <div id="ctask-file-list" class="ctask-file-list"></div>',
            "</div>"
          ].join("\n"),
          onSave: function () {
            if (saving) return;
            var answer = ((byId("ctask-modal-submission") || {}).value || "").trim();
            if (!answer && !pickedFiles.length && !keptFiles().length) {
              setModalError("Please write an answer, paste a link, or attach a file.");
              return;
            }

            var form = new FormData();
            form.append("action", "submit_task");
            form.append("task_id", String(taskId));
            form.append("submission_text", answer);
            pickedFiles.forEach(function (f) {
              form.append("files[]", f);
            });
            removedIds.forEach(function (id) {
              form.append("remove_files[]", String(id));
            });

            var saveBtn = byId("ctask-modal-save");
            saving = true;
            saveBtn.disabled = true;
            saveBtn.textContent = pickedFiles.length ? "Uploading…" : "Saving…";

            postTaskAction(form)
              .then(function (data) {
                closeModal();
                showNotice(notice, data.message || "Submission saved!", false);
                // the task's copy on the Tasks page moves to In review
                window.dispatchEvent(new CustomEvent("studyhub:class-task-submitted", { detail: { taskId: taskId } }));
                return loadClassroomTasks();
              })
              .catch(function (err) {
                setModalError(err.message);
              })
              .then(function () {
                saving = false;
                saveBtn.disabled = false;
                saveBtn.textContent = "Turn In Work";
              });
          }
        });

        var dropzone = byId("ctask-dropzone");
        var fileInput = byId("ctask-file-input");
        var listEl = byId("ctask-file-list");
        var hintEl = byId("ctask-dropzone-hint");

        var chipHtml = function (innerHtml, kind, key) {
          return (
            '<div class="ctask-file-chip"><span class="ctask-file-name">' +
            innerHtml +
            '</span><button type="button" class="classroom-button" data-remove-' +
            kind +
            '="' +
            escapeHtml(key) +
            '" aria-label="Remove file">Remove</button></div>'
          );
        };

        var renderFileUi = function () {
          var kept = keptFiles();
          var total = kept.length + pickedFiles.length;
          var html = kept.map(function (f) {
            return chipHtml(fileLinkHtml(f), "existing", f.id);
          });
          pickedFiles.forEach(function (f, i) {
            html.push(
              chipHtml(
                "📎 " + escapeHtml(f.name) + ' <span class="section-note">(' + formatBytes(f.size) + ")</span>",
                "picked",
                i
              )
            );
          });
          listEl.innerHTML = html.join("");

          dropzone.hidden = total >= MAX_FILES;
          hintEl.textContent =
            "PDF, Word, PowerPoint, Excel, images, code or ZIP • up to 10 MB each • " +
            total + " of " + MAX_FILES + " files";
        };

        listEl.addEventListener("click", function (e) {
          var btn = e.target.closest("button");
          if (!btn) return;
          if (btn.hasAttribute("data-remove-picked")) {
            pickedFiles.splice(Number(btn.getAttribute("data-remove-picked")), 1);
          } else if (btn.hasAttribute("data-remove-existing")) {
            removedIds.push(Number(btn.getAttribute("data-remove-existing")));
          }
          setModalError("");
          renderFileUi();
        });

        var takeFiles = function (fileList) {
          var incoming = Array.prototype.slice.call(fileList || []);
          if (!incoming.length) return;
          var problems = [];
          var room = MAX_FILES - keptFiles().length - pickedFiles.length;
          var batchBytes = pickedFiles.reduce(function (sum, f) { return sum + f.size; }, 0);

          incoming.forEach(function (file) {
            var problem = checkFile(file);
            if (!problem && room <= 0) {
              problem = "You can attach up to " + MAX_FILES + " files. Put the rest in a ZIP.";
            }
            if (!problem && batchBytes + file.size > MAX_BATCH_BYTES) {
              problem = "That's too much to upload at once (35 MB max). Turn in what you have, then add the rest with Update Submission.";
            }
            var dup = pickedFiles.some(function (f) {
              return f.name === file.name && f.size === file.size;
            });
            if (problem) {
              if (problems.indexOf(problem) === -1) problems.push(problem);
            } else if (!dup) {
              pickedFiles.push(file);
              room--;
              batchBytes += file.size;
            }
          });

          setModalError(problems.join(" "));
          renderFileUi();
        };

        dropzone.addEventListener("click", function () {
          fileInput.click();
        });
        dropzone.addEventListener("keydown", function (e) {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fileInput.click();
          }
        });
        fileInput.addEventListener("change", function () {
          takeFiles(fileInput.files);
          fileInput.value = "";
        });
        ["dragenter", "dragover"].forEach(function (evt) {
          dropzone.addEventListener(evt, function (e) {
            e.preventDefault();
            dropzone.classList.add("is-dragover");
          });
        });
        ["dragleave", "drop"].forEach(function (evt) {
          dropzone.addEventListener(evt, function (e) {
            e.preventDefault();
            dropzone.classList.remove("is-dragover");
          });
        });
        dropzone.addEventListener("drop", function (e) {
          takeFiles(e.dataTransfer && e.dataTransfer.files);
        });

        renderFileUi();
      });
    }
  }

  function loadClassroomTasks() {
    injectStyles();
    syncAllClassSelects();
    bindClassCards();
    return fetch(API_URL, { credentials: "same-origin" })
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        if (!data || !data.ok) return;
        taskState.role = data.role || "student";
        taskState.classrooms = Array.isArray(data.classrooms) ? data.classrooms : [];
        taskState.students = Array.isArray(data.students) ? data.students : [];
        taskState.tasks = Array.isArray(data.tasks) ? data.tasks : [];
        taskState.submissions = Array.isArray(data.submissions) ? data.submissions : [];
        taskState.metrics = data.metrics || {};

        renderTeacherTaskSections();
        renderStudentTaskSection();
      })
      .catch(function (err) {
        console.error("[classroom_tasks.js] load error:", err);
      });
  }

  // teacher_classroom.js uses these to refresh after task changes + open submissions filtered to a class
  window.classroomTasks = {
    reload: loadClassroomTasks,
    // files.js: let the viewer know names/sizes of files it renders itself.
    // any [data-preview-file] element on the page then opens the viewer
    registerFiles: function (list) {
      (list || []).forEach(function (f) {
        if (f && f.id) fileRegistry[f.id] = f;
      });
    },
    openPreview: openPreview,
    // teacher_classroom.js: the task form's file picker and the files on a task card
    filePicker: createFilePicker,
    attachmentsHtml: attachmentsHtml,
    // the gradebook's Grade button: the same grade dialog as the Submissions page
    grade: function (submissionId) {
      var known = taskState.submissions.some(function (s) { return Number(s.id) === Number(submissionId); });
      if (known) return handleGradeSubmission(submissionId);
      loadClassroomTasks().then(function () { handleGradeSubmission(submissionId); });
    },
    showSubmissions: function (classId) {
      taskState.subClassFilter = classId ? String(classId) : "";
      taskState.subStatusFilter = "";
      subPage = 1;
      renderTeacherTaskSections();
    }
  };

  document.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-sub-page]");
    if (!btn || btn.disabled) return;
    subPage = Number(btn.getAttribute("data-sub-page")) || 1;
    renderTeacherTaskSections();
  });

  document.addEventListener("DOMContentLoaded", function () {
    injectStyles();
    loadClassroomTasks();
    setTimeout(function () {
      syncAllClassSelects();
      bindClassCards();
      loadClassroomTasks();
    }, 650);
  });
})();