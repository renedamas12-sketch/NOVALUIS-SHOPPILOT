/* ShopPilot — enregistrement du service worker (application installable Android). */
(function () {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function () {
      /* L'application fonctionne normalement sans service worker. */
    });
  });
})();
