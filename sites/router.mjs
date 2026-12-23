// Serves the product sites. worker.js hands over every request whose host is a product host.
//   GET  /...            the site's static pages, from hq/public/_sites/<id>/
//   POST /api/enquiry    stores one enquiry privately; nothing public ever reads it back
//   POST /api/event      counts one named action, with no personal data
//   GET  /api/check?url= WordPress Care Plan only: reads the version a public homepage declares
import { DOMAIN, siteForHost, hostOf } from './registry.mjs';

export { siteForHost };

const json = (status, obj) => secure(new Response(JSON.stringify(obj), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
}));

const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
function secure(res) {
  const out = new Response(res.body, res);
  out.headers.set('content-security-policy', CSP);
  out.headers.set('x-content-type-options', 'nosniff');
  out.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  out.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  return out;
}

export async function handleSite(request, env, ctx, site) {
  const url = new URL(request.url);
  if (url.pathname === '/api/enquiry') return post(request, () => enquiry(request, env, site));
  if (url.pathname === '/api/event') return post(request, () => event(request, env, site));
  if (url.pathname === '/api/check' && site.id === 'wp-care') {
    if (request.method !== 'GET') return json(405, { error: 'Use GET.' });
    if (await limited(env, request, 'check')) return json(429, { error: 'Too many checks in a row. Wait a minute and try again.' });
    return checkWordPress(url.searchParams.get('url'));
  }
  if (url.pathname.startsWith('/api/')) return json(404, { error: 'Not found.' });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Use GET.' });
  return page(request, env, ctx, site, url);
}

function post(request, run) {
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
  // Browsers send Origin on every POST. Another site's page must not be able to post here.
  const origin = request.headers.get('origin');
  if (!origin || new URL(request.url).host !== hostFrom(origin)) return json(403, { error: 'Please use the form on this site.' });
  return run();
}
const hostFrom = (s) => { try { return new URL(s).host; } catch (e) { return ''; } };

async function limited(env, request, what) {
  if (!env.SITE_LIMIT) return false;
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const { success } = await env.SITE_LIMIT.limit({ key: what + ':' + ip });
  return !success;
}

// Static pages. The build puts each site in its own folder of the shared assets.
async function page(request, env, ctx, site, url) {
  const base = '/_sites/' + site.id;
  const ask = (p) => env.ASSETS.fetch(new Request(new URL(base + p, url.origin), { method: request.method, headers: request.headers, redirect: 'manual' }));
  const res = await ask(url.pathname);
  const to = res.headers.get('location');
  if (to && res.status >= 300 && res.status < 400) {
    const target = new URL(to, url.origin);
    const path = target.pathname.startsWith(base) ? target.pathname.slice(base.length) || '/' : '/';
    return secure(new Response(null, { status: res.status, headers: { location: path + url.search } }));
  }
  if (res.status === 404) {
    const missing = await ask('/404.html');
    const page = missing.status >= 300 && missing.status < 400 ? await ask('/404') : missing;
    return secure(new Response(page.ok ? page.body : 'Not found', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } }));
  }
  if (request.method === 'GET' && res.status === 200 && /text\/html/.test(res.headers.get('content-type') || '') && !isBot(request.headers.get('user-agent'))) {
    const count = visit(env, site, url.pathname, request.headers.get('referer'));
    if (ctx && ctx.waitUntil) ctx.waitUntil(count); else await count;
  }
  return secure(res);
}

const isBot = (ua) => !ua || /bot|crawl|spider|slurp|preview|monitor|watchdog|headless|curl|wget|python|axios|node/i.test(ua);
const today = () => new Date().toISOString().slice(0, 10);

// Daily totals only: no cookie, no IP address and no visitor id is stored.
async function bump(env, site, name, source) {
  if (!env.DB) return;
  try {
    await env.DB.prepare('INSERT INTO site_counts (day, site, name, source, n) VALUES (?1, ?2, ?3, ?4, 1) ON CONFLICT (day, site, name, source) DO UPDATE SET n = n + 1')
      .bind(today(), site.id, name, source).run();
  } catch (e) { console.error('site count not saved: ' + e.message); }
}
function visit(env, site, path, referer) {
  const from = hostFrom(referer || '');
  return bump(env, site, 'view ' + path.slice(0, 60), !from ? 'direct' : from === hostOf(site) ? 'same site' : from.slice(0, 80));
}

const EVENTS = ['saved_pdf', 'signed', 'site_checked'];
async function event(request, env, site) {
  const body = await readJson(request, 500);
  if (!body || !EVENTS.includes(body.name)) return json(400, { error: 'Unknown event.' });
  if (await limited(env, request, 'event')) return json(429, { error: 'Too many.' });
  await bump(env, site, body.name, 'page');
  return json(200, { ok: true });
}

async function readJson(request, max) {
  try {
    const text = await request.text();
    if (text.length > max) return null;
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch (e) { return null; }
}

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000B-\u001F]/g, ' ').trim().slice(0, max) : '');

// Returns { error, field } or { record }.
export function readEnquiry(body) {
  const name = clean(body.name, 100), email = clean(body.email, 200).toLowerCase();
  if (!name) return { field: 'name', error: 'Enter your name.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { field: 'email', error: 'Enter an email address like name@example.com.' };
  if (body.consent !== true) return { field: 'consent', error: 'Tick the box so we may store your details and reply.' };
  return { record: { name, email, phone: clean(body.phone, 40), website: clean(body.website, 300), topic: clean(body.topic, 200), message: clean(body.message, 2000) } };
}

async function enquiry(request, env, site) {
  const body = await readJson(request, 8000);
  if (!body) return json(400, { error: 'The form could not be read. Try again.' });
  if (clean(body.company_url, 200)) return json(200, { ok: true, ref: site.refPrefix + '-0' }); // hidden field: only bots fill it
  const { record, error, field } = readEnquiry(body);
  if (error) return json(400, { error, field });
  if (await limited(env, request, 'enquiry')) return json(429, { error: 'Too many tries in a row. Wait a minute and send it again.' });
  if (!env.ANSWERS) return json(503, { error: 'We cannot take messages right now. Please try again later.' });
  const at = new Date().toISOString(), random = crypto.randomUUID();
  const ref = site.refPrefix + '-' + random.slice(0, 6).toUpperCase();
  // Private: the Worker's public store route only serves answers/ and whatsapp/. The business
  // system imports this prefix into its customer records.
  const lead = Object.assign({ ref, product: site.id, consent: true, page: hostOf(site), at }, record);
  try { await env.ANSWERS.put('leads/' + site.id + '/' + at + '-' + random, JSON.stringify(lead)); }
  catch (e) {
    console.error('enquiry not saved: ' + e.message);
    return json(502, { error: 'Your message was not saved. Please try again in a minute.' });
  }
  return json(200, { ok: true, ref });
}

// ---- WordPress check -------------------------------------------------------------------

// Only ordinary public web addresses: no IP addresses, ports, logins, local names or our own sites.
export function publicUrl(input) {
  let s = clean(input, 300);
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch (e) { return null; }
  const h = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^https?:$/.test(u.protocol) || u.port || u.username || u.password) return null;
  if (!/^([a-z0-9-]+\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(h)) return null; // needs a real top level domain, so never an IP
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|example|invalid|onion|arpa)$/.test(h)) return null;
  if (h === DOMAIN || h.endsWith('.' + DOMAIN) || h.endsWith('.workers.dev')) return null;
  u.hash = '';
  return u;
}

async function readUpTo(res, max) {
  if (!res.body) return '';
  const reader = res.body.getReader(), dec = new TextDecoder();
  let text = '', size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    text += dec.decode(value, { stream: true });
  }
  reader.cancel().catch(() => {});
  return text;
}

async function openPage(start) {
  let u = start;
  const signal = AbortSignal.timeout(9000);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(u.toString(), { redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; WordPressVersionCheck/1.0)', accept: 'text/html' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      let next; try { next = publicUrl(new URL(res.headers.get('location'), u).toString()); } catch (e) { next = null; }
      if (!next) return { blocked: true };
      u = next; continue;
    }
    return { status: res.status, url: u, html: await readUpTo(res, 600000) };
  }
  return { blocked: true };
}

const parts = (v) => v.split('.').map(Number);
const series = (v) => parts(v).slice(0, 2).join('.');
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1;
  return 0;
}

export function readHomepage(html, latest) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  const gen = tags.filter((t) => /name\s*=\s*["']?generator/i.test(t)).map((t) => t.match(/WordPress(?:\s+(\d+(?:\.\d+){1,2}))?/i)).find(Boolean);
  const isWordPress = !!gen || /\/wp-(content|includes)\//i.test(html);
  const version = (gen && gen[1]) || null;
  let verdict = 'not_wordpress';
  if (isWordPress && !version) verdict = 'hidden';
  else if (version && !latest) verdict = 'unknown_latest';
  else if (version) verdict = compareVersions(version, latest) >= 0 ? 'current' : series(version) === series(latest) ? 'patch_behind' : 'outdated';
  return { isWordPress, version, latest, verdict };
}

async function latestWordPress() {
  try {
    const r = await fetch('https://api.wordpress.org/core/version-check/1.7/', { cf: { cacheTtl: 3600, cacheEverything: true }, signal: AbortSignal.timeout(6000) });
    const v = ((await r.json()).offers || []).map((o) => o.current).find((c) => /^\d+(\.\d+){1,2}$/.test(c || ''));
    return v || null;
  } catch (e) { return null; }
}

async function checkWordPress(input) {
  const u = publicUrl(input);
  if (!u) return json(400, { error: 'Enter a public website address, for example yourbusiness.in' });
  let got, latest;
  try { [got, latest] = await Promise.all([openPage(u), latestWordPress()]); }
  catch (e) { return json(502, { error: 'We could not open ' + u.hostname + '. Check the spelling, or the site may be down or blocking checks.' }); }
  if (got.blocked) return json(400, { error: 'That address sends visitors somewhere we cannot check.' });
  if (got.status >= 400) return json(502, { error: u.hostname + ' answered with error ' + got.status + ', so we could not read its version.' });
  return json(200, Object.assign({ host: got.url.hostname, https: got.url.protocol === 'https:', checkedAt: new Date().toISOString() }, readHomepage(got.html, latest)));
}
