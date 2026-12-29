// Runs in <head> before first paint: storage migration, theme, and text size.
// Move data saved under the app's original keys to the current keys before
// anything reads it. The key mapping lives in liferig-data.js.
try { window.LiferigData.migrateLegacyStorage(window.localStorage); } catch (e) {}
// Set the theme before anything is drawn. "system" follows the phone.
window.liferigTheme = (function () {
  var dark = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : { matches: false }, chosen = "system";
  function show() {
    var t = chosen === "system" ? (dark.matches ? "dark" : "light") : chosen;
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#161716" : "#F6F1E8";
  }
  if (dark.addEventListener) dark.addEventListener("change", show);
  // Light used to be the starting setting, so only keep it if it was picked since then
  function read(s) { return s.theme === "dark" || (s.theme === "light" && s.themeSet) ? s.theme : "system"; }
  try { chosen = read(JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}); } catch (e) {}
  show();
  // Text size and weight too, so the page doesn't jump
  window.liferigText = function (s) {
    var root = document.documentElement;
    root.style.setProperty("--font-size", /^(15|16|18|21|24)px$/.test(s.fontsize) ? s.fontsize : "16px");
    root.classList.toggle("bold-text", s.bold === true);
  };
  try { window.liferigText(JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}); } catch (e) {}
  return { read: read, set: function (t) { chosen = t; show(); } };
})();
