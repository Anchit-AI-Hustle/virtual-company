// Worker entry for HQ (hq.anchit-tandon.com).
//
// Serves the static HQ page from hq/public and the two small endpoints the page and Meta call.
// On Vercel these were hq/api/decide.mjs and hq/api/whatsapp.mjs, and answers lived in a Vercel
// Blob store. Here the answers live in Cloudflare KV (binding ANSWERS) and are served back from
// this origin at /answers/... and /whatsapp/..., which is the shape
// scripts/collect-answers.js already reads: it asks for <base>/answers/issue-<n>.json and
// <base>/whatsapp/index.json, with <base> = company/config.json answersBlobBase.
//
// The rules are the ones the Vercel functions had: an answer is accepted only for a decision that
// is pending right now (per the page's own data.json), the optional OWNER_PASSCODE is honoured,
// and only signed WhatsApp deliveries from the owner's own number are stored.

import { handle, ownerMayDecide, tooManyForms } from './business/api.mjs';
import { planPage } from './business/page.mjs';
import { migrate } from './business/schema.mjs';
// The company's five-minute clock. Cloudflare finds the class here by name (wrangler.jsonc).
export { Clock } from './business/clock.mjs';
import { siteForHost } from './sites/registry.mjs';
import { handleSite } from './sites/router.mjs';
import { installProfile } from './hq/install-profile.mjs';

const json = (status, obj) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });

function validRequest(body) {
  if (!body || typeof body !== 'object') return 'bad request';
  if (!Number.isInteger(body.issue) || body.issue < 1) return 'issue must be a number';
  if (!['approve', 'reject'].includes(body.answer)) return 'answer must be approve or reject';
  if (body.note && (typeof body.note !== 'string' || body.note.length > 1000)) return 'note too long';
  return null;
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function passcodeOk(given, expected) {
  if (!expected || typeof given !== 'string' || given.length < 4) return false;
  return sameBytes(await sha256(given), await sha256(expected));
}

// The decisions waiting on the owner. The page draws them from GitHub, so they are checked there
// too: the copy deployed with this Worker only knows the decisions of its own deploy day, and
// refusing newer ones lost the owner's answers in December 2026. It stays as the fallback.
const LIVE_DATA = 'https://raw.githubusercontent.com/Anchit-AI-Hustle/virtual-company/main/hq/public/data.json';
async function currentData(env, origin) {
  try {
    const live = await fetch(LIVE_DATA, { signal: AbortSignal.timeout(5000) });
    if (live.ok) return await live.json();
  } catch (e) { /* GitHub is unreachable: use the deployed copy */ }
  const res = await env.ASSETS.fetch(new Request(new URL('/data.json', origin).toString()));
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

export async function pendingIssues(env, origin) {
  const data = await currentData(env, origin);
  return (data.approvals || [])
    .filter((a) => a.status === 'pending' && a.issueUrl)
    .map((a) => Number((a.issueUrl.match(/\/issues\/(\d+)/) || [])[1]))
    .filter(Boolean);
}

async function decide(request, env, origin) {
  if (!env.ANSWERS) return json(503, { error: 'not set up' });
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json(400, { error: 'bad request' });
  }
  if (env.OWNER_PASSCODE && !(await passcodeOk(request.headers.get('x-owner-passcode'), env.OWNER_PASSCODE))) {
    await new Promise((r) => setTimeout(r, 800)); // slows down guessing
    return json(401, { error: 'wrong passcode' });
  }
  // Once the owner has signed in on /business, only a signed-in owner can answer decisions.
  let allowed;
  try { allowed = await ownerMayDecide(request, env); } catch (e) { return json(503, { error: 'could not check your sign-in' }); }
  if (!allowed) return json(401, { error: 'sign in first', signIn: true });
  const bad = validRequest(body);
  if (bad) return json(400, { error: bad });
  let open;
  try {
    open = await pendingIssues(env, origin);
  } catch (e) {
    return json(502, { error: 'could not check the decision' });
  }
  if (!open.includes(body.issue)) return json(409, { error: 'this decision was already carried out, or is too new for HQ to know. Reload in 5 minutes' });
  const record = {
    issue: body.issue,
    answer: body.answer,
    note: (body.note || '').trim(),
    at: new Date().toISOString(),
    id: crypto.randomUUID()
  };
  try {
    await env.ANSWERS.put('answers/issue-' + body.issue + '.json', JSON.stringify(record));
  } catch (e) {
    return json(502, { error: 'could not save the answer' });
  }
  return json(200, { ok: true, answer: publicAnswer(record) });
}

const publicAnswer = (r) => ({ issue: r.issue, answer: r.answer, note: r.note, at: r.at });

// The answers already given to the decisions a page is showing: /api/answers?issues=21,33.
// The page uses it to take an answered decision off the waiting list on every device at once.
async function answers(request, env) {
  if (!env.ANSWERS) return json(503, { error: 'not set up' });
  const asked = (new URL(request.url).searchParams.get('issues') || '').split(',').map(Number);
  const issues = [...new Set(asked.filter((n) => Number.isInteger(n) && n > 0))].slice(0, 25);
  const found = await Promise.all(issues.map((n) => env.ANSWERS.get('answers/issue-' + n + '.json', 'json')));
  return json(200, { answers: found.filter(Boolean).map(publicAnswer) });
}

async function verifySignature(raw, header, secret) {
  if (!secret || !header || !header.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
  const got = header.slice(7);
  return sameBytes(new TextEncoder().encode(got), new TextEncoder().encode(hex));
}

function ownerMessages(payload, ownerNumber) {
  const owner = String(ownerNumber || '').replace(/\D/g, '');
  const out = [];
  if (!owner) return out;
  for (const e of (payload && payload.entry) || []) {
    for (const c of e.changes || []) {
      for (const m of (c.value && c.value.messages) || []) {
        if (String(m.from).replace(/\D/g, '') !== owner) continue;
        const text =
          m.type === 'text' ? m.text && m.text.body
          : m.type === 'button' ? m.button && m.button.text
          : m.type === 'interactive' ? ((m.interactive && (m.interactive.button_reply || m.interactive.list_reply)) || {}).title
          : '(' + m.type + ' message)';
        out.push({ id: m.id, at: new Date(Number(m.timestamp) * 1000).toISOString(), text: String(text || '').slice(0, 4000) });
      }
    }
  }
  return out;
}

const safeName = (id) => String(id).replace(/[^A-Za-z0-9._=-]/g, '_');

async function saveMessages(env, msgs) {
  for (const m of msgs) {
    await env.ANSWERS.put('whatsapp/' + safeName(m.id) + '.json', JSON.stringify(m));
  }
  let index = [];
  try {
    const cur = await env.ANSWERS.get('whatsapp/index.json');
    if (cur) index = JSON.parse(cur);
  } catch (e) {
    index = [];
  }
  const ids = new Set(index);
  for (const m of msgs) if (!ids.has(m.id)) index.push(m.id);
  await env.ANSWERS.put('whatsapp/index.json', JSON.stringify(index.slice(-500)));
}

async function whatsapp(request, env) {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const token = env.WHATSAPP_VERIFY_TOKEN;
    if (token && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === token) {
      return new Response(url.searchParams.get('hub.challenge') || '', { status: 200 });
    }
    return new Response('Forbidden', { status: 403 });
  }
  if (!env.ANSWERS) return new Response('Not set up', { status: 503 });
  const raw = await request.text();
  if (!(await verifySignature(raw, request.headers.get('x-hub-signature-256'), env.WHATSAPP_APP_SECRET))) {
    return new Response('Bad signature', { status: 401 });
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    return new Response('ok');
  }
  const msgs = ownerMessages(payload, env.OWNER_WHATSAPP);
  if (!msgs.length) return new Response('ok');
  try {
    await saveMessages(env, msgs);
  } catch (e) {
    // Meta retries a failed delivery, so report the failure instead of losing the message.
    return new Response('Could not file the message', { status: 500 });
  }
  return new Response('ok');
}

// The stored answers, in the shape the watchdog's collector asks for.
async function serveStored(request, env) {
  if (!env.ANSWERS) return json(503, { error: 'not set up' });
  const path = new URL(request.url).pathname.replace(/^\/+/, '');
  if (!/^(answers|whatsapp)\/[A-Za-z0-9._=-]+\.json$/.test(path)) return json(404, { error: 'not found' });
  const text = await env.ANSWERS.get(path);
  if (text === null) return json(404, { error: 'not found' });
  return new Response(text, {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
  });
}

// Says whether the store really works: a write, a read back through the public route, a delete.
async function health(env, origin) {
  const out = { ok: true, store: !!env.ANSWERS, write: null, read: null, deleted: null, pending: null };
  try {
    out.pending = (await pendingIssues(env, origin)).length;
  } catch (e) {
    out.ok = false;
    out.pending = 'unreadable: ' + e.message;
  }
  if (!env.ANSWERS) {
    out.ok = false;
    return json(200, out);
  }
  const key = 'answers/issue-0.json';
  const probe = { issue: 0, answer: 'approve', note: 'health check', at: new Date().toISOString(), id: 'health' };
  try {
    await env.ANSWERS.put(key, JSON.stringify(probe));
    out.write = (await env.ANSWERS.get(key)) ? 'ok' : 'missing';
    const res = await serveStored(new Request(new URL('/' + key, origin).toString()), env);
    const body = await res.text();
    out.read = res.status === 200 && body.includes('"issue":0') ? 'ok' : 'status ' + res.status;
    await env.ANSWERS.delete(key);
    out.deleted = (await env.ANSWERS.get(key)) === null;
  } catch (e) {
    out.ok = false;
    out.write = 'error: ' + e.message;
  }
  if (out.write !== 'ok' || out.read !== 'ok' || out.deleted !== true) out.ok = false;
  return json(200, out);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Product sites share this Worker. Their files are never shown under the HQ address.
    const site = siteForHost(url.hostname);
    if (site) return handleSite(request, env, ctx, site);
    if (path.startsWith('/_sites')) return new Response('Not found', { status: 404 });

    if (path === '/api/biz' || path.startsWith('/api/biz/')) return handle(request, env, ctx);
    if (path === '/api/health') return health(env, url.origin);
    if (path === '/api/decide') {
      if (request.method !== 'POST') return json(405, { error: 'use POST' });
      return decide(request, env, url.origin);
    }
    if (path === '/api/answers') return answers(request, env);
    if (path === '/api/whatsapp') return whatsapp(request, env);
    if (path.startsWith('/answers/') || path.startsWith('/whatsapp/')) return serveStored(request, env);

    if (/^\/plans\/[^/]+$/.test(path)) { if (env.DB) await migrate(env.DB); return planPage(request, env, tooManyForms); }

    // The phone app's install page is /get. /install is the address The Third Eye uses for its own.
    if (path === '/get/venture-hq.mobileconfig') return installProfile(env, url.origin);
    if (path === '/install' || path === '/install/') return Response.redirect(url.origin + '/get/', 302);

    return env.ASSETS.fetch(request);
  }
};
