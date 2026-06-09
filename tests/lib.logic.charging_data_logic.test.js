const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

test('charging_data_logic filters recommendation-usable stations and excludes invalid coordinates from points and geojson', async () => {
  const payloadByDataset = {
    'charging.car': {
      metadata: {
        invalid_by_issue: {
          null: 4,
          source_placeholder_1_1: 1
        }
      },
      stations: [
        {
          id: 1,
          name: 'Car A',
          latitude: 10.7,
          longitude: 106.6,
          has_coordinates: true,
          coordinate_status: 'valid',
          coordinate_issue: null,
          source_status_code: '1',
          source_charging_status: 'ACTIVE',
          availability_source: 'charging_status',
          status_code: 1,
          status_label: 'Active',
          is_visible_on_map: true,
          is_available_for_use: true,
          type: 'car',
          source_province_id: '5072'
        },
        {
          id: 2,
          name: 'Car Busy',
          latitude: 10.71,
          longitude: 106.61,
          has_coordinates: true,
          coordinate_status: 'valid',
          coordinate_issue: null,
          source_status_code: '1',
          source_charging_status: 'BUSY',
          availability_source: 'charging_status',
          status_code: 2,
          status_label: 'Busy',
          is_visible_on_map: true,
          is_available_for_use: true,
          type: 'car',
          source_province_id: '5072'
        },
        {
          id: 3,
          name: 'Car Maintenance',
          latitude: 10.72,
          longitude: 106.62,
          has_coordinates: true,
          coordinate_status: 'valid',
          coordinate_issue: null,
          source_status_code: '1',
          source_charging_status: 'INACTIVE',
          availability_source: 'charging_status',
          status_code: 3,
          status_label: 'Maintenance',
          is_visible_on_map: true,
          is_available_for_use: false,
          type: 'car',
          source_province_id: '5072'
        },
        {
          id: 4,
          name: 'Battery Unknown',
          latitude: 10.73,
          longitude: 106.63,
          has_coordinates: true,
          coordinate_status: 'valid',
          coordinate_issue: null,
          source_status_code: '1',
          source_charging_status: null,
          availability_source: 'missing_charging_status',
          status_code: 0,
          status_label: 'Unknown',
          is_visible_on_map: true,
          is_available_for_use: true,
          type: 'battery swap station',
          source_province_id: '5072'
        },
        {
          id: 5,
          name: 'Bad Coords',
          latitude: null,
          longitude: null,
          source_latitude: '1.000000',
          source_longitude: '1.000000',
          has_coordinates: false,
          coordinate_status: 'invalid',
          coordinate_issue: 'source_placeholder_1_1',
          source_status_code: '1',
          source_charging_status: 'ACTIVE',
          availability_source: 'charging_status',
          status_code: 1,
          status_label: 'Active',
          is_visible_on_map: false,
          is_available_for_use: false,
          type: 'car',
          source_province_id: '5072'
        }
      ]
    },
    'charging.bike': [],
    'charging.battery_swap': []
  };

  const ctx = loadBrowserScript('lib/logic/charging_data_logic.js', {
    window: {
      greenRouteDataStore: {
        loadDatasetWithRefresh: async (options) => ({
          fetchedAt: 1000,
          payload: payloadByDataset[options.datasetType]
        })
      }
    }
  });

  const all = await ctx.window.loadChargingStationsData({ categories: ['car'] });
  assert.equal(all.length, 5);
  assert.equal(all[2].is_available_for_use, false);
  assert.equal(all[4].has_coordinates, false);
  assert.equal(all[4].coordinate_status, 'invalid');

  const recommendationUsable = await ctx.window.loadChargingStationsData({ categories: ['car'], onlyActive: true });
  assert.deepEqual(normalize(recommendationUsable.map((station) => station.name)), ['Car A', 'Car Busy', 'Battery Unknown']);

  const points = ctx.window.toChargingLeafletPoints(all);
  assert.equal(points.length, 4);
  assert.deepEqual(normalize(points[0].latlng), [10.7, 106.6]);
  assert.equal(points.some((point) => point.name === 'Bad Coords'), false);

  const geojson = ctx.window.toChargingGeoJson(all);
  assert.equal(geojson.type, 'FeatureCollection');
  assert.equal(geojson.features.length, 4);
  assert.equal(geojson.features.some((feature) => feature.properties.name === 'Bad Coords'), false);
  assert.equal(geojson.features.find((feature) => feature.properties.name === 'Car Maintenance').properties.is_available_for_use, false);
  assert.deepEqual(normalize(geojson.features[0].geometry.coordinates), [106.6, 10.7]);
});
