// The public page of an approved offer, at /plans/<offer id>. It exists only while the owner's
// approval matches the text word for word, and it says nothing the approved offer does not say.

import { one, parse, inr, istDate } from './lib.mjs';
import { addEnquiry } from './enquiries.mjs';

const TIERS = ['starter', 'standard', 'premium'];
const name = (t) => t[0].toUpperCase() + t.slice(1);

// What the owner reads and approves: every word on the page, in order.
export function pageText(c) {
  return [c.name, c.landing.headline, c.landing.subhead, ...c.landing.sections.map((s) => `${s.title}\n${s.body}`),
    ...TIERS.map((t) => `${name(t)}: ${inr(c.tiers[t].price_inr)} a month${c.tiers[t].setup_inr ? `, ${inr(c.tiers[t].setup_inr)} once to set up` : ''}\n${c.tiers[t].summary}\n${c.tiers[t].deliverables.map((x) => '- ' + x).join('\n')}`),
    'Not included\n' + c.exclusions.map((x) => '- ' + x).join('\n'), 'Service levels\n' + c.slas.map((x) => '- ' + x).join('\n'),
    ...c.faqs.map((f) => `${f.q}\n${f.a}`), c.landing.call_to_action].join('\n\n');
}

const esc = (s) => String(s).replace(/[&<>"']/g, (x) => `&#${x.charCodeAt(0)};`);
const ul = (l) => `<ul>${l.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
const HEAD = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'" };
const shell = (title, desc, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><link rel="icon" href="data:,"><style>
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;font:17px/1.6 system-ui,sans-serif;color:#1c2430;background:#fff}main{max-width:1040px;margin:0 auto;padding:32px 20px 64px}h1{font-size:clamp(30px,6vw,46px);line-height:1.15;margin:8px 0 12px;max-width:18ch}h2{font-size:24px;margin:44px 0 8px}h3{margin:0 0 4px}p{margin:0 0 12px;max-width:68ch}.lead{font-size:20px;color:#465062}.plans{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(250px,1fr))}.plans section{border:1px solid #ccd3de;border-radius:10px;padding:20px}.price{font-size:24px;font-weight:700}ul{padding-left:20px}label{display:block;margin:0 0 14px;font-weight:600}input:not([type=checkbox]),textarea{display:block;width:100%;min-height:48px;margin-top:6px;padding:10px 12px;font:inherit;border:1px solid #6b7688;border-radius:8px}form{max-width:560px}.tick{display:flex;gap:10px;align-items:flex-start;font-weight:400}.tick input{width:22px;height:22px;flex:none;margin:2px 0 0}button,.btn{display:inline-block;min-height:48px;padding:12px 22px;font:inherit;font-weight:700;color:#fff;background:#114fae;border:0;border-radius:8px;text-decoration:none;cursor:pointer}:focus-visible{outline:3px solid #e08a00;outline-offset:2px}.trap{position:absolute;left:-9999px}
</style></head><body><main>${body}</main></body></html>`;

async function load(env, id) {
  if (!env.DB || !/^of_[a-z0-9]{10,40}$/.test(id)) return null;
  const o = await one(env.DB, "SELECT o.*, (SELECT snapshot FROM approvals a WHERE a.ref_table = 'pages' AND a.ref_id = o.id AND a.status = 'approved' ORDER BY decided_at DESC LIMIT 1) ok, (SELECT decided_at FROM approvals a WHERE a.ref_table = 'pages' AND a.ref_id = o.id AND a.status = 'approved' ORDER BY decided_at DESC LIMIT 1) ok_at, (SELECT v FROM meta WHERE k = 'page_off_' || o.id) off FROM offers o WHERE o.id = ? AND o.status = 'approved'", id);
  if (!o || !o.ok || (o.off && o.off >= o.ok_at)) return null;
  const c = parse(o.content, null);
  return c && pageText(c) === o.ok ? c : null;
}

export async function planPage(request, env, limited, t = Date.now()) {
  const url = new URL(request.url), id = url.pathname.split('/')[2] || '';
  const c = await load(env, id).catch(() => null);
  if (!c) return new Response(shell('Page not found', 'This page is not available', '<h1>This page is not available</h1><p>The link may be old.</p>'), { status: 404, headers: HEAD });
  if (request.method === 'POST') {
    const say = (status, h, p) => new Response(shell(h, c.name, `<h1>${h}</h1><p>${p}</p><p><a href="${url.pathname}#ask">Back to the page</a></p>`), { status, headers: { ...HEAD, 'cache-control': 'no-store' } });
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return say(403, 'That did not work', 'Please send the form from this page.');
    if (Number(request.headers.get('content-length') || 0) > 20000) return say(413, 'That message is too long', 'Please shorten it and try again.');
    if (await limited(env.DB, request, t)) return say(429, 'Too many messages', 'Please try again in an hour.');
    const f = Object.fromEntries(await request.formData());
    if (f.website) return say(200, 'Thank you', 'Your message was sent.'); // only a robot fills the hidden box
    if (f.consent !== 'yes') return say(400, 'One thing is missing', 'Please tick the box so we may reply to you.');
    const r = await addEnquiry(env.DB, { product: c.name, name: f.name, email: f.email, message: f.message, consent: true, page: url.origin + url.pathname }, `${id}|${f.email}|${f.message}|${istDate(t)}`, t);
    return r.ok ? say(200, 'Thank you', 'Your message was sent. The answer comes to your email.') : say(400, 'Please check your email address', 'It does not look complete, so we could not answer you.');
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Not allowed', { status: 405 });
  const l = c.landing;
  return new Response(shell(`${c.name}: ${l.headline}`, l.subhead, `<p><strong>${esc(c.name)}</strong></p><h1>${esc(l.headline)}</h1><p class="lead">${esc(l.subhead)}</p><p><a class="btn" href="#ask">${esc(l.call_to_action)}</a></p>
${l.sections.map((s) => `<h2>${esc(s.title)}</h2><p>${esc(s.body)}</p>`).join('')}
<h2>Plans and prices</h2><div class="plans">${TIERS.map((k) => { const x = c.tiers[k]; return `<section><h3>${name(k)}</h3><p class="price">${inr(x.price_inr)} a month</p>${x.setup_inr ? `<p>${inr(x.setup_inr)} once to set up</p>` : ''}<p>${esc(x.summary)}</p>${ul(x.deliverables)}</section>`; }).join('')}</div>
<h2>Not included</h2>${ul(c.exclusions)}<h2>Service levels</h2>${ul(c.slas)}<h2>Questions</h2>${c.faqs.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')}
<h2 id="ask">${esc(l.call_to_action)}</h2><form method="post" action="${url.pathname}"><label>Your name<input name="name" autocomplete="name" maxlength="120" required></label><label>Email<input name="email" type="email" autocomplete="email" maxlength="200" required></label><label>What do you need?<textarea name="message" rows="5" maxlength="3000" required></textarea></label><label class="trap" aria-hidden="true">Leave this empty<input name="website" tabindex="-1" autocomplete="off"></label><label class="tick"><input type="checkbox" name="consent" value="yes" required><span>You may reply to me by email about this. My details are used for nothing else.</span></label><button type="submit">Send</button></form>`), { headers: HEAD });
}
