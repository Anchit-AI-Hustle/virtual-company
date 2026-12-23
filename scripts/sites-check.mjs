#!/usr/bin/env node
// Browser check of every product site and the idea pages at phone, tablet and desktop widths, then
// one real use of each product: check a site, sign a work order, grade a tech pack, save PDFs.
// Usage: NODE_PATH=<dir with playwright>/node_modules node scripts/sites-check.mjs [--local 8787] [--enquire]
//   --local:   send every address to `wrangler dev` on that port (run it with `routes` removed)
//   --enquire: also send a test enquiry. Local only, so test records never reach the real store.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { SITES, HQ_HOST, hostOf } from '../sites/registry.mjs';
import { stripHostingScripts } from './qa-check.js';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2), port = args.includes('--local') ? args[args.indexOf('--local') + 1] : null;
const enquire = port && args.includes('--enquire');
const root = path.join(import.meta.dirname, '..'), shots = path.join(root, 'shots');
fs.mkdirSync(shots, { recursive: true });
const at = (host, p = '/') => (port ? `http://${host}${p}` : `https://${host}${p}`);
// The full browser, not the headless shell: only it honours the flag that lets sign-in work over local http.
const browser = await chromium.launch(port ? { channel: 'chromium', args: [`--host-resolver-rules=MAP *.anchit-tandon.com 127.0.0.1:${port}`, '--no-proxy-server', `--unsafely-treat-insecure-origin-as-secure=http://${HQ_HOST}`] } : {});
const problems = [], WIDTHS = [[390, 844], [820, 1180], [1440, 900]];
const ok = (cond, what) => { if (!cond) problems.push(what); console.log((cond ? 'ok    ' : 'FAIL  ') + what); };

async function open(ctx, url, tag) {
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g(oogleapis|static)\.com|api\.github\.com/.test(m.text() + m.location().url)) problems.push(`${tag} console: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`${tag} error: ${e.message}`));
  if (!port) await page.route('**/*', async (r) => { if (r.request().resourceType() !== 'document') return r.continue(); const res = await r.fetch(); return r.fulfill({ response: res, body: stripHostingScripts(await res.text()) }); });
  const res = await page.goto(url); await page.waitForLoadState('networkidle');
  if (res.status() !== 200) problems.push(`${tag}: HTTP ${res.status()}`);
  return page;
}
async function look(page, tag) {
  const f = await page.evaluate(() => {
    const vis = (e) => e.offsetParent && e.getBoundingClientRect().width > 1;
    return { over: document.documentElement.scrollWidth - innerWidth, h1: document.querySelectorAll('h1').length,
      small: [...document.querySelectorAll('button, select, input:not([type=checkbox]), a.button, summary')].filter((e) => vis(e) && e.getBoundingClientRect().height < 43.5).map((e) => e.id || e.textContent.trim().slice(0, 30)).slice(0, 5),
      odd: (document.body.innerText.match(/\bundefined\b|\bNaN\b|\[object|\{\{/g) || []).length };
  });
  if (f.over > 0) problems.push(`${tag}: overflows by ${f.over}px`);
  if (f.h1 !== 1) problems.push(`${tag}: ${f.h1} main headings`);
  if (f.small.length) problems.push(`${tag}: controls under 44px: ${f.small.join(', ')}`);
  if (f.odd) problems.push(`${tag}: shows a broken value`);
  await page.screenshot({ path: path.join(shots, `site-${tag.replace(/[^a-z0-9]+/gi, '-')}.png`), fullPage: true });
}

const pages = [...SITES.flatMap((s) => s.pages.map((p) => [hostOf(s), '/' + p])), [HQ_HOST, '/ideas/'], ...SITES.flatMap((s) => [[HQ_HOST, `/ideas/${s.ideaId}/`], [HQ_HOST, `/ideas/${s.ideaId}/case-study/`]]), [HQ_HOST, '/ideas/ach-batch/'], [HQ_HOST, '/ideas/ach-batch/case-study/'], [HQ_HOST, '/ideas/bookkeeping/'], [HQ_HOST, '/ideas/class-pass/case-study/']];
for (const [width, height] of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000 });
  for (const [host, p] of new Map(pages.map((x) => [x.join(''), x])).values()) {
    const tag = `${width} ${host.split('.')[0]}${p}`, page = await open(ctx, at(host, p), tag); await look(page, tag); await page.close();
  }
  await ctx.close();
}
console.log(`Looked at ${pages.length} pages at 3 widths`);

// Work Order Maker: fill, sign, reload, edit after signing, PDF.
for (const [width, height] of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'en-IN' }), t = `${width} work order`;
  const p = await open(ctx, at('work-order.anchit-tandon.com'), t);
  await p.fill('#bizName', 'Test Plumbing'); await p.fill('#customer', 'Test Customer'); await p.fill('#work', 'Replace the leaking pipe under the sink and test it. '.repeat(12)); await p.fill('#address', '12 Test Road');
  await p.fill('#what0', 'Pipe repair'); await p.fill('#qty0', '3'); await p.fill('#rate0', '19.99'); await p.fill('#tax', '18');
  ok(/70\.76/.test(await p.textContent('#total')), `${t}: 3 x 19.99 + 18% = 70.76 (${await p.textContent('#total')})`);
  await p.locator('#pad').scrollIntoViewIfNeeded(); const b = await p.locator('#pad').boundingBox();
  await p.mouse.move(b.x + 30, b.y + 40); await p.mouse.down(); await p.mouse.move(b.x + 90, b.y + 80, { steps: 5 }); await p.mouse.move(b.x + 160, b.y + 30, { steps: 5 }); await p.mouse.up();
  ok(!/Not signed|Edited/.test(await p.textContent('#signedAt')), `${t}: signature records the time`);
  await p.waitForTimeout(400); await p.reload(); await p.waitForLoadState('networkidle');
  ok((await p.inputValue('#customer')) === 'Test Customer' && !/Not signed/.test(await p.textContent('#signedAt')), `${t}: still there after a reload`);
  await p.fill('#rate0', '25');
  ok(/Edited after signing/.test(await p.textContent('#signedAt')), `${t}: a change after signing is declared`);
  await look(p, `${t} filled`);
  await p.emulateMedia({ media: 'print' }); await p.pdf({ path: path.join(shots, `work-order-${width}.pdf`), preferCSSPageSize: true }); await p.emulateMedia({ media: null });
  await p.click('#new'); ok((await p.inputValue('#number')) === 'WO-002' && (await p.inputValue('#bizName')) === 'Test Plumbing', `${t}: a new one keeps the business and counts up`);
  await p.click('#remove'); await p.click('#remove'); ok((await p.inputValue('#number')) === 'WO-001', `${t}: delete needs two taps and goes back to the last one`);
  await ctx.close();
}
// Tech Pack Builder: example, grading, fixed size, units, picture, PDF.
for (const [width, height] of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height } }), t = `${width} tech pack`;
  const p = await open(ctx, at('tech-pack.anchit-tandon.com'), t);
  await p.fill('#style', 'Test Tee'); await p.fill('#notes', 'Fold flat, one per bag. '.repeat(20)); await p.click('#useStarter');
  const cell = (size) => p.locator(`#spec tbody tr`).first().getByLabel(new RegExp(`^Size ${size},`));
  ok((await cell('XS').inputValue()) === '48' && (await cell('XL').inputValue()) === '58', `${t}: chest 53 graded by 2.5 gives 48 to 58`);
  await cell('L').fill('56'); await cell('M').fill('54'); await cell('M').blur();
  ok((await cell('L').inputValue()) === '56' && (await cell('XL').inputValue()) === '59', `${t}: a typed size stays fixed while the rest follow`);
  await p.selectOption('#unit', 'in'); ok((await cell('M').inputValue()) === '21.26', `${t}: 54 cm becomes 21.26 in (${await cell('M').inputValue()})`);
  await p.setInputFiles('#picFront', path.join(root, 'tests/fixtures/tee.png')); await p.waitForSelector('#sketches img');
  await p.waitForTimeout(400); await p.reload(); await p.waitForLoadState('networkidle');
  ok((await p.inputValue('#style')) === 'Test Tee' && (await p.locator('#sketches img').count()) === 1, `${t}: still there after a reload`);
  await look(p, `${t} filled`);
  await p.emulateMedia({ media: 'print' }); await p.evaluate(() => window.preparePrint(document.getElementById('tp')));
  ok(await p.evaluate(() => { const b = document.querySelector('#sketches img').getBoundingClientRect(); return b.width > 100 && b.left >= 0 && b.right <= innerWidth + 1; }), `${t}: the sketch is on the printed page`);
  await p.pdf({ path: path.join(shots, `tech-pack-${width}.pdf`), preferCSSPageSize: true });
  await ctx.close();
}
// Two tabs of the same tool, damaged saved data, and the measurement rules.
{
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 900 } }), u = at('work-order.anchit-tandon.com');
  const a = await open(ctx, u, 'two tabs A'); await a.fill('#customer', 'First'); await a.waitForTimeout(400);
  const b = await open(ctx, u, 'two tabs B'); await b.click('#new'); await b.fill('#customer', 'Second'); await b.waitForTimeout(400);
  await a.fill('#work', 'Edited in A'); await a.waitForTimeout(400); await a.goto(at('work-order.anchit-tandon.com', '/privacy/')); await b.close(); await a.goto(u);
  const names = await a.locator('#jobs option').allTextContents();
  ok(names.length === 2 && names.some((n) => /First/.test(n)) && names.some((n) => /Second/.test(n)), `work order: two tabs keep both jobs (${names.join(' | ')})`);
  await a.click('#new'); await a.click('#typed'); ok(/Type the name/.test(await a.textContent('#typedHelp')), 'work order: signing without a name is explained');
  await a.fill('#signer', 'A Person'); await a.click('#typed'); ok(!/Not signed|Edited/.test(await a.textContent('#signedAt')), 'work order: can be signed from the keyboard');
  await a.fill('#signer', 'Someone Else'); ok(/Edited after signing/.test(await a.textContent('#signedAt')), 'work order: changing the signer after signing is declared');
  await a.fill('#qty0', '0.5'); await a.fill('#rate0', '2.01'); await a.fill('#tax', '150');
  ok(/1\.01/.test(await a.textContent('#subtotal')) && (await a.inputValue('#tax')) === '100', 'work order: half a cent rounds up, and tax stops at 100');
  for (const bad of ['{"items":[null,{"id":"x","number":"WO-007"}]}', '{"items":[{"id":"y"', '7']) { await a.evaluate((v) => localStorage.setItem('work-orders-v1', v), bad); await a.goto(at('work-order.anchit-tandon.com', '/privacy/')); await a.evaluate((v) => localStorage.setItem('work-orders-v1', v), bad); await a.goto(u); ok(/^WO-\d+$/.test(await a.inputValue('#number')), `work order: opens with damaged saved data ${bad.slice(0, 14)}`); }
  ok((await a.evaluate(() => localStorage.getItem('work-orders-v1-unreadable'))) !== null, 'work order: unreadable data is kept, not thrown away');
  await ctx.close();
}
{
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } }), p = await open(ctx, at('tech-pack.anchit-tandon.com'), 'tech pack rules');
  const row = () => p.locator('#spec tbody tr').first(), get = async () => Object.fromEntries(await row().locator('input').evaluateAll((l) => l.map((i) => [i.getAttribute('aria-label').split(',')[0], i.value])));
  await p.click('#useStarter'); const start = await get();
  await p.selectOption('#unit', 'in'); await p.selectOption('#unit', 'cm'); ok(JSON.stringify(await get()) === JSON.stringify(start), 'tech pack: inches and back changes nothing');
  await p.fill('#sizes', 'S, L, XL'); await p.locator('#sizes').blur(); let v = await get();
  ok(v['Size S'] === start['Size S'] && v['Size L'] === start['Size L'] && v['Size XL'] === start['Size XL'], `tech pack: removing the sample size keeps every other number (${v['Size S']}, ${v['Size L']}, ${v['Size XL']})`);
  await p.fill('#sizes', '8, 10, 12'); await p.locator('#sizes').blur(); v = await get();
  ok(v['Size 8'] === start['Size S'] && v['Size 12'] === start['Size XL'], 'tech pack: renamed sizes keep their numbers');
  await p.fill('#sizes', Array.from({ length: 16 }, (_, i) => i + 1).join(',')); await p.locator('#sizes').blur(); ok((await p.inputValue('#sizes')).split(',').length === 14, 'tech pack: a 15th size is visibly dropped');
  await ctx.close();
}
// WordPress Care Plan: bad address is explained; the form explains, then sends.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }), p = await open(ctx, at('wp-care.anchit-tandon.com'), 'wp-care use');
  await p.click('#check button'); ok((await p.textContent('#slip-say')).trim() !== 'The result appears here.', 'wp-care: an empty check is explained: ' + (await p.textContent('#slip-say')).trim());
  await p.click('form.enquiry button[type=submit]'); ok(await p.locator('#e-name').isVisible(), 'wp-care: an empty form says what is missing');
  if (enquire) {
    await p.fill('#f-name', 'Test Person'); await p.fill('#f-email', 'test@example.com'); await p.fill('#f-website', 'example.com'); await p.check('#f-consent');
    await p.click('form.enquiry button[type=submit]'); await p.waitForSelector('form.enquiry .result:not([hidden])');
    ok(/WC-/.test(await p.textContent('.result')), 'wp-care: enquiry gets a reference: ' + (await p.textContent('.result')).trim());
  }
  await p.screenshot({ path: path.join(shots, 'wp-care-used.png'), fullPage: true }); await ctx.close();
}
// HQ: the public office, then what a signed-out phone, tablet and computer see on Business.
for (const [width, height] of WIDTHS) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: width < 1000 }), t = `${width} hq`;
  const p = await open(ctx, at(HQ_HOST), t); await p.waitForTimeout(1500);
  ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${t}: office fits the screen`);
  const link = p.locator('a[href="/business"]').filter({ visible: true }).first();
  ok(await link.count() === 1, `${t}: Business is on the page`);
  await p.screenshot({ path: path.join(shots, `hq-${width}.png`), fullPage: true });
  await link.click(); await p.getByRole('button', { name: 'Get a number' }).click();
  const code = p.getByText(/^\d{4} ?\d{4}$/).first(); await code.waitFor({ timeout: 10000 }).catch(() => {});
  ok(await code.count() === 1, `${t}: Business opens and shows a sign-in number`);
  ok((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, `${t}: Business fits the screen`);
  await p.screenshot({ path: path.join(shots, `hq-business-${width}.png`), fullPage: true }); await ctx.close();
}
await browser.close();
console.log(problems.length ? '\n' + problems.length + ' problems\n' + problems.join('\n') : '\nNo problems found');
process.exit(problems.length ? 1 : 0);
