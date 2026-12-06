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

  window.classroomTaskState = taskState;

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
      ".ctask-pill { display:inline-flex; align-items:center; gap:0.35rem; padding:0.2rem 0.6rem; border-radius:999px; font-size:0.78rem; font-weight:600; background:rgba(255,255,255,0.07); color:inherit; }",
      ".ctask-pill--green { background:rgba(46,229,157,0.16); color:#2ee59d; }",
      ".ctask-pill--amber { background:rgba(251,191,36,0.16); color:#fbbf24; }",
      ".ctask-pill--red { background:rgba(248,113,113,0.16); color:#f87171; }",
      ".ctask-pill--muted { background:rgba(255,255,255,0.06); opacity:0.85; }",
      ".ctask-filter-bar { display:flex; flex-wrap:wrap; gap:0.75rem; align-items:center; margin-bottom:1rem; padding:0.75rem 1rem; border-radius:12px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08); }",
      ".ctask-filter-bar select { width:auto; min-width:190px; }",
      ".ctask-workspace-banner { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:1rem; padding:1rem 1.25rem; border-radius:14px; background:linear-gradient(135deg, rgba(46,229,157,0.12), rgba(46,229,157,0.03)); border:1px solid rgba(46,229,157,0.35); margin-bottom:1rem; }",
      ".ctask-meter-track { width:100%; height:10px; border-radius:999px; background:rgba(255,255,255,0.08); overflow:hidden; margin-top:0.4rem; }",
      ".ctask-meter-fill { display:block; height:100%; border-radius:999px; background:linear-gradient(90deg, #2ee59d, #10b981); transition:width 0.3s ease; }",
      ".ctask-class-card-active { outline:2px solid #2ee59d !important; box-shadow:0 0 0 4px rgba(46,229,157,0.12); }",
      ".ctask-dropzone { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:0.3rem; padding:1.1rem 1rem; border:2px dashed rgba(255,255,255,0.22); border-radius:12px; background:rgba(255,255,255,0.03); text-align:center; cursor:pointer; transition:border-color 0.15s ease, background 0.15s ease; }",
      ".ctask-dropzone:hover, .ctask-dropzone:focus-visible { border-color:rgba(46,229,157,0.6); outline:none; }",
      ".ctask-dropzone.is-dragover { border-color:#2ee59d; background:rgba(46,229,157,0.1); }",
      ".ctask-dropzone[hidden] { display:none; }",
      ".ctask-file-list { display:grid; gap:0.4rem; margin-top:0.5rem; }",
      ".ctask-file-list:empty { display:none; }",
      ".ctask-file-chip { display:flex; align-items:center; justify-content:space-between; gap:0.75rem; padding:0.5rem 0.8rem; border-radius:10px; background:rgba(46,229,157,0.08); border:1px solid rgba(46,229,157,0.3); }",
      ".ctask-file-chip .ctask-file-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }",
      ".ctask-file-links { display:flex; flex-direction:column; gap:0.25rem; }",
      ".ctask-file-link { color:#2ee59d; text-decoration:underline; word-break:break-all; }",
      ".ctask-thumbs { display:flex; flex-wrap:wrap; gap:0.45rem; margin:0.35rem 0; }",
      ".ctask-thumb { width:72px; height:72px; padding:0; border-radius:8px; overflow:hidden; border:1px solid rgba(255,255,255,0.15); background:rgba(255,255,255,0.04); cursor:zoom-in; }",
      ".ctask-thumb:hover, .ctask-thumb:focus-visible { border-color:#2ee59d; outline:none; }",
      ".ctask-thumb img { width:100%; height:100%; object-fit:cover; display:block; }",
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

  function fileUrl(id, inline) {
    return "api/submission_file.php?id=" + encodeURIComponent(id) + (inline ? "&inline=1" : "");
  }

  // f = { id, file_name, file_size } from the API. group = ids the viewer can flip through
  function fileLinkHtml(f, group) {
    if (!f || !f.id) return "";
    fileRegistry[f.id] = f;
    return (
      '<span><a class="ctask-file-link" href="' +
      fileUrl(f.id, false) +
      '" data-preview-file="' +
      escapeHtml(f.id) +
      '" data-preview-group="' +
      escapeHtml((group || [f.id]).join(",")) +
      '">📎 ' +
      escapeHtml(f.file_name) +
      "</a>" +
      (f.file_size ? ' <span class="section-note">(' + formatBytes(f.file_size) + ")</span>" : "") +
      "</span>"
    );
  }

  // image thumbnails first, then a link for every file
  function fileLinksHtml(files) {
    if (!Array.isArray(files) || !files.length) return "";
    var group = files.map(function (f) { return f.id; });
    var thumbs = files
      .filter(function (f) { return previewKind(f.file_name) === "image"; })
      .map(function (f) {
        return (
          '<button type="button" class="ctask-thumb" data-preview-file="' +
          escapeHtml(f.id) +
          '" data-preview-group="' +
          escapeHtml(group.join(",")) +
          '" aria-label="Preview ' +
          escapeHtml(f.file_name) +
          '"><img loading="lazy" alt="" src="' +
          fileUrl(f.id, true) +
          '"></button>'
        );
      })
      .join("");
    return (
      (thumbs ? '<span class="ctask-thumbs">' + thumbs + "</span>" : "") +
      '<span class="ctask-file-links">' +
      files.map(function (f) { return fileLinkHtml(f, group); }).join("") +
      "</span>"
    );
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
      return '<span class="ctask-pill ctask-pill--green">Due ' + escapeHtml(dueDate) + "</span>";
    }
    var today = new Date().toISOString().slice(0, 10);
    if (dueDate < today) {
      return '<span class="ctask-pill ctask-pill--red">Past due • ' + escapeHtml(dueDate) + "</span>";
    }
    if (dueDate === today) {
      return '<span class="ctask-pill ctask-pill--amber">Due today • ' + escapeHtml(dueDate) + "</span>";
    }
    return '<span class="ctask-pill ctask-pill--muted">Due ' + escapeHtml(dueDate) + "</span>";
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
      if (taskState.selectedClassId && String(taskState.selectedClassId) === String(cid)) {
        card.classList.add("ctask-class-card-active");
      } else {
        card.classList.remove("ctask-class-card-active");
      }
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

      var text = card.textContent || "";
      var match = text.match(/(?:Class code|Code):\s*([A-Z0-9-]+)/i);
      if (!match) continue;

      var classes = getAvailableClasses();
      var found = null;
      for (var k = 0; k < classes.length; k++) {
        if (String(classes[k].class_code).toUpperCase() === String(match[1]).toUpperCase()) {
          found = classes[k];
          break;
        }
      }

      if (!found) continue;

      card.dataset.ctaskBound = "1";
      card.dataset.ctaskClassId = String(found.id);
      card.style.cursor = "pointer";
      card.title = "Click to open this class workspace";

      (function (el, classObj) {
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

    banner.innerHTML = [
      "<div>",
      '  <div class="section-note" style="margin-bottom:0.2rem;">Active Class Workspace</div>',
      '  <h3 style="margin:0 0 0.25rem 0;">' + escapeHtml(cls.title) + "</h3>",
      '  <div class="section-note">' + metaParts.join(" • ") + "</div>",
      "</div>",
      '<div style="display:flex;gap:0.5rem;align-items:center;">',
      '  <button type="button" class="classroom-button" data-clear-class-ws="1">Show All Classes</button>',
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
    var defaultScore = sub.score != null ? String(sub.score) : "";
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
        '  <label for="ctask-modal-score">Score (0 – ' + escapeHtml(maxScore) + ")</label>",
        '  <input id="ctask-modal-score" type="number" min="0" max="' + escapeHtml(maxScore) + '" step="0.5" value="' + escapeHtml(defaultScore) + '" required />',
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
            return loadClassroomTasks();
          })
          .catch(function (err) {
            setModalError(err.message);
          });
      }
    });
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
      '<label style="display:flex;align-items:center;gap:0.45rem;margin:0;">',
      '  <span class="section-note">Class:</span>',
      '  <select data-filter-class="1">' + classOptions + "</select>",
      "</label>",
      '<label style="display:flex;align-items:center;gap:0.45rem;margin:0;">',
      '  <span class="section-note">Status:</span>',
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
      onChange();
    });
    stSelect.addEventListener("change", function () {
      taskState[statusStateKey] = this.value;
      onChange();
    });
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
      } else {
        subRowsEl.innerHTML = filteredSubs
          .map(function (s) {
            var statusBadge =
              s.status === "graded"
                ? '<span class="ctask-pill ctask-pill--green">Graded (' +
                  escapeHtml(s.score) +
                  "/" +
                  escapeHtml(s.max_score) +
                  ")</span>"
                : '<span class="ctask-pill ctask-pill--amber">Pending review</span>';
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
              "  <td>" + escapeHtml(s.submitted_at || "") + "</td>",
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

  function renderStudentTaskSection() {
    var studentSection = byId("student-classroom");
    if (!studentSection) return;

    bindClassCards();

    var box = byId("student-ctask-workspace");
    if (!box) {
      box = document.createElement("div");
      box.id = "student-ctask-workspace";
      box.style.marginTop = "1.25rem";
      studentSection.appendChild(box);
    }

    renderWorkspaceBanner(box, false);

    var notice = byId("student-classroom-notice");
    var visibleTasks = getFilteredTasks();
    var selectedCls = taskState.selectedClassId ? findClassById(taskState.selectedClassId) : null;
    var headingSuffix = selectedCls ? " — " + escapeHtml(selectedCls.title) : "";

    var listHolder = byId("student-ctask-list-holder");
    if (!listHolder) {
      listHolder = document.createElement("div");
      listHolder.id = "student-ctask-list-holder";
      box.appendChild(listHolder);
    }

    if (!visibleTasks.length) {
      listHolder.innerHTML =
        '<h3 style="margin-top:0.5rem;">Assigned Classroom Tasks' +
        headingSuffix +
        '</h3><p class="section-note">No tasks assigned for this view yet.</p>';
      return;
    }

    var html = visibleTasks.map(function (t) {
      var isGraded = t.submission_status === "graded";
      var isDone = t.submission_status === "submitted" || isGraded;
      var statusPill = '<span class="ctask-pill ctask-pill--amber">Assigned • Not submitted</span>';
      var gradeHtml = "";

      if (isGraded) {
        var pct =
          Number(t.max_score) > 0 ? Math.round((Number(t.score) / Number(t.max_score)) * 100) : 0;
        statusPill =
          '<span class="ctask-pill ctask-pill--green">Graded • ' +
          escapeHtml(t.score) +
          "/" +
          escapeHtml(t.max_score) +
          " (" +
          pct +
          "%)</span>";
        gradeHtml = t.feedback
          ? '<div style="margin-top:0.5rem;padding:0.65rem 0.8rem;border-radius:8px;background:rgba(46,229,157,0.08);border:1px solid rgba(46,229,157,0.25);"><strong>Teacher Feedback:</strong> ' +
            escapeHtml(t.feedback) +
            "</div>"
          : "";
      } else if (t.submission_status === "submitted") {
        statusPill = '<span class="ctask-pill ctask-pill--green">Turned in • Awaiting grade</span>';
      }

      var submittedPreview = t.submission_text
        ? '<p class="section-note" style="margin-top:0.5rem;"><strong>Your submission:</strong> ' +
          escapeHtml(t.submission_text) +
          "</p>"
        : "";
      if (t.files && t.files.length) {
        submittedPreview +=
          '<div class="section-note" style="margin-top:0.35rem;"><strong>Attached ' +
          (t.files.length === 1 ? "file" : "files") +
          ":</strong> " +
          fileLinksHtml(t.files) +
          "</div>";
      }

      var actionHtml = isGraded
        ? '<span class="ctask-pill ctask-pill--muted">Submission locked after grading</span>'
        : '<button type="button" class="classroom-button classroom-primary" data-submit-ctask="' +
          escapeHtml(t.id) +
          '">' +
          (t.submission_id ? "Update Submission" : "Submit Work") +
          "</button>";

      return [
        '<article class="content-card" style="margin-top:0.75rem;">',
        '  <div style="display:flex;flex-wrap:wrap;gap:0.45rem;align-items:center;margin-bottom:0.4rem;">',
        '    <span class="ctask-pill">' +
          escapeHtml(t.class_code) +
          " • " +
          escapeHtml(t.classroom_title) +
          "</span>",
        "    " + duePillHtml(t.due_date, isDone),
        '    <span class="ctask-pill ctask-pill--muted">' + escapeHtml(t.max_score) + " pts</span>",
        "    " + statusPill,
        "  </div>",
        '  <h4 style="margin:0.25rem 0;">' + escapeHtml(t.title) + "</h4>",
        '  <p style="margin:0.35rem 0 0.65rem 0;">' + escapeHtml(t.description) + "</p>",
        submittedPreview,
        gradeHtml,
        '  <div style="margin-top:0.75rem;">' + actionHtml + "</div>",
        "</article>"
      ].join("\n");
    });

    listHolder.innerHTML =
      '<h3 style="margin-top:0.5rem;">Assigned Classroom Tasks' +
      headingSuffix +
      "</h3>" +
      html.join("");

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
    showSubmissions: function (classId) {
      taskState.subClassFilter = classId ? String(classId) : "";
      taskState.subStatusFilter = "";
      renderTeacherTaskSections();
    }
  };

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