// Tech Pack Builder. Everything is kept in this browser's localStorage; nothing is uploaded.
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var form = $('tp'), pack, unsaved = false;
  var store = window.savedWork('tech-packs-v1', function (p) {
    ['pom', 'bom', 'build', 'colours'].forEach(function (t) { p[t] = Array.isArray(p[t]) ? p[t].filter(function (x) { return x && typeof x === 'object'; }) : []; if (!p[t].length) p[t].push(t === 'colours' ? { hex: '#1d1d1b' } : {}); });
    if (!p.pics || typeof p.pics !== 'object') p.pics = {};
    if (typeof p.sizes !== 'string' || !p.sizes.trim()) p.sizes = 'XS, S, M, L, XL';
    if (p.unit !== 'in') p.unit = 'cm';
    return p;
  });
  // Example numbers in centimetres for size M: name, sample size, grade per size, tolerance.
  var EXAMPLES = {
    tee: [['Chest, 2.5 cm below armhole', 53, 2.5, 1], ['Body length from shoulder', 72, 2, 1], ['Shoulder to shoulder', 46, 1.5, 0.5], ['Sleeve length from shoulder', 21, 0.5, 0.5], ['Sleeve opening', 18, 0.5, 0.5], ['Neck width, seam to seam', 18, 0.5, 0.5], ['Front neck drop', 10, 0.5, 0.5], ['Bottom hem width', 52, 2.5, 1]],
    hoodie: [['Chest, 2.5 cm below armhole', 58, 2.5, 1], ['Body length from shoulder', 70, 2, 1], ['Shoulder to shoulder', 50, 1.5, 0.5], ['Sleeve length from shoulder', 63, 1.5, 1], ['Cuff width', 9, 0.5, 0.5], ['Cuff height', 6, 0, 0.5], ['Hood height', 35, 0.5, 0.5], ['Hood width', 25, 0.5, 0.5], ['Bottom rib width', 48, 2.5, 1]],
    trousers: [['Waist, relaxed', 40, 2.5, 1], ['Hip, 20 cm below waist', 52, 2.5, 1], ['Front rise', 27, 0.75, 0.5], ['Back rise', 38, 0.75, 0.5], ['Inseam', 78, 0.5, 1], ['Thigh at crotch', 31, 1.25, 0.5], ['Knee', 22, 0.75, 0.5], ['Leg opening', 18, 0.5, 0.5]]
  };
  // Example materials (item, description, use per garment, where used) and construction (area,
  // how it is made, stitch). They say what to specify, never a supplier, price or count we cannot know.
  var STARTERS = {
    tee: {
      name: 'T-shirt',
      bom: [['Main fabric', 'Cotton single jersey: weight in GSM, width and colour reference as approved', 'From the factory\'s marker', 'Body, sleeves'], ['Rib', 'Cotton rib, colour matched to body', 'As marked', 'Neckband'], ['Neck tape', 'Self fabric or cotton tape', '1 piece', 'Back neck'], ['Thread', 'Type and colour matched to the approved swatch', 'As needed', 'All seams'], ['Neck label', 'Woven or printed brand label, size stated', '1 piece', 'Centre back neck'], ['Care and content label', 'Fibre content and care wording', '1 piece', 'Left side seam'], ['Poly bag', 'Bag size stated', '1 piece', 'Packing']],
      build: [['Shoulder seams', 'Seam type and any tape for stability', 'Overlock'], ['Side and sleeve seams', 'Overlocked; state the seam allowance', 'Overlock'], ['Neckband', 'How the rib is joined and topstitched', ''], ['Sleeve and body hems', 'Hem depth and stitch type', 'Coverstitch'], ['Finishing', 'No raw edges showing, threads trimmed, pressed', '']]
    },
    hoodie: {
      name: 'hoodie',
      bom: [['Main fabric', 'Cotton fleece: weight in GSM, width and colour reference as approved', 'From the factory\'s marker', 'Body, sleeves, hood, pocket'], ['Hood lining', 'Self fabric or a lighter jersey, colour stated', 'As marked', 'Inner hood'], ['Rib', 'Cotton rib, colour matched to body', 'As marked', 'Cuffs, bottom hem'], ['Drawcord', 'Cord type, width, length and end finish stated', '1 piece', 'Hood'], ['Eyelets', 'Metal or embroidered, size and finish stated', '2 pieces', 'Hood front'], ['Thread', 'Type and colour matched to the approved swatch', 'As needed', 'All seams'], ['Neck label', 'Woven or printed brand label, size stated', '1 piece', 'Centre back neck'], ['Care and content label', 'Fibre content and care wording', '1 piece', 'Left side seam'], ['Hang tag and poly bag', 'Tag artwork and bag size stated', '1 each', 'Packing']],
      build: [['Kangaroo pocket', 'Position from a fixed point, opening finish, how it is stitched to the front; it goes on before the side seams are closed', ''], ['Shoulder seams', 'Seam type and any tape for stability', 'Overlock'], ['Sleeves', 'Set into the armhole; state the seam type', ''], ['Hood', 'Outer and lining sewn as two layers and joined at the face opening; drawcord channel width and eyelet positions; how the hood ends overlap at the front neck', ''], ['Side and sleeve seams', 'Sewn in one pass from sleeve hem to bottom hem; seam type and allowance', 'Overlock'], ['Cuffs and bottom rib', 'Rib folded in half, joined into a loop and attached; finished height', ''], ['Finishing', 'No raw edges showing, threads trimmed, cord ends finished, pressed', '']]
    },
    trousers: {
      name: 'trousers',
      bom: [['Main fabric', 'Woven fabric such as cotton twill or denim: weight, width, rigid or stretch, colour reference as approved', 'From the factory\'s marker', 'Legs, waistband, pockets, belt loops'], ['Pocketing', 'Woven pocket bag fabric, colour stated', 'As marked', 'Front pocket bags'], ['Waistband interlining', 'Fusible interlining, type and weight stated', 'As marked', 'Waistband'], ['Zipper', 'Zipper type, length, tape colour and puller finish stated', '1 piece', 'Fly'], ['Waistband button', 'Size, material and finish stated', '1 piece', 'Waistband'], ['Thread', 'Weight and colour for topstitch and for seams, stated separately', 'As needed', 'All seams and topstitching'], ['Care and content label', 'Fibre content and care wording', '1 piece', 'Inside waistband or side seam'], ['Hang tag and poly bag', 'Tag artwork and bag size stated', '1 each', 'Packing']],
      build: [['Front', 'Front pockets, fly and zipper, front rise seam', ''], ['Back', 'Back pockets with their position, then back rise seam', ''], ['Inseam', 'Seam type, for example overlocked and topstitched or flat-felled', ''], ['Outseam', 'Seam type, for example overlocked or pressed open, and any topstitch', ''], ['Waistband and belt loops', 'Waistband width, how it is joined, belt loop count, length and positions, bartacks at each loop', ''], ['Hem', 'Finished hem depth and stitch type', ''], ['Trims and finishing', 'Button and buttonhole as in the flats, threads trimmed, pressed', '']]
    }
  };
  var TABLES = {
    bom: { add: 'addBom', cols: [['item', 'Item', 'w'], ['detail', 'Description', 'w'], ['supplier', 'Supplier', 'm'], ['colour', 'Colour', 'm'], ['qty', 'Use per garment', 'm'], ['place', 'Where used', 'm']] },
    build: { add: 'addBuild', cols: [['area', 'Area', 'm'], ['method', 'How it is made', 'w'], ['stitch', 'Stitch', 'm'], ['spi', 'Stitches per inch', ''], ['thread', 'Thread', 'm']] },
    colours: { add: 'addColours', cols: [['name', 'Colourway', 'm'], ['hex', 'Screen colour', '', 'color'], ['code', 'Colour code for dyeing', 'm'], ['parts', 'Which parts', 'w']] }
  };

  function today() { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function blank() {
    var packs = store.read().items, last = packs[packs.length - 1] || {};
    return { id: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), brand: last.brand || '', contactLine: last.contactLine || '', version: '1', date: today(), sizes: 'XS, S, M, L, XL', base: 'M', unit: 'cm', pom: [{}], bom: [{}], build: [{}], colours: [{ hex: '#1d1d1b' }], pics: {} };
  }
  var timer;
  function save(now) {
    clearTimeout(timer); unsaved = true;
    if (!now) { timer = setTimeout(function () { save(true); }, 300); return true; }
    var ok = store.put(pack); unsaved = !ok;
    $('saved').textContent = ok ? 'Saved on this device' : 'Not saved: this browser is out of space. Make the PDF now, then delete an old style or a picture.';
    $('saved').classList.toggle('bad', !ok); listPacks();
    return ok;
  }
  function listPacks() {
    var sel = $('packs'), packs = store.read().items; sel.textContent = '';
    if (!packs.some(function (p) { return p.id === pack.id; })) packs.push(pack);
    packs.reverse().forEach(function (p) { var o = document.createElement('option'); o.value = p.id; o.selected = p.id === pack.id; o.textContent = [p.code, p.style].filter(Boolean).join(', ') || 'Unnamed style'; sel.appendChild(o); });
  }
  function sizes(from) { var s = (from === undefined ? pack.sizes : from).split(',').map(function (x) { return x.trim(); }).filter(Boolean); return s.filter(function (x, i) { return s.indexOf(x) === i; }).slice(0, 14); }
  var num = function (v) { var n = parseFloat(v); return isFinite(n) ? n : null; };
  var tidy = function (n) { return String(Math.round(n * 100) / 100); };
  // One size's value: typed over, or the sample size plus the grade for each step away from it.
  function graded(row, size, list) {
    if (row.fixed && row.fixed[size] !== undefined && row.fixed[size] !== '') return row.fixed[size];
    var base = num(row.base); if (base === null) return '';
    return tidy(base + (num(row.grade) || 0) * (list.indexOf(size) - list.indexOf(pack.base)));
  }
  function cell(tr, cls, label, value, type, on) {
    var td = document.createElement('td'), i = document.createElement('input'); td.className = cls; i.type = type || 'text'; i.value = value === undefined ? '' : value; i.setAttribute('aria-label', label);
    if (type === 'number') { i.inputMode = 'decimal'; i.step = 'any'; } else if (type !== 'color') i.maxLength = 200;
    i.addEventListener('input', function () { on(i.value, td); save(); }); td.appendChild(i); tr.appendChild(td); return i;
  }
  function removeCell(tr, label, on) {
    var td = document.createElement('td'), b = document.createElement('button'); td.className = 'act'; b.type = 'button'; b.textContent = 'Remove'; b.setAttribute('aria-label', 'Remove ' + label); b.addEventListener('click', on); td.appendChild(b); tr.appendChild(td);
  }
  function headRow(table, names, baseIndex) {
    var tr = document.createElement('tr');
    names.forEach(function (n, i) { var th = document.createElement('th'); th.scope = 'col'; th.textContent = n; if (i === baseIndex) th.className = 'base'; if (n === '') { th.className = 'act'; th.innerHTML = '<span class="skip">Remove</span>'; } tr.appendChild(th); });
    table.tHead.replaceChildren(tr);
  }
  function drawSpec() {
    var list = sizes(), t = $('spec'), body = t.tBodies[0], sel = $('base');
    if (list.indexOf(pack.base) < 0) pack.base = list[Math.floor((list.length - 1) / 2)] || '';
    sel.replaceChildren.apply(sel, list.map(function (s) { var o = document.createElement('option'); o.textContent = o.value = s; o.selected = s === pack.base; return o; }));
    headRow(t, ['Measurement (' + pack.unit + ')', 'Grade per size', 'Tolerance +/-'].concat(list, ['']), 3 + list.indexOf(pack.base));
    body.replaceChildren();
    pack.pom.forEach(function (row, r) {
      var tr = document.createElement('tr'), cells = {}, name = function () { return row.name || 'measurement ' + (r + 1); };
      tr.className = row.name || row.base ? '' : 'blank';
      function refresh(except) { list.forEach(function (s) { if (s !== except && s !== pack.base) cells[s].value = graded(row, s, list); }); tr.className = row.name || row.base ? '' : 'blank'; }
      cell(tr, 'w', 'Name of measurement ' + (r + 1), row.name, 'text', function (v) { row.name = v; refresh(); });
      cell(tr, '', 'Grade per size, ' + name(), row.grade, 'number', function (v) { row.grade = v; refresh(); });
      cell(tr, '', 'Tolerance, ' + name(), row.tol, 'number', function (v) { row.tol = v; });
      list.forEach(function (s) {
        var isBase = s === pack.base, fixed = !isBase && row.fixed && row.fixed[s];
        cells[s] = cell(tr, isBase ? 'base' : fixed ? 'fixed' : '', 'Size ' + s + ', ' + name(), isBase ? row.base : graded(row, s, list), 'number', function (v, td) {
          if (isBase) { row.base = v; refresh(s); return; }
          row.fixed = row.fixed || {}; if (v === '') delete row.fixed[s]; else row.fixed[s] = v; td.className = v === '' ? '' : 'fixed';
        });
        if (!isBase) cells[s].addEventListener('blur', function () { cells[s].value = graded(row, s, list); });
      });
      removeCell(tr, name(), function () { pack.pom.splice(r, 1); if (!pack.pom.length) pack.pom.push({}); drawSpec(); save(); $('addPom').focus(); });
      body.appendChild(tr);
    });
  }
  function drawTable(id) {
    var def = TABLES[id], t = $(id), body = t.tBodies[0], rows = pack[id];
    headRow(t, def.cols.map(function (c) { return c[1]; }).concat(['']), -1); body.replaceChildren();
    rows.forEach(function (row, r) {
      var tr = document.createElement('tr');
      function mark() { tr.className = def.cols.some(function (c) { return c[3] !== 'color' && row[c[0]]; }) ? '' : 'blank'; }
      def.cols.forEach(function (c) { cell(tr, c[2], c[1] + ', row ' + (r + 1), row[c[0]], c[3], function (v) { row[c[0]] = v; mark(); }); });
      removeCell(tr, 'row ' + (r + 1), function () { rows.splice(r, 1); if (!rows.length) rows.push(id === 'colours' ? { hex: '#1d1d1b' } : {}); drawTable(id); save(); $(def.add).focus(); });
      mark(); body.appendChild(tr);
    });
  }
  // Pictures become JPEGs of at most 1000 px, so a pack fits in the browser's storage.
  function shrink(file) {
    return new Promise(function (ok, no) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var k = Math.min(1, 1000 / Math.max(img.width, img.height)), c = document.createElement('canvas'), x = c.getContext('2d');
        c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.8));
      };
      img.onerror = function () { URL.revokeObjectURL(url); no(new Error('unreadable')); };
      img.src = url;
    });
  }
  function drawSketches() {
    var box = $('sketches'); box.replaceChildren();
    ['Front', 'Back'].forEach(function (side) {
      var data = pack.pics[side], f = document.createElement('div'), under = document.createElement('div'), label = document.createElement('label'), input = document.createElement('input'), say = document.createElement('p');
      f.className = 'sketch' + (data ? '' : ' blank'); under.className = 'under'; label.textContent = side; label.htmlFor = input.id = 'pic' + side; input.type = 'file'; input.accept = 'image/*'; say.className = 'noprint'; say.setAttribute('role', 'status');
      if (data) { var img = document.createElement('img'); img.src = data; img.alt = side + ' sketch'; f.appendChild(img); } else { var e = document.createElement('p'); e.className = 'empty'; e.textContent = side + ' view goes here'; f.appendChild(e); }
      input.addEventListener('change', function () {
        if (!input.files[0]) return; say.textContent = 'Adding the picture';
        shrink(input.files[0]).then(function (d) {
          var before = pack.pics[side]; pack.pics[side] = d;
          if (!save(true)) { if (before) pack.pics[side] = before; else delete pack.pics[side]; save(true); say.textContent = 'There is no room left for this picture on this device. Delete an old style first.'; return; }
          drawSketches(); $('pic' + side).focus();
        }).catch(function () { say.textContent = 'That file could not be read as a picture. Try a JPG or PNG.'; });
      });
      under.append(label, input, say);
      if (data) { var b = document.createElement('button'); b.type = 'button'; b.className = 'noprint'; b.textContent = 'Remove ' + side.toLowerCase() + ' picture'; b.addEventListener('click', function () { delete pack.pics[side]; save(true); drawSketches(); }); under.appendChild(b); }
      f.appendChild(under); box.appendChild(f);
    });
  }
  function open(id) {
    var v = store.read();
    pack = v.items.find(function (p) { return p.id === (id || v.current); }) || v.items[v.items.length - 1] || blank();
    unsaved = false; show();
  }
  function show() {
    Array.prototype.forEach.call(form.elements, function (e) { if (e.name && e.name !== 'base') e.value = pack[e.name] || ''; });
    $('starterSaid').textContent = ''; drawSpec(); Object.keys(TABLES).forEach(drawTable); drawSketches(); listPacks();
  }
  form.addEventListener('input', function (ev) { if (ev.target.name && ['sizes', 'base', 'unit'].indexOf(ev.target.name) < 0) { pack[ev.target.name] = ev.target.value; save(); } });
  form.addEventListener('change', function (ev) {
    var n = ev.target.name; if (['sizes', 'base', 'unit'].indexOf(n) < 0) return;
    if (n === 'sizes' && !ev.target.value.split(',').some(function (x) { return x.trim(); })) { ev.target.value = pack.sizes; return; }
    if (n === 'unit' && pack.unit !== ev.target.value) convert(ev.target.value);
    if (n === 'sizes') { resize(ev.target.value); ev.target.value = pack.sizes; } else if (n === 'base') rebase(ev.target.value); else pack[n] = ev.target.value;
    drawSpec(); save();
  });
  // Rounded numbers do not convert back exactly, so each row remembers what it was before.
  function convert(to) {
    var k = to === 'in' ? 1 / 2.54 : 2.54, from = pack.unit, f = function (v) { return num(v) === null ? v : tidy(num(v) * k); };
    var pick = function (r) { return { base: r.base, grade: r.grade, tol: r.tol, fixed: r.fixed || {} }; };
    pack.pom.forEach(function (r) {
      var now = pick(r), then = r.other, next;
      if (then && then.unit === to && JSON.stringify(then.after) === JSON.stringify(now)) next = then.before;
      else { next = { base: f(now.base), grade: f(now.grade), tol: f(now.tol), fixed: {} }; Object.keys(now.fixed).forEach(function (s) { next.fixed[s] = f(now.fixed[s]); }); }
      Object.assign(r, JSON.parse(JSON.stringify(next))); r.other = JSON.parse(JSON.stringify({ unit: from, before: now, after: pick(r) }));
    });
  }
  // Changing the size list never changes a number already in the table. A size that would now be
  // worked out differently keeps its old number as a fixed one.
  function resize(text) {
    var before = sizes(), after = sizes(text), oldBase = pack.base, renamed = after.length === before.length && !after.some(function (s) { return before.indexOf(s) >= 0; });
    var was = function (s) { return renamed ? before[after.indexOf(s)] : s; };
    var kept = after.filter(function (s) { return before.indexOf(was(s)) >= 0; });
    var base = kept.find(function (s) { return was(s) === oldBase; }) || kept.sort(function (a, b) { return Math.abs(before.indexOf(was(a)) - before.indexOf(oldBase)) - Math.abs(before.indexOf(was(b)) - before.indexOf(oldBase)); })[0] || after[Math.floor((after.length - 1) / 2)];
    var values = pack.pom.map(function (r) { var v = {}; after.forEach(function (s) { if (before.indexOf(was(s)) >= 0) v[s] = was(s) === oldBase ? r.base : graded(r, was(s), before); }); return v; });
    pack.sizes = after.join(', '); pack.base = base;
    pack.pom.forEach(function (r, i) {
      if (values[i][base] !== undefined) r.base = values[i][base];
      r.fixed = {};
      after.forEach(function (s) { var v = values[i][s]; if (s !== base && v !== undefined && v !== '' && graded(r, s, after) !== v) r.fixed[s] = v; });
    });
  }
  // Changing the sample size keeps every number in the table where it was.
  function rebase(to) {
    var list = sizes();
    pack.pom.forEach(function (r) { var all = {}; list.forEach(function (s) { all[s] = s === pack.base ? r.base : graded(r, s, list); }); var old = pack.base, step = (num(r.grade) || 0) * (list.indexOf(old) - list.indexOf(to)); r.base = all[to]; if (r.fixed) delete r.fixed[to]; if (num(all[to]) !== null && num(all[old]) !== null && tidy(num(all[to]) + step) !== tidy(num(all[old]))) { r.fixed = r.fixed || {}; list.forEach(function (s) { if (s !== to) r.fixed[s] = all[s]; }); } });
    pack.base = to;
  }
  form.addEventListener('submit', function (ev) { ev.preventDefault(); });
  $('addPom').addEventListener('click', function () { pack.pom.push({}); drawSpec(); save(); $('spec').tBodies[0].lastChild.querySelector('input').focus(); });
  Object.keys(TABLES).forEach(function (id) { $(TABLES[id].add).addEventListener('click', function () { pack[id].push(id === 'colours' ? { hex: '#1d1d1b' } : {}); drawTable(id); save(); $(id).tBodies[0].lastChild.querySelector('input').focus(); }); });
  $('useStarter').addEventListener('click', function () {
    var k = pack.unit === 'in' ? 1 / 2.54 : 1, pick = $('starter').value, s = STARTERS[pick];
    // Keep every row with something typed in it, and add only example rows whose name is not already there.
    var filled = function (r) { return Object.keys(r).some(function (key) { return key !== 'hex' && key !== 'other' && key !== 'fixed' && String(r[key] || '').trim(); }); };
    function merge(rows, key, extra) {
      var own = rows.filter(filled), have = own.map(function (r) { return String(r[key] || '').trim().toLowerCase(); });
      var add = extra.filter(function (r) { return have.indexOf(r[key].toLowerCase()) < 0; });
      return { rows: own.concat(add), added: add.length };
    }
    var m = merge(pack.pom, 'name', EXAMPLES[pick].map(function (e) { return { name: e[0], base: tidy(e[1] * k), grade: tidy(e[2] * k), tol: tidy(e[3] * k) }; }));
    var b = merge(pack.bom, 'item', s.bom.map(function (e) { return { item: e[0], detail: e[1], qty: e[2], place: e[3] }; }));
    var c = merge(pack.build, 'area', s.build.map(function (e) { return { area: e[0], method: e[1], stitch: e[2] }; }));
    var n = function (x, w) { return x + ' ' + w + (x === 1 ? '' : 's'); };
    [['pom', m], ['bom', b], ['build', c]].forEach(function (x) { pack[x[0]] = x[1].rows.length ? x[1].rows : [{}]; });
    drawSpec(); drawTable('bom'); drawTable('build'); save();
    $('starterSaid').textContent = m.added + b.added + c.added ? 'Added ' + n(m.added, 'measurement') + ', ' + n(b.added, 'material') + ' and ' + n(c.added, 'construction row') + ' from the ' + s.name + ' example. Replace them with your own.' : 'The ' + s.name + ' example rows are already in your tables.';
  });
  $('new').addEventListener('click', function () { if (unsaved) save(true); pack = blank(); show(); save(true); $('style').focus(); });
  $('packs').addEventListener('change', function (ev) { var id = ev.target.value; if (unsaved) save(true); open(id); });
  var armed = null;
  $('remove').addEventListener('click', function () {
    var b = $('remove');
    if (armed !== pack.id) { armed = pack.id; b.textContent = 'Tap again to delete ' + (pack.style || 'it'); setTimeout(function () { armed = null; b.textContent = 'Delete this one'; }, 5000); return; }
    armed = null; b.textContent = 'Delete this one'; clearTimeout(timer); store.drop(pack.id);
    var left = store.read().items; open(left.length ? left[left.length - 1].id : null);
  });
  $('tryTee').addEventListener('click', function () {
    $('starter').value = 'tee'; $('useStarter').click(); $('starterBox').scrollIntoView({ block: 'start' }); $('useStarter').focus();
  });
  $('print').addEventListener('click', function () {
    save(true); window.preparePrint(form); window.countAction('saved_pdf'); var title = document.title; document.title = [pack.code, pack.style].filter(Boolean).join(' ') || 'Tech pack'; window.print(); document.title = title;
  });
  window.addEventListener('beforeprint', function () { window.preparePrint(form); });
  window.addEventListener('pagehide', function () { if (unsaved) save(true); });
  store.onOtherTab(function () { if (unsaved) listPacks(); else open(pack.id); });
  open();
}());
