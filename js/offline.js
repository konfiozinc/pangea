/*
 * PANGEA · js/offline.js
 * KZ-PANGEA-002 · F1: el script de offline.html se saca del HTML para que la
 * página de reserva también pueda llevar CSP sin 'unsafe-inline'.
 */
var TEXT = {
  es: ['Sin conexión', 'PANGEA sigue funcionando. Esta pantalla aparece porque se pidió algo que no está guardado en este dispositivo.', 'Volver a la aplicación'],
  en: ['Offline', 'PANGEA keeps working. This screen appears because something was requested that is not stored on this device.', 'Back to the app'],
  pt: ['Sem conexão', 'O PANGEA continua funcionando. Esta tela aparece porque se pediu algo que não está guardado neste dispositivo.', 'Voltar ao aplicativo'],
  fr: ['Hors ligne', "PANGEA continue de fonctionner. Cet écran apparaît parce que quelque chose a été demandé qui n'est pas enregistré sur cet appareil.", "Revenir à l'application"],
  ar: ['لا يوجد اتصال', 'يواصل PANGEA العمل. تظهر هذه الشاشة لأن شيئًا طُلب وهو غير محفوظ على هذا الجهاز.', 'العودة إلى التطبيق'],
  hi: ['कनेक्शन नहीं है', 'PANGEA काम करता रहता है। यह स्क्रीन इसलिए दिख रही है क्योंकि ऐसा कुछ माँगा गया जो इस डिवाइस में सहेजा नहीं है।', 'ऐप पर वापस जाएँ'],
  zh: ['没有连接', 'PANGEA 仍在运行。出现此屏幕是因为请求的内容没有保存在此设备上。', '返回应用'],
  ru: ['Нет подключения', 'PANGEA продолжает работать. Этот экран появился потому, что запрошено то, чего нет на этом устройстве.', 'Вернуться в приложение'],
};
var RTL = { ar: true };

(function () {
  var tags = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'es'];
  var pick = 'en';
  for (var i = 0; i < tags.length; i++) {
    var code = String(tags[i]).slice(0, 2).toLowerCase();
    if (TEXT[code]) { pick = code; break; }
  }
  var t = TEXT[pick];
  document.documentElement.lang = pick;
  document.documentElement.dir = RTL[pick] ? 'rtl' : 'ltr';
  document.getElementById('title').textContent = t[0];
  document.getElementById('body').textContent = t[1];
  document.getElementById('retry').textContent = t[2];
  document.getElementById('reload').addEventListener('click', function (e) {
    e.preventDefault();
    location.reload();
  });
})();
