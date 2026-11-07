import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DerivedDocumentIndex } from './derived-document-index.ts';
import { createServer } from './server-factory.ts';

describe('createServer() — derived index drain on destroy', () => {
  let projectDir: string;

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), 'ok-derived-drain-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(projectDir, { recursive: true, force: true });
  });

  async function bootServer(destroyTimeoutMs: number): Promise<ReturnType<typeof createServer>> {
    const server = createServer({
      contentDir: projectDir,
      projectDir,
      quiet: true,
      skipStateManifestCheck: true,
      destroyTimeoutMs,
    });
    await server.ready;
    return server;
  }

  test('destroy resolves only after the derived index finished its final cache save', async () => {
    const realClose = DerivedDocumentIndex.prototype.close;
    let drained = false;
    vi.spyOn(DerivedDocumentIndex.prototype, 'close').mockImplementation(async function (
      this: DerivedDocumentIndex,
    ) {
      await realClose.call(this);
      await delay(1_500);
      drained = true;
    });

    const server = await bootServer(10_000);
    await server.destroy();

    expect(drained).toBe(true);
  });

  test('destroy still resolves when the derived index never drains', async () => {
    const realClose = DerivedDocumentIndex.prototype.close;
    vi.spyOn(DerivedDocumentIndex.prototype, 'close').mockImplementation(function (
      this: DerivedDocumentIndex,
    ) {
      void realClose.call(this);
      return new Promise<void>(() => {});
    });

    const server = await bootServer(50);

    await expect(server.destroy()).resolves.toBeUndefined();
  });
});
