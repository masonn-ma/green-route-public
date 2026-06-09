const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function createElementMock(tagName) {
  const element = {
    tagName,
    id: '',
    className: '',
    dataset: {},
    hidden: false,
    innerHTML: '',
    onclick: null,
    children: [],
    classList: {
      classes: new Set(),
      add(value) { this.classes.add(value); },
      remove(value) { this.classes.delete(value); },
      contains(value) { return this.classes.has(value); }
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    querySelector(selector) {
      if (selector === '.dataset-freshness-close') return this.closeButton;
      if (selector === '.dataset-freshness-lines') return this.lines;
      return null;
    }
  };

  if (tagName === 'div') {
    element.closeButton = {
      hidden: false,
      onclick: null
    };
    element.lines = {
      innerHTML: '',
      children: [],
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      classList: {
        classes: new Set(),
        add(value) { this.classes.add(value); },
        remove(value) { this.classes.delete(value); }
      }
    };
  }

  return element;
}

function loadGate({ records = {}, refreshImpl } = {}) {
  const savedRecords = new Map(Object.entries(records));
  const refreshCalls = [];
  const body = createElementMock('body');
  const ctx = loadBrowserScript('public/js/data-freshness-gate.js', {
    window: {
      setTimeout: () => {},
      setInterval: () => {},
      clearInterval: () => {},
      greenRouteDataStore: {
        readDataset: async (options) => {
          return savedRecords.get(`${options.regionId}:${options.datasetType}:${options.source}`) || null;
        },
        loadDatasetWithRefresh: async (options) => {
          refreshCalls.push(options);
          if (refreshImpl) {
            return refreshImpl(options);
          }
          const record = {
            key: `${options.regionId}:${options.datasetType}:${options.source}`,
            fetchedAt: Date.now(),
            payload: {}
          };
          savedRecords.set(record.key, record);
          return record;
        }
      }
    },
    document: {
      body,
      addEventListener: () => {},
      createElement: createElementMock
    }
  });

  return {
    ctx,
    gate: ctx.window.greenRouteDatasetFreshness,
    body,
    refreshCalls
  };
}

test('data freshness gate maps selected vehicle class to charging dataset', () => {
  const { gate } = loadGate();

  assert.equal(gate.getChargingDatasetForVehicleClass('battery_swap_bike').datasetType, 'charging.battery_swap');
  assert.equal(gate.getChargingDatasetForVehicleClass('charging_bike').datasetType, 'charging.bike');
  assert.equal(gate.getChargingDatasetForVehicleClass('charging_car').datasetType, 'charging.car');
});

test('data freshness gate refreshes missing AQI and charging datasets without close button', async () => {
  const { gate, body, refreshCalls } = loadGate();

  await gate.ensureFreshDatasets({
    vehicleClass: 'charging_car',
    now: 10_000
  });

  assert.deepEqual(refreshCalls.map((call) => call.datasetType), ['aqi.zones', 'charging.car']);
  const overlay = body.children[0];
  assert.equal(overlay.closeButton.hidden, true);
});

test('data freshness gate allows stale fallback cancel and formats warning age', async () => {
  let refreshStarted;
  const refreshGate = new Promise((resolve) => {
    refreshStarted = resolve;
  });
  const { gate, body } = loadGate({
    records: {
      'hcmc:aqi.zones:server_snapshot': { fetchedAt: 0, payload: {} },
      'hcmc:charging.bike:server_snapshot': { fetchedAt: 0, payload: {} }
    },
    refreshImpl: async () => {
      refreshStarted();
      return { fetchedAt: 0, payload: {} };
    }
  });

  const promise = gate.ensureFreshDatasets({
    vehicleClass: 'charging_bike',
    now: 3_661_000
  });
  await refreshGate;

  const overlay = body.children[0];
  assert.equal(overlay.closeButton.hidden, false);
  overlay.closeButton.onclick();

  const result = await promise;
  assert.equal(result.usedStale, true);
  assert.equal(result.warningMessage, 'Data for AQI and Charging Station was loaded 1h 02m ago');
  assert.equal(gate.formatAge(39_001), '1m');
  assert.equal(gate.formatAge(2 * 60 * 60 * 1000), '2h');
});
