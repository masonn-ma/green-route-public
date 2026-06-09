const test = require('node:test');
const assert = require('node:assert/strict');

const { refreshAqiZonePayload } = require('../lib/scripts/aqi_live_refresh');
const { getLiveChargingDataset } = require('../lib/scripts/charging_live_refresh');
const { createLiveRefreshCache } = require('../lib/scripts/live_refresh_cache');

test('AQI live refresh builds zone payload without oldData files', async () => {
  const payload = await refreshAqiZonePayload({
    scrapeFn: async () => ({
      minimalPayload: {
        stations: [{ name: 'Station A', aqi: 42, last_updated: '2026-05-03T00:00:00.000Z' }]
      },
      detailedPayload: {
        stations: [{
          name: 'Station A',
          latitude: 10.75,
          longitude: 106.65,
          last_updated: '2026-05-03T00:00:00.000Z'
        }]
      }
    })
  });

  assert.equal(payload.station_count, 1);
  assert.equal(payload.stations[0].name, 'Station A');
  assert.equal(payload.stations[0].aqi, 42);
  assert.equal(payload.stations[0].latitude, 10.75);
});

test('AQI live refresh passes previous payload into scraper for merge continuity', async () => {
  let observedOptions;
  const previousPayload = {
    stations: [{
      name: 'Legacy AQI',
      aqi: 55,
      last_updated: '2026-05-02T00:00:00.000Z'
    }]
  };

  await refreshAqiZonePayload({
    previousPayload,
    scrapeFn: async (options) => {
      observedOptions = options;
      return {
        minimalPayload: {
          stations: [{
            name: 'Legacy AQI',
            aqi: 60,
            last_updated: '2026-05-03T00:00:00.000Z'
          }]
        },
        detailedPayload: {
          stations: [{
            name: 'Legacy AQI',
            latitude: 10.75,
            longitude: 106.65,
            last_updated: '2026-05-03T00:00:00.000Z'
          }]
        }
      };
    }
  });

  assert.equal(observedOptions.previousPayload, previousPayload);
});

test('charging live refresh returns selected category from memory cache', async () => {
  const cache = createLiveRefreshCache({
    refreshFn: async () => ({
      car: { stations: [{ id: 'car-a' }] },
      bike: { stations: [{ id: 'bike-a' }] },
      battery_swap: { stations: [{ id: 'swap-a' }] }
    })
  });

  const car = await getLiveChargingDataset('car', { cache });
  const bike = await getLiveChargingDataset('bike', { cache });

  assert.equal(car.stations[0].id, 'car-a');
  assert.equal(bike.stations[0].id, 'bike-a');
});

test('charging live refresh rejects unknown category', async () => {
  await assert.rejects(
    getLiveChargingDataset('unknown', {
      cache: createLiveRefreshCache({ refreshFn: async () => ({}) })
    }),
    /Unknown charging dataset category/
  );
});
