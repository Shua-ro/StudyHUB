// profile photo: pick or drop a photo, crop it to a square in the browser (drag, zoom, rotate,
// or buttons/keyboard for everything), then upload a 512px image to api/avatar.php.
// cropping happens here because GD isn't enabled on the server
(function () {
  const API = "api/avatar.php";
  const OUTPUT = 512;               // pixels saved
  const MAX_SOURCE = 15 * 1024 * 1024;
  const MAX_UPLOAD = 2 * 1024 * 1024;
  const STAGE = 640;                // canvas pixels (drawn at ~320 css px)
  const CROP = 512;                 // crop box inside the stage
  const RADIUS = 0.22;              // matches the rounded-square avatars

  const card = document.querySelector("#profile-photo-drop");
  if (!card) return;

  const $ = (sel) => document.querySelector(sel);
  const input = $("#profile-photo-input");
  const dialog = $("#photo-dialog");
  const canvas = $("#photo-canvas");
  const ctx = canvas.getContext("2d");
  const zoomInput = $("#photo-zoom");
  const previews = document.querySelectorAll(".photo-preview");

  const user = window.STUDYHUB_USER || {};
  const st = { img: null, w: 0, h: 0, x: 0, y: 0, zoom: 1, rot: 0, drag: null, saving: false };

  // ---------- profile card ----------

  function message(el, text, isError) {
    el.textContent = text || "";
    el.hidden = !text;
    el.classList.toggle("is-error", Boolean(isError));
  }

  function showCurrent() {
    const url = user.avatarUrl || null;
    if (window.StudyHubAvatar) {
      window.StudyHubAvatar.render($("#profile-photo-preview"), user.name || "", url);
      window.StudyHubAvatar.render($("#user-initials"), user.name || "", url);
    }
    $("#profile-photo-remove").hidden = !url;
    $("#profile-photo-choose-label").textContent = url ? "Change photo" : "Upload photo";
  }

  // ---------- reading the file ----------

  async function openFile(file) {
    const note = $("#profile-photo-message");
    message(note, "");
    if (!file) return;
    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
      message(note, "Use a JPG, PNG or WebP photo.", true);
      return;
    }
    if (file.size > MAX_SOURCE) {
      message(note, "That photo is over 15 MB. Try a smaller one.", true);
      return;
    }
    try {
      st.img = await decode(file);
    } catch (e) {
      message(note, "That photo couldn't be opened. Try another one.", true);
      return;
    }
    st.w = st.img.width;
    st.h = st.img.height;
    reset();
    message($("#photo-dialog-message"), "");
    if (!dialog.open) dialog.showModal();
    $("#photo-stage").focus();
  }

  function decode(file) {
    if (window.createImageBitmap) {
      // phone photos: respect the camera's rotation flag
      return createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => decodeWithImg(file));
    }
    return decodeWithImg(file);
  }

  function decodeWithImg(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("decode"));
      };
      img.src = url;
    });
  }

  // ---------- crop math ----------

  // size of the photo after rotation, and the scale where it just covers the crop box
  function rotated() {
    return st.rot % 2 ? { w: st.h, h: st.w } : { w: st.w, h: st.h };
  }
  function scale() {
    const r = rotated();
    return (CROP / Math.min(r.w, r.h)) * st.zoom;
  }
  // keep the crop box covered: the photo can't be moved past its own edges
  function clamp() {
    const r = rotated();
    const s = scale();
    const mx = Math.max(0, (r.w * s - CROP) / 2);
    const my = Math.max(0, (r.h * s - CROP) / 2);
    st.x = Math.max(-mx, Math.min(mx, st.x));
    st.y = Math.max(-my, Math.min(my, st.y));
  }
  function reset() {
    st.x = 0;
    st.y = 0;
    st.zoom = 1;
    st.rot = 0;
    zoomInput.value = "100";
    draw();
  }

  // draw the photo so that a CROP-sized box centred in a `size` canvas shows the crop
  function paint(g, size, boxSize) {
    const k = size / boxSize;
    const s = scale() * k;
    g.save();
    g.clearRect(0, 0, size, size);
    g.translate(size / 2 + st.x * k, size / 2 + st.y * k);
    g.rotate((st.rot * Math.PI) / 2);
    g.drawImage(st.img, (-st.w * s) / 2, (-st.h * s) / 2, st.w * s, st.h * s);
    g.restore();
  }

  function roundedRect(g, x, y, size, r) {
    g.moveTo(x + r, y);
    g.arcTo(x + size, y, x + size, y + size, r);
    g.arcTo(x + size, y + size, x, y + size, r);
    g.arcTo(x, y + size, x, y, r);
    g.arcTo(x, y, x + size, y, r);
    g.closePath();
  }

  function draw() {
    if (!st.img) return;
    clamp();
    // stage: whole photo, dimmed outside the crop box
    ctx.save();
    ctx.fillStyle = "#0b0f0d";
    ctx.fillRect(0, 0, STAGE, STAGE);
    ctx.translate(STAGE / 2 + st.x, STAGE / 2 + st.y);
    ctx.rotate((st.rot * Math.PI) / 2);
    const s = scale();
    ctx.drawImage(st.img, (-st.w * s) / 2, (-st.h * s) / 2, st.w * s, st.h * s);
    ctx.restore();

    const o = (STAGE - CROP) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, STAGE, STAGE);
    roundedRect(ctx, o, o, CROP, CROP * RADIUS);
    ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
    ctx.fill("evenodd");
    ctx.beginPath();
    roundedRect(ctx, o, o, CROP, CROP * RADIUS);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();

    previews.forEach((p) => paint(p.getContext("2d"), p.width, CROP));
  }

  function move(dx, dy) {
    st.x += dx;
    st.y += dy;
    draw();
  }

  function setZoom(z) {
    st.zoom = Math.max(1, Math.min(4, z));
    zoomInput.value = String(Math.round(st.zoom * 100));
    draw();
  }

  // ---------- saving ----------

  function toBlob(c, type, quality) {
    return new Promise((resolve) => c.toBlob(resolve, type, quality));
  }

  async function save() {
    if (st.saving || !st.img) return;
    const errorEl = $("#photo-dialog-message");
    const btn = $("#photo-save");
    st.saving = true;
    btn.disabled = true;
    btn.textContent = "Saving…";
    message(errorEl, "");

    try {
      const out = document.createElement("canvas");
      out.width = out.height = OUTPUT;
      paint(out.getContext("2d"), OUTPUT, CROP);
      // WebP where the browser can make it, otherwise JPEG
      let blob = await toBlob(out, "image/webp", 0.9);
      if (!blob || blob.type !== "image/webp") blob = await toBlob(out, "image/jpeg", 0.9);
      if (blob && blob.size > MAX_UPLOAD) blob = await toBlob(out, "image/jpeg", 0.75);
      if (!blob) throw new Error("Your browser couldn't prepare the photo. Try another browser.");

      const form = new FormData();
      form.append("action", "upload");
      form.append("photo", blob, blob.type === "image/webp" ? "photo.webp" : "photo.jpg");
      const res = await fetch(API, { method: "POST", credentials: "same-origin", body: form });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "Couldn't save the photo.");

      user.avatarUrl = data.avatarUrl;
      showCurrent();
      dialog.close();
      message($("#profile-photo-message"), "Photo updated", false);
    } catch (err) {
      message(errorEl, err.message, true);
    } finally {
      st.saving = false;
      btn.disabled = false;
      btn.textContent = "Save photo";
    }
  }

  async function removePhoto() {
    const note = $("#profile-photo-message");
    const btn = $("#profile-photo-remove");
    btn.disabled = true;
    try {
      const form = new FormData();
      form.append("action", "remove");
      const res = await fetch(API, { method: "POST", credentials: "same-origin", body: form });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.message || "Couldn't remove the photo.");
      user.avatarUrl = null;
      showCurrent();
      message(note, "Photo removed. Your initials show instead.", false);
      $("#profile-photo-choose").focus();
    } catch (err) {
      message(note, err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------- events ----------

  $("#profile-photo-choose").addEventListener("click", () => input.click());
  $("#photo-choose-other").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    openFile(input.files && input.files[0]);
    input.value = "";
  });
  $("#profile-photo-remove").addEventListener("click", removePhoto);

  ["dragenter", "dragover"].forEach((type) =>
    card.addEventListener(type, (e) => {
      e.preventDefault();
      card.classList.add("is-dragover");
    }),
  );
  ["dragleave", "drop"].forEach((type) =>
    card.addEventListener(type, (e) => {
      e.preventDefault();
      card.classList.remove("is-dragover");
    }),
  );
  card.addEventListener("drop", (e) => openFile(e.dataTransfer && e.dataTransfer.files[0]));

  zoomInput.addEventListener("input", () => setZoom(Number(zoomInput.value) / 100));
  document.querySelectorAll("[data-photo-zoom]").forEach((b) =>
    b.addEventListener("click", () => setZoom(st.zoom + Number(b.dataset.photoZoom))),
  );
  document.querySelectorAll("[data-photo-move]").forEach((b) =>
    b.addEventListener("click", () => {
      const [dx, dy] = b.dataset.photoMove.split(",").map(Number);
      move(dx * 24, dy * 24);
    }),
  );
  $("#photo-rotate").addEventListener("click", () => {
    st.rot = (st.rot + 1) % 4;
    draw();
  });
  $("#photo-reset").addEventListener("click", reset);
  $("#photo-save").addEventListener("click", save);
  document.querySelector("[data-photo-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });

  const stage = $("#photo-stage");
  stage.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 48 : 12;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (moves[e.key]) {
      e.preventDefault();
      move(...moves[e.key]);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      setZoom(st.zoom + 0.1);
    } else if (e.key === "-") {
      e.preventDefault();
      setZoom(st.zoom - 0.1);
    }
  });
  stage.addEventListener("pointerdown", (e) => {
    if (!st.img) return;
    st.drag = { px: e.clientX, py: e.clientY, x: st.x, y: st.y };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("is-dragging");
  });
  stage.addEventListener("pointermove", (e) => {
    if (!st.drag) return;
    const k = STAGE / stage.clientWidth;
    st.x = st.drag.x + (e.clientX - st.drag.px) * k;
    st.y = st.drag.y + (e.clientY - st.drag.py) * k;
    draw();
  });
  const endDrag = () => {
    st.drag = null;
    stage.classList.remove("is-dragging");
  };
  stage.addEventListener("pointerup", endDrag);
  stage.addEventListener("pointercancel", endDrag);
  stage.addEventListener(
    "wheel",
    (e) => {
      if (!st.img) return;
      e.preventDefault();
      setZoom(st.zoom - Math.sign(e.deltaY) * 0.08);
    },
    { passive: false },
  );

  showCurrent();
})();
