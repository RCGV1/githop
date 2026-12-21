// Set the palette before the first paint, even on direct result links.
(() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const key = "hops-theme";
  let preference, button;
  try {
    preference = localStorage.getItem(key);
  } catch {}
  function render() {
    const dark = preference ? preference === "dark" : system.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (!button) return;
    button.title = dark ? "Switch to light mode" : "Switch to dark mode";
    button.setAttribute("aria-label", button.title);
    button.innerHTML =
      '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8">' +
      (dark
        ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
        : '<path d="M21 14a9.3 9.3 0 0 1-11-11 9.3 9.3 0 1 0 11 11Z"/>') +
      "</svg>";
  }
  render();
  system.addEventListener("change", render);
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) {
      preference = event.newValue;
      render();
    }
  });
  document.addEventListener("DOMContentLoaded", () => {
    button = document.getElementById("theme");
    if (!button) return;
    render();
    button.onclick = () => {
      preference = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      render();
      try {
        localStorage.setItem(key, preference);
      } catch {}
    };
  });
})();
