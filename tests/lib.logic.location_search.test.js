const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

test('location_search queryLocationData maps Nominatim response to normalized records', async () => {
  const ctx = loadBrowserScript('lib/logic/location_search.js', {
    fetch: async () => ({
      ok: true,
      json: async () => ([
        {
          lat: '10.1234',
          lon: '106.5678',
          display_name: 'Some Place, Ho Chi Minh City',
          type: 'house'
        }
      ])
    })
  });

  const results = await ctx.window.queryLocationData('Some Place');

  assert.equal(results.length, 1);
  assert.equal(results[0].lat, 10.1234);
  assert.equal(results[0].lon, 106.5678);
  assert.equal(results[0].type, 'house');
});

test('location_search queryLocationData returns empty array for short queries', async () => {
  const ctx = loadBrowserScript('lib/logic/location_search.js');
  const results = await ctx.window.queryLocationData('a');
  assert.deepEqual(normalize(results), []);
});

test('location_search exposes default empty context', () => {
  const ctx = loadBrowserScript('lib/logic/location_search.js');
  const context = ctx.window.getLocationSearchContext();

  assert.equal(context.latestQuery, '');
  assert.deepEqual(normalize(context.latestResults), []);
  assert.equal(context.latestLocation, null);
});
