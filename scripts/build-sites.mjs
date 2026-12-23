#!/usr/bin/env node
// Builds the product sites into hq/public/_sites/<id>/, where sites/router.mjs serves them.
// A page is an HTML fragment whose first line is a comment holding its title and description.
// The output is committed: Cloudflare uploads the repo as it is and runs no build of ours.
// Usage: node scripts/build-sites.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITES, HQ_HOST, urlOf, hostOf } from '../sites/registry.mjs';

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const rupees = (n) => 'Rs ' + n.toLocaleString('en-IN');
const longDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// What the 14 day test label says. The dates are known only once the test is really online.
export function testLabel(venture) {
  const t = venture.demandTest || {};
  return t.endsOn ? `Free 14 day test, until ${longDate(t.endsOn)}` : 'Free 14 day test';
}

function form(site) {
  const f = site.form;
  const field = (name, label, type, extra) => `<p class="field"><label for="f-${name}">${label}</label>${type === 'textarea' ? `<textarea id="f-${name}" name="${name}" rows="4" maxlength="2000" ${extra}></textarea>` : `<input id="f-${name}" name="${name}" type="${type}" ${extra}>`}<span class="error" id="e-${name}" hidden></span></p>`;
  return `<form class="enquiry" data-enquiry novalidate>
${field('name', 'Your name', 'text', 'autocomplete="name" maxlength="100" required')}
${field('email', 'Email', 'email', 'autocomplete="email" maxlength="200" required')}
${f.phone ? field('phone', 'Phone or WhatsApp (optional)', 'tel', 'autocomplete="tel" maxlength="40"') : ''}
${f.website ? field('website', 'Website address', 'text', 'inputmode="url" autocomplete="url" maxlength="300"') : ''}
${field('message', f.message, 'textarea', '')}
<p class="trap" aria-hidden="true"><label for="f-company_url">Leave this empty</label><input id="f-company_url" name="company_url" tabindex="-1" autocomplete="off"></p>
<p class="field consent"><input id="f-consent" name="consent" type="checkbox" required><label for="f-consent">Store these details so you can reply to me. <a href="/privacy/">What we keep</a></label><span class="error" id="e-consent" hidden></span></p>
<p><button class="primary" type="submit">${f.button}</button></p>
<p class="result" role="status" tabindex="-1" hidden></p>
<noscript><p>This form needs JavaScript to send.</p></noscript>
</form>`;
}

function privacy(site) {
  const stays = site.kind === 'test' ? `<h2>What stays on your device</h2>
<p>Everything you type into the ${esc(site.name)}, including ${site.keeps}, is saved in this browser only. It is never sent to us. Clearing your browser data deletes it, so save a PDF of anything you need to keep.</p>` : `<h2>The website check</h2>
<p>When you check a website address, our server opens that public homepage once and reads the WordPress version it declares. We do not store the address.</p>`;
  return `<!--${JSON.stringify({ title: 'Privacy, ' + site.name, description: `What ${site.name} keeps about you, why, and how to have it deleted.` })}-->
<article class="prose">
<h1>What we keep about you</h1>
<p>${esc(site.name)} is run by Anchit Tandon from India, with AI agents doing much of the day to day work.</p>
${stays}
<h2>If you send us a message</h2>
<p>We store your name, email, ${site.form.phone ? 'phone, website address, ' : ''}message and the time you agreed, so we can reply. We do not sell it, share it for advertising or add you to a mailing list. It is stored on Cloudflare, which hosts this site.</p>
<p>We keep it until you ask us to delete it. A message our system cannot read is set aside and deleted after 90 days.</p>
<h2>Counting visits</h2>
<p>We count how many times each page is opened, roughly where the visit came from (for example Google) and a few actions such as saving a PDF. These are daily totals. There are no cookies, no visitor profiles, and your IP address is not saved with them.</p>
<h2>Seeing or deleting your details</h2>
<p>Send a message through <a href="/#contact">the form</a> with the reference you were given and say what you want: a copy, a correction or deletion. When we delete your details they leave our records, and they leave our backups 30 days later.${site.kind === 'service' ? ' If you became a client, we keep the proposal, invoice and payment records, because the accounts need them.' : ''} If you asked us never to contact you, we keep your record so that we can respect it.</p>
</article>`;
}

function shell(site, page, meta, body, ctx) {
  const url = urlOf(site) + page;
  const others = SITES.filter((s) => s !== site);
  const ld = page === '' ? `<script type="application/ld+json">${JSON.stringify(site.kind === 'service'
    ? { '@context': 'https://schema.org', '@type': 'Service', name: site.name, url, areaServed: 'IN', description: site.description, offers: { '@type': 'Offer', price: String(ctx.price), priceCurrency: 'INR' } }
    : { '@context': 'https://schema.org', '@type': 'WebApplication', name: site.name, url, applicationCategory: 'BusinessApplication', operatingSystem: 'Any', description: site.description, offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR' } }).replace(/</g, '\\u003c')}</script>` : '';
  return `<!DOCTYPE html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(meta.title)}</title>
<meta name="description" content="${esc(meta.description)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(meta.title)}">
<meta property="og:description" content="${esc(meta.description)}">
<meta property="og:url" content="${url}">
<meta property="og:type" content="website">
<meta name="theme-color" content="${site.theme}">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/base.css">
<link rel="stylesheet" href="/style.css">
${ld}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="bar"><a class="name" href="/">${esc(site.name)}</a>${ctx.label ? `<span class="label">${esc(ctx.label)}</span>` : ''}<a class="ask" href="/#contact">${site.form.link}</a></header>
<main id="main">
${body}
</main>
<footer class="foot">
<p>${esc(site.name)} is run by Anchit Tandon, with AI agents doing much of the work.${ctx.label ? ' It is a test: we are finding out whether enough people want it.' : ''}</p>
<nav aria-label="More">${site.pages.includes('terms/') ? '<a href="/terms/">Terms</a><a href="/refunds/">Cancellation and refunds</a><a href="/#contact">Contact</a>' : ''}<a href="/privacy/">Privacy</a><a href="https://${HQ_HOST}/ideas/${site.ideaId}/">How this idea was chosen</a></nav>
<h2>Also from us</h2>
<ul>${others.map((o) => `<li><a href="${urlOf(o)}">${esc(o.name)}</a><span>${esc(o.blurb)}</span></li>`).join('')}</ul>
</footer>
<script src="/site.js" defer></script>
${fs.existsSync(path.join(ctx.root, site.dir, 'app.js')) && page === '' ? '<script src="/app.js" defer></script>' : ''}
</body>
</html>
`;
}

// When each test may be online, copied from the venture files so the Worker can close it on time.
export function testWindows(root) {
  const out = {};
  for (const s of SITES.filter((x) => x.kind === 'test')) {
    const v = JSON.parse(fs.readFileSync(path.join(root, 'company/ventures', s.id + '.json'), 'utf8')), t = v.demandTest || {};
    const open = v.stage === 'testing' || v.stage === 'validated'; // once built for real, or stopped, the test rules no longer apply
    if (open || v.stage === 'killed') out[s.id] = open ? { startedOn: t.startedOn || null, endsOn: t.endsOn || null, launchBy: t.launchBy || null } : { startedOn: null, endsOn: null, launchBy: v.updatedAt };
  }
  return `// Written by scripts/build-sites.mjs from company/ventures. Do not edit.\nexport const WINDOWS = ${JSON.stringify(out, null, 2)};\n`;
}

export function buildSites(root, out) {
  const offer = JSON.parse(fs.readFileSync(path.join(root, 'agency/state.json'), 'utf8')).offer;
  if (offer.status !== 'approved') throw new Error('The WordPress plan page needs an offer and price the owner approved.');
  const list = (items) => '<ul>' + items.map((i) => `<li>${esc(i)}</li>`).join('') + '</ul>';
  fs.rmSync(out, { recursive: true, force: true });
  for (const site of SITES) {
    const dir = path.join(root, site.dir), dest = path.join(out, site.id);
    fs.mkdirSync(path.join(dest, 'fonts'), { recursive: true });
    const vf = path.join(root, 'company/ventures', site.id + '.json');
    const venture = fs.existsSync(vf) ? JSON.parse(fs.readFileSync(vf, 'utf8')) : null;
    const ctx = { root, label: site.kind === 'test' ? testLabel(venture) : '', price: offer.proposedPrice.amountINR };
    const fill = { form: form(site), label: esc(ctx.label), price: rupees(ctx.price), deliverables: list(offer.deliverables), exclusions: list(offer.exclusions) };
    const write = (page, source) => {
      const [first, ...rest] = source.split('\n');
      const meta = JSON.parse(first.replace(/^<!--|-->$/g, ''));
      const body = rest.join('\n').replace(/\{\{(\w+)\}\}/g, (m, k) => { if (!(k in fill)) throw new Error(`${site.id}: unknown {{${k}}}`); return fill[k]; });
      fs.mkdirSync(path.join(dest, page), { recursive: true });
      fs.writeFileSync(path.join(dest, page, 'index.html'), shell(site, page, meta, body.trim(), ctx).replace(/\n{2,}/g, '\n'));
    };
    for (const page of site.pages) write(page, page === 'privacy/' ? privacy(site) : fs.readFileSync(path.join(dir, page, 'index.html'), 'utf8'));
    fs.writeFileSync(path.join(dest, '404.html'), shell(site, '', { title: 'Page not found, ' + site.name, description: 'This page does not exist.' }, '<article class="prose"><h1>This page does not exist</h1><p>The address may be mistyped, or the page has moved. <a href="/">Go to the start page</a>.</p></article>', ctx).replace(/<link rel="canonical"[^>]*>\n/, '<meta name="robots" content="noindex">\n').replace(/<script type="application\/ld\+json">.*?<\/script>\n/, '').replace(/\n<script src="\/app\.js" defer><\/script>/, '').replace(/\n{2,}/g, '\n'));
    for (const f of ['style.css', 'app.js', 'icon.svg']) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(dest, f));
    for (const f of ['base.css', 'site.js']) fs.copyFileSync(path.join(root, 'sites/_shared', f), path.join(dest, f));
    for (const f of site.fonts) fs.copyFileSync(path.join(root, 'sites/_shared/fonts', f), path.join(dest, 'fonts', f));
    fs.writeFileSync(path.join(dest, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${urlOf(site)}sitemap.xml\n`);
    fs.writeFileSync(path.join(dest, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${site.pages.map((p) => `<url><loc>${urlOf(site)}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
  }
  return SITES.map(hostOf);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  fs.writeFileSync(path.join(root, 'sites/windows.mjs'), testWindows(root));
  console.log('Built ' + buildSites(root, path.join(root, 'hq/public/_sites')).join(', '));
}
