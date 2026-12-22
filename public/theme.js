// Runs before the page paints so a saved dark/light choice doesn't flash the other theme first.
try { var th = localStorage.getItem('ll_theme'); if (th) document.documentElement.dataset.theme = th; } catch (e) { /* storage blocked */ }

// Installable app: the service worker only adds an offline page (see sw.js).
if ("serviceWorker" in navigator) addEventListener("load", function () { navigator.serviceWorker.register("/sw.js").catch(function () {}); });
