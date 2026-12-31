// Light or dark. Follows the device, or Claude when the page is an artifact, until someone picks with the button.
window.Theme = (() => {
  const root = document.documentElement, device = matchMedia("(prefers-color-scheme:dark)"), KEY = "homebase-theme";
  let host = root.dataset.theme || "", pick = "", tell = () => {};
  try {pick = localStorage.getItem(KEY) || ""} catch {}
  const now = () => pick || host || (device.matches ? "dark" : "light");
  const apply = () => {const want = pick || host; if ((root.dataset.theme || "") !== want) {if (want) root.dataset.theme = want; else delete root.dataset.theme} tell(now())};
  new MutationObserver(() => {const t = root.dataset.theme || ""; if (t !== (pick || host)) {host = t; apply()}}).observe(root, {attributes: true, attributeFilter: ["data-theme"]});
  device.addEventListener("change", apply); apply();
  return {
    // Picking what the device already shows goes back to following it.
    toggle() {const to = now() === "dark" ? "light" : "dark"; pick = to === (host || (device.matches ? "dark" : "light")) ? "" : to; try {pick ? localStorage.setItem(KEY, pick) : localStorage.removeItem(KEY)} catch {} apply()},
    watch(f) {tell = f; f(now())},
  };
})();
