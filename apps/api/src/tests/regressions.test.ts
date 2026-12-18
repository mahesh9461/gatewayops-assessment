import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Server } from 'node:http';

const testSecret = 'gatewayops-regression-test-secret';
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:5432/test';
process.env.REDIS_URL = 'redis://127.0.0.1:6379';
process.env.JWT_SECRET = testSecret;
process.env.PORT = '4000';
process.env.NODE_ENV = 'development';

const { createApp } = require('../app') as typeof import('../app');
const jwt = require('jsonwebtoken') as typeof import('jsonwebtoken');
const { MetricsRepository } = require('../repositories/metrics.repository') as typeof import('../repositories/metrics.repository');
const { MetricsService } = require('../services/metrics.service') as typeof import('../services/metrics.service');
const { createLoginFailureQuery } = require('../repositories/auth.repository') as typeof import('../repositories/auth.repository');
const { calculateRequestsPerMinute } = require('../repositories/rateLimits.repository') as typeof import('../repositories/rateLimits.repository');
const { buildLogsQuery, normalizeLogDateRange } = require('../repositories/logs.repository') as typeof import('../repositories/logs.repository');

let server: Server | undefined;
let baseUrl = '';
let detailedMetricsCalls = 0;
const originalGetDetailedMetrics = MetricsService.prototype.getDetailedMetrics;

before(async () => {
  MetricsService.prototype.getDetailedMetrics = async () => {
    detailedMetricsCalls += 1;
    return {
      total_requests_2xx: 1,
      total_requests_4xx: 0,
      total_requests_5xx: 0,
      peak_rpm: 0,
      slowest_endpoint: { endpoint: '', avg_latency: 0 },
      busiest_service: { name: '', request_count: 0 },
    };
  };

  const runningServer = createApp().listen(0);
  server = runningServer;
  await new Promise<void>((resolve, reject) => {
    runningServer.once('listening', resolve);
    runningServer.once('error', reject);
  });

  const address = runningServer.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server did not bind to a TCP port');
  }
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  MetricsService.prototype.getDetailedMetrics = originalGetDetailedMetrics;
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server?.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('detailed metrics requires authentication and the admin role', async () => {
  const unauthenticated = await fetch(`${baseUrl}/api/v1/metrics/admin/detailed`);
  assert.equal(unauthenticated.status, 401);
  assert.equal(detailedMetricsCalls, 0);

  const viewerToken = jwt.sign({ id: 'viewer', role: 'viewer' }, testSecret);
  const viewerResponse = await fetch(`${baseUrl}/api/v1/metrics/admin/detailed`, {
    headers: { Authorization: `Bearer ${viewerToken}` },
  });
  assert.equal(viewerResponse.status, 403);
  assert.equal(detailedMetricsCalls, 0);

  const adminToken = jwt.sign({ id: 'admin', role: 'admin' }, testSecret);
  const adminResponse = await fetch(`${baseUrl}/api/v1/metrics/admin/detailed`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminResponse.status, 200);
  assert.equal(detailedMetricsCalls, 1);
});

test('summary reads fresh repository results for each requested range', async () => {
  const originalGetSummary = MetricsRepository.prototype.getSummary;
  const requestedRanges: Array<[string | undefined, string | undefined]> = [];

  MetricsRepository.prototype.getSummary = async function (from, to) {
    requestedRanges.push([from, to]);
    return {
      total_requests: requestedRanges.length,
      failed_requests: 0,
      success_rate: 100,
      auth_failures: 0,
      avg_response_time: 0,
      rate_limit_violations: 0,
    };
  };

  try {
    const service = new MetricsService();
    const first = await service.getSummary('2024-06-01', '2024-06-02');
    const second = await service.getSummary('2024-06-02', '2024-06-03');

    assert.equal(first.total_requests, 1);
    assert.equal(second.total_requests, 2);
    assert.deepEqual(requestedRanges, [
      ['2024-06-01', '2024-06-02'],
      ['2024-06-02', '2024-06-03'],
    ]);
  } finally {
    MetricsRepository.prototype.getSummary = originalGetSummary;
  }
});

test('RPM uses the exact elapsed duration, including partial minutes', () => {
  assert.equal(calculateRequestsPerMinute(1000, 90), 666.67);
  assert.equal(calculateRequestsPerMinute(1000, 60), 1000);
  assert.equal(calculateRequestsPerMinute(500, 30), 1000);
});

test('failed-login query includes both supported event types and date bounds', () => {
  const from = '2024-06-01T00:00:00.000Z';
  const to = '2024-06-02T00:00:00.000Z';
  const query = createLoginFailureQuery(from, to).toSQL();

  assert.match(query.sql, /"event_type" in/);
  assert.deepEqual(query.bindings, ['login_failure', 'failed_login', from, to]);
});

test('log service and status-class filters are combined with AND', () => {
  const query = buildLogsQuery({ service: 'payment-service', statusCode: 5 }).toSQL();

  assert.match(query.sql, /"services"\."slug" = \?/);
  assert.match(query.sql, /"api_logs"\."status_code" between \? and \?/);
  assert.doesNotMatch(query.sql, /\bor\b/i);
  assert.deepEqual(query.bindings, ['payment-service', 500, 599]);
});

test('a same-day log date range covers the full UTC day with an exclusive upper bound', () => {
  const dateRange = normalizeLogDateRange('2024-06-01', '2024-06-01');
  assert.deepEqual(dateRange, {
    from: '2024-06-01T00:00:00.000Z',
    to: '2024-06-02T00:00:00.000Z',
    toExclusive: true,
  });

  const query = buildLogsQuery({ from: '2024-06-01', to: '2024-06-01' }).toSQL();
  assert.match(query.sql, /"api_logs"\."created_at" >= \?/);
  assert.match(query.sql, /"api_logs"\."created_at" < \?/);
});
