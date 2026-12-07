// SHUA (StudyHub Assistant): floating button (bottom right) + chat panel, on every student page.
// talks only to api/assistant.php, which adds the student's data and calls the AI provider
// (the key never reaches the browser). the conversation lasts until a reload, across pages.
(() => {
  const card = document.querySelector("#assistant");
  if (!card) return; // removed for teachers/admins by applyRoleView

  const fab = card.querySelector("#assistant-fab");
  const panel = card.querySelector("#assistant-panel");
  const phone = matchMedia("(max-width: 760px)");

  function openPanel() {
    panel.hidden = false;
    fab.hidden = true;
    fab.setAttribute("aria-expanded", "true");
    document.body.classList.toggle("assistant-sheet-open", phone.matches); // stop the page scrolling behind
    (form.hidden ? card.querySelector("#assistant-close") : input).focus();
    log.scrollTop = log.scrollHeight;
  }

  function closePanel() {
    panel.hidden = true;
    fab.hidden = false;
    fab.setAttribute("aria-expanded", "false");
    document.body.classList.remove("assistant-sheet-open");
    fab.focus();
  }

  fab.addEventListener("click", openPanel);
  card.querySelector("#assistant-close").addEventListener("click", closePanel);
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel();
    }
  });
  phone.addEventListener("change", () => {
    if (!panel.hidden) document.body.classList.toggle("assistant-sheet-open", phone.matches);
  });

  const log = card.querySelector("#assistant-log");
  const form = card.querySelector("#assistant-form");
  const input = card.querySelector("#assistant-input");
  const button = form.querySelector('button[type="submit"]');
  const suggestions = card.querySelector("#assistant-suggestions");
  const left = card.querySelector("#assistant-left");
  const history = []; // [{ role: "user" | "assistant", content }]

  function setLeft(n) {
    if (typeof n === "number") left.textContent = `StudyHub Assistant · ${n} question${n === 1 ? "" : "s"} left today`;
  }

  // plain text in, with line breaks kept (textContent, never innerHTML: the reply is model output)
  function addMessage(role, text, extraClass = "") {
    const item = document.createElement("div");
    item.className = `assistant-msg is-${role} ${extraClass}`.trim();
    const who = document.createElement("span");
    who.className = "sr-only";
    who.textContent = role === "user" ? "You: " : "SHUA: ";
    const body = document.createElement("p");
    // models sometimes add markdown anyway: drop **bold** / ## heading marks, they show up as raw symbols
    body.textContent = role === "assistant" ? text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#{1,6}\s+/gm, "") : text;
    item.append(who, body);
    log.append(item);
    log.hidden = false;
    card.querySelector("#assistant-intro").hidden = true;
    log.scrollTop = log.scrollHeight;
    return item;
  }

  function setOff() {
    form.hidden = true;
    suggestions.hidden = true;
    card.querySelector("#assistant-off").hidden = false;
    left.textContent = "StudyHub Assistant";
  }

  async function ask(question) {
    question = question.trim();
    if (!question || button.disabled) return;
    addMessage("user", question);
    input.value = "";
    suggestions.hidden = true;
    button.disabled = true;
    input.disabled = true;
    const thinking = addMessage("assistant", "Thinking…", "is-pending");

    try {
      const res = await fetch("api/assistant.php", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ message: question, history }),
      });
      const data = await res.json().catch(() => ({}));
      thinking.remove();
      if (data.ok) {
        history.push({ role: "user", content: question }, { role: "assistant", content: data.reply });
        addMessage("assistant", data.reply);
      } else if (data.notReady) {
        setOff();
      } else {
        addMessage("assistant", data.message || "Something went wrong. Try again.", "is-error");
      }
      setLeft(data.left);
    } catch {
      thinking.remove();
      addMessage("assistant", "Can't reach the server. Is Apache running?", "is-error");
    } finally {
      button.disabled = false;
      input.disabled = false;
      input.focus();
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    ask(input.value);
  });
  suggestions.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-ask]");
    if (chip) ask(chip.dataset.ask);
  });

  // set up? questions left?
  fetch("api/assistant.php", { credentials: "same-origin" })
    .then((res) => res.json())
    .then((data) => {
      if (!data.ok) return;
      if (!data.ready) setOff();
      else setLeft(data.left);
    })
    .catch(() => {});
})();
