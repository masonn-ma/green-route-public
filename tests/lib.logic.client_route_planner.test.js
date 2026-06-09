const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

const START = { lat: 10.75, lon: 106.65 };
const END_NEAR = { lat: 10.76, lon: 106.66 };
const END_FAR = { lat: 10.75, lon: 106.95 };
const FORWARD_STATION = {
  id: 'forward-station',
  name: 'Forward Station',
  latitude: 10.75,
  longitude: 106.78,
  has_coordinates: true,
  coordinate_status: 'valid',
  is_available_for_use: true,
  status_code: 1,
  status_label: 'Active',
  capability_source: 'category_default'
};
const ASSUMED_CAR_DC60_WARNING = 'This station has missing voltage data; currently assuming it has 60kW charging.';

function estimateDcChargingMinutes(arrivalPct, targetPct, baseMinutes) {
  const arrival = Math.max(0, Math.min(100, Number(arrivalPct) || 0));
  const target = Math.max(0, Math.min(100, Number(targetPct) || 0));
  if (arrival >= target) {
    return 0;
  }
  const effectiveStart = Math.max(arrival, 10);
  if (effectiveStart >= target) {
    return 0;
  }

  return Math.ceil(((target - effectiveStart) * baseMinutes) / (target - 10));
}

function buildAqiPayload() {
  return {
    station_count: 1,
    city_average_aqi: 60,
    stations: [{
      name: 'AQI A',
      aqi: 60,
      latitude: 10.75,
      longitude: 106.65,
      coverage_radius_m: 3000,
      secondary_coverage_radius_m: 6000
    }]
  };
}

function createPlannerContext(datasets = {}) {
  const datasetCalls = [];
  const routeFetches = [];

  const ctx = loadBrowserScript('lib/logic/client_route_planner.js', {
    module: {
      exports: {}
    },
    window: {
      greenRouteDataStore: {
        loadDatasetWithRefresh: async (options) => {
          datasetCalls.push(options.datasetType);

          if (options.datasetType === 'aqi.zones') {
            return { payload: buildAqiPayload() };
          }

          return {
            payload: {
              stations: datasets[options.datasetType] || []
            }
          };
        }
      }
    },
    fetch: async (url) => {
      const coordinatePart = String(url).split('/driving/')[1]?.split('?')[0] || '';
      const waypointCount = coordinatePart ? coordinatePart.split(';').length : 0;
      const isNearRoute = coordinatePart.includes('106.66,10.76');
      routeFetches.push({ url, waypointCount });

      return {
        ok: true,
        json: async () => ({
          code: 'Ok',
          routes: [{
            distance: waypointCount > 2 ? 56000 : isNearRoute ? 1000 : 50000,
            duration: waypointCount > 2 ? 3600 : isNearRoute ? 120 : 3000,
            geometry: {
              type: 'LineString',
              coordinates: isNearRoute
                ? [[106.65, 10.75], [106.66, 10.76]]
                : waypointCount > 2
                ? [[106.65, 10.75], [106.78, 10.75], [106.95, 10.75]]
                : [[106.65, 10.75], [106.95, 10.75]]
            },
            legs: []
          }]
        })
      };
    }
  });

  return {
    ctx,
    datasetCalls,
    routeFetches,
    planner: ctx.window.greenRouteClientPlanner
  };
}

test('client_route_planner plans from browser-local datasets and OSRM fetch', async () => {
  const { planner } = createPlannerContext();

  const plan = await planner.planRouteWithLocalData(
    START,
    END_NEAR,
    {
      battery_pct: 72,
      nominal_range_km: 50
    }
  );

  assert.equal(plan.routes[0].label, 'optimal');
  assert.equal(plan.routes[0].avg_aqi, 60);
  assert.equal(plan.routes[0].usable_range_km, 36);
  assert.equal(plan.routes[0].travel_duration_s, undefined);
  assert.equal(plan.routes[0].charging_duration_s, undefined);
  assert.equal(plan.routes[0].total_duration_s, undefined);
  assert.equal(plan.routing_info.alternative_source, 'osrm_browser');
  assert.equal(plan.routing_info.battery.requires_charging_stop, false);
});

test('charging car route uses car dataset and adds DC60 charging duration breakdown', async () => {
  const { planner, datasetCalls } = createPlannerContext({
    'charging.car': [FORWARD_STATION]
  });

  const plan = await planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  const chargingRoute = plan.routes.find((route) => route.label === 'charging_stop');
  assert.ok(chargingRoute);
  assert.ok(datasetCalls.includes('charging.car'));
  assert.equal(plan.routing_info.battery.station_type, 'car_charging');
  assert.equal(plan.routing_info.battery.usable_range_km, 25);
  const expectedMinutes = estimateDcChargingMinutes(
    chargingRoute.charging_stops[0].arrival_battery_pct,
    chargingRoute.charging_stops[0].target_battery_pct,
    40
  );
  assert.equal(chargingRoute.charging_duration_s, expectedMinutes * 60);
  assert.equal(chargingRoute.travel_duration_s, 3600);
  assert.equal(chargingRoute.total_duration_s, 3600 + expectedMinutes * 60);
  assert.equal(chargingRoute.duration_s, 3600);
  assert.equal(chargingRoute.charging_stops[0].estimated_charging_minutes, expectedMinutes);
  assert.equal(chargingRoute.charging_stops[0].charger_profile, 'car_dc_60');
  assert.equal(chargingRoute.charging_stops[0].slot_count, 2);
  assert.equal(chargingRoute.charging_stops[0].target_battery_pct, 80);
  assert.equal(chargingRoute.charging_stops[0].charger_capability_warning, ASSUMED_CAR_DC60_WARNING);
  assert.equal(chargingRoute.charging_warnings.length, 1);
  assert.equal(chargingRoute.charging_warnings[0], ASSUMED_CAR_DC60_WARNING);
});

test('charging bike route uses bike dataset and AC charging estimate', async () => {
  const { planner, datasetCalls } = createPlannerContext({
    'charging.bike': [FORWARD_STATION]
  });

  const plan = await planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_bike',
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  const chargingRoute = plan.routes.find((route) => route.label === 'charging_stop');
  assert.ok(chargingRoute);
  assert.ok(datasetCalls.includes('charging.bike'));
  assert.equal(plan.routing_info.battery.station_type, 'bike_charging');
  assert.equal(chargingRoute.charging_stops[0].charger_profile, 'bike_ac');
  assert.equal(chargingRoute.charging_stops[0].target_battery_pct, 100);
  assert.equal(chargingRoute.charging_stops[0].slot_count_label, '2-4');
  assert.equal(chargingRoute.charging_stops[0].estimated_charging_minutes > 0, true);
});

test('charging car 250kW compatibility changes DC250 timing', async () => {
  const station = {
    ...FORWARD_STATION,
    id: 'dc250',
    charger_profile: 'car_dc_250',
    capability_source: 'google_mymaps_kml'
  };
  const fastContext = createPlannerContext({ 'charging.car': [station] });
  const limitedContext = createPlannerContext({ 'charging.car': [station] });

  const fastPlan = await fastContext.planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: true,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );
  const limitedPlan = await limitedContext.planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: false,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  const fastStop = fastPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  const limitedStop = limitedPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  assert.equal(fastStop.charger_profile, 'car_dc_250');
  assert.equal(
    fastStop.estimated_charging_minutes,
    estimateDcChargingMinutes(
      fastStop.arrival_battery_pct,
      fastStop.target_battery_pct,
      28
    )
  );
  assert.equal(limitedStop.charger_profile, 'car_dc_60');
  assert.equal(
    limitedStop.estimated_charging_minutes,
    estimateDcChargingMinutes(
      limitedStop.arrival_battery_pct,
      limitedStop.target_battery_pct,
      40
    )
  );
  assert.equal(limitedStop.charger_capability_warning, null);
});

test('charging car uses VinFast model-specific DC60 charging timing when available', async () => {
  const station = {
    ...FORWARD_STATION,
    id: 'vf6-car-dc60',
    charger_profile: 'car_dc_60',
    capability_source: 'google_mymaps_kml'
  };
  const vinfastContext = createPlannerContext({ 'charging.car': [station] });

  const plan = await vinfastContext.planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      battery_pct: 50,
      nominal_range_km: 50,
      vehicle_brand: 'VinFast',
      vehicle_model: 'VF 6',
      supports_dc_250kw: true
    }
  );

  const stop = plan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  assert.equal(stop.charger_profile, 'car_dc_60');
  assert.equal(
    stop.estimated_charging_minutes,
    estimateDcChargingMinutes(
      stop.arrival_battery_pct,
      stop.target_battery_pct,
      42
    )
  );
});

test('charging car uses VinFast model-specific DC250 timing when profile compatible', async () => {
  const station = {
    ...FORWARD_STATION,
    id: 'vf6-car-dc250',
    charger_profile: 'car_dc_250',
    capability_source: 'google_mymaps_kml'
  };
  const vinfastContext = createPlannerContext({ 'charging.car': [station] });

  const plan = await vinfastContext.planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      battery_pct: 50,
      nominal_range_km: 50,
      vehicle_brand: 'VinFast',
      vehicle_model: 'VF6',
      supports_dc_250kw: true
    }
  );

  const stop = plan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  assert.equal(stop.charger_profile, 'car_dc_250');
  assert.equal(
    stop.estimated_charging_minutes,
    estimateDcChargingMinutes(
      stop.arrival_battery_pct,
      stop.target_battery_pct,
      25
    )
  );
});

test('charging car route selects highest compatible profile from mixed station capabilities', async () => {
  const station = {
    ...FORWARD_STATION,
    id: 'mixed-capability',
    capability_source: 'google_mymaps_kml',
    charger_profiles: [
      {
        charger_profile: 'car_dc_250',
        charger_power_kw: 250,
        power_kw: 250,
        slot_count: 1,
        target_battery_pct: 80,
        current_type: 'DC'
      },
      {
        charger_profile: 'car_dc_60',
        charger_power_kw: 60,
        power_kw: 60,
        slot_count: 8,
        target_battery_pct: 80,
        current_type: 'DC'
      },
      {
        charger_profile: 'car_ac_11',
        charger_power_kw: 11,
        power_kw: 11,
        slot_count: 1,
        target_battery_pct: 100,
        current_type: 'AC'
      }
    ]
  };
  const fastContext = createPlannerContext({ 'charging.car': [station] });
  const limitedContext = createPlannerContext({ 'charging.car': [station] });

  const fastPlan = await fastContext.planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: true,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );
  const limitedPlan = await limitedContext.planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: false,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  const fastStop = fastPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  const limitedStop = limitedPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];

  assert.equal(fastStop.charger_profile, 'car_dc_250');
  assert.equal(fastStop.charger_power_kw, 250);
  assert.equal(fastStop.slot_count, 1);
  assert.equal(
    fastStop.estimated_charging_minutes,
    estimateDcChargingMinutes(
      fastStop.arrival_battery_pct,
      fastStop.target_battery_pct,
      28
    )
  );
  assert.equal(limitedStop.charger_profile, 'car_dc_60');
  assert.equal(limitedStop.charger_power_kw, 60);
  assert.equal(limitedStop.slot_count, 8);
  assert.equal(
    limitedStop.estimated_charging_minutes,
    estimateDcChargingMinutes(
      limitedStop.arrival_battery_pct,
      limitedStop.target_battery_pct,
      40
    )
  );
  assert.equal(limitedStop.charger_capability_warning, null);
});

test('charging car without 250kW compatibility prefers non-250 stations when mixed', async () => {
  const non250Station = {
    ...FORWARD_STATION,
    id: 'dc60',
    longitude: 106.75,
    charger_profile: 'car_dc_60',
    capability_source: 'google_mymaps_kml'
  };

  const dc250OnlyStation = {
    ...FORWARD_STATION,
    id: 'dc250-only',
    longitude: 106.82,
    charger_profile: 'car_dc_250',
    capability_source: 'google_mymaps_kml'
  };

  const { planner } = createPlannerContext({
    'charging.car': [non250Station, dc250OnlyStation]
  });

  const limitedPlan = await planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: false,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );
  const limitedStop = limitedPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  assert.equal(limitedStop.id, 'dc60');
  assert.equal(limitedStop.charger_profile, 'car_dc_60');

  const fastPlan = await planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: true,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );
  const fastStop = fastPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  assert.equal(fastStop.id, 'dc250-only');
  assert.equal(fastStop.charger_profile, 'car_dc_250');
});

test('charging car without 250kW compatibility can still use 250-only stations if no alternative exists', async () => {
  const dc250OnlyStation = {
    ...FORWARD_STATION,
    id: 'dc250-only',
    longitude: 106.75,
    charger_profile: 'car_dc_250',
    capability_source: 'google_mymaps_kml'
  };

  const { planner } = createPlannerContext({
    'charging.car': [dc250OnlyStation]
  });

  const limitedPlan = await planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'charging_car',
      supports_dc_250kw: false,
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  const limitedStop = limitedPlan.routes.find((route) => route.label === 'charging_stop').charging_stops[0];
  assert.equal(limitedStop.id, 'dc250-only');
  assert.equal(limitedStop.charger_profile, 'car_dc_60');
});

test('battery-swap routes do not add charging duration breakdown', async () => {
  const { planner } = createPlannerContext({
    'charging.battery_swap': [FORWARD_STATION]
  });

  const plan = await planner.planRouteWithLocalData(
    START,
    END_FAR,
    {
      vehicle_class: 'battery_swap_bike',
      battery_pct: 50,
      nominal_range_km: 50
    }
  );

  const swapRoute = plan.routes.find((route) => route.label === 'battery_swap');
  assert.ok(swapRoute);
  assert.equal(swapRoute.charging_duration_s, undefined);
  assert.equal(swapRoute.total_duration_s, undefined);
  assert.equal(swapRoute.charging_stops[0].estimated_charging_minutes, undefined);
  assert.equal(swapRoute.charging_stops[0].target_battery_pct, null);
  assert.equal(plan.routing_info.battery.station_type, 'battery_swap');
});
