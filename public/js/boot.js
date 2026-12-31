// Runs in <head> before first paint: storage migration, theme, text size, and card art.
// Move data saved under the app's original keys to the current keys before
// anything reads it. The key mapping lives in liferig-data.js.
try { window.LiferigData.migrateLegacyStorage(window.localStorage); } catch (e) {}
// Set the theme before anything is drawn. "system" follows the phone.
window.liferigTheme = (function () {
  var dark = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : { matches: false }, chosen = "system";
  function show() {
    var t = chosen === "system" ? (dark.matches ? "dark" : "light") : chosen;
    document.documentElement.dataset.theme = t;
    document.querySelector('meta[name="theme-color"]').content = t === "dark" ? "#1A1A1A" : "#F4F4F4";
  }
  if (dark.addEventListener) dark.addEventListener("change", show);
  // Light used to be the starting setting, so only keep it if it was picked since then
  function read(s) { return s.theme === "dark" || (s.theme === "light" && s.themeSet) ? s.theme : "system"; }
  try { chosen = read(JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}); } catch (e) {}
  show();
  // A size the user picked always wins. Medium used to be the starting size, so
  // only keep it if it was picked since then. "auto" follows the screen (see app.css).
  function textSize(s) { return /^(15|18|21|24)px$/.test(s.fontsize) || (s.fontsize === "16px" && s.fontsizeSet) ? s.fontsize : "auto"; }
  // Text size, weight and card art too, so the page doesn't jump
  window.liferigText = function (s) {
    var root = document.documentElement;
    var size = textSize(s);
    if (size === "auto") root.style.removeProperty("--font-size"); else root.style.setProperty("--font-size", size);
    root.classList.toggle("bold-text", s.bold === true);
    root.classList.toggle("bold-notes", s.bold === true && s.boldNotes === true);
    root.classList.toggle("no-card-art", s.cardArt === false);
  };
  try { window.liferigText(JSON.parse(localStorage.getItem(window.LiferigData.STORAGE.settings) || "{}") || {}); } catch (e) {}
  return { read: read, textSize: textSize, set: function (t) { chosen = t; show(); } };
})();
