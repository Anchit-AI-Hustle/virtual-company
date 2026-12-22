#!/usr/bin/env node
// Evidence-backed, single-writer CRM and reporting for the one-person service lane.
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'agency', 'state.json');
const NICHE_SCORES = ['buyerUrgency', 'abilityToPay', 'repeatNeed', 'proofOfDemand', 'deliveryRepeatability', 'searchReach', 'deliveryRisk'];
const STATES = ['researched', 'draft_ready', 'approved', 'contacted', 'replied', 'qualified', 'proposal_sent', 'won', 'lost'];
const isUrl = (s) => typeof s === 'string' && /^https:\/\/[^\s]+$/.test(s);
const read = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const write = (s) => { s.updatedAt = new Date().toISOString(); fs.writeFileSync(FILE, JSON.stringify(s, null, 2) + '\n'); };
const fail = (m) => { throw new Error(m); };
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48);

function validate(s) {
  const errors = [];
  if (s.version !== 1) errors.push('version must be 1');
  if (!Number.isInteger(s.goal?.payingClients) || s.goal.payingClients < 1) errors.push('goal.payingClients must be a positive integer');
  if (!Array.isArray(s.prospects) || !Array.isArray(s.payments) || !Array.isArray(s.toolCosts)) errors.push('prospects, payments and toolCosts must be arrays');
  const ids = new Set();
  for (const p of s.prospects || []) {
    const tag = 'prospect ' + (p.id || '?');
    if (!p.id || ids.has(p.id)) errors.push(tag + ': missing or duplicate id');
    ids.add(p.id);
    if (!p.businessName || !isUrl(p.website) || !isUrl(p.sourceUrl)) errors.push(tag + ': businessName, HTTPS website and HTTPS sourceUrl are required');
    if (!p.problem || !p.contactRole) errors.push(tag + ': observed problem and evidence-backed contactRole are required');
    if (!Number.isInteger(p.fitScore) || p.fitScore < 1 || p.fitScore > 5) errors.push(tag + ': fitScore must be 1 to 5');
    if (!STATES.includes(p.status)) errors.push(tag + ': unknown status');
    if (p.firstMessage && p.firstMessage.trim().split(/\s+/).length > 70) errors.push(tag + ': firstMessage must be under 70 words');
    if (['contacted', 'replied', 'qualified', 'proposal_sent', 'won'].includes(p.status) && !(p.outreachApproval?.issueUrl && isUrl(p.outreachApproval.issueUrl) && p.outreachApproval.approvedByOwner === true)) errors.push(tag + ': outbound status requires an owner-approved outreach issue URL');
    if (p.status === 'won' && (!(p.monthlyPaymentINR > 0) || !p.startDate || !isUrl(p.paymentEvidenceUrl))) errors.push(tag + ': won requires monthlyPaymentINR, startDate and paymentEvidenceUrl');
  }
  const paymentIds = new Set();
  for (const p of s.payments || []) {
    if (!p.id || paymentIds.has(p.id)) errors.push('payment missing or duplicate id');
    paymentIds.add(p.id);
    if (!(p.amountINR > 0) || !p.date || !isUrl(p.sourceUrl) || !p.prospectId) errors.push('payment requires positive amountINR, date, sourceUrl and prospectId');
    if (!ids.has(p.prospectId)) errors.push('payment references unknown prospect ' + p.prospectId);
  }
  for (const c of s.toolCosts || []) if (!(c.amountINR >= 0) || !c.date || !c.description || !isUrl(c.sourceUrl)) errors.push('tool cost requires amountINR, date, description and sourceUrl');
  errors.push(...validateMarket(s.market), ...validateOffer(s.offer, s.market));
  if (s.offer?.status === 'approved' && !(s.offer.pricingApproval?.approvedByOwner === true && isUrl(s.offer.pricingApproval.issueUrl))) errors.push('approved offer requires owner pricing approval issue URL');
  return errors;
}

// Market Scout output: scored niches, each claim backed by HTTPS sources. deliveryRisk is scored
// so that 5 means the lowest risk, which keeps a higher total better on every axis.
function validateMarket(m) {
  const errors = [];
  if (m === undefined) return errors;
  if (!Array.isArray(m.niches)) return ['market.niches must be an array'];
  const ids = new Set();
  for (const n of m.niches) {
    const tag = 'niche ' + (n.id || '?');
    if (!n.id || ids.has(n.id)) errors.push(tag + ': missing or duplicate id');
    ids.add(n.id);
    if (!n.name) errors.push(tag + ': name is required');
    if (!['selected', 'rejected'].includes(n.decision)) errors.push(tag + ': decision must be selected or rejected');
    if (!Array.isArray(n.sources) || !n.sources.length || !n.sources.every(isUrl)) errors.push(tag + ': at least one HTTPS source is required');
    const sc = n.scores || {};
    if (!NICHE_SCORES.every((k) => Number.isInteger(sc[k]) && sc[k] >= 1 && sc[k] <= 5)) errors.push(tag + ': scores ' + NICHE_SCORES.join(', ') + ' must each be 1 to 5');
    else if (n.total !== NICHE_SCORES.reduce((t, k) => t + sc[k], 0)) errors.push(tag + ': total must equal the sum of its scores');
  }
  const selected = m.niches.filter((n) => n.decision === 'selected');
  if (selected.length > 1) errors.push('market: at most one niche can be selected');
  if ((m.selectedNicheId || null) !== (selected[0]?.id || null)) errors.push('market.selectedNicheId must match the one selected niche, or be null when none is selected');
  if (!m.selectionReason) errors.push('market.selectionReason is required, including when no niche is selected');
  return errors;
}

// A draft offer is never purchasable and its price waits for the owner.
function validateOffer(o, m) {
  const errors = [];
  if (!o || !['draft', 'approved'].includes(o.status)) return errors;
  if (!o.nicheId || o.nicheId !== m?.selectedNicheId) errors.push('offer.nicheId must be the selected niche');
  for (const k of ['buyer', 'problem', 'cadence', 'capacity']) if (!o[k]) errors.push('offer.' + k + ' is required');
  for (const k of ['deliverables', 'exclusions']) if (!Array.isArray(o[k]) || !o[k].length) errors.push('offer.' + k + ' must be a non-empty list');
  if (!Array.isArray(o.competitorPrices) || !o.competitorPrices.length || !o.competitorPrices.every((c) => c.name && c.price && isUrl(c.sourceUrl))) errors.push('offer.competitorPrices need name, price and HTTPS sourceUrl');
  if (!(o.proposedPrice?.amountINR > 0) || !o.proposedPrice.period) errors.push('offer.proposedPrice needs amountINR and period');
  if (o.status === 'draft' && (o.purchasable !== false || o.proposedPrice?.requiresOwnerApproval !== true)) errors.push('draft offer must be purchasable: false with proposedPrice.requiresOwnerApproval: true');
  return errors;
}

function report(s) {
  const prospects = s.prospects || [];
  const count = (statuses) => prospects.filter((p) => statuses.includes(p.status)).length;
  const researched = count(['researched', 'draft_ready', 'approved', 'contacted', 'replied', 'qualified', 'proposal_sent', 'won', 'lost']);
  const contacted = count(['contacted', 'replied', 'qualified', 'proposal_sent', 'won']);
  const replied = count(['replied', 'qualified', 'proposal_sent', 'won']);
  const won = prospects.filter((p) => p.status === 'won');
  const mrr = won.reduce((n, p) => n + (Number(p.monthlyPaymentINR) || 0), 0);
  const revenue = (s.payments || []).reduce((n, p) => n + (Number(p.amountINR) || 0), 0);
  const costs = (s.toolCosts || []).reduce((n, p) => n + (Number(p.amountINR) || 0), 0);
  const pct = (a, b) => b ? (100 * a / b).toFixed(1) + '%' : 'n/a';
  return { target: s.goal.payingClients, selectedNiche: s.market?.selectedNicheId || 'none', offerStatus: s.offer?.status || 'not_defined', researched, contacted, replied, won: won.length, replyRate: pct(replied, contacted), closeRate: pct(won.length, replied), mrrINR: mrr, confirmedRevenueINR: revenue, recordedToolCostsINR: costs, netRecordedINR: revenue - costs, remainingClients: Math.max(0, s.goal.payingClients - won.length) };
}

function addProspect(s, p) {
  if (!p.businessName || !p.website || !p.sourceUrl) fail('add-prospect needs businessName, website and sourceUrl');
  const id = p.id || slug(p.businessName);
  if ((s.prospects || []).some((x) => x.id === id)) fail('prospect already exists: ' + id);
  const item = { id, status: 'researched', ...p, id };
  s.prospects.push(item);
  const errors = validate(s);
  if (errors.length) { s.prospects.pop(); fail(errors.join('\n')); }
  return item;
}

function updateProspect(s, id, patch) {
  const i = s.prospects.findIndex((p) => p.id === id);
  if (i < 0) fail('unknown prospect: ' + id);
  const before = s.prospects[i];
  s.prospects[i] = { ...before, ...patch, id };
  const errors = validate(s);
  if (errors.length) { s.prospects[i] = before; fail(errors.join('\n')); }
  return s.prospects[i];
}

function main(args) {
  const command = args[0] || 'report';
  const s = read();
  if (command === 'validate') {
    const errors = validate(s);
    if (errors.length) { console.error('Agency state invalid:\n- ' + errors.join('\n- ')); process.exitCode = 1; }
    else console.log('Agency state valid.');
  } else if (command === 'report') {
    const errors = validate(s);
    if (errors.length) fail(errors.join('\n'));
    const r = report(s);
    console.log('Service revenue engine');
    for (const [k, v] of Object.entries(r)) console.log(k + ': ' + (k.endsWith('INR') ? 'Rs ' + Number(v).toLocaleString('en-IN') : v));
  } else if (command === 'add-prospect') {
    if (!args[1]) fail('Usage: node scripts/agency.js add-prospect \'{"businessName":"...","website":"https://...","sourceUrl":"https://...","problem":"...","contactRole":"...","fitScore":4,"firstMessage":"..."}\'');
    const p = addProspect(s, JSON.parse(args[1]));
    write(s);
    console.log('Added researched prospect: ' + p.id);
  } else if (command === 'update-prospect') {
    if (!args[1] || !args[2]) fail('Usage: node scripts/agency.js update-prospect <id> \'{"status":"draft_ready"}\'');
    const p = updateProspect(s, args[1], JSON.parse(args[2]));
    write(s);
    console.log('Updated prospect: ' + p.id + ' (' + p.status + ')');
  } else fail('Use validate, report, add-prospect or update-prospect.');
}

module.exports = { validate, report, addProspect, updateProspect };
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
}
