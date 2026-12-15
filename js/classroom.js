// student classroom page: loads joined classes and posts, join form (teacher one is teacher_classroom.js)
(function () {
  var API_URL = "api/classroom.php";

  var state = {
    role: "student",
    classrooms: [],
    posts: [],
    students: [],
    joinRequests: [],
    query: ""
  };

  window.classroomState = state;

  function byId(id) {
    return document.getElementById(id);
  }

  function showNotice(el, message, isError) {
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    el.dataset.tone = isError ? "error" : "success";
  }

  function hideNotice(el) {
    if (!el) return;
    el.textContent = "";
    el.hidden = true;
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function postAction(payload) {
    return fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error((data && data.message) ? data.message : "Request failed.");
        }
        if (!data) {
          throw new Error("Empty response from server.");
        }
        if (!data.ok) {
          throw new Error(data.message ? data.message : "Request failed.");
        }
        return data;
      });
    });
  }

  // the student page (class switcher, class header, work, posts) is drawn by classroom_tasks.js,
  // which also has the tasks; this file only loads the classes and posts and handles joining
  function renderStudentView() {
    if (window.renderStudentClassroom) window.renderStudentClassroom();
  }

  // classes the student asked to join: waiting for the teacher, or declined (they can ask again)
  function renderJoinRequests() {
    var el = byId("student-join-pending");
    if (!el) return;
    var reqs = state.joinRequests;
    el.hidden = !reqs.length;
    el.innerHTML = reqs.map(function (r) {
      var declined = r.status === "declined";
      return (
        '<li class="sc-pending-item' + (declined ? " is-declined" : "") + '">' +
        "<strong>" + escapeHtml(r.classroom_title) + "</strong> " +
        "<span>" + (declined
          ? "Your request was declined. Talk to your teacher if this is a mistake."
          : "Waiting for " + escapeHtml(r.teacher_name || "your teacher") + " to approve your request.") +
        "</span></li>"
      );
    }).join("");
  }

  function loadClassroom() {    var url = state.query
      ? API_URL + "?q=" + encodeURIComponent(state.query)
      : API_URL;

    return fetch(url, { credentials: "same-origin" })
      .then(function (res) {
        return res.json();
      })
      .then(function (data) {
        if (!data) return;
        if (!data.ok) return;
        state.role = data.role ? data.role : "student";
        state.classrooms = Array.isArray(data.classrooms) ? data.classrooms : [];
        state.posts = Array.isArray(data.posts) ? data.posts : [];
        state.students = Array.isArray(data.students) ? data.students : [];
        state.joinRequests = state.role === "student" && Array.isArray(data.join_requests) ? data.join_requests : [];
        window.classroomState = state;
        renderJoinRequests();
        renderStudentView();
        var studentRowsEl = byId("teacher-student-rows");
        if (studentRowsEl && state.students.length) {
          studentRowsEl.innerHTML = state.students
            .map(function (student) {
              return (
                "<tr><td>" +
                escapeHtml(student.name) +
                "</td><td>" +
                escapeHtml(student.submitted != null ? student.submitted : 0) +
                "</td><td>" +
                escapeHtml(student.reviewed != null ? student.reviewed : 0) +
                "</td></tr>"
              );
            })
            .join("");
        }
      })
      .catch(function (err) {
        console.error("[classroom.js] load error:", err);
      });
  }

  function bindClassroomEvents() {
    var joinToggleBtn = byId("class-join-toggle");
    var joinForm = byId("class-join-form");
    var joinCancelBtn = byId("class-join-cancel");
    var joinCodeInput = byId("class-join-code");
    var studentNotice = byId("student-classroom-notice");

    if (joinToggleBtn && joinForm && !joinToggleBtn.dataset.bound) {
      joinToggleBtn.dataset.bound = "1";
      joinToggleBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        joinForm.hidden = !joinForm.hidden;
        hideNotice(studentNotice);
        if (!joinForm.hidden && joinCodeInput) joinCodeInput.focus();
      });
    }

    if (joinCancelBtn && joinForm && !joinCancelBtn.dataset.bound) {
      joinCancelBtn.dataset.bound = "1";
      joinCancelBtn.addEventListener("click", function () {
        joinForm.reset();
        joinForm.hidden = true;
        hideNotice(studentNotice);
      });
    }

    if (joinForm && !joinForm.dataset.bound) {
      joinForm.dataset.bound = "1";
      joinForm.addEventListener("submit", function (e) {
        e.preventDefault();
        hideNotice(studentNotice);

        postAction({
          action: "join_class",
          code: joinCodeInput ? joinCodeInput.value.trim() : ""
        })
          .then(function (data) {
            joinForm.reset();
            joinForm.hidden = true;
            showNotice(studentNotice, data.message ? data.message : "Request sent.", false);
            return loadClassroom();
          })
          .catch(function (err) {
            showNotice(studentNotice, err.message, true);
          });
      });
    }
  }

  bindClassroomEvents();
  document.addEventListener("DOMContentLoaded", function () {
    bindClassroomEvents();
    loadClassroom();
  });
  setTimeout(bindClassroomEvents, 300);
})();