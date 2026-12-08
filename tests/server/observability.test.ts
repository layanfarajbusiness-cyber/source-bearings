/**
 * What the observability package must not do.
 *
 * Most of these tests are about absence rather than presence. A log pipeline is
 * a place data goes and stays, usually somewhere more people can read than the
 * database it came from, so the interesting failures are all "this reached the
 * log line and should not have" — and none of them are visible by reading a
 * call site, because the call site looks perfectly reasonable.
 */
import { describe, expect, it } from 'vitest';

import {
  applyAuditPolicy,
  childCorrelationId,
  createLogger,
  createMetricsRegistry,
  createTracer,
  enforceAuditPolicy,
  isForbiddenField,
  resolveCorrelationId,
  statusClass,
} from '@procli/observability';

function captureLogger(context: Record<string, unknown> = {}) {
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger({
    context: { service: 'procli-test', ...context },
    minimumLevel: 'debug',
    sink: (line) => lines.push(JSON.parse(line) as Record<string, unknown>),
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });

  return { logger, lines };
}

describe('the logger refuses the fields Phase 3 forbids', () => {
  it('drops an authorization header', () => {
    const { logger, lines } = captureLogger();
    logger.info('request', { authorization: 'Bearer abc.def.ghi' });

    expect(lines[0]?.authorization).toBe('[REDACTED]');
  });

  it('drops an invitation token however the field is spelled', () => {
    const { logger, lines } = captureLogger();
    logger.info('invitation', {
      invitationToken: 'tok_live_1234567890',
      token: 'plain',
      tokenHash: 'abc',
    });

    expect(lines[0]?.invitationToken).toBe('[REDACTED]');
    expect(lines[0]?.token).toBe('[REDACTED]');
    expect(lines[0]?.tokenHash).toBe('[REDACTED]');
  });

  it('strips the query from a signed download URL', () => {
    // The grant lives in the query string, so a URL logged whole is a
    // credential logged whole. The path still identifies the object.
    const { logger, lines } = captureLogger();
    logger.info('download', { location: 'https://files.example.com/pack.zip?sig=abc123&exp=999' });

    expect(lines[0]?.location).toBe('https://files.example.com/pack.zip?[REDACTED]');
  });

  it('caps a long value so repository file contents cannot arrive by another name', () => {
    // File contents do not turn up in a field called fileContents. They turn up
    // as an unexpectedly long string in a field with an innocent name.
    const { logger, lines } = captureLogger();
    logger.info('analysis', { note: 'x'.repeat(5000) });

    expect(String(lines[0]?.note)).toHaveLength(512 + '…[truncated]'.length);
  });

  it('redacts a credential embedded in an otherwise ordinary string', () => {
    const { logger, lines } = captureLogger();
    const key = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');
    logger.warn('config', { note: `failed for ${key}` });

    expect(String(lines[0]?.note)).not.toContain(key);
  });

  it('logs an error without its stack', () => {
    // A stack carries absolute paths and sometimes the values that caused the
    // throw. The name and message are what an operator acts on.
    const { logger, lines } = captureLogger();
    logger.error('failed', { error: new TypeError('bad input') });

    expect(lines[0]?.error).toEqual({ name: 'TypeError', message: 'bad input' });
  });

  it('does not serialize an unexpected object type', () => {
    const { logger, lines } = captureLogger();
    logger.info('upload', { body: Buffer.from('secret bytes') });

    expect(JSON.stringify(lines[0])).not.toContain('secret bytes');
  });

  it('applies the same rules to nested fields', () => {
    const { logger, lines } = captureLogger();
    logger.info('webhook', { provider: { name: 'clerk', signingSecret: 'whsec_live' } });

    expect(lines[0]?.provider).toMatchObject({ name: 'clerk', signingSecret: '[REDACTED]' });
  });

  it('carries the bound context onto every line', () => {
    const { logger, lines } = captureLogger({ correlationId: 'corr_1', tenantId: 'ten_1' });
    logger.child({ jobId: 'job_1' }).info('claimed');

    expect(lines[0]).toMatchObject({
      service: 'procli-test',
      correlationId: 'corr_1',
      tenantId: 'ten_1',
      jobId: 'job_1',
      event: 'claimed',
      level: 'info',
    });
  });

  it('honours the level threshold', () => {
    const lines: string[] = [];
    const logger = createLogger({
      context: { service: 'procli-test' },
      minimumLevel: 'warn',
      sink: (line) => lines.push(line),
    });

    logger.info('quiet');
    logger.error('loud');

    expect(lines).toHaveLength(1);
  });

  it('recognises forbidden names case- and separator-insensitively', () => {
    expect(isForbiddenField('Authorization')).toBe(true);
    expect(isForbiddenField('client-secret')).toBe(true);
    expect(isForbiddenField('API_KEY')).toBe(true);
    expect(isForbiddenField('projectId')).toBe(false);
  });
});

describe('metrics keep their cardinality bounded', () => {
  it('drops a label the metric did not declare', () => {
    // This is how a correlation id or a tenant id becomes a time series and the
    // series count stops being bounded.
    const metrics = createMetricsRegistry();
    metrics.counter('procli_http_requests_total', {
      route_group: 'dashboard-read',
      method: 'GET',
      status_class: '2xx',
      correlationId: 'corr_1',
    });

    expect(metrics.snapshot()[0]?.labels).toEqual({
      route_group: 'dashboard-read',
      method: 'GET',
      status_class: '2xx',
    });
  });

  it('collapses to `other` rather than growing without bound', () => {
    const metrics = createMetricsRegistry();
    for (let index = 0; index < 250; index += 1) {
      metrics.counter('procli_auth_denials_total', { kind: 'route', reason: `r${index}` });
    }

    const samples = metrics.snapshot();
    expect(samples.length).toBeLessThanOrEqual(201);
    expect(samples.some((sample) => sample.labels.reason === 'other')).toBe(true);
  });

  it('ignores an unknown metric instead of creating one', () => {
    // A mistyped name must not quietly become a second metric nobody graphs,
    // and must not throw on a request path either.
    const metrics = createMetricsRegistry();
    expect(() => metrics.counter('procli_typo_total')).not.toThrow();
    expect(metrics.snapshot()).toHaveLength(0);
  });

  it('accumulates a histogram into cumulative buckets', () => {
    const metrics = createMetricsRegistry();
    metrics.observe('procli_job_wait_seconds', 0.02, { kind: 'risk.export' });
    metrics.observe('procli_job_wait_seconds', 2, { kind: 'risk.export' });

    const sample = metrics.snapshot()[0];
    expect(sample?.histogram?.count).toBe(2);
    expect(sample?.histogram?.sum).toBeCloseTo(2.02);
    expect(sample?.histogram?.buckets['0.05']).toBe(1);
    expect(sample?.histogram?.buckets['2.5']).toBe(2);
  });

  it('groups status codes so the label set stays small', () => {
    expect(statusClass(204)).toBe('2xx');
    expect(statusClass(404)).toBe('4xx');
    expect(statusClass(503)).toBe('5xx');
  });
});

describe('correlation ids', () => {
  it('accepts a well-formed inbound id', () => {
    expect(resolveCorrelationId('req-abc123')).toBe('req-abc123');
  });

  it('refuses one carrying a newline, which would forge a log line', () => {
    const forged = resolveCorrelationId('abc\n{"level":"info","event":"admin_granted"}');
    expect(forged).not.toContain('\n');
    expect(forged.startsWith('req-')).toBe(true);
  });

  it('refuses an over-long id rather than carrying it on every record', () => {
    expect(resolveCorrelationId('x'.repeat(500)).startsWith('req-')).toBe(true);
  });

  it('keeps the root visible when work spawns more work', () => {
    // One search has to find the request and every job it caused.
    expect(childCorrelationId('req-1', 'export')).toBe('req-1/export');
  });

  it('falls back to the parent rather than exceeding the bound', () => {
    const parent = 'r'.repeat(95);
    expect(childCorrelationId(parent, 'a-very-long-suffix')).toBe(parent);
  });
});

describe('spans', () => {
  it('ends a failed span rather than leaving it open', async () => {
    // A span ended only on success turns an outage into a metric that never
    // arrives, which reads as "no traffic" rather than "everything is failing".
    const { logger, lines } = captureLogger();
    const metrics = createMetricsRegistry();
    const tracer = createTracer({ logger, metrics, now: () => 0 });

    await expect(
      tracer.inSpan('job', async () => {
        throw new Error('boom');
      }, { durationMetric: 'procli_job_duration_seconds', labels: { kind: 'risk.export' } }),
    ).rejects.toThrow('boom');

    expect(metrics.snapshot()[0]?.labels).toMatchObject({ kind: 'risk.export', outcome: 'error' });
    expect(lines.some((line) => line.event === 'span_ended' && line.outcome === 'error')).toBe(true);
  });

  it('does not double-count a span ended twice', () => {
    const { logger } = captureLogger();
    const metrics = createMetricsRegistry();
    const tracer = createTracer({ logger, metrics, now: () => 0 });

    const span = tracer.startSpan('job', {
      durationMetric: 'procli_job_duration_seconds',
      labels: { kind: 'risk.export' },
    });
    span.end('ok');
    span.end('ok');

    expect(metrics.snapshot()[0]?.histogram?.count).toBe(1);
  });

  it('reports stages so a long job has progress without a second mechanism', () => {
    const { logger, lines } = captureLogger();
    const tracer = createTracer({ logger, now: () => 0 });

    const span = tracer.startSpan('repository-run', { correlationId: 'corr_1' });
    span.stage('download');
    span.stage('extract');

    const stages = lines.filter((line) => line.event === 'span_stage');
    expect(stages.map((line) => line.stage)).toEqual(['download', 'extract']);
    expect(stages.every((line) => line.correlationId === 'corr_1')).toBe(true);
  });
});

describe('audit policy', () => {
  const complete = {
    actorUserId: 'usr_1',
    actorRole: 'BUILDER_LEAD',
    organizationId: 'org_1',
    tenantId: 'ten_1',
    projectId: 'prj_1',
    objectType: 'REVIEW_PACKAGE',
    objectId: 'pkg_1',
    event: 'SUBMITTED',
  };

  it('accepts an entry carrying every required fact', () => {
    expect(applyAuditPolicy(complete).ok).toBe(true);
  });

  it('refuses an entry missing the actor', () => {
    // An incomplete audit row is worse than a missing one: it looks like
    // evidence while failing to answer who did what.
    const result = applyAuditPolicy({ ...complete, actorUserId: '   ' });

    expect(result.ok).toBe(false);
    expect(result.missing).toEqual(['actorUserId']);
  });

  it('names every missing fact at once', () => {
    const result = applyAuditPolicy({ ...complete, actorUserId: '', objectId: '' });
    expect(result.missing).toEqual(['actorUserId', 'objectId']);
  });

  it('scrubs free text but leaves identifying fields exactly as given', () => {
    // A rewritten actor id would make the row useless for its one job.
    const key = ['ghp_', 'a'.repeat(36)].join('');
    const result = applyAuditPolicy({ ...complete, newState: `token ${key}` });

    expect(String(result.entry.newState)).not.toContain(key);
    expect(result.entry.actorUserId).toBe('usr_1');
    expect(result.entry.objectId).toBe('pkg_1');
  });

  it('throws rather than degrading silently', () => {
    expect(() => enforceAuditPolicy({ ...complete, tenantId: '' })).toThrow(
      /missing required facts: tenantId/,
    );
  });
});
