// admin Classes page (#admin-classes): set up classes, assign or change their teacher,
// see each class's on-time rate / missing work / at-risk count, and run the deadline check on demand.
// the numbers come from api/gradebook.php?view=admin; changes go through api/classroom.php
(function () {
  "use strict";

  var GRADEBOOK_API = "api/gradebook.php";
  var CLASS_API = "api/classroom.php";
  var state = { teachers: [] };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function toast(message) {
    if (typeof window.showToast === "function") window.showToast(message, 3600);
  }

  function request(url, payload) {
    var opts = { credentials: "same-origin" };
    if (payload) {
      opts.method = "POST";
      opts.headers = { "Content-Type": "application/json" };
      opts.body = JSON.stringify(payload);
    }
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok || !data || !data.ok) throw new Error((data && data.message) || "Something went wrong.");
        return data;
      });
    });
  }

  function teacherOptions(selectedId) {
    return state.teachers.map(function (t) {
      return '<option value="' + t.id + '"' + (t.id === selectedId ? " selected" : "") + ">" + esc(t.name) + "</option>";
    }).join("");
  }

  function render(data) {
    state.teachers = data.teachers || [];
    var t = data.totals;
    $("ac-stat-classes").textContent = String(t.classes);
    $("ac-stat-students").textContent = String(t.students);
    $("ac-stat-ontime").textContent = t.on_time_pct == null ? "—" : t.on_time_pct + "%";
    $("ac-stat-missing").textContent = String(t.missing);
    $("ac-stat-risk").textContent = String(t.at_risk);

    var select = $("ac-teacher");
    select.innerHTML = state.teachers.length
      ? '<option value="">Choose a teacher</option>' + teacherOptions(null)
      : '<option value="">No active teachers yet</option>';

    $("ac-rows").innerHTML = data.classes.length
      ? data.classes.map(function (c) {
          var meta = [c.class_code, c.subject, c.section, c.term].filter(Boolean).map(esc).join(" · ");
          return (
            "<tr>" +
            '<td data-label="Class"><strong>' + esc(c.title) + '</strong><br><small class="section-note">' + meta + "</small></td>" +
            '<td data-label="Teacher"><label class="sr-only" for="ac-assign-' + c.id + '">Teacher for ' + esc(c.title) + "</label>" +
            '<select id="ac-assign-' + c.id + '" data-ac-assign="' + c.id + '">' + teacherOptions(c.teacher_id) +
            (state.teachers.some(function (x) { return x.id === c.teacher_id; })
              ? "" : '<option value="" selected>' + esc(c.teacher_name || "No active teacher") + "</option>") +
            "</select></td>" +
            '<td data-label="Students">' + c.students + "</td>" +
            '<td data-label="Assignments">' + c.assignments + "</td>" +
            '<td data-label="On time">' + (c.on_time_pct == null ? "—" : c.on_time_pct + "%") + "</td>" +
            '<td data-label="Missing">' + c.missing + "</td>" +
            '<td data-label="At risk"' + (c.at_risk ? ' class="ac-risk"' : "") + ">" + c.at_risk + "</td>" +
            '<td><button type="button" class="btn tc-btn-sm tc-btn-danger" data-ac-delete="' + c.id + '" data-ac-title="' +
            esc(c.title) + '">Delete</button></td>' +
            "</tr>"
          );
        }).join("")
      : '<tr><td colspan="8" class="section-note">No classes yet. Set one up above.</td></tr>';
  }

  function load() {
    return request(GRADEBOOK_API + "?view=admin").then(render).catch(function (err) {
      $("ac-rows").innerHTML = '<tr><td colspan="8" class="section-note">' + esc(err.message) + "</td></tr>";
    });
  }

  function formError(message) {
    var el = $("ac-create-form").querySelector(".form-message");
    el.textContent = message || "";
    el.hidden = !message;
  }

  function bind() {
    var section = $("admin-classes");
    if (!section || section.dataset.acBound) return;
    section.dataset.acBound = "1";

    $("ac-create-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target.elements;
      var payload = {
        action: "create_class",
        title: f.title.value.trim(),
        subject: f.subject.value.trim(),
        section: f.section.value.trim(),
        term: f.term.value.trim(),
        teacher_id: Number(f.teacher_id.value)
      };
      if (!payload.title) return formError("Enter a class name.");
      if (!payload.teacher_id) return formError("Choose the teacher who runs this class.");
      formError("");
      request(CLASS_API, payload)
        .then(function (data) {
          e.target.reset();
          $("ac-create-panel").open = false;
          toast("Class created. Code " + data.class_code + ". The teacher was notified.");
          return load();
        })
        .catch(function (err) { formError(err.message); });
    });

    section.addEventListener("change", function (e) {
      var sel = e.target.closest("[data-ac-assign]");
      if (!sel || !sel.value) return;
      request(CLASS_API, { action: "assign_teacher", id: Number(sel.getAttribute("data-ac-assign")), teacher_id: Number(sel.value) })
        .then(function (data) { toast(data.message); return load(); })
        .catch(function (err) { toast(err.message); load(); });
    });

    section.addEventListener("click", function (e) {
      var del = e.target.closest("[data-ac-delete]");
      if (del) {
        var title = del.getAttribute("data-ac-title");
        if (!window.confirm("Delete " + title + "? Its assignments, submissions and grades are deleted too. This cannot be undone.")) return;
        request(CLASS_API, { action: "delete_class", id: Number(del.getAttribute("data-ac-delete")) })
          .then(function () { toast(title + " deleted."); return load(); })
          .catch(function (err) { toast(err.message); });
        return;
      }
      if (e.target.closest("#ac-sweep-btn")) {
        var btn = $("ac-sweep-btn");
        btn.disabled = true;
        request(GRADEBOOK_API, { action: "run_sweep" })
          .then(function (data) {
            $("ac-sweep-result").textContent = data.message;
            return load();
          })
          .catch(function (err) { $("ac-sweep-result").textContent = err.message; })
          .then(function () { btn.disabled = false; });
      }
    });
  }

  document.addEventListener("section:shown", function (e) {
    if (e.detail !== "admin-classes") return;
    bind();
    load();
  });

  document.addEventListener("DOMContentLoaded", function () {
    var section = $("admin-classes");
    if (section && !section.hidden) {
      bind();
      load();
    }
  });
})();
