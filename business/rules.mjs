// Checks every piece of agent work must pass before it touches the records.

import { CRITERIA, KINDS } from './agents.mjs';

export function isHttpUrl(v) {
  if (typeof v !== 'string') return false;
  let u;
  try { u = new URL(v); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return false;
  return !/(^|\.)(example|test|invalid|localhost|local|internal)$|(^|\.)example\.(com|org|net|in)$/.test(h);
}

export function isDate(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const isEmail = (v) => typeof v === 'string' && /^[^\s@,;<>"'?&]+@[^\s@,;<>"'?&]+\.[a-z]{2,}$/i.test(v) && v.length < 200;

export function checkSchema(schema, value, path = 'result') {
  const errs = [];
  const bad = (m) => errs.push(`${path} ${m}`);
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return [`${path} must be an object`];
    for (const k of schema.required || []) if (value[k] === undefined || value[k] === null) errs.push(`${path}.${k} is missing`);
    for (const [k, v] of Object.entries(value)) {
      if (!schema.properties[k]) errs.push(`${path}.${k} is not part of this result`);
      else if (v !== undefined && v !== null) errs.push(...checkSchema(schema.properties[k], v, `${path}.${k}`));
    }
    return errs;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return [`${path} must be a list`];
    if (value.length < (schema.minItems || 0)) bad(`needs at least ${schema.minItems} items, got ${value.length}`);
    if (schema.maxItems && value.length > schema.maxItems) bad(`can have at most ${schema.maxItems} items, got ${value.length}`);
    value.slice(0, 60).forEach((v, i) => errs.push(...checkSchema(schema.items, v, `${path}[${i}]`)));
    return errs;
  }
  if (schema.type === 'integer') {
    if (!Number.isInteger(value)) return [`${path} must be a whole number`];
    if (value < schema.minimum || value > schema.maximum) bad(`must be from ${schema.minimum} to ${schema.maximum}`);
    return errs;
  }
  if (schema.type === 'boolean') return typeof value === 'boolean' ? [] : [`${path} must be true or false`];
  if (typeof value !== 'string') return [`${path} must be text`];
  if (schema.minLength && value.trim().length < schema.minLength) bad(`is too short`);
  if (schema.maxLength && value.length > schema.maxLength) bad(`is too long`);
  if (schema.enum && !schema.enum.includes(value)) bad(`must be one of ${schema.enum.join(', ')}`);
  if (schema.format === 'url' && !isHttpUrl(value)) bad(`must be a real web link`);
  if (schema.format === 'date' && !isDate(value)) bad(`must be a date like 2026-12-31`);
  return errs;
}

export const words = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;
export const slug = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
// Many small firms have only a page on one of these. There the page is what tells them apart.
const SHARED = /(^|\.)(facebook\.com|instagram\.com|linkedin\.com|indiamart\.com|justdial\.com|sites\.google\.com|linktr\.ee|wa\.me|youtube\.com|x\.com|twitter\.com)$/;
export function domainOf(site) {
  let u;
  try { u = new URL(/^https?:/.test(site) ? site : 'https://' + site); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '');
  if (!SHARED.test(host)) return host;
  const page = u.pathname.toLowerCase().replace(/^\/|\/$/g, '') + (u.searchParams.get('id') ? '?id=' + u.searchParams.get('id') : '');
  return page ? host + '/' + page : host;
}
export const plainName = (s) => String(s || '').toLowerCase().replace(/\b(private|pvt|limited|ltd|llp|inc|co|company|the|india)\b/g, '').replace(/[^a-z0-9]/g, '');

// Same inputs, same number, every time.
export function scoreOpportunity(scores) {
  let sum = 0;
  let weight = 0;
  for (const [k, [, w]] of Object.entries(CRITERIA)) { sum += (Number(scores[k]) || 0) * w; weight += w; }
  return Math.round((sum / (weight * 5)) * 1000) / 10;
}

export const rankProspect = ({ fit, ability_to_pay, reachability }) => Math.round(((fit * 45 + ability_to_pay * 25 + reachability * 30) / 5) * 10) / 10;

const HYPE = /\b(hope this (email|message|note) finds you|game.?chang|revolutioni[sz]|cutting.?edge|synerg|leverage|unlock (the|your)|supercharge|skyrocket|10x|guarantee[ds]?|act now|limited (time|spots?|slots?)|last chance|only \d+ (spots?|slots?)|in today's (fast|digital)|i was (very |really )?impressed|elevate your|seamless|our (many )?clients (see|get|love)|hurry)\b/i;
const STOP = new Set('about after again their there these those which while where would could should other every being because through between company business website page pages does have with from this that your they them been were what when will into only also more than then very just'.split(' '));
const keyWords = (t) => new Set((String(t || '').toLowerCase().match(/[a-z]{4,}/g) || []).filter((w) => !STOP.has(w)));

export function checkMessage(body, { company, facts, maxWords = 70, needsName = true }) {
  const errs = [];
  const n = words(body);
  if (n >= maxWords) errs.push(`has ${n} words, it must be under ${maxWords}`);
  if (/[\u2013\u2014]/.test(body)) errs.push('uses a long dash');
  if (/[[{<](first|name|company|your|insert)[^\]}>]*[\]}>]/i.test(body)) errs.push('has an unfilled placeholder');
  const hype = body.match(HYPE);
  if (hype) errs.push(`uses marketing language ("${hype[0]}")`);
  if (needsName) {
    const lower = body.toLowerCase();
    const main = (String(company || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !['the', 'pvt', 'ltd', 'private', 'limited', 'and'].includes(w));
    if (main.length && !main.some((w) => lower.includes(w))) errs.push('does not name the company');
    const mine = keyWords(body);
    if (facts && ![...keyWords(facts)].some((w) => mine.has(w))) errs.push('does not mention what was found about them');
  }
  return errs;
}

export function similar(a, b) {
  const x = keyWords(a), y = keyWords(b);
  if (!x.size || !y.size) return 0;
  let same = 0;
  for (const w of x) if (y.has(w)) same++;
  return same / (x.size + y.size - same);
}

export function checkTiers(t) {
  const errs = [];
  if (!(t.starter.price_inr < t.standard.price_inr && t.standard.price_inr < t.premium.price_inr)) errs.push('prices must rise from starter to standard to premium');
  if (!(t.starter.deliverables.length <= t.standard.deliverables.length && t.standard.deliverables.length <= t.premium.deliverables.length)) errs.push('a higher tier cannot include fewer deliverables');
  return errs;
}

// ctx carries what the check needs from the records: known slugs and domains, deals by id.
export function checkWork(kind, payload, ctx = {}) {
  const def = KINDS[kind];
  if (!def || !def.output) return [`${kind} does not take a submitted result`];
  const errs = checkSchema(def.output, payload);
  if (errs.length) return errs;
  if (kind === 'discover_opportunities') {
    const seen = new Set(ctx.slugs || []);
    payload.opportunities.forEach((o, i) => {
      const s = slug(o.name);
      if (seen.has(s)) errs.push(`opportunities[${i}] "${o.name}" was already researched`);
      seen.add(s);
      if (o.price_low_inr > o.price_high_inr) errs.push(`opportunities[${i}] has a low price above the high price`);
      if (!o.evidence.some((e) => e.kind === 'price')) errs.push(`opportunities[${i}] has no price evidence`);
      if (new Set(o.evidence.map((e) => e.url)).size < 2) errs.push(`opportunities[${i}] needs two different sources`);
    });
  }
  if (kind === 'create_offer') {
    errs.push(...checkTiers(payload.tiers));
    if (!payload.pricing_evidence.some((e) => e.kind === 'price')) errs.push('pricing_evidence needs a page that shows a price');
  }
  if (kind === 'research_prospects') {
    const seen = new Set(ctx.domains || []);
    const out = new Set(ctx.optedOut || []);
    const names = new Set(ctx.names || []);
    payload.prospects.forEach((p, i) => {
      const d = domainOf(p.website);
      if (out.has(d)) errs.push(`prospects[${i}] ${p.name} asked not to be contacted`);
      if (seen.has(d)) errs.push(`prospects[${i}] ${p.name} is already in the records`);
      else if (names.has(plainName(p.name))) errs.push(`prospects[${i}] ${p.name} has the same name as a company already in the records`);
      seen.add(d); names.add(plainName(p.name));
      if (p.channel && p.channel.type === 'email' && !isEmail(p.channel.value)) errs.push(`prospects[${i}] has an invalid email`);
      if (p.channel && ['contact_form', 'linkedin'].includes(p.channel.type) && !isHttpUrl(p.channel.value)) errs.push(`prospects[${i}] contact channel must be a link`);
    });
  }
  if (kind === 'draft_outreach') {
    const deals = ctx.deals || {};
    const wanted = new Set(ctx.wanted || Object.keys(deals));
    const seen = new Set();
    payload.drafts.forEach((d, i) => {
      const deal = deals[d.deal_id];
      if (!deal || !wanted.has(d.deal_id)) return errs.push(`drafts[${i}] is for a deal that was not asked for`);
      if (seen.has(d.deal_id)) errs.push(`drafts[${i}] repeats a deal`);
      seen.add(d.deal_id);
      const facts = `${deal.problem} ${deal.evidence}`;
      for (const f of ['email', 'linkedin', 'follow_up_4_days', 'follow_up_10_days']) {
        for (const e of checkMessage(d[f], { company: deal.company, facts, needsName: f === 'email' || f === 'linkedin' })) errs.push(`drafts[${i}].${f} ${e}`);
      }
      payload.drafts.slice(0, i).forEach((o, j) => { if (similar(o.email, d.email) > 0.8) errs.push(`drafts[${i}] is nearly the same as drafts[${j}]`); });
    });
    for (const id of wanted) if (!seen.has(id)) errs.push(`no draft for ${deals[id] ? deals[id].company : id}`);
  }
  return errs;
}

const REPLY_RULES = [
  ['opt_out', 0.95, /\b(unsubscribe|opt.?out|remove (me|us|my|our)\b|take (me|us) off|delete (my|our)\b|off (your|the|this) (mailing )?list|stop (sending|emailing|messaging|mailing|contacting|writing|spamming|this)|no (more|further) (emails?|messages?|mails?)|(leave|let) (me|us) alone|this is spam|report(ed|ing)? (you |this )?(as|for) spam|do not (contact|email|message)|don'?t (contact|email|message)|not to be contacted)\b/i],
  ['auto_reply', 0.9, /\b(out of (the )?office|auto.?reply|automatic reply|on (annual )?leave|will be back)\b/i],
  ['not_interested', 0.85, /\b(not interested|no,? thank|no thanks|not looking|already have (an? )?(agency|team|vendor|partner)|no requirement|not required|pass on this)\b/i],
  ['wrong_person', 0.8, /\b(wrong person|not the right person|no longer (work|with)|please (contact|reach out to|write to))\b/i],
  ['interested', 0.85, /\b(interested|let'?s (talk|connect|discuss)|schedule|call me|share (a |the |your )?(proposal|details|quote)|sounds (good|great)|send (me |us )?(a |the |your )?(proposal|details|quote)|happy to (talk|chat|discuss)|yes,? please)\b/i],
  ['question', 0.7, /\b(how much|price|pricing|cost|charges?|what (is|does|do)|how (does|do|would)|can you (explain|share)|portfolio|case stud)/i]
];
export function classifyReply(text) {
  for (const [label, confidence, re] of REPLY_RULES) if (re.test(text)) return { label, confidence };
  return { label: 'unclear', confidence: 0.3 };
}
