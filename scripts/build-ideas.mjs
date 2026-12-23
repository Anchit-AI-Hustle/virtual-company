#!/usr/bin/env node
// Builds a full page and a case study page inside HQ for every idea the company has looked at:
// every venture in company/ventures and every service niche in agency/state.json.
// Everything shown comes from those books and from cases/. Nothing is written for effect.
// Usage: node scripts/build-ideas.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { SITES, urlOf, hostOf } from '../sites/registry.mjs';
import { esc, testLabel } from './build-sites.mjs';
import { markdown } from './markdown.mjs';
const require = createRequire(import.meta.url);
const { loadBrain } = require('./brain.js');
const { computeSizing, loadSizing } = require('./sizing.js');

const STAGE = { idea: 'Waiting', validating: 'Checking demand', validated: 'Demand proven', testing: 'In a 14 day test', spec: 'Spec written', building: 'Building', qa: 'In testing', live: 'Live', scaling: 'Scaling', killed: 'Stopped' };
const SCORE = { demand: 'Demand', speedToRevenue: 'Speed to revenue', buildEffort: 'Ease of building', distribution: 'Reaching buyers', pain: 'Pain', willingnessToPay: 'Willingness to pay', marketSize: 'Market size', competitionGap: 'Gap in the market', recurringRevenue: 'Recurring revenue', buyerUrgency: 'Buyer urgency', abilityToPay: 'Ability to pay', repeatNeed: 'Repeat need', proofOfDemand: 'Proof of demand', deliveryRepeatability: 'Easy to repeat', searchReach: 'Finding buyers', deliveryRisk: 'Low delivery risk' };
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');
const inr = (n) => 'Rs ' + Math.round(n).toLocaleString('en-IN');
const dot = (s) => String(s || '').trim().replace(/([^.!?])$/, '$1.');
const isUrl = (u) => /^https?:\/\/[^\s"<>]+$/.test(u || '');
const site = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return u; } };
const link = (u, text) => (isUrl(u) ? `<a href="${esc(u)}" rel="noopener nofollow">${esc(text || site(u))}</a>` : esc(text || u));
// Plain text from the books, with any web address turned into a link.
const linked = (s) => esc(dot(s)).replace(/https?:\/\/[^\s<>()]*[^\s<>().,;:]/g, (u) => `<a href="${u}" rel="noopener nofollow">${esc(site(u.replace(/&amp;/g, '&')))}</a>`);
const scores = (s, max) => `<table class="scores"><tbody>${Object.entries(s).filter(([k, v]) => SCORE[k] && Number.isFinite(v)).map(([k, v]) => `<tr><th scope="row">${SCORE[k]}</th><td><meter min="0" max="5" value="${v}">${v} of 5</meter></td><td>${v} of 5</td></tr>`).join('')}</tbody></table>${max ? `<p class="sum">${max}</p>` : ''}`;
const section = (title, body) => (body ? `<section><h2>${esc(title)}</h2>${body}</section>` : '');

export function ideaList(root) {
  const { config, ventures, log, team } = loadBrain(root);
  const agency = JSON.parse(fs.readFileSync(path.join(root, 'agency/state.json'), 'utf8'));
  const names = Object.fromEntries(team.map((t) => [t.id, `${t.name}, ${t.title}`]));
  const out = ventures.map((v) => {
    const file = path.join(root, 'cases', v.id + '.md');
    let sizing = null;
    try { const p = (v.sizing && v.sizing.path) || (fs.existsSync(path.join(root, 'cases', v.id + '.sizing.json')) ? `cases/${v.id}.sizing.json` : null); if (p) sizing = computeSizing(loadSizing(root, p)); } catch (e) { sizing = null; }
    return {
      id: v.id, title: v.title, kind: 'product', venture: v, line: dot(v.oneLiner), sizing,
      status: v.stage === 'validated' && v.demandTest ? 'Test ready' : STAGE[v.stage], on: v.stage !== 'killed',
      case: fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null, bar: config.businessCase.minTotal,
      trail: log.filter((e) => e.ventureId === v.id).sort((a, b) => a.at.localeCompare(b.at)).map((e) => ({ at: e.at, who: names[e.agent] || (v.lead && e.agent === 'lead-' + v.id ? v.lead.name + ', venture lead' : e.agent), action: e.action }))
    };
  });
  for (const n of agency.market.niches) out.push({ id: n.id, title: n.id === agency.offer.nicheId ? agency.offer.name : n.name, kind: 'service', niche: n, offer: n.id === agency.offer.nicheId ? agency.offer : null, prospects: n.id === agency.offer.nicheId ? agency.prospects.length : 0, line: n.id === agency.offer.nicheId ? dot(agency.offer.promise) : `A monthly service, one of ${agency.market.niches.length} compared on ${day(agency.market.researchedAt)}.`, status: n.decision === 'selected' ? 'Chosen' : 'Not chosen', on: n.decision === 'selected', at: agency.market.researchedAt, rivals: agency.market.niches });
  return out.map((i) => ({ ...i, site: SITES.find((s) => s.ideaId === i.id) || null }))
    .sort((a, b) => (b.site ? 1 : 0) - (a.site ? 1 : 0) || (b.on ? 1 : 0) - (a.on ? 1 : 0) || total(b) - total(a) || a.title.localeCompare(b.title));
}
const total = (i) => (i.niche ? i.niche.total / 35 : i.venture.case && i.venture.case.total ? i.venture.case.total / 35 : ((i.venture.score || {}).total || 0) / 40);
const scoreText = (i) => (i.niche ? `${i.niche.total} of 35` : i.venture.case && i.venture.case.total ? `${i.venture.case.total} of 35` : `${i.venture.score.total} of 20`);

function shell(title, body, crumbs) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>${esc(title)} | Venture HQ</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%2314213D'/%3E%3Cpath d='M8 21l5-9 4 6 3-4 4 7' fill='none' stroke='%23F2A900' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500;12..96,700&amp;family=Instrument+Sans:wght@400;500;600&amp;display=swap">
<link rel="stylesheet" href="/ideas/ideas.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top"><a class="brand" href="/">Venture HQ</a><nav aria-label="Where you are"><ol>${crumbs.map(([t, u]) => `<li>${u ? `<a href="${u}">${esc(t)}</a>` : `<span aria-current="page">${esc(t)}</span>`}</li>`).join('')}</ol></nav></header>
<main id="main">
${body}
</main>
</body>
</html>
`;
}

const head = (i, title, line) => `<header class="head"><p class="pill ${i.on ? 'on' : ''}">${esc(i.status)}</p><h1>${esc(title)}</h1><p class="line">${line}</p></header>`;
const siteBox = (i) => {
  if (!i.site) return '';
  const others = SITES.filter((s) => s !== i.site);
  return `<aside class="site"><h2>${i.site.kind === 'test' ? testLabel(i.venture) : 'The service'}</h2><p>${esc(i.site.blurb)}</p><p><a class="button" href="${urlOf(i.site)}">Open ${hostOf(i.site)}</a></p><p class="quiet">Linked from it: ${others.map((s) => `<a href="/ideas/${s.ideaId}/">${esc(s.name)}</a>`).join(' and ')}</p></aside>`;
};

function reopened(v) {
  const t = v.demandTest; if (!t) return '';
  return `<p>${linked(t.why)}</p><p>${t.startedOn ? `The test started on ${day(t.startedOn)} and ends on ${day(t.endsOn)}.` : 'The 14 days start when the site is online and has passed its live checks.'} It survives if ${t.surviveIf}.</p>`;
}
const stopped = (v) => (v.killReason ? linked(v.killReason) : v.stoppedBefore ? linked(v.stoppedBefore.reason) : '');

function productPage(i) {
  const v = i.venture, s = v.screen || {}, c = v.case || {};
  const facts = [['Who it is for', dot(v.customer)], ['How it would earn', dot(v.revenueModel)], ['Led by', v.lead ? `${v.lead.name}, venture lead` : ''], ['First considered', day(v.createdAt)], [v.stage === 'killed' ? 'Stopped' : 'Last changed', day(v.updatedAt)]].filter((f) => f[1]);
  return `<article>${head(i, v.title, esc(i.line))}${siteBox(i)}
${section(v.stage === 'killed' ? 'Why it stopped' : 'Why it is being tested', v.stage === 'killed' ? `<p>${stopped(v)}</p>` : reopened(v))}
${v.stoppedBefore ? section('Why it was stopped before', `<p>${stopped(v)}</p>`) : ''}
${section('The idea', `<dl class="facts">${facts.map(([k, t]) => `<div><dt>${k}</dt><dd>${esc(t)}</dd></div>`).join('')}</dl>`)}
${section('How it scored', `<div class="cols"><div><h3>First look</h3>${scores(v.score, `${v.score.total} of 20 in total`)}</div>${c.scores ? `<div><h3>Business case</h3>${scores(c.scores, `${c.total} of 35 in total. It needs ${i.bar} to be built.`)}</div>` : ''}</div>`)}
${s.paidPrice || s.searches ? section('What people pay and search for', `<dl class="facts">${s.paidPrice ? `<div><dt>Already paid for</dt><dd>${esc(dot(s.paidPrice.product))} ${link(s.paidPrice.source)}</dd></div>` : ''}${s.searches ? `<div><dt>Buyer searches a month</dt><dd>${s.searches.monthly.toLocaleString('en-IN')} ${link(s.searches.source)}</dd></div>` : ''}${s.freeGap ? `<div><dt>What free options lack</dt><dd>${linked(s.freeGap)}</dd></div>` : ''}</dl>`) : ''}
${evidence('Evidence for it', v.evidence)}${evidence('Evidence against it', v.evidenceAgainst)}
${i.sizing && Number.isFinite(i.sizing.expectedINR) ? section('How big it could be', `<p>About ${i.sizing.payingUsers.toLocaleString('en-IN')} people a year might pay if it works, earning ${inr(i.sizing.likelyINR)}. With about ${i.sizing.likelihoodPct} chances in 100 of working, the realistic estimate is ${inr(i.sizing.expectedINR)} a year. This is a forecast, not income.</p>`) : ''}
${studyLink(i)}${trail(i)}</article>`;
}
function evidence(title, list) {
  if (!Array.isArray(list) || !list.length) return '';
  return section(title, `<ul class="evidence">${list.map((e) => (typeof e === 'string' ? `<li>${linked(e)}</li>` : `<li>${linked(e.claim)} ${e.url ? `<span>${link(e.url)}${e.foundAt ? `, read ${day(e.foundAt)}` : ''}</span>` : ''}</li>`)).join('')}</ul>`);
}
const studyLink = (i) => `<p class="next"><a class="button" href="/ideas/${i.id}/case-study/">Read the case study</a></p>`;
const trail = (i) => (i.trail && i.trail.length ? section('Who did what', `<ol class="trail">${i.trail.map((e) => `<li><time datetime="${esc(e.at)}">${day(e.at)}</time><p>${linked(e.action)}</p><p class="quiet">${esc(e.who)}</p></li>`).join('')}</ol>`) : '');

function servicePage(i) {
  const n = i.niche, o = i.offer;
  const ul = (a) => `<ul>${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  return `<article>${head(i, i.title, esc(i.line))}${siteBox(i)}
${o ? section('The offer', `<p class="price">${inr(o.proposedPrice.amountINR)} a month for one site</p><dl class="facts"><div><dt>Who it is for</dt><dd>${esc(o.buyer)}</dd></div><div><dt>The problem</dt><dd>${esc(o.problem)}</dd></div><div><dt>Rhythm</dt><dd>${esc(dot(o.cadence))}</dd></div><div><dt>Most we can take on</dt><dd>${esc(o.capacity)}</dd></div></dl><div class="cols"><div><h3>Included</h3>${ul(o.deliverables)}</div><div><h3>Not included</h3>${ul(o.exclusions)}</div></div>`) : section('Why it was not chosen', `<p>${linked(n.disconfirming)}</p>`)}
${section('How it scored', scores(n.scores, `${n.total} of 35 in total`))}
${section('Evidence for it', `<p>${linked(n.evidence)}</p>`)}
${o ? section('Evidence against it', `<p>${linked(n.disconfirming)}</p>`) + section('What others charge', `<ul class="evidence">${o.competitorPrices.map((c) => `<li>${esc(c.name)}: ${esc(c.price)} <span>${link(c.sourceUrl)}</span></li>`).join('')}</ul><p>${esc(o.proposedPrice.rationale)}</p>`) : ''}
${o ? '' : section('Against the service we chose', against(i))}
${section('Sources opened', `<ul class="evidence">${n.sources.map((u) => `<li>${link(u)}</li>`).join('')}</ul>`)}
${studyLink(i)}</article>`;
}

// Point by point against the chosen service, from the same scores.
function against(i) {
  const n = i.niche, w = i.rivals.find((r) => r.decision === 'selected');
  if (!w) return '';
  const list = (better) => Object.keys(n.scores).filter((k) => (better ? n.scores[k] > w.scores[k] : n.scores[k] < w.scores[k])).map((k) => `${SCORE[k].toLowerCase()} (${n.scores[k]} against ${w.scores[k]})`);
  const ahead = list(true), behind = list(false);
  return `<p>We chose <a href="/ideas/${w.id}/">${esc(w.name)}</a>, which scored ${w.total} of 35.</p><p>This service was behind on ${behind.join(', ') || 'nothing'}. It was ahead on ${ahead.join(', ') || 'nothing'}.</p><p>Only one service is started at a time. This one can be looked at again if the first does not find buyers.</p>`;
}

function studyPage(i) {
  const top = `<article class="study">${head(i, 'Case study: ' + i.title, 'What was checked, what it showed and what was decided. This is an account of our own work, not of a customer.')}`;
  const back = `<p class="next"><a class="button" href="/ideas/${i.id}/">Back to the idea</a></p></article>`;
  if (i.case) return `${top}${i.venture.stoppedBefore ? section('Since this was written', reopened(i.venture)) : ''}<div class="doc">${markdown(i.case.replace(/^# .*\n/, ''))}</div>${back}`;
  if (i.niche) return top + serviceStudy(i) + back;
  const v = i.venture, ev = v.evidence || [], against = v.evidenceAgainst || [], s = v.score;
  const parts = Object.entries(s).filter(([k]) => SCORE[k]).sort((a, b) => a[1] - b[1]), low = parts[0], high = parts[parts.length - 1];
  const first = i.trail[0], last = i.trail[i.trail.length - 1];
  return `${top}
${section('The question', `<p>Would ${esc(v.customer.replace(/[.]$/, ''))} pay for this: ${esc(i.line.charAt(0).toLowerCase() + i.line.slice(1))}</p><p>The way it would earn: ${esc(dot(v.revenueModel))}</p>`)}
${section('What we did', `<p>The idea scored ${s.total} of 20 at first look. Its strongest point was ${SCORE[high[0]].toLowerCase()} (${high[1]} of 5) and its weakest was ${SCORE[low[0]].toLowerCase()} (${low[1]} of 5).${first ? ` Work ran from ${day(first.at)} to ${day(last.at)}, in ${i.trail.length} recorded ${i.trail.length === 1 ? 'step' : 'steps'}.` : ''}</p><p>It was stopped before a full business case was written, so there is no score out of 35 and no revenue forecast.</p>`)}
${section('What spoke for it', ev.length ? `<p>${ev.length} ${ev.length === 1 ? 'piece' : 'pieces'} of evidence with a source ${ev.length === 1 ? 'was' : 'were'} found.</p><ul class="evidence">${ev.map((e) => `<li>${linked(e.claim)} <span>${link(e.url)}</span></li>`).join('')}</ul>` : '<p>No sourced evidence of paying demand was recorded before it stopped.</p>')}
${against.length ? section('What spoke against it', `<ul class="evidence">${against.map((e) => `<li>${linked(typeof e === 'string' ? e : e.claim)}${e.url ? ` <span>${link(e.url)}</span>` : ''}</li>`).join('')}</ul>`) : ''}
${section('What was decided', `<p>${stopped(v)}</p>`)}
${section('Step by step', i.trail.length ? `<ol class="trail">${i.trail.map((e) => `<li><time datetime="${esc(e.at)}">${day(e.at)}</time><p>${linked(e.action)}</p><p class="quiet">${esc(e.who)}</p></li>`).join('')}</ol>` : '<p>No steps were logged for this idea.</p>')}${back}`;
}
function serviceStudy(i) {
  const n = i.niche, o = i.offer, ranked = i.rivals.slice().sort((a, b) => b.total - a.total), rank = ranked.findIndex((r) => r.id === n.id) + 1, winner = ranked.find((r) => r.decision === 'selected');
  const parts = Object.entries(n.scores).sort((a, b) => a[1] - b[1]);
  const names = (list) => list.map(([k]) => SCORE[k].toLowerCase()).join(', ');
  const weak = parts.filter((p) => p[1] === parts[0][1]), strong = parts.filter((p) => p[1] === parts[parts.length - 1][1]);
  return `${section('The question', `<p>Which monthly service could one person, helped by AI agents, sell without spending money first? ${ranked.length} services were compared on ${day(i.at)}. This one came ${rank === 1 ? 'first' : `number ${rank}`} with ${n.total} of 35.</p>`)}
${section('What the evidence showed', `<p>${linked(n.evidence)}</p><p>Strongest: ${names(strong)} (${strong[0][1]} of 5). Weakest: ${names(weak)} (${weak[0][1]} of 5).</p>`)}
${section('What spoke against it', `<p>${linked(n.disconfirming)}</p>`)}
${o ? section('What was decided', `<p>It was chosen, as one plan with one price. ${esc(o.proposedPrice.rationale)}</p><p>Anchit approved the price of ${inr(o.proposedPrice.amountINR)} a month on 22 Dec 2026, and email as the way to reach prospects. Each message still needs approval before it is sent.</p>`)
    + section('Where it stands', `<p>${i.prospects} businesses have been researched from public pages. No customer has bought it yet and it has earned nothing. ${esc(o.proof)}</p><p>${esc(o.capacity)}</p>`)
    : section('What was decided', `<p>Not chosen. ${esc(winner.name)} scored ${winner.total} of 35, ${winner.total - n.total} more, and only one service is started at a time. This one can be looked at again if the first does not find buyers.</p>`)}
${section('All services compared', `<div class="scroll" tabindex="0" role="region" aria-label="All services compared"><table><thead><tr><th>Service</th><th>Score of 35</th><th>Decision</th></tr></thead><tbody>${ranked.map((r) => `<tr${r.id === n.id ? ' class="this"' : ''}><td><a href="/ideas/${r.id}/">${esc(r.name)}</a></td><td>${r.total}</td><td>${r.decision === 'selected' ? 'Chosen' : 'Not chosen'}</td></tr>`).join('')}</tbody></table></div>`)}
${section('Sources opened', `<ul class="evidence">${n.sources.map((u) => `<li>${link(u)}</li>`).join('')}</ul>`)}`;
}

function indexPage(list) {
  const card = (i) => `<li class="card${i.on ? ' on' : ''}"><h3><a href="/ideas/${i.id}/">${esc(i.title)}</a></h3><p>${esc(i.line)}</p><p class="meta"><span class="pill ${i.on ? 'on' : ''}">${esc(i.status)}</span><span>${scoreText(i)}</span><a href="/ideas/${i.id}/case-study/">Case study</a>${i.site ? `<a href="${urlOf(i.site)}">${hostOf(i.site)}</a>` : ''}</p></li>`;
  const group = (id, title, note, items) => (items.length ? `<section id="${id}"><h2>${title} <span class="n">${items.length}</span></h2><p class="quiet">${note}</p><ul class="cards">${items.map(card).join('')}</ul></section>` : '');
  const chosen = list.filter((i) => i.site), rest = list.filter((i) => !i.site);
  return `<header class="head"><h1>Every idea, and what happened to it</h1><p class="line">${list.length} ideas looked at so far. Each has its own page and case study.</p></header>
${group('chosen', 'With a site of their own', 'These cost nothing to start and have a direct way to earn, or an approved test to find out.', chosen)}
${group('active', 'Being worked on', 'Moving through the company now.', rest.filter((i) => i.on))}
${group('products', 'Stopped products', 'Stopped before launch, best score first.', rest.filter((i) => !i.on && i.kind === 'product'))}
${group('services', 'Services not chosen', 'Compared with the WordPress Care Plan, best score first.', rest.filter((i) => !i.on && i.kind === 'service'))}`;
}

export function buildIdeas(root, out) {
  const list = ideaList(root);
  fs.rmSync(out, { recursive: true, force: true });
  const put = (p, html) => { fs.mkdirSync(path.join(out, p), { recursive: true }); fs.writeFileSync(path.join(out, p, 'index.html'), html.replace(/\n{2,}/g, '\n')); };
  put('', shell('Ideas', indexPage(list), [['Ideas', null]]));
  for (const i of list) {
    put(i.id, shell(i.title, i.kind === 'product' ? productPage(i) : servicePage(i), [['Ideas', '/ideas/'], [i.title, null]]));
    put(i.id + '/case-study', shell('Case study: ' + i.title, studyPage(i), [['Ideas', '/ideas/'], [i.title, `/ideas/${i.id}/`], ['Case study', null]]));
  }
  fs.copyFileSync(path.join(root, 'hq/ideas.css'), path.join(out, 'ideas.css'));
  return list.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  console.log('Built pages for ' + buildIdeas(root, path.join(root, 'hq/public/ideas')) + ' ideas');
}
