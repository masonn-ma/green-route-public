const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { loadWithMocks } = require('./helpers/loadWithMocks');

const modulePath = path.resolve(process.cwd(), 'lib/logic/vehicle_store.js');

function createFsPromisesMock() {
  const files = new Map();

  return {
    __files: files,
    async access(filePath) {
      if (!files.has(filePath)) {
        throw new Error('ENOENT');
      }
    },
    async mkdir() {},
    async readFile(filePath) {
      if (!files.has(filePath)) {
        throw new Error('ENOENT');
      }

      return files.get(filePath);
    },
    async writeFile(filePath, content) {
      files.set(filePath, String(content));
    }
  };
}

function loadVehicleStoreWithMockFs(fsPromisesMock) {
  return loadWithMocks(modulePath, {
    'fs/promises': fsPromisesMock
  });
}

test('vehicle_store adds, lists, updates and deletes vehicles', async () => {
  const fsPromisesMock = createFsPromisesMock();
  const store = loadVehicleStoreWithMockFs(fsPromisesMock);

  const created = await store.addVehicle({
    brand: 'VinFast',
    vehicleClass: 'charging_car',
    supportsDc250Kw: true,
    batteryPercent: 82,
    drivingRange: 420,
    year: '2023',
    model: 'VF8'
  });

  assert.ok(created.id);
  assert.equal(created.brand, 'VinFast');
  assert.equal(created.vehicleClass, 'charging_car');
  assert.equal(created.supportsDc250Kw, true);

  const listAfterCreate = await store.listVehicles();
  assert.equal(listAfterCreate.length, 1);

  const updated = await store.updateVehicle(created.id, {
    brand: 'VinFast',
    vehicleClass: 'charging_bike',
    supportsDc250Kw: true,
    batteryPercent: 85,
    drivingRange: 430,
    year: '2024',
    model: 'VF8 Plus'
  });

  assert.equal(updated.batteryPercent, 85);
  assert.equal(updated.model, 'VF8 Plus');
  assert.equal(updated.vehicleClass, 'charging_bike');
  assert.equal(updated.supportsDc250Kw, false);

  const fetched = await store.getVehicleById(created.id);
  assert.equal(fetched.id, created.id);

  const removed = await store.deleteVehicle(created.id);
  assert.equal(removed, true);

  const listAfterDelete = await store.listVehicles();
  assert.equal(listAfterDelete.length, 0);
});

test('vehicle_store infers VinFast 250kW support from model', async () => {
  const fsPromisesMock = createFsPromisesMock();
  const store = loadVehicleStoreWithMockFs(fsPromisesMock);

  const vf6 = await store.addVehicle({
    brand: 'VinFast',
    vehicleClass: 'charging_car',
    supportsDc250Kw: false,
    batteryPercent: 80,
    drivingRange: 400,
    model: 'VF 6'
  });

  assert.equal(vf6.supportsDc250Kw, true);

  const vf3 = await store.addVehicle({
    brand: 'VinFast',
    vehicleClass: 'charging_car',
    supportsDc250Kw: true,
    batteryPercent: 80,
    drivingRange: 400,
    model: 'VF 3'
  });

  assert.equal(vf3.supportsDc250Kw, false);

  const list = await store.listVehicles();
  const normalizedVf6 = list.find((vehicle) => vehicle.id === vf6.id);
  const normalizedVf3 = list.find((vehicle) => vehicle.id === vf3.id);

  assert.equal(normalizedVf6.supportsDc250Kw, true);
  assert.equal(normalizedVf3.supportsDc250Kw, false);
});

test('vehicle_store validates payload and throws statusCode 400', async () => {
  const fsPromisesMock = createFsPromisesMock();
  const store = loadVehicleStoreWithMockFs(fsPromisesMock);

  await assert.rejects(
    store.addVehicle({
      brand: '',
      batteryPercent: -1,
      drivingRange: null
    }),
    (err) => {
      assert.equal(err.statusCode, 400);
      assert.ok(Array.isArray(err.details));
      return true;
    }
  );
});

test('vehicle_store returns null/false for unknown ids', async () => {
  const fsPromisesMock = createFsPromisesMock();
  const store = loadVehicleStoreWithMockFs(fsPromisesMock);

  const missingGet = await store.getVehicleById('missing-id');
  assert.equal(missingGet, null);

  const missingUpdate = await store.updateVehicle('missing-id', {
    brand: 'Tesla',
    batteryPercent: 70,
    drivingRange: 390,
    year: '2022',
    model: 'Model 3'
  });
  assert.equal(missingUpdate, null);

  const missingDelete = await store.deleteVehicle('missing-id');
  assert.equal(missingDelete, false);
});
