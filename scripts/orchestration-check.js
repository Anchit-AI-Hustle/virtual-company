'use strict';

const { performance } = require('node:perf_hooks');

const SERVICES = [
  {
    name: 'paperclip',
    urlEnv: 'PAPERCLIP_URL',
    keyEnv: 'PAPERCLIP_API_KEY',
    request(env, key) {
      const companyId = env.PAPERCLIP_COMPANY_ID;
      if (!companyId) return null;
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(companyId)) {
        throw new Error('Invalid company ID');
      }
      return {
        path: `/api/companies/${companyId}/agents`,
        headers: { Authorization: `Bearer ${key}` },
      };
    },
  },
  {
    name: 'autogpt',
    urlEnv: 'AUTOGPT_URL',
    keyEnv: 'AUTOGPT_API_KEY',
    request(_env, key) {
      return {
        path: '/external-api/v1/blocks',
        headers: { 'X-API-Key': key },
      };
    },
  },
];

function serviceUrl(value, path) {
  const url = new URL(value);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Invalid service origin');
  }
  return new URL(path, url);
}

async function probe(service, env, fetchImpl, timeoutMs) {
  const started = performance.now();
  const result = (status, reason, details) => ({
    service: service.name,
    status,
    reason,
    durationMs: Math.round(performance.now() - started),
    ...details,
  });

  const origin = env[service.urlEnv];
  const key = env[service.keyEnv];
  if (!origin || !key) {
    return result('blocked', 'missing_configuration', {
      missing: [service.urlEnv, service.keyEnv].filter(name => !env[name]),
    });
  }

  let url;
  let request;
  try {
    request = service.request(env, key);
    if (!request) {
      return result('blocked', 'missing_configuration', { missing: ['PAPERCLIP_COMPANY_ID'] });
    }
    url = serviceUrl(origin, request.path);
  } catch {
    return result('blocked', 'invalid_configuration');
  }

  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json', ...request.headers },
      redirect: 'manual',
      signal,
    });
    const httpStatus = response.status;
    if (!response.ok) {
      await response.body?.cancel();
      const reasons = { 401: 'authentication_failed', 403: 'permission_denied', 429: 'rate_limited' };
      const reason = reasons[httpStatus] ?? 'unexpected_http_status';
      return result('failed', reason, { httpStatus });
    }
    const entries = await response.json();
    if (!Array.isArray(entries) || entries.some(entry => typeof entry?.id !== 'string')) {
      return result('failed', 'invalid_response', { httpStatus });
    }
    return result('ready', 'authenticated_read_succeeded', { httpStatus, count: entries.length });
  } catch (error) {
    if (signal.aborted) return result('failed', 'timeout');
    if (error instanceof SyntaxError) return result('failed', 'invalid_response');
    return result('failed', 'network_error');
  }
}

async function checkOrchestration(env = process.env, fetchImpl = fetch, timeoutMs = 5000) {
  const checks = await Promise.all(SERVICES.map(service => probe(service, env, fetchImpl, timeoutMs)));
  return {
    schemaVersion: 1,
    checkedAt: new Date().toISOString(),
    ready: checks.every(check => check.status === 'ready'),
    checks,
  };
}

if (require.main === module) {
  checkOrchestration().then(report => {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.ready ? 0 : 1;
  });
}

module.exports = { checkOrchestration };
