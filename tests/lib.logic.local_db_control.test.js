const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript, createLocalStorageMock } = require('./helpers/loadBrowserScript');

test('local_db_control stores, retrieves and clears direction trip history', () => {
  const localStorage = createLocalStorageMock();

  const ctx = loadBrowserScript('lib/logic/local_db_control.js', {
    window: {
      localStorage,
      getDirectionContext: () => ({
        startLocation: { lat: 10.7, lon: 106.6, display_name: 'A', type: 'house' },
        endLocation: { lat: 10.8, lon: 106.7, display_name: 'B', type: 'office' },
        directionOptions: { vehicleType: 'car' }
      })
    }
  });

  const saved = ctx.window.saveCurrentDirectionTripToHistory();
  assert.equal(saved.startLocation.display_name, 'A');

  const history = ctx.window.getDirectionTripHistory();
  assert.equal(history.length, 1);

  ctx.window.clearDirectionTripHistory();
  const afterClear = ctx.window.getDirectionTripHistory();
  assert.equal(afterClear.length, 0);
});

test('local_db_control keeps max 3 most recent trip snapshots', () => {
  const localStorage = createLocalStorageMock();
  const ctx = loadBrowserScript('lib/logic/local_db_control.js', {
    window: {
      localStorage
    }
  });

  for (let i = 0; i < 5; i += 1) {
    ctx.window.addDirectionTripToHistory({
      startLocation: { lat: i, lon: i, display_name: `S${i}`, type: 'point' },
      endLocation: { lat: i + 1, lon: i + 1, display_name: `E${i}`, type: 'point' },
      directionOptions: { idx: i }
    });
  }

  const history = ctx.window.getDirectionTripHistory();
  assert.equal(history.length, 3);
  assert.equal(history[0].directionOptions.idx, 4);
  assert.equal(history[2].directionOptions.idx, 2);
});
