const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

function getHelper() {
  const ctx = loadBrowserScript('lib/logic/aqi_refresh_control.js');
  return {
    ctx,
    helper: ctx.window.greenRouteAqiRefresh
  };
}

test('aqi_refresh_control returns a fresh cache record within the TTL window', () => {
  const { ctx, helper } = getHelper();
  const storage = ctx.window.localStorage;

  helper.writeAqiZoneCache({ stations: [] }, {
    storage,
    fetchedAt: 1000
  });

  const record = helper.readFreshAqiZoneCache({
    storage,
    now: 1000 + helper.AQI_ZONE_CACHE_TTL_MS - 1
  });

  assert.ok(record);
  assert.equal(record.fetchedAt, 1000);
  assert.deepEqual(normalize(record.data), { stations: [] });
});

test('aqi_refresh_control treats stale cache records as expired', () => {
  const { ctx, helper } = getHelper();
  const storage = ctx.window.localStorage;

  helper.writeAqiZoneCache({ stations: [{ name: 'Old' }] }, {
    storage,
    fetchedAt: 500
  });

  const record = helper.readFreshAqiZoneCache({
    storage,
    now: 500 + helper.AQI_ZONE_CACHE_TTL_MS + 1
  });

  assert.equal(record, null);
});

test('aqi_refresh_control ignores malformed cache payloads', () => {
  const { ctx, helper } = getHelper();
  const storage = ctx.window.localStorage;

  storage.setItem(helper.AQI_ZONE_CACHE_KEY, '{"broken":');
  assert.equal(helper.readAqiZoneCache({ storage }), null);

  storage.setItem(helper.AQI_ZONE_CACHE_KEY, JSON.stringify({ fetchedAt: 'bad', data: null }));
  assert.equal(helper.readAqiZoneCache({ storage }), null);
});

test('aqi_refresh_control overwrites stored cache data with a newer record', () => {
  const { ctx, helper } = getHelper();
  const storage = ctx.window.localStorage;

  helper.writeAqiZoneCache({ stations: [{ name: 'Older' }] }, {
    storage,
    fetchedAt: 1000
  });

  const writtenRecord = helper.writeAqiZoneCache({ stations: [{ name: 'Newer' }] }, {
    storage,
    fetchedAt: 2000
  });

  const storedRecord = helper.readAqiZoneCache({ storage });

  assert.equal(writtenRecord.fetchedAt, 2000);
  assert.deepEqual(normalize(storedRecord), normalize(writtenRecord));
  assert.deepEqual(normalize(storedRecord.data), { stations: [{ name: 'Newer' }] });
});
