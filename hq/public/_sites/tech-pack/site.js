// The enquiry form, and anonymous counts of a few actions. Shared by every product site.
(function () {
  'use strict';
  window.countAction = function (name) {
    fetch('/api/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: name }), keepalive: true }).catch(function () {});
  };
  // Saved work, kept in this browser. Every write starts from what is stored now and changes only
  // the one item being edited, so two open tabs never erase each other's work.
  window.savedWork = function (key, repair) {
    function read() {
      var raw = null, v = null;
      try { raw = localStorage.getItem(key); v = JSON.parse(raw); } catch (e) { v = null; }
      if (raw && !(v && Array.isArray(v.items))) { try { localStorage.setItem(key + '-unreadable', raw); } catch (e) { /* no room for a copy */ } }
      var items = v && Array.isArray(v.items) ? v.items.filter(function (i) { return i && typeof i === 'object' && typeof i.id === 'string'; }) : [];
      return { items: items.map(repair), current: v ? v.current : null };
    }
    function change(id, item) {
      var v = read(), at = v.items.findIndex(function (i) { return i.id === id; });
      if (!item) { if (at >= 0) v.items.splice(at, 1); } else if (at >= 0) v.items[at] = item; else v.items.push(item);
      v.current = item ? id : v.current;
      try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; }
    }
    return {
      read: read,
      put: function (item) { return change(item.id, item); },
      drop: function (id) { return change(id, null); },
      onOtherTab: function (run) { window.addEventListener('storage', function (ev) { if (ev.key === key || ev.key === null) run(); }); }
    };
  };
  // Form boxes cut long text off on paper. Before printing, each value is copied into plain text
  // that wraps, and everything left empty is marked so it stays off the page.
  window.preparePrint = function (sheet) {
    function shown(c) {
      if (c.tagName === 'SELECT') return c.selectedOptions[0] ? c.selectedOptions[0].textContent : '';
      if (!c.value) return '';
      if (c.type === 'date') return new Date(c.value + 'T00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      if (c.type === 'datetime-local') return new Date(c.value).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
      return c.value;
    }
    sheet.querySelectorAll('input:not([type="file"]):not([type="color"]), select, textarea').forEach(function (c) {
      if (c.closest('.noprint')) return;
      var next = c.nextElementSibling, text = shown(c), inTable = c.closest('td, .line');
      if (!next || !next.classList.contains('printed')) { next = document.createElement('span'); next.setAttribute('aria-hidden', 'true'); c.after(next); }
      next.className = 'printed ' + c.className; next.textContent = text;
      if (inTable) return;
      var box = c.parentElement, label = c.id && sheet.querySelector('label[for="' + c.id + '"]');
      next.classList.toggle('blank', !text); if (label) label.classList.toggle('blank', !text);
      if (box.tagName === 'DD') { box.classList.toggle('blank', !text); box.previousElementSibling.classList.toggle('blank', !text); }
      else if (box.parentElement.matches('.grid, .two')) box.classList.toggle('blank', !text);
    });
    sheet.querySelectorAll('fieldset:not(.signing)').forEach(function (f) {
      var used = f.querySelector('tbody tr:not(.blank), .line:not(.blank), img') || Array.prototype.some.call(f.querySelectorAll('input:not([type="file"]):not([type="color"]):not([data-preset]), textarea'), function (c) { return c.value && !c.closest('td, .line, .noprint'); });
      f.classList.toggle('blank', !used);
    });
  };
  var form = document.querySelector('[data-enquiry]');
  if (!form) return;
  var result = form.querySelector('.result'), button = form.querySelector('button[type="submit"]');
  function showError(field, text) {
    var input = form.elements[field], out = document.getElementById('e-' + field);
    if (!input || !out) return false;
    out.textContent = text; out.hidden = false;
    input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', out.id); input.focus();
    return true;
  }
  function clear() {
    form.querySelectorAll('.error').forEach(function (e) { e.hidden = true; });
    form.querySelectorAll('[aria-invalid]').forEach(function (e) { e.removeAttribute('aria-invalid'); e.removeAttribute('aria-describedby'); });
    result.hidden = true;
  }
  function say(text, bad) { result.textContent = text; result.classList.toggle('bad', !!bad); result.hidden = false; }
  form.addEventListener('submit', function (ev) {
    ev.preventDefault(); clear();
    var body = {};
    Array.prototype.forEach.call(form.elements, function (i) { if (i.name) body[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
    if (!body.name.trim()) return showError('name', 'Enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email.trim())) return showError('email', 'Enter an email address like name@example.com.');
    if (!body.consent) return showError('consent', 'Tick the box so we may store your details and reply.');
    var label = button.textContent; button.disabled = true; button.textContent = 'Sending';
    fetch('/api/enquiry', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (x.ok) { form.reset(); say('Sent. Your reference is ' + x.j.ref + '. We will reply by email.'); result.focus(); }
        else if (!x.j.field || !showError(x.j.field, x.j.error)) say(x.j.error, true);
      })
      .catch(function () { say('Not sent: you seem to be offline. Your message is still here, so try again when you are connected.', true); })
      .then(function () { button.disabled = false; button.textContent = label; });
  });
}());
