// Light or dark. Follows the device, or Claude when the page is an artifact, until someone picks with the button.
// The answer goes in data-look on the root, which every colour in the page and the model reads. The page never relies on
// color-scheme or data-theme for its colours, because the site showing it may set those itself.
window.Theme = (() => {
  const root = document.documentElement, device = matchMedia("(prefers-color-scheme:dark)"), KEY = "homebase-theme", heard = [];
  let pick = "";
  try {pick = localStorage.getItem(KEY) || ""} catch {}
  const given = () => root.dataset.theme || (device.matches ? "dark" : "light"), now = () => pick || given();
  const apply = () => {const t = now(); if (root.dataset.look !== t) {root.dataset.look = t; heard.forEach(f => f(t))}};
  new MutationObserver(apply).observe(root, {attributes: true, attributeFilter: ["data-theme"]});
  device.addEventListener("change", apply); apply();
  return {
    now,
    // Picking what the device already shows goes back to following it.
    toggle() {const to = now() === "dark" ? "light" : "dark"; pick = to === given() ? "" : to; try {pick ? localStorage.setItem(KEY, pick) : localStorage.removeItem(KEY)} catch {} apply()},
    watch(f) {heard.push(f); f(now())},
  };
})();
