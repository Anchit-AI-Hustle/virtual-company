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
