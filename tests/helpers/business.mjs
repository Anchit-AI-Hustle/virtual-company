// Runs the real business engine against a real SQLite database in memory, through the same
// calls Cloudflare D1 offers. Every record made here lives only in the test's own memory.
import { DatabaseSync } from 'node:sqlite';
import { migrate, forgetMigrated } from '../../business/schema.mjs';
import { handle, CLAIM_SQL } from '../../business/api.mjs';
import { tick } from '../../business/engine.mjs';
import { CRITERIA } from '../../business/agents.mjs';
import { insert, newId, sha256 } from '../../business/lib.mjs';

export function makeDb() {
  const raw = new DatabaseSync(':memory:');
  const db = { raw, queries: 0 };
  const run = (sql, args) => {
    // D1 accepts ?1 style and ? style, and refuses undefined.
    if (args.some((a) => a === undefined)) throw new Error('D1_TYPE_ERROR: undefined value in ' + sql.slice(0, 80));
    const s = raw.prepare(sql);
    const rows = s.columns().length ? s.all(...args) : (s.run(...args), []);
    return { results: rows.map((r) => ({ ...r })), success: true };
  };
  const make = (sql, args = []) => ({
    bind: (...a) => make(sql, a),
    all: async () => { db.queries++; return run(sql, args); }, run: async () => { db.queries++; return run(sql, args); },
    first: async () => { db.queries++; return run(sql, args).results[0] || null; }, exec: () => run(sql, args)
  });
  db.prepare = (sql) => make(sql);
  db.batch = async (list) => {
    db.queries++;
    raw.exec('BEGIN');
    try { const out = list.map((s) => s.exec()); raw.exec('COMMIT'); return out; } catch (e) { raw.exec('ROLLBACK'); throw e; }
  };
  return db;
}

export const KEY = 'hq_' + 'a'.repeat(48);
export async function office({ fetch: f, at = Date.parse('2027-01-04T03:00:00Z') } = {}) {
  forgetMigrated();
  const kv = new Map();
  const env = {
    DB: makeDb(), FETCH: f || (async () => new Response('ok')),
    ANSWERS: { put: async (k, v) => void kv.set(k, v), get: async (k) => kv.get(k) ?? null, delete: async (k) => void kv.delete(k),
      list: async ({ prefix, limit = 1000 }) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).sort().slice(0, limit).map((name) => ({ name })) }) }
  };
  const o = { env, db: env.DB, kv, t: at, cookie: null };
  await migrate(env.DB);
  o.call = async (method, path, body, { cookie = o.cookie, headers = {} } = {}) => {
    const r = await handle(new Request('https://hq.example/api/biz/' + path, { method, headers: { 'x-hq': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), env, {}, { t: o.t, firstHash: await sha256(KEY) });
    const text = await r.text();
    let data; try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  };
  o.signIn = async (key = KEY) => { const r = await o.call('POST', 'signin', { key }, { cookie: null }); if (r.status === 200) return r.headers.get('set-cookie').split(';')[0]; return r; };
  o.do = (name, body, opt) => o.call('POST', 'do/' + name, body, opt);
  o.get = (path, opt) => o.call('GET', path, undefined, opt);
  o.tick = async (n = 1, stepMin = 5) => { let r; for (let i = 0; i < n; i++) { o.t += stepMin * 60000; r = await tick(env, o.t); } return r; };
  o.rows = (sql, ...a) => env.DB.raw.prepare(sql).all(...a).map((r) => ({ ...r }));
  o.claim = () => { const x = env.DB.raw.prepare(CLAIM_SQL.replaceAll("'now'", `'${new Date(o.t).toISOString()}'`)).get(); return x ? { ...x, input: JSON.parse(x.input) } : null; };
  o.submit = async (task, payload, agent = task.agent) => { await insert(env.DB, 'submissions', { id: newId('sb'), task_id: task.id, agent, payload: JSON.stringify(payload) }).run(); return o.tick(); };
  o.cookie = await o.signIn();
  return o;
}

const say = (s) => s + ' with enough words to explain why this holds.';
export const opportunities = (n = 10, from = 0) => ({ opportunities: Array.from({ length: n }, (_, i) => {
  const k = i + from;
  return {
    name: `Test niche ${k}`, model: 'b2b_service', summary: 'A monthly service used only by the automated tests of this repo.', buyer: 'Owner of a small firm', geography: 'India',
    scores: Object.fromEntries(Object.keys(CRITERIA).map((c, j) => [c, 1 + ((k + j) % 5)])), reasons: Object.fromEntries(Object.keys(CRITERIA).map((c) => [c, say(c)])),
    evidence: [{ claim: 'People ask for this service often', url: `https://source-a.co/${k}`, kind: 'demand' }, { claim: 'A seller lists this price in public', url: `https://source-b.co/${k}`, kind: 'price' }],
    competitors: [{ name: 'Rival', url: 'https://rival.co', price: 'Rs 9,000' }], price_low_inr: 5000, price_high_inr: 20000, monthly_cost_inr: 500
  };
}) });
const tier = (p, n) => ({ price_inr: p, setup_inr: 2000, summary: 'What this level is for', deliverables: Array.from({ length: n }, (_, i) => `Monthly item ${i + 1}`) });
export const offer = () => ({
  name: 'Test care plan', one_liner: 'We fix the test problem every month for a flat fee.', ideal_customer: 'Small firms that appear only in automated tests.', buyers: ['Owner'], problem: 'The firm loses enquiries because of the test problem.',
  value_proposition: 'Fewer lost enquiries, measured monthly.', measure: 'Enquiries answered', exclusions: ['Paid ads', 'New websites'], onboarding: ['Website address', 'Main contact', 'Current problem'], slas: ['Reply in one day', 'Report by the 5th'],
  tiers: { starter: tier(6000, 2), standard: tier(12000, 3), premium: tier(20000, 4) },
  pricing_evidence: [{ claim: 'A seller lists this price in public', url: 'https://source-b.co/1', kind: 'price' }, { claim: 'Another seller lists a price', url: 'https://source-c.co/1', kind: 'price' }], pricing_reason: 'Priced between the two public prices found in the research above.',
  landing: { headline: 'Stop losing enquiries', subhead: 'A flat monthly plan for small firms', sections: Array.from({ length: 3 }, (_, i) => ({ title: 'Part ' + i, body: 'A short honest paragraph for tests.' })), call_to_action: 'Ask a question' },
  faqs: Array.from({ length: 5 }, (_, i) => ({ q: 'Question number ' + i, a: 'A plain answer for the tests.' })), case_study_template: 'Client: \nProblem: \nWhat we did: \nMeasured result: \n'.repeat(3),
  sales_deck: Array.from({ length: 5 }, (_, i) => ({ title: 'Slide ' + i, points: ['One point'] })), proposal_template: 'Hello {{company}},\n\nThis proposal covers the {{tier}} plan for {{price}} a month.\n' + 'It says what happens each month. '.repeat(8),
  onboarding_document: 'Welcome {{company}}.\n{{deliverables}}\n' + 'This is how the first month runs. '.repeat(8), objections: Array.from({ length: 3 }, () => ({ objection: 'It costs too much', answer: 'Start with the smallest plan.' }))
});
const THINGS = ['broken enquiry form', 'missing opening hours', 'expired certificate', 'unanswered reviews', 'dead booking button', 'outdated catalogue', 'hidden telephone number', 'blank gallery', 'missing prices', 'wrong directions', 'slow homepage', 'faulty checkout', 'empty blog', 'cropped photographs', 'unreadable menu'];
export const prospects = (tag = 'a') => ({ prospects: THINGS.map((x, i) => ({
  name: `Firm${tag}${i} Traders`, website: `https://firm-${tag}-${i}.co.in`, industry: i % 2 ? 'Retail' : 'Clinics', location: 'Pune', problem: `Their site shows a ${x} today`, evidence: `The home page has a ${x} seen on opening it`, source_url: `https://firm-${tag}-${i}.co.in/contact`,
  decision_role: 'Owner', ...(i % 3 ? { channel: { type: 'email', value: `hello@firm-${tag}-${i}.co.in`, source_url: `https://firm-${tag}-${i}.co.in/contact` } } : {}), fit: 3 + (i % 3), ability_to_pay: 1 + (i % 5), reachability: 1 + (i % 4), service: 'Standard', opening: `Saw the ${x} on the site`, follow_up_on: '2027-01-10'
})) });
const OPENERS = ['Customers reach you through that screen first.', 'Visitors probably leave before calling.', 'Weekend shoppers cannot tell when you open.', 'Browsers now show a warning there.', 'Someone asked about this in public last month.', 'People tapping it get nowhere.', 'Older stock still appears beside newer pieces.', 'Finding your number took me several minutes.', 'Photos would answer half the usual queries.', 'Buyers compare rates before travelling across town.', 'Maps sends drivers toward another street.', 'Loading took eleven seconds on mobile data.', 'Orders stop right before payment.', 'Search engines like fresh articles.', 'Diners read it on small phones.'];
export const drafts = (check) => ({ drafts: check.wanted.map((id, i) => {
  const d = check.deals[id], x = d.problem.replace(/^Their site shows an? | today$/g, '');
  return { deal_id: id, subject: 'A note on the ' + x, email: `Hello ${d.company} team, I opened your site and found the ${x}. ${OPENERS[i % 15]} I run a small service that sorts out exactly this. Would you like me to write down what I found? If not, just say so.`, linkedin: `Hello, I looked at ${d.company} and noticed the ${x}. I look after this kind of thing for small firms. Is it worth a short chat this week?`, follow_up_4_days: `Hello again, checking whether the ${x} is on your list. Shall I send my notes?`, follow_up_10_days: `Last note from me about the ${x}. If it is handled, that is good news and I will stop here.`, value_prop: `Sorting out the ${x} so enquiries get through`, angle: d.industry === 'Retail' ? 'shop angle' : 'clinic angle' };
}) });

// Walks the company to a chosen point through the real queue.
export async function upTo(o, stage) {
  const order = ['opportunities', 'offer', 'prospects', 'drafts', 'approved', 'contacted', 'interested', 'proposal', 'accepted', 'won', 'active'];
  const want = order.indexOf(stage);
  const at = (s) => want >= order.indexOf(s);
  await o.tick(2);
  const step = async (kind, make) => { for (let i = 0; i < 6; i++) { const x = o.claim(); if (x && x.kind === kind) return o.submit(x, make(x)); if (x) throw new Error('got ' + x.kind); await o.tick(); } throw new Error('no task ' + kind); };
  await step('discover_opportunities', () => opportunities());
  await o.tick(6);
  if (at('offer')) { await step('create_offer', offer); await o.tick(); }
  if (at('prospects')) { await step('research_prospects', () => prospects()); await o.tick(6); }
  if (at('drafts')) { await step('draft_outreach', (x) => drafts(x.input.check)); await o.tick(); }
  const good = async (p) => { const r = await p; if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return r.data; };
  if (at('approved')) await good(o.do('decide', { ids: o.rows("SELECT id FROM approvals WHERE status = 'pending'").map((r) => r.id), answer: 'approved' }));
  const first = () => o.rows("SELECT m.*, d.id deal FROM messages m JOIN deals d ON d.id = m.deal_id WHERE m.step = 1 AND m.channel = 'email' ORDER BY d.rank_score DESC, d.id LIMIT 1")[0];
  if (at('contacted')) await good(o.do('send_message', { id: first().id }));
  if (at('interested')) { await good(o.do('record_reply', { deal_id: first().deal, body: 'Yes, interested. Please send the proposal.' })); await o.tick(3); }
  const pr = () => o.rows('SELECT * FROM proposals')[0];
  if (at('proposal')) { await good(o.do('decide', { ids: o.rows("SELECT id FROM approvals WHERE kind = 'proposal'").map((r) => r.id), answer: 'approved' })); await good(o.do('proposal_sent', { id: pr().id })); }
  if (at('accepted')) await good(o.do('proposal_answer', { id: pr().id, answer: 'accepted', evidence: 'Email from the owner' }));
  if (at('won')) { const i = o.rows('SELECT * FROM invoices')[0]; await good(o.do('record_payment', { invoice_id: i.id, amount_inr: i.amount_inr, reference: 'TEST-UTR-0001' })); await o.tick(2); }
  if (at('active')) { const q = o.rows('SELECT * FROM intake'); await good(o.do('finish_intake', { customer_id: q[0].customer_id, answers: Object.fromEntries(q.map((x) => [x.id, 'Given'])), permission_note: 'Agreed by email' })); await o.tick(3); }
  return { deal: want >= order.indexOf('drafts') ? first().deal : null };
}
