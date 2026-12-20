import { otlpPushEnabled } from '@inkeep/openknowledge-core/constants/product';
import { expect, test } from 'vitest';
import { restrictDiagnosticDestinations } from './diagnostic-destinations.ts';
import { buildUtilityForkEnv } from './utility-fork-env.ts';

const overrides = {
  OPENKNOWLEDGE_BUG_REPORT_INTAKE_URL: 'https://other.invalid',
  OPENKNOWLEDGE_FEEDBACK_INTAKE_ORIGIN: 'https://other.invalid',
  OTEL_SDK_DISABLED: 'false',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'https://other.invalid',
  otel_exporter_otlp_traces_endpoint: 'https://other.invalid',
  OTEL_EXPORTER_OTLP_LOGS_HEADERS: 'example=header',
  OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'https://other.invalid',
};

test('a packaged app, the self build too, ignores ambient diagnostic destinations before starting child processes', () => {
  const env = { ...overrides, HOME: '/tmp/test-home' };
  restrictDiagnosticDestinations(env, true);
  expect(env).not.toHaveProperty('OPENKNOWLEDGE_BUG_REPORT_INTAKE_URL');
  expect(env).not.toHaveProperty('OPENKNOWLEDGE_FEEDBACK_INTAKE_ORIGIN');
  expect(otlpPushEnabled(env)).toBe(false);
  const child = buildUtilityForkEnv(env);
  expect(otlpPushEnabled(child)).toBe(false);
  for (const [key, value] of Object.entries(overrides)) {
    if (key.toUpperCase().startsWith('OTEL_')) expect(child[key]).toBe(value);
  }
});

test('an unpackaged app retains explicit collector configuration', () => {
  const env = { ...overrides };
  restrictDiagnosticDestinations(env, false);
  expect(env).toEqual(overrides);
  expect(otlpPushEnabled(env)).toBe(true);
});

test('the user’s explicit telemetry opt-out still reaches external tools', () => {
  const env = { OTEL_SDK_DISABLED: 'true' };
  restrictDiagnosticDestinations(env, true);
  expect(buildUtilityForkEnv(env).OTEL_SDK_DISABLED).toBe('true');
});
