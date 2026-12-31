// Run before the stylesheet so a saved theme is applied on the first paint.
(() => {
  const key = "playbox-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");
  let preference;
  try {
    preference = localStorage.getItem(key);
  } catch {
    /* The switch still works when storage is unavailable. */
  }

  function apply() {
    const dark = preference ? preference === "dark" : system.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]').content = dark
      ? "#101010"
      : "#ffffff";
    const button = document.querySelector("#theme");
    if (button) {
      button.title = dark ? "Switch to light mode" : "Switch to dark mode";
      button.setAttribute("aria-label", button.title);
    }
  }
  apply();
  system.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    document.querySelector("#theme").onclick = () => {
      preference =
        document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      apply();
      try {
        localStorage.setItem(key, preference);
      } catch {
        /* Session only. */
      }
    };
  });
})();
