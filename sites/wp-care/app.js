// The free version check.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var form = $('check'), input = $('site'), slip = $('slip'), button = form.querySelector('button');
  function show(host, yours, latest, tone, text, next) {
    $('slip-host').textContent = host; $('v-yours').textContent = yours; $('v-latest').textContent = latest;
    $('slip-say').textContent = text; $('slip-next').hidden = !next; slip.dataset.tone = tone;
  }
  var SAY = {
    outdated: ['bad', function (d) { return 'This site declares WordPress ' + d.version + '. WordPress.org says only the latest series is safe and actively maintained, so an update is due. Take a full backup first.'; }],
    patch_behind: ['warn', function (d) { return 'You are on the current series but a newer patch, ' + d.latest + ', is out. Patches often carry security fixes.'; }],
    current: ['good', function () { return 'WordPress itself is up to date. We cannot see plugins, themes or backups from outside, so check those too.'; }],
    hidden: ['warn', function () { return 'This is a WordPress site, but it does not say which version it runs. Look under Dashboard, Updates after you log in.'; }],
    prerelease: ['warn', function (d) { return 'This site declares WordPress ' + d.version + ', a test version that is not meant for a business site. Move it to the released version.'; }],
    unknown_latest: ['warn', function (d) { return 'This site declares WordPress ' + d.version + '. We could not reach WordPress.org to compare it, so try again in a minute.'; }],
    not_wordpress: ['', function () { return 'We found no sign of WordPress on this homepage. If it is a WordPress site, a security plugin may be hiding it.'; }]
  };
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var value = input.value.trim();
    if (!value) { show('Your site', '?', '?', 'bad', 'Enter your website address first, for example yourbusiness.in'); input.focus(); return; }
    button.disabled = true; button.textContent = 'Checking';
    show(value, '...', '...', '', 'Opening the homepage. This can take a few seconds.');
    fetch('/api/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: value }) }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); }).then(function (x) {
      if (!x.ok) return show(value, '?', '?', 'bad', x.d.error);
      var say = SAY[x.d.verdict];
      show(x.d.host, x.d.version || (x.d.isWordPress ? 'Hidden' : 'None'), x.d.latest || '?', say[0], say[1](x.d), x.d.isWordPress);
      var site = document.getElementById('f-website'); if (site && !site.value) site.value = x.d.host;
      window.countAction('site_checked');
    }).catch(function () { show(value, '?', '?', 'bad', 'The check did not finish. See if you are online, then try again.'); })
      .then(function () { button.disabled = false; button.textContent = 'Check my site'; });
  });
}());
