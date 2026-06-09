const test = require('node:test');
const assert = require('node:assert/strict');

const {
  mergeAqiStationsWithFallback,
  AQI_UNFETCHABLE_TTL_MS,
  compareByUnfetchableThenName
} = require('../lib/scripts/scraper');

test('AQI merge keeps fetched stations and marks them as fetchable', () => {
  const now = Date.parse('2026-05-03T10:00:00.000Z');
  const previous = [
    {
      name: 'Old Station',
      aqi: 50,
      last_updated: '2026-05-01T10:00:00.000Z'
    }
  ];
  const current = [
    {
      name: 'Newly Seen',
      aqi: 42,
      last_updated: '2026-05-03T09:00:00.000Z',
      latitude: 10.75,
      longitude: 106.67
    }
  ];

  const result = mergeAqiStationsWithFallback(previous, current, new Date(now).toISOString(), now);

  assert.equal(result.mergedCurrentStations.length, 1);
  assert.equal(result.retainedStations.length, 1);
  assert.equal(result.mergedCurrentStations[0].unfetchable_in_latest_fetch, false);
  assert.equal(result.retainedStations[0].unfetchable_in_latest_fetch, true);
});

test('AQI merge retains last-seen stations and flags unfetchable entries', () => {
  const now = Date.parse('2026-05-03T10:00:00.000Z');
  const previous = [
    {
      name: 'Current Run',
      aqi: 40,
      last_updated: '2026-05-03T09:55:00.000Z'
    },
    {
      name: 'Missing One',
      aqi: 51,
      last_updated: '2026-05-02T08:00:00.000Z'
    }
  ];
  const current = [
    {
      name: 'Current Run',
      aqi: 39,
      last_updated: '2026-05-03T09:58:00.000Z'
    }
  ];

  const result = mergeAqiStationsWithFallback(previous, current, new Date(now).toISOString(), now);

  assert.equal(result.retainedUnfetchableCount, 1);
  assert.equal(result.evictedUnfetchableCount, 0);
  assert.equal(result.retainedStations[0].name, 'Missing One');
  assert.equal(result.retainedStations[0].unfetchable_in_latest_fetch, true);
});

test('AQI merge places unfetchable rows first when sorted', () => {
  const now = Date.parse('2026-05-03T10:00:00.000Z');
  const previous = [
    {
      name: 'Older Unreachable',
      aqi: 48,
      last_updated: '2026-05-02T09:00:00.000Z'
    },
    {
      name: 'Another Missing',
      aqi: 45,
      last_updated: '2026-05-02T08:00:00.000Z'
    }
  ];
  const current = [
    {
      name: 'Active Station',
      aqi: 30,
      last_updated: '2026-05-03T09:55:00.000Z'
    }
  ];

  const result = mergeAqiStationsWithFallback(previous, current, new Date(now).toISOString(), now);
  const mergedOrdered = [...result.mergedCurrentStations, ...result.retainedStations]
    .sort(compareByUnfetchableThenName)
    .map((station) => station.name);

  assert.equal(mergedOrdered[0], 'Another Missing');
  assert.equal(mergedOrdered[1], 'Older Unreachable');
  assert.equal(mergedOrdered[2], 'Active Station');
});

test('AQI merge drops stale unfetchable stations older than 72h', () => {
  const now = Date.parse('2026-05-03T10:00:00.000Z');
  const freshLegacyLastUpdated = new Date(now - (AQI_UNFETCHABLE_TTL_MS - 60 * 1000)).toISOString();
  const expiredLegacyLastUpdated = new Date(now - (AQI_UNFETCHABLE_TTL_MS + 60 * 1000)).toISOString();
  const previous = [
    {
      name: 'Fresh Legacy',
      aqi: 48,
      last_updated: freshLegacyLastUpdated
    },
    {
      name: 'Expired Legacy',
      aqi: 51,
      last_updated: expiredLegacyLastUpdated
    }
  ];

  const result = mergeAqiStationsWithFallback(previous, [], new Date(now).toISOString(), now);
  const retainedNames = result.retainedStations.map((station) => station.name);

  assert.equal(result.retainedUnfetchableCount, 1);
  assert.equal(result.evictedUnfetchableCount, 1);
  assert.equal(result.mergedCurrentStations.length, 0);
  assert.ok(retainedNames.includes('Fresh Legacy'));
  assert.ok(!retainedNames.includes('Expired Legacy'));
});

test('AQI merge falls back to last_updated when timestamp is missing for retention checks', () => {
  const now = Date.parse('2026-05-03T10:00:00.000Z');
  const knownLastUpdated = '2026-05-02T10:00:00.000Z';
  const previous = [
    {
      name: 'No Success Timestamp',
      aqi: 39,
      last_updated: knownLastUpdated
    }
  ];

  const result = mergeAqiStationsWithFallback(previous, [], new Date(now).toISOString(), now);
  const retained = result.retainedStations.find((station) => station.name === 'No Success Timestamp');

  assert.equal(retained.last_updated, knownLastUpdated);
});

test('AQI merge updates last_updated for stations fetched in current run', () => {
  const now = Date.parse('2026-05-03T10:00:00.000Z');
  const previous = [
    {
      name: 'Same Station',
      aqi: 39,
      last_updated: '2026-05-02T10:00:00.000Z'
    }
  ];
  const current = [
    {
      name: 'Same Station',
      aqi: 41,
      last_updated: '2026-05-03T09:59:00.000Z'
    }
  ];

  const result = mergeAqiStationsWithFallback(previous, current, new Date(now).toISOString(), now);
  assert.equal(result.retainedUnfetchableCount, 0);
  assert.equal(result.evictedUnfetchableCount, 0);
  assert.equal(result.mergedCurrentStations[0].last_updated, new Date(now).toISOString());
});
