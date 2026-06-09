const test = require('node:test');
const assert = require('node:assert/strict');

const { loadBrowserScript } = require('./helpers/loadBrowserScript');

function createLeafletMock() {
  const layers = [];

  return {
    layers,
    map: {
      removeLayer: () => {},
      fitBounds: () => {}
    },
    L: {
      geoJSON: () => {
        const layer = {
          __routeId: null,
          addTo: () => layer,
          on: () => layer,
          bindPopup: () => layer,
          setStyle: () => layer,
          bringToFront: () => layer
        };
        layers.push(layer);
        return layer;
      },
      divIcon: (options) => options,
      featureGroup: () => ({
        getBounds: () => ({
          isValid: () => false
        })
      }),
      marker: () => ({
        bindPopup: function bindPopup() { return this; },
        addTo: function addTo() { return this; }
      })
    }
  };
}

function createDocumentMock() {
  const elements = new Map();

  return {
    __elements: elements,
    addEventListener: () => {},
    querySelector: () => null,
    createElement: () => ({}),
    getElementById: (id) => {
      if (!elements.has(id)) {
        elements.set(id, {
          id,
          innerHTML: '',
          classList: {
            add: () => {},
            remove: () => {}
          }
        });
      }

      return elements.get(id);
    }
  };
}

test('planRoute sends battery route options to the browser-local planner', async () => {
  const leaflet = createLeafletMock();
  let plannerOptions = null;
  const routePayload = {
    routes: [
      {
        id: 'route-0',
        label: 'optimal',
        distance_m: 1000,
        duration_s: 120,
        avg_aqi: 40,
        pollution_weight_multiplier: 1,
        arrival_battery_pct: 48,
        feasibility_state: 'directly_reachable',
        geometry_polyline: {
          type: 'LineString',
          coordinates: [
            [106.65, 10.75],
            [106.66, 10.76]
          ]
        }
      }
    ],
    routing_info: {
      battery: {
        feasibility_state: 'directly_reachable',
        direct_arrival_battery_pct: 48,
        requires_charging_stop: false
      }
    }
  };

  const ctx = loadBrowserScript('public/js/routes.js', {
    module: {
      exports: {}
    },
    window: {
      greenRouteApiBaseUrl: '',
      greenRouteClientPlanner: {
        planRouteWithLocalData: async (_start, _end, options) => {
          plannerOptions = options;
          return routePayload;
        }
      }
    },
    document: createDocumentMock(),
    map: leaflet.map,
    L: leaflet.L,
    alert: (message) => {
      throw new Error(`Unexpected alert: ${message}`);
    },
    fetch: async () => {
      throw new Error('Backend route fallback should not be used.');
    }
  });

  await ctx.module.exports.planRoute(
    { lat: 10.75, lon: 106.65 },
    { lat: 10.76, lon: 106.66 },
      {
      batteryPct: 72,
      nominalRangeKm: 50,
      stationType: 'car_charging',
      vehicleClass: 'charging_car',
      supportsDc250Kw: true,
      brand: 'VinFast',
      model: 'VF 6'
    }
  );

  assert.equal(plannerOptions.battery_pct, 72);
  assert.equal(plannerOptions.nominal_range_km, 50);
  assert.equal(plannerOptions.station_type, 'car_charging');
  assert.equal(plannerOptions.vehicle_class, 'charging_car');
  assert.equal(plannerOptions.supports_dc_250kw, 'true');
  assert.equal(plannerOptions.vehicle_brand, 'VinFast');
  assert.equal(plannerOptions.vehicle_model, 'VF 6');
  assert.equal(ctx.module.exports.routeState.selectedRouteId, 'route-0');
});

test('renderRoutes selects the battery-swap route when charging is needed', () => {
  const leaflet = createLeafletMock();
  const ctx = loadBrowserScript('public/js/routes.js', {
    module: {
      exports: {}
    },
    window: {
      greenRouteApiBaseUrl: ''
    },
    document: createDocumentMock(),
    map: leaflet.map,
    L: leaflet.L
  });
  const routes = [
    {
      id: 'route-0',
      label: 'optimal',
      distance_m: 40000,
      duration_s: 2400,
      arrival_battery_pct: -30,
      feasibility_state: 'swap_detour_available',
      geometry_polyline: {
        type: 'LineString',
        coordinates: [[106.65, 10.75], [106.8, 10.75]]
      }
    },
    {
      id: 'route-battery-swap',
      label: 'battery_swap',
      distance_m: 43000,
      duration_s: 2600,
      arrival_battery_pct: 60,
      feasibility_state: 'swap_detour_available',
      charging_stops: [
        {
          name: 'Swap A',
          arrival_battery_pct: 10,
          departure_battery_pct: 100
        }
      ],
      geometry_polyline: {
        type: 'LineString',
        coordinates: [[106.65, 10.75], [106.72, 10.75], [106.8, 10.75]]
      }
    }
  ];

  ctx.module.exports.renderRoutes(routes, {
    battery: {
      requires_charging_stop: true,
      detour_route_id: 'route-battery-swap',
      feasibility_state: 'swap_detour_available'
    },
    charging_stops: routes[1].charging_stops
  });

  assert.equal(ctx.module.exports.routeState.selectedRouteId, 'route-battery-swap');
});

test('renderRoutes displays charging time breakdown as rounded hours and minutes', () => {
  const leaflet = createLeafletMock();
  const documentMock = createDocumentMock();
  const ctx = loadBrowserScript('public/js/routes.js', {
    module: {
      exports: {}
    },
    window: {
      greenRouteApiBaseUrl: ''
    },
    document: documentMock,
    map: leaflet.map,
    L: leaflet.L
  });
  const routes = [
    {
      id: 'route-charging-stop',
      label: 'charging_stop',
      distance_m: 43000,
      duration_s: 3601,
      travel_duration_s: 3601,
      charging_duration_s: 2400,
      total_duration_s: 6001,
      arrival_battery_pct: 52,
      feasibility_state: 'charging_detour_available',
      charging_stops: [
        {
          name: 'DC Station',
          arrival_battery_pct: 12,
          departure_battery_pct: 80,
          estimated_charging_minutes: 40,
          charger_profile: 'car_dc_60',
          charger_capability_warning: 'This station has missing voltage data; currently assuming it has 60kW charging.',
          slot_count: 2,
          target_battery_pct: 80
        }
      ],
      geometry_polyline: {
        type: 'LineString',
        coordinates: [[106.65, 10.75], [106.72, 10.75], [106.8, 10.75]]
      }
    }
  ];

  ctx.module.exports.renderRoutes(routes, {
    battery: {
      requires_charging_stop: true,
      detour_route_id: 'route-charging-stop',
      feasibility_state: 'charging_detour_available',
      station_type: 'car_charging'
    },
    charging_stops: routes[0].charging_stops
  });

  const html = documentMock.__elements.get('search-info').innerHTML;
  assert.match(html, /Travel time: <strong>1h 01m<\/strong>/);
  assert.match(html, /Charging time: <strong>40m<\/strong>/);
  assert.match(html, /Total time: <strong>1h 41m<\/strong>/);
  assert.match(html, /This station has missing voltage data; currently assuming it has 60kW charging\./);
  assert.equal(ctx.module.exports.formatDurationRoundedUp(7200), '2h');
});
