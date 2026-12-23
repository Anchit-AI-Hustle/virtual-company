// Turns checked agent work into records. Every function only returns the writes; the orchestrator
// checks them against the agent's permissions and lands them in one transaction.

import { scoreOpportunity, rankProspect, slug, domainOf, isEmail } from './rules.mjs';
import { one, all, insert, stmt, newId, approvalFor, messageSnapshot, nowIso } from './lib.mjs';

const w = (table, s) => ({ table, stmt: s });

async function opportunities(db, task, p) {
  return {
    writes: p.opportunities.map((o) => w('opportunities', insert(db, 'opportunities', {
      id: newId('op'), name: o.name, slug: slug(o.name), model: o.model, summary: o.summary, buyer: o.buyer, geography: o.geography, scores: o.scores, reasons: o.reasons,
      evidence: o.evidence, competitors: o.competitors, price_low_inr: o.price_low_inr, price_high_inr: o.price_high_inr, monthly_cost_inr: o.monthly_cost_inr, total: scoreOpportunity(o.scores), cycle_id: task.cycle_id
    }))),
    output: { found: p.opportunities.length }
  };
}

async function offer(db, task, p) {
  const cycle = await one(db, 'SELECT opportunity_id FROM cycles WHERE id = ?', task.cycle_id);
  if (!cycle || !cycle.opportunity_id) throw new Error('No opportunity is selected for this cycle');
  const version = (await one(db, 'SELECT coalesce(MAX(version),0) v FROM offers WHERE opportunity_id = ?', cycle.opportunity_id)).v + 1;
  const id = newId('of');
  const content = JSON.stringify(p);
  const live = await one(db, "SELECT content FROM offers WHERE opportunity_id = ? AND status = 'approved' LIMIT 1", cycle.opportunity_id);
  const kind = live && JSON.stringify(JSON.parse(live.content).tiers) !== JSON.stringify(p.tiers) ? 'price_change' : 'offer';
  return {
    writes: [
      w('offers', insert(db, 'offers', { id, opportunity_id: cycle.opportunity_id, version, name: p.name, one_liner: p.one_liner, content })),
      ...Object.entries(p.tiers).map(([tier, x]) => w('services', insert(db, 'services', { id: newId('sv'), offer_id: id, tier, name: `${p.name} (${tier})`, monthly_price_inr: x.price_inr, setup_fee_inr: x.setup_inr, deliverables: x.deliverables }))),
      w('cycles', stmt(db, 'UPDATE cycles SET offer_id = ?, updated_at = ? WHERE id = ?', id, nowIso(), task.cycle_id)),
      w('approvals', approvalFor(db, kind, 'offers', id, `${kind === 'offer' ? 'Offer and prices' : 'Price change'}: ${p.name}`, content))
    ],
    output: { offer_id: id, version }
  };
}

async function prospects(db, task, p) {
  const batch = JSON.parse(task.input).batch || 1;
  const c = await one(db, "SELECT c.offer_id, (SELECT monthly_price_inr FROM services WHERE offer_id = c.offer_id AND tier = 'standard') price FROM cycles c WHERE c.id = ?", task.cycle_id);
  const writes = [];
  for (const x of p.prospects) {
    const company_id = newId('co');
    const contact_id = newId('ct');
    writes.push(w('companies', insert(db, 'companies', { id: company_id, name: x.name, website: x.website, domain: domainOf(x.website), industry: x.industry, location: x.location, size: x.size })));
    const ch = x.channel || {};
    writes.push(w('contacts', insert(db, 'contacts', { id: contact_id, company_id, name: x.contact ? x.contact.name : null, role: x.decision_role, email: ch.type === 'email' ? ch.value : null, phone: ch.type === 'phone' ? ch.value : null, linkedin: x.linkedin || (ch.type === 'linkedin' ? ch.value : null), source_url: (x.contact || ch).source_url || x.source_url })));
    writes.push(w('deals', insert(db, 'deals', {
      id: newId('dl'), company_id, contact_id, title: x.name, stage: 'Researched', batch, cycle_id: task.cycle_id, offer_id: c.offer_id, problem: x.problem, evidence: x.evidence, source_url: x.source_url,
      decision_role: x.decision_role, channel: ch.value || null, fit_score: x.fit, pay_score: x.ability_to_pay, reach_score: x.reachability, rank_score: rankProspect(x), service: x.service, value_prop: x.opening, monthly_value_inr: c.price || 0, follow_up_on: x.follow_up_on
    })));
  }
  return { writes, output: { prospects: p.prospects.length, batch } };
}

const findOnLinkedin = (name) => 'https://www.linkedin.com/search/results/companies/?keywords=' + encodeURIComponent(name);

async function outreach(db, task, p) {
  const rows = await all(db, 'SELECT d.id, d.company_id, d.channel, c.name, c.website, t.email, t.linkedin FROM deals d JOIN companies c ON c.id = d.company_id LEFT JOIN contacts t ON t.id = d.contact_id WHERE d.id IN (SELECT value FROM json_each(?))', JSON.stringify(p.drafts.map((d) => d.deal_id)));
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  const old = await all(db, 'SELECT id, deal_id, channel, step, status FROM messages WHERE deal_id IN (SELECT value FROM json_each(?))', JSON.stringify(rows.map((r) => r.id)));
  const writes = [];
  let made = 0;
  for (const d of p.drafts) {
    const r = by[d.deal_id];
    // No published email: the owner sends the same text through the company's contact page.
    const to = isEmail(r.email) ? r.email : /^https?:/.test(r.channel || '') && !/linkedin\.com/.test(r.channel) ? r.channel : r.website;
    const li = r.linkedin || findOnLinkedin(r.name);
    for (const m of [
      { step: 1, channel: 'email', recipient: to, subject: d.subject, body: d.email }, { step: 1, channel: 'linkedin', recipient: li, subject: '', body: d.linkedin },
      { step: 2, channel: 'linkedin', recipient: li, subject: '', body: d.follow_up_4_days },
      { step: 2, channel: 'email', recipient: to, subject: 'Re: ' + d.subject, body: d.follow_up_4_days }, { step: 3, channel: 'email', recipient: to, subject: 'Re: ' + d.subject, body: d.follow_up_10_days }
    ]) {
      // On a rewrite only the messages the owner turned down change. The others keep their approval.
      const was = old.find((x) => x.deal_id === r.id && x.channel === m.channel && x.step === m.step);
      if (was && was.status !== 'rejected') continue;
      const id = was ? was.id : newId('ms');
      made++;
      writes.push(w('messages', was ? stmt(db, "UPDATE messages SET status = 'draft', recipient = ?, subject = ?, body = ?, angle = ?, updated_at = ? WHERE id = ? AND status = 'rejected'", m.recipient, m.subject, m.body, d.angle, nowIso(), id) : insert(db, 'messages', { id, deal_id: r.id, company_id: r.company_id, angle: d.angle, ...m })));
      writes.push(w('approvals', approvalFor(db, 'message', 'messages', id, `${r.name}: ${m.channel === 'email' ? 'email' : 'LinkedIn'} ${m.step === 1 ? 'first message' : 'follow-up ' + (m.step - 1)}`, messageSnapshot(m))));
    }
    writes.push(w('deals', stmt(db, "UPDATE deals SET stage = 'Outreach Drafted', value_prop = ?, updated_at = ? WHERE id = ? AND stage = 'Qualified'", d.value_prop, nowIso(), r.id)));
  }
  return { writes, output: { drafted: p.drafts.length, messages: made } };
}

async function delivery(db, task, p) {
  const id = JSON.parse(task.input).deliverable_id;
  const failed = p.checks.filter((c) => !c.passed).map((c) => c.check);
  if (/\{\{|\[(insert|name|company)|lorem ipsum/i.test(p.content)) failed.push('The work still has unfilled placeholders');
  if (failed.length) throw new Error('Quality check failed: ' + failed.join('; '));
  return {
    writes: [w('deliverables', stmt(db, "UPDATE deliverables SET content = ?, evidence = ?, qa_status = 'passed', qa_notes = ?, status = 'in_review', updated_at = ? WHERE id = ? AND status IN ('planned','blocked')", p.content, p.evidence, p.checks.map((c) => c.check).join('; ').slice(0, 2000), nowIso(), id))],
    output: { deliverable_id: id, checks: p.checks.length }
  };
}

export function applyWork(db, task, payload, t) {
  const f = { discover_opportunities: opportunities, create_offer: offer, research_prospects: prospects, draft_outreach: outreach, deliver_work: delivery }[task.kind];
  if (!f) throw new Error('No handler for ' + task.kind);
  return f(db, task, payload, t);
}
