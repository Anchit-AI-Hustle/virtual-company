import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office, upTo, opportunities, offer, prospects, drafts, makeDb, KEY } from './helpers/business.mjs';
import { migrate, forgetMigrated } from '../business/schema.mjs';
import { checkWork, classifyReply, scoreOpportunity, words, isHttpUrl } from '../business/rules.mjs';
import { nextRun, periodStart, sha256 } from '../business/lib.mjs';
import { AGENTS, CRITERIA, KINDS } from '../business/agents.mjs';
import { numbers } from '../business/finance.mjs';
import { saveRow, deleteRow } from '../business/crm.mjs';
import { dump } from '../business/edge.mjs';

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
test('a prospect whose website stays down leaves with a reason and the rest are ranked', async () => {
  const o = await office({ fetch: async (u) => { if (u.includes('firm-a-4.')) throw new Error('dns'); return new Response(''); } });
  await upTo(o, 'prospects'); await o.tick(30);
  assert.equal(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Qualified'")[0].n, 14);
  assert.deepEqual(o.rows("SELECT stage, lost_reason FROM deals d JOIN companies c ON c.id = d.company_id WHERE domain = 'firm-a-4.co.in'"), [{ stage: 'Lost', lost_reason: 'Held back: website unreachable' }]);
});
test('a website that is down for a moment is looked at again and kept', async () => {
  let tries = 0;
  const o = await office({ fetch: async (u) => { if (u.includes('firm-a-4.') && tries++ < 2) throw new Error('dns'); return new Response(''); } });
  await upTo(o, 'prospects'); await o.tick(30);
  assert.equal(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Qualified'")[0].n, 15);
});
test('a whole batch without a working website does not stop the company: the next batch starts by itself', async () => {
  const o = await office({ fetch: async (u) => { if (/firm-a-/.test(u)) throw new Error('dns'); return new Response(''); } });
  await upTo(o, 'offer');
  ok(await o.do('decide', { ids: [o.rows('SELECT id FROM approvals')[0].id], answer: 'approved' }));
  await o.tick();
  await o.submit(o.claim(), prospects());
  await o.tick(300);
  assert.equal(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Lost'")[0].n, 15);
  const x = o.claim();
  assert.deepEqual([x.kind, x.input.batch], ['research_prospects', 2]);
});
test('a page on a shared site is its own company, and a known name is refused', () => {
  const p = prospects();
  p.prospects[0].website = 'https://www.facebook.com/firstshop'; p.prospects[1].website = 'https://m.facebook.com/secondshop/';
  assert.deepEqual(checkWork('research_prospects', p), []);
  assert.match(checkWork('research_prospects', p, { domains: ['facebook.com/firstshop'] }).join(), /already in the records/);
  assert.match(checkWork('research_prospects', prospects(), { names: ['firma3traders'] }).join(), /same name/);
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
test('five messages per business, follow-ups at 4 and 10 days, and nothing leaves without approval', async () => {
  const o = await office();
  await upTo(o, 'drafts');
  assert.equal(o.rows('SELECT COUNT(*) n FROM messages')[0].n, 75);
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
  assert.deepEqual(o.rows("SELECT step, due_on FROM messages WHERE deal_id = ? AND channel = 'email' AND step > 1 ORDER BY step", m.deal_id), [{ step: 2, due_on: '2027-01-08' }, { step: 3, due_on: '2027-01-14' }]);
  const second = o.rows('SELECT id FROM messages WHERE deal_id = ? AND channel = \'email\' AND step = 2', m.deal_id)[0].id;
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
  for (const [text, label] of [['Not interested, thanks', 'not_interested'], ['How much does it cost?', 'question'], ['Sounds good, call me', 'interested'], ['I am out of office until Monday', 'auto_reply'], ['Do not contact us again', 'opt_out'], ['ok', 'unclear'], ['Yes, interested. What does it cost?', 'interested'], ['Stop sending these', 'opt_out'], ['Take us off your list please', 'opt_out'], ['Can you take us through it? How does it work', 'question']]) assert.equal(classifyReply(text).label, label, text);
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
  const files = [...o.kv.keys()].filter((k) => k.startsWith('backup/2027-01-05'));
  assert.equal(files.length, 4, 'all parts are there');
  const b = Object.assign({}, ...files.map((k) => JSON.parse(o.kv.get(k))));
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

// What the independent review found, one test for each
const pend = (o, where) => o.rows(`SELECT a.id FROM approvals a WHERE a.status = 'pending' AND ${where}`).map((r) => r.id);
const queue = (o, kind) => { for (let i = 0; i < 9; i++) { const x = o.claim(); if (!x) return null; if (x.kind === kind) return x; } return null; };
const mail1 = (o) => o.rows("SELECT m.* FROM messages m JOIN deals d ON d.id = m.deal_id WHERE m.step = 1 AND m.channel = 'email' ORDER BY d.rank_score DESC, d.id")[0];

test('review 1: after a rejected first version, deals follow the approved second version and can be contacted', async () => {
  const o = await office(); await upTo(o, 'drafts');
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'offers'"), answer: 'rejected', note: 'Lower the price' }));
  await o.tick();
  const v2 = offer(); v2.tiers.standard.price_inr = 9000;
  await o.submit(queue(o, 'create_offer'), v2);
  ok(await o.do('decide', { ids: pend(o, "ref_table IN ('offers','messages')"), answer: 'approved' }));
  const m = mail1(o);
  ok(await o.do('send_message', { id: m.id }));
  assert.equal(o.rows('SELECT o.version v, d.monthly_value_inr p FROM deals d JOIN offers o ON o.id = d.offer_id WHERE d.id = ?', m.deal_id)[0].v, 2);
  assert.equal(o.rows('SELECT monthly_value_inr p FROM deals WHERE id = ?', m.deal_id)[0].p, 9000);
});
test('review 2: turning down every message frees the pipeline, and a reason brings a rewrite of only those', async () => {
  const o = await office(); await upTo(o, 'drafts');
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'offers'"), answer: 'approved' }));
  const deal = mail1(o).deal_id;
  const li = o.rows("SELECT id FROM messages WHERE deal_id = ? AND channel = 'linkedin'", deal).map((r) => r.id);
  ok(await o.do('decide', { ids: pend(o, `ref_id IN ('${li.join("','")}')`), answer: 'rejected', note: 'Shorter please' }));
  await o.tick();
  const x = queue(o, 'draft_outreach');
  assert.equal(x.input.change_request, 'Shorter please');
  assert.equal(x.input.rejected.length, 2);
  await o.submit(x, drafts(x.input.check));
  assert.equal(pend(o, `ref_id IN ('${li.join("','")}')`).length, 2);
  assert.equal(o.rows('SELECT COUNT(*) n FROM messages')[0].n, 75);
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'messages'"), answer: 'rejected' }));
  assert.equal(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Lost'")[0].n, 15);
  await o.tick(300);
  assert.equal(queue(o, 'research_prospects').input.batch, 2);
});
test('review 3: failed work can be cancelled with everything behind it', async () => {
  const o = await office(); await upTo(o, 'offer');
  for (let i = 0; i < 3; i++) { const x = o.claim(); await o.submit(x, { prospects: [] }); await o.tick(30); }
  const f = o.rows("SELECT id FROM tasks WHERE status = 'failed'")[0];
  ok(await o.do('cancel_task', { id: f.id }));
  assert.deepEqual(o.rows("SELECT DISTINCT status FROM tasks WHERE idem_key LIKE 'cycle-1:b1:%'"), [{ status: 'cancelled' }]);
  no(await o.do('cancel_task', { id: f.id }), 409, /waiting or failed/);
});
test('review 4: a lead added by hand gets messages, a reply and a proposal', async () => {
  const o = await office(); await upTo(o, 'approved');
  ok(await o.do('import_leads', { rows: [{ name: 'Handmade Lead', email: 'a@handmade.co.in', website: 'https://handmade.co.in', problem: 'Their site shows a broken map on the contact page' }] }));
  const d = o.rows("SELECT * FROM deals WHERE title = 'Handmade Lead'")[0];
  ok(await o.do('draft_messages', { deal_id: d.id }));
  await o.tick();
  const x = queue(o, 'draft_outreach');
  await o.submit(x, drafts(x.input.check));
  assert.equal(o.rows('SELECT COUNT(*) n FROM messages WHERE deal_id = ?', d.id)[0].n, 5);
  ok(await o.do('record_reply', { deal_id: d.id, body: 'Interested, what does it cost?' }));
  await o.tick(3);
  assert.equal(o.rows('SELECT stage FROM deals WHERE id = ?', d.id)[0].stage, 'Interested');
  assert.equal(o.rows('SELECT COUNT(*) n FROM proposals WHERE deal_id = ?', d.id)[0].n, 1);
  assert.match(o.rows('SELECT title FROM todos WHERE deal_id = ?', d.id)[0].title, /asked a question/);
});
test('review 5: a rejected proposal can be followed by one with another plan, price and term', async () => {
  const o = await office(); const { deal } = await upTo(o, 'interested');
  no(await o.do('create_proposal', { deal_id: deal, tier: 'starter' }), 409, /open proposal/);
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'proposals'"), answer: 'rejected', note: 'Offer the small plan' }));
  no(await o.do('create_proposal', { deal_id: deal, tier: 'gold' }), 400);
  ok(await o.do('create_proposal', { deal_id: deal, tier: 'starter', term_months: '6', monthly_inr: '5500', setup_inr: '0' }));
  await o.tick(2);
  const p = o.rows("SELECT * FROM proposals WHERE status = 'draft'")[0];
  assert.deepEqual([p.monthly_inr, p.setup_inr, p.term_months], [5500, 0, 6]);
  assert.match(p.body, /Rs 5,500 a month for 6 months\./);
});
test('review 7: a due follow-up is always shown and the sent count is right', async () => {
  const o = await office({ at: Date.now() }); await upTo(o, 'contacted');
  assert.equal(ok(await o.get('view/outreach')).sent_today, 1);
  o.t += 4 * 86400000 + 3600000;
  const v = ok(await o.get('view/outreach'));
  assert.equal(v.sent_today, 0);
  assert.ok(v.rows.slice(0, 40).some((m) => m.step === 2 && m.due_on && m.due_on <= v.today));
});
test('review 8: the badge is one small count and the reply lookup has its index', async () => {
  const o = await office(); await upTo(o, 'drafts');
  assert.equal(ok(await o.get('view/badge')).n, 76);
  assert.equal(o.rows("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'interactions_deal'")[0].n, 1);
});
test('review 10: status is not free text; pausing stops billing and work, and it can go on', async () => {
  const o = await office(); await upTo(o, 'active');
  const cu = o.rows('SELECT * FROM customers')[0], su = o.rows('SELECT * FROM subscriptions')[0];
  no(await o.do('save', { entity: 'customers', id: cu.id, row: { status: 'churned' } }), 400);
  ok(await o.do('pause_plan', { id: su.id }));
  assert.equal((await numbers(o.db, { t: o.t })).mrr, 0);
  o.t += 32 * 86400000; await o.tick(8);
  assert.equal(o.rows('SELECT COUNT(*) n FROM invoices')[0].n, 1);
  assert.equal(o.rows("SELECT COUNT(*) n FROM todos WHERE title LIKE 'Late delivery%'")[0].n, 0);
  ok(await o.do('pause_plan', { id: su.id, resume: true }));
  o.t += 86400000; await o.tick(8);
  assert.equal(o.rows('SELECT COUNT(*) n FROM invoices')[0].n, 2);
});
test('review 11: when the term ends billing waits, and a renewal carries on', async () => {
  const o = await office(); await upTo(o, 'active');
  const su = o.rows('SELECT * FROM subscriptions')[0];
  assert.equal(su.renews_on, '2027-04-04');
  o.t = Date.parse('2027-03-01T03:00:00Z'); assert.ok(ok(await o.get('me')).role, 'using HQ keeps the device signed in');
  o.t = Date.parse('2027-04-05T03:00:00Z'); await o.tick(12);
  assert.equal(o.rows("SELECT COUNT(*) n FROM invoices WHERE period = '2027-04-04'")[0].n, 0);
  assert.equal((await numbers(o.db, { t: o.t })).mrr, 0);
  assert.ok(o.rows("SELECT 1 FROM todos WHERE title LIKE '%term ended%' AND status = 'open'").length);
  no(await o.do('renew_plan', { id: su.id, term_months: 3, evidence: '' }), 400);
  assert.equal(ok(await o.do('renew_plan', { id: su.id, term_months: 3, evidence: 'Email on 5 April' })).until, '2027-07-04');
  o.t += 86400000; await o.tick(12);
  assert.equal(o.rows("SELECT COUNT(*) n FROM invoices WHERE period = '2027-04-04'")[0].n, 1);
  assert.ok((await numbers(o.db, { t: o.t })).mrr > 0);
});
test('review 12: only money for the deal own proposal wins it', async () => {
  const o = await office(); const { deal } = await upTo(o, 'accepted');
  const co = o.rows('SELECT company_id c FROM deals WHERE id = ?', deal)[0].c;
  o.db.raw.prepare("INSERT INTO invoices (id, company_id, number, period, amount_inr, status, issued_on, due_on) VALUES ('iv_other', ?, 'OTHER-1', '2027-01-01', 500, 'issued', '2027-01-01', '2027-01-08')").run(co);
  assert.equal(ok(await o.do('record_payment', { invoice_id: 'iv_other', amount_inr: 500, reference: 'OTHER-REF-1' })).won, false);
  assert.equal(o.rows('SELECT stage FROM deals WHERE id = ?', deal)[0].stage, 'Negotiation');
  assert.throws(() => o.db.raw.prepare("UPDATE deals SET stage = 'Won' WHERE id = ?").run(deal), /confirmed payment for it/);
});
test('review 13 and 14: an opt-out stops proposals too, and Lost calls off what was waiting', async () => {
  const o = await office(); const { deal } = await upTo(o, 'interested');
  const co = o.rows('SELECT company_id c FROM deals WHERE id = ?', deal)[0].c;
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'proposals'"), answer: 'approved' }));
  ok(await o.do('save', { entity: 'consents', row: { company_id: co, channel: 'all', status: 'opted_out', basis: 'Phone call' } }));
  const p = o.rows('SELECT id FROM proposals')[0].id;
  no(await o.do('proposal_sent', { id: p }), 409, /asked not to be contacted/);
  assert.throws(() => o.db.raw.prepare("UPDATE proposals SET status = 'sent' WHERE id = ?").run(p), /asked not to be contacted/);
  const other = o.rows("SELECT deal_id d FROM messages WHERE status = 'approved' LIMIT 1")[0].d;
  ok(await o.do('save', { entity: 'deals', id: other, row: { stage: 'Lost' } }));
  assert.equal(o.rows("SELECT COUNT(*) n FROM messages WHERE deal_id = ? AND status IN ('draft','approved')", other)[0].n, 0);
});
test('review 15: unfinished work of a cancelled client is not late', async () => {
  const o = await office(); await upTo(o, 'active');
  ok(await o.do('cancel_subscription', { id: o.rows('SELECT id FROM subscriptions')[0].id }));
  o.t += 40 * 86400000; await o.tick(12);
  assert.equal(o.rows("SELECT COUNT(*) n FROM todos WHERE title LIKE 'Late delivery%'")[0].n, 0);
  assert.deepEqual(JSON.parse(o.rows("SELECT body FROM reports WHERE kind = 'morning' ORDER BY created_at DESC")[0].body).delivery_exceptions, []);
});
test('review 16: a wrong invoice is cancelled and replaced, a paid one is not', async () => {
  const o = await office(); await upTo(o, 'accepted');
  const i = o.rows('SELECT * FROM invoices')[0];
  const r = ok(await o.do('void_invoice', { id: i.id, reason: 'Wrong setup fee', new_amount_inr: 12000 }));
  assert.equal((await numbers(o.db, { t: o.t })).outstanding, 12000);
  assert.equal(ok(await o.do('record_payment', { invoice_id: r.id, amount_inr: 12000, reference: 'REPLACED-1' })).won, true);
  no(await o.do('void_invoice', { id: r.id, reason: 'Changed my mind' }), 409, /Money was received/);
});
test('review 17: reversing the winning payment undoes the win and holds the plan; paying again restores it once', async () => {
  const o = await office(); const { deal } = await upTo(o, 'active');
  ok(await o.do('reverse_payment', { id: o.rows('SELECT id FROM payments')[0].id }));
  assert.equal(o.rows('SELECT stage FROM deals WHERE id = ?', deal)[0].stage, 'Negotiation');
  assert.deepEqual([(await numbers(o.db, { t: o.t })).mrr, (await numbers(o.db, { t: o.t })).collected], [0, 0]);
  const i = o.rows('SELECT * FROM invoices')[0];
  assert.equal(ok(await o.do('record_payment', { invoice_id: i.id, amount_inr: i.amount_inr, reference: 'SECOND-TRY-1' })).won, true);
  await o.tick(2);
  assert.deepEqual(o.rows('SELECT status FROM subscriptions'), [{ status: 'active' }]);
  assert.equal(o.rows('SELECT status FROM customers')[0].status, 'active');
});
test('review 18: after a restore old sign-ins are dead and the records check stays clean', async () => {
  const { restoreSql } = await import('../scripts/business-work.mjs');
  const { dump } = await import('../business/edge.mjs');
  const o = await office(); await upTo(o, 'active');
  const saved = await dump(o.db);
  const n = await office(); n.db.raw.exec('DELETE FROM tasks; DELETE FROM cycles');
  for (const sql of restoreSql(JSON.parse(JSON.stringify(saved)))) n.db.raw.exec(sql);
  assert.equal((await n.call('GET', 'me', undefined, { cookie: o.cookie })).data.role, null);
  ok(await n.do('run_schedule', { id: 'integrity_check' })).task; await n.tick(3);
  const b = n.rows("SELECT body FROM reports WHERE kind = 'integrity'");
  assert.equal(b.length, 1); assert.deepEqual(Object.values(JSON.parse(b[0].body)).filter(Boolean), []);
});
test('review 19: any search text stays inside the database pattern limit', async () => {
  const { like } = await import('../business/crm.mjs');
  for (const q of ['%'.repeat(60), '\u0928\u092e\u0938\u094d\u0924\u0947'.repeat(12), 'a'.repeat(200), '\\'.repeat(33)]) {
    const p = like(q); assert.ok(Buffer.byteLength(p) <= 50, p); assert.ok(!/(^|[^\\])(\\\\)*\\%$/.test(p), 'the last wildcard still works: ' + p);
  }
});
test('review 21: open work is never hidden by a long history', async () => {
  const o = await office(); await o.tick(2);
  const add = o.db.raw.prepare("INSERT INTO tasks (id, idem_key, kind, agent, executor, title, status, finished_at, created_at) VALUES (?, ?, 'backup', 'orchestrator', 'edge', 'Old', 'done', ?, ?)");
  for (let i = 0; i < 400; i++) add.run('old' + i, 'old' + i, new Date(o.t).toISOString(), '2027-01-01T00:00:00.000Z');
  const v = ok(await o.get('view/workflow'));
  assert.ok(v.tasks.some((x) => x.kind === 'discover_opportunities' && x.status === 'ready'));
});
test('review 22: monthly scouting ends in a comparison for the owner, not a launch', async () => {
  const o = await office(); await upTo(o, 'approved');
  o.t += 31 * 86400000; await o.tick(4);
  const x = queue(o, 'discover_opportunities');
  const more = opportunities(10, 100); for (const k of Object.keys(CRITERIA)) more.opportunities[0].scores[k] = 5;
  await o.submit(x, more); await o.tick(10);
  assert.ok(o.rows("SELECT 1 FROM todos WHERE title LIKE 'Test niche 100 scores 100 of 100, above%'").length);
  assert.equal(o.rows("SELECT COUNT(*) n FROM opportunities WHERE status = 'selected'")[0].n, 1);
  assert.equal(o.rows('SELECT COUNT(*) n FROM cycles')[0].n, 1);
});
test('review 23: near-identical names are offered as possible duplicates', async () => {
  const o = await office();
  for (const n of ['Sharma Clinic', 'Sharma Clinic Pune']) ok(await o.do('save', { entity: 'companies', row: { name: n } }));
  assert.deepEqual(ok(await o.get('view/duplicates')).pairs.map((p) => p.why), ['similar name']);
});
test('LinkedIn has its own follow-up when no email went out, and it stands down when one does', async () => {
  const o = await office(); await upTo(o, 'approved');
  const deal = mail1(o).deal_id, id = (ch, step) => o.rows('SELECT id FROM messages WHERE deal_id = ? AND channel = ? AND step = ?', deal, ch, step)[0].id;
  const due = () => o.rows("SELECT due_on FROM messages WHERE id = ?", id('linkedin', 2))[0].due_on;
  no(await o.do('send_message', { id: id('linkedin', 2) }), 409, /no date yet/);
  ok(await o.do('send_message', { id: id('linkedin', 1) }));
  assert.equal(due(), '2027-01-08');
  ok(await o.do('send_message', { id: id('email', 1) }));
  assert.equal(due(), null);
});
test('changing plan replaces the old one without counting a lost client', async () => {
  const o = await office(); const { deal } = await upTo(o, 'active');
  o.t += 10 * 86400000;
  ok(await o.do('create_proposal', { deal_id: deal, tier: 'premium', term_months: 3 })); await o.tick(2);
  const p = o.rows("SELECT id FROM proposals WHERE status = 'draft'")[0].id;
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'proposals'"), answer: 'approved' }));
  ok(await o.do('proposal_sent', { id: p })); ok(await o.do('proposal_answer', { id: p, answer: 'accepted', evidence: 'Email on 14 Jan' }));
  const i = o.rows('SELECT * FROM invoices WHERE proposal_id = ?', p)[0];
  ok(await o.do('record_payment', { invoice_id: i.id, amount_inr: i.amount_inr, reference: 'UPGRADE-1' })); await o.tick(8);
  assert.deepEqual(o.rows('SELECT monthly_inr, status FROM subscriptions ORDER BY created_at, monthly_inr').map((r) => r.monthly_inr + r.status).sort(), ['12000cancelled', '20000active']);
  const n = await numbers(o.db, { from: '2027-01-10', to: '2027-01-31', t: o.t });
  assert.deepEqual([n.mrr, n.customers, n.churn], [20000, 1, 0]);
  assert.equal(ok(await o.get('view/clients')).rows.length, 1);
});
test('accepting a price idea brings a price change to approve, and lessons add up', async () => {
  const o = await office(); await upTo(o, 'approved');
  const add = (id, kind) => o.db.raw.prepare("INSERT INTO insights (id, kind, title, detail, week) VALUES (?, ?, ?, 'Raise the standard price', '2027-01-04')").run(id, kind, 'Idea ' + id);
  add('is_one111', 'price'); add('is_two222', 'message'); add('is_three3', 'message');
  for (const id of ['is_one111', 'is_two222', 'is_three3']) ok(await o.do('insight', { id, answer: 'accepted' }));
  assert.equal(o.rows("SELECT COUNT(*) n FROM agent_memory WHERE agent = 'outreach-writer'")[0].n, 2);
  await o.tick();
  const up = offer(); up.tiers.standard.price_inr = 13000;
  await o.submit(queue(o, 'create_offer'), up);
  assert.deepEqual(o.rows("SELECT kind FROM approvals WHERE status = 'pending' AND ref_table = 'offers'"), [{ kind: 'price_change' }]);
});
test('a request for money or a connection waits for the owner and then becomes a task', async () => {
  const o = await office();
  ok(await o.do('ask_owner', { kind: 'financial', title: 'Buy a domain', detail: 'Rs 800 a year for the client site' }));
  no(await o.do('ask_owner', { kind: 'offer', title: 'Sneaky', detail: 'Approve an offer this way' }), 400);
  ok(await o.do('decide', { ids: pend(o, '1'), answer: 'approved' }));
  assert.equal(o.rows('SELECT title FROM todos')[0].title, 'Approved: Buy a domain');
  assert.equal((await numbers(o.db, { t: o.t })).total_cost, 0, 'an approval is not a cost until it is spent');
});
test('the public plan page needs its own yes, shows only the approved words, and its form reaches the pipeline once', async () => {
  const worker = (await import('../worker.js')).default;
  const o = await office({ at: Date.now() }); await upTo(o, 'offer');
  const id = o.rows('SELECT id FROM offers')[0].id;
  const go = (method = 'GET', form, headers = {}) => worker.fetch(new Request('https://hq.example/plans/' + id, { method, headers, body: form && new URLSearchParams(form) }), o.env, {});
  assert.equal((await go()).status, 404);
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'offers'"), answer: 'approved' }));
  assert.equal((await go()).status, 404, 'an approved offer alone is not a public page');
  ok(await o.do('decide', { ids: pend(o, "ref_table = 'pages'"), answer: 'approved' }));
  const html = await (await go()).text();
  assert.match(html, /Rs 12,000 a month/); assert.match(html, /<form method="post"/);
  const form = { name: '<b>Asha</b>', email: 'asha@shop.co.in', message: 'Do you cover two sites?', consent: 'yes' };
  assert.equal((await go('POST', { ...form, consent: '' })).status, 400);
  assert.equal((await go('POST', form, { origin: 'https://evil.co' })).status, 403);
  assert.equal((await go('POST', form)).status, 200); assert.equal((await go('POST', form)).status, 200);
  assert.deepEqual(o.rows("SELECT stage, acquisition_channel FROM deals WHERE acquisition_channel = 'website'"), [{ stage: 'New', acquisition_channel: 'website' }]);
  assert.equal(o.rows('SELECT status FROM consents')[0].status, 'opted_in');
  for (let i = 0; i < 6; i++) await go('POST', form);
  assert.equal((await go('POST', form)).status, 429);
  ok(await o.do('take_page_down', { id }));
  assert.equal((await go()).status, 404);
});
test('enquiries left by the product sites are moved into the pipeline once, bad ones are set aside', async () => {
  const o = await office();
  const lead = JSON.stringify({ product: 'workorder', name: 'Ravi', email: 'ravi@gmail.com', message: 'Need a Hindi version', consent: true, page: 'https://workorder.example.net/', at: '2027-01-04T02:00:00Z' });
  o.kv.set('leads/workorder/1', lead); o.kv.set('leads/workorder/2', '{broken'); o.kv.set('leads/workorder/3', JSON.stringify({ email: 'no' }));
  await o.tick(2);
  assert.equal(o.rows("SELECT COUNT(*) n FROM deals WHERE acquisition_channel = 'website'")[0].n, 1);
  assert.match(o.rows('SELECT title FROM todos')[0].title, /Ravi/);
  assert.equal([...o.kv.keys()].filter((k) => k.startsWith('leads/')).length, 0);
  assert.equal([...o.kv.keys()].filter((k) => k.startsWith('leads-unreadable/')).length, 2);
});

test('a phone signs in only after the owner types its number, once, within ten minutes', async () => {
  const o = await office(), key = 'hq_' + 'b'.repeat(48), hash = await sha256(key);
  const ask = (h = hash) => o.call('POST', 'pair', { hash: h }, { cookie: null });
  assert.equal((await ask('short')).status, 400);
  const a = (await ask()).data;
  assert.match(a.code, /^\d{8}$/); assert.equal((await ask()).data.code, a.code, 'asking again keeps the number');
  assert.equal((await o.signIn(key)).status, 401, 'the number alone lets nobody in');
  no(await o.call('POST', 'do/pair_device', { code: a.code }, { cookie: null }), 401);
  const helper = (await o.do('new_key', { label: 'Helper', role: 'operator' })).data.key;
  no(await o.call('POST', 'do/pair_device', { code: a.code }, { cookie: await o.signIn(helper) }), 403);
  o.t += 11 * 60000; no(await o.do('pair_device', { code: a.code }), 404);
  const b = (await ask()).data;
  ok(await o.do('pair_device', { code: b.code.slice(0, 4) + ' ' + b.code.slice(4) }));
  no(await o.do('pair_device', { code: b.code }), 404);
  assert.equal((await ask()).data.ready, true);
  const cookie = await o.signIn(key);
  assert.equal((await o.get('me', { cookie })).data.role, 'owner');
  assert.equal((await o.signIn(key)).status, 401, 'the key works once');
  assert.equal(o.rows("SELECT COUNT(*) n FROM audit_log WHERE action = 'access_created'")[0].n, 2);
});
// Every way a person's details get copied, then one deletion, then a search of the whole database.
const PERSON = /zaphira|quibble|kumquat|xylofone|98765 ?00000/i;
const person = (o, n = '1') => o.kv.set('leads/work-order/' + n, JSON.stringify({ ref: 'WO-ABC123', product: 'work-order', name: 'Zaphira Quibble', email: 'zaphira.quibble@gmail.com', message: 'Their site shows a kumquat xylofone broken today', consent: true, page: 'work-order.example.net', at: new Date(o.t).toISOString() }));
const theirDeal = (o) => o.rows("SELECT * FROM deals WHERE title LIKE '%WO-ABC123%'")[0];
const traces = (o) => {
  const out = [];
  for (const { name } of o.rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"))
    for (const r of o.rows('SELECT * FROM ' + name)) for (const [k, v] of Object.entries(r)) if (typeof v === 'string' && PERSON.test(v)) out.push(`${name}.${k}: ${v.slice(0, 120)}`);
  for (const [k, v] of o.kv) if (!k.startsWith('backup/') && PERSON.test(k + v)) out.push('storage ' + k);
  return out;
};
const done = async (p) => { const r = await p; assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };

test('deletion: the reference finds the record, and nothing is left after edits, a merge and weeks of reports', async () => {
  const o = await office();
  person(o); await o.tick(2);
  const d = theirDeal(o);
  assert.ok(d, 'the reference the visitor was given finds the record');
  await o.tick(30, 60);
  assert.ok(o.rows("SELECT 1 FROM reports WHERE body LIKE '%Zaphira%'").length, 'the test is only useful if a report quoted them');
  await done(o.do('save', { entity: 'contacts', id: d.contact_id, row: { name: 'Someone Else', phone: '98765 00000' } }));
  await done(o.do('save', { entity: 'deals', id: d.id, row: { title: 'Renamed' } }));
  await done(o.do('save', { entity: 'interactions', row: { company_id: d.company_id, deal_id: d.id, kind: 'note', body: 'Zaphira called' } }));
  const keep = (await done(o.do('save', { entity: 'companies', row: { name: 'Zaphira twin' } }))).id;
  await done(o.do('merge', { keep, other: d.company_id }));
  await done(o.do('remove', { entity: 'companies', id: keep }));
  await o.tick(30, 60);
  assert.deepEqual(traces(o), []);
  assert.ok(o.rows("SELECT 1 FROM audit_log WHERE action = 'deleted'").length, 'that it was deleted is still on record');
});
test('deletion: messages written, edited and sent, and a recorded reply, all go with the person', async () => {
  const o = await office();
  await upTo(o, 'approved');
  person(o); await o.tick(3);
  const d = theirDeal(o), before = o.rows('SELECT COUNT(*) n FROM messages')[0].n;
  await done(o.do('draft_messages', { deal_id: d.id })); await o.tick(2);
  let job; do { job = o.claim(); } while (job && job.kind !== 'draft_outreach');
  assert.ok(job, 'the writing job was offered');
  await o.submit(job, drafts(job.input.check)); await o.tick(2);
  const m = o.rows("SELECT * FROM messages WHERE deal_id = ? AND step = 1 AND channel = 'email'", d.id)[0];
  await done(o.do('edit_message', { id: m.id, body: m.body + ' Thank you Zaphira.' }));
  const a = o.rows("SELECT id FROM approvals WHERE ref_id = ? AND status = 'pending'", m.id)[0];
  await done(o.do('decide', { ids: [a.id], answer: 'approved' }));
  await done(o.do('send_message', { id: m.id }));
  await done(o.do('record_reply', { deal_id: d.id, body: 'Zaphira here, kumquat again, what is the price?' })); await o.tick(4);
  await o.tick(30, 60);
  await done(o.do('remove', { entity: 'companies', id: d.company_id }));
  await o.tick(4, 60);
  assert.deepEqual(traces(o), []);
  assert.equal(o.rows('SELECT COUNT(*) n FROM messages')[0].n, before, 'nobody else lost a message');
});
test('deletion: other people keep their work, whatever words the deleted person used', async () => {
  const o = await office();
  await upTo(o, 'approved');
  const lead = (n, ref, name, message) => o.kv.set('leads/work-order/' + n, JSON.stringify({ ref, product: 'work-order', name, email: `p${n}@gmail.com`, message, consent: true, page: 'work-order.example.net', at: new Date(o.t).toISOString() }));
  lead('1', 'WO-AAAAA1', 'Asha', 'Hello'); lead('2', 'WO-BBBBB2', 'Asha Clinic', 'Our price page says hello and does not open'); lead('3', 'WO-CCCCC3', 'Care', 'Price');
  await o.tick(3);
  const deal = (ref) => o.rows('SELECT * FROM deals WHERE title LIKE ?', `%${ref}%`)[0];
  const other = deal('WO-BBBBB2');
  await done(o.do('draft_messages', { deal_id: other.id })); await o.tick(2);
  const open = () => JSON.stringify(o.rows("SELECT id, title, status, input, output FROM tasks WHERE kind <> 'backup' ORDER BY id"));
  const work = () => JSON.stringify([o.rows('SELECT id, payload FROM submissions ORDER BY id'), o.rows('SELECT * FROM opportunities ORDER BY id'), o.rows('SELECT id, subject, body FROM messages ORDER BY id')]);
  const before = [open(), work()];
  for (const ref of ['WO-AAAAA1', 'WO-CCCCC3']) await done(o.do('remove', { entity: 'companies', id: deal(ref).company_id }));
  assert.deepEqual([open(), work()], before);
  let job; do { job = o.claim(); } while (job && job.kind !== 'draft_outreach');
  await o.submit(job, drafts(job.input.check)); await o.tick(2);
  assert.ok(o.rows('SELECT 1 FROM messages WHERE deal_id = ?', other.id).length, 'the other person still gets an answer');
});
test('deletion: loose reminders and a note given with a shared "no" go too', async () => {
  const o = await office();
  await upTo(o, 'approved');
  person(o);
  o.kv.set('leads/work-order/2', JSON.stringify({ ref: 'WO-BBBBB2', product: 'work-order', name: 'Ravi Kumar', email: 'ravi@gmail.com', message: 'The contact form never sends anything', consent: true, page: 'work-order.example.net', at: new Date(o.t).toISOString() }));
  await o.tick(3);
  const d = theirDeal(o), r = o.rows("SELECT * FROM deals WHERE title LIKE '%WO-BBBBB2%'")[0];
  for (const x of [d, r]) {
    await done(o.do('draft_messages', { deal_id: x.id })); await o.tick(2);
    let job; do { job = o.claim(); } while (job && job.kind !== 'draft_outreach');
    await o.submit(job, drafts(job.input.check)); await o.tick(2);
  }
  const ids = o.rows("SELECT a.id FROM approvals a JOIN messages m ON m.id = a.ref_id WHERE a.status = 'pending' AND m.deal_id IN (?, ?)", d.id, r.id).map((x) => x.id);
  await done(o.do('decide', { ids, answer: 'rejected', note: 'Zaphira wants a shorter, warmer note' })); await o.tick(1);
  await done(o.do('save', { entity: 'todos', row: { title: 'Call Zaphira Quibble back' } }));
  await done(o.do('remove', { entity: 'companies', id: d.company_id }));
  await o.tick(4, 60);
  assert.deepEqual(traces(o), []);
  const again = o.rows("SELECT input FROM tasks WHERE idem_key LIKE 'redraft:%'").map((x) => x.input).join();
  assert.match(again, /wants a shorter, warmer note/, 'the other person still gets the rewrite');
  assert.ok(again.includes(r.id));
  assert.equal(o.rows("SELECT COUNT(*) n FROM tasks WHERE status = 'ready' AND kind = 'draft_outreach' AND json_array_length(input, '$.deal_ids') = 0")[0].n, 0);
});
test('deletion: a client, an opt-out and a business we approached first are kept', async () => {
  const o = await office();
  await upTo(o, 'contacted');
  const sent = o.rows("SELECT company_id FROM messages WHERE status = 'sent'")[0].company_id;
  assert.equal((await o.do('remove', { entity: 'companies', id: sent })).status, 409);
  person(o); await o.tick(2);
  const d = theirDeal(o);
  await done(o.do('save', { entity: 'consents', row: { company_id: d.company_id, channel: 'all', status: 'opted_out', basis: 'Asked by email' } }));
  assert.equal((await o.do('remove', { entity: 'companies', id: d.company_id })).status, 409);
});
