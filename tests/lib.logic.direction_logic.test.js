const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

test('direction_logic assigns locations and updates options', () => {
  const ctx = loadBrowserScript('lib/logic/direction_logic.js');

  ctx.window.assignDirectionLocation('start', {
    lat: 10.77,
    lon: 106.69,
    display_name: 'Start Point',
    type: 'house'
  });

  ctx.window.assignDirectionLocation('end', {
    lat: 10.78,
    lon: 106.7,
    display_name: 'End Point',
    type: 'office'
  });

  ctx.window.updateDirectionOptions({ vehicleType: 'car' });
  ctx.window.updateDirectionOptions({ batteryPercent: 70 });

  const state = ctx.window.getDirectionContext();

  assert.equal(state.startLocation.display_name, 'Start Point');
  assert.equal(state.endLocation.display_name, 'End Point');
  assert.equal(state.directionOptions.vehicleType, 'car');
  assert.equal(state.directionOptions.batteryPercent, 70);
});

test('direction_logic resolves start/end from queryLocationData and latest search', async () => {
  const locationResults = [
    { lat: 10.8, lon: 106.65, display_name: 'Result A', type: 'road' }
  ];

  const ctx = loadBrowserScript('lib/logic/direction_logic.js', {
    window: {
      queryLocationData: async () => locationResults,
      getLatestLocationData: () => ({ lat: 10.9, lon: 106.66, display_name: 'Latest', type: 'poi' })
    }
  });

  const fromInput = await ctx.window.setStartLocationFromInput('abc');
  assert.equal(fromInput.display_name, 'Result A');

  const latest = ctx.window.setEndLocationFromLatestSearch();
  assert.equal(latest.display_name, 'Latest');
});

test('direction_logic throws on invalid endpoint assignment', () => {
  const ctx = loadBrowserScript('lib/logic/direction_logic.js');

  assert.throws(() => {
    ctx.window.assignDirectionLocation('middle', { lat: 0, lon: 0 });
  }, /endpoint must be "start" or "end"/);
});
