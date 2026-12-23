(function () {
  'use strict';

  var form = document.getElementById('wo');
  var linesEl = document.getElementById('lines');
  var statusEl = document.getElementById('status');
  var sheet = document.getElementById('sheet');
  var canvas = document.getElementById('sig');
  var ctx = canvas.getContext('2d');
  var strokes = [];
  var current = null;
  var lineCount = 0;
  var signedAt = null;

  var money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

  function num(v) {
    var n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function newNumber() {
    var d = new Date();
    return 'WO-' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes());
  }
  function say(msg) { statusEl.textContent = msg; }

  // ---------- Parts and labor lines ----------
  function field(labelText, cls, input) {
    var l = document.createElement('label');
    l.className = cls;
    l.appendChild(document.createTextNode(labelText));
    l.appendChild(input);
    return l;
  }
  function addLine() {
    lineCount += 1;
    var n = lineCount;
    var row = document.createElement('div');
    row.className = 'line';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Line ' + n);

    var desc = document.createElement('input');
    desc.className = 'l-desc'; desc.maxLength = 200;
    var qty = document.createElement('input');
    qty.className = 'l-qty'; qty.type = 'number'; qty.inputMode = 'decimal'; qty.min = '0'; qty.step = 'any'; qty.value = '1';
    var price = document.createElement('input');
    price.className = 'l-price'; price.type = 'number'; price.inputMode = 'decimal'; price.min = '0'; price.step = '0.01';

    var amt = document.createElement('p');
    amt.className = 'amt'; amt.textContent = money.format(0);
    amt.setAttribute('aria-label', 'Line ' + n + ' amount');

    var rm = document.createElement('button');
    rm.type = 'button'; rm.className = 'btn small remove'; rm.textContent = 'Remove';
    rm.setAttribute('aria-label', 'Remove line ' + n);
    rm.addEventListener('click', function () {
      row.remove();
      recalc();
      var first = linesEl.querySelector('.l-desc');
      (first || document.getElementById('addLine')).focus();
    });

    row.appendChild(field('Part or labor', 'desc', desc));
    row.appendChild(field('Qty or hours', '', qty));
    row.appendChild(field('Unit price ($)', '', price));
    row.appendChild(amt);
    row.appendChild(rm);
    linesEl.appendChild(row);
    return desc;
  }
  function readLines() {
    var out = [];
    linesEl.querySelectorAll('.line').forEach(function (row) {
      var d = row.querySelector('.l-desc').value.trim();
      var q = num(row.querySelector('.l-qty').value);
      var p = num(row.querySelector('.l-price').value);
      var a = Math.round(q * p * 100) / 100;
      row.querySelector('.amt').textContent = money.format(a);
      if (d || p) out.push({ desc: d, qty: q, price: p, amount: a });
    });
    return out;
  }
  function recalc() {
    var lines = readLines();
    var sub = lines.reduce(function (s, l) { return s + l.amount; }, 0);
    var rate = Math.min(Math.max(num(document.getElementById('taxRate').value), 0), 100);
    var tax = Math.round(sub * rate) / 100;
    document.getElementById('subtotal').textContent = money.format(sub);
    document.getElementById('tax').textContent = money.format(tax);
    document.getElementById('total').textContent = money.format(sub + tax);
    return { lines: lines, sub: sub, rate: rate, tax: tax, total: sub + tax };
  }

  // ---------- Signature pad ----------
  function sizeCanvas() {
    var r = canvas.getBoundingClientRect();
    if (!r.width) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }
  function redraw() {
    var r = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111';
    strokes.forEach(function (s) {
      ctx.beginPath();
      s.forEach(function (p, i) {
        var x = p[0] * r.width, y = p[1] * r.height;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      if (s.length === 1) ctx.lineTo(s[0][0] * r.width + 0.1, s[0][1] * r.height);
      ctx.stroke();
    });
  }
  function point(e) {
    var r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }
  canvas.addEventListener('pointerdown', function (e) {
    e.preventDefault();
    if (canvas.setPointerCapture) { try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
    current = [point(e)];
    strokes.push(current);
    redraw();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!current) return;
    e.preventDefault();
    current.push(point(e));
    redraw();
  });
  function endStroke() { if (current) signedAt = new Date(); current = null; }
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('lostpointercapture', endStroke);

  document.getElementById('clearSig').addEventListener('click', function () {
    strokes = []; current = null; signedAt = null; redraw();
    say('Signature cleared.');
  });

  function signatureImage() {
    if (!strokes.length) return null;
    try { return canvas.toDataURL('image/png'); } catch (err) { return null; }
  }

  // ---------- Printable sheet ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function val(name) {
    var f = form.elements[name];
    return f ? String(f.value).trim() : '';
  }
  function niceDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    var p = iso.split('-');
    return p[1] + '/' + p[2] + '/' + p[0];
  }
  function block(title, rows) {
    var d = el('div');
    d.appendChild(el('h3', null, title));
    var any = false;
    rows.forEach(function (t) { if (t) { d.appendChild(el('p', null, t)); any = true; } });
    if (!any) d.appendChild(el('p', null, ' '));
    return d;
  }
  function buildSheet() {
    var t = recalc();
    sheet.textContent = '';

    var head = el('div', 'head');
    var left = el('div');
    left.appendChild(el('h2', null, val('bizName') || 'Work order'));
    [val('bizAddress'), val('bizPhone'), val('bizEmail')].forEach(function (x) { if (x) left.appendChild(el('p', null, x)); });
    var meta = el('div', 'meta');
    meta.appendChild(el('p', null, 'WORK ORDER'));
    if (val('woNumber')) meta.appendChild(el('p', null, 'No. ' + val('woNumber')));
    if (val('woDate')) meta.appendChild(el('p', null, 'Date: ' + niceDate(val('woDate'))));
    meta.appendChild(el('p', null, 'Status: ' + val('status')));
    if (val('tech')) meta.appendChild(el('p', null, 'Technician: ' + val('tech')));
    head.appendChild(left); head.appendChild(meta);
    sheet.appendChild(head);

    var two = el('div', 'two');
    two.appendChild(block('Customer', [val('custName'), val('custPhone'), val('custEmail')]));
    two.appendChild(block('Service address', [val('custAddress')]));
    sheet.appendChild(two);

    sheet.appendChild(el('h3', null, 'Work requested'));
    sheet.appendChild(el('p', 'pre', val('requested') || ' '));
    sheet.appendChild(el('h3', null, 'Work performed'));
    sheet.appendChild(el('p', 'pre', val('performed') || ' '));

    if (t.lines.length) {
      sheet.appendChild(el('h3', null, 'Parts and labor'));
      var tbl = el('table');
      var thead = el('thead'); var hr = el('tr');
      hr.appendChild(el('th', null, 'Description'));
      hr.appendChild(el('th', 'n', 'Qty'));
      hr.appendChild(el('th', 'n', 'Unit price'));
      hr.appendChild(el('th', 'n', 'Amount'));
      thead.appendChild(hr); tbl.appendChild(thead);
      var tb = el('tbody');
      t.lines.forEach(function (l) {
        var r = el('tr');
        r.appendChild(el('td', null, l.desc));
        r.appendChild(el('td', 'n', String(l.qty)));
        r.appendChild(el('td', 'n', money.format(l.price)));
        r.appendChild(el('td', 'n', money.format(l.amount)));
        tb.appendChild(r);
      });
      tbl.appendChild(tb);
      sheet.appendChild(tbl);

      var sum = el('table', 'sum');
      [['Subtotal', money.format(t.sub)], ['Tax (' + t.rate + '%)', money.format(t.tax)], ['Total', money.format(t.total)]].forEach(function (p, i) {
        var r = el('tr', i === 2 ? 'g' : null);
        r.appendChild(el('td', null, p[0]));
        r.appendChild(el('td', 'n', p[1]));
        sum.appendChild(r);
      });
      sheet.appendChild(sum);
    }

    if (val('notes')) {
      sheet.appendChild(el('h3', null, 'Notes'));
      sheet.appendChild(el('p', 'pre', val('notes')));
    }

    sheet.appendChild(el('h3', null, 'Customer signature'));
    var sb = el('div', 'sigbox');
    sb.appendChild(el('p', null, 'By signing, the customer confirms the work described above.'));
    var img = signatureImage();
    var typed = val('typedSig');
    if (img) {
      var i = el('img', 'sigimg');
      i.src = img; i.alt = 'Customer signature';
      sb.appendChild(i);
    } else if (typed) {
      sb.appendChild(el('p', 'typed', typed));
    } else {
      sb.appendChild(el('div', 'empty'));
    }
    var who = typed || val('custName');
    sb.appendChild(el('p', 'sigrule', (who ? who + ', ' : '') + (img || typed ? 'signed on screen' + (signedAt ? ' ' + signedAt.toLocaleString('en-US') : '') : 'signature')));
    sheet.appendChild(sb);
    return { signed: !!(img || typed) };
  }

  // ---------- Wiring ----------
  form.addEventListener('input', function (e) {
    if (e.target.id === 'typedSig' && !strokes.length) signedAt = e.target.value.trim() ? new Date() : null;
    if (e.target.closest('.line') || e.target.id === 'taxRate') recalc();
  });
  document.getElementById('addLine').addEventListener('click', function () {
    addLine().focus();
  });
  document.getElementById('printBtn').addEventListener('click', function () {
    var r = buildSheet();
    say(r.signed ? 'Opening the print dialog.' : 'No signature yet. Printing an unsigned work order.');
    if (typeof window.print === 'function') {
      try { window.print(); } catch (err) { say('Your browser could not open printing. Use its own Print or Share menu.'); }
    } else {
      say('Your browser has no print option here. Use its own Print or Share menu.');
    }
  });
  window.addEventListener('beforeprint', buildSheet);
  document.getElementById('resetBtn').addEventListener('click', function () {
    if (!window.confirm('Clear everything and start a new work order? Anything not printed or saved is lost.')) return;
    form.reset();
    linesEl.textContent = '';
    lineCount = 0;
    addLine(); addLine();
    strokes = []; signedAt = null; redraw();
    init();
    say('New work order started.');
    document.getElementById('custName').focus();
  });
  window.addEventListener('beforeunload', function (e) {
    if (strokes.length || val('custName') || val('performed')) { e.preventDefault(); e.returnValue = ''; }
  });

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(sizeCanvas, 100);
  });

  function init() {
    document.getElementById('woNumber').value = newNumber();
    document.getElementById('woDate').value = today();
    recalc();
  }

  addLine(); addLine();
  init();
  sizeCanvas();
})();
