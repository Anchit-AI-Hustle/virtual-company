const test = require('node:test');
const assert = require('node:assert/strict');
const { validate, report, addProspect, updateProspect } = require('../scripts/agency.js');

const base = () => ({ version: 1, goal: { payingClients: 15 }, offer: { status: 'not_defined' }, prospects: [], payments: [], toolCosts: [] });
const prospect = (extra = {}) => ({ id: 'acme', businessName: 'Acme', website: 'https://acme.example', sourceUrl: 'https://acme.example/about', problem: 'Observed manual scheduling process', contactRole: 'Operations lead', fitScore: 4, status: 'researched', firstMessage: 'Hi, I noticed your team handles bookings manually. Is reducing the back-and-forth a priority this quarter?', ...extra });

test('empty agency state is valid and report uses zero, not invented revenue', () => {
  const s = base();
  assert.deepEqual(validate(s), []);
  const r = report(s);
  assert.equal(r.target, 15);
  assert.equal(r.won, 0);
  assert.equal(r.mrrINR, 0);
  assert.equal(r.confirmedRevenueINR, 0);
  assert.equal(r.remainingClients, 15);
});

test('prospects require real source evidence and bounded fit scores', () => {
  assert.ok(validate({ ...base(), prospects: [prospect({ sourceUrl: 'not-a-url' })] }).length);
  assert.ok(validate({ ...base(), prospects: [prospect({ fitScore: 8 })] }).length);
  assert.deepEqual(validate({ ...base(), prospects: [prospect()] }), []);
});

test('outbound stages cannot be entered without explicit owner approval', () => {
  assert.ok(validate({ ...base(), prospects: [prospect({ status: 'contacted' })] }).some((x) => x.includes('owner-approved')));
  assert.deepEqual(validate({ ...base(), prospects: [prospect({ status: 'contacted', outreachApproval: { approvedByOwner: true, issueUrl: 'https://github.com/Anchit-AI-Hustle/virtual-company/issues/99' } })] }), []);
});

test('won client needs confirmed payment evidence', () => {
  assert.ok(validate({ ...base(), prospects: [prospect({ status: 'won' })] }).some((x) => x.includes('won requires')));
  const s = { ...base(), prospects: [prospect({ status: 'won', outreachApproval: { approvedByOwner: true, issueUrl: 'https://github.com/example/repo/issues/9' }, monthlyPaymentINR: 25000, startDate: '2026-12-22', paymentEvidenceUrl: 'https://payments.example/receipt/1' })] };
  assert.deepEqual(validate(s), []);
});

test('add and update preserve single-writer state and reject invalid updates', () => {
  const s = base();
  addProspect(s, { businessName: 'Acme', website: 'https://acme.example', sourceUrl: 'https://acme.example/about', problem: 'Observed need', contactRole: 'Operations lead', fitScore: 4 });
  assert.equal(s.prospects.length, 1);
  assert.throws(() => addProspect(s, { businessName: 'Acme', website: 'https://acme.example', sourceUrl: 'https://acme.example/about', problem: 'Observed need', contactRole: 'Operations lead', fitScore: 4 }), /already exists/);
  assert.throws(() => updateProspect(s, 'acme', { status: 'contacted' }), /owner-approved/);
  assert.equal(s.prospects[0].status, 'researched');
});

test('funnel rates and revenue are derived only from explicit records', () => {
  const s = { ...base(), prospects: [
    prospect({ id: 'a', status: 'contacted', outreachApproval: { approvedByOwner: true, issueUrl: 'https://github.com/example/repo/issues/1' } }),
    prospect({ id: 'b', status: 'replied', outreachApproval: { approvedByOwner: true, issueUrl: 'https://github.com/example/repo/issues/2' } }),
    prospect({ id: 'c', status: 'won', outreachApproval: { approvedByOwner: true, issueUrl: 'https://github.com/example/repo/issues/3' }, monthlyPaymentINR: 12000, startDate: '2026-12-01', paymentEvidenceUrl: 'https://payments.example/receipt/3' })
  ], payments: [{ id: 'pay-1', prospectId: 'c', amountINR: 12000, date: '2026-12-01', sourceUrl: 'https://payments.example/receipt/3' }], toolCosts: [{ amountINR: 100, date: '2026-12-01', description: 'Tool', sourceUrl: 'https://billing.example/receipt/1' }] };
  assert.deepEqual(validate(s), []);
  const r = report(s);
  assert.equal(r.contacted, 3);
  assert.equal(r.replied, 2);
  assert.equal(r.won, 1);
  assert.equal(r.mrrINR, 12000);
  assert.equal(r.netRecordedINR, 11900);
});

const niche = (extra = {}) => ({ id: 'n1', name: 'Niche one', decision: 'selected', sources: ['https://example.com/pricing'], scores: { buyerUrgency: 3, abilityToPay: 4, repeatNeed: 5, proofOfDemand: 4, deliveryRepeatability: 5, searchReach: 3, deliveryRisk: 3 }, total: 27, ...extra });
const market = (niches, extra = {}) => ({ niches, selectedNicheId: niches.find((n) => n.decision === 'selected')?.id || null, selectionReason: 'Highest sourced score', ...extra });
const draftOffer = (extra = {}) => ({ status: 'draft', nicheId: 'n1', buyer: 'Small business owner', problem: 'Outdated site', cadence: 'Weekly updates, monthly report', capacity: '15 sites', deliverables: ['Updates'], exclusions: ['Redesigns'], competitorPrices: [{ name: 'Rival', price: 'Rs 5,000/month', sourceUrl: 'https://example.com/pricing' }], proposedPrice: { amountINR: 3999, period: 'month', requiresOwnerApproval: true }, purchasable: false, ...extra });

test('niches need sourced 1 to 5 scores, a matching total and at most one selection', () => {
  assert.deepEqual(validate({ ...base(), market: market([niche()]) }), []);
  assert.ok(validate({ ...base(), market: market([niche({ sources: [] })]) }).some((x) => x.includes('HTTPS source')));
  assert.ok(validate({ ...base(), market: market([niche({ total: 30 })]) }).some((x) => x.includes('total')));
  assert.ok(validate({ ...base(), market: market([niche({ scores: { ...niche().scores, repeatNeed: 6 } })]) }).some((x) => x.includes('1 to 5')));
  assert.ok(validate({ ...base(), market: market([niche(), niche({ id: 'n2' })]) }).some((x) => x.includes('at most one')));
  const none = market([niche({ decision: 'rejected' })], { selectionReason: 'Evidence too thin' });
  assert.deepEqual(validate({ ...base(), market: none }), []);
  assert.ok(validate({ ...base(), market: { ...none, selectionReason: '' } }).some((x) => x.includes('selectionReason')));
});

test('a draft offer must cite competitor prices and stay unpurchasable until the owner approves the price', () => {
  const m = market([niche()]);
  assert.deepEqual(validate({ ...base(), market: m, offer: draftOffer() }), []);
  assert.ok(validate({ ...base(), market: m, offer: draftOffer({ purchasable: true }) }).some((x) => x.includes('purchasable')));
  assert.ok(validate({ ...base(), market: m, offer: draftOffer({ competitorPrices: [{ name: 'Rival', price: 'Rs 1', sourceUrl: 'nope' }] }) }).some((x) => x.includes('competitorPrices')));
  assert.ok(validate({ ...base(), market: m, offer: draftOffer({ nicheId: 'other' }) }).some((x) => x.includes('selected niche')));
  assert.equal(report({ ...base(), market: m, offer: draftOffer() }).offerStatus, 'draft');
});

test('running the tests never overwrites the real agency/state.json', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const file = path.join(__dirname, '..', 'agency', 'state.json');
  const before = fs.readFileSync(file, 'utf8');
  const s = base();
  addProspect(s, { businessName: 'Probe Co', website: 'https://probe.example', sourceUrl: 'https://probe.example/a', problem: 'x', contactRole: 'Owner', fitScore: 3 });
  updateProspect(s, 'probe-co', { fitScore: 4 });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});
