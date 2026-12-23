#!/usr/bin/env node
// Validates the company brain. Every cycle, and every venture lead, must leave this passing.
// Usage: node scripts/validate.js   (exit 1 on any error)
const fs = require('node:fs');
const path = require('node:path');
const { loadBrain, leadId, knownAgents } = require('./brain.js');
const { checkSizing, loadSizing } = require('./sizing.js');

const isUrl = (s) => typeof s === 'string' && /^https?:\/\/[^\s]+\.[^\s]+/.test(s);
const DASH = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
const ACTIVE = ['validating', 'validated', 'spec', 'building', 'qa'];

function textFiles(dir) {
  const out = [];
  const skip = new Set(['node_modules', '.git', '.vercel', 'tests', 'shots']);
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const p = path.join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (/\.(md|json|html|css|js|txt|yml)$/.test(entry.name)) out.push(p);
    }
  };
  walk(dir);
  return out;
}

function validate(dir) {
  const errors = [];
  const err = (rule, message) => errors.push({ rule, message });
  let brain;
  try { brain = loadBrain(dir); } catch (e) { return [{ rule: 'parse', message: e.message }]; }
  const { config, team, departments, ventures, approvals, ledger, log, activity, reviews } = brain;

  // Folder files must be named after what they hold, so parallel writers never collide.
  const named = (sub, key) => {
    const d = path.join(dir, 'company', sub);
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d).filter((x) => x.endsWith('.json'))) {
      const item = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8'));
      if (item[key] + '.json' !== f) err('files', `company/${sub}/${f} must be named ${item[key]}.json`);
    }
  };
  named('ventures', 'id');
  named('approvals', 'id');

  // Team and departments
  const deptIds = new Set(departments.map((d) => d.id));
  const teamIds = team.map((t) => t.id);
  if (JSON.stringify(teamIds) !== JSON.stringify(config.roster)) err('team', 'config.roster must list the team in the same order as company/team.json');
  for (const t of team) {
    if (!t.name || !t.title || !t.trait) err('team', `agent ${t.id}: needs a name, title and trait`);
    if (!deptIds.has(t.department)) err('team', `agent ${t.id}: unknown department ${t.department}`);
    if (!/^#[0-9A-Fa-f]{6}$/.test(t.color || '')) err('team', `agent ${t.id}: color must be a hex value`);
    if (!t.charter || !fs.existsSync(path.join(dir, t.charter))) err('team', `agent ${t.id}: charter file missing`);
    if (t.id.startsWith('lead-')) err('team', `agent ${t.id}: department agent ids cannot start with lead-`);
  }
  for (const d of departments) if (!team.some((t) => t.department === d.id)) err('team', `department ${d.id} has nobody in it`);

  // Ventures and their leads
  const stages = config.stages;
  const at = (s) => stages.indexOf(s);
  const seen = new Set();
  const leadNames = new Map();
  for (const v of ventures) {
    const tag = `venture ${v.id}`;
    if (!/^[a-z][a-z0-9-]{1,30}$/.test(v.id || '') || /-$/.test(v.id || '')) err('id', `${tag}: id must be a lowercase subdomain-safe slug`);
    if (config.reservedSubdomains.includes(v.id)) err('id', `${tag}: subdomain is reserved`);
    if (seen.has(v.id)) err('id', `${tag}: duplicate id`);
    seen.add(v.id);
    for (const field of ['title', 'oneLiner', 'customer', 'revenueModel', 'nextAction', 'createdAt', 'updatedAt']) {
      if (v.stage === 'killed' && field === 'nextAction') continue;
      if (typeof v[field] !== 'string' || !v[field].trim()) err('shape', `${tag}: missing ${field}`);
    }
    if (at(v.stage) === -1) { err('shape', `${tag}: unknown stage ${v.stage}`); continue; }

    const s = v.score || {};
    const parts = ['demand', 'speedToRevenue', 'buildEffort', 'distribution'];
    if (!parts.every((k) => Number.isInteger(s[k]) && s[k] >= 1 && s[k] <= 5)) err('score', `${tag}: each score part must be an integer from 1 to 5`);
    else if (s.total !== parts.reduce((sum, k) => sum + s[k], 0)) err('score', `${tag}: score total does not add up`);

    if (v.lead) {
      if (!v.lead.name || !/^#[0-9A-Fa-f]{6}$/.test(v.lead.color || '')) err('lead', `${tag}: lead needs a name and a hex color`);
      if (!config.leads.some((l) => l.name === v.lead.name)) err('lead', `${tag}: lead ${v.lead.name} is not in config.leads`);
      if (v.stage !== 'killed' && v.lead.name) {
        if (leadNames.has(v.lead.name)) err('lead', `${tag}: lead ${v.lead.name} already leads ${leadNames.get(v.lead.name)}`);
        leadNames.set(v.lead.name, v.id);
      }
    } else if (v.stage !== 'idea' && v.stage !== 'killed') {
      err('lead', `${tag}: every venture past the idea stage has its own lead agent`);
    }

    if (v.stage === 'killed') {
      if (typeof v.killReason !== 'string' || !v.killReason.trim()) err('kill', `${tag}: killed without a reason`);
      continue;
    }
    if (at(v.stage) >= at('validated')) {
      const ev = Array.isArray(v.evidence) ? v.evidence.filter((e) => e && e.claim && isUrl(e.url)) : [];
      if (ev.length < 3) err('evidence', `${tag}: needs 3 pieces of evidence with source links before it counts as validated`);
    }
    // A free 14 day demand test before the business case: only with the owner's own approval.
    if (v.demandTest) {
      const t = v.demandTest, rule = config.demandTest || {}, a = approvals.find((x) => x.id === t.approvalId);
      if (t.approvalId !== rule.approvalId || !a || a.status !== 'approved' || a.decidedBy !== 'owner') err('test', `${tag}: a demand test needs the owner approval ${rule.approvalId}`);
      if (!v.screen) err('test', `${tag}: a demand test needs the sourced idea screen first`);
      if (!(Number.isInteger(t.days) && t.days >= 1 && t.days <= rule.maxDays)) err('test', `${tag}: a demand test runs at most ${rule.maxDays} days`);
      if (!t.startedOn && !Number.isFinite(Date.parse(t.launchBy))) err('test', `${tag}: a test that has not started needs a launchBy date`);
      if (t.startedOn && Date.parse(t.startedOn) > Date.now() + 36e5) err('test', `${tag}: startedOn is in the future`);
      if (t.startedOn && !(Date.parse(t.endsOn) - Date.parse(t.startedOn) === t.days * 864e5)) err('test', `${tag}: endsOn must be ${t.days} days after startedOn`);
    }
    if (v.stage === 'testing' && !(v.demandTest && v.demandTest.startedOn)) err('test', `${tag}: testing needs a demandTest with startedOn`);
    if (at(v.stage) >= at('spec')) {
      if (!v.specPath || !fs.existsSync(path.join(dir, v.specPath))) err('spec', `${tag}: spec file missing`);
    }
    // A verdict counts only if it passed, has a time, and the reviewer itself logged it.
    const verdict = (role) => {
      const r = (reviews[v.id] || {})[role];
      if (!r || r.passed !== true || !r.at) return null;
      const proof = log.some((e) => e.agent === role && e.ventureId === v.id && e.kind === 'done');
      return proof ? r : null;
    };
    if (at(v.stage) >= at('spec')) {
      const bc = config.businessCase, c = v.case || {};
      const file = c.path && fs.existsSync(path.join(dir, c.path)) ? fs.readFileSync(path.join(dir, c.path), 'utf8') : null;
      if (!file) err('case', `${tag}: no spec before a written business case (cases/${v.id}.md)`);
      else for (const sec of bc.sections) if (!new RegExp('^#+\\s*(\\d+\\.\\s*)?' + sec, 'im').test(file)) err('case', `${tag}: business case is missing the "${sec}" section`);
      const sc = c.scores || {};
      if (!bc.scoreKeys.every((k) => Number.isInteger(sc[k]) && sc[k] >= 1 && sc[k] <= 5)) err('case', `${tag}: business case needs a 1 to 5 score for ${bc.scoreKeys.join(', ')}`);
      else {
        const total = bc.scoreKeys.reduce((t, k) => t + sc[k], 0);
        if (c.total !== total) err('case', `${tag}: business case total does not add up`);
        if (total < bc.minTotal || bc.scoreKeys.some((k) => sc[k] < bc.minEach) || bc.mustBeAtLeast3.some((k) => sc[k] < 3)) err('case', `${tag}: business case scores below the bar (${total} of 35, needs ${bc.minTotal}, no score under ${bc.minEach}, and at least 3 for ${bc.mustBeAtLeast3.join(' and ')})`);
      }
      if (!log.some((e) => e.agent === 'research' && e.ventureId === v.id && e.kind === 'done' && /business case/i.test(e.action))) err('case', `${tag}: the business case must be written and logged by research, not the venture lead`);
      const sz = v.sizing && v.sizing.path ? loadSizing(dir, v.sizing.path) : null;
      if (!sz) err('sizing', `${tag}: no spec before the market sizing (cases/${v.id}.sizing.json)`);
      else for (const pr of checkSizing(sz, config.sizing)) err('sizing', `${tag}: sizing ${pr}`);
      if (!log.some((e) => e.agent === 'sizing' && e.ventureId === v.id && e.kind === 'done')) err('sizing', `${tag}: the sizing must be done and logged by the sizing agent`);
      if (!verdict('ceo')) err('review', `${tag}: no spec before the CEO's go decision on the business case, logged by ceo`);
    }
    if (v.stage === 'testing') {
      // One day to move it on. The site itself closes at endsOn.
      if (Date.now() > Date.parse((v.demandTest || {}).endsOn) + 864e5) err('test', `${tag}: the test ended on ${v.demandTest.endsOn}. Move it to spec or stop it`);
      for (const r of ['qa', ...((config.demandTest || {}).reviews || [])]) { const x = verdict(r); if (x && Date.parse(x.at) < Date.parse((v.demandTest || {}).startedOn) - 3 * 864e5) err('test', `${tag}: the ${r} review is older than this launch`); }
      const liveUrl = `https://${v.id}.${config.domain}`, q = verdict('qa');
      if (v.url !== liveUrl) err('test', `${tag}: a running test needs its live url ${liveUrl}`);
      if (!q || q.consoleErrors !== 0 || q.url !== liveUrl || ![390, 820, 1440].every((w) => (q.viewports || []).includes(w))) err('test', `${tag}: a test runs only after QA passed ${liveUrl} at 390, 820 and 1440 px with zero console errors`);
      for (const r of (config.demandTest || {}).reviews || []) if (!verdict(r)) err('test', `${tag}: a test runs only after the ${r} review passes`);
    }
    if (at(v.stage) >= at('building') && !verdict('product')) err('review', `${tag}: cannot be built before the product review of its spec passes`);
    if (at(v.stage) >= at('live')) {
      const liveUrl = `https://${v.id}.${config.domain}`;
      if (v.url !== liveUrl) err('url', `${tag}: live url must be ${liveUrl}`);
      const q = verdict('qa') || {};
      const sizes = Array.isArray(q.viewports) ? q.viewports : [];
      const ok = q.passed === true && q.consoleErrors === 0 && [390, 820, 1440].every((w) => sizes.includes(w)) && q.url === liveUrl;
      if (!ok) err('qa', `${tag}: cannot be live without a passing QA review of ${liveUrl} at 390, 820 and 1440 px with zero console errors, logged by qa`);
      for (const r of config.reviewsToGoLive || []) {
        if (!verdict(r)) err('review', `${tag}: cannot be live without a passing ${r} review, logged by ${r}`);
      }
    }
  }
  for (const [ventureId, roles] of Object.entries(reviews)) {
    if (!ventures.some((v) => v.id === ventureId)) err('review', `reviews for unknown venture ${ventureId}`);
    for (const role of Object.keys(roles)) if (!['qa', 'ceo'].concat(config.reviewsToGoLive || []).includes(role)) err('review', `unknown review role ${role} for ${ventureId}`);
  }

  const active = ventures.filter((v) => ACTIVE.includes(v.stage)).length;
  if (active > config.wip.pods) err('wip', `${active} ventures being worked at once, limit is ${config.wip.pods} pods`);
  const liveTests = ventures.filter((v) => v.stage === 'live' || v.stage === 'testing').length;
  if (liveTests > config.wip.liveTests) err('wip', `${liveTests} ventures in live test, limit is ${config.wip.liveTests}`);
  const openIdeas = ventures.filter((v) => v.stage === 'idea').length;
  if (openIdeas > config.wip.openIdeas) err('wip', `${openIdeas} open ideas, limit is ${config.wip.openIdeas}`);

  // The owner's idea screen (21 Nov 2026): an idea staffed after config.ideaScreen.since must show
  // that people already pay at least minPaidPriceINRMonthly for this job and that buyers search for
  // it at least minSearchesMonthly times a month, each with a source link.
  const scr = config.ideaScreen;
  if (scr) for (const v of ventures) {
    if (v.stage === 'idea' || !v.stageSince || Date.parse(v.stageSince) < Date.parse(scr.since)) continue;
    if (v.stage === 'killed' && !v.screen) continue;
    const s = v.screen || {};
    const linked = (x) => x && typeof x.source === 'string' && /^https?:\/\//.test(x.source);
    if (!(s.paidPrice && s.paidPrice.inrMonthly >= scr.minPaidPriceINRMonthly && linked(s.paidPrice))) err('screen', `${v.id}: needs screen.paidPrice { inrMonthly >= ${scr.minPaidPriceINRMonthly}, product, source } from a paid tool's own price page`);
    if (!(s.searches && s.searches.monthly >= scr.minSearchesMonthly && linked(s.searches))) err('screen', `${v.id}: needs screen.searches { monthly >= ${scr.minSearchesMonthly}, terms, source }`);
  }

  // Approvals
  // Only approved ideas get code: a folder in ventures/ must belong to a venture that reached
  // building (approved case, sizing, CEO go and spec review), or one stopped later (parked).
  const vdir = path.join(dir, 'ventures');
  if (fs.existsSync(vdir)) for (const id of fs.readdirSync(vdir)) {
    if (!fs.statSync(path.join(vdir, id)).isDirectory()) continue;
    const v = ventures.find((x) => x.id === id);
    if (!v) err('approved-only', `ventures/${id}/ has code but no venture file`);
    else if (v.stage !== 'killed' && at(v.stage) < at('building') && !v.demandTest) err('approved-only', `ventures/${id}/ has code before the idea was approved for building (stage ${v.stage})`);
  }
  // WhatsApp outbox: plain messages to the owner, sent by the whatsapp workflow.
  const odir = path.join(dir, 'company', 'outbox');
  if (fs.existsSync(odir)) for (const f of fs.readdirSync(odir).filter((x) => x.endsWith('.json'))) {
    const o = JSON.parse(fs.readFileSync(path.join(odir, f), 'utf8'));
    const tag = `outbox ${f}`;
    if (!['live', 'text'].includes(o.kind)) err('outbox', `${tag}: kind must be live or text`);
    if (!['queued', 'sent', 'failed'].includes(o.status)) err('outbox', `${tag}: status must be queued, sent or failed`);
    if (o.kind === 'live' && !(o.product && /^https:\/\//.test(o.url || '') && o.plan)) err('outbox', `${tag}: a live message needs product, https url and plan`);
    if (o.kind === 'text' && !(o.text || '').trim()) err('outbox', `${tag}: a text message needs text`);
    if (/\d{10}/.test(JSON.stringify(o))) err('outbox', `${tag}: never put a phone number in the repo`);
  }
  const approvalIds = new Map();
  for (const a of approvals) {
    const tag = `approval ${a.id}`;
    if (!a.id || approvalIds.has(a.id)) err('approval', `${tag}: missing or duplicate id`);
    approvalIds.set(a.id, a);
    if (!config.approvalTypes.includes(a.type)) err('approval', `${tag}: unknown type ${a.type}`);
    if (!['pending', 'approved', 'rejected', 'withdrawn', 'decided', 'overturned'].includes(a.status)) err('approval', `${tag}: unknown status`);
    if (a.status === 'decided' || a.status === 'overturned') {
      const ad = config.autoDecide || { minOptions: 2 };
      const opts = Array.isArray(a.options) ? a.options : [];
      if (opts.length < ad.minOptions) err('decision', `${tag}: needs at least ${ad.minOptions} options analysed`);
      for (const o of opts) {
        if (!o.option || !(o.realism >= 1 && o.realism <= 5) || !(o.profitINR12m === null || Number.isFinite(o.profitINR12m)) || !Number.isFinite(o.costINR) || typeof o.reversible !== 'boolean' || !o.basis) err('decision', `${tag}: option "${o.option || '?'}" needs realism 1 to 5, profitINR12m (or null), costINR, reversible and basis`);
        if (Number.isFinite(o.costINR) && o.costINR > (ad.monthlySpendCapINR || 0) && o.realism > 1) err('decision', `${tag}: option "${o.option}" costs more than the spending cap, so its realism must be 1`);
      }
      const d = a.decision || {};
      const chosen = opts.find((o) => o.option === d.choice);
      if (!chosen) err('decision', `${tag}: the choice must be one of the options`);
      else {
        if (chosen.realism < 3) err('decision', `${tag}: the chosen option is not realistic enough (realism under 3)`);
        const val = (o) => (o.profitINR12m === null ? 0 : o.profitINR12m) - o.costINR;
        const better = opts.filter((o) => o.realism >= 3 && val(o) > val(chosen));
        if (better.length) err('decision', `${tag}: "${better[0].option}" is realistic and more profitable than the choice`);
      }
      if (d.decidedBy !== 'ceo' || !d.decidedAt || !(d.reason || '').trim()) err('decision', `${tag}: a decision needs decidedBy ceo, decidedAt and a reason`);
      if (!log.some((e) => e.agent === 'ceo' && e.kind === 'done' && /^Decided/.test(e.action || ''))) err('decision', `${tag}: the CEO must log the decision`);
      if (a.status === 'overturned' && !a.overturnedAt) err('decision', `${tag}: an overturned decision needs overturnedAt`);
    }
    if (a.status === 'withdrawn' && !(a.withdrawnReason || '').trim()) err('approval', `${tag}: a withdrawn decision needs a reason`);
    if (typeof a.ask !== 'string' || !a.ask.trim()) err('approval', `${tag}: missing ask`);
    if (a.status === 'pending') for (const f of ['title', 'why', 'youDo']) if (typeof a[f] !== 'string' || !a[f].trim()) err('approval', `${tag}: a pending decision needs a plain ${f} for the owner`);
    if (a.title && a.title.length > 70) err('approval', `${tag}: title must be 70 characters or fewer`);
    if ((a.status === 'approved' || a.status === 'rejected') && (a.decidedBy !== 'owner' || !a.decidedAt)) err('approval', `${tag}: only the owner can decide an approval`);
    if (a.carriedOut && (!a.carriedOut.at || !(a.carriedOut.result || '').trim())) err('approval', `${tag}: carriedOut needs at and a plain result`);
    if (a.choices && !(Array.isArray(a.choices.options) && a.choices.options.length > 1 && (a.choices.label || '').trim())) err('approval', `${tag}: choices needs a label and at least two options`);
    if (a.status === 'pending' && (a.decidedBy || a.decidedAt)) err('approval', `${tag}: pending approval cannot carry a decision`);
  }

  // Ledger
  const spentByApproval = new Map();
  for (const [i, l] of ledger.entries()) {
    const tag = `ledger row ${i + 1}`;
    if (!['revenue', 'cost'].includes(l.type)) { err('ledger', `${tag}: type must be revenue or cost`); continue; }
    if (typeof l.amountINR !== 'number' || !(l.amountINR > 0)) err('ledger', `${tag}: amountINR must be a positive number`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.date || '')) err('ledger', `${tag}: date must be YYYY-MM-DD`);
    if (typeof l.source !== 'string' || !l.source.trim()) err('ledger', `${tag}: every amount needs a source, never an estimate`);
    if (l.type === 'cost') {
      const a = approvalIds.get(l.approvalId);
      if (!a || a.status !== 'approved' || a.type !== 'money') err('ledger', `${tag}: cost has no owner-approved money request`);
      else spentByApproval.set(a.id, (spentByApproval.get(a.id) || 0) + l.amountINR);
    }
  }
  for (const [id, spent] of spentByApproval) {
    const cap = approvalIds.get(id).costINR;
    if (typeof cap !== 'number' || spent > cap) err('ledger', `approval ${id}: spent ${spent} against an approved ${cap}`);
  }

  // Activity and log
  const agents = knownAgents(brain);
  for (const [agent, a] of Object.entries(activity)) {
    if (!agents.has(agent)) err('activity', `unknown agent ${agent}`);
    if (!['working', 'done', 'blocked', 'idle'].includes(a.state)) err('activity', `agent ${agent}: unknown state ${a.state}`);
    if (!a.since) err('activity', `agent ${agent}: needs since`);
  }
  for (const entry of log) {
    if (!agents.has(entry.agent)) err('log', `log line by unknown agent ${entry.agent}`);
    if (!entry.at || !entry.action) err('log', `log line by ${entry.agent}: needs at and action`);
  }
  const logDir = path.join(dir, 'company', 'log');
  if (fs.existsSync(logDir)) {
    for (const f of fs.readdirSync(logDir).filter((x) => x.endsWith('.json'))) {
      const parts = f.replace(/\.json$/, '').split('.');
      if (parts.length !== 2) { err('log', `company/log/${f} must be named <agent>.<venture or company>.json`); continue; }
      const [agent, scope] = parts;
      if (!agents.has(agent)) err('log', `company/log/${f} belongs to unknown agent ${agent}`);
      const lines = JSON.parse(fs.readFileSync(path.join(logDir, f), 'utf8'));
      if (lines.some((e) => e.agent !== agent || (e.ventureId || 'company') !== scope)) err('log', `company/log/${f} holds lines for another agent or venture`);
    }
  }

  for (const file of textFiles(dir)) {
    if (DASH.test(fs.readFileSync(file, 'utf8'))) err('dash', `${path.relative(dir, file)}: contains an em or en dash, use a hyphen`);
  }
  return errors;
}

module.exports = { validate, leadId };

if (require.main === module) {
  const errors = validate(path.join(__dirname, '..'));
  if (errors.length) {
    for (const e of errors) console.error(`FAIL [${e.rule}] ${e.message}`);
    process.exit(1);
  }
  console.log('Company state is valid.');
}
