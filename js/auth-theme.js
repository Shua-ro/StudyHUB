// login/signup: use the theme the user picked in the app (same key as app.js).
// loaded in <head> without defer so the page never flashes the wrong theme
(() => {
  let choice = "dark";
  try {
    choice = localStorage.getItem("studyhub-theme") || "dark";
  } catch {
    /* storage blocked, keep dark */
  }
  if (choice === "system") {
    choice = window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  document.documentElement.setAttribute("data-theme", choice === "light" ? "light" : "dark");
})();
