const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DANGER_THRESHOLD_PCT,
  estimateBatteryForDistance,
  buildActualLegBatterySummary,
  buildDirectRouteBatteryMetadata,
  buildSwapRouteBatteryMetadata,
  planBatterySwapStops
} = require('../lib/logic/battery_route_planner');

const BASE_LAT = 10.75;
const BASE_LON = 106.65;
const KM_PER_DEGREE_LAT = 111.32;
const KM_PER_DEGREE_LON = 111.32 * Math.cos(BASE_LAT * Math.PI / 180);

function pointAtKm(eastKm, northKm = 0) {
  return {
    lat: BASE_LAT + northKm / KM_PER_DEGREE_LAT,
    lon: BASE_LON + eastKm / KM_PER_DEGREE_LON
  };
}

function station(id, eastKm, northKm = 0, overrides = {}) {
  const point = pointAtKm(eastKm, northKm);
  return {
    id,
    name: `Station ${id}`,
    address: `Address ${id}`,
    latitude: point.lat,
    longitude: point.lon,
    has_coordinates: true,
    coordinate_status: 'valid',
    is_available_for_use: true,
    status_code: 1,
    ...overrides
  };
}

test('safe direct trip needs no battery-swap stop', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(8),
    directDistanceM: 10000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50,
      station_type: 'battery_swap'
    },
    stations: [station('unused', 4)]
  });

  assert.equal(plan.feasibility_state, 'directly_reachable');
  assert.equal(plan.requires_charging_stop, false);
  assert.equal(plan.charging_stops.length, 0);
  assert.equal(plan.direct_arrival_battery_pct, 30);
});

test('direct trip arriving below 15 percent returns warning plus detour option', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(16),
    directDistanceM: 20000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [station('midpoint', 8)]
  });

  assert.equal(plan.feasibility_state, 'direct_reachable_low_arrival');
  assert.equal(plan.direct_arrival_battery_pct, 10);
  assert.equal(plan.requires_charging_stop, true);
  assert.equal(plan.charging_stops.length, 1);
  assert.match(plan.warning, /Direct route arrives below 15%/);
});

test('direct low-arrival trip exposes detour waypoint and safe post-swap leg summary', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(16),
    directDistanceM: 18500,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [station('safe-detour', 9)]
  });

  assert.equal(plan.feasibility_state, 'direct_reachable_low_arrival');
  assert.equal(plan.direct_arrival_battery_pct, 13);
  assert.equal(plan.charging_stops.length, 1);
  assert.equal(plan.detour_waypoints.length, 1);
  assert.equal(plan.detour_waypoints[0].lat, plan.charging_stops[0].latitude);
  assert.equal(plan.detour_waypoints[0].lon, plan.charging_stops[0].longitude);
  assert.equal(plan.leg_battery_summary.length, 2);
  assert.equal(plan.leg_battery_summary[0].swaps_at_end, true);
  assert.equal(plan.leg_battery_summary[0].departure_battery_pct, 100);
  assert.equal(plan.leg_battery_summary[1].to, 'destination');
  assert.equal(plan.leg_battery_summary[1].is_danger_low, false);
});

test('direct low-arrival trip keeps direct warning when no safer swap detour exists', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(16),
    directDistanceM: 20000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: []
  });

  assert.equal(plan.feasibility_state, 'direct_reachable_low_arrival');
  assert.equal(plan.requires_charging_stop, true);
  assert.equal(plan.requires_multiple_stops, false);
  assert.equal(plan.charging_stops.length, 0);
  assert.equal(plan.detour_waypoints.length, 0);
  assert.equal(plan.leg_battery_summary.length, 1);
  assert.equal(plan.leg_battery_summary[0].to, 'destination');
  assert.equal(plan.leg_battery_summary[0].is_danger_low, true);
  assert.match(plan.warning, /no safer battery-swap detour was found/);
});

test('unreachable one-stop trip selects a battery-swap station', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [station('one-stop', 16)]
  });

  assert.equal(plan.feasibility_state, 'swap_detour_available');
  assert.equal(plan.requires_charging_stop, true);
  assert.equal(plan.requires_multiple_stops, false);
  assert.equal(plan.charging_stops.length, 1);
  assert.equal(plan.charging_stops[0].id, 'one-stop');
});

test('unreachable one-stop trip prefers the reachable station with better destination progress', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('closer-but-less-progress', 8),
      station('better-progress', 16),
      station('unreachable-progress', 24)
    ]
  });

  assert.equal(plan.feasibility_state, 'swap_detour_available');
  assert.equal(plan.charging_stops.length, 1);
  assert.equal(plan.charging_stops[0].id, 'better-progress');
  assert.equal(plan.charging_stops[0].arrival_battery_pct < 15, true);
  assert.equal(plan.leg_battery_summary.length, 2);
  assert.equal(plan.leg_battery_summary[0].to, 'Station better-progress');
  assert.equal(plan.leg_battery_summary[1].to, 'destination');
  assert.equal(plan.leg_battery_summary[1].is_reachable, true);
});

test('unreachable one-stop trip keeps stop metadata needed by route response', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [station('metadata-stop', 16)]
  });

  assert.equal(plan.charging_stops.length, 1);
  assert.deepEqual(Object.keys(plan.charging_stops[0]).sort(), [
    'address',
    'arrival_battery_pct',
    'departure_battery_pct',
    'id',
    'latitude',
    'leg_distance_m',
    'longitude',
    'name',
    'selection_scope',
    'station_key',
    'station_type',
    'stop_index'
  ]);
  assert.equal(plan.charging_stops[0].station_type, 'battery_swap');
  assert.equal(plan.charging_stops[0].stop_index, 0);
  assert.equal(Number.isFinite(plan.charging_stops[0].leg_distance_m), true);
});

test('long trip selects multiple ordered battery-swap stops and resets battery after each swap', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(72),
    directDistanceM: 90000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('first', 16),
      station('second', 48)
    ]
  });

  assert.equal(plan.feasibility_state, 'multi_stop_swap_detour_available');
  assert.equal(plan.requires_multiple_stops, true);
  assert.deepEqual(plan.charging_stops.map((stop) => stop.id), ['first', 'second']);
  assert.equal(plan.charging_stops[0].departure_battery_pct, 100);
  assert.equal(plan.charging_stops[1].departure_battery_pct, 100);
  assert.equal(
    plan.leg_battery_summary.filter((leg) => leg.swaps_at_end).every((leg) => leg.departure_battery_pct === 100),
    true
  );
});

test('long trip builds an ordered multi-stop chain from shuffled station input', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(96),
    directDistanceM: 120000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('third', 80),
      station('unreachable-from-start', 40),
      station('first', 16),
      station('second', 48)
    ]
  });

  assert.equal(plan.feasibility_state, 'multi_stop_swap_detour_available');
  assert.equal(plan.requires_charging_stop, true);
  assert.equal(plan.requires_multiple_stops, true);
  assert.deepEqual(plan.charging_stops.map((stop) => stop.id), ['first', 'second', 'third']);
  assert.deepEqual(plan.charging_stops.map((stop) => stop.stop_index), [0, 1, 2]);
  assert.equal(plan.leg_battery_summary.length, 4);
  assert.deepEqual(plan.leg_battery_summary.map((leg) => leg.from), [
    'start',
    'Station first',
    'Station second',
    'Station third'
  ]);
  assert.equal(plan.leg_battery_summary.every((leg) => leg.is_reachable), true);
  assert.equal(plan.leg_battery_summary.slice(0, 3).every((leg) => leg.departure_battery_pct === 100), true);
});

test('long trip returns no reachable station when a later required link is missing', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(96),
    directDistanceM: 120000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('first', 16),
      station('second', 48)
    ]
  });

  assert.equal(plan.feasibility_state, 'no_reachable_station');
  assert.equal(plan.failure_reason, 'no_reachable_station');
  assert.equal(plan.charging_stops.length, 0);
  assert.equal(plan.detour_waypoints.length, 0);
  assert.equal(plan.requires_multiple_stops, false);
});

test('starting below danger threshold chooses closest reachable swap station first', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(20),
    directDistanceM: 25000,
    options: {
      battery_pct: 10,
      nominal_range_km: 50
    },
    stations: [
      station('closest', 2),
      station('farther', 4)
    ]
  });

  assert.equal(plan.charging_stops[0].id, 'closest');
  assert.equal(plan.charging_stops[0].selection_scope, 'closest_reachable');
});

test('repeated and backward station candidates are rejected when they do not improve progress', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('behind', -4),
      station('also-behind', -8)
    ]
  });

  assert.equal(plan.feasibility_state, 'no_reachable_station');
  assert.equal(plan.charging_stops.length, 0);
  assert.equal(plan.failure_reason, 'no_reachable_station');
});

test('invalid and unusable stations are ignored during station ranking', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('invalid-coords', 8, 0, {
        latitude: null,
        longitude: null,
        has_coordinates: false,
        coordinate_status: 'invalid'
      }),
      station('unavailable', 12, 0, {
        is_available_for_use: false
      }),
      station('valid', 16)
    ]
  });

  assert.equal(plan.feasibility_state, 'swap_detour_available');
  assert.deepEqual(plan.charging_stops.map((stop) => stop.id), ['valid']);
});

test('planner accepts stations already normalized by loadBatterySwapStations', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      {
        id: 'already-normalized',
        station_key: 'already-normalized',
        name: 'Already Normalized',
        address: '16 Example Street',
        latitude: pointAtKm(16).lat,
        longitude: pointAtKm(16).lon,
        station_type: 'battery_swap',
        is_available_for_use: true
      }
    ]
  });

  assert.equal(plan.feasibility_state, 'swap_detour_available');
  assert.deepEqual(plan.charging_stops.map((stop) => stop.id), ['already-normalized']);
});

test('corridor expansion is used once when default corridor has no reachable forward station', () => {
  const plan = planBatterySwapStops({
    startPoint: pointAtKm(0),
    endPoint: pointAtKm(32),
    directDistanceM: 40000,
    options: {
      battery_pct: 50,
      nominal_range_km: 50
    },
    stations: [
      station('expanded', 16, 3)
    ]
  });

  assert.equal(plan.feasibility_state, 'swap_detour_available');
  assert.equal(plan.charging_stops[0].selection_scope, 'expanded_corridor');
});

test('route battery metadata uses actual leg distances and marks swaps as full departure', () => {
  const stops = [
    {
      id: 'swap-a',
      station_key: 'swap-a',
      name: 'Swap A',
      latitude: 10.76,
      longitude: 106.66,
      leg_distance_m: 10000,
      arrival_battery_pct: 30,
      departure_battery_pct: 100
    }
  ];
  const metadata = buildSwapRouteBatteryMetadata(
    {
      distance_m: 26000,
      legs: [
        { distance: 11000 },
        { distance: 15000 }
      ]
    },
    stops,
    {
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  assert.equal(metadata.requires_stop, true);
  assert.equal(metadata.charging_stops[0].leg_distance_m, 11000);
  assert.equal(metadata.charging_stops[0].departure_battery_pct, 100);
  assert.equal(metadata.leg_battery_summary[0].departure_battery_pct, 100);
  assert.equal(metadata.arrival_battery_pct, 70);
});

test('direct route metadata warns when destination is below danger threshold', () => {
  const metadata = buildDirectRouteBatteryMetadata(
    { distance_m: 20000 },
    { battery_pct: 50, nominal_range_km: 50 }
  );

  assert.equal(metadata.requires_stop, false);
  assert.equal(metadata.arrival_battery_pct, 10);
  assert.match(metadata.battery_warning, /below 15%/);

  const summary = buildActualLegBatterySummary({
    legDistancesM: [20000],
    stops: [],
    options: { battery_pct: 50, nominal_range_km: 50 }
  });
  assert.equal(summary[0].is_danger_low, true);
  assert.equal(estimateBatteryForDistance(20000, 50, 50).is_danger_low, true);
  assert.equal(DANGER_THRESHOLD_PCT, 15);
});
