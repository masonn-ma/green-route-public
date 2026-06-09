const test = require('node:test');
const assert = require('node:assert/strict');

const { createLiveRefreshCache } = require('../lib/scripts/live_refresh_cache');

test('live refresh cache shares one in-flight refresh', async () => {
  let refreshCount = 0;
  let releaseRefresh;
  const gate = new Promise((resolve) => {
    releaseRefresh = resolve;
  });
  const cache = createLiveRefreshCache({
    refreshFn: async () => {
      refreshCount += 1;
      await gate;
      return { ok: true };
    }
  });

  const first = cache.get();
  const second = cache.get();
  await Promise.resolve();
  assert.equal(refreshCount, 1);

  releaseRefresh();
  const [firstRecord, secondRecord] = await Promise.all([first, second]);

  assert.strictEqual(firstRecord, secondRecord);
  assert.equal(refreshCount, 1);
  assert.deepEqual(firstRecord.payload, { ok: true });
});

test('live refresh cache reuses fresh cached payload', async () => {
  let refreshCount = 0;
  const cache = createLiveRefreshCache({
    ttlMs: 30 * 60 * 1000,
    refreshFn: async () => {
      refreshCount += 1;
      return { count: refreshCount };
    }
  });

  const first = await cache.get({ now: 1000 });
  const second = await cache.get({ now: 2000 });

  assert.equal(refreshCount, 1);
  assert.deepEqual(first.payload, { count: 1 });
  assert.deepEqual(second.payload, { count: 1 });
});

test('live refresh cache fails without cached payload after refresh error', async () => {
  const error = new Error('refresh failed');
  const cache = createLiveRefreshCache({
    refreshFn: async () => {
      throw error;
    }
  });

  await assert.rejects(cache.get(), /refresh failed/);
});
