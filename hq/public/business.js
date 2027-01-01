// The owner's business screens. Everything shown comes from /api/biz; text is always set as text,
// never as markup, because names and replies come from outside.

import * as alerts from './alerts.js';

const $ = (id) => document.getElementById(id);
const main = $('main');
let me = null;

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && !['list', 'type', 'for'].includes(k) && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(9)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}
const inr = (n) => (n == null ? 'Not known yet' : (n < 0 ? '-' : '') + 'Rs ' + Math.abs(n).toLocaleString('en-IN'));
const pct = (n) => (n == null ? 'Not known yet' : n + '%');
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : 'Never');
const day = (d) => (d ? new Date(d.length > 10 ? d : d + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: d.length > 10 ? 'Asia/Kolkata' : 'UTC' }) : '');
const nice = (s) => { const t = String(s || '').replace(/_inr$/, ' (Rs)').replace(/_id$/, '').replace(/[_-]/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
const TAGS = { done: 'go', approved: 'go', selected: 'go', active: 'go', delivered: 'go', accepted: 'go', confirmed: 'go', Won: 'go', live: 'go', passed: 'go', issued: 'info', sent: 'info', running: 'info', ready: 'info', in_review: 'you', pending: '', draft: 'you', onboarding: 'you', failed: 'stop', rejected: 'stop', Lost: 'stop', reversed: 'stop', churned: 'stop', cancelled: 'stop', expired: 'stop', unreachable: 'stop', missing: 'stop', error: 'stop', opted_out: 'stop' };
const tag = (s, text) => s && h('span', { class: 'tag ' + (TAGS[s] || '') }, text || nice(s));
const ext = (url, text) => (/^https?:\/\//.test(url || '') ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, text || url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)) : text || url || '');
const para = (t) => h('p', null, t);
const bullets = (list, f = (x) => x) => h('ul', null, (list || []).map((x) => h('li', null, f(x))));
const owner = () => me && me.role === 'owner';
const canEdit = () => me && me.role !== 'viewer';

function toast(text, bad) {
  const p = h('p', { class: bad ? 'bad' : '' }, text);
  $('toast').replaceChildren(p);
  setTimeout(() => p.remove(), bad ? 7000 : 3500);
}

async function api(path, body) {
  let r;
  try { r = await fetch('/api/biz/' + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-hq': '1' }, body: JSON.stringify(body) }); } catch { throw new Error('No connection. Check your internet and try again'); }
  const data = await r.json().catch(() => ({ error: 'HQ did not answer properly. Try again' }));
  if (!r.ok) { const e = new Error(data.error || 'Something went wrong'); e.status = r.status; throw e; }
  return data;
}

// A button that does one thing, cannot be pressed twice, and says what happened.
function doing(label, cls, fn, saidOk) {
  const b = h('button', { class: 'btn ' + (cls || ''), type: 'button' }, label);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { const r = await fn(); if (r !== false) { if (saidOk) toast(saidOk); await render(); } } catch (e) { toast(e.message, true); if (e.status === 401) signedOut(); }
    if (b.isConnected) b.disabled = false;
  });
  return b;
}
const act = (name, body) => api('do/' + name, body || {});
// Nudges the scheduler so the next step starts now instead of at the next five minute mark.
const nudge = () => (owner() ? act('tick').catch(() => {}) : null);

function ask(title, fields, submit, { intro, button = 'Save', values = {} } = {}) {
  const dlg = $('dialog');
  const err = h('p', { class: 'err', role: 'alert' });
  const inputs = {};
  const form = h('form', { method: 'dialog' }, h('h2', { id: 'dialog-title' }, title), intro && para(intro), fields.map((f) => {
    const p = { name: f.name, required: !!f.required, value: values[f.name] ?? f.value ?? '' };
    const el = f.type === 'long' ? h('textarea', p) : f.type === 'pick' ? h('select', { name: f.name }, !f.required && h('option', { value: '' }, 'Not set'), f.options.map((o) => h('option', { value: o.value ?? o }, o.label ?? nice(o)))) : h('input', { ...p, type: f.type || 'text', ...(f.type === 'number' ? { min: String(f.min ?? 0), step: '1' } : {}) });
    if (f.type === 'pick') el.value = p.value;
    inputs[f.name] = el;
    return h('label', null, f.label || nice(f.name), f.hint && h('span', { class: 'quiet small' }, ' ' + f.hint), el);
  }), err, h('div', { class: 'row' }, h('button', { class: 'btn main', type: 'submit' }, button), h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = form.querySelector('[type=submit]');
    b.disabled = true; err.textContent = '';
    try { await submit(Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]))); dlg.close(); await render(); } catch (x) { err.textContent = x.message; }
    b.disabled = false;
  });
  dlg.replaceChildren(form);
  dlg.showModal();
}
const asking = (label, cls, ...a) => h('button', { class: 'btn ' + (cls || ''), type: 'button', onclick: () => ask(...a) }, label);

// Log details are stored as JSON; the owner reads them as short text.
function plain(detail) {
  let d; try { d = JSON.parse(detail); } catch { d = detail; }
  if (!d || typeof d !== 'object') return String(d || '').slice(0, 160);
  return Object.entries(d).filter(([k, v]) => !/(^|_)id$/.test(k) && v !== null && v !== '').map(([k, v]) => `${nice(k)}: ${typeof v === 'object' ? (Array.isArray(v) ? v.length : Object.keys(v).length) : v}`).join(', ').slice(0, 160);
}
function table(cols, rows, empty) {
  if (!rows.length) return h('p', { class: 'card quiet' }, empty || 'Nothing here yet.');
  return h('div', { class: 'wrap', tabindex: '0', role: 'region', 'aria-label': 'Table' }, h('table', null, h('thead', null, h('tr', null, cols.map((c) => h('th', { class: c.n ? 'n' : '', scope: 'col' }, c.t)))), h('tbody', null, rows.map((r) => h('tr', null, cols.map((c) => h('td', { class: c.n ? 'n' : '' }, c.f(r))))))));
}
const nums = (list) => h('dl', { class: 'nums' }, list.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v == null ? 'Not known yet' : v))));
const head = (title, ...right) => h('div', { class: 'head' }, h('h1', null, title), h('div', { class: 'row' }, right));
const company = (id, name) => h('a', { href: '#company/' + id }, name || 'Open');

// Views ---------------------------------------------------------------------------------------
const V = {};

// Alerts on this device --------------------------------------------------------------------------
// The browser decides whether they are on. HQ is told again once per visit, because a phone may change
// its address and a new sign-in replaces the old one.
let told = false;
async function alertState() {
  const { key, devices } = await api('view/alerts');
  let now;
  try { now = await alerts.state(key); } catch (e) { now = { is: 'off', note: e.message }; }
  if (now.sub && !told) { now.id = (await act('alerts_on', now.sub)).id; told = now.id; }
  return { ...now, id: now.sub && told, key, devices };
}
const SENT = { sent: 'Alerts are on. One is on its way to this device', later: 'Alerts are on, but the first one did not go out. Press Send a test in a minute' };
const alertsOn = (key) => doing('Turn on alerts', 'main', async () => {
  const r = await act('alerts_on', await alerts.on(key));
  if (r.first && !SENT[r.first]) { await alerts.off().catch(() => {}); throw new Error(alerts.WHY.failed); }
  told = r.id; toast(SENT[r.first] || 'Alerts are on');
});
async function alertsCard() {
  const a = await alertState(), here = a.devices.find((d) => d.id === a.id);
  return h('section', { class: 'card ' + (a.is === 'on' ? 'good' : 'you'), id: 'alerts' }, h('h3', null, a.is === 'on' ? 'Alerts are on for this device' : 'Alerts are off for this device'),
    para(a.is === 'on' ? 'It tells you when something new waits for your approval, at most every half hour. No names are shown.' : a.is === 'off' ? 'Get told when something new waits for your approval.' : alerts.WHY[a.is]),
    a.note && h('p', { class: 'err' }, a.note), here && here.problem && h('p', { class: 'err' }, here.problem === 'refused' ? 'The last alert was refused. Turn alerts off and on again.' : 'The last alert could not be sent yet. Press Send a test to try again.'),
    h('div', { class: 'row' }, a.is === 'on' ? [doing('Send a test', '', async () => { const r = await act('alerts_test', { endpoint: a.sub.endpoint }); if (r.first !== 'sent') throw new Error('The test did not go out. Turn alerts off and on again'); }, 'Sent. It arrives in a few seconds'),
      doing('Turn off', '', async () => { await act('alerts_off', { endpoint: a.sub.endpoint }); await alerts.off(); told = false; }, 'Alerts are off')] : a.is === 'off' ? alertsOn(a.key) : ['install', 'update'].includes(a.is) && h('a', { class: 'btn', href: '/get/' }, 'How to install')),
    a.devices.length > 0 && h('p', { class: 'small quiet' }, 'On for: ' + a.devices.map((d) => d.label).join(', ')));
}
// On Today the offer shows until it is taken or put away. Access always has it.
const putAway = { get: () => { try { return localStorage.getItem('hq-alerts-later'); } catch { return null; } }, set: () => { try { localStorage.setItem('hq-alerts-later', '1'); } catch { /* private mode: it shows again next time */ } } };
async function alertsOffer() {
  if (!owner()) return null;
  // Today never waits long for the phone's answer.
  const a = await Promise.race([alertState().catch(() => null), new Promise((r) => setTimeout(r, 4000))]);
  if (!a || a.is !== 'off' || putAway.get()) return null;
  return h('section', { class: 'card row' }, h('p', null, 'Get an alert on this device when something new waits for your approval.'), alertsOn(a.key), doing('Not now', '', async () => putAway.set()));
}

V.today = async () => {
  const [d, offer] = await Promise.all([api('view/today'), alertsOffer()]);
  const m = d.reports.morning && d.reports.morning.body, f = d.reports.friday && d.reports.friday.body, p = d.reports.monday && d.reports.monday.body;
  const waiting = d.approvals.reduce((a, x) => a + x.n, 0);
  return [head('Today, ' + day(d.day)), offer,
    h('div', { class: 'grid' },
      h('section', { class: 'card you' }, h('h3', null, waiting ? `${waiting} thing${waiting > 1 ? 's' : ''} to approve` : 'Nothing to approve'), d.approvals.map((a) => para(`${nice(a.kind)}: ${a.n}`)), waiting > 0 && h('a', { class: 'btn main', href: '#approvals' }, 'Review')),
      h('section', { class: 'card' }, h('h3', null, d.to_send ? `${d.to_send} approved to send` : 'Nothing to send'), para('Each one opens in your own Gmail or LinkedIn. Nothing leaves by itself.'), d.to_send > 0 && h('a', { class: 'btn main', href: '#outreach' }, 'Send now')),
      h('section', { class: 'card' }, h('h3', null, 'This month'), para(`${inr(d.month.collected)} collected, ${inr(d.month.mrr)} monthly recurring`), para(`${d.month.contacted} contacted, ${d.month.replied} replied, ${d.month.won} won`), h('a', { class: 'btn', href: '#money' }, 'Money'))),
    h('h2', null, 'Your tasks'),
    d.todos.length ? d.todos.map((t) => h('div', { class: 'card row' }, h('div', null, h('strong', null, t.title), t.notes && h('p', { class: 'small' }, t.notes.slice(0, 300)), (t.due_on || t.assignee) && h('p', { class: 'small quiet' }, [t.due_on && 'Due ' + day(t.due_on), t.assignee && 'For ' + t.assignee].filter(Boolean).join('. '))), t.company_id && company(t.company_id, t.company), canEdit() && doing('Done', '', () => act('save', { entity: 'todos', id: t.id, row: { status: 'done' } }), 'Marked done'))) : h('p', { class: 'card quiet' }, 'No open tasks.'),
    h('h2', null, 'Morning review'), m ? h('section', { class: 'card' }, h('p', { class: 'small quiet' }, 'Prepared ' + when(d.reports.morning.created_at)),
      h('h3', null, 'Suggested next'), bullets(m.recommendations), m.new_prospects.length > 0 && [h('h3', null, 'New qualified prospects'), bullets(m.new_prospects, (x) => `${x.name} (${x.rank_score})`)], m.new_opportunities.length > 0 && [h('h3', null, 'New opportunities'), bullets(m.new_opportunities, (x) => `${x.name}, ${x.total} of 100`)],
      m.replies.length > 0 && [h('h3', null, 'Replies'), bullets(m.replies, (x) => `${x.name}: ${nice(x.classification || 'new')}`)], m.delivery_exceptions.length > 0 && [h('h3', null, 'Late work'), bullets(m.delivery_exceptions, (x) => `${x.title}, due ${day(x.due_on)}`)], m.stuck.length > 0 && [h('h3', null, 'Stuck'), bullets(m.stuck, (x) => `${x.title}: ${x.error || ''}`)]) : h('p', { class: 'card quiet' }, 'The first one is prepared at 6:30 in the morning, India time.'),
    h('h2', null, 'Friday review'), f ? h('section', { class: 'card' }, h('p', { class: 'small quiet' }, `${day(f.from)} to ${day(f.to)}`), table([{ t: 'Measure', f: (r) => r[0] }, { t: 'This week', n: 1, f: (r) => r[1](f.week) }, { t: 'Week before', n: 1, f: (r) => r[1](f.before) }], WEEK), h('h3', null, 'Next week'), bullets(f.next)) : h('p', { class: 'card quiet' }, 'The first one is prepared on Friday at 4 in the afternoon.'),
    h('h2', null, 'Monday plan'), p ? h('section', { class: 'card' }, nums([['Clients', `${p.targets.clients_now} of ${p.targets.clients_goal}`], ['Businesses to contact', p.targets.contact], ['New prospects', p.targets.prospects], ['Proposals', p.targets.proposals]]), h('h3', null, 'Campaign priorities'), bullets(p.campaigns), h('h3', null, 'Agent work'), bullets(p.assignments, (a) => `${nice(a.agent)}: ${a.title}`), p.delivery.length > 0 && [h('h3', null, 'Due to clients'), bullets(p.delivery, (x) => `${x.name}: ${x.title}, ${day(x.due_on)}`)], h('h3', null, 'Experiments'), bullets(p.experiments, (x) => `${x.title}. ${x.detail}`)) : h('p', { class: 'card quiet' }, 'The first one is prepared on Monday morning.')
  ];
};
const WEEK = [['Leads', (n) => n.leads], ['Businesses contacted', (n) => n.contacted], ['Replies', (n) => n.replied], ['Qualified', (n) => n.qualified], ['Proposals sent', (n) => n.proposals], ['Clients won', (n) => n.won], ['Collected', (n) => inr(n.collected)], ['Monthly recurring', (n) => inr(n.mrr)], ['Costs', (n) => inr(n.total_cost)], ['Net profit', (n) => inr(n.net_profit)], ['Reply rate', (n) => pct(n.reply_rate)], ['Proposals won', (n) => pct(n.win_rate)]];

const decide = async (ids, answer, note) => { await act('decide', { ids, answer, note }); await nudge(); };
const editMessage = (m) => asking('Edit', '', 'Edit the message', [...(m.channel === 'email' ? [{ name: 'subject', required: true }] : []), { name: 'recipient', label: 'Send to', required: true }, { name: 'body', label: 'Message', hint: 'under 70 words', type: 'long', required: true }], (v) => act('edit_message', { id: m.ref_id || m.id, ...v }), { values: m, intro: 'After a change the message needs your approval again.' });
const reject = (ids, what, hint) => asking('Say no', 'no', 'Say no to ' + what, [{ name: 'note', label: 'Why, or what to change', type: 'long' }], (v) => decide(ids, 'rejected', v.note), { button: 'Say no', intro: hint });
const REWRITE = 'Say what to change and the writer tries again. Leave it empty to drop the message.';
const stepName = (m) => (m.channel === 'linkedin' ? (m.step === 1 ? 'LinkedIn message' : 'LinkedIn follow-up after 4 days') : m.step === 1 ? 'First email' : m.step === 2 ? 'Follow-up after 4 days' : 'Last follow-up after 10 days');

// Emails and LinkedIn messages are approved apart, so a yes to one channel is never a yes to the other.
const byChannel = (g) => [['email', 'email', 'emails'], ['linkedin', 'LinkedIn message', 'LinkedIn messages'], ['', 'message', 'messages']].map(([c, one, many]) => { const l = g.filter((m) => (['email', 'linkedin'].includes(m.channel) ? m.channel : '') === c); return [l.length > 1 ? `Approve ${l.length} ${many}` : `Approve ${one}`, l]; }).filter(([, l]) => l.length);

V.approvals = async () => {
  const d = await api('view/approvals');
  const other = d.pending.filter((a) => a.kind !== 'message');
  const groups = Object.values(Object.groupBy ? Object.groupBy(d.pending.filter((a) => a.kind === 'message'), (a) => a.deal_id) : d.pending.filter((a) => a.kind === 'message').reduce((o, a) => ((o[a.deal_id] ||= []).push(a), o), {}));
  return [head('Approvals', canEdit() && asking('Ask for approval', '', 'Ask the owner', [{ name: 'kind', type: 'pick', required: true, label: 'About', value: 'financial', options: [{ value: 'financial', label: 'Spending money' }, { value: 'integration', label: 'Connecting a service' }, { value: 'public_content', label: 'Publishing something' }] }, { name: 'title', label: 'What', required: true }, { name: 'detail', label: 'What happens, what it costs and why', type: 'long', required: true }], (v) => act('ask_owner', v), { button: 'Ask' })), !d.pending.length && h('p', { class: 'card quiet' }, 'Nothing is waiting for you.'),
    other.map((a) => h('section', { class: 'card you' }, h('h3', null, a.title), a.ref_table === 'offers' ? [offerView(JSON.parse(a.snapshot))] : [a.ref_table === 'pages' && para('This is every word on the public page. It goes online when you approve, with a form that sends enquiries into your pipeline.'), h('div', { class: 'msg' }, a.snapshot)], owner() && h('div', { class: 'row' }, doing('Approve', 'yes', () => decide([a.id], 'approved'), 'Approved'), reject([a.id], a.title)))),
    groups.length > 0 && h('h2', null, `Messages for ${groups.length} businesses`),
    groups.map((g) => h('section', { class: 'card you' }, h('div', { class: 'head' }, h('h3', null, company(g[0].company_id, g[0].company)), h('span', { class: 'small' }, ext(g[0].website))),
      h('p', { class: 'small' }, 'Found: ' + g[0].problem + ' ', ext(g[0].source_url, 'See the source')),
      g.map((m) => h('div', { 'data-message': m.ref_id }, h('p', null, h('strong', null, stepName(m)), ' to ', m.recipient), m.subject && h('p', { class: 'small' }, 'Subject: ' + m.subject), h('div', { class: 'msg' }, m.body), owner() && h('div', { class: 'row' }, editMessage(m), g.length > 1 && reject([m.id], 'this message', REWRITE)))),
      owner() && h('div', { class: 'row' }, byChannel(g).map(([label, list]) => doing(label, 'yes', () => decide(list.map((m) => m.id), 'approved'), 'Approved')), reject(g.map((m) => m.id), g[0].company, REWRITE)))),
    d.past.length > 0 && [h('h2', null, 'Already decided'), table([{ t: 'What', f: (r) => r.title }, { t: 'Answer', f: (r) => tag(r.status) }, { t: 'When', f: (r) => when(r.decided_at) }, { t: 'Note', f: (r) => r.note || '' }], d.past)]];
};

function offerView(c) {
  return h('div', null, h('p', null, h('strong', null, c.one_liner)), para('For: ' + c.ideal_customer), para('Decision makers: ' + c.buyers.join(', ')), para('Problem: ' + c.problem), para('Promise: ' + c.value_proposition), para('Measured by: ' + c.measure),
    h('div', { class: 'grid' }, Object.entries(c.tiers).map(([k, t]) => h('section', { class: 'card' }, h('h3', null, nice(k)), h('p', null, h('strong', null, inr(t.price_inr)), ' a month', t.setup_inr ? `, ${inr(t.setup_inr)} once` : ''), para(t.summary), bullets(t.deliverables)))),
    [['Why this price', () => [para(c.pricing_reason), bullets(c.pricing_evidence, (e) => [e.claim + ' ', ext(e.url)])]], ['Not included', () => bullets(c.exclusions)], ['Service levels', () => bullets(c.slas)], ['What we need from the client', () => bullets(c.onboarding)],
      ['Landing page copy', () => [h('h3', null, c.landing.headline), para(c.landing.subhead), c.landing.sections.map((s) => [h('h3', null, s.title), para(s.body)]), para('Button: ' + c.landing.call_to_action)]], ['Questions and answers', () => c.faqs.map((q) => [h('strong', null, q.q), para(q.a)])],
      ['Sales presentation', () => c.sales_deck.map((s, i) => h('div', { class: 'slide' }, h('h3', null, `${i + 1}. ${s.title}`), bullets(s.points)))], ['Objections', () => c.objections.map((o) => [h('strong', null, o.objection), para(o.answer)])],
      ['Proposal template', () => h('div', { class: 'msg' }, c.proposal_template)], ['Welcome document', () => h('div', { class: 'msg' }, c.onboarding_document)], ['Case study template (blank)', () => h('div', { class: 'msg' }, c.case_study_template)]
    ].map(([t, f]) => h('details', null, h('summary', null, t), f())));
}

const elapsed = (ms) => (ms == null ? '' : ms < 1000 ? 'under a second' : ms < 60000 ? Math.round(ms / 1000) + ' s' : Math.round(ms / 60000) + ' min');
V.workflow = async () => {
  const d = await api('view/workflow');
  const c = d.cycles[0], by = Object.fromEntries(d.tasks.map((t) => [t.id, t]));
  const open = d.tasks.filter((t) => ['pending', 'ready', 'running'].includes(t.status)), failed = d.tasks.filter((t) => t.status === 'failed');
  const who = { edge: 'Runs on its own every 5 minutes', claude: 'Waits for the hourly Claude session', owner: 'Waits for you' };
  const card = (t) => h('section', { class: 'card ' + (t.status === 'failed' || t.escalated_at ? 'bad' : t.executor === 'owner' && t.status === 'ready' ? 'you' : '') }, h('div', { class: 'row' }, h('strong', null, t.title), tag(t.status)), h('p', { class: 'small quiet' }, `${nice(t.agent)}. ${who[t.executor]}.` + (t.attempts ? ` Try ${t.attempts} of ${t.max_attempts}.` : '')),
    t.error && h('p', { class: 'small err' }, t.error), t.status === 'pending' && h('p', { class: 'small' }, 'After: ' + (d.deps.filter((x) => x.task_id === t.id && by[x.depends_on] && by[x.depends_on].status !== 'done').map((x) => by[x.depends_on].title).join(', ') || 'next run')), owner() && (t.status === 'failed' || t.escalated_at) && h('div', { class: 'row' }, doing('Try again', '', () => act('retry_task', { id: t.id }), 'Back in the queue'), asking('Cancel', 'no', 'Cancel this work', [], () => act('cancel_task', { id: t.id }), { intro: 'Everything that waits for it is cancelled too. New work is planned the next morning.', button: 'Cancel the work' })));
  return [head('Workflow', owner() && doing('Check now', '', () => act('tick'), 'Checked')),
    nums([['Last automatic check', when(d.last_tick)], ['Last research or writing', when(d.last_claude)], ['Working now', d.tasks.filter((t) => t.status === 'running').length], ['Finished in 7 days', d.tasks.filter((t) => t.status === 'done').length], ['Failed', failed.length]]),
    c && para(`${c.name}: ${c.opportunity || 'choosing an opportunity'}${c.offer ? ', ' + c.offer : ''}`),
    h('ol', { class: 'stages' }, d.stages.map(([name, kinds]) => {
      const mine = d.tasks.filter((t) => kinds.includes(t.kind) && (!t.cycle_id || !c || t.cycle_id === c.id));
      const s = mine.some((t) => t.status === 'failed' || (t.escalated_at && t.status !== 'done')) ? ['bad', 'Needs attention'] : mine.some((t) => t.executor === 'owner' && t.status === 'ready') ? ['wait', 'Waiting for you'] : mine.some((t) => ['running', 'ready'].includes(t.status)) ? ['now', 'In progress'] : mine.some((t) => t.status === 'pending') ? ['', 'Next in line'] : mine.some((t) => t.status === 'done') ? ['', 'Done'] : ['', 'Not started'];
      return h('li', { class: s[0] }, h('strong', null, name), h('p', { class: 'small quiet' }, s[1]));
    })),
    failed.length > 0 && [h('h2', null, 'Failed'), failed.map(card)], h('h2', null, 'In the queue'), open.length ? open.map(card) : h('p', { class: 'card quiet' }, 'The queue is empty.'),
    h('h2', null, 'Schedule'), table([{ t: 'Job', f: (s) => s.title }, { t: 'Agent', f: (s) => nice(s.agent) }, { t: 'Next run', f: (s) => (s.enabled ? when(s.next_at) : 'Off') }, { t: 'Last run', f: (s) => when(s.last_at) }, ...(owner() ? [{ t: '', f: (s) => h('div', { class: 'row' }, doing('Run', '', async () => { await act('run_schedule', { id: s.id }); await act('tick'); }, 'Started'), doing(s.enabled ? 'Turn off' : 'Turn on', '', () => act('schedule', { id: s.id, enabled: !s.enabled }))) }] : [])], d.schedules),
    h('h2', null, 'History'), table([{ t: 'Started', f: (r) => when(r.started_at) }, { t: 'Agent', f: (r) => nice(r.agent) }, { t: 'Job', f: (r) => r.title || nice(r.kind) }, { t: 'Result', f: (r) => tag(r.status) }, { t: 'Took', f: (r) => elapsed(r.ms) }, { t: 'Detail', f: (r) => h('span', { class: 'small' }, plain(r.detail)) }], d.runs)];
};

V.opportunities = async () => {
  const d = await api('view/opportunities');
  const keys = Object.keys(d.criteria);
  return [head('Opportunities', d.rows.length > 0 && canEdit() ? h('span', { class: 'quiet small' }, d.rows.length + ' researched') : null), para('Each score is 1 to 5, where 5 is better for us. The total uses fixed weights, so the same scores always give the same result.'),
    d.rows.length > 0 && table([{ t: 'Opportunity', f: (r) => h('a', { href: '#opportunities', onclick: (e) => { e.preventDefault(); const x = document.getElementById(r.id); x.open = true; x.scrollIntoView(); } }, r.name) }, { t: 'Total', n: 1, f: (r) => h('strong', null, r.total) }, ...keys.map((k) => ({ t: d.criteria[k][0], n: 1, f: (r) => r.scores[k] })), { t: 'Status', f: (r) => tag(r.status) }], d.rows),
    !d.rows.length && h('p', { class: 'card quiet' }, 'The Market Scout has not handed in its research yet.'),
    d.rows.map((r) => h('details', { class: 'card', id: r.id }, h('summary', null, `${r.name}, ${r.total} of 100`), para(r.summary), para(`Buyer: ${r.buyer || ''}. Where: ${r.geography}. Market price: ${inr(r.price_low_inr)} to ${inr(r.price_high_inr)} a month. Our cost: ${inr(r.monthly_cost_inr)} a month.`), h('h3', null, 'Evidence'), bullets(r.evidence, (e) => [`${nice(e.kind)}: ${e.claim} `, ext(e.url)]), h('p', { class: 'small quiet' }, r.evidence_checked_at ? `${r.evidence_ok} links working when checked on ${when(r.evidence_checked_at)}` : 'Links not checked yet'), h('h3', null, 'Competitors'), bullets(r.competitors, (c) => [ext(c.url, c.name), c.price ? ': ' + c.price : '']), h('h3', null, 'Why these scores'), bullets(keys, (k) => `${d.criteria[k][0]} ${r.scores[k]}: ${r.reasons[k]}`),
      owner() && r.status !== 'selected' && asking('Choose this instead', '', 'Choose ' + r.name, [], async () => { await act('choose_opportunity', { id: r.id }); await nudge(); }, { intro: 'Unsent messages for the current choice are cancelled and a new offer is written for this one. Records are kept.', button: 'Choose it' })))];
};

const pageLine = (o) => o.status === 'approved' && (o.page_on && !(o.page_off && o.page_off >= o.page_on) ? h('p', { class: 'row' }, ext(`${location.origin}/plans/${o.id}`, 'Public page is online'), owner() && asking('Take it down', 'no', 'Take the page down', [], () => act('take_page_down', { id: o.id }), { intro: 'The link stops working. The offer stays.', button: 'Take it down' })) : para(o.page_off ? 'The public page was taken down. To put it back, approve it under Approvals.' : 'The public page is not online. It waits under Approvals.'));
V.offer = async () => {
  const d = await api('view/offer');
  return [head('Offer and prices', d.rows.length > 0 && h('button', { class: 'btn', type: 'button', onclick: () => { document.querySelectorAll('details').forEach((x) => { x.open = true; }); print(); } }, 'Print or save as PDF')), d.rows.length ? d.rows.map((o, i) => h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, `${o.name}, version ${o.version}`), tag(o.status, o.status === 'draft' ? 'Waiting for you' : null)), h('p', { class: 'small quiet' }, o.opportunity), i === 0 ? offerView(o.content) : h('details', null, h('summary', null, 'Show'), offerView(o.content)), o.status === 'draft' && h('a', { class: 'btn main', href: '#approvals' }, 'Review and approve'), pageLine(o))) : h('p', { class: 'card quiet' }, 'The Offer Architect starts once an opportunity is selected.')];
};

function gmail(m) {
  const q = new URLSearchParams({ view: 'cm', fs: '1', to: m.recipient, su: m.subject, body: m.body });
  return 'https://mail.google.com/mail/?' + q;
}
V.outreach = async () => {
  const d = await api('view/outreach');
  const due = d.rows.filter((m) => m.status === 'approved' && (m.step === 1 || (m.due_on && m.due_on <= d.today)));
  const locked = due.length > 0 && due.some((m) => m.offer_status && m.offer_status !== 'approved');
  const sent = Object.values(d.rows.filter((m) => m.status === 'sent').reduce((o, m) => ((o[m.deal_id] ||= m), o), {}));
  const isMail = (m) => m.channel === 'email' && m.recipient.includes('@') && !m.recipient.startsWith('http');
  return [head('Outreach', canEdit() && h('a', { class: 'btn', href: '/api/biz/export/prospects' }, 'Export prospects')),
    para(`${d.sent_today} of ${d.daily_cap} messages sent in the last 24 hours.`), locked && h('p', { class: 'card you' }, 'Approve the offer and prices before sending these. ', h('a', { href: '#approvals' }, 'Open approvals')),
    h('h2', null, `Ready to send: ${due.length}`), !due.length && h('p', { class: 'card quiet' }, 'Approved messages and follow-ups that are due appear here.'),
    due.map((m) => h('section', { class: 'card' }, h('div', { class: 'head' }, h('h3', null, company(m.company_id, m.company)), h('span', { class: 'small' }, stepName(m))), h('p', { class: 'small' }, 'To: ', ext(m.recipient, m.recipient)), m.subject && h('p', { class: 'small' }, 'Subject: ' + m.subject), h('div', { class: 'msg' }, m.body), owner() && h('div', { class: 'row' },
      isMail(m) ? h('a', { class: 'btn main', href: gmail(m), target: '_blank', rel: 'noopener noreferrer' }, 'Open in Gmail') : h('button', { class: 'btn main', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(m.body); toast('Text copied. Paste it on their page'); } catch { toast('Copy the text above, then paste it on their page', true); } window.open(m.recipient, '_blank', 'noopener'); } }, 'Copy text and open page'),
      doing('I sent it', 'yes', () => act('send_message', { id: m.id }), 'Recorded as sent'), editMessage(m)))),
    h('h2', null, 'Waiting for a reply'), sent.length ? table([{ t: 'Business', f: (m) => company(m.company_id, m.company) }, { t: 'Stage', f: (m) => tag(m.stage) }, { t: 'Sent', f: (m) => when(m.sent_at) }, { t: '', f: (m) => canEdit() && !['Won', 'Lost'].includes(m.stage) && replyButton(m.deal_id, m.company) }], sent) : h('p', { class: 'card quiet' }, 'Nobody has been contacted yet.'),
    h('h2', null, 'Campaign'), table([{ t: 'Message', f: (r) => stepName(r) }, { t: 'Drafted', n: 1, f: (r) => r.draft }, { t: 'Approved', n: 1, f: (r) => r.approved }, { t: 'Sent', n: 1, f: (r) => r.sent }, { t: 'Replied', n: 1, f: (r) => r.replied || 0 }], d.stats, 'No messages drafted yet.'),
    h('h2', null, 'Channels'), d.channels.map((c) => h('div', { class: 'card' }, h('strong', null, c.name), ' ', tag(c.state === 'ready' ? 'live' : 'pending', nice(c.state)), h('p', { class: 'small quiet' }, c.how)))];
};
const replyButton = (deal, name) => asking('They replied', '', 'Reply from ' + name, [{ name: 'body', label: 'Paste what they said', type: 'long', required: true }], async (v) => { await act('record_reply', { deal_id: deal, body: v.body }); await nudge(); }, { intro: 'The system sorts the reply, stops follow-ups and prepares the next step.' });

// Records: one screen for every kind.
const LISTS = ['deals', 'leads', 'prospects', 'companies', 'contacts', 'proposals', 'customers', 'services', 'subscriptions', 'invoices', 'payments', 'expenses', 'todos', 'interactions', 'consents'];
const COLS = {
  deals: ['stage', 'rank_score', 'fit_score', 'industry', 'location', 'problem', 'monthly_value_inr', 'follow_up_on'], companies: ['website', 'industry', 'location', 'size', 'website_status'], contacts: ['name', 'role', 'email', 'phone', 'linkedin'], proposals: ['title', 'monthly_inr', 'status', 'sent_at'], customers: ['status', 'health', 'started_on'], services: ['name', 'tier', 'monthly_price_inr', 'status'], subscriptions: ['monthly_inr', 'status', 'started_on', 'renews_on'],
  invoices: ['number', 'amount_inr', 'status', 'due_on'], payments: ['amount_inr', 'reference', 'received_on', 'status'], expenses: ['spent_on', 'category', 'description', 'amount_inr'], todos: ['title', 'assignee', 'due_on', 'status'], interactions: ['kind', 'body', 'classification', 'at'], consents: ['channel', 'status', 'basis', 'at']
};
const show = (k, v) => (v == null || v === '' ? '' : /_inr$/.test(k) ? inr(v) : ['stage', 'status', 'website_status'].includes(k) ? tag(v) : /^https?:/.test(v) ? ext(v) : /(_at|^at)$/.test(k) ? when(v) : /_on$/.test(k) ? day(v) : ['body', 'problem', 'basis', 'description'].includes(k) ? String(v).slice(0, 140) : typeof v === 'string' && /_/.test(v) && !/[@\s]/.test(v) ? nice(v) : v);
const state = { entity: 'deals', board: false, q: '', stage: '', sort: '', page: 0 };
let companyOptions = [];
const entityOf = (e) => (e === 'leads' || e === 'prospects' ? 'deals' : e);

async function editRow(entity, row) {
  const def = me.entities[entity];
  if (!companyOptions.length && Object.values(def.fields).some((f) => f.t === 'ref')) companyOptions = (await api('list/companies?limit=1000&sort=name:asc')).rows.map((c) => ({ value: c.id, label: c.name }));
  const fields = Object.entries(def.fields).filter(([, f]) => f.t !== 'ref' || f.entity === 'companies').map(([k, f]) => ({ name: k, required: f.required, type: { long: 'long', pick: 'pick', ref: 'pick', date: 'date', num: 'number', url: 'url', email: 'email' }[f.t] || 'text', min: f.min, options: f.t === 'ref' ? companyOptions : f.options }));
  ask(row && row.id ? 'Edit' : 'Add ' + def.label.toLowerCase(), fields, async (v) => {
    const old = row || {};
    const out = Object.fromEntries(Object.entries(v).filter(([k, x]) => (row && row.id ? String(old[k] ?? '') !== x : x !== '')));
    if (!Object.keys(out).length) return;
    await act('save', { entity, id: row && row.id, row: out });
    companyOptions = []; toast('Saved');
  }, { values: row || {} });
}
const editButton = (entity, row) => canEdit() && me.entities[entity].write !== 'none' && !me.entities[entity].noEdit && (me.entities[entity].write !== 'owner' || owner()) && h('button', { class: 'btn', type: 'button', onclick: () => editRow(entity, row).catch((e) => toast(e.message, true)) }, 'Edit');
const removeButton = (entity, id, name) => owner() && me.entities[entity].write !== 'none' && !me.entities[entity].noDelete && !me.entities[entity].noCreate && asking('Delete', 'no', 'Delete ' + name, [], async () => { await act('remove', { entity, id }); toast('Deleted'); if (entity === 'companies') location.hash = 'crm'; }, { intro: 'This removes the record for good. The log keeps a copy.', button: 'Delete' });

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^\ufeff/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const keys = (rows.shift() || []).map((k) => k.trim().toLowerCase().replace(/\s+/g, '_'));
  return rows.filter((r) => r.some((x) => x.trim())).map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] || '').trim()])));
}
function importButton() {
  const file = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, 'aria-label': 'CSV file' });
  file.addEventListener('change', async () => {
    try { const r = await act('import_leads', { rows: parseCsv(await file.files[0].text()) }); companyOptions = []; toast(`${r.added} added, ${r.skipped} already known${r.errors.length ? `, ${r.errors.length} with problems: ${r.errors[0]}` : ''}`, r.errors.length > 0); await render(); } catch (e) { toast(e.message, true); }
    file.value = '';
  });
  return [file, h('button', { class: 'btn', type: 'button', title: 'Columns: name, website, industry, location, contact_name, role, email, phone, problem', onclick: () => file.click() }, 'Import CSV')];
}

V.crm = async () => {
  const e = state.entity, base = entityOf(e), def = me.entities[base], pipe = base === 'deals', size = state.board ? 1000 : 100;
  const q = new URLSearchParams({ q: state.q, stage: state.board ? '' : state.stage, sort: state.sort, limit: String(size), offset: String(state.board ? 0 : state.page * size) });
  const d = await api(`list/${e}?${q}`);
  const set = (k) => (ev) => { state[k] = ev.target.value; state.page = 0; if (k === 'entity') Object.assign(state, { stage: '', sort: '', board: false }); render(); };
  const pick = (label, k, opts) => h('label', null, label, h('select', { onchange: set(k), value: null }, opts.map(([v, t]) => h('option', { value: v, selected: state[k] === v }, t))));
  const statuses = pipe ? me.stages : def.fields.status ? def.fields.status.options : { proposals: ['draft', 'approved', 'sent', 'accepted', 'declined'], invoices: ['issued', 'void'], payments: ['confirmed', 'reversed'], subscriptions: ['active', 'paused', 'cancelled'], services: ['draft', 'active', 'retired'] }[base];
  const search = h('input', { type: 'search', value: state.q, placeholder: 'Name, place, problem', onkeydown: (ev) => { if (ev.key === 'Enter') set('q')(ev); }, onchange: set('q') });
  const cols = COLS[base];
  return [head('Records', canEdit() && [def.write !== 'none' && !def.noCreate && (def.write !== 'owner' || owner()) && h('button', { class: 'btn main', type: 'button', onclick: () => editRow(base).catch((x) => toast(x.message, true)) }, 'Add'), pipe && importButton(), h('a', { class: 'btn', href: '/api/biz/export/' + e }, 'Export CSV')]),
    h('div', { class: 'filters' }, pick('Show', 'entity', LISTS.map((x) => [x, x === 'deals' ? 'Whole pipeline' : me.entities[x] ? me.entities[x].label : nice(x)])), h('label', null, 'Search', search), statuses && !state.board && pick('Stage or status', 'stage', [['', 'All'], ...statuses.map((s) => [s, nice(s)])]), !state.board && pick('Sort by', 'sort', [['', pipe ? 'Best chance first' : 'Newest first'], ...cols.filter((c) => !['industry', 'location'].includes(c) || base === 'companies' || e !== 'deals').flatMap((c) => [[c + ':asc', nice(c) + ', low to high'], [c + ':desc', nice(c) + ', high to low']])]),
      pipe && h('button', { class: 'btn', type: 'button', onclick: () => { state.board = !state.board; render(); } }, state.board ? 'Show as list' : 'Show as board')),
    h('p', { class: 'small quiet' }, `${d.total} record${d.total === 1 ? '' : 's'}`),
    pipe && state.board ? board(d.rows) : table([{ t: base === 'companies' ? 'Company' : 'For', f: (r) => (base === 'companies' ? company(r.id, r.name) : r.company_id ? company(r.company_id, r.company) : '') }, ...cols.map((c) => ({ t: nice(c), n: /_inr$|_score$/.test(c), f: (r) => show(c, r[c]) })), { t: '', f: (r) => h('div', { class: 'row' }, editButton(base, r), removeButton(base, r.id, r.name || r.title || 'this record')) }], d.rows, state.q || state.stage ? 'Nothing matches. Clear the search to see everything.' : 'Nothing here yet.'),
    !state.board && d.total > size && h('div', { class: 'row' }, h('button', { class: 'btn', disabled: !state.page, onclick: () => { state.page--; render(); } }, 'Previous'), `Page ${state.page + 1} of ${Math.ceil(d.total / size)}`, h('button', { class: 'btn', disabled: (state.page + 1) * size >= d.total, onclick: () => { state.page++; render(); } }, 'Next')),
    owner() && h('details', { ontoggle: async (ev) => { if (!ev.target.open || ev.target.dataset.done) return; ev.target.dataset.done = 1; const { pairs } = await api('view/duplicates'); ev.target.append(...(pairs.length ? pairs.map((p) => h('div', { class: 'card' }, para(`${p.keep.name} and ${p.other.name}: ${p.why}`), h('div', { class: 'row' }, doing(`Keep ${p.keep.name}`, '', () => act('merge', { keep: p.keep.id, other: p.other.id }), 'Merged'), doing(`Keep ${p.other.name}`, '', () => act('merge', { keep: p.other.id, other: p.keep.id }), 'Merged')))) : [para('No duplicates found.')])); } }, h('summary', null, 'Find duplicates'))];
};
function board(rows) {
  const move = async (id, stage) => { try { await act('save', { entity: 'deals', id, row: { stage } }); toast('Moved to ' + stage); } catch (e) { toast(e.message, true); } await render(); };
  return h('div', { class: 'board', tabindex: '0', role: 'region', 'aria-label': 'Pipeline board' }, me.stages.map((s) => {
    const mine = rows.filter((r) => r.stage === s);
    return h('section', { class: 'col', ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }, ondragleave: (e) => e.currentTarget.classList.remove('over'), ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); const id = e.dataTransfer.getData('text/plain'); if (id && !mine.some((m) => m.id === id)) move(id, s); } }, h('h3', null, s, h('span', { class: 'quiet' }, mine.length)), mine.slice(0, 60).map((r) => h('div', { class: 'card', draggable: canEdit(), ondragstart: (e) => e.dataTransfer.setData('text/plain', r.id) }, company(r.company_id, r.company), h('p', { class: 'small quiet' }, (r.problem || '').slice(0, 90)), canEdit() && h('select', { 'aria-label': 'Stage for ' + r.company, onchange: (e) => move(r.id, e.target.value) }, me.stages.map((x) => h('option', { value: x, selected: x === s }, x))))));
  }));
}

V.company = async (id) => {
  const d = await api('company/' + encodeURIComponent(id));
  const c = d.company, deal = d.deals[0];
  const events = [...d.interactions.map((i) => ({ at: i.at, t: nice(i.kind) + (i.classification ? `, ${nice(i.classification)}` : ''), b: i.body })), ...d.history.map((x) => ({ at: x.at, t: x.from_stage ? `${x.from_stage} to ${x.to_stage}` : `Added as ${x.to_stage}` })), ...d.payments.map((p) => ({ at: p.created_at, t: `Payment ${inr(p.amount_inr)}${p.status === 'reversed' ? ' (reversed)' : ''}`, b: p.reference }))].sort((a, b) => (a.at < b.at ? 1 : -1));
  const add = (entity, label, row = {}) => canEdit() && h('button', { class: 'btn', type: 'button', onclick: () => editRow(entity, { company_id: id, ...row }).catch((e) => toast(e.message, true)) }, label);
  return [head(c.name, editButton('companies', c), removeButton('companies', id, c.name)), h('p', null, ext(c.website), ' ', c.website_status && tag(c.website_status, 'Website ' + c.website_status), ` ${[c.industry, c.location, c.size].filter(Boolean).join(', ')}`), c.notes && para(c.notes),
    nums([['Stage', deal ? deal.stage : 'No deal'], ['Paid', inr(d.totals.paid)], ['Still to pay', inr(d.totals.outstanding)], ['Monthly recurring', inr(d.totals.mrr)]]),
    d.deals.map((x) => h('section', { class: 'card' }, h('div', { class: 'row' }, h('h3', null, x.title), tag(x.stage)), x.problem && para('Problem: ' + x.problem), x.evidence && h('p', null, 'Evidence: ' + x.evidence + ' ', ext(x.source_url, 'Source')), para(`Fit ${x.fit_score ?? '-'} of 5, able to pay ${x.pay_score ?? '-'} of 5, easy to reach ${x.reach_score ?? '-'} of 5. Rank ${x.rank_score ?? '-'}.`), x.decision_role && para('Decision maker: ' + x.decision_role), x.follow_up_on && para('Follow up on ' + day(x.follow_up_on)), x.lost_reason && para('Lost because: ' + x.lost_reason), h('div', { class: 'row' }, editButton('deals', x), canEdit() && !['Won', 'Lost'].includes(x.stage) && replyButton(x.id, c.name), canEdit() && ['New', 'Researched', 'Qualified'].includes(x.stage) && !d.messages.some((m) => m.deal_id === x.id) && doing('Write messages', '', async () => { await act('draft_messages', { deal_id: x.id }); await nudge(); }, 'The Outreach Writer has it'), owner() && x.stage !== 'Lost' && proposalButton(x.id, d.customer)))),
    h('div', { class: 'row' }, add('interactions', 'Add note', { kind: 'note', deal_id: deal && deal.id }), add('todos', 'Add reminder'), add('contacts', 'Add contact'), add('consents', 'Record consent or opt-out')),
    h('h2', null, 'Contacts'), table([{ t: 'Name', f: (x) => x.name || 'Not published' }, { t: 'Role', f: (x) => x.role || '' }, { t: 'Email', f: (x) => x.email || '' }, { t: 'Phone', f: (x) => x.phone || '' }, { t: 'LinkedIn', f: (x) => ext(x.linkedin) }, { t: '', f: (x) => editButton('contacts', x) }], d.contacts),
    d.messages.length > 0 && [h('h2', null, 'Messages'), d.messages.map((m) => h('details', { class: 'card' }, h('summary', null, stepName(m) + ' ', tag(m.status)), m.subject && para('Subject: ' + m.subject), h('div', { class: 'msg' }, m.body)))],
    d.proposals.length > 0 && [h('h2', null, 'Proposals'), d.proposals.map(proposalCard)], d.invoices.length > 0 && [h('h2', null, 'Invoices'), invoiceTable(d.invoices)],
    d.customer && [h('h2', null, 'Client workspace'), h('section', { class: 'card' }, tag(d.customer.status), ' ', editButton('customers', d.customer), d.subscriptions.map((s) => h('p', null, `${s.service || 'Plan'}: ${inr(s.monthly_inr)} a month, renews ${day(s.renews_on)} `, tag(s.status), ' ', owner() && s.status === 'active' && [asking('Renew', '', 'Renew this plan', [{ name: 'term_months', label: 'For how many months', type: 'number', min: 1, required: true, value: '3' }, { name: 'evidence', label: 'How did they agree?', hint: 'for example: email on 3 Jan', required: true }], (v) => act('renew_plan', { id: s.id, ...v }), { intro: 'Same plan, same price, for longer.', button: 'Renew' }), ' ', doing('Pause', '', () => act('pause_plan', { id: s.id }), 'Paused. No work or invoices until it goes on'), ' '], owner() && s.status === 'paused' && [doing('Go on', 'yes', () => act('pause_plan', { id: s.id, resume: true }), 'The plan goes on'), ' '], owner() && s.status !== 'cancelled' && asking('Cancel plan', 'no', 'Cancel this plan', [], () => act('cancel_subscription', { id: s.id }), { intro: 'Billing and new work stop today. Past records stay.', button: 'Cancel the plan' }))), d.intake.length > 0 && [h('h3', null, 'Information from the client'), bullets(d.intake, (q) => `${q.question}: ${q.answer || 'waiting'}`), canEdit() && asking('Fill in answers', d.customer.status === 'onboarding' ? 'main' : '', 'Client information', [...d.intake.map((q) => ({ name: q.id, label: q.question, type: 'long', value: q.answer || '' })), { name: 'permission_note', label: 'How they agreed to share this', required: true }], async (v) => { const { permission_note, ...answers } = v; await act('finish_intake', { customer_id: d.customer.id, answers, permission_note }); await nudge(); }, { intro: 'Never collect passwords here.' })]), d.deliverables.map(workCard), d.documents.map((x) => h('details', { class: 'card' }, h('summary', null, x.title), h('div', { class: 'msg' }, x.body)))],
    d.consents.length > 0 && [h('h2', null, 'Consent'), table([{ t: 'Channel', f: (x) => nice(x.channel) }, { t: 'Status', f: (x) => tag(x.status) }, { t: 'Basis', f: (x) => x.basis }, { t: 'When', f: (x) => when(x.at) }], d.consents)],
    h('h2', null, 'Timeline'), h('ul', { class: 'timeline' }, events.map((e) => h('li', null, h('strong', null, e.t), h('p', { class: 'small quiet' }, when(e.at)), e.b && h('p', null, e.b.slice(0, 600)))))];
};
const proposalButton = (deal, client) => asking(client ? 'Change plan' : 'Prepare proposal', '', client ? 'Propose a different plan' : 'Prepare a proposal', [{ name: 'tier', label: 'Plan', type: 'pick', required: true, value: 'standard', options: ['starter', 'standard', 'premium'] }, { name: 'term_months', label: 'Months', type: 'number', min: 1, required: true, value: '3' }, { name: 'monthly_inr', label: 'Agreed monthly price (Rs)', hint: 'empty means the list price', type: 'number', min: 1 }, { name: 'setup_inr', label: 'Agreed setup fee (Rs)', hint: 'empty means the list price', type: 'number' }], async (v) => { await act('create_proposal', { deal_id: deal, ...v }); await nudge(); toast('It appears under Approvals'); }, { button: 'Prepare', intro: client ? 'The new plan replaces the current one and starts a fresh month on the day it is paid.' : 'You approve the exact text before it goes out.' });
const proposalCard = (p) => h('section', { class: 'card' }, h('div', { class: 'row' }, h('h3', null, p.title), tag(p.status)), para(`${inr(p.monthly_inr)} a month for ${p.term_months} months${p.setup_inr ? `, ${inr(p.setup_inr)} once` : ''}`), h('details', null, h('summary', null, 'Read it'), h('div', { class: 'msg' }, p.body)), owner() && h('div', { class: 'row' }, p.status === 'draft' && h('a', { class: 'btn main', href: '#approvals' }, 'Review and approve'), p.status === 'approved' && [h('button', { class: 'btn', type: 'button', onclick: () => navigator.clipboard.writeText(p.body).then(() => toast('Copied'), () => toast('Open it and copy the text', true)) }, 'Copy text'), doing('I sent it', 'yes', () => act('proposal_sent', { id: p.id }), 'Recorded as sent')], p.status === 'sent' && [asking('They accepted', 'yes', 'They accepted', [{ name: 'evidence', label: 'How did they accept?', hint: 'for example: email on 3 Jan', required: true }], (v) => act('proposal_answer', { id: p.id, answer: 'accepted', evidence: v.evidence }), { intro: 'An invoice is prepared next. The client counts as won only when it is paid.' }), asking('They said no', 'no', 'They said no', [{ name: 'evidence', label: 'Reason, if they gave one' }], (v) => act('proposal_answer', { id: p.id, answer: 'declined', evidence: v.evidence }))]));
const invoiceTable = (rows) => table([{ t: 'Invoice', f: (i) => i.number }, { t: 'Client', f: (i) => company(i.company_id, i.company || 'Open') }, { t: 'Amount', n: 1, f: (i) => inr(i.amount_inr) }, { t: 'Paid', n: 1, f: (i) => inr(i.paid_inr) }, { t: 'Due', f: (i) => day(i.due_on) }, { t: '', f: (i) => owner() && i.status === 'issued' && i.paid_inr < i.amount_inr && asking('Record payment', 'main', 'Payment for ' + i.number, [{ name: 'amount_inr', label: 'Amount received (Rs)', type: 'number', min: 1, required: true, value: String(i.amount_inr - i.paid_inr) }, { name: 'reference', label: 'Bank or UPI reference', required: true }, { name: 'method', label: 'Method', value: 'UPI' }, { name: 'received_on', label: 'Date received', type: 'date' }], async (v) => { const r = await act('record_payment', { invoice_id: i.id, ...v, amount_inr: Number(v.amount_inr) }); toast(r.won ? 'Paid in full. The client is won' : 'Payment recorded'); await nudge(); }, { intro: 'Record only money you can see in your account.' }) }, { t: '', f: (i) => (i.status === 'void' ? tag('cancelled') : owner() && i.status === 'issued' && !i.paid_inr && asking('Cancel invoice', 'no', 'Cancel ' + i.number, [{ name: 'reason', label: 'Why', required: true }, { name: 'new_amount_inr', label: 'Correct amount (Rs)', hint: 'only if a new invoice should replace it', type: 'number', min: 1 }], (v) => act('void_invoice', { id: i.id, ...v }), { button: 'Cancel the invoice' })) }], rows, 'No invoices yet.');
const workCard = (w) => h('section', { class: 'card ' + (w.status === 'in_review' ? 'you' : '') }, h('div', { class: 'row' }, h('h3', null, w.title), tag(w.status)), h('p', { class: 'small quiet' }, `${w.company ? w.company + ', ' : ''}due ${day(w.due_on)}`), w.content && h('details', null, h('summary', null, 'See the work'), h('div', { class: 'msg' }, w.content)), w.evidence && h('p', { class: 'small' }, 'Proof: ' + w.evidence), w.qa_notes && h('p', { class: 'small' }, 'Checks: ' + w.qa_notes), w.status === 'in_review' && h('div', { class: 'row' }, owner() && asking('Handed to client', 'yes', 'Handed to the client', [{ name: 'evidence', label: 'How did it reach them?', required: true }], (v) => act('mark_delivered', { id: w.id, evidence: v.evidence })), canEdit() && asking('Send back', '', 'What should change?', [{ name: 'note', label: 'Change', type: 'long', required: true }], (v) => act('return_work', { id: w.id, note: v.note }))));

V.clients = async () => {
  const d = await api('view/clients');
  return [head('Clients and delivery'), d.rows.length ? h('div', { class: 'grid' }, d.rows.map((c) => h('section', { class: 'card' }, h('h3', null, company(c.company_id, c.company)), tag(c.status), c.monthly_inr != null && para(`${nice(c.tier)} plan, ${inr(c.monthly_inr)} a month, renews ${day(c.renews_on)}`), c.waiting > 0 && para(`${c.waiting} answers still needed from the client`)))) : h('p', { class: 'card quiet' }, 'No paying clients yet. A client appears here when a proposal is accepted and its first invoice is paid.'),
    d.work.length > 0 && [h('h2', null, 'Work'), d.work.map(workCard)]];
};

let range = 'month';
V.money = async () => {
  const d = await api('view/money?range=' + range);
  const n = d.now;
  return [head('Money and results', h('label', null, 'Period', h('select', { onchange: (e) => { range = e.target.value; render(); } }, [['month', 'This month'], ['30', 'Last 30 days'], ['all', 'All time']].map(([v, t]) => h('option', { value: v, selected: v === range }, t)))), owner() && h('button', { class: 'btn main', type: 'button', onclick: () => editRow('expenses', { spent_on: d.today }) }, 'Add cost')),
    h('h2', null, 'Real money'), nums([['Collected', inr(n.collected)], ['Costs', inr(n.total_cost)], ['Gross profit', inr(n.gross_profit)], ['Net profit', inr(n.net_profit)]]),
    h('h2', null, 'Agreed but not all received'), nums([['Contracted', inr(n.contracted)], ['Invoiced', inr(n.invoiced)], ['Still to be paid', inr(n.outstanding)], ['Late invoices', n.late_invoices]]),
    h('h2', null, 'Forecast, not earnings'), nums([['Possible monthly revenue', inr(n.forecast_mrr)]]), h('p', { class: 'small quiet' }, 'Open deals multiplied by a rough chance of closing at each stage.'),
    h('h2', null, 'Clients'), nums([['Monthly recurring', inr(n.mrr)], ['Paying clients', n.customers], ['Average per client', inr(n.arpc)], ['Cost to win a client', inr(n.cac)], ['Clients lost', pct(n.churn)]]),
    h('h2', null, 'Pipeline'), nums([['Leads', n.leads], ['Qualified', `${n.qualified}${n.qualified_rate != null ? ` (${n.qualified_rate}%)` : ''}`], ['Messages sent', n.outreach], ['Contacted', n.contacted], ['Replied', `${n.replied}${n.reply_rate != null ? ` (${n.reply_rate}%)` : ''}`], ['Proposals', n.proposals], ['Won', n.won]]),
    h('h2', null, 'By source'), table([{ t: 'Source', f: (c) => nice(c.channel) }, { t: 'Leads', n: 1, f: (c) => c.deals }, { t: 'Contacted', n: 1, f: (c) => c.contacted }, { t: 'Replied', n: 1, f: (c) => pct(c.reply_rate) }, { t: 'Won', n: 1, f: (c) => `${c.won} (${pct(c.win_rate)})` }], n.channels),
    h('h2', null, 'Invoices'), invoiceTable(d.invoices), h('h2', null, 'Payments'), table([{ t: 'Date', f: (p) => day(p.received_on) }, { t: 'Client', f: (p) => company(p.company_id, p.company) }, { t: 'Amount', n: 1, f: (p) => inr(p.amount_inr) }, { t: 'Reference', f: (p) => p.reference }, { t: 'Status', f: (p) => tag(p.status) }, { t: '', f: (p) => owner() && p.status === 'confirmed' && asking('Reverse', 'no', 'Reverse this payment', [], () => act('reverse_payment', { id: p.id }), { intro: 'Use this for a refund or a mistake. The record stays, marked reversed.', button: 'Reverse' }) }], d.payments, 'No payments recorded yet.'),
    h('h2', null, 'Costs'), table([{ t: 'Date', f: (c) => day(c.spent_on) }, { t: 'What', f: (c) => c.description }, { t: 'Type', f: (c) => nice(c.category) }, { t: 'Amount', n: 1, f: (c) => inr(c.amount_inr) }, { t: '', f: (c) => h('div', { class: 'row' }, editButton('expenses', c), removeButton('expenses', c.id, c.description)) }], d.costs, 'No costs recorded yet.'), h('h2', null, 'Proposals'), d.proposals.length ? d.proposals.map(proposalCard) : h('p', { class: 'card quiet' }, 'No proposals yet.')];
};

V.growth = async () => {
  const d = await api('view/growth');
  const t = (title, rows) => [h('h3', null, title), table([{ t: 'Group', f: (r) => r.k }, { t: 'Contacted', n: 1, f: (r) => r.contacted }, { t: 'Replied', n: 1, f: (r) => (r.contacted < d.min_sample ? `${r.replied} (too few to judge)` : `${Math.round((r.replied / r.contacted) * 100)}%`) }, { t: 'Won', n: 1, f: (r) => r.won }, { t: 'Lost', n: 1, f: (r) => r.lost }], rows, 'No results to compare yet.')];
  return [head('Growth'), para(`Suggestions appear once at least ${d.min_sample} businesses in a group were contacted. What you accept is remembered by the agents for the next batch.`), h('h2', null, 'Suggestions'),
    d.insights.length ? d.insights.map((i) => h('section', { class: 'card ' + (i.status === 'open' ? 'you' : '') }, h('div', { class: 'row' }, h('h3', null, i.title), tag(i.status)), para(i.detail), h('p', { class: 'small quiet' }, `Based on ${i.sample}. Week of ${day(i.week)}`), owner() && i.status === 'open' && h('div', { class: 'row' }, doing('Use this', 'yes', () => act('insight', { id: i.id, answer: 'accepted' }), 'The agents will use it'), doing('Dismiss', '', () => act('insight', { id: i.id, answer: 'dismissed' }))))) : h('p', { class: 'card quiet' }, 'Not enough results yet.'),
    h('h2', null, 'Comparisons'), t('Customer type', d.tables.segments), t('Message angle', d.tables.messages), t('Channel', d.tables.channels), t('Offer', d.tables.offers)];
};

V.agents = async () => {
  const d = await api('view/agents');
  return [head('Agents'), h('div', { class: 'grid' }, d.rows.map((a) => h('section', { class: 'card' }, h('h3', null, a.name), para(a.role), h('p', { class: 'small quiet' }, a.stats ? `${a.stats.done} finished, ${a.stats.failed} failed, ${a.queued} waiting. Usually takes ${elapsed(a.stats.avg_ms) || 'not known yet'}. Last ran ${when(a.stats.last_at)}.` : `Has not run yet. ${a.queued} waiting.`), a.needsApproval.length > 0 && para('Needs your yes for: ' + a.needsApproval.map(nice).join(', ')),
    h('details', null, h('summary', null, 'Instructions and jobs'), para(a.instructions), a.jobs.map((j) => h('div', { class: 'card' }, h('strong', null, j.title), h('p', { class: 'small' }, (j.runs === 'edge' ? 'Runs by itself on schedule.' : 'Runs in the hourly Claude session.') + (j.writes.length ? ` May change: ${j.writes.join(', ')}.` : '')), j.output && h('details', null, h('summary', null, 'Required result'), h('pre', { class: 'msg small' }, JSON.stringify(outline(j.output), null, 1)))))),
    h('details', null, h('summary', null, `Memory (${a.memory.length})`), a.memory.length ? bullets(a.memory, (m) => m.value) : para('Nothing remembered yet. Suggestions you accept are kept here.')))))];
};
const outline = (s) => (s.type === 'object' ? Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k + (s.required.includes(k) ? '' : ' (optional)'), outline(v)])) : s.type === 'array' ? [`${s.minItems} to ${s.maxItems} of`, outline(s.items)] : s.enum ? s.enum.join(' | ') : s.format || (s.type === 'integer' ? `${s.minimum} to ${s.maximum}` : s.type === 'string' ? `text, up to ${s.maxLength}` : s.type));

V.settings = async () => {
  const [d, card] = await Promise.all([api('view/settings'), alertsCard()]);
  return [head('Access and log', doing('Sign out', '', async () => { await alerts.off().catch(() => {}); await api('signout', {}); told = false; signedOut(); return false; }), h('a', { class: 'btn', href: '/api/biz/export/backup' }, 'Download everything')),
    h('h2', null, 'Alerts'), card,
    h('h2', null, 'Who can get in'), h('div', { class: 'row' }, h('button', { class: 'btn main', type: 'button', onclick: connect }, 'Connect a phone'), asking('Add a device or person', '', 'New access', [{ name: 'label', label: 'Name', hint: 'for example: My laptop', required: true }, { name: 'role', type: 'pick', required: true, value: 'owner', options: [{ value: 'owner', label: 'Owner: everything' }, { value: 'operator', label: 'Helper: edit records, no approvals or money' }, { value: 'viewer', label: 'Viewer: read only' }, { value: 'agent', label: 'Agent: take and hand in tasks' }] }], async (v) => { const r = await act('new_key', v); setTimeout(() => showKey(r), 50); }, { button: 'Create' })),
    table([{ t: 'Name', f: (k) => k.label }, { t: 'Role', f: (k) => nice(k.role) }, { t: 'Used', f: (k) => (k.used_at ? when(k.used_at) : 'Not yet') }, { t: 'Status', f: (k) => tag(k.revoked_at ? 'cancelled' : 'active', k.revoked_at ? 'Removed' : 'Active') }, { t: '', f: (k) => !k.revoked_at && doing('Remove', 'no', () => act('revoke_key', { id: k.id }), 'Removed') }], d.access),
    h('h2', null, 'Log'), table([{ t: 'When', f: (l) => when(l.at) }, { t: 'Who', f: (l) => nice(l.actor) }, { t: 'Did', f: (l) => nice(l.action) }, { t: 'To', f: (l) => nice(l.entity) }, { t: 'Detail', f: (l) => h('span', { class: 'small' }, plain(l.detail)) }], d.log)];
};
function showKey(r) {
  const text = r.role === 'agent' ? r.key : `${location.origin}/business#key=${r.key}`;
  const dlg = $('dialog');
  dlg.replaceChildren(h('h2', { id: 'dialog-title' }, r.role === 'agent' ? 'Agent key' : 'Sign-in link'), para(r.role === 'agent' ? 'Shown once. Store it as a secret.' : 'Open this link on the other device. It works once and is not shown again.'), h('div', { class: 'msg' }, text), h('div', { class: 'row' }, h('button', { class: 'btn main', onclick: () => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast('Select the text and copy it', true)) }, 'Copy'), h('button', { class: 'btn', onclick: () => dlg.close() }, 'Close')));
  dlg.showModal();
}

// Shell ---------------------------------------------------------------------------------------
const NAV = [['today', 'Today'], ['approvals', 'Approvals'], ['outreach', 'Outreach'], ['crm', 'Records'], ['clients', 'Clients'], ['money', 'Money'], ['workflow', 'Workflow'], ['opportunities', 'Opportunities'], ['offer', 'Offer'], ['growth', 'Growth'], ['agents', 'Agents'], ['settings', 'Access']];

// Signing in a phone, tablet or the HQ app: this device shows a number, the owner types it on a
// device that is already signed in, and this one lets itself in. Kept for this tab, so switching
// apps or reloading does not lose the number.
let waiting = 0;
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const kept = { get: () => { try { return sessionStorage.getItem('hq-pair'); } catch { return null; } }, set: (v) => { try { if (v) sessionStorage.setItem('hq-pair', v); else sessionStorage.removeItem('hq-pair'); } catch { /* private mode: the number still works until a reload */ } } };
async function showNumber(box) {
  const mine = ++waiting;
  const key = kept.get() || 'hq_' + hex(crypto.getRandomValues(new Uint8Array(24)));
  const hash = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))));
  kept.set(key);
  const number = h('p', { class: 'pair' }), note = h('p', { class: 'quiet', role: 'status' }, 'Waiting for you to type it. This page opens by itself.');
  let shown = '';
  while (mine === waiting) {
    try {
      const r = await api('pair', { hash });
      if (mine !== waiting) return;
      if (r.ready) { waiting++; kept.set(null); return await signIn(key); }
      if (r.code !== shown) {
        shown = r.code; number.textContent = r.code.slice(0, 4) + ' ' + r.code.slice(4); number.setAttribute('aria-label', r.code.split('').join(' '));
        box.replaceChildren(number, h('ol', null, h('li', null, 'On a device where Business already opens, press Connect a phone at the top.'), h('li', null, 'Type this number there.')), note);
      }
      note.textContent = 'Waiting for you to type it. This page opens by itself.';
    } catch (e) {
      if (mine !== waiting) return;
      if (e.status) { waiting++; box.replaceChildren(h('p', { class: 'err', role: 'alert' }, e.message), h('button', { class: 'btn main', type: 'button', onclick: () => showNumber(box) }, 'Get a number')); return; }
      if (!shown) box.replaceChildren(number, note);
      note.textContent = 'No connection. Trying again.';
    }
    do { await new Promise((r) => setTimeout(r, 3000)); } while (document.hidden && mine === waiting);
  }
}
const connect = () => ask('Connect a phone', [{ name: 'code', label: 'Number on the phone', hint: '8 digits', required: true }], async (v) => { const r = await act('pair_device', v); toast(r.device + ' is connected. It opens in a few seconds'); }, { intro: 'On the phone, open hq.anchit-tandon.com, tap Business, then Get a number. Only type a number you can see on your own device: it gets full owner access.', button: 'Connect' });

function signedOut(message) {
  me = null; waiting++; $('nav').hidden = true; $('beat').textContent = ''; $('connect').hidden = true;
  const input = h('input', { type: 'password', autocomplete: 'off', required: true });
  const err = h('p', { class: 'err', role: 'alert' }, message || '');
  const box = h('div', null, h('button', { class: 'btn main', type: 'button', onclick: () => showNumber(box) }, 'Get a number'));
  const f = h('form', null, h('label', null, 'Sign-in link', input), h('button', { class: 'btn', type: 'submit' }, 'Sign in'));
  f.addEventListener('submit', async (e) => { e.preventDefault(); err.textContent = ''; try { await signIn((input.value.match(/hq_[a-f0-9]{48}/) || [input.value])[0]); waiting++; } catch (x) { err.textContent = x.message; } });
  main.replaceChildren(h('section', { class: 'card' }, h('h1', null, 'Sign in on this device'), para('Business holds your customers, prices, messages and money, so each phone or computer signs in once. After that it stays signed in.'), err, box, h('details', null, h('summary', null, 'I have a sign-in link'), f)));
  if (kept.get()) showNumber(box);
}
async function signIn(key) { await api('signin', { key }); me = await api('me'); if (location.hash.startsWith('#key=')) history.replaceState(null, '', '/business#today'); await render(); }

let turn = 0;
async function render() {
  if (!me) return;
  const mine = ++turn;
  const [name, id] = location.hash.slice(1).split('/');
  const view = Object.hasOwn(V, name) && (name !== 'settings' || owner()) ? name : 'today';
  $('nav').hidden = false; $('connect').hidden = !owner();
  try {
    const [body, status, ap] = await Promise.all([V[view](id), api('status').catch(() => null), api('view/badge').catch(() => null)]);
    if (mine !== turn) return;
    const n = ap ? ap.n : 0;
    $('nav').replaceChildren(...NAV.filter(([k]) => k !== 'settings' || owner()).map(([k, t]) => h('a', { href: '#' + k, 'aria-current': (k === view || (view === 'company' && k === 'crm')) && 'page' }, t, k === 'approvals' && n > 0 && h('span', { class: 'count' }, n))));
    const bad = !status || !status.ok || status.stuck > 0;
    $('beat').className = 'beat' + (bad ? ' bad' : '');
    $('beat').textContent = !status ? 'Status unknown' : !status.ok ? 'Automation stopped. Last check ' + when(status.last_tick) : status.stuck ? `${status.stuck} task${status.stuck > 1 ? 's' : ''} stuck` : 'Running. Checked ' + when(status.last_tick);
    main.replaceChildren(...[body].flat(9).filter(Boolean));
    const cur = $('nav').querySelector('[aria-current]');
    if (cur) $('nav').scrollLeft = cur.offsetLeft - 40;
    document.title = (NAV.find(([k]) => k === view) || [0, 'Company'])[1] + ' - Venture HQ';
  } catch (e) {
    if (mine !== turn) return;
    if (e.status === 401) return signedOut();
    main.replaceChildren(h('section', { class: 'card bad' }, h('h1', null, 'This did not load'), para(e.message), h('button', { class: 'btn main', onclick: () => render() }, 'Try again')));
  }
}

$('connect').addEventListener('click', connect);
addEventListener('hashchange', () => { if (location.hash.startsWith('#key=')) return start(); render().then(() => { scrollTo(0, 0); main.focus({ preventScroll: true }); }); });
async function start() {
  const key = (location.hash.match(/^#key=(hq_[a-f0-9]{48})$/) || [])[1];
  try {
    if (key) { history.replaceState(null, '', '/business'); try { return await signIn(key); } catch (e) { me = await api('me').catch(() => null); if (!me || !me.role) return signedOut(e.message); return render(); } }
    me = await api('me');
    if (!me.role) return signedOut();
    await render();
  } catch (e) { signedOut(e.status === 401 ? '' : e.message); }
}
start();
