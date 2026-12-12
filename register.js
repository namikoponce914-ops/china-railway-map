"use strict";

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", {scope: "./", updateViaCache: "none"})
      .catch(error => console.warn("离线缓存未启用", error));
  });
}
