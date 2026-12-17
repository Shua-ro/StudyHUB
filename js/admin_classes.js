// admin Classes page (#admin-classes): set up classes, assign or change their teacher,
// see each class's on-time rate / missing work / at-risk count, and run the deadline check on demand.
// each class's gradebook opens read-only; a super admin can correct a final grade from it.
// the numbers come from api/gradebook.php?view=admin; changes go through api/classroom.php
(function () {
  "use strict";

  var GRADEBOOK_API = "api/gradebook.php";
  var CLASS_API = "api/classroom.php";
  var state = { teachers: [], gradebookId: null };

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

  function num(n) {
    return Number.isInteger(n) ? String(n) : Number(n).toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  }

  function isSuperAdmin() {
    return document.documentElement.dataset.role === "super_admin";
  }

  // ---- one class's gradebook (read-only; a super admin can correct a final grade) ----

  function gradebookCell(w, a, s) {
    if (!w) return '<td class="gb-cell gb-cell--none">–</td>';
    var label = w.status_label;
    var detail = "";
    var tip = s.name + " · " + a.title + ": " + w.status_label;
    if (w.status === "graded") {
      label = num(w.score) + "/" + num(w.max_score);
      if (w.correction) {
        detail = "Corrected · was " + (w.correction.original_score == null ? "–" : num(w.correction.original_score));
        tip += " · Corrected: " + w.correction.reason;
      } else if (w.penalty_pct > 0) {
        detail = "−" + num(w.penalty_pct) + "% late";
      }
    } else if (w.status === "submitted" && w.is_late) {
      detail = w.days_late + "d late";
    }
    var fix = w.status === "graded" && isSuperAdmin()
      ? '<button type="button" class="gb-excuse" data-ac-correct="' + w.submission_id + '" data-name="' + esc(s.name) +
        '" data-title="' + esc(a.title) + '" data-score="' + w.score + '" data-max="' + w.max_score +
        '" aria-label="Correct ' + esc(s.name + "'s grade for " + a.title) + '">Correct</button>'
      : "";
    return '<td class="gb-cell gb-cell--' + w.status + (w.is_late ? " gb-cell--late" : "") +
      (w.correction ? " gb-cell--corrected" : "") + '" title="' + esc(tip) + '">' +
      '<span class="gb-value">' + esc(label) + "</span>" +
      (detail ? '<span class="gb-detail">' + esc(detail) + "</span>" : "") + fix + "</td>";
  }

  function loadGradebook(classId) {
    state.gradebookId = classId;
    var card = $("ac-gradebook");
    card.hidden = false;
    $("ac-gb-body").innerHTML = '<p class="section-note">Loading the gradebook…</p>';
    return request(GRADEBOOK_API + "?view=class&class_id=" + encodeURIComponent(classId)).then(function (data) {
      if (state.gradebookId !== classId) return;
      $("ac-gb-title").textContent = "Gradebook: " + data.class.title;
      $("ac-gb-note").textContent = "Read-only. Grades come from " + (data.class.teacher_name || "the class's teacher") +
        (isSuperAdmin()
          ? ". As super admin you can correct a final grade; the change and its reason are kept on record."
          : ". Only a super admin can correct a final grade.");
      if (!data.students.length || !data.assignments.length) {
        $("ac-gb-body").innerHTML = '<p class="section-note">' +
          (data.students.length ? "No assignments yet." : "No students yet.") + "</p>";
        return;
      }
      var cols = data.assignments.map(function (a) {
        return '<th scope="col" class="gb-col"><span class="gb-col-title">' + esc(a.title) + "</span></th>";
      }).join("");
      var rows = data.students.map(function (s) {
        return '<tr class="' + (s.at_risk.length ? "gb-row--risk" : "") + '">' +
          '<th scope="row" class="gb-name">' + esc(s.name) + "</th>" +
          '<td class="gb-standing"><strong>' + (s.average == null ? "—" : esc(s.average) + "%") + "</strong>" +
          (s.at_risk.length ? '<span class="gb-risk" title="' + esc(s.at_risk.join(" · ")) + '">At risk</span>' : "") + "</td>" +
          data.assignments.map(function (a) { return gradebookCell(s.work[a.task_id], a, s); }).join("") + "</tr>";
      }).join("");
      $("ac-gb-body").innerHTML = '<div class="table-wrapper gb-wrap"><table class="gb-table">' +
        '<caption class="sr-only">Gradebook for ' + esc(data.class.title) + "</caption>" +
        '<thead><tr><th scope="col" class="gb-name">Student</th><th scope="col">Standing</th>' + cols + "</tr></thead>" +
        "<tbody>" + rows + "</tbody></table></div>";
    }).catch(function (err) {
      $("ac-gb-body").innerHTML = '<p class="section-note">' + esc(err.message) + "</p>";
    });
  }

  function openCorrect(btn) {
    var form = $("ac-correct-form");
    form.reset();
    form.dataset.submission = btn.getAttribute("data-ac-correct");
    var max = Number(btn.getAttribute("data-max"));
    $("ac-correct-meta").textContent = btn.getAttribute("data-name") + " · " + btn.getAttribute("data-title") +
      " · now " + num(Number(btn.getAttribute("data-score"))) + "/" + num(max);
    $("ac-correct-score").max = String(max);
    correctError("");
    $("ac-correct-dialog").showModal();
    $("ac-correct-score").focus();
  }

  function correctError(message) {
    var el = $("ac-correct-form").querySelector(".form-message");
    el.textContent = message || "";
    el.hidden = !message;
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
            '<td class="ac-actions"><button type="button" class="btn tc-btn-sm" data-ac-gradebook="' + c.id + '">Gradebook</button> ' +
            '<button type="button" class="btn tc-btn-sm tc-btn-danger" data-ac-delete="' + c.id + '" data-ac-title="' +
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

    $("ac-correct-form").addEventListener("submit", function (e) {
      e.preventDefault();
      var form = e.target;
      var score = form.elements.score.value.trim();
      var reason = form.elements.reason.value.trim();
      if (score === "") return correctError("Enter the corrected score.");
      if (reason.length < 10) return correctError("Give the reason for the correction (at least 10 characters).");
      var btn = form.querySelector("[type=submit]");
      btn.disabled = true;
      request(GRADEBOOK_API, { action: "correct_grade", submission_id: Number(form.dataset.submission), score: Number(score), reason: reason })
        .then(function (data) {
          $("ac-correct-dialog").close();
          toast(data.message);
          return Promise.all([load(), state.gradebookId ? loadGradebook(state.gradebookId) : null]);
        })
        .catch(function (err) { correctError(err.message); })
        .then(function () { btn.disabled = false; });
    });

    section.addEventListener("change", function (e) {      var sel = e.target.closest("[data-ac-assign]");
      if (!sel || !sel.value) return;
      request(CLASS_API, { action: "assign_teacher", id: Number(sel.getAttribute("data-ac-assign")), teacher_id: Number(sel.value) })
        .then(function (data) { toast(data.message); return load(); })
        .catch(function (err) { toast(err.message); load(); });
    });

    section.addEventListener("click", function (e) {
      var gb = e.target.closest("[data-ac-gradebook]");
      if (gb) {
        loadGradebook(Number(gb.getAttribute("data-ac-gradebook"))).then(function () {
          $("ac-gradebook").scrollIntoView({ behavior: "smooth", block: "start" });
        });
        return;
      }
      var fix = e.target.closest("[data-ac-correct]");
      if (fix) {
        openCorrect(fix);
        return;
      }
      if (e.target.closest("#ac-gb-close")) {
        state.gradebookId = null;
        $("ac-gradebook").hidden = true;
        return;
      }
      var del = e.target.closest("[data-ac-delete]");      if (del) {
        var title = del.getAttribute("data-ac-title");
        var delId = Number(del.getAttribute("data-ac-delete"));
        window.confirmAction("Delete " + title + "?", "Its assignments, submissions and grades are deleted too. This cannot be undone.", "Delete class")
          .then(function (yes) {
            if (!yes) return;
            return request(CLASS_API, { action: "delete_class", id: delId })
              .then(function () { toast(title + " deleted."); return load(); });
          })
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
