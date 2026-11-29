// Lets the owner answer a decision straight from HQ. The page sends the decision's GitHub issue
// number, approve or reject and an optional note. The answer is saved to the project's own Vercel
// Blob store (answers/issue-<n>.json); the watchdog files it on the issue within 15 minutes and the
// agents act on it. No GitHub key is needed.
// The owner chose (29 Nov 2026) to answer without a passcode, since only he uses HQ. Only a decision
// that is pending right now (per the committed HQ data) can be answered, so nothing else can be
// changed from here. Setting OWNER_PASSCODE in Vercel turns a passcode check back on.
// BLOB_READ_WRITE_TOKEN is set by Vercel.
import crypto from 'node:crypto';

export function passcodeOk(given, expected) {
  if (!expected || typeof given !== 'string' || given.length < 4) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function validRequest(body) {
  if (!body || typeof body !== 'object') return 'bad request';
  if (!Number.isInteger(body.issue) || body.issue < 1) return 'issue must be a number';
  if (!['approve', 'reject'].includes(body.answer)) return 'answer must be approve or reject';
  if (body.note && (typeof body.note !== 'string' || body.note.length > 1000)) return 'note too long';
  return null;
}

const DATA = 'https://raw.githubusercontent.com/Anchit-AI-Hustle/virtual-company/main/hq/public/data.json';
// Issue numbers of the decisions waiting on the owner, from the committed HQ data.
export async function pendingIssues(fetchImpl = fetch) {
  const r = await fetchImpl(DATA + '?t=' + Date.now(), { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  return (d.approvals || []).filter((a) => a.status === 'pending' && a.issueUrl)
    .map((a) => Number((a.issueUrl.match(/\/issues\/(\d+)/) || [])[1])).filter(Boolean);
}

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function POST(request) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return json(503, { error: 'not set up' });
  let body; try { body = await request.json(); } catch (e) { return json(400, { error: 'bad request' }); }
  if (process.env.OWNER_PASSCODE && !passcodeOk(request.headers.get('x-owner-passcode'), process.env.OWNER_PASSCODE)) {
    await new Promise((r) => setTimeout(r, 800)); // slows down guessing
    return json(401, { error: 'wrong passcode' });
  }
  const bad = validRequest(body);
  if (bad) return json(400, { error: bad });
  let open;
  try { open = await pendingIssues(); } catch (e) { return json(502, { error: 'could not check the decision' }); }
  if (!open.includes(body.issue)) return json(409, { error: 'this decision is not waiting for an answer' });
  const record = { issue: body.issue, answer: body.answer, note: (body.note || '').trim(), at: new Date().toISOString(), id: crypto.randomUUID() };
  try {
    const { put } = await import('@vercel/blob');
    await put(`answers/issue-${body.issue}.json`, JSON.stringify(record), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 });
    return json(200, { ok: true });
  } catch (e) {
    return json(502, { error: 'could not save the answer' });
  }
}
