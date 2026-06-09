const test = require('node:test');
const assert = require('node:assert/strict');

const {
  HCMC_PROVINCE_ID,
  buildStationPayload,
  enrichCarStationsWithCapabilities,
  mapChargingAvailability,
  parseChargingPortProfiles,
  parseVinFastCapabilityKml,
  processVinFastPayload,
  validateSourceCoordinates
} = require('../lib/scripts/vinfast_data_processor');

test('vinfast_data_processor scopes HCMC stations, excludes unavailable records, and maps charging_status', () => {
  const payload = {
    data: [
      {
        entity_id: 'valid-active-car',
        name: 'Valid Active Car',
        address: 'District 1, Ho Chi Minh City',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'ACTIVE',
        lat: '10.776',
        lng: '106.700'
      },
      {
        entity_id: 'outside-province',
        name: 'Outside Province',
        address: 'Ho Chi Minh label but wrong province',
        province_id: '2483',
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'ACTIVE',
        lat: '10.776',
        lng: '106.700'
      },
      {
        entity_id: 'unavailable',
        name: 'Coming Soon',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'UNAVAILABLE',
        lat: '10.776',
        lng: '106.700'
      },
      {
        entity_id: 'placeholder',
        name: 'Placeholder Coordinates',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'BUSY',
        lat: '1.000000',
        lng: '1.000000'
      },
      {
        entity_id: 'missing-coordinates',
        name: 'Missing Coordinates',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'bike_charging_station',
        status: '1',
        charging_status: 'ACTIVE'
      },
      {
        entity_id: 'maintenance',
        name: 'Maintenance Station',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'OUTOFSERVICE',
        lat: '10.8',
        lng: '106.7'
      },
      {
        entity_id: 'inactive',
        name: 'Inactive Station',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'bike_charging_station',
        status: '1',
        charging_status: 'INACTIVE',
        lat: '10.81',
        lng: '106.71'
      },
      {
        entity_id: 'unknown-status',
        name: 'Unknown Status Station',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'battery_swap_station',
        status: '1',
        lat: '10.82',
        lng: '106.72'
      },
      {
        entity_id: 'multi-type',
        name: 'Multi Type Station',
        address: 'HCMC',
        province_id: HCMC_PROVINCE_ID,
        category_slug: 'car_charging_station',
        status: '1',
        charging_status: 'BUSY',
        lat: '10.8',
        lng: '106.7',
        multiple_type: ['2444', '2445', '5841']
      }
    ]
  };

  const result = processVinFastPayload(payload);

  assert.equal(result.carStations.length, 4);
  assert.equal(result.bikeStations.length, 3);
  assert.equal(result.batteryStations.length, 2);
  assert.equal(result.summary.excluded_unavailable_count, 1);
  assert.equal(result.allStations.some((station) => station.id === 'outside-province'), false);
  assert.equal(result.allStations.some((station) => station.id === 'unavailable'), false);

  const active = result.carStations.find((station) => station.id === 'valid-active-car');
  assert.equal(active.latitude, 10.776);
  assert.equal(active.longitude, 106.7);
  assert.equal(active.coordinate_status, 'valid');
  assert.equal(active.source_province_id, HCMC_PROVINCE_ID);
  assert.equal(active.source_charging_status, 'ACTIVE');
  assert.equal(active.status_code, 1);
  assert.equal(active.status_label, 'Active');
  assert.equal(active.is_visible_on_map, true);
  assert.equal(active.is_available_for_use, true);
  assert.equal(active.charger_profile, 'car_dc_60');
  assert.equal(active.charger_power_kw, 60);
  assert.equal(active.slot_count, 2);
  assert.equal(active.target_battery_pct, 80);
  assert.equal(active.capability_source, 'category_default');

  const placeholder = result.carStations.find((station) => station.id === 'placeholder');
  assert.equal(placeholder.latitude, null);
  assert.equal(placeholder.longitude, null);
  assert.equal(placeholder.has_coordinates, false);
  assert.equal(placeholder.coordinate_status, 'invalid');
  assert.equal(placeholder.coordinate_issue, 'source_placeholder_1_1');
  assert.equal(placeholder.source_latitude, '1.000000');
  assert.equal(placeholder.source_longitude, '1.000000');
  assert.equal(placeholder.status_code, 2);
  assert.equal(placeholder.status_label, 'Busy');
  assert.equal(placeholder.is_available_for_use, false);

  const missing = result.bikeStations.find((station) => station.id === 'missing-coordinates');
  assert.equal(missing.coordinate_issue, 'missing_coordinates');
  assert.equal(missing.is_available_for_use, false);
  assert.equal(missing.charger_profile, 'bike_ac');
  assert.equal(missing.slot_count_label, '2-4');
  assert.equal(missing.target_battery_pct, 100);

  const maintenance = result.carStations.find((station) => station.id === 'maintenance');
  assert.equal(maintenance.status_code, 3);
  assert.equal(maintenance.status_label, 'Maintenance');
  assert.equal(maintenance.has_coordinates, true);
  assert.equal(maintenance.is_visible_on_map, true);
  assert.equal(maintenance.is_available_for_use, false);

  const inactive = result.bikeStations.find((station) => station.id === 'inactive');
  assert.equal(inactive.status_code, 3);
  assert.equal(inactive.status_label, 'Maintenance');
  assert.equal(inactive.is_available_for_use, false);

  const unknown = result.batteryStations.find((station) => station.id === 'unknown-status');
  assert.equal(unknown.status_code, 0);
  assert.equal(unknown.status_label, 'Unknown');
  assert.equal(unknown.availability_source, 'missing_charging_status');
  assert.equal(unknown.is_available_for_use, true);

  assert.ok(result.carStations.some((station) => station.id === 'multi-type'));
  assert.ok(result.bikeStations.some((station) => station.id === 'multi-type'));
  assert.ok(result.batteryStations.some((station) => station.id === 'multi-type'));
});

test('vinfast_data_processor maps availability statuses', () => {
  assert.deepEqual(mapChargingAvailability('ACTIVE'), {
    status_code: 1,
    status_label: 'Active',
    status_allows_use: true,
    availability_source: 'charging_status'
  });
  assert.deepEqual(mapChargingAvailability('BUSY'), {
    status_code: 2,
    status_label: 'Busy',
    status_allows_use: true,
    availability_source: 'charging_status'
  });
  assert.deepEqual(mapChargingAvailability('INACTIVE'), {
    status_code: 3,
    status_label: 'Maintenance',
    status_allows_use: false,
    availability_source: 'charging_status'
  });
  assert.deepEqual(mapChargingAvailability(undefined), {
    status_code: 0,
    status_label: 'Unknown',
    status_allows_use: true,
    availability_source: 'missing_charging_status'
  });
});

test('vinfast_data_processor parses mixed Google My Maps charger port profiles', () => {
  const profiles = parseChargingPortProfiles('1 cổng 250KW 8 cổng 60KW 1 cổng 11KW');

  assert.deepEqual(profiles.map((profile) => ({
    slot_count: profile.slot_count,
    power_kw: profile.power_kw,
    charger_profile: profile.charger_profile,
    current_type: profile.current_type,
    target_battery_pct: profile.target_battery_pct
  })), [
    {
      slot_count: 1,
      power_kw: 250,
      charger_profile: 'car_dc_250',
      current_type: 'DC',
      target_battery_pct: 80
    },
    {
      slot_count: 8,
      power_kw: 60,
      charger_profile: 'car_dc_60',
      current_type: 'DC',
      target_battery_pct: 80
    },
    {
      slot_count: 1,
      power_kw: 11,
      charger_profile: 'car_ac_11',
      current_type: 'AC',
      target_battery_pct: 100
    }
  ]);
});

test('vinfast_data_processor parses Google My Maps KML capability records', () => {
  const kml = `<?xml version="1.0" encoding="UTF-8"?>
    <kml>
      <Document>
        <name>Trạm sạc VinFast - Nhanh DC</name>
        <description>Cập nhật lần cuối 19/04/2026</description>
        <Folder>
          <name>1. Siêu nhanh 250KW - 360KW</name>
          <Placemark>
            <name>Vincom Plaza Hà Tĩnh</name>
            <ExtendedData>
              <Data name="Latitude"><value>18.3367</value></Data>
              <Data name="Longitude"><value>105.895203</value></Data>
              <Data name="Địa Chỉ"><value>Hà Tĩnh</value></Data>
              <Data name="Cổng sạc"><value>5 cổng 250KW</value></Data>
              <Data name="Trạm sạc"><value>Ô tô điện</value></Data>
            </ExtendedData>
            <Point><coordinates>105.895203,18.3367,0</coordinates></Point>
          </Placemark>
        </Folder>
      </Document>
    </kml>`;

  const capabilities = parseVinFastCapabilityKml(kml);

  assert.equal(capabilities.length, 1);
  assert.equal(capabilities[0].name, 'Vincom Plaza Hà Tĩnh');
  assert.equal(capabilities[0].address, 'Hà Tĩnh');
  assert.equal(capabilities[0].source_folder, '1. Siêu nhanh 250KW - 360KW');
  assert.equal(capabilities[0].source_updated_at, '19/04/2026');
  assert.equal(capabilities[0].charger_profiles[0].power_kw, 250);
  assert.equal(capabilities[0].charger_profiles[0].slot_count, 5);
});

test('vinfast_data_processor enriches car stations with matched KML capabilities', () => {
  const defaultCapability = {
    charger_profile: 'car_dc_60',
    charger_power_kw: 60,
    slot_count: 2,
    slot_count_label: null,
    target_battery_pct: 80,
    capability_source: 'category_default'
  };
  const carStations = [
    {
      ...defaultCapability,
      id: 'coordinate-match',
      name: 'Bãi đỗ xe Vinmec Central Park',
      address: 'Vinhomes Central Park',
      latitude: 10.793915,
      longitude: 106.720329
    },
    {
      ...defaultCapability,
      id: 'fallback-match',
      name: 'Vinhomes Marina',
      address: 'Hải Phòng',
      latitude: 20.825,
      longitude: 106.689
    },
    {
      ...defaultCapability,
      id: 'unmatched',
      name: 'Unknown Station',
      address: 'HCMC',
      latitude: 10.7,
      longitude: 106.7
    }
  ];
  const capabilities = [
    {
      source: 'google_mymaps_kml',
      name: 'Bãi đỗ xe Vinmec Central Park - Trong hầm',
      address: 'Vinhomes Central Park',
      latitude: 10.793916,
      longitude: 106.720328,
      raw_port_text: '2 cổng 80KW 6 cổng 22KW',
      source_folder: '5. Nhanh 80KW',
      source_updated_at: '19/04/2026',
      charger_profiles: parseChargingPortProfiles('2 cổng 80KW 6 cổng 22KW')
    },
    {
      source: 'google_mymaps_kml',
      name: 'Vinhomes Marina',
      address: 'Hải Phòng',
      latitude: 20.820971,
      longitude: 106.689148,
      raw_port_text: '1 cổng 250KW 8 cổng 60KW 1 cổng 11KW',
      source_folder: '1. Siêu nhanh 250KW - 360KW',
      source_updated_at: '19/04/2026',
      charger_profiles: parseChargingPortProfiles('1 cổng 250KW 8 cổng 60KW 1 cổng 11KW')
    }
  ];

  const result = enrichCarStationsWithCapabilities(carStations, capabilities);
  const coordinateMatch = result.stations.find((station) => station.id === 'coordinate-match');
  const fallbackMatch = result.stations.find((station) => station.id === 'fallback-match');
  const unmatched = result.stations.find((station) => station.id === 'unmatched');

  assert.equal(result.summary.capability_matched_station_count, 2);
  assert.equal(coordinateMatch.capability_source, 'google_mymaps_kml');
  assert.equal(coordinateMatch.capability_match.method, 'coordinate');
  assert.equal(coordinateMatch.charger_power_kw, 80);
  assert.equal(coordinateMatch.charger_profile, 'car_dc_60');
  assert.equal(coordinateMatch.slot_count, 2);
  assert.equal(coordinateMatch.slot_count_label, '2 cổng 80KW 6 cổng 22KW');
  assert.equal(fallbackMatch.capability_match.method, 'name_address');
  assert.equal(fallbackMatch.charger_power_kw, 250);
  assert.equal(fallbackMatch.charger_profiles.length, 3);
  assert.equal(unmatched.capability_source, 'category_default');
  assert.equal(unmatched.charger_power_kw, 60);
});

test('vinfast_data_processor identifies non-numeric and out-of-bounds coordinates', () => {
  assert.deepEqual(validateSourceCoordinates('abc', '106.7'), {
    valid: false,
    latitude: null,
    longitude: null,
    issue: 'non_numeric_coordinates'
  });

  assert.deepEqual(validateSourceCoordinates('24', '106.7'), {
    valid: false,
    latitude: null,
    longitude: null,
    issue: 'outside_vietnam_bounds'
  });
});

test('vinfast_data_processor builds compact audit metadata for station files', () => {
  const payload = buildStationPayload([
    { id: 'valid', coordinate_status: 'valid', has_coordinates: true },
    { id: 'invalid', coordinate_status: 'invalid', has_coordinates: false, coordinate_issue: 'source_placeholder_1_1' }
  ]);

  assert.deepEqual(Object.keys(payload.metadata), ['invalid_by_issue']);
  assert.equal(payload.metadata.invalid_by_issue.null, 1);
  assert.equal(payload.metadata.invalid_by_issue.source_placeholder_1_1, 1);
  assert.equal(payload.stations.length, 2);
});
