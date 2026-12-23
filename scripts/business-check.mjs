#!/usr/bin/env node
// Browser check of the owner's business screens (/business) at phone, tablet and desktop widths,
// then one full owner journey by clicking real buttons: sign in, edit, approve, send, reply,
// proposal, payment, onboarding. It runs the real page, API and engine on an in-memory database
// with test records, so nothing touches live data.
// Usage: NODE_PATH=<dir with playwright>/node_modules node scripts/business-check.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { handle, tooManyForms } from '../business/api.mjs';
import { planPage } from '../business/page.mjs';
import { sha256 } from '../business/lib.mjs';
import { office, upTo, KEY } from '../tests/helpers/business.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const root = path.join(import.meta.dirname, '..'), pub = path.join(root, 'hq/public'), shots = path.join(root, 'shots');
fs.mkdirSync(shots, { recursive: true });
const CSP = fs.readFileSync(path.join(pub, '_headers'), 'utf8').match(/Content-Security-Policy: (.*)/)[1];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

async function serve(o) {
  const firstHash = await sha256(KEY);
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/biz') || url.pathname.startsWith('/plans/')) {
      const chunks = []; for await (const c of req) chunks.push(c);
      const incoming = new Request(url, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length'].includes(k))), ...(req.method === 'POST' ? { body: Buffer.concat(chunks) } : {}) });
      const r = url.pathname.startsWith('/plans/') ? await planPage(incoming, o.env, tooManyForms, o.t) : await handle(incoming, o.env, { waitUntil() {} }, { t: o.t, firstHash });
      res.writeHead(r.status, Object.fromEntries(r.headers)); return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const file = path.join(pub, url.pathname === '/business' ? 'business.html' : url.pathname);
    if (!file.startsWith(pub) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'text/plain', 'content-security-policy': CSP }); res.end(fs.readFileSync(file));
  });
  await new Promise((r) => server.listen(0, r));
  return { url: `http://localhost:${server.address().port}`, close: () => server.close() };
}
const TABS = ['today', 'approvals', 'outreach', 'crm', 'clients', 'money', 'workflow', 'opportunities', 'offer', 'growth', 'agents', 'settings'];
const problems = [];
const watch = (page, tag) => {
  page.on('console', (m) => m.type() === 'error' && problems.push(`${tag} console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`${tag} pageerror: ${e.message}`));
};
const settle = async (page) => { await page.waitForLoadState('networkidle'); await page.waitForTimeout(80); };
async function look(page, tag, tab) {
  await page.goto(page.url().split('#')[0] + '#' + tab); await settle(page);
  const f = await page.evaluate(() => ({
    over: document.documentElement.scrollWidth - innerWidth, h1: (document.querySelector('main h1') || {}).textContent, bad: !!document.querySelector('main .card.bad h1'),
    small: [...document.querySelectorAll('.btn, nav a, main input, main select')].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 43.5).length,
    odd: (document.body.innerText.match(/undefined|NaN|\[object|null/g) || []).length
  }));
  if (f.over > 0) problems.push(`${tag} ${tab}: overflows by ${f.over}px`);
  if (!f.h1 || f.bad) problems.push(`${tag} ${tab}: did not load (${f.h1})`);
  if (f.small) problems.push(`${tag} ${tab}: ${f.small} controls under 44px`);
  if (f.odd) problems.push(`${tag} ${tab}: shows undefined, NaN or null`);
  await page.screenshot({ path: path.join(shots, `biz-${tag}-${tab.split('/')[0]}.png`), fullPage: true });
}

const browser = await chromium.launch();
async function tour(stage, size) {
  const o = await office(); if (stage) await upTo(o, stage);
  const s = await serve(o), tag = `${stage || 'empty'}-${size[0]}`;
  const page = await (await browser.newContext({ viewport: { width: size[0], height: size[1] } })).newPage(); watch(page, tag); page.setDefaultTimeout(8000);
  // A fresh sign-in link from the owner, because the first one is used by the test office itself.
  const link = await o.do('new_key', { label: 'Browser ' + tag, role: 'owner' });
  await page.goto(`${s.url}/business#key=${link.data.key}`); await settle(page);
  if (page.url().includes('hq_')) problems.push(tag + ': the key stayed in the address bar');
  for (const t of TABS) await look(page, tag, t);
  if (stage) {
    const c = o.rows('SELECT company_id FROM deals ORDER BY rank_score DESC LIMIT 1')[0]; await look(page, tag, 'company/' + c.company_id);
    await look(page, tag, 'crm'); await page.getByRole('button', { name: 'Show as board' }).click(); await settle(page);
    if (await page.locator('.col').count() !== 12) problems.push(tag + ': the board does not show 12 stages');
    await page.screenshot({ path: path.join(shots, `biz-${tag}-board.png`) });
  }
  await page.context().close(); s.close();
}

async function journey() {
  const o = await office(); await upTo(o, 'drafts');
  const s = await serve(o);
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); watch(page, 'journey'); page.setDefaultTimeout(6000);
  const link = await o.do('new_key', { label: 'Journey', role: 'owner' });
  const need = (ok, what) => { if (!ok) problems.push('journey: ' + what); console.log((ok ? '  ok ' : '  NO ') + what); };
  const go = async (t) => { await page.goto(`${s.url}/business#${t}`); await settle(page); };
  const press = async (name, where = page) => { await where.getByRole('button', { name, exact: true }).first().click(); await settle(page); };
  const fill = async (label, v) => page.locator('dialog').getByLabel(label).fill(v);
  await go('today'); need(await page.getByRole('heading', { name: 'Sign in' }).isVisible(), 'a visitor sees only the sign-in form');
  await page.getByText('I have a sign-in link').click(); await page.getByLabel('Sign-in link').fill(`${s.url}/business#key=${link.data.key}`); await press('Sign in');
  need(await page.locator('nav').isVisible(), 'the pasted link signs in');
  await go('approvals');
  const waiting = (sql) => o.rows(`SELECT COUNT(*) n FROM approvals WHERE status = 'pending' AND ${sql}`)[0].n;
  const before = o.rows("SELECT COUNT(*) n FROM approvals WHERE status = 'pending'")[0].n;
  await press('Approve'); need(o.rows("SELECT status FROM offers ORDER BY created_at DESC")[0].status === 'approved', 'approving the offer approves it');
  need(waiting("kind <> 'public_content'") === before - 1 && await page.getByText('Offer and prices:').count() === 1, 'the answered decision left the waiting list and shows as decided');
  await press('Approve'); await go('offer');
  const link2 = await page.getByRole('link', { name: 'Public page is online' }).getAttribute('href');
  const visitor = await (await browser.newContext()).newPage(); watch(visitor, 'plan page');
  for (const [w, hgt] of sizes) {
    await visitor.setViewportSize({ width: w, height: hgt }); await visitor.goto(link2); await settle(visitor);
    const v = await visitor.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('.btn, button, input:not([type=checkbox]):not([tabindex]), textarea')].filter((x) => x.getBoundingClientRect().height < 43.5).length }));
    if (v.over > 0 || v.h1 !== 1 || v.small) problems.push(`plan page ${w}: ${JSON.stringify(v)}`);
    await visitor.screenshot({ path: path.join(shots, `biz-plan-${w}.png`), fullPage: true });
  }
  await visitor.getByLabel('Your name').fill('Asha'); await visitor.getByRole('textbox', { name: 'Email' }).fill('asha@shop.co.in'); await visitor.getByLabel('What do you need?').fill('Do you cover two sites?');
  await visitor.getByLabel('You may reply').check(); await visitor.getByRole('button', { name: 'Send' }).click(); await settle(visitor);
  need(await visitor.getByRole('heading', { name: 'Thank you' }).isVisible() && o.rows("SELECT COUNT(*) n FROM deals WHERE acquisition_channel = 'website'")[0].n === 1, 'the approved public page takes an enquiry into the pipeline');
  await go('approvals');
  const card = page.locator('section.you').first();
  await press('Edit', card.locator('[data-message]').first()); const msg = await page.locator('dialog').getByLabel('Message').inputValue();
  await fill('Message', msg + ' Thank you.'); await press('Save', page.locator('dialog'));
  need(await page.getByText('Thank you.').count() > 0, 'an edited message shows its new text');
  const yes = page.getByRole('button', { name: /^Approve \d+ emails$/ }).first(); await yes.click(); await settle(page);
  need(o.rows("SELECT COUNT(*) n FROM messages WHERE status = 'approved' AND channel = 'email'")[0].n > 1 && o.rows("SELECT COUNT(*) n FROM messages WHERE status = 'approved' AND channel <> 'email'")[0].n === 0, 'approving the emails leaves LinkedIn waiting');
  await go('outreach'); need(await page.getByRole('link', { name: 'Open in Gmail' }).count() > 0 || await page.getByRole('button', { name: 'Copy text and open page' }).count() > 0, 'the approved message is ready to send');
  await press('I sent it'); need(o.rows("SELECT COUNT(*) n FROM messages WHERE status = 'sent'")[0].n === 1, 'marking it sent records one send');
  await press('They replied'); await fill('Paste what they said', 'Yes, interested. Please send the proposal.'); await press('Save', page.locator('dialog'));
  await o.tick(3); need(o.rows('SELECT COUNT(*) n FROM proposals')[0].n === 1, 'an interested reply prepares a proposal by itself');
  await go('approvals'); await press('Approve'); await go('money'); await press('I sent it');
  await press('They accepted'); await fill('How did they accept?', 'Email on 5 Jan'); await press('Save', page.locator('dialog'));
  need(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Won'")[0].n === 0, 'accepted but unpaid is not won');
  await press('Record payment'); await fill('Bank or UPI reference', 'TEST-REF-1'); await press('Save', page.locator('dialog'));
  need(o.rows("SELECT COUNT(*) n FROM deals WHERE stage = 'Won'")[0].n === 1, 'accepted and paid is won');
  await o.tick(2); const cu = o.rows('SELECT * FROM customers')[0]; need(!!cu, 'the client workspace was created');
  if (cu) {
    await go('company/' + cu.company_id); await press('Fill in answers');
    for (const el of await page.locator('dialog textarea').all()) await el.fill('Given by the client');
    await page.locator('dialog').getByLabel('How they agreed to share this').fill('Agreed by email'); await press('Save', page.locator('dialog'));
    await o.tick(3); need(o.rows('SELECT COUNT(*) n FROM deliverables')[0].n > 0, 'the first month of work is planned');
    const plan = () => o.rows('SELECT status, renews_on FROM subscriptions')[0], until = plan().renews_on;
    await go('company/' + cu.company_id); await press('Pause'); need(plan().status === 'paused', 'a plan can be paused'); await press('Go on'); need(plan().status === 'active', 'and go on');
    await press('Renew'); await fill('How did they agree?', 'Email on 5 Jan'); await press('Renew', page.locator('dialog')); need(plan().renews_on > until, 'a plan can be renewed');
    await press('Change plan'); await page.locator('dialog [name=tier]').selectOption('premium'); await press('Prepare', page.locator('dialog')); await o.tick(2); need(o.rows("SELECT COUNT(*) n FROM proposals WHERE status = 'draft'")[0].n === 1, 'a plan change prepares a new proposal');
  }
  await go('crm'); await press('Add'); await page.locator('dialog').getByLabel('Title').count();
  await page.keyboard.press('Escape');
  const file = { name: 'leads.csv', mimeType: 'text/csv', buffer: Buffer.from('name,website,industry\n"Import, One",https://import-one.co.in,Retail\nImport Two,https://import-two.co.in,Clinics\n') };
  await page.locator('input[type=file]').setInputFiles(file); await settle(page);
  need(o.rows("SELECT COUNT(*) n FROM companies WHERE name LIKE 'Import%'")[0].n === 2, 'a CSV import adds its companies');
  await go('settings'); await press('Add a device or person'); await fill('Name', 'Helper phone'); await press('Create', page.locator('dialog')); await page.waitForTimeout(150);
  need(/#key=hq_/.test(await page.locator('dialog').innerText()), 'a new device gets its own one-time link'); await press('Close', page.locator('dialog'));
  { // A phone signs in with a number typed here, and opens the same screens.
    const phone = await (await page.context().browser().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })).newPage();
    phone.on('pageerror', (e) => { throw e; });
    await phone.goto(new URL('/business', page.url()).href); await phone.getByRole('button', { name: 'Get a number' }).click();
    const number = await phone.locator('.pair').innerText();
    await phone.screenshot({ path: 'shots/biz-phone-number.png' });
    await phone.reload(); await phone.locator('.pair').waitFor(); need(await phone.locator('.pair').innerText() === number, 'a phone keeps its number after a reload');
    await page.getByRole('button', { name: 'Connect a phone' }).last().click(); await page.locator('dialog [name=code]').fill(number); await press('Connect', page.locator('dialog'));
    await phone.locator('#nav a').first().waitFor({ timeout: 9000 }); await phone.screenshot({ path: 'shots/biz-phone-in.png' });
    need(await phone.getByRole('link', { name: 'Approvals' }).isVisible(), 'the phone opens Business by itself'); await phone.context().close();
  }
  await press('Sign out'); need(await page.getByRole('heading', { name: 'Sign in on this device' }).isVisible(), 'signing out closes the screens');
  s.close();
}
const sizes = [[390, 844], [820, 1180], [1440, 900]];
const run = (f) => f().catch((e) => problems.push(e.message.split('\n').slice(0, 4).join(' ')));
for (const z of sizes) await run(() => tour('active', z));
for (const z of [sizes[0], sizes[2]]) await run(() => tour(null, z));
await run(() => tour('drafts', sizes[0]));
await run(journey);
await browser.close();
for (const p of [...new Set(problems)]) console.log('FAIL ' + p);
console.log(problems.length ? `${problems.length} problems` : 'PASS business screens');
process.exit(problems.length ? 1 : 0);
