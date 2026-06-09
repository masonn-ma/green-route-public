const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

function loadStore(overrides = {}) {
  const ctx = loadBrowserScript('lib/logic/browser_data_store.js', {
    module: {
      exports: {}
    },
    ...overrides
  });

  return {
    ctx,
    store: ctx.window.greenRouteDataStore
  };
}

test('browser_data_store stores vehicle CRUD data in localStorage', async () => {
  const { ctx, store } = loadStore();

  const created = await store.addVehicle({
    brand: 'VinFast',
    vehicleClass: 'charging_car',
    supportsDc250Kw: true,
    batteryPercent: 82,
    drivingRange: 420,
    year: '2025',
    model: 'VF8'
  });

  assert.ok(created.id);
  assert.equal(created.brand, 'VinFast');
  assert.equal(created.vehicleClass, 'charging_car');
  assert.equal(created.supportsDc250Kw, true);
  assert.ok(ctx.window.localStorage.getItem(store.VEHICLE_STORAGE_KEY));

  const listAfterCreate = await store.listVehicles();
  assert.equal(listAfterCreate.length, 1);

  const updated = await store.updateVehicle(created.id, {
    brand: 'VinFast',
    vehicleClass: 'charging_bike',
    supportsDc250Kw: true,
    batteryPercent: 85,
    drivingRange: 430,
    year: '2026',
    model: 'VF8 Plus'
  });

  assert.equal(updated.batteryPercent, 85);
  assert.equal(updated.model, 'VF8 Plus');
  assert.equal(updated.vehicleClass, 'charging_bike');
  assert.equal(updated.supportsDc250Kw, false);

  assert.equal(await store.deleteVehicle(created.id), true);
  assert.deepEqual(normalize(await store.listVehicles()), []);
});

test('browser_data_store validates vehicle payloads', async () => {
  const { store } = loadStore();

  await assert.rejects(
    store.addVehicle({
      brand: '',
      batteryPercent: -1,
      drivingRange: null
    }),
    (error) => {
      assert.equal(error.statusCode, 400);
      assert.ok(Array.isArray(error.details));
      return true;
    }
  );
});

test('browser_data_store infers VinFast 250kW support from model', async () => {
  const { store } = loadStore();

  const vf8 = await store.addVehicle({
    brand: 'VinFast',
    vehicleClass: 'charging_car',
    supportsDc250Kw: false,
    batteryPercent: 80,
    drivingRange: 450,
    year: '2025',
    model: 'VF 8'
  });

  assert.equal(vf8.supportsDc250Kw, true);

  const vf5 = await store.addVehicle({
    brand: 'VinFast',
    vehicleClass: 'charging_car',
    supportsDc250Kw: true,
    batteryPercent: 80,
    drivingRange: 420,
    year: '2025',
    model: 'VF 5 Plus'
  });

  assert.equal(vf5.supportsDc250Kw, false);

  const vehicles = await store.listVehicles();
  const sorted = Object.fromEntries(vehicles.map((vehicle) => [vehicle.model, vehicle.supportsDc250Kw]));
  assert.equal(sorted['VF 8'], true);
  assert.equal(sorted['VF 5 Plus'], false);
});

test('browser_data_store saves and expires dataset records', async () => {
  const { store } = loadStore();

  await store.saveDataset({
    regionId: 'hcmc',
    datasetType: 'charging.car',
    source: 'server_snapshot',
    fetchedAt: 1000,
    ttlMs: 500,
    payload: { stations: [{ name: 'A' }] }
  });

  const fresh = await store.readDataset({
    regionId: 'hcmc',
    datasetType: 'charging.car',
    source: 'server_snapshot',
    now: 1200
  });
  assert.equal(fresh.payload.stations[0].name, 'A');

  const expired = await store.readDataset({
    regionId: 'hcmc',
    datasetType: 'charging.car',
    source: 'server_snapshot',
    now: 1600
  });
  assert.equal(expired, null);

  const stale = await store.readDataset({
    regionId: 'hcmc',
    datasetType: 'charging.car',
    source: 'server_snapshot',
    now: 1600,
    allowStale: true
  });
  assert.equal(stale.payload.stations[0].name, 'A');
});
