// Alerts for new approvals. The push services are played by a stand-in that decrypts what it is sent
// the way a phone would.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as wc, createECDH, createDecipheriv, hkdfSync } from 'node:crypto';
import { office, upTo } from './helpers/business.mjs';
import { encrypt, sendAlerts, unb64, b64, LIVE_DATA } from '../business/push.mjs';
import { dump } from '../business/edge.mjs';
import { Clock } from '../business/clock.mjs';

const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const no = (r, status, re) => { assert.equal(r.status, status, JSON.stringify(r.data)); if (re) assert.match(r.data.error, re); };

function phone(n = 1, host = 'fcm.googleapis.com') {
  const ec = createECDH('prime256v1'); ec.generateKeys();
  const auth = wc.getRandomValues(new Uint8Array(16));
  return { sub: { endpoint: `https://${host}/fcm/send/device-${n}`, p256dh: b64(ec.getPublicKey()), auth: b64(auth) },
    read(body) {
      const b = Buffer.from(body), salt = b.subarray(0, 16), from = b.subarray(21, 21 + b[20]), sealed = b.subarray(21 + b[20]);
      const secret = Buffer.from(hkdfSync('sha256', ec.computeSecret(from), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ec.getPublicKey(), from]), 32));
      const part = (info, n) => Buffer.from(hkdfSync('sha256', secret, salt, Buffer.from(info), n));
      const d = createDecipheriv('aes-128-gcm', part('Content-Encoding: aes128gcm\0', 16), part('Content-Encoding: nonce\0', 12)); d.setAuthTag(sealed.subarray(-16));
      const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
      assert.equal(plain.at(-1), 2); return JSON.parse(plain.subarray(0, -1));
    } };
}
// An office whose push services answer `status` and whose office page lists `issues`.
async function start(opt = {}) {
  const net = { status: 201, issues: [], sent: [] };
  const o = await office({ ...opt, fetch: async (u, init) => {
    if (u === LIVE_DATA) return net.issues ? new Response(JSON.stringify({ approvals: net.issues.map((n) => ({ status: 'pending', issueUrl: 'https://github.com/x/y/issues/' + n })) })) : new Response('', { status: 503 });
    if (init && init.method === 'POST') { if (net.status === 'down') throw new TypeError('no network'); net.sent.push({ u, ...init }); return new Response(null, { status: net.status }); }
    return new Response('ok');
  } });
  return Object.assign(o, { net, alerts: () => sendAlerts(o.env, o.t), ask: (n, title = 'Secret Client Ltd') => { for (let i = 0; i < n; i++) o.db.raw.prepare("INSERT INTO approvals (id, kind, ref_table, ref_id, title, snapshot, created_at) VALUES (?, 'message', 'messages', ?, ?, 'x', ?)").run(`ap${o.k = (o.k || 0) + 1}`, 'm' + o.k, title, new Date(o.t + o.k).toISOString()); } });
}

test('the message matches the published example of the standard (RFC 8291, appendix A)', async () => {
  const pub = unb64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk = { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' };
  const alg = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { publicKey: await wc.subtle.importKey('raw', pub, alg, true, []), privateKey: await wc.subtle.importKey('jwk', jwk, alg, false, ['deriveBits']) };
  const out = await encrypt('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg', { salt: unb64('DGv6ra1nlYgDCS1FRnbzlw'), pair });
  assert.equal(b64(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('turning alerts on sends one at once, signed by HQ and readable only by that device', async () => {
  const o = await start(), p = phone(); o.ask(2);
  const { key } = ok(await o.get('view/alerts'));
  assert.equal(ok(await o.do('alerts_on', p.sub)).first, 'sent');
  const m = o.net.sent[0], [, token, k] = m.headers.authorization.match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(k, key);
  const [a, b, sig] = token.split('.');
  assert.ok(await wc.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await wc.subtle.importKey('raw', unb64(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']), unb64(sig), Buffer.from(a + '.' + b)));
  const claims = JSON.parse(Buffer.from(b, 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp * 1000 > o.t && claims.exp * 1000 <= o.t + 86400000);
  assert.deepEqual(p.read(m.body), { title: 'Alerts are on', body: '2 things to approve right now.', url: '/business#approvals' });
  ok(await o.do('alerts_on', p.sub));
  assert.equal(o.net.sent.length, 1, 'opening HQ again does not send another');
  assert.equal((await o.get('view/alerts')).data.key, key, 'the key stays the same');
});

test('each new approval is announced once, together, at most every half hour, with no names', async () => {
  const o = await start(), p = phone(); o.ask(3);
  ok(await o.do('alerts_on', p.sub)); o.net.sent.length = 0;
  assert.equal(await o.alerts(), 0, 'what was already waiting is not new');
  o.ask(2); assert.equal(await o.alerts(), 1);
  const said = p.read(o.net.sent[0].body);
  assert.deepEqual(said, { title: '2 things to approve', body: '5 are waiting in all. Tap to review.', url: '/business#approvals' });
  assert.ok(!JSON.stringify(said).includes('Secret'));
  assert.equal(await o.alerts(), 0);
  o.ask(1); o.t += 10 * 60000; assert.equal(await o.alerts(), 0, 'held back');
  o.t += 25 * 60000; assert.equal(await o.alerts(), 1);
  assert.equal(p.read(o.net.sent[1].body).title, '1 thing to approve');
  o.ask(1); o.t += 3600000; o.db.raw.exec("UPDATE approvals SET status = 'withdrawn' WHERE status = 'pending'");
  assert.equal(await o.alerts(), 0, 'gone before it was announced');
});

test('a new decision on the office page is announced too', async () => {
  const o = await start(), p = phone(); o.net.issues = [7];
  ok(await o.do('alerts_on', p.sub)); o.net.sent.length = 0;
  assert.equal(await o.alerts(), 0);
  o.net.issues = null; assert.equal(await o.alerts(), 0, 'the list could not be read');
  o.net.issues = [7, 9]; assert.equal(await o.alerts(), 1);
  assert.deepEqual(p.read(o.net.sent[0].body), { title: '1 thing to approve', body: '2 are waiting in all. Tap to review.', url: '/#decisions' });
  o.t += 3600000; assert.equal(await o.alerts(), 0);
});

test('a failed send is tried again, a dropped device is forgotten, and a refusal is shown', async () => {
  const o = await start(), p = phone();
  ok(await o.do('alerts_on', p.sub)); o.ask(1);
  const error = console.error; console.error = () => {};
  try {
    o.net.status = 'down'; assert.equal(await o.alerts(), 0);
    o.net.status = 503; assert.equal(await o.alerts(), 0);
    o.net.status = 201; assert.equal(await o.alerts(), 1);
    o.ask(1); o.t += 3600000; o.net.status = 403; await o.alerts();
    assert.equal(ok(await o.get('view/alerts')).devices[0].problem, 'refused');
    o.ask(1); o.t += 3600000; o.net.status = 410; await o.alerts();
    assert.equal(o.rows('SELECT * FROM push_devices').length, 0);
    assert.equal(ok(await o.do('alerts_on', p.sub)).first, 'gone');
  } finally { console.error = error; }
});

test('alerts stop with the sign-in, and only the owner can have them', async () => {
  const o = await start(), a = phone(1), b = phone(2, 'web.push.apple.com');
  ok(await o.do('alerts_on', a.sub));
  const second = ok(await o.do('new_key', { label: 'My phone', role: 'owner' })), cookie = await o.signIn(second.key);
  ok(await o.do('alerts_on', b.sub, { cookie }));
  assert.deepEqual(ok(await o.get('view/alerts')).devices.map((d) => d.label), ['First device', 'My phone']);
  o.net.sent.length = 0; o.ask(1); assert.equal(await o.alerts(), 2);
  ok(await o.do('revoke_key', { id: second.id }));
  o.t += 3600000; o.ask(1); assert.equal(await o.alerts(), 1);
  assert.equal(o.net.sent.at(-1).u, a.sub.endpoint);
  const viewer = await o.signIn(ok(await o.do('new_key', { label: 'Viewer', role: 'viewer' })).key);
  no(await o.do('alerts_on', b.sub, { cookie: viewer }), 403); no(await o.get('view/alerts', { cookie: viewer }), 403); no(await o.do('alerts_on', b.sub, { cookie: 'x=1' }), 401);
  ok(await o.call('POST', 'signout', {}));
  o.t += 3600000; o.ask(1); assert.equal(await o.alerts(), 0);
  assert.equal(o.rows('SELECT * FROM push_devices WHERE endpoint = ?', a.sub.endpoint).length, 0);
});

test('off means off, the test button needs alerts on, and HQ sends only to real push services', async () => {
  const o = await start(), p = phone();
  no(await o.do('alerts_test', { endpoint: p.sub.endpoint }), 404);
  for (const endpoint of ['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'nonsense', undefined]) no(await o.do('alerts_on', { ...p.sub, endpoint }), 400);
  no(await o.do('alerts_on', { ...p.sub, auth: 'short' }), 400);
  ok(await o.do('alerts_on', p.sub));
  assert.equal(ok(await o.do('alerts_test', { endpoint: p.sub.endpoint })).first, 'sent');
  ok(await o.do('alerts_off', { endpoint: p.sub.endpoint }));
  o.net.sent.length = 0; o.ask(1); assert.equal(await o.alerts(), 0);
});

test('the private key and device addresses stay out of every backup, list and log', async () => {
  const o = await start(), p = phone();
  ok(await o.do('alerts_on', p.sub));
  const secret = JSON.parse(o.rows('SELECT private FROM push_keys')[0].private).d;
  for (const text of [JSON.stringify(await dump(o.db)), JSON.stringify((await o.get('view/alerts')).data), JSON.stringify((await o.get('view/settings')).data)]) { assert.ok(!text.includes(secret)); assert.ok(!text.includes(p.sub.endpoint)); }
});

test('the clock announces what the agents hand in', async () => {
  const o = await start(), p = phone();
  ok(await o.do('alerts_on', p.sub)); o.net.sent.length = 0;
  await upTo(o, 'offer');
  await new Clock({ storage: { getAlarm: async () => null, setAlarm: async () => {} } }, o.env).alarm();
  assert.equal(p.read(o.net.sent[0].body).title, '1 thing to approve');
});
