import { afterEach, expect, test, vi } from 'vitest';

const tracerImports = vi.hoisted(() => vi.fn());

vi.mock('./telemetry-impl', () => {
  tracerImports();
  return { setRecordingEnabled: vi.fn(), flushSpans: vi.fn() };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test('never imports the tracing SDK for a signed-in account, also with tracing enabled at build time', async () => {
  vi.stubEnv('VITE_OTEL_ENABLED', 'true');
  const { setFrontendTelemetrySignedIn } = await import('./telemetry');
  setFrontendTelemetrySignedIn(true);
  await vi.dynamicImportSettled();
  expect(tracerImports).not.toHaveBeenCalled();
});
