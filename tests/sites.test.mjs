// Acceptance tests for the product sites and the native idea pages. Written before the build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SITES, HQ_HOST, urlOf, hostOf, siteForHost } from '../sites/registry.mjs';
import { publicUrl, readHomepage, compareVersions, readEnquiry, sourceOf, testOver } from '../sites/router.mjs';
import { WINDOWS } from '../sites/windows.mjs';
import { buildSites, testWindows } from '../scripts/build-sites.mjs';
import { buildIdeas, ideaList } from '../scripts/build-ideas.mjs';
import worker from '../worker.js';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const PUB = path.join(root, 'hq/public');

// The static host, close to Cloudflare's: folders serve index.html, anything missing is a 404.
const ASSETS = { async fetch(req) {
  const p = decodeURIComponent(new URL(req.url).pathname);
  let f = path.join(PUB, p);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) {
    if (!p.endsWith('/')) return new Response(null, { status: 307, headers: { location: p + '/' } });
    f = path.join(f, 'index.html');
  }
  if (!fs.existsSync(f)) return new Response('Not found', { status: 404 });
  return new Response(fs.readFileSync(f), { headers: { 'content-type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : 'text/plain' } });
} };
function kv() { const m = new Map(); return { m, put: async (k, v) => void m.set(k, v), get: async (k) => m.get(k) ?? null, delete: async (k) => void m.delete(k) }; }
const call = (url, init, env = {}) => worker.fetch(new Request(url, init), { ASSETS, ANSWERS: kv(), ...env }, { waitUntil() {} });
const post = (site, body, env, origin) => call(urlOf(site) + 'api/enquiry', { method: 'POST', headers: { origin: origin || 'https://' + hostOf(site), 'content-type': 'application/json' }, body: JSON.stringify(body) }, env);
const good = { name: 'Test Person', email: 'person@example.com', message: 'Hello', consent: true };
const [care, order, tech] = SITES;

test('each product answers on its own subdomain and HQ stays HQ', async () => {
  for (const s of SITES) {
    const r = await call(urlOf(s));
    assert.equal(r.status, 200);
    assert.match(await r.text(), new RegExp('<title>[^<]*' + s.name));
    assert.ok(r.headers.get('content-security-policy'));
  }
  assert.match(await (await call('https://' + HQ_HOST + '/')).text(), /<title>Venture HQ/);
  assert.equal(siteForHost('hq.anchit-tandon.com'), null);
  assert.equal(siteForHost('evil-wp-care.anchit-tandon.com'), null);
});

test('product folders are not served from HQ, and a missing page is a real 404', async () => {
  assert.equal((await call('https://' + HQ_HOST + '/_sites/wp-care/')).status, 404);
  assert.equal((await call(urlOf(care) + 'nope/')).status, 404);
  assert.equal((await call(urlOf(care) + 'answers/issue-1.json')).status, 404);
  assert.equal((await call(urlOf(care) + 'api/biz/me')).status, 404);
  assert.equal((await call(urlOf(care) + 'data.json')).status, 404);
});

test('an enquiry is stored privately and gets a reference', async () => {
  const env = { ANSWERS: kv() };
  const r = await post(care, good, env), body = await r.json();
  assert.equal(r.status, 200);
  assert.match(body.ref, /^WC-[0-9A-F]{6}$/);
  const [key] = [...env.ANSWERS.m.keys()];
  assert.match(key, /^leads\/wp-care\//);
  const lead = JSON.parse(env.ANSWERS.m.get(key));
  assert.equal(lead.email, good.email); assert.equal(lead.consent, true); assert.equal(lead.ref, body.ref);
  for (const h of [HQ_HOST, hostOf(care)]) assert.equal((await call('https://' + h + '/' + key, undefined, env)).status, 404);
});

test('enquiries need a name, a real email and consent, from the site itself', async () => {
  for (const [patch, field] of [[{ name: '' }, 'name'], [{ email: 'nope' }, 'email'], [{ consent: false }, 'consent'], [{ consent: 'yes' }, 'consent']]) {
    const env = { ANSWERS: kv() }, r = await post(care, { ...good, ...patch }, env);
    assert.equal(r.status, 400); assert.equal((await r.json()).field, field); assert.equal(env.ANSWERS.m.size, 0);
  }
  const env = { ANSWERS: kv() };
  assert.equal((await post(care, good, env, 'https://other.example')).status, 403);
  assert.equal((await post(care, { ...good, company_url: 'x' }, env)).status, 200);
  assert.equal(env.ANSWERS.m.size, 0, 'bots are not stored');
  assert.equal((await post(care, good, { ANSWERS: null })).status, 503, 'never says saved when it was not');
  assert.equal((await post(care, good, { ANSWERS: { put: async () => { throw new Error('down'); } } })).status, 502);
  assert.equal((await post(care, good, { ANSWERS: kv(), SITE_LIMIT: { limit: async () => ({ success: false }) } })).status, 429);
  assert.equal(readEnquiry({ ...good, message: 'x'.repeat(9000) }).record.message.length, 2000);
});

test('the checker only opens public websites', () => {
  for (const bad of ['http://127.0.0.1', '169.254.169.254', 'http://[::1]/', 'localhost', 'http://a.internal', 'https://user:pw@site.com', 'https://site.com:8080', 'ftp://site.com', 'hq.anchit-tandon.com', '2130706433', '0x7f.1', '', 'http://printer.local']) assert.equal(publicUrl(bad), null, bad);
  assert.equal(publicUrl('yourbusiness.in').href, 'https://yourbusiness.in/');
});

test('the checker reads versions honestly', () => {
  const page = (v) => `<meta name="generator" content="WordPress ${v}">`;
  assert.equal(compareVersions('6.10', '6.9.4'), 1);
  assert.equal(readHomepage(page('7.2'), '7.2').verdict, 'current');
  assert.equal(readHomepage(page('7.2'), '7.2.1').verdict, 'patch_behind');
  assert.equal(readHomepage(page('4.9.26'), '7.2').verdict, 'outdated');
  assert.equal(readHomepage(page('6.8'), null).verdict, 'unknown_latest');
  assert.equal(readHomepage('<link href="/wp-content/a.css">', '7.2').verdict, 'hidden');
  assert.equal(readHomepage('<img src="https://www.shop.in/wp-content/a.png">', '7.2', 'shop.in').verdict, 'hidden');
  assert.equal(readHomepage('<img src="https://other.com/wp-content/a.png"> we wrote about /wp-content/ folders', '7.2', 'shop.in').verdict, 'not_wordpress');
  assert.equal(readHomepage('<!-- ' + page('4.1') + ' -->', '7.2').verdict, 'not_wordpress');
  assert.equal(readHomepage(page('7.3-RC1'), '7.2').verdict, 'prerelease');
  assert.equal(readHomepage('<meta name="generator" content="WordPress Download Manager 3.2">' + page('5.2'), '7.2').version, '5.2');
  assert.equal(readHomepage('<h1>Hi</h1>', '7.2').verdict, 'not_wordpress');
  assert.equal(readHomepage('<meta content="WordPress 6.1.1" name="generator">', '7.2').version, '6.1.1');
});

const pagesOf = (s) => walk(path.join(PUB, '_sites', s.id)).filter((f) => f.endsWith('.html'));
test('every link and file on every page exists', () => {
  const siteHosts = new Map(SITES.map((s) => [hostOf(s), path.join(PUB, '_sites', s.id)]));
  siteHosts.set(HQ_HOST, PUB);
  const files = SITES.flatMap((s) => pagesOf(s).map((f) => [f, hostOf(s)])).concat(walk(path.join(PUB, 'ideas')).filter((f) => f.endsWith('.html')).map((f) => [f, HQ_HOST]));
  assert.ok(files.length > 80);
  for (const [f, host] of files) {
    const base = siteHosts.get(host), html = fs.readFileSync(f, 'utf8');
    const here = new URL('https://' + host + '/' + path.relative(base, f).replace(/index\.html$/, ''));
    for (const [, raw] of html.matchAll(/(?:href|src)="([^"]*)"/g)) {
      if (/^(data:|mailto:|blob:)/.test(raw)) continue;
      const u = new URL(raw.replace(/&amp;/g, '&'), here);
      if (!siteHosts.has(u.host)) { assert.match(u.protocol, /^https?:$/, f + ' ' + raw); continue; }
      const p = path.join(siteHosts.get(u.host), decodeURIComponent(u.pathname));
      const target = u.pathname === '/business' ? path.join(PUB, 'business.html') : u.pathname.endsWith('/') ? path.join(p, 'index.html') : p;
      assert.ok(fs.existsSync(target), path.relative(root, f) + ' links to missing ' + raw);
      if (u.hash.length > 1) assert.match(fs.readFileSync(target, 'utf8'), new RegExp('id="' + u.hash.slice(1) + '"'), f + ' ' + raw);
    }
  }
});

test('the products link to each other and to their page in HQ', () => {
  for (const s of SITES) {
    const html = read('hq/public/_sites/' + s.id + '/index.html');
    for (const o of SITES) if (o !== s) assert.ok(html.includes('href="' + urlOf(o) + '"'), s.id + ' to ' + o.id);
    assert.ok(html.includes('href="https://' + HQ_HOST + '/ideas/' + s.ideaId + '/"'));
    const idea = read('hq/public/ideas/' + s.ideaId + '/index.html');
    assert.ok(idea.includes('href="' + urlOf(s) + '"'));
  }
});

test('prices appear only where the owner approved them', () => {
  assert.match(read('hq/public/_sites/wp-care/index.html'), /Rs 3,999/);
  for (const s of [order, tech]) for (const f of pagesOf(s)) {
    const html = fs.readFileSync(f, 'utf8').replace(/<footer[\s\S]*<\/footer>/, '');
    assert.doesNotMatch(html, /Rs \d|\bUSD \d|\$\d|₹\d|per month|a month/i, f);
    assert.match(html, /14 day test/i);
  }
});

test('no invented proof, no third parties, nothing loaded from elsewhere', () => {
  for (const s of SITES) for (const f of pagesOf(s)) {
    const html = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(html, /testimonial|trusted by|\d+ (happy )?(customers|clients|users)|lorem ipsum/i, f);
    assert.doesNotMatch(html, /<(script|link|img)[^>]+(src|href)="https?:\/\/(?!(wp-care|work-order|tech-pack)\.anchit-tandon\.com)/, f);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)(?![^>]*ld\+json)|\son(click|load|submit)=/, f + ' inline script breaks the security policy');
    assert.match(html, /<meta name="viewport"/); assert.match(html, /<html lang="en/);
    assert.equal((html.match(/<h1/g) || []).length, 1, f);
  }
  assert.match(read('hq/public/_sites/wp-care/index.html'), /no client results yet/i);
  assert.match(read('hq/public/_sites/wp-care/sample-report/index.html'), /sample/i);
});

test('search engines can find every public page', () => {
  for (const s of SITES) {
    const map = read('hq/public/_sites/' + s.id + '/sitemap.xml');
    for (const p of s.pages) assert.ok(map.includes('<loc>' + urlOf(s) + p + '</loc>'));
    assert.ok(read('hq/public/_sites/' + s.id + '/robots.txt').includes(urlOf(s) + 'sitemap.xml'));
    assert.match(read('hq/public/_sites/' + s.id + '/index.html'), new RegExp('rel="canonical" href="' + urlOf(s)));
  }
});

test('every idea has its own full page and its own case study inside HQ', () => {
  const ventures = fs.readdirSync(path.join(root, 'company/ventures')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const niches = JSON.parse(read('agency/state.json')).market.niches.map((n) => n.id);
  const ids = ideaList(root).map((i) => i.id);
  assert.deepEqual(ids.slice().sort(), [...ventures, ...niches].sort());
  const index = read('hq/public/ideas/index.html');
  const seen = new Set();
  for (const id of ids) {
    const idea = read(`hq/public/ideas/${id}/index.html`), study = read(`hq/public/ideas/${id}/case-study/index.html`);
    assert.ok(index.includes(`href="/ideas/${id}/"`), id);
    assert.ok(idea.includes(`href="/ideas/${id}/case-study/"`), id);
    for (const html of [idea, study]) {
      assert.doesNotMatch(html, /github\.com\/anchit-ai-hustle/i, id + ' sends the reader to GitHub');
      assert.doesNotMatch(html, />(undefined|null|NaN|\[object Object\])</, id);
      const words = html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').split(/\s+/).length;
      assert.ok(words > 150, `${id} is thin (${words} words)`);
      const body = html.match(/<main[\s\S]*<\/main>/)[0];
      assert.ok(!seen.has(body), id + ' repeats another page'); seen.add(body);
    }
    if (fs.existsSync(path.join(root, 'cases', id + '.md'))) {
      const heads = [...read('cases/' + id + '.md').matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());
      for (const h of heads) assert.ok(study.includes('>' + h.replace(/&/g, '&amp;') + '</h2>'), `${id} case study lacks "${h}"`);
    }
  }
});

test('HQ opens the native pages, not raw files on GitHub', () => {
  const html = read('hq/public/index.html');
  assert.match(html, /'\/ideas\/' \+/);
  assert.doesNotMatch(html, /blob\/main\/' \+ v\./);
});

test('the committed pages are the ones the books produce now', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sites-'));
  buildSites(root, path.join(tmp, '_sites')); buildIdeas(root, path.join(tmp, 'ideas'));
  for (const dir of ['_sites', 'ideas']) {
    const a = walk(path.join(tmp, dir)).map((f) => path.relative(tmp, f)).sort(), b = walk(path.join(PUB, dir)).map((f) => path.relative(PUB, f)).sort();
    assert.deepEqual(b, a, 'run: npm run build:sites');
    for (const f of a) assert.ok(fs.readFileSync(path.join(tmp, f)).equals(fs.readFileSync(path.join(PUB, f))), f + ' is stale. Run: npm run build:sites');
  }
  fs.rmSync(tmp, { recursive: true });
});

test('Cloudflare is told about HQ and every product, and keeps the database and schedule', () => {
  const w = JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, ''));
  const hosts = w.routes.map((r) => { assert.equal(r.custom_domain, true); return r.pattern; });
  assert.deepEqual(hosts.sort(), [HQ_HOST, ...SITES.map(hostOf)].sort());
  assert.equal(w.assets.run_worker_first, true);
  assert.equal(w.d1_databases[0].binding, 'DB'); assert.equal(w.triggers, undefined, 'a sixth cron timer on the account fails the release'); assert.equal(w.durable_objects.bindings[0].class_name, 'Clock');
  assert.ok(w.ratelimits.some((r) => r.name === 'SITE_LIMIT'));
});

const { validate } = createRequire(import.meta.url)('../scripts/validate.js');
test('a demand test needs the owner approval, and code for it is allowed only then', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-'));
  const link = (d) => fs.cpSync(path.join(root, d), path.join(tmp, d), { recursive: true });
  for (const d of ['company', 'agents', 'cases', 'specs', 'ventures']) link(d);
  const rules = () => validate(tmp).filter((e) => ['test', 'approved-only'].includes(e.rule));
  assert.deepEqual(rules(), []);
  const f = path.join(tmp, 'company/ventures/work-order.json'), v = JSON.parse(fs.readFileSync(f));
  const put = (patch) => fs.writeFileSync(f, JSON.stringify({ ...v, ...patch }));
  put({ demandTest: null }); assert.ok(rules().length, 'code without an approved test');
  put({ demandTest: { ...v.demandTest, approvalId: 'ap-1' } }); assert.ok(rules().length, 'someone else\'s approval');
  put({ demandTest: { ...v.demandTest, days: 60 } }); assert.ok(rules().length, 'longer than 14 days');
  put({ stage: 'testing', url: null }); assert.ok(rules().length, 'testing without a live, reviewed URL');
  fs.rmSync(tmp, { recursive: true });
});

test('a page built to be slow cannot tie up the checker', () => {
  for (const bit of ['<meta ', '<!--', '<meta name=generator content=', 'src="', '<meta name="generator" content="WordPress ', 'href="' + 'a'.repeat(400)]) {
    const t = performance.now(); readHomepage(bit.repeat(Math.ceil(300000 / bit.length)), '7.2', 'a.in');
    assert.ok(performance.now() - t < 500, `${bit.slice(0, 20)} took ${Math.round(performance.now() - t)} ms`);
  }
});

test('visitors cannot fill the counts or the enquiry store', async () => {
  const wo = SITES.find((s) => s.id === 'work-order');
  assert.equal(sourceOf('https://www.google.co.in/search', wo), 'google');
  assert.equal(sourceOf('https://' + HQ_HOST + '/ideas/', wo), HQ_HOST);
  assert.equal(sourceOf('', wo), 'direct');
  const seen = new Set(); for (let i = 0; i < 500; i++) seen.add(sourceOf(`https://forged${i}.example/`, wo));
  assert.deepEqual([...seen], ['another site']);
  const DB = { prepare: () => ({ bind: () => ({ first: async () => ({ n: 151 }) }) }) }, env = { ANSWERS: kv(), DB };
  assert.equal((await post(care, good, env)).status, 429); assert.equal(env.ANSWERS.m.size, 0);
});

test('a test site closes itself when its time is up', () => {
  for (const s of SITES.filter((x) => x.kind === 'test')) {
    const w = WINDOWS[s.id]; assert.ok(w, s.id);
    const end = Date.parse(w.startedOn ? w.endsOn : w.launchBy);
    assert.equal(testOver(s, end - 1000), false); assert.equal(testOver(s, end), true);
  }
  assert.equal(testOver(care, Date.parse('2030-01-01')), false, 'the paid service has no end date');
  assert.equal(read('sites/windows.mjs'), testWindows(root), 'sites/windows.mjs matches the venture files');
});

test('the paid plan shows the terms and refund rules a buyer and Razorpay need', () => {
  const read = (p) => fs.readFileSync(new URL('../hq/public/_sites/wp-care/' + p, import.meta.url), 'utf8');
  for (const p of ['terms/index.html', 'refunds/index.html', 'privacy/index.html', 'index.html']) assert.match(read(p), /href="\/refunds\/"/, p + ' links to refunds');
  assert.match(read('refunds/index.html'), /within 7 days of your first payment/);
  assert.match(read('refunds/index.html'), /within 48 hours and settle it within one month/);
  assert.match(read('terms/index.html'), /Rs 3,999 a month/);
  assert.match(read('index.html'), /in full, within 7 days/);
  assert.match(read('privacy/index.html'), /30 days later/);
});

test('no page shows a broken date, and a running test says when it ends', () => {
  const pages = fs.readdirSync('hq/public', { recursive: true }).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length > 40);
  for (const f of pages) assert.doesNotMatch(fs.readFileSync(path.join('hq/public', f), 'utf8'), /Invalid Date|\bNaN\b|>undefined</, f);
  for (const [id, w] of Object.entries(WINDOWS)) if (w.startedOn) assert.match(fs.readFileSync(`hq/public/_sites/${id}/index.html`, 'utf8'), /Free 14 day test, until \d{1,2} [A-Z][a-z]+ \d{4}/);
});

test('the install page gives each phone its own way in, as The Third Eye does', async () => {
  const page = await (await call('https://hq.anchit-tandon.com/get/')).text();
  for (const s of ['/get/venture-hq.mobileconfig', 'mobile-latest/venture-hq.apk', 'mobile-latest/venture-hq.ipa', '/get/qr.svg', '/get/get.js']) assert.ok(page.includes(s), s);
  const short = await call('https://hq.anchit-tandon.com/install');
  assert.equal(short.status, 302);
  assert.equal(short.headers.get('location'), 'https://hq.anchit-tandon.com/get/');
});

test('the iPhone profile has the type iOS installs, opens HQ and carries the icon', async () => {
  const r = await call('https://hq.anchit-tandon.com/get/venture-hq.mobileconfig');
  assert.equal(r.headers.get('content-type'), 'application/x-apple-aspen-config');
  const xml = await r.text();
  assert.ok(xml.includes('<key>URL</key><string>https://hq.anchit-tandon.com/</string>'));
  assert.ok(xml.includes('<key>FullScreen</key><true/>'));
  assert.ok(xml.includes('<data>' + fs.readFileSync(path.join(PUB, 'get/icon-512.png')).toString('base64') + '</data>'));
});
