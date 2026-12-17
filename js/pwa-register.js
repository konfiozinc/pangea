/*
 * PANGEA · js/pwa-register.js
 * KZ-PANGEA-002 · F1: registro del Service Worker y estilos de terceros.
 *
 * Vive fuera de index.html para que la CSP pueda prohibir los scripts inline
 * (script-src 'self' https://cdn.jsdelivr.net, sin 'unsafe-inline').
 */
(function () {
  'use strict';

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('service-worker.js', { scope: './' }).then(function (reg) {
        reg.addEventListener('updatefound', function () {
          var sw = reg.installing;
          if (!sw) return;
          sw.addEventListener('statechange', function () {
            if (sw.state === 'installed' && navigator.serviceWorker.controller) {
              navigator.serviceWorker.controller.postMessage({ type: 'SW_UPDATED_CHECK' });
            }
          });
        });
      }).catch(function (err) {
        console.warn('[pangea] Service Worker no registrado:', err && err.message);
      });
    });
  }

  /* Hoja de estilos de Leaflet: se inyecta sin bloquear el primer pintado.
     Antes estaba en index.html con media="print" onload=..., que es un manejador
     inline y la CSP lo bloquearía. Se conserva el mismo archivo y su versión
     exacta, ahora con integrity SRI. */
  function loadLeafletCss() {
    if (document.querySelector('link[data-pangea-leaflet-css]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
    link.crossOrigin = 'anonymous';
    link.integrity = 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H';
    link.setAttribute('data-pangea-leaflet-css', '');
    document.head.appendChild(link);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadLeafletCss);
  else loadLeafletCss();
})();
