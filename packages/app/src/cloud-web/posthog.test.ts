import { afterEach, expect, test, vi } from 'vitest';

const sdkImports = vi.hoisted(() => vi.fn());

vi.mock('posthog-js/dist/module.no-external', () => {
  sdkImports();
  return {
    default: {
      init: vi.fn(),
      identify: vi.fn(),
      opt_in_capturing: vi.fn(),
      opt_out_capturing: vi.fn(),
      reset: vi.fn(),
    },
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('never imports the PostHog SDK for a signed-in account, also with a project token', async () => {
  vi.stubEnv('VITE_POSTHOG_PROJECT_TOKEN', 'phc_test_project');
  vi.stubGlobal('window', { location: { pathname: '/', origin: 'https://app.example' } });
  const { setPostHogAccount, setPostHogCapturePaused } = await import('./posthog');
  await setPostHogAccount('account-1');
  setPostHogCapturePaused(false);
  await vi.dynamicImportSettled();
  expect(sdkImports).not.toHaveBeenCalled();
});
