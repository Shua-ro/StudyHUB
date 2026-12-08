// StudyHub Assistant: floating button (bottom right) + chat panel, on every student page.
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
    if (typeof n === "number") left.textContent = `${n} question${n === 1 ? "" : "s"} left today`;
  }

  // **bold** inside a line -> <strong>; everything else stays text nodes
  function appendInline(parent, line) {
    line.split(/\*\*(.+?)\*\*/g).forEach((part, i) => {
      if (!part) return;
      if (i % 2) {
        const strong = document.createElement("strong");
        strong.textContent = part;
        parent.append(strong);
      } else parent.append(part);
    });
  }

  // list item without any **: bold its lead ("Calculus problem set 7" in "Calculus problem set 7 (90 min, due Wed)")
  // so names stand out from the details. no clear lead, or a long one: leave the line as it is
  function boldLead(line) {
    if (line.includes("**")) return line;
    const m = line.match(/^(.{3,60}?)(\s+\(|\s+[–—-]\s+|:\s)/);
    return m ? `**${m[1]}**${line.slice(m[1].length)}` : line;
  }

  // a small markdown subset (paragraphs, "- " / "1. " lists, **bold**) built with DOM nodes,
  // never innerHTML: the reply is model output
  function renderReply(text) {
    const body = document.createElement("div");
    body.className = "assistant-text";
    let list = null;
    let para = null;
    // the model sometimes puts its whole list on one line: "Start with X. - A - B - C"
    const lines = text.split("\n").flatMap((raw) => {
      const parts = raw.split(/\s+-\s+(?=\S)/);
      return parts.length >= 3 && /^[^-]/.test(raw.trim()) ? [parts[0], ...parts.slice(1).map((p) => "- " + p)] : [raw];
    });
    for (const raw of lines) {
      const line = raw.replace(/^#{1,6}\s+/, "").trim(); // headings show up as raw "#": keep just the words
      const item = line.match(/^(?:[-*•]|(\d+)[.)])\s+(.*)$/);
      if (!line) {
        list = para = null;
      } else if (item) {
        const tag = item[1] ? "OL" : "UL";
        if (!list || list.tagName !== tag) {
          list = document.createElement(tag);
          body.append(list);
        }
        para = null;
        const li = document.createElement("li");
        appendInline(li, boldLead(item[2]));
        list.append(li);
      } else {
        list = null;
        if (para) para.append(document.createElement("br"));
        else {
          para = document.createElement("p");
          body.append(para);
        }
        appendInline(para, line);
      }
    }
    return body;
  }

  function addMessage(role, text, extraClass = "") {
    const item = document.createElement("div");
    item.className = `assistant-msg is-${role} ${extraClass}`.trim();
    const who = document.createElement("span");
    who.className = "sr-only";
    who.textContent = role === "user" ? "You: " : "Assistant: ";
    let body;
    if (role === "assistant" && !extraClass) body = renderReply(text);
    else {
      body = document.createElement("p");
      body.textContent = text;
    }
    item.append(who, body);
    log.append(item);
    log.hidden = false;
    card.querySelector("#assistant-intro").hidden = true;
    log.scrollTop = log.scrollHeight;
    return item;
  }

  // three bouncing dots while the AI thinks; a hint about the wait appears if it takes a while
  function addThinking() {
    const item = addMessage("assistant", "", "is-pending");
    const body = item.querySelector("p");
    const dots = document.createElement("span");
    dots.className = "typing-dots";
    dots.setAttribute("aria-hidden", "true");
    dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
    const label = document.createElement("small");
    label.className = "sr-only";
    label.textContent = "Thinking…";
    body.append(dots, label);
    const hintTimer = setTimeout(() => {
      label.className = "";
      label.textContent = "Thinking… this can take up to a minute.";
      log.scrollTop = log.scrollHeight;
    }, 4000);
    return { remove: () => { clearTimeout(hintTimer); item.remove(); } };
  }

  function setOff() {
    form.hidden = true;
    suggestions.hidden = true;
    card.querySelector("#assistant-off").hidden = false;
    left.textContent = "";
  }

  async function ask(question) {
    question = question.trim();
    if (!question || button.disabled) return;
    addMessage("user", question);
    input.value = "";
    suggestions.hidden = true;
    button.disabled = true;
    input.disabled = true;
    const thinking = addThinking();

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
