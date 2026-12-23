// Work Order Maker. Everything is kept in this browser's localStorage; nothing is uploaded.
(function () {
  'use strict';
  var KEY = 'work-orders-v1', $ = function (id) { return document.getElementById(id); };
  var form = $('wo'), linesBox = $('lines'), pad = $('pad'), pen = pad.getContext('2d');
  var store, job, storageWorks = true;

  function today() { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function load() {
    try { var s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.jobs) && s.jobs.length) return s; } catch (e) { /* start fresh */ }
    return { jobs: [], current: null, next: 1 };
  }
  function blank() {
    var last = store.jobs[store.jobs.length - 1] || {};
    var j = { id: 'j' + Date.now() + Math.random().toString(36).slice(2, 6), number: 'WO-' + String(store.next).padStart(3, '0'), date: today(), bizName: last.bizName || '', bizContact: last.bizContact || '', notes: last.notes || '', tax: last.tax || '', currency: last.currency || guessCurrency(), lines: [{}, {}], strokes: [] };
    store.next += 1; store.jobs.push(j); store.current = j.id;
    return j;
  }
  function guessCurrency() {
    var region = (navigator.language || '').split('-')[1];
    return { US: 'USD', GB: 'GBP', AU: 'AUD', CA: 'CAD', AE: 'AED', IE: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR' }[region] || 'INR';
  }
  var timer;
  function save(now) {
    clearTimeout(timer);
    if (!now) { timer = setTimeout(function () { save(true); }, 300); return; }
    try { localStorage.setItem(KEY, JSON.stringify(store)); storageWorks = true; } catch (e) { storageWorks = false; }
    $('saved').textContent = storageWorks ? 'Saved on this device' : 'This browser is not letting us save. Make the PDF before you close the page.';
    $('saved').classList.toggle('bad', !storageWorks);
    listJobs();
  }
  function listJobs() {
    var sel = $('jobs'); sel.textContent = '';
    store.jobs.slice().reverse().forEach(function (j) {
      var o = document.createElement('option'); o.value = j.id; o.selected = j.id === job.id;
      o.textContent = (j.number || 'No number') + (j.customer ? ', ' + j.customer : ''); sel.appendChild(o);
    });
  }
  // A signature covers what was on the sheet when it was given, so later edits are declared.
  function touched() { if (job.signedAt && !job.editedAfter) { job.editedAfter = true; drawPad(); } }
  function money(n) {
    try { return new Intl.NumberFormat(job.currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency: job.currency }).format(n); } catch (e) { return job.currency + ' ' + n.toFixed(2); }
  }
  // Money is added up in whole paise or cents, so the total always matches the lines.
  function cents(l) { return Math.round((parseFloat(l.qty) || 0) * (parseFloat(l.rate) || 0) * 100); }
  function totals() {
    var sub = job.lines.reduce(function (t, l) { return t + cents(l); }, 0);
    var tax = Math.round(sub * Math.min(Math.max(parseFloat(job.tax) || 0, 0), 100) / 100);
    $('subtotal').textContent = money(sub / 100); $('taxAmount').textContent = money(tax / 100); $('total').textContent = money((sub + tax) / 100);
    linesBox.querySelectorAll('.line').forEach(function (row, i) {
      var l = job.lines[i]; row.querySelector('.amount').textContent = money(cents(l) / 100);
      row.classList.toggle('blank', !l.what && !l.qty && !l.rate);
    });
  }
  function drawLines() {
    linesBox.textContent = '';
    job.lines.forEach(function (l, i) {
      var row = document.createElement('div'); row.className = 'line';
      [['what', 'Item', 'text'], ['qty', 'Quantity', 'number'], ['rate', 'Rate', 'number']].forEach(function (f) {
        var box = document.createElement('div'), label = document.createElement('label'), input = document.createElement('input');
        box.className = f[0]; input.id = f[0] + i; label.htmlFor = input.id; label.textContent = f[1];
        input.type = f[2]; input.value = l[f[0]] || ''; if (f[2] === 'number') { input.inputMode = 'decimal'; input.min = '0'; input.step = 'any'; } else input.maxLength = 200;
        input.addEventListener('input', function () { l[f[0]] = input.value; totals(); touched(); save(); });
        box.append(label, input); row.appendChild(box);
      });
      var amt = document.createElement('div'); amt.className = 'amount'; row.appendChild(amt);
      var drop = document.createElement('button'); drop.type = 'button'; drop.className = 'drop'; drop.textContent = 'Remove'; drop.setAttribute('aria-label', 'Remove line ' + (i + 1));
      drop.addEventListener('click', function () { job.lines.splice(i, 1); touched(); if (!job.lines.length) job.lines.push({}); drawLines(); save(); $('add').focus(); });
      row.appendChild(drop); linesBox.appendChild(row);
    });
    totals();
  }

  // Signature: strokes are kept as fractions of the box, so they survive rotation and print sharply.
  function drawPad() {
    var box = pad.getBoundingClientRect(), dpr = Math.max(window.devicePixelRatio || 1, 2);
    if (!box.width) return;
    pad.width = box.width * dpr; pad.height = box.height * dpr;
    pen.lineWidth = 2.4 * dpr; pen.lineCap = pen.lineJoin = 'round'; pen.strokeStyle = pen.fillStyle = '#14204A';
    job.strokes.forEach(function (s) {
      pen.beginPath();
      s.forEach(function (p, i) { pen[i ? 'lineTo' : 'moveTo'](p[0] * pad.width, p[1] * pad.height); });
      if (s.length === 1) { pen.arc(s[0][0] * pad.width, s[0][1] * pad.height, pen.lineWidth / 2, 0, 7); pen.fill(); } else pen.stroke();
    });
    var has = job.strokes.length > 0;
    form.classList.toggle('signed', has); $('hint').hidden = has;
    $('signedAt').textContent = has && job.signedAt ? new Date(job.signedAt).toLocaleString() + (job.editedAfter ? '. Edited after signing' : '') : 'Not signed';
  }
  var stroke = null;
  function point(ev) { var b = pad.getBoundingClientRect(); return [(ev.clientX - b.left) / b.width, (ev.clientY - b.top) / b.height].map(function (n) { return Math.round(n * 1e4) / 1e4; }); }
  pad.addEventListener('pointerdown', function (ev) { ev.preventDefault(); pad.setPointerCapture(ev.pointerId); stroke = [point(ev)]; job.strokes.push(stroke); drawPad(); });
  pad.addEventListener('pointermove', function (ev) { if (stroke) { stroke.push(point(ev)); drawPad(); } });
  function lift() {
    if (!stroke) return;
    stroke = null; var first = !job.signedAt; job.signedAt = new Date().toISOString(); drawPad(); save();
    if (first) window.countAction('signed');
  }
  pad.addEventListener('pointerup', lift); pad.addEventListener('pointercancel', lift);
  $('clear').addEventListener('click', function () { job.strokes = []; job.signedAt = null; job.editedAfter = false; drawPad(); save(); });
  window.addEventListener('resize', drawPad); window.addEventListener('beforeprint', function () { window.preparePrint(form); drawPad(); }); window.addEventListener('afterprint', drawPad);

  function fields() { return Array.prototype.filter.call(form.elements, function (e) { return e.name; }); }
  function show() { fields().forEach(function (e) { e.value = job[e.name] || ''; }); drawLines(); drawPad(); listJobs(); }
  form.addEventListener('input', function (ev) {
    if (!ev.target.name) return;
    job[ev.target.name] = ev.target.value;
    if (ev.target.name === 'currency' || ev.target.name === 'tax') totals();
    if (ev.target.name !== 'signer') touched();
    save();
  });
  form.addEventListener('submit', function (ev) { ev.preventDefault(); });
  $('add').addEventListener('click', function () { job.lines.push({}); drawLines(); save(); $('what' + (job.lines.length - 1)).focus(); });
  $('new').addEventListener('click', function () { job = blank(); show(); save(true); $('customer').focus(); });
  $('jobs').addEventListener('change', function (ev) { save(true); job = store.jobs.find(function (j) { return j.id === ev.target.value; }); store.current = job.id; show(); save(true); });
  var armed = null;
  $('remove').addEventListener('click', function () {
    var b = $('remove');
    if (armed !== job.id) { armed = job.id; b.textContent = 'Tap again to delete ' + (job.number || 'it'); setTimeout(function () { armed = null; b.textContent = 'Delete this one'; }, 5000); return; }
    armed = null; b.textContent = 'Delete this one';
    store.jobs = store.jobs.filter(function (j) { return j !== job; });
    job = store.jobs[store.jobs.length - 1] || blank(); store.current = job.id; show(); save(true);
  });
  $('print').addEventListener('click', function () {
    save(true); window.preparePrint(form); window.countAction('saved_pdf');
    var title = document.title; document.title = [job.number, job.customer].filter(Boolean).join(' ') || 'Work order';
    window.print(); document.title = title;
  });
  window.addEventListener('pagehide', function () { if (storageWorks) save(true); });

  store = load();
  job = store.jobs.find(function (j) { return j.id === store.current; }) || store.jobs[store.jobs.length - 1] || blank();
  show(); if (window.document.fonts) document.fonts.ready.then(drawPad);
}());
