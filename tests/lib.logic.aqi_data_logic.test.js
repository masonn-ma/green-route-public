const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

test('aqi_data_logic transforms stations into leaflet points and geojson', () => {
  const ctx = loadBrowserScript('lib/logic/aqi_data_logic.js');

  const stations = [
    {
      name: 'Station A',
      aqi: 60,
      latitude: 10.78,
      longitude: 106.69,
      has_coordinates: true,
      last_updated: '2026-01-01T00:00:00.000Z',
      osm_address: 'Address A'
    },
    {
      name: 'Station B',
      aqi: 90,
      latitude: null,
      longitude: null,
      has_coordinates: false,
      last_updated: null,
      osm_address: null
    }
  ];

  const points = ctx.window.toAqiLeafletPoints(stations);
  assert.equal(points.length, 1);
  assert.deepEqual(normalize(points[0].latlng), [10.78, 106.69]);

  const geojson = ctx.window.toAqiGeoJson(stations);
  assert.equal(geojson.type, 'FeatureCollection');
  assert.equal(geojson.features.length, 1);
  assert.deepEqual(normalize(geojson.features[0].geometry.coordinates), [106.69, 10.78]);
});

test('aqi_data_logic loadAqiStationsData reads AQI zone data from browser dataset store', async () => {
  const calls = [];
  const ctx = loadBrowserScript('lib/logic/aqi_data_logic.js', {
    window: {
      greenRouteDataStore: {
        loadDatasetWithRefresh: async (options) => {
          calls.push(options);
          return {
            fetchedAt: 1000,
            payload: {
              stations: [{
                name: 'Station A',
                aqi: '81',
                last_updated: 't1',
                latitude: '10.77',
                longitude: '106.68',
                osm_address: 'Addr'
              }]
            }
          };
        }
      }
    }
  });

  const merged = await ctx.window.loadAqiStationsData();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].datasetType, 'aqi.zones');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].aqi, 81);
  assert.equal(merged[0].has_coordinates, true);
  assert.equal(merged[0].latitude, 10.77);
  assert.equal(merged[0].longitude, 106.68);
});
