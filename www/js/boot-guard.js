/* Garde de démarrage (volontairement en JavaScript ancien, sans « ?. » ni « ?? »).
   Si l'application n'affiche rien, au lieu d'un écran vert vide on montre la cause probable :
   WebView Android trop ancienne, Cordova qui ne démarre pas, ou erreur JavaScript. */
(function () {
  var errors = [];
  var deviceReady = !window.cordova;

  function chromeVersion() {
    var m = navigator.userAgent.match(/Chrome\/(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  window.addEventListener('error', function (e) {
    var where = e.filename ? ' (' + String(e.filename).split('/').pop() + ':' + e.lineno + ')' : '';
    errors.push((e.message || 'erreur') + where);
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    errors.push('promesse : ' + (r && r.message ? r.message : r));
  });
  document.addEventListener('deviceready', function () { deviceReady = true; }, false);

  function rendered() {
    var v = document.getElementById('view');
    return !!(v && v.children.length > 0);
  }

  function show(title, lines) {
    if (document.getElementById('boot-guard')) return;
    var box = document.createElement('div');
    box.id = 'boot-guard';
    box.style.cssText = 'position:fixed;left:0;right:0;top:0;bottom:0;z-index:99999;padding:28px 22px;' +
      'overflow:auto;background:#14241a;color:#eef3ea;font:15px/1.5 sans-serif';
    var h = document.createElement('h2');
    h.style.cssText = 'margin:0 0 14px;font-size:20px;color:#c8ff3d';
    h.textContent = title;
    box.appendChild(h);
    for (var i = 0; i < lines.length; i++) {
      var p = document.createElement('p');
      p.style.cssText = 'margin:0 0 10px';
      p.textContent = lines[i];
      box.appendChild(p);
    }
    var b = document.createElement('button');
    b.textContent = 'Réessayer';
    b.style.cssText = 'margin-top:10px;padding:12px 22px;border:0;border-radius:24px;background:#c8ff3d;color:#14241a;font-weight:700;font-size:15px';
    b.onclick = function () { location.reload(); };
    box.appendChild(b);
    document.body.appendChild(box);
  }

  function diagnose(late) {
    if (rendered()) return;
    var v = chromeVersion();
    var details = ['Version du moteur web (Chrome/WebView) : ' + (v || 'inconnue'),
                   'Cordova démarré : ' + (deviceReady ? 'oui' : 'non')];
    if (errors.length) details.push('Erreur : ' + errors.slice(0, 3).join(' | '));

    if (v && v < 80) {
      show('Moteur web trop ancien', [
        'ZAFrimo a besoin d\u2019une version récente du composant « Android System WebView ».',
        'Ouvrez le Play Store, cherchez « Android System WebView » (et « Chrome »), puis appuyez sur Mettre à jour. Relancez ensuite l\u2019application.'
      ].concat(details));
    } else if (!deviceReady) {
      show('Démarrage impossible', [
        'Le moteur de l\u2019application n\u2019a pas démarré sur ce téléphone.',
        'Redémarrez le téléphone, vérifiez que « Android System WebView » est activé et à jour, puis relancez.'
      ].concat(details));
    } else if (errors.length) {
      show('Erreur au démarrage', ['Une erreur empêche l\u2019affichage de l\u2019application.'].concat(details));
    } else if (late) {
      show('Démarrage lent', ['L\u2019application met trop de temps à répondre. Vérifiez votre connexion Internet puis réessayez.'].concat(details));
    }
  }

  setTimeout(function () { diagnose(false); }, 6000);
  setTimeout(function () { diagnose(true); }, 25000);
})();