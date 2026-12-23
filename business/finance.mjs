// Every number the owner sees about sales and money. One place, so no two screens disagree.
// Forecast, contracted, invoiced and collected are never added together.

import { all, istDate, addDays, periodStart } from './lib.mjs';

// Rough odds of closing by stage, used only for the forecast line, which is labelled as a guess.
export const ODDS = { New: 0, Researched: 0.01, Qualified: 0.02, 'Outreach Drafted': 0.02, Approved: 0.02, Contacted: 0.03, Replied: 0.1, Interested: 0.25, 'Proposal Sent': 0.4, Negotiation: 0.6 };
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);

export async function numbers(db, { from = '0000-01-01', to = '9999-12-31', t = Date.now() } = {}) {
  const inDate = [from, to];
  const start = from === '0000-01-01' ? from : new Date(Date.parse(from + 'T00:00:00+05:30')).toISOString();
  const end = to === '9999-12-31' ? '9999' : new Date(Date.parse(to + 'T00:00:00+05:30') + 86400000).toISOString();
  const ts = [start, end];
  const q = (sql, ...b) => db.prepare(sql).bind(...b);
  const [stages, sales, money, costs, subs, channels, reached] = (await db.batch([
    q("SELECT stage, COUNT(*) n, SUM(monthly_value_inr) v FROM deals GROUP BY stage"),
    q(`SELECT (SELECT COUNT(*) FROM deals WHERE created_at >= ?1 AND created_at < ?2) leads,
      (SELECT COUNT(DISTINCT deal_id) FROM stage_history WHERE to_stage = 'Qualified' AND at >= ?1 AND at < ?2) qualified,
      (SELECT COUNT(*) FROM messages WHERE status = 'sent' AND sent_at >= ?1 AND sent_at < ?2) outreach,
      (SELECT COUNT(DISTINCT deal_id) FROM messages WHERE status = 'sent' AND sent_at >= ?1 AND sent_at < ?2) contacted,
      (SELECT COUNT(DISTINCT deal_id) FROM interactions WHERE kind = 'reply' AND coalesce(classification,'') <> 'auto_reply' AND at >= ?1 AND at < ?2) replied,
      (SELECT COUNT(*) FROM proposals WHERE sent_at >= ?1 AND sent_at < ?2) proposals,
      (SELECT COUNT(DISTINCT deal_id) FROM stage_history WHERE to_stage = 'Won' AND at >= ?1 AND at < ?2) won,
      (SELECT COUNT(*) FROM deals d WHERE created_at >= ?1 AND created_at < ?2 AND EXISTS (SELECT 1 FROM stage_history h WHERE h.deal_id = d.id AND h.to_stage = 'Qualified')) leads_qualified,
      (SELECT COUNT(DISTINCT m.deal_id) FROM messages m WHERE m.status = 'sent' AND m.sent_at >= ?1 AND m.sent_at < ?2 AND EXISTS (SELECT 1 FROM interactions i WHERE i.deal_id = m.deal_id AND i.kind = 'reply' AND coalesce(i.classification,'') <> 'auto_reply')) contacted_replied,
      (SELECT COUNT(*) FROM proposals p WHERE p.sent_at >= ?1 AND p.sent_at < ?2 AND p.status = 'accepted' AND EXISTS (SELECT 1 FROM deals d WHERE d.id = p.deal_id AND d.stage = 'Won')) proposals_won`, ...ts),
    q(`SELECT (SELECT coalesce(SUM(monthly_inr * term_months + setup_inr),0) FROM proposals WHERE status = 'accepted' AND accepted_at >= ?3 AND accepted_at < ?4) contracted,
      (SELECT coalesce(SUM(amount_inr),0) FROM invoices WHERE status = 'issued' AND issued_on BETWEEN ?1 AND ?2) invoiced,
      (SELECT coalesce(SUM(amount_inr),0) FROM payments WHERE status = 'confirmed' AND received_on BETWEEN ?1 AND ?2) collected,
      (SELECT coalesce(SUM(MAX(0, i.amount_inr - (SELECT coalesce(SUM(p.amount_inr),0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed'))),0) FROM invoices i WHERE i.status = 'issued') outstanding`, ...inDate, ...ts),
    q("SELECT category, SUM(amount_inr) v FROM expenses WHERE spent_on BETWEEN ?1 AND ?2 GROUP BY category", ...inDate),
    q(`SELECT coalesce(SUM(CASE WHEN status = 'active' AND renews_on > ?3 THEN monthly_inr END),0) mrr, COUNT(DISTINCT CASE WHEN status = 'active' THEN customer_id END) active,
      COUNT(DISTINCT CASE WHEN started_on < ?1 AND (cancelled_on IS NULL OR cancelled_on >= ?1) THEN customer_id END) at_start,
      COUNT(DISTINCT CASE WHEN started_on < ?1 AND cancelled_on >= ?1 AND cancelled_on <= ?2 AND NOT EXISTS (SELECT 1 FROM subscriptions n WHERE n.customer_id = subscriptions.customer_id AND n.status <> 'cancelled') THEN customer_id END) lost FROM subscriptions`,
      from === '0000-01-01' ? addDays(istDate(t), -30) : from, to === '9999-12-31' ? istDate(t) : to, istDate(t)),
    q(`SELECT acquisition_channel channel, COUNT(*) deals, SUM(stage = 'Won') won,
      SUM(EXISTS (SELECT 1 FROM messages m WHERE m.deal_id = deals.id AND m.status = 'sent')) contacted,
      SUM(EXISTS (SELECT 1 FROM interactions i WHERE i.deal_id = deals.id AND i.kind = 'reply' AND coalesce(i.classification,'') <> 'auto_reply')) replied FROM deals GROUP BY 1`),
    q("SELECT COUNT(*) n FROM invoices WHERE status = 'issued' AND due_on < ?", istDate(t))
  ])).map((r) => r.results);
  const s = sales[0], m = money[0], b = subs[0];
  const cost = Object.fromEntries(['tools', 'delivery', 'acquisition', 'operations'].map((c) => [c, 0]));
  for (const r of costs) cost[r.category] = r.v;
  const totalCost = Object.values(cost).reduce((x, y) => x + y, 0);
  const stage = Object.fromEntries(stages.map((r) => [r.stage, r.n]));
  return {
    stage, leads: s.leads, qualified: s.qualified, outreach: s.outreach, contacted: s.contacted, replied: s.replied, proposals: s.proposals, won: s.won,
    proposals_won: s.proposals_won,
    // Rates follow the same businesses from start to finish, so none can pass 100%.
    reply_rate: pct(s.contacted_replied, s.contacted), qualified_rate: pct(s.leads_qualified, s.leads), win_rate: pct(s.proposals_won, s.proposals),
    forecast_mrr: Math.round(stages.reduce((x, r) => x + (ODDS[r.stage] || 0) * (r.v || 0), 0)),
    contracted: m.contracted, invoiced: m.invoiced, collected: m.collected, outstanding: m.outstanding, late_invoices: reached[0].n,
    mrr: b.mrr, customers: b.active, arpc: b.active ? Math.round(b.mrr / b.active) : null, churn: pct(b.lost, b.at_start),
    cost, total_cost: totalCost, cac: s.won ? Math.round(cost.acquisition / s.won) : null,
    // Tools and delivery are what it costs to serve clients; the rest is running the company.
    gross_profit: m.collected - cost.delivery - cost.tools, net_profit: m.collected - totalCost,
    channels: channels.map((c) => ({ ...c, reply_rate: pct(c.replied, c.contacted), win_rate: pct(c.won, c.deals) }))
  };
}

// Active plans whose current month has no invoice yet. Past the agreed term nothing is billed until the
// client renews, and a month whose invoice was cancelled is not billed again by itself.
export async function dueInvoices(db, today = istDate()) {
  const subs = await all(db, "SELECT s.*, c.company_id FROM subscriptions s JOIN customers c ON c.id = s.customer_id WHERE s.status = 'active' AND c.status IN ('active','onboarding')");
  const have = new Set((await all(db, "SELECT subscription_id || '|' || period k FROM invoices WHERE subscription_id IS NOT NULL")).map((r) => r.k));
  return subs.map((s) => ({ ...s, period: periodStart(s.started_on, today) })).filter((s) => s.monthly_inr > 0 && s.period < s.renews_on && !have.has(s.id + '|' + s.period));
}
