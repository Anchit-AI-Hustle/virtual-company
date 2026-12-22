import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office, upTo, opportunities, offer, prospects, drafts, makeDb, KEY } from './helpers/business.mjs';
import { migrate, forgetMigrated } from '../business/schema.mjs';
import { checkWork, classifyReply, scoreOpportunity, words, isHttpUrl } from '../business/rules.mjs';
import { nextRun, periodStart } from '../business/lib.mjs';
import { AGENTS, CRITERIA, KINDS } from '../business/agents.mjs';
import { numbers } from '../business/finance.mjs';

const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const no = (r, status, re) => { assert.equal(r.status, status, JSON.stringify(r.data)); if (re) assert.match(r.data.error, re); };

// Opportunity discovery
test('the company starts itself and asks for 10 opportunities', async () => {
  const o = await office();
  await o.tick(2);
  const x = o.claim();
  assert.equal(x.kind, 'discover_opportunities');
  assert.ok(x.input.instructions && Array.isArray(x.input.check.slugs));
});
test('fewer than 10, unsourced, repeated or fake-linked opportunities are refused', () => {
  assert.match(checkWork('discover_opportunities', { opportunities: opportunities().opportunities.slice(0, 9) }).join(), /at least 10/);
  const one = opportunities(); one.opportunities[0].evidence = one.opportunities[0].evidence.slice(0, 1);
  assert.match(checkWork('discover_opportunities', one).join(), /at least 2/);
  const fake = opportunities(); fake.opportunities[0].evidence[0].url = 'https://acme.example/x';
  assert.match(checkWork('discover_opportunities', fake).join(), /real web link/);
  assert.match(checkWork('discover_opportunities', opportunities(), { slugs: ['test-niche-3'] }).join(), /already researched/);
});
test('scoring is reproducible, weights add to 100 and the best is selected and kept', async () => {
  assert.equal(Object.values(CRITERIA).reduce((a, [, w]) => a + w, 0), 100);
  const o = await office();
  await upTo(o, 'opportunities');
  const rows = o.rows('SELECT * FROM opportunities ORDER BY total DESC, slug');
  assert.equal(rows.length, 10);
  for (const r of rows) assert.equal(r.total, scoreOpportunity(JSON.parse(r.scores)));
  assert.equal(rows.find((r) => r.status === 'selected').id, rows[0].id);
  assert.equal(o.rows('SELECT opportunity_id FROM cycles')[0].opportunity_id, rows[0].id);
});
test('an opportunity whose evidence links are dead is not selected', async () => {
  const o = await office({ fetch: async (u) => new Response('', { status: /\/(4|9)$/.test(u) ? 404 : 200 }) });
  await upTo(o, 'opportunities');
  const s = o.rows("SELECT * FROM opportunities WHERE status = 'selected'");
  assert.equal(s.length, 1);
  assert.ok(s[0].evidence_ok >= 2 && !/ (4|9)$/.test(s[0].name));
});

// Offer
test('an offer needs three rising tiers and a price source', () => {
  assert.deepEqual(checkWork('create_offer', offer()), []);
  const bad = offer(); bad.tiers.starter.price_inr = 50000;
  assert.match(checkWork('create_offer', bad).join(), /prices must rise/);
  const less = offer(); less.tiers.premium.deliverables = less.tiers.premium.deliverables.slice(0, 2);
  assert.match(checkWork('create_offer', less).join(), /fewer deliverables/);
});
test('an offer cannot go live without the owner, even from raw SQL', async () => {
  const o = await office();
  await upTo(o, 'offer');
  assert.throws(() => o.db.raw.exec("UPDATE offers SET status = 'approved'"), /owner approval/);
  assert.throws(() => o.db.raw.exec("UPDATE approvals SET status = 'approved', decided_by = 'agent'"), /only the signed-in owner/);
  ok(await o.do('decide', { ids: [o.rows('SELECT id FROM approvals')[0].id], answer: 'approved' }));
  assert.equal(o.rows('SELECT status FROM offers')[0].status, 'approved');
  assert.throws(() => o.db.raw.exec("UPDATE offers SET content = '{}'"), /exact version/);
  assert.equal(o.rows("SELECT COUNT(*) n FROM services WHERE status = 'active'")[0].n, 3);
});
test('a rejected offer goes back with the owner note and returns as version 2', async () => {
  const o = await office();
  await upTo(o, 'offer');
  ok(await o.do('decide', { ids: [o.rows('SELECT id FROM approvals')[0].id], answer: 'rejected', note: 'Too expensive' }));
  await o.tick();
  let x; for (let i = 0; i < 4 && (!x || x.kind !== 'create_offer'); i++) x = o.claim();
  assert.equal(x.input.change_request, 'Too expensive');
  await o.submit(x, offer());
  assert.deepEqual(o.rows('SELECT version, status FROM offers ORDER BY version'), [{ version: 1, status: 'rejected' }, { version: 2, status: 'draft' }]);
});

// Agents and orchestration
test('all six agents and every job have a handler and run through the queue', async () => {
  const o = await office();
  await upTo(o, 'active');
  await o.tick(320, 5); // a day and more, so every schedule comes round
  const seen = new Set(o.rows("SELECT DISTINCT agent FROM task_runs WHERE status = 'done'").map((r) => r.agent));
  assert.deepEqual(Object.keys(AGENTS).filter((a) => !seen.has(a)), []);
  assert.deepEqual(o.rows("SELECT kind, error FROM tasks WHERE status = 'failed' AND executor = 'edge'"), []);
  for (const r of o.rows("SELECT input, output FROM tasks WHERE status = 'done' AND executor <> 'owner'")) assert.ok(r.input && r.output);
});
test('an agent cannot hand in work for another agent or write outside its tables', async () => {
  const o = await office();
  await o.tick(2);
  const x = o.claim();
  await o.submit(x, opportunities(), 'outreach-writer');
  assert.equal(o.rows('SELECT status FROM submissions')[0].status, 'rejected');
  assert.equal(o.rows('SELECT COUNT(*) n FROM opportunities')[0].n, 0);
  assert.ok(!KINDS.draft_outreach.writes.includes('payments'));
});
test('a bad result is retried with the reason, then stops and is raised', async () => {
  const o = await office();
  await o.tick(2);
  for (let i = 0; i < 3; i++) {
    const x = o.claim();
    assert.ok(x, 'try ' + (i + 1));
    await o.submit(x, { opportunities: [] });
    await o.tick(30);
  }
  const x = o.rows("SELECT * FROM tasks WHERE kind = 'discover_opportunities'")[0];
  assert.equal(x.status, 'failed');
  assert.ok(x.escalated_at && /at least 10/.test(x.error));
  ok(await o.do('retry_task', { id: x.id }));
  await o.submit(o.claim(), opportunities());
  assert.equal(o.rows('SELECT COUNT(*) n FROM opportunities')[0].n, 10);
});
test('a session that dies mid-task gives the task back, and the late result is not applied twice', async () => {
  const o = await office();
  await o.tick(2);
  const x = o.claim();
  await o.tick(45); // the three hour lease passes
  const again = o.claim();
  assert.equal(again.id, x.id);
  assert.equal(o.rows("SELECT status FROM task_runs WHERE task_id = ? ORDER BY id", x.id)[0].status, 'expired');
  await o.submit(again, opportunities());
  await o.submit(x, opportunities(10, 50));
  assert.equal(o.rows('SELECT COUNT(*) n FROM opportunities')[0].n, 10);
});
test('two workers never get the same task and repeated ticks add no duplicates', async () => {
  const o = await office();
  await o.tick(2);
  assert.ok(o.claim());
  assert.equal(o.claim(), null);
  const n = o.rows('SELECT COUNT(*) n FROM tasks')[0].n;
  await Promise.all([o.tick(1, 0), o.tick(1, 0), o.tick(1, 0)]);
  assert.equal(o.rows('SELECT COUNT(*) n FROM tasks')[0].n, n);
});
test('work nobody picks up for a day is escalated', async () => {
  const o = await office();
  await o.tick(2); await o.tick(28, 60);
  assert.ok(o.rows("SELECT escalated_at FROM tasks WHERE kind = 'discover_opportunities'")[0].escalated_at);
});
test('later stages start by themselves and a tick stays inside the free plan query limit', async () => {
  const o = await office();
  await upTo(o, 'prospects');
  assert.equal(o.rows("SELECT status FROM tasks WHERE kind = 'draft_outreach'")[0].status, 'ready');
  let worst = 0;
  for (let i = 0; i < 300; i++) { o.db.queries = 0; await o.tick(); worst = Math.max(worst, o.db.queries); }
  assert.ok(worst < 45, 'worst tick used ' + worst);
});

// Prospecting
test('a batch is exactly 15 new businesses with sources; known and opted-out ones are refused', async () => {
  assert.deepEqual(checkWork('research_prospects', prospects()), []);
  assert.match(checkWork('research_prospects', { prospects: prospects().prospects.slice(1) }).join(), /at least 15/);
  assert.match(checkWork('research_prospects', prospects(), { domains: ['firm-a-2.co.in'] }).join(), /already in the records/);
  assert.match(checkWork('research_prospects', prospects(), { optedOut: ['firm-a-2.co.in'] }).join(), /asked not/);
  const twin = prospects(); twin.prospects[1].website = twin.prospects[0].website;
  assert.match(checkWork('research_prospects', twin).join(), /already in the records/);
});
test('a prospect whose website does not load is held back and the rest are ranked', async () => {
  const o = await office({ fetch: async (u) => { if (u.includes('firm-a-4.')) throw new Error('dns'); return new Response(''); } });
  await upTo(o, 'prospects');
  assert.equal(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Qualified'")[0].n, 14);
  assert.equal(o.rows("SELECT website_status FROM companies WHERE domain = 'firm-a-4.co.in'")[0].website_status, 'unreachable');
});

// Outreach
test('messages over the limit, impersonal, hyped or with placeholders are refused', () => {
  const check = { wanted: ['deal_1'], deals: { deal_1: { company: 'Firma Traders', problem: 'Their site shows a broken enquiry form today', evidence: 'seen on the contact page', industry: 'Retail' } } };
  assert.deepEqual(checkWork('draft_outreach', drafts(check), check), []);
  const bad = (f) => { const d = drafts(check); f(d.drafts[0]); return checkWork('draft_outreach', d, check).join(); };
  assert.match(bad((d) => { d.email += ' word'.repeat(60); }), /under 70/);
  assert.match(bad((d) => { d.email = d.email.replace('Firma Traders', 'there'); }), /does not name/);
  assert.match(bad((d) => { d.linkedin += ' Act now.'; }), /marketing language/);
  assert.match(bad((d) => { d.email += ' [Your name]'; }), /placeholder/);
});
test('four messages per business, follow-ups at 4 and 10 days, and nothing leaves without approval', async () => {
  const o = await office();
  await upTo(o, 'drafts');
  assert.equal(o.rows('SELECT COUNT(*) n FROM messages')[0].n, 60);
  for (const m of o.rows('SELECT body FROM messages')) assert.ok(words(m.body) < 70);
  const m = o.rows("SELECT * FROM messages WHERE step = 1 AND channel = 'email' LIMIT 1")[0];
  no(await o.do('send_message', { id: m.id }), 409, /Approve/);
  assert.throws(() => o.db.raw.exec("UPDATE messages SET status = 'sent'"), /only an approved message|not approved this exact/);
  assert.throws(() => o.db.raw.exec("INSERT INTO messages (id, deal_id, company_id, step, channel, recipient, body, status) VALUES ('x','d','c',9,'email','a@b.co','hi','sent')"), /starts as a draft/);
  const ap = o.rows("SELECT id FROM approvals WHERE ref_id IN (SELECT id FROM messages WHERE deal_id = ?)", m.deal_id).map((r) => r.id);
  ok(await o.do('decide', { ids: ap, answer: 'approved' }));
  no(await o.do('send_message', { id: m.id }), 409, /offer and its prices/);
  ok(await o.do('decide', { ids: o.rows("SELECT id FROM approvals WHERE kind = 'offer'").map((r) => r.id), answer: 'approved' }));
  assert.throws(() => o.db.raw.prepare('UPDATE messages SET body = ? WHERE id = ?').run('Something else', m.id), /exact message/);
  ok(await o.do('send_message', { id: m.id }));
  assert.deepEqual(o.rows("SELECT step, due_on FROM messages WHERE deal_id = ? AND step > 1 ORDER BY step", m.deal_id), [{ step: 2, due_on: '2027-01-08' }, { step: 3, due_on: '2027-01-14' }]);
  const second = o.rows('SELECT id FROM messages WHERE deal_id = ? AND step = 2', m.deal_id)[0].id;
  no(await o.do('send_message', { id: second }), 409, /due on/);
  o.t += 4 * 86400000;
  ok(await o.do('send_message', { id: second }));
});
test('editing an approved message takes the approval away', async () => {
  const o = await office();
  await upTo(o, 'approved');
  const m = o.rows("SELECT * FROM messages WHERE step = 1 AND channel = 'email' LIMIT 1")[0];
  ok(await o.do('edit_message', { id: m.id, body: m.body + ' Thanks.' }));
  no(await o.do('send_message', { id: m.id }), 409);
  assert.equal(o.rows("SELECT COUNT(*) n FROM approvals WHERE ref_id = ? AND status = 'pending'", m.id)[0].n, 1);
});
test('an opt-out stops everything for that company', async () => {
  const o = await office();
  const { deal } = await upTo(o, 'contacted');
  ok(await o.do('record_reply', { deal_id: deal, body: 'Please remove me from your list' }));
  await o.tick(2);
  assert.equal(o.rows('SELECT stage FROM deals WHERE id = ?', deal)[0].stage, 'Lost');
  assert.equal(o.rows("SELECT status FROM consents")[0].status, 'opted_out');
  assert.deepEqual(o.rows("SELECT DISTINCT status FROM messages WHERE deal_id = ? AND step > 1", deal), [{ status: 'cancelled' }]);
});
test('no more than 20 messages a day', async () => {
  const o = await office({ at: Date.now() });
  await upTo(o, 'approved');
  const all = o.rows("SELECT id FROM messages WHERE step = 1");
  for (const m of all.slice(0, 20)) ok(await o.do('send_message', { id: m.id }));
  no(await o.do('send_message', { id: all[20].id }), 409, /daily limit/);
});
test('replies are sorted', () => {
  for (const [text, label] of [['Not interested, thanks', 'not_interested'], ['How much does it cost?', 'question'], ['Sounds good, call me', 'interested'], ['I am out of office until Monday', 'auto_reply'], ['Do not contact us again', 'opt_out'], ['ok', 'unclear']]) assert.equal(classifyReply(text).label, label, text);
});

// CRM
test('create, read, update, delete, search, history and audit', async () => {
  const o = await office();
  const co = ok(await o.do('save', { entity: 'companies', row: { name: 'Test Shop', website: 'https://test-shop.co.in' } })).id;
  no(await o.do('save', { entity: 'companies', row: { name: 'Copy', website: 'https://www.test-shop.co.in/x' } }), 409, /already uses/);
  const d = ok(await o.do('save', { entity: 'deals', row: { company_id: co, title: 'Test Shop' } })).id;
  ok(await o.do('save', { entity: 'deals', id: d, row: { stage: 'Researched' } }));
  assert.deepEqual(o.rows('SELECT from_stage, to_stage FROM stage_history ORDER BY id'), [{ from_stage: null, to_stage: 'New' }, { from_stage: 'New', to_stage: 'Researched' }]);
  assert.equal(ok(await o.get('list/leads?q=test')).total, 1);
  no(await o.do('save', { entity: 'deals', id: d, row: { stage: 'Won' } }), 400, /accepted proposal/);
  no(await o.do('save', { entity: 'deals', id: d, row: { company_id: 'nope' } }), 400, /does not exist/);
  no(await o.do('save', { entity: 'deals', id: d, row: { rank_score: 5 } }), 400, /cannot be set/);
  assert.throws(() => o.db.raw.exec("UPDATE deals SET stage = 'Won'"), /accepted proposal and a confirmed payment/);
  const c = ok(await o.get('company/' + co));
  assert.equal(c.company.name, 'Test Shop'); assert.equal(c.deals.length, 1);
  ok(await o.do('remove', { entity: 'companies', id: co }));
  assert.equal(o.rows('SELECT COUNT(*) n FROM deals')[0].n, 0);
  assert.ok(o.rows('SELECT COUNT(*) n FROM audit_log')[0].n >= 4);
  assert.throws(() => o.db.raw.exec('DELETE FROM audit_log'), /cannot be changed/);
});
test('import reports bad rows, skips known ones, and export gives safe CSV', async () => {
  const o = await office();
  const r = ok(await o.do('import_leads', { rows: [{ name: 'One Ltd', website: 'https://one-ltd.co.in', email: 'a@one-ltd.co.in' }, { name: 'One', website: '' }, { name: '=HYPERLINK("x")' }, { name: 'Bad', website: 'javascript:alert(1)' }] }));
  assert.equal(r.added, 2); assert.equal(r.skipped, 1); assert.equal(r.errors.length, 1);
  const csv = await o.get('export/companies');
  assert.match(csv.headers.get('content-type'), /csv/);
  assert.match(csv.data, /'=HYPERLINK/);
});
test('duplicates are found and merged without losing anything', async () => {
  const o = await office();
  const a = ok(await o.do('save', { entity: 'companies', row: { name: 'Twin Foods Pvt Ltd', website: 'https://twin-foods.co.in' } })).id;
  const b = ok(await o.do('save', { entity: 'companies', row: { name: 'Twin Foods', location: 'Surat' } })).id;
  ok(await o.do('save', { entity: 'contacts', row: { company_id: b, name: 'Desk', email: 'x@twin.co.in' } }));
  const pairs = ok(await o.get('view/duplicates')).pairs;
  assert.equal(pairs.length, 1);
  ok(await o.do('merge', { keep: a, other: b }));
  const c = ok(await o.get('company/' + a));
  assert.equal(c.contacts.length, 1); assert.equal(c.company.location, 'Surat');
});

// Sales, delivery and money
test('from reply to paid client to proven delivery', async () => {
  const o = await office();
  const { deal } = await upTo(o, 'accepted');
  assert.equal(o.rows('SELECT stage FROM deals WHERE id = ?', deal)[0].stage, 'Negotiation');
  const i = o.rows('SELECT * FROM invoices')[0];
  assert.equal(i.amount_inr, 14000);
  no(await o.do('record_payment', { invoice_id: i.id, amount_inr: 99999, reference: 'TEST-1' }), 400, /left to pay/);
  ok(await o.do('record_payment', { invoice_id: i.id, amount_inr: 4000, reference: 'TEST-UTR-1' }));
  assert.equal(o.rows('SELECT stage FROM deals WHERE id = ?', deal)[0].stage, 'Negotiation');
  no(await o.do('record_payment', { invoice_id: i.id, amount_inr: 10000, reference: 'TEST-UTR-1' }), 409, /already recorded/);
  assert.equal(ok(await o.do('record_payment', { invoice_id: i.id, amount_inr: 10000, reference: 'TEST-UTR-2' })).won, true);
  await o.tick(2);
  const c = ok(await o.get('company/' + i.company_id));
  assert.equal(c.customer.status, 'onboarding'); assert.equal(c.documents[0].kind, 'onboarding'); assert.equal(c.intake.length, 3); assert.equal(c.totals.paid, 14000); assert.equal(c.totals.mrr, 12000);
  ok(await o.do('finish_intake', { customer_id: c.customer.id, answers: Object.fromEntries(c.intake.map((x) => [x.id, 'Given'])), permission_note: 'Agreed by email' }));
  await o.tick(3);
  assert.equal(o.rows('SELECT COUNT(*) n FROM deliverables')[0].n, 3);
  let x; for (let k = 0; k < 6 && (!x || x.kind !== 'deliver_work'); k++) { x = o.claim(); if (!x) await o.tick(); }
  assert.equal(x.input.work.company, c.company.name);
  await o.submit(x, { content: 'A real piece of work, long enough to count as content for the client.', evidence: 'https://firm.co/report', checks: [{ check: 'Matches the plan', passed: true }, { check: 'Links work', passed: true }] });
  const d = o.rows('SELECT * FROM deliverables WHERE id = ?', x.input.deliverable_id)[0];
  assert.equal(d.status, 'in_review');
  const other = o.rows("SELECT id FROM deliverables WHERE status = 'planned'")[0].id;
  assert.throws(() => o.db.raw.prepare("UPDATE deliverables SET status = 'delivered' WHERE id = ?").run(other), /quality check and evidence/);
  ok(await o.do('mark_delivered', { id: d.id, evidence: 'Emailed on Monday' }));
  assert.equal(ok(await o.get('company/' + i.company_id)).deliverables.filter((v) => v.status === 'delivered').length, 1);
});
test('the next month is planned, invoiced and reported once', async () => {
  const o = await office();
  await upTo(o, 'active');
  await o.tick(35 * 24, 60);
  assert.equal(o.rows('SELECT COUNT(DISTINCT period) n FROM deliverables')[0].n, 2);
  assert.deepEqual(o.rows('SELECT amount_inr FROM invoices ORDER BY issued_on').map((r) => r.amount_inr), [14000, 12000]);
  assert.equal(o.rows("SELECT COUNT(*) n FROM documents WHERE kind = 'client_report'")[0].n, 1);
  assert.ok(o.rows("SELECT COUNT(*) n FROM todos WHERE title LIKE 'Late delivery%'")[0].n > 0);
});
test('money: forecast, contracted, invoiced and collected stay apart and costs are taken off', async () => {
  const o = await office();
  await upTo(o, 'won');
  for (const [category, amount_inr] of [['tools', 1000], ['delivery', 500], ['acquisition', 2000], ['operations', 700]]) ok(await o.do('save', { entity: 'expenses', row: { spent_on: '2027-01-04', category, description: 'Test cost', amount_inr } }));
  const n = await numbers(o.db);
  assert.equal(n.collected, 14000); assert.equal(n.contracted, 12000 * 3 + 2000); assert.equal(n.invoiced, 14000); assert.equal(n.outstanding, 0);
  assert.equal(n.mrr, 12000); assert.equal(n.customers, 1); assert.equal(n.arpc, 12000); assert.equal(n.cac, 2000);
  assert.equal(n.gross_profit, 12500); assert.equal(n.net_profit, 9800); assert.equal(n.reply_rate, 100);
  assert.ok(n.forecast_mrr > 0 && n.forecast_mrr !== n.collected);
  const p = o.rows('SELECT id FROM payments')[0].id;
  assert.throws(() => o.db.raw.exec('UPDATE payments SET amount_inr = 1'), /cannot be edited/);
  assert.throws(() => o.db.raw.exec('DELETE FROM payments'), /cannot be deleted/);
  ok(await o.do('reverse_payment', { id: p }));
  assert.equal((await numbers(o.db)).collected, 0);
});
test('an empty company shows zero and unknown, never invented numbers', async () => {
  const n = await numbers((await office()).db);
  assert.equal(n.collected, 0); assert.equal(n.mrr, 0); assert.equal(n.reply_rate, null); assert.equal(n.cac, null); assert.equal(n.arpc, null);
});

// Growth
test('growth waits for enough data and accepted ideas reach the agent', async () => {
  const o = await office();
  const { deal } = await upTo(o, 'approved');
  for (const m of o.rows("SELECT m.id FROM messages m WHERE step = 1 AND channel = 'email'").slice(0, 5)) ok(await o.do('send_message', { id: m.id }));
  ok(await o.do('run_schedule', { id: 'growth_review' })); await o.tick(2);
  assert.equal(o.rows('SELECT COUNT(*) n FROM insights')[0].n, 0);
  o.db.raw.prepare("INSERT INTO insights (id, kind, title, detail, week) VALUES ('is_1','message','Best message: x','Use x','2027-01-04')").run();
  ok(await o.do('insight', { id: 'is_1', answer: 'accepted' }));
  assert.equal(o.rows('SELECT agent FROM agent_memory')[0].agent, 'outreach-writer');
  assert.ok(deal);
});

// Security
test('no session, wrong link, reused link, wrong role and cross-site calls are refused', async () => {
  const o = await office();
  no(await o.call('GET', 'view/today', undefined, { cookie: null }), 401);
  no(await o.do('tick', {}, { cookie: null }), 401);
  assert.deepStrictEqual((await o.call('GET', 'me', undefined, { cookie: null })).data, { role: null });
  no(await o.call('POST', 'signin', { key: 'hq_' + 'b'.repeat(48) }, { cookie: null }), 401, /not valid/);
  no(await o.call('POST', 'signin', { key: KEY }, { cookie: null }), 401, /already used/);
  no(await o.do('tick', {}, { headers: { 'x-hq': '' } }), 400);
  no(await o.do('tick', {}, { headers: { origin: 'https://evil.co' } }), 403);
  const v = await o.signIn(ok(await o.do('new_key', { label: 'Viewer', role: 'viewer' })).key);
  ok(await o.get('view/today', { cookie: v }));
  no(await o.do('save', { entity: 'companies', row: { name: 'X' } }, { cookie: v }), 403);
  no(await o.get('view/settings', { cookie: v }), 403);
  no(await o.get('export/companies', { cookie: v }), 403);
  const p = await o.signIn(ok(await o.do('new_key', { label: 'Helper', role: 'operator' })).key);
  ok(await o.do('save', { entity: 'companies', row: { name: 'Fine' } }, { cookie: p }));
  for (const a of ['decide', 'send_message', 'record_payment', 'new_key', 'remove']) no(await o.do(a, {}, { cookie: p }), 403);
  no(await o.do('save', { entity: 'expenses', row: {} }, { cookie: p }), 403);
  no(await o.do('constructor', {}), 404);
  const helper = o.rows("SELECT id FROM access_keys WHERE label = 'Helper'")[0].id;
  ok(await o.do('revoke_key', { id: helper }));
  no(await o.get('view/today', { cookie: p }), 401);
});
test('sign-in guessing is slowed and no secret is stored or shown', async () => {
  const o = await office();
  let last; for (let i = 0; i < 12; i++) last = await o.call('POST', 'signin', { key: 'hq_' + String(i).padStart(48, '0') }, { cookie: null });
  assert.equal(last.status, 429);
  assert.ok(!JSON.stringify(o.rows('SELECT * FROM access_keys')).includes(KEY));
  assert.ok(!JSON.stringify(ok(await o.get('view/settings'))).includes('key_hash'));
});
test('the agent door only takes and hands in tasks', async () => {
  const o = await office({ at: Date.now() });
  await o.tick(2);
  const { key } = ok(await o.do('new_key', { label: 'Cloud agent', role: 'agent' }));
  const h = { headers: { authorization: 'Bearer ' + key }, cookie: null };
  no(await o.call('POST', 'agent/claim', {}, { cookie: null }), 401);
  no(await o.call('POST', 'signin', { key }, { cookie: null }), 401);
  const x = ok(await o.call('POST', 'agent/claim', {}, h)).task;
  assert.equal(x.kind, 'discover_opportunities');
  assert.equal(ok(await o.call('POST', 'agent/submit', { task_id: x.id, agent: x.agent, payload: opportunities() }, h)).result.ok, true);
  no(await o.call('GET', 'view/today', undefined, h), 401);
});

// Keeping going
test('state survives a restart, the backup is complete and readable, and the records check is clean', async () => {
  const o = await office();
  await upTo(o, 'active');
  const { forgetMigrated } = await import('../business/schema.mjs');
  forgetMigrated();
  ok(await o.get('view/workflow'));
  await o.tick(300);
  const b = JSON.parse([...o.kv.entries()].filter(([k]) => k.startsWith('backup/')).at(-1)[1]);
  assert.equal(b.payments.length, 1); assert.equal(b.deals.length, 15); assert.ok(!('access_keys' in b));
  const check = JSON.parse(o.rows("SELECT body FROM reports WHERE kind = 'integrity' ORDER BY created_at DESC")[0].body);
  assert.deepEqual(Object.values(check).filter((v) => v !== 0), []);
  for (const v of ['today', 'approvals', 'workflow', 'opportunities', 'offer', 'outreach', 'clients', 'money', 'growth', 'agents', 'settings', 'duplicates']) ok(await o.get('view/' + v));
  for (const e of ['leads', 'prospects', 'companies', 'contacts', 'deals', 'proposals', 'customers', 'services', 'subscriptions', 'invoices', 'payments', 'expenses', 'todos', 'interactions', 'consents']) ok(await o.get('list/' + e + '?q=a&sort=created_at:asc'));
});
test('dates: India time schedules and month ends', () => {
  assert.equal(nextRun('daily 06:30', Date.parse('2027-01-04T00:59:00Z')), '2027-01-04T01:00:00.000Z');
  assert.equal(nextRun('daily 06:30', Date.parse('2027-01-04T01:00:00Z')), '2027-01-05T01:00:00.000Z');
  assert.equal(nextRun('weekly fri 16:00', Date.parse('2027-01-04T00:00:00Z')), '2027-01-08T10:30:00.000Z');
  assert.equal(periodStart('2027-01-31', '2027-03-01'), '2027-02-28');
  assert.equal(periodStart('2027-01-04', '2027-02-03'), '2027-01-04');
  assert.ok(isHttpUrl('https://a.co.in') && !isHttpUrl('https://127.0.0.1/') && !isHttpUrl('ftp://a.co'));
});

// The deployed Worker, not just the API behind it
test('the Worker serves the business API, and only a signed-in owner can answer HQ decisions', async () => {
  const worker = (await import('../worker.js')).default;
  const o = await office({ at: Date.now() });
  const env = { ...o.env, ASSETS: { fetch: async () => new Response(JSON.stringify({ approvals: [{ status: 'pending', issueUrl: 'https://github.com/x/y/issues/21' }] })) }, ANSWERS: { put: async () => {}, get: async () => null } };
  const ctx = { waitUntil() {} };
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    assert.equal((await worker.fetch(new Request('https://hq.example/api/biz/status'), env, ctx)).status, 200);
    const decide = (headers) => worker.fetch(new Request('https://hq.example/api/decide', { method: 'POST', headers, body: JSON.stringify({ issue: 21, answer: 'approve' }) }), env, ctx);
    const out = await decide({});
    assert.equal(out.status, 401);
    assert.equal((await out.json()).signIn, true);
    assert.equal((await decide({ cookie: o.cookie, origin: 'https://evil.example' })).status, 401);
    assert.equal((await decide({ cookie: o.cookie, origin: 'https://hq.example' })).status, 200);
  } finally { globalThis.fetch = real; }
});

test('a Claude session can check and hand in work with SQL alone', async () => {
  const { submitSql } = await import('../scripts/business-work.mjs');
  const o = await office();
  await o.tick(2);
  const x = o.claim();
  assert.ok(submitSql({ ...x, input: JSON.stringify(x.input) }, opportunities(9)).errors.length, 'bad work is stopped before it is sent');
  const good = opportunities();
  good.opportunities[0].summary += " It's quoted'); DROP TABLE tasks; --";
  const out = submitSql({ ...x, input: JSON.stringify(x.input) }, good);
  assert.equal(out.errors, undefined);
  o.db.raw.exec(out.sql);
  await o.tick();
  assert.equal(o.rows('SELECT status FROM submissions')[0].status, 'applied');
  assert.equal(o.rows('SELECT COUNT(*) n FROM opportunities')[0].n, 10);
});

test('a backup can be restored into an empty database with every record intact', async () => {
  const { restoreSql } = await import('../scripts/business-work.mjs');
  const { dump } = await import('../business/edge.mjs');
  const o = await office(); await upTo(o, 'active');
  const saved = JSON.parse(JSON.stringify(await dump(o.db)));
  const db = makeDb(); forgetMigrated(); await migrate(db);
  for (const sql of restoreSql(saved)) db.raw.exec(sql);
  const back = await dump(db);
  assert.throws(() => db.raw.exec("UPDATE messages SET status = 'sent' WHERE status = 'draft'; UPDATE payments SET amount_inr = 1"), /./, 'the safety rules are back on');
  assert.equal(db.raw.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'trigger'").get().n, o.rows("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'trigger'")[0].n);
  for (const t of Object.keys(saved)) if (!['meta', 'sessions'].includes(t)) for (const row of saved[t]) assert.ok(back[t].some((r) => JSON.stringify(r) === JSON.stringify(row)), `${t} lost a record: ${JSON.stringify(row).slice(0, 200)}`);
  assert.throws(() => restoreSql({ users: [] }), /Not a business backup/);
});
