const test = require('node:test');
const assert = require('node:assert/strict');

const { buildStationPayload } = require('../lib/scripts/vinfast_data_processor');

test('charging station payload metadata is derived from station records', () => {
  const payload = buildStationPayload([
    {
      id: 'valid-a',
      coordinate_status: 'valid',
      has_coordinates: true
    },
    {
      id: 'valid-b',
      coordinate_status: 'valid',
      has_coordinates: true
    },
    {
      id: 'invalid-a',
      coordinate_status: 'invalid',
      has_coordinates: false,
      coordinate_issue: 'source_placeholder_1_1'
    }
  ]);

  assert.deepEqual(Object.keys(payload.metadata), ['invalid_by_issue']);
  assert.deepEqual(payload.metadata.invalid_by_issue, {
    null: 2,
    source_placeholder_1_1: 1
  });
  assert.equal(payload.stations.length, 3);
});
