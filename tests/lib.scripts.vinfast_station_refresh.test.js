const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');

const { HCMC_PROVINCE_ID } = require('../lib/scripts/vinfast_data_processor');
const {
  performVinFastStationRefresh,
  refreshVinFastStations,
  runAfterStationRefresh
} = require('../lib/scripts/vinfast_station_refresh');

function buildFixturePayload() {
  return {
    data: [
      {
        entity_id: 'car-active',
        name: 'Active Car',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'ACTIVE',
        lat: '10.776',
        lng: '106.700'
      },
      {
        entity_id: 'car-unavailable',
        name: 'Unavailable Car',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'UNAVAILABLE',
        lat: '10.776',
        lng: '106.700'
      },
      {
        entity_id: 'bike-placeholder',
        name: 'Placeholder Bike',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'bike_charging_station',
        status: '1',
        charging_status: 'BUSY',
        lat: '1.000000',
        lng: '1.000000'
      },
      {
        entity_id: 'battery-unknown',
        name: 'Battery Unknown',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'battery_swap_station',
        status: '1',
        lat: '10.8',
        lng: '106.7'
      }
    ]
  };
}

async function makeTempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'greenroute-station-refresh-'));
}

async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, 'utf8'));
}

test('station refresh fetches VinFast payload and rewrites category JSON files', async () => {
  const outputDir = await makeTempDir();

  try {
    const result = await performVinFastStationRefresh({
      outputDir,
      fetchImpl: async () => ({
        ok: true,
        json: async () => buildFixturePayload()
      })
    });

    assert.equal(result.status, 'updated');
    assert.deepEqual(result.counts, {
      car: 1,
      bike: 1,
      battery_swap: 1
    });
    assert.match(result.fetched_at, /^\d{4}-\d{2}-\d{2}T/);

    const car = await readJson(path.join(outputDir, 'car_charging_stations.json'));
    const bike = await readJson(path.join(outputDir, 'bike_charging_stations.json'));
    const battery = await readJson(path.join(outputDir, 'battery_swap_stations.json'));

    assert.deepEqual(Object.keys(car.metadata), ['invalid_by_issue']);
    assert.equal(car.metadata.invalid_by_issue.null, 1);
    assert.equal(car.stations.length, 1);
    assert.equal(car.stations[0].id, 'car-active');
    assert.equal(car.stations.some((station) => station.id === 'car-unavailable'), false);

    assert.deepEqual(Object.keys(bike.metadata), ['invalid_by_issue']);
    assert.equal(bike.metadata.invalid_by_issue.source_placeholder_1_1, 1);
    assert.equal(bike.stations[0].latitude, null);
    assert.equal(bike.stations[0].longitude, null);
    assert.equal(bike.stations[0].source_latitude, '1.000000');
    assert.equal(bike.stations[0].source_longitude, '1.000000');
    assert.equal(bike.stations[0].is_available_for_use, false);

    assert.equal(battery.metadata.invalid_by_issue.null, 1);
    assert.equal(battery.stations[0].availability_source, 'missing_charging_status');
    assert.equal(battery.stations[0].is_available_for_use, true);
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('station refresh failure does not corrupt existing station JSON files', async () => {
  const outputDir = await makeTempDir();
  const carFile = path.join(outputDir, 'car_charging_stations.json');

  try {
    await fs.writeFile(carFile, JSON.stringify({ existing: true }, null, 2));

    const result = await performVinFastStationRefresh({
      outputDir,
      fetchImpl: async () => ({
        ok: false,
        status: 503,
        json: async () => ({})
      })
    });

    assert.equal(result.status, 'failed');
    assert.equal(result.fetched_at, null);
    assert.match(result.error, /503/);
    assert.deepEqual(await readJson(carFile), { existing: true });
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('station refresh shares one in-flight VinFast fetch across concurrent calls', async () => {
  const outputDir = await makeTempDir();
  let fetchCount = 0;
  let releaseFetch;
  const fetchGate = new Promise((resolve) => {
    releaseFetch = resolve;
  });

  try {
    const fetchImpl = async () => {
      fetchCount += 1;
      await fetchGate;
      return {
        ok: true,
        json: async () => buildFixturePayload()
      };
    };

    const first = refreshVinFastStations({ outputDir, fetchImpl });
    const second = refreshVinFastStations({ outputDir, fetchImpl });

    assert.equal(fetchCount, 1);
    releaseFetch();

    const [firstResult, secondResult] = await Promise.all([first, second]);
    assert.strictEqual(firstResult, secondResult);
    assert.equal(firstResult.status, 'updated');
    assert.equal(fetchCount, 1);
  } finally {
    await fs.rm(outputDir, { recursive: true, force: true });
  }
});

test('runAfterStationRefresh waits for refresh before route planning work', async () => {
  const sequence = [];
  let releaseRefresh;
  const refreshGate = new Promise((resolve) => {
    releaseRefresh = resolve;
  });

  const routePromise = runAfterStationRefresh(async (stationRefresh) => {
    sequence.push(`route:${stationRefresh.status}`);
    return { ok: true, stationRefresh };
  }, {
    refreshFn: async () => {
      sequence.push('refresh:start');
      await refreshGate;
      sequence.push('refresh:end');
      return { status: 'updated', fetched_at: '2026-04-22T00:00:00.000Z', counts: {}, error: null };
    }
  });

  await Promise.resolve();
  assert.deepEqual(sequence, ['refresh:start']);

  releaseRefresh();
  const result = await routePromise;

  assert.deepEqual(sequence, ['refresh:start', 'refresh:end', 'route:updated']);
  assert.equal(result.ok, true);
  assert.equal(result.stationRefresh.status, 'updated');
});
