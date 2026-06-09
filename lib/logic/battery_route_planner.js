const fs = require('fs/promises');
const path = require('path');

const DEFAULT_BATTERY_PCT = 50;
const DEFAULT_NOMINAL_RANGE_KM = 50;
const DEFAULT_STATION_TYPE = 'battery_swap';
const DANGER_THRESHOLD_PCT = 15;
const FULL_SWAP_BATTERY_PCT = 100;
const ROAD_DISTANCE_FACTOR = 1.25;
const DEFAULT_CORRIDOR_BUFFER_M = 2000;
const EXPANDED_CORRIDOR_BUFFER_M = 4500;
const MIN_FORWARD_PROGRESS_M = 150;
const VIETNAM_BOUNDS = {
  minLat: 8,
  maxLat: 23.5,
  minLon: 102,
  maxLon: 110
};
const DEFAULT_DATA_DIR = path.join(__dirname, '..', '..', 'bin', 'oldData');

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) {
    return null;
  }

  return Number(value.toFixed(digits));
}

function normalizePoint(point) {
  const lat = toNumberOrNull(point?.lat ?? point?.latitude);
  const lon = toNumberOrNull(point?.lon ?? point?.longitude);

  if (lat === null || lon === null) {
    return null;
  }

  return { lat, lon };
}

function parseBatteryRouteOptions(query = {}) {
  const batteryPct = toNumberOrNull(query.battery_pct ?? query.batteryPct ?? query.battery);
  const nominalRangeKm = toNumberOrNull(query.nominal_range_km ?? query.nominalRangeKm ?? query.range_km);
  const requestedStationType = String(query.station_type ?? query.stationType ?? DEFAULT_STATION_TYPE).trim();

  return {
    battery_pct: batteryPct === null ? DEFAULT_BATTERY_PCT : clamp(batteryPct, 0, 100),
    nominal_range_km: nominalRangeKm === null || nominalRangeKm <= 0
      ? DEFAULT_NOMINAL_RANGE_KM
      : nominalRangeKm,
    station_type: requestedStationType === DEFAULT_STATION_TYPE
      ? DEFAULT_STATION_TYPE
      : DEFAULT_STATION_TYPE
  };
}

function haversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const earthRadiusMeters = 6371000;
  const toRadians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLon = toRadians(lon2 - lon1);
  const startLatRad = toRadians(lat1);
  const endLatRad = toRadians(lat2);

  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(startLatRad) * Math.cos(endLatRad) * Math.sin(deltaLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return earthRadiusMeters * c;
}

function estimateTravelDistanceMeters(fromPoint, toPoint) {
  return haversineDistanceMeters(fromPoint.lat, fromPoint.lon, toPoint.lat, toPoint.lon) * ROAD_DISTANCE_FACTOR;
}

function estimateBatteryForDistance(distanceM, batteryPct, nominalRangeKm) {
  const distanceKm = Math.max(0, Number(distanceM) || 0) / 1000;
  const batteryUsedPct = nominalRangeKm > 0
    ? (distanceKm / nominalRangeKm) * 100
    : Number.POSITIVE_INFINITY;
  const arrivalBatteryPct = batteryPct - batteryUsedPct;

  return {
    distance_km: round(distanceKm, 3),
    distance_m: Math.round(distanceM),
    battery_used_pct: round(batteryUsedPct, 2),
    arrival_battery_pct: round(arrivalBatteryPct, 2),
    is_reachable: arrivalBatteryPct >= 0,
    is_danger_low: arrivalBatteryPct < DANGER_THRESHOLD_PCT
  };
}

function isCoordinateInVietnam(latitude, longitude) {
  return Number.isFinite(latitude)
    && Number.isFinite(longitude)
    && latitude >= VIETNAM_BOUNDS.minLat
    && latitude <= VIETNAM_BOUNDS.maxLat
    && longitude >= VIETNAM_BOUNDS.minLon
    && longitude <= VIETNAM_BOUNDS.maxLon
    && !(latitude === 1 && longitude === 1);
}

function getStationKey(station) {
  if (station?.id !== null && station?.id !== undefined && station?.id !== '') {
    return String(station.id);
  }

  return [
    station?.name || 'station',
    toNumberOrNull(station?.latitude),
    toNumberOrNull(station?.longitude)
  ].join('|');
}

function normalizeBatterySwapStation(station) {
  const latitude = toNumberOrNull(station?.latitude);
  const longitude = toNumberOrNull(station?.longitude);
  const hasCoordinateFlags = Object.prototype.hasOwnProperty.call(station || {}, 'has_coordinates')
    || Object.prototype.hasOwnProperty.call(station || {}, 'coordinate_status');
  const sourceCoordinatesAreUsable = hasCoordinateFlags
    ? station?.has_coordinates === true && station?.coordinate_status === 'valid'
    : true;

  if (!isCoordinateInVietnam(latitude, longitude)) {
    return null;
  }

  if (
    station?.is_available_for_use !== true
    || !sourceCoordinatesAreUsable
  ) {
    return null;
  }

  return {
    id: station.id ?? null,
    station_key: getStationKey(station),
    name: station.name || 'Battery swap station',
    address: station.address || null,
    latitude,
    longitude,
    station_type: DEFAULT_STATION_TYPE,
    source_charging_status: station.source_charging_status ?? null,
    status_code: toNumberOrNull(station.status_code),
    status_label: station.status_label || null,
    is_available_for_use: true
  };
}

function getUsableBatterySwapStations(stations) {
  return (Array.isArray(stations) ? stations : [])
    .map(normalizeBatterySwapStation)
    .filter(Boolean);
}

async function loadBatterySwapStations(options = {}) {
  const {
    dataDir = DEFAULT_DATA_DIR
  } = options;
  const filePath = path.join(dataDir, 'battery_swap_stations.json');
  const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
  const stations = Array.isArray(raw?.stations) ? raw.stations : Array.isArray(raw) ? raw : [];
  return getUsableBatterySwapStations(stations);
}

function projectPointToMeters(point, origin) {
  const latitudeRadians = origin.lat * Math.PI / 180;
  return {
    x: (point.lon - origin.lon) * 111320 * Math.cos(latitudeRadians),
    y: (point.lat - origin.lat) * 111320
  };
}

function distancePointToSegmentMeters(point, segmentStart, segmentEnd) {
  const p = projectPointToMeters(point, segmentStart);
  const a = { x: 0, y: 0 };
  const b = projectPointToMeters(segmentEnd, segmentStart);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx ** 2 + dy ** 2;

  if (lengthSquared === 0) {
    return Math.sqrt((p.x - a.x) ** 2 + (p.y - a.y) ** 2);
  }

  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared, 0, 1);
  const projection = {
    x: a.x + t * dx,
    y: a.y + t * dy
  };

  return Math.sqrt((p.x - projection.x) ** 2 + (p.y - projection.y) ** 2);
}

function buildStationCandidate(station, context) {
  const {
    currentPoint,
    destinationPoint,
    currentBatteryPct,
    nominalRangeKm,
    usedStationKeys
  } = context;

  if (usedStationKeys.has(station.station_key)) {
    return null;
  }

  const stationPoint = {
    lat: station.latitude,
    lon: station.longitude
  };
  const currentToDestinationM = estimateTravelDistanceMeters(currentPoint, destinationPoint);
  const currentToStationM = estimateTravelDistanceMeters(currentPoint, stationPoint);
  const stationToDestinationM = estimateTravelDistanceMeters(stationPoint, destinationPoint);
  const legEstimate = estimateBatteryForDistance(currentToStationM, currentBatteryPct, nominalRangeKm);

  if (!legEstimate.is_reachable) {
    return null;
  }

  const progressM = currentToDestinationM - stationToDestinationM;

  return {
    station,
    station_point: stationPoint,
    leg_distance_m: Math.round(currentToStationM),
    station_to_destination_m: Math.round(stationToDestinationM),
    current_to_destination_m: Math.round(currentToDestinationM),
    progress_m: Math.round(progressM),
    detour_distance_m: Math.round(currentToStationM + stationToDestinationM - currentToDestinationM),
    corridor_distance_m: Math.round(distancePointToSegmentMeters(stationPoint, currentPoint, destinationPoint)),
    arrival_battery_pct: legEstimate.arrival_battery_pct,
    battery_used_pct: legEstimate.battery_used_pct
  };
}

function rankForwardCandidates(a, b) {
  if (a.station_to_destination_m !== b.station_to_destination_m) {
    return a.station_to_destination_m - b.station_to_destination_m;
  }

  if (a.detour_distance_m !== b.detour_distance_m) {
    return a.detour_distance_m - b.detour_distance_m;
  }

  if (b.arrival_battery_pct !== a.arrival_battery_pct) {
    return b.arrival_battery_pct - a.arrival_battery_pct;
  }

  return a.leg_distance_m - b.leg_distance_m;
}

function rankClosestCandidates(a, b) {
  if (a.leg_distance_m !== b.leg_distance_m) {
    return a.leg_distance_m - b.leg_distance_m;
  }

  return rankForwardCandidates(a, b);
}

function selectReachableSwapStation(context) {
  const {
    stations,
    closestReachableOnly = false
  } = context;

  const candidates = stations
    .map((station) => buildStationCandidate(station, context))
    .filter(Boolean);

  if (closestReachableOnly) {
    return [...candidates].sort(rankClosestCandidates)[0] || null;
  }

  const forwardCandidates = candidates.filter((candidate) => (
    candidate.progress_m >= MIN_FORWARD_PROGRESS_M
  ));

  const defaultCorridorCandidates = forwardCandidates
    .filter((candidate) => candidate.corridor_distance_m <= DEFAULT_CORRIDOR_BUFFER_M)
    .sort(rankForwardCandidates);

  if (defaultCorridorCandidates.length) {
    return {
      ...defaultCorridorCandidates[0],
      selection_scope: 'default_corridor'
    };
  }

  const expandedCorridorCandidates = forwardCandidates
    .filter((candidate) => candidate.corridor_distance_m <= EXPANDED_CORRIDOR_BUFFER_M)
    .sort(rankForwardCandidates);

  if (expandedCorridorCandidates.length) {
    return {
      ...expandedCorridorCandidates[0],
      selection_scope: 'expanded_corridor'
    };
  }

  return null;
}

function makeChargingStop(candidate, index) {
  return {
    stop_index: index,
    id: candidate.station.id,
    station_key: candidate.station.station_key,
    name: candidate.station.name,
    address: candidate.station.address,
    station_type: DEFAULT_STATION_TYPE,
    latitude: candidate.station.latitude,
    longitude: candidate.station.longitude,
    leg_distance_m: candidate.leg_distance_m,
    arrival_battery_pct: candidate.arrival_battery_pct,
    departure_battery_pct: FULL_SWAP_BATTERY_PCT,
    selection_scope: candidate.selection_scope || 'closest_reachable'
  };
}

function buildEstimatedLegSummary({ fromLabel, toLabel, distanceM, startBatteryPct, nominalRangeKm, swapsAtEnd }) {
  const estimate = estimateBatteryForDistance(distanceM, startBatteryPct, nominalRangeKm);

  return {
    from: fromLabel,
    to: toLabel,
    distance_m: Math.round(distanceM),
    start_battery_pct: round(startBatteryPct, 2),
    battery_used_pct: estimate.battery_used_pct,
    arrival_battery_pct: estimate.arrival_battery_pct,
    departure_battery_pct: swapsAtEnd ? FULL_SWAP_BATTERY_PCT : estimate.arrival_battery_pct,
    swaps_at_end: Boolean(swapsAtEnd),
    is_reachable: estimate.is_reachable,
    is_danger_low: estimate.is_danger_low
  };
}

function buildStationChain(startPoint, destinationPoint, stations, options) {
  const usedStationKeys = new Set();
  const stops = [];
  const legBatterySummary = [];
  let currentPoint = startPoint;
  let currentBatteryPct = options.battery_pct;
  let fromLabel = 'start';

  while (true) {
    const currentToDestinationM = estimateTravelDistanceMeters(currentPoint, destinationPoint);
    const destinationEstimate = estimateBatteryForDistance(
      currentToDestinationM,
      currentBatteryPct,
      options.nominal_range_km
    );

    if (destinationEstimate.is_reachable && !destinationEstimate.is_danger_low) {
      legBatterySummary.push(buildEstimatedLegSummary({
        fromLabel,
        toLabel: 'destination',
        distanceM: currentToDestinationM,
        startBatteryPct: currentBatteryPct,
        nominalRangeKm: options.nominal_range_km,
        swapsAtEnd: false
      }));

      return {
        success: true,
        low_final_arrival: false,
        stops,
        leg_battery_summary: legBatterySummary,
        arrival_battery_pct: destinationEstimate.arrival_battery_pct
      };
    }

    const closestReachableOnly = options.battery_pct < DANGER_THRESHOLD_PCT && stops.length === 0;
    const candidate = selectReachableSwapStation({
      stations,
      currentPoint,
      destinationPoint,
      currentBatteryPct,
      nominalRangeKm: options.nominal_range_km,
      usedStationKeys,
      closestReachableOnly
    });

    if (!candidate) {
      if (destinationEstimate.is_reachable) {
        legBatterySummary.push(buildEstimatedLegSummary({
          fromLabel,
          toLabel: 'destination',
          distanceM: currentToDestinationM,
          startBatteryPct: currentBatteryPct,
          nominalRangeKm: options.nominal_range_km,
          swapsAtEnd: false
        }));

        return {
          success: true,
          low_final_arrival: true,
          stops,
          leg_battery_summary: legBatterySummary,
          arrival_battery_pct: destinationEstimate.arrival_battery_pct
        };
      }

      return {
        success: false,
        reason: 'no_reachable_station',
        stops,
        leg_battery_summary: legBatterySummary,
        arrival_battery_pct: null
      };
    }

    const stop = makeChargingStop(candidate, stops.length);
    stops.push(stop);
    usedStationKeys.add(candidate.station.station_key);
    legBatterySummary.push(buildEstimatedLegSummary({
      fromLabel,
      toLabel: candidate.station.name,
      distanceM: candidate.leg_distance_m,
      startBatteryPct: currentBatteryPct,
      nominalRangeKm: options.nominal_range_km,
      swapsAtEnd: true
    }));

    currentPoint = candidate.station_point;
    currentBatteryPct = FULL_SWAP_BATTERY_PCT;
    fromLabel = candidate.station.name;
  }

  return {
    success: false,
    reason: 'no_reachable_station',
    stops,
    leg_battery_summary: legBatterySummary,
    arrival_battery_pct: null
  };
}

function getBatteryWarningForEstimate(estimate) {
  if (!estimate.is_reachable) {
    return 'Battery is estimated to run out before reaching the destination.';
  }

  if (estimate.is_danger_low) {
    return `Estimated arrival battery is below ${DANGER_THRESHOLD_PCT}%.`;
  }

  return null;
}

function planBatterySwapStops({ startPoint, endPoint, directDistanceM = null, options = {}, stations = [] }) {
  const normalizedStart = normalizePoint(startPoint);
  const normalizedEnd = normalizePoint(endPoint);
  const batteryOptions = parseBatteryRouteOptions(options);

  if (!normalizedStart || !normalizedEnd) {
    throw new Error('startPoint and endPoint must contain finite lat/lon coordinates');
  }

  const usableStations = getUsableBatterySwapStations(stations);
  const estimatedDirectDistanceM = directDistanceM === null || !Number.isFinite(Number(directDistanceM))
    ? estimateTravelDistanceMeters(normalizedStart, normalizedEnd)
    : Number(directDistanceM);
  const directEstimate = estimateBatteryForDistance(
    estimatedDirectDistanceM,
    batteryOptions.battery_pct,
    batteryOptions.nominal_range_km
  );
  const startsDangerouslyLow = batteryOptions.battery_pct < DANGER_THRESHOLD_PCT;

  if (!startsDangerouslyLow && directEstimate.is_reachable && !directEstimate.is_danger_low) {
    return {
      station_type: DEFAULT_STATION_TYPE,
      starting_battery_pct: batteryOptions.battery_pct,
      nominal_range_km: batteryOptions.nominal_range_km,
      danger_threshold_pct: DANGER_THRESHOLD_PCT,
      feasibility_state: 'directly_reachable',
      direct_arrival_battery_pct: directEstimate.arrival_battery_pct,
      direct_battery_used_pct: directEstimate.battery_used_pct,
      requires_charging_stop: false,
      requires_multiple_stops: false,
      charging_stops: [],
      detour_waypoints: [],
      leg_battery_summary: [
        buildEstimatedLegSummary({
          fromLabel: 'start',
          toLabel: 'destination',
          distanceM: estimatedDirectDistanceM,
          startBatteryPct: batteryOptions.battery_pct,
          nominalRangeKm: batteryOptions.nominal_range_km,
          swapsAtEnd: false
        })
      ],
      warning: null
    };
  }

  const chain = buildStationChain(normalizedStart, normalizedEnd, usableStations, batteryOptions);
  const hasStops = chain.stops.length > 0;
  let feasibilityState = 'no_reachable_station';
  let warning = 'No reachable forward battery-swap station chain was found.';

  if (chain.success) {
    if (directEstimate.is_reachable && directEstimate.is_danger_low) {
      feasibilityState = 'direct_reachable_low_arrival';
      warning = hasStops
        ? `Direct route arrives below ${DANGER_THRESHOLD_PCT}%; a battery-swap detour is available.`
        : `Direct route arrives below ${DANGER_THRESHOLD_PCT}% and no safer battery-swap detour was found.`;
    } else if (hasStops && chain.stops.length > 1) {
      feasibilityState = 'multi_stop_swap_detour_available';
      warning = null;
    } else if (hasStops) {
      feasibilityState = 'swap_detour_available';
      warning = null;
    } else if (chain.low_final_arrival) {
      feasibilityState = 'direct_reachable_low_arrival';
      warning = `Estimated arrival battery is below ${DANGER_THRESHOLD_PCT}%.`;
    } else {
      feasibilityState = 'directly_reachable';
      warning = null;
    }

    if (chain.low_final_arrival && hasStops) {
      warning = `Battery-swap route is reachable, but estimated final arrival battery is below ${DANGER_THRESHOLD_PCT}%.`;
    }
  }

  const exposedStops = chain.success ? chain.stops : [];
  const exposedLegBatterySummary = chain.success ? chain.leg_battery_summary : [];

  return {
    station_type: DEFAULT_STATION_TYPE,
    starting_battery_pct: batteryOptions.battery_pct,
    nominal_range_km: batteryOptions.nominal_range_km,
    danger_threshold_pct: DANGER_THRESHOLD_PCT,
    feasibility_state: feasibilityState,
    direct_arrival_battery_pct: directEstimate.arrival_battery_pct,
    direct_battery_used_pct: directEstimate.battery_used_pct,
    requires_charging_stop: startsDangerouslyLow || !directEstimate.is_reachable || directEstimate.is_danger_low,
    requires_multiple_stops: exposedStops.length > 1,
    charging_stops: exposedStops,
    detour_waypoints: exposedStops.map((stop) => ({ lat: stop.latitude, lon: stop.longitude })),
    leg_battery_summary: exposedLegBatterySummary,
    warning,
    failure_reason: chain.success ? null : chain.reason
  };
}

function buildActualLegBatterySummary({ legDistancesM, stops = [], options = {} }) {
  const batteryOptions = parseBatteryRouteOptions(options);
  const summary = [];
  let currentBatteryPct = batteryOptions.battery_pct;

  legDistancesM.forEach((distanceM, index) => {
    const stop = stops[index] || null;
    const from = index === 0
      ? 'start'
      : stops[index - 1]?.name || `stop ${index}`;
    const to = stop ? stop.name : 'destination';
    const estimate = estimateBatteryForDistance(distanceM, currentBatteryPct, batteryOptions.nominal_range_km);
    const swapsAtEnd = Boolean(stop);
    const departureBatteryPct = swapsAtEnd ? FULL_SWAP_BATTERY_PCT : estimate.arrival_battery_pct;

    summary.push({
      leg_index: index,
      from,
      to,
      station_id: stop?.id ?? null,
      station_key: stop?.station_key ?? null,
      distance_m: Math.round(distanceM),
      start_battery_pct: round(currentBatteryPct, 2),
      battery_used_pct: estimate.battery_used_pct,
      arrival_battery_pct: estimate.arrival_battery_pct,
      departure_battery_pct: departureBatteryPct,
      swaps_at_end: swapsAtEnd,
      is_reachable: estimate.is_reachable,
      is_danger_low: estimate.is_danger_low
    });

    currentBatteryPct = departureBatteryPct;
  });

  return summary;
}

function buildDirectRouteBatteryMetadata(route, options = {}) {
  const batteryOptions = parseBatteryRouteOptions(options);
  const estimate = estimateBatteryForDistance(
    Number(route?.distance_m) || 0,
    batteryOptions.battery_pct,
    batteryOptions.nominal_range_km
  );

  return {
    requires_stop: false,
    charging_stops: [],
    leg_battery_summary: buildActualLegBatterySummary({
      legDistancesM: [Number(route?.distance_m) || 0],
      stops: [],
      options: batteryOptions
    }),
    battery_used_pct: estimate.battery_used_pct,
    arrival_battery_pct: estimate.arrival_battery_pct,
    is_battery_reachable: estimate.is_reachable,
    battery_warning: getBatteryWarningForEstimate(estimate)
  };
}

function getRouteLegDistances(route, stops) {
  const expectedLegCount = stops.length + 1;
  if (Array.isArray(route?.legs) && route.legs.length === expectedLegCount) {
    return route.legs.map((leg) => Number(leg.distance) || 0);
  }

  if (stops.length === 0) {
    return [Number(route?.distance_m ?? route?.distance) || 0];
  }

  const knownStopDistanceM = stops.reduce((sum, stop) => sum + (Number(stop.leg_distance_m) || 0), 0);
  const totalDistanceM = Number(route?.distance_m ?? route?.distance) || knownStopDistanceM;
  const finalLegDistanceM = Math.max(0, totalDistanceM - knownStopDistanceM);
  return [
    ...stops.map((stop) => Number(stop.leg_distance_m) || 0),
    finalLegDistanceM
  ];
}

function buildSwapRouteBatteryMetadata(route, plannedStops, options = {}) {
  const batteryOptions = parseBatteryRouteOptions(options);
  const stops = Array.isArray(plannedStops) ? plannedStops : [];
  const legDistancesM = getRouteLegDistances(route, stops);
  const legBatterySummary = buildActualLegBatterySummary({
    legDistancesM,
    stops,
    options: batteryOptions
  });
  const finalLeg = legBatterySummary[legBatterySummary.length - 1] || null;
  const stopSummaries = stops.map((stop, index) => ({
    ...stop,
    leg_distance_m: legBatterySummary[index]?.distance_m ?? stop.leg_distance_m,
    arrival_battery_pct: legBatterySummary[index]?.arrival_battery_pct ?? stop.arrival_battery_pct,
    departure_battery_pct: FULL_SWAP_BATTERY_PCT
  }));
  const unreachableLeg = legBatterySummary.find((leg) => leg.is_reachable === false);
  const lowFinalArrival = finalLeg && finalLeg.is_danger_low;

  return {
    requires_stop: stops.length > 0,
    charging_stops: stopSummaries,
    leg_battery_summary: legBatterySummary,
    arrival_battery_pct: finalLeg?.arrival_battery_pct ?? null,
    is_battery_reachable: !unreachableLeg,
    battery_warning: unreachableLeg
      ? 'A battery-swap route was found, but one routed leg may exceed the available battery range.'
      : lowFinalArrival
        ? `Battery-swap route is reachable, but estimated final arrival battery is below ${DANGER_THRESHOLD_PCT}%.`
        : null
  };
}

module.exports = {
  DEFAULT_BATTERY_PCT,
  DEFAULT_NOMINAL_RANGE_KM,
  DEFAULT_STATION_TYPE,
  DANGER_THRESHOLD_PCT,
  FULL_SWAP_BATTERY_PCT,
  ROAD_DISTANCE_FACTOR,
  DEFAULT_CORRIDOR_BUFFER_M,
  EXPANDED_CORRIDOR_BUFFER_M,
  parseBatteryRouteOptions,
  estimateBatteryForDistance,
  estimateTravelDistanceMeters,
  haversineDistanceMeters,
  distancePointToSegmentMeters,
  getUsableBatterySwapStations,
  loadBatterySwapStations,
  selectReachableSwapStation,
  planBatterySwapStops,
  buildActualLegBatterySummary,
  buildDirectRouteBatteryMetadata,
  buildSwapRouteBatteryMetadata
};
