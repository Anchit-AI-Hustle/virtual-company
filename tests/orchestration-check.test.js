'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { checkOrchestration } = require('../scripts/orchestration-check');

const env = {
  PAPERCLIP_URL: 'https://paperclip.example.test',
  PAPERCLIP_COMPANY_ID: '00000000-0000-4000-8000-000000000001',
  PAPERCLIP_API_KEY: 'paperclip-test-key',
  AUTOGPT_URL: 'http://127.0.0.1:8006',
  AUTOGPT_API_KEY: 'autogpt-test-key',
};

test('authenticated reads use the documented paths and redact upstream data', async () => {
  const seen = [];
  const report = await checkOrchestration(env, async (url, options) => {
    seen.push([url.href, options.headers, options.redirect]);
    return Response.json([{ id: 'provider-entry', private: 'never emit' }]);
  });
  assert.deepEqual(seen, [
    [`https://paperclip.example.test/api/companies/${env.PAPERCLIP_COMPANY_ID}/agents`,
      { Accept: 'application/json', Authorization: 'Bearer paperclip-test-key' }, 'manual'],
    ['http://127.0.0.1:8006/external-api/v1/blocks',
      { Accept: 'application/json', 'X-API-Key': 'autogpt-test-key' }, 'manual'],
  ]);
  assert.equal(report.ready, true);
  assert.deepEqual(report.checks.map(check => check.count), [1, 1]);
  assert.doesNotMatch(JSON.stringify(report), /provider-entry|test-key|never emit/);
});

test('missing configuration, invalid origins and invalid company IDs block outbound calls', async () => {
  const fetchUnreachable = () => assert.fail('Unexpected outbound request');
  const missing = await checkOrchestration({}, fetchUnreachable);
  assert.equal(missing.ready, false);
  assert.deepEqual(missing.checks.map(check => check.reason), Array(2).fill('missing_configuration'));
  const missingCompany = await checkOrchestration({ PAPERCLIP_URL: env.PAPERCLIP_URL, PAPERCLIP_API_KEY: 'test' }, fetchUnreachable);
  assert.deepEqual(missingCompany.checks[0].missing, ['PAPERCLIP_COMPANY_ID']);
  const invalid = await checkOrchestration({
    ...env,
    PAPERCLIP_COMPANY_ID: '../invalid',
    AUTOGPT_URL: 'http://autogpt.example.test',
  }, fetchUnreachable);
  assert.deepEqual(invalid.checks.map(check => check.reason), Array(2).fill('invalid_configuration'));
});

test('independent checks distinguish auth, permissions, quota, redirects and malformed JSON', async () => {
  const attempts = [
    [new Response('private error', { status: 401 }), 'authentication_failed'],
    [new Response('private error', { status: 403 }), 'permission_denied'],
    [new Response('private error', { status: 429 }), 'rate_limited'],
    [Response.redirect('https://other.example.test'), 'unexpected_http_status'],
    [new Response('<html>login</html>'), 'invalid_response'],
    [Response.json([{ error: 'private error' }]), 'invalid_response'],
  ];
  for (const [response, reason] of attempts) {
    const report = await checkOrchestration(env, async url => (
      url.hostname === '127.0.0.1' ? response : Response.json([])
    ));
    assert.equal(report.ready, false);
    assert.equal(report.checks[0].status, 'ready');
    assert.equal(report.checks[1].reason, reason);
    assert.doesNotMatch(JSON.stringify(report), /private error|other.example.test/);
  }
});

test('bounds an unresponsive call and distinguishes network failure', async () => {
  const keepAlive = setInterval(() => {}, 50);
  try {
    const report = await checkOrchestration(env, async (url, { signal }) => {
      if (url.hostname === '127.0.0.1') throw new TypeError('private URL');
      await new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    }, 20);
    assert.deepEqual(report.checks.map(check => check.reason), ['timeout', 'network_error']);
    assert.doesNotMatch(JSON.stringify(report), /private URL/);
  } finally {
    clearInterval(keepAlive);
  }
});
