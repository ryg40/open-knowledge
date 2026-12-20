import { afterEach, expect, test, vi } from 'vitest';

const sdkImports = vi.hoisted(() => vi.fn());

vi.mock('./sentry-sdk', () => {
  sdkImports();
  return { setReportingEnabled: vi.fn() };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('never imports the Sentry SDK for a signed-in account, also with a DSN in a browser', async () => {
  vi.stubEnv('VITE_SENTRY_DSN', 'https://public@sentry.test/1');
  vi.stubGlobal('window', {});
  const { sentryRootOptions, setSentrySignedIn } = await import('./sentry');
  setSentrySignedIn(true);
  await vi.dynamicImportSettled();
  expect(sdkImports).not.toHaveBeenCalled();
  expect(sentryRootOptions).toBeUndefined();
});
