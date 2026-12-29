if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
// Ask the browser not to clear this app's data when space runs low
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
