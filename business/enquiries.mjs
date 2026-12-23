// Enquiries from the company's own public pages. The product sites leave them in the Worker's
// storage as leads/<product>/<time>-<random>; the plan pages post them straight here. Both end up in
// the one private pipeline, once, with the consent the person gave.

import { all, one, stmt, insert, audit, nowIso, istDate, sha256, parse } from './lib.mjs';
import { domainOf, isEmail } from './rules.mjs';

const FREE = /^(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|icloud|rediffmail|proton|protonmail|aol|zoho)\./;
const cut = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export async function addEnquiry(db, raw, key, t = Date.now()) {
  const e = { product: cut(raw.product, 80) || 'website', name: cut(raw.name, 120), email: cut(raw.email, 200).toLowerCase(), message: cut(raw.message, 3000), page: cut(raw.page, 400), ref: cut(raw.ref, 20) };
  if (!isEmail(e.email)) return { ok: false, why: 'no valid email' };
  const h = (await sha256(key)).slice(0, 20);
  if (await one(db, 'SELECT 1 x FROM deals WHERE id = ?', 'dl_' + h)) return { ok: true, known: true };
  const host = domainOf(e.email.split('@')[1]), domain = host && !FREE.test(host) ? host : null;
  const old = await one(db, "SELECT company_id, id contact FROM contacts WHERE lower(email) = ? UNION ALL SELECT id, NULL FROM companies WHERE domain = ? LIMIT 1", e.email, domain);
  const company = old ? old.company_id : 'co_' + h, day = istDate(t), contact = (old && old.contact) || 'ct_' + h;
  await db.batch([
    ...(old ? [] : [insert(db, 'companies', { id: company, name: domain || e.name || e.email, domain, website: domain ? 'https://' + domain : null }, { ignore: true })]),
    ...(old && old.contact ? [] : [insert(db, 'contacts', { id: 'ct_' + h, company_id: company, name: e.name || null, email: e.email }, { ignore: true })]),
    insert(db, 'deals', { id: 'dl_' + h, company_id: company, contact_id: contact, title: `${e.product} enquiry from ${e.name || e.email}${e.ref ? ` (${e.ref})` : ''}`, stage: 'New', problem: e.message.slice(0, 1000) || null, service: e.product, source_url: /^https?:/.test(e.page) ? e.page : null, acquisition_channel: 'website' }, { ignore: true }),
    insert(db, 'interactions', { id: 'in_' + h, company_id: company, deal_id: 'dl_' + h, kind: 'note', body: `Enquiry on ${e.page || e.product}\n\n${e.message || 'No message'}`, at: nowIso(t) }, { ignore: true }),
    ...(raw.consent === true ? [insert(db, 'consents', { id: 'cs_' + h, company_id: company, channel: 'email', status: 'opted_in', basis: `Asked us to reply on ${e.page || e.product}`, at: nowIso(t) }, { ignore: true })] : []),
    insert(db, 'todos', { id: 'td_' + h, title: `Answer the enquiry from ${e.name || e.email} about ${e.product}`, company_id: company, deal_id: 'dl_' + h, due_on: day }, { ignore: true }),
    audit(db, 'website', 'enquiry', 'deals', 'dl_' + h, e.product)
  ]);
  return { ok: true, id: 'dl_' + h };
}

export async function importEnquiries(env, t) {
  if (!env.ANSWERS || !env.ANSWERS.list) return 0;
  const { keys } = await env.ANSWERS.list({ prefix: 'leads/', limit: 5 });
  let n = 0;
  for (const { name } of keys) {
    const text = await env.ANSWERS.get(name);
    const raw = parse(text, null);
    const at = raw && Date.parse(raw.at);
    const r = raw && typeof raw === 'object' ? await addEnquiry(env.DB, raw, name, at && at <= t ? at : t) : { ok: false };
    // Once it is in the records there is no second copy to forget when someone asks to be deleted.
    // One we could not read is kept aside for 90 days, so nobody is lost to a bug.
    if (!r.ok) await env.ANSWERS.put('leads-unreadable/' + name.slice(6), text || '', { expirationTtl: 90 * 86400 });
    await env.ANSWERS.delete(name);
    if (r.ok && !r.known) n++;
  }
  return n;
}
