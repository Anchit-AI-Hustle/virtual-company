// Shows each phone only its own way to install.
(function () {
  var ua = navigator.userAgent;
  var app = /VentureHQApp/.test(ua) || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // An iPad asks for the computer version of a page and calls itself a Mac.
  var ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  document.documentElement.dataset.on = app ? 'app' : /Android/.test(ua) ? 'android' : ios ? 'ios' : 'computer';
  document.addEventListener('DOMContentLoaded', function () {
    document.getElementById('installed').hidden = !app;
    // Other browsers, and pages opened inside other apps, cannot install a profile.
    document.getElementById('safari').hidden = !(ios && (/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) || !/Safari\//.test(ua)));
  });
})();
