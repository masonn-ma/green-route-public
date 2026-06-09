require('dotenv').config();

const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const fs = require('fs/promises');
const path = require('path');
const googleSearchScraper = require('./lib/APIs/googleSearchScraper');
const {
  listVehicles,
  getVehicleById,
  addVehicle,
  updateVehicle,
  deleteVehicle
} = require('./lib/logic/vehicle_store');
const {
  runAfterStationRefresh
} = require('./lib/scripts/vinfast_station_refresh');
const {
  getLiveAqiZoneData
} = require('./lib/scripts/aqi_live_refresh');
const {
  buildAqiZoneData
} = require('./lib/logic/aqi_zone_builder');
const {
  getLiveChargingDataset,
  VALID_CATEGORIES
} = require('./lib/scripts/charging_live_refresh');
const {
  parseBatteryRouteOptions,
  loadBatterySwapStations,
  planBatterySwapStops,
  buildDirectRouteBatteryMetadata,
  buildSwapRouteBatteryMetadata
} = require('./lib/logic/battery_route_planner');
const HCMC_VIEWBOX = '106.35,11.15,107.05,10.35';
const MIN_POLLUTION_WEIGHT = 0.7;
const MAX_POLLUTION_WEIGHT = 1.3;
const LOW_POLLUTION_DURATION_CAP = 1.15;
const LOW_POLLUTION_DISTANCE_CAP = 1.2;
const LONG_ROUTE_SAMPLE_COUNT = 48;
const LOW_POLLUTION_OSRM_TIMEOUT_S = 4;
const LOW_POLLUTION_MAX_GENERATED_ROUTES = 3;
const LOW_POLLUTION_MAX_WAYPOINT_ATTEMPTS = 4;
const LOW_POLLUTION_MAX_BASE_ROUTES = 2;
const SNAPSHOT_DIR = path.resolve(__dirname, 'bin', 'oldData');
const CHARGING_SNAPSHOT_FILES = {
  car: 'car_charging_stations.json',
  bike: 'bike_charging_stations.json',
  battery_swap: 'battery_swap_stations.json'
};
const SHOULD_USE_LIVE_AQI_REFRESH = process.env.NODE_ENV === 'production';
const SHOULD_USE_LIVE_CHARGING_REFRESH = process.env.NODE_ENV === 'production';



const app = express();
const port = Number(process.env.PORT) || 3000;
const liveReloadClients = new Set();

async function readJsonSnapshot(filename) {
  const filePath = path.join(SNAPSHOT_DIR, filename);
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(raw);
}

async function loadAqiZoneSnapshotData() {
  const [aqiRaw, coordinateRaw] = await Promise.all([
    readJsonSnapshot('aqi_stations.json'),
    readJsonSnapshot('aqi_stations(find_address).json')
  ]);

  return buildAqiZoneData(aqiRaw, coordinateRaw);
}

async function loadChargingSnapshotDataset(category) {
  const snapshotFile = CHARGING_SNAPSHOT_FILES[category];
  if (!snapshotFile) {
    const error = new Error('Unknown charging snapshot category');
    error.statusCode = 404;
    throw error;
  }

  return readJsonSnapshot(snapshotFile);
}

// CORS fix middleware (corsfix1)
// Ensures all origins and headers are allowed for API requests
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  next();
});


// Restricts a value to be within the min and max bounds
function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}


// Converts a value to a finite number, or returns null if invalid
function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}


// Normalizes station names for consistent lookups (removes punctuation, trims, lowercases)
function normalizeStationName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}


// Extracts all AQI station records from a raw data object
function extractDetailedAqiStations(raw) {
  const mappedStations = Array.isArray(raw?.stations) ? raw.stations : [];
  const unmappedStations = Array.isArray(raw?.unmapped_stations) ? raw.unmapped_stations : [];
  const historicalStations = Array.isArray(raw?.historical_stations) ? raw.historical_stations : [];
  return [...mappedStations, ...unmappedStations, ...historicalStations];
}


// Builds a lookup map of AQI stations by normalized name, preferring those with coordinates
function buildDetailedAqiStationLookup(stations) {
  const lookup = new Map();
  stations.forEach((station) => {
    const key = normalizeStationName(station?.name);
    if (!key) return;
    const existing = lookup.get(key);
    const candidateHasCoordinates = toNumberOrNull(station?.latitude) !== null
      && toNumberOrNull(station?.longitude) !== null;
    const existingHasCoordinates = existing
      && toNumberOrNull(existing.latitude) !== null
      && toNumberOrNull(existing.longitude) !== null;
    if (!existing || (!existingHasCoordinates && candidateHasCoordinates)) {
      lookup.set(key, station);
    }
  });
  return lookup;
}


// Parses a longitude,latitude string into an object, or returns null if invalid
function parseLonLatPair(value) {
  const [lonRaw, latRaw] = String(value || '').split(',');
  const lon = Number(lonRaw);
  const lat = Number(latRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  return { lon, lat };
}


// Constructs an OSRM API URL for routing between coordinates
function buildOsrmRouteUrl(coordinates, options = {}) {
  const {
    alternatives = true
  } = options;
  const coordinateString = coordinates.map(({ lon, lat }) => `${lon},${lat}`).join(';');
  return `http://router.project-osrm.org/route/v1/driving/${coordinateString}?overview=full&geometries=geojson&alternatives=${alternatives}`;
}


// Fetches a route from the OSRM API using fetch
async function fetchOsrmRoute(coordinates, options = {}) {
  const response = await fetch(buildOsrmRouteUrl(coordinates, options));
  const data = await response.json();
  if (data.code !== 'Ok') {
    throw new Error(data.message || 'Routing failed');
  }
  return data;
}


// Fetches a route from the OSRM API using curl (for environments where fetch may not work)
async function fetchOsrmRouteViaCurl(coordinates, options = {}) {
  const { execFile } = require('child_process');
  const { promisify } = require('util');
  const execFileAsync = promisify(execFile);
  const { timeoutSeconds = LOW_POLLUTION_OSRM_TIMEOUT_S } = options;
  const curlArgs = [
    '-sS',
    '--connect-timeout',
    '4',
    '--max-time',
    String(timeoutSeconds),
    buildOsrmRouteUrl(coordinates, options)
  ];
  const { stdout } = await execFileAsync('curl', curlArgs);
  const data = JSON.parse(stdout);
  if (data.code !== 'Ok') {
    throw new Error(data.message || 'Routing failed');
  }
  return data;
}


// Calculates the great-circle distance (in meters) between two lat/lon points using the Haversine formula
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

// Converts an OSRM route object into a simplified summary used by the app
function getRouteSummary(route, index) {
  return {
    id: `route-${index}`,
    distance_m: route.distance,
    duration_s: route.duration,
    geometry_polyline: route.geometry,
    legs: Array.isArray(route.legs)
      ? route.legs.map((leg) => ({
        distance: leg.distance,
        duration: leg.duration,
        summary: leg.summary || null
      }))
      : [],
    feasibility_state: 'directly_reachable'
  };
}

// Sorts route candidates by distance then duration and removes duplicate geometries
function normalizeRoutes(routes) {
  return routes
    .sort((a, b) => {
      if (a.distance_m !== b.distance_m) {
        return a.distance_m - b.distance_m;
      }

      return a.duration_s - b.duration_s;
    })
    .filter((route, index, allRoutes) => {
      const routeGeometryKey = getGeometryKey(route.geometry_polyline);

      return allRoutes.findIndex((candidate) => {
        return getGeometryKey(candidate.geometry_polyline) === routeGeometryKey;
      }) === index;
    });
}

// Computes a coverage tier and primary/secondary coverage radii based on nearest neighbor distance
function getCoverageTierAndRadius(nearestNeighborDistanceM) {
  if (!Number.isFinite(nearestNeighborDistanceM)) {
    return {
      tier: 'isolated',
      coverage_radius_m: 2600,
      secondary_coverage_radius_m: 5200
    };
  }

  const primaryRadiusM = Math.round(clamp(nearestNeighborDistanceM * 0.45, 450, 2600));
  const secondaryRadiusM = Math.round(
    clamp(Math.max(primaryRadiusM * 1.7, nearestNeighborDistanceM * 0.95), 1100, 5200)
  );

  if (nearestNeighborDistanceM < 800) {
    return {
      tier: 'very_dense',
      coverage_radius_m: Math.max(350, primaryRadiusM),
      secondary_coverage_radius_m: Math.max(800, secondaryRadiusM)
    };
  }

  if (nearestNeighborDistanceM < 1600) {
    return {
      tier: 'dense',
      coverage_radius_m: primaryRadiusM,
      secondary_coverage_radius_m: secondaryRadiusM
    };
  }

  if (nearestNeighborDistanceM < 3000) {
    return {
      tier: 'medium',
      coverage_radius_m: primaryRadiusM,
      secondary_coverage_radius_m: secondaryRadiusM
    };
  }

  if (nearestNeighborDistanceM < 5000) {
    return {
      tier: 'wide',
      coverage_radius_m: primaryRadiusM,
      secondary_coverage_radius_m: secondaryRadiusM
    };
  }

  return {
    tier: 'isolated',
    coverage_radius_m: primaryRadiusM,
    secondary_coverage_radius_m: secondaryRadiusM
  };
}

// Produces a stable key for a geometry's coordinates for deduplication
function getGeometryKey(geometry) {
  const coordinates = geometry && Array.isArray(geometry.coordinates)
    ? geometry.coordinates
    : [];
  return JSON.stringify(coordinates);
}

// Loads AQI station datasets, enriches them with coverage metadata and computes city bounds
async function loadAqiZoneData() {
  if (!SHOULD_USE_LIVE_AQI_REFRESH) {
    return loadAqiZoneSnapshotData();
  }

  return getLiveAqiZoneData();
}

function getStationForCoordinate(lat, lon, stations) {
  let nearestStation = null;
  let nearestDistanceM = Number.POSITIVE_INFINITY;
  let primaryCoveringStation = null;
  let primaryCoveringDistanceM = Number.POSITIVE_INFINITY;
  let secondaryCoveringStation = null;
  let secondaryCoveringDistanceM = Number.POSITIVE_INFINITY;

  // Find nearest and covering stations based on configured radii
  stations.forEach((station) => {
    const distanceM = haversineDistanceMeters(lat, lon, station.latitude, station.longitude);

    if (distanceM < nearestDistanceM) {
      nearestDistanceM = distanceM;
      nearestStation = station;
    }

    if (distanceM <= station.coverage_radius_m && distanceM < primaryCoveringDistanceM) {
      primaryCoveringDistanceM = distanceM;
      primaryCoveringStation = station;
    }

    if (distanceM <= station.secondary_coverage_radius_m && distanceM < secondaryCoveringDistanceM) {
      secondaryCoveringDistanceM = distanceM;
      secondaryCoveringStation = station;
    }
  });

  return primaryCoveringStation || secondaryCoveringStation || nearestStation;
}

// Returns a set of sampled coordinates along a route to limit processing cost
function getRouteCoordinateSamples(coordinates, maxSamples = 36) {
  if (!Array.isArray(coordinates) || coordinates.length === 0) {
    return [];
  }

  if (coordinates.length <= maxSamples) {
    return coordinates.map((coordinate, index) => ({
      coordinate,
      coordinate_index: index
    }));
  }

  const samples = [];
  const lastIndex = coordinates.length - 1;
  const step = lastIndex / (maxSamples - 1);

  // Uniformly sample coordinates along the route up to `maxSamples`
  for (let sampleIndex = 0; sampleIndex < maxSamples; sampleIndex += 1) {
    const coordinateIndex = Math.min(lastIndex, Math.round(sampleIndex * step));
    samples.push({
      coordinate: coordinates[coordinateIndex],
      coordinate_index: coordinateIndex
    });
  }

  return samples;
}

// Samples route coordinates and maps each sample to its nearest AQI station with a reading
function getRoutePollutionSamples(routeCoordinates, aqiContext, maxSamples = 36) {
  const sampledCoordinates = getRouteCoordinateSamples(routeCoordinates, maxSamples);
  return sampledCoordinates.map(({ coordinate, coordinate_index }, sampleIndex) => {
    const [lon, lat] = coordinate;
    const station = getStationForCoordinate(lat, lon, aqiContext.stations);
    return {
      sample_index: sampleIndex,
      coordinate_index,
      lat,
      lon,
      station
    };
  }).filter((sample) => sample.station && Number.isFinite(sample.station.aqi));
}

// Groups contiguous high-pollution samples into hotspot groups for analysis
function getPollutionHotspotGroups(pollutionSamples, aqiContext) {
  if (!pollutionSamples.length || !Number.isFinite(aqiContext.city_average_aqi)) {
    return [];
  }

  const highPollutionThreshold = aqiContext.city_average_aqi;
  const severeHotspotThreshold = aqiContext.city_average_aqi * 1.25;
  const groups = [];
  let currentGroup = null;
  let lastCleanSample = null;

  pollutionSamples.forEach((sample) => {
    const isHighPollutionSample = sample.station.aqi > highPollutionThreshold;

    if (!isHighPollutionSample) {
      lastCleanSample = sample;
      if (currentGroup) {
        currentGroup.trailing_clean_sample = sample;
        groups.push(currentGroup);
        currentGroup = null;
      }
      return;
    }

    if (!currentGroup) {
      currentGroup = {
        samples: [],
        leading_clean_sample: lastCleanSample,
        trailing_clean_sample: null
      };
    }

    currentGroup.samples.push(sample);
  });

  if (currentGroup) {
    groups.push(currentGroup);
  }

  return groups.map((group, groupIndex) => {
    const peakSample = group.samples.reduce((peak, sample) => {
      if (!peak || sample.station.aqi > peak.station.aqi) {
        return sample;
      }
      return peak;
    }, null);
    const averageAqi = group.samples.reduce((sum, sample) => sum + sample.station.aqi, 0) / group.samples.length;
    const groupMultipliers = group.samples.map((sample) => (
      getAqiWeightMultiplier(sample.station.aqi, aqiContext.city_average_aqi)
    ));
    const averageMultiplier = groupMultipliers.reduce((sum, value) => sum + value, 0) / groupMultipliers.length;

    return {
      group_index: groupIndex,
      samples: group.samples,
      sample_count: group.samples.length,
      leading_clean_sample: group.leading_clean_sample,
      trailing_clean_sample: group.trailing_clean_sample,
      start_sample: group.samples[0],
      end_sample: group.samples[group.samples.length - 1],
      peak_sample: peakSample,
      peak_aqi: peakSample?.station?.aqi ?? null,
      average_aqi: averageAqi,
      average_multiplier: averageMultiplier,
      is_actionable: group.samples.length >= 2 || (peakSample?.station?.aqi ?? 0) >= severeHotspotThreshold
    };
  });
}

// Converts raw AQI into a weight multiplier relative to city average
function getAqiWeightMultiplier(aqiValue, cityAverageAqi) {
  if (!Number.isFinite(aqiValue) || !Number.isFinite(cityAverageAqi) || cityAverageAqi <= 0) {
    return 1;
  }
  return clamp(aqiValue / cityAverageAqi, MIN_POLLUTION_WEIGHT, MAX_POLLUTION_WEIGHT);
}

// Produces pollution-related scoring metadata for a route
function scoreRouteWithPollution(route, aqiContext) {
  const pollutionSamples = getRoutePollutionSamples(
    route.geometry_polyline?.coordinates,
    aqiContext,
    LONG_ROUTE_SAMPLE_COUNT
  );

  if (!pollutionSamples.length || !aqiContext.stations.length) {
    return {
      avg_aqi: null,
      pollution_weight_multiplier: 1,
      pollution_weighted_duration_s: route.duration_s
    };
  }

  let totalAqi = 0;
  let totalMultiplier = 0;
  let matchedSamples = 0;

  pollutionSamples.forEach((sample) => {
    totalAqi += sample.station.aqi;
    totalMultiplier += getAqiWeightMultiplier(sample.station.aqi, aqiContext.city_average_aqi);
    matchedSamples += 1;
  });

  if (!matchedSamples) {
    return {
      avg_aqi: null,
      pollution_weight_multiplier: 1,
      pollution_weighted_duration_s: route.duration_s
    };
  }

  const averageAqi = totalAqi / matchedSamples;
  const averageMultiplier = totalMultiplier / matchedSamples;
  const actionableHotspotGroups = getPollutionHotspotGroups(pollutionSamples, aqiContext)
    .filter((group) => group.is_actionable);
  const hotspotSampleCount = actionableHotspotGroups.reduce((sum, group) => sum + group.sample_count, 0);
  const hotspotWeightedMultiplier = hotspotSampleCount
    ? actionableHotspotGroups.reduce((sum, group) => {
      return sum + group.average_multiplier * group.sample_count;
    }, 0) / hotspotSampleCount
    : null;
  const finalMultiplier = Number.isFinite(hotspotWeightedMultiplier)
    ? clamp((averageMultiplier * 0.4) + (hotspotWeightedMultiplier * 0.6), MIN_POLLUTION_WEIGHT, MAX_POLLUTION_WEIGHT)
    : averageMultiplier;
  const hotspotPeakAqi = actionableHotspotGroups.length
    ? Math.max(...actionableHotspotGroups.map((group) => group.peak_aqi ?? 0))
    : null;

  return {
    avg_aqi: Number(averageAqi.toFixed(2)),
    pollution_weight_multiplier: Number(finalMultiplier.toFixed(3)),
    pollution_weighted_duration_s: Number((route.duration_s * finalMultiplier).toFixed(2)),
    hotspot_group_count: actionableHotspotGroups.length,
    hotspot_peak_aqi: hotspotPeakAqi
  };
}

// Helper to lookup a route by id from a list of route candidates
function getRouteCandidateById(routeId, routes) {
  return routes.find((route) => route.id === routeId) || null;
}

// Converts meter offsets to approximate degree offsets at given latitude
function getMetersToDegreeOffsets(offsetMeters, latitude) {
  const latOffset = offsetMeters / 111320;
  const longitudeDivisor = 111320 * Math.cos(latitude * Math.PI / 180);
  const lonOffset = longitudeDivisor === 0 ? 0 : offsetMeters / longitudeDivisor;
  return { latOffset, lonOffset };
}

// Builds perpendicular bypass waypoint candidates around a sample (left & right corridor bypasses)
function buildPerpendicularBypassCandidates(routeCoordinates, sample) {
  const lastIndex = routeCoordinates.length - 1;
  const beforeIndex = Math.max(0, sample.coordinate_index - 6);
  const afterIndex = Math.min(lastIndex, sample.coordinate_index + 6);
  const before = routeCoordinates[beforeIndex];
  const after = routeCoordinates[afterIndex];

  if (!before || !after || beforeIndex === afterIndex) {
    return [];
  }

  const segmentDx = after[0] - before[0];
  const segmentDy = after[1] - before[1];
  const segmentLength = Math.sqrt(segmentDx ** 2 + segmentDy ** 2);

  if (!Number.isFinite(segmentLength) || segmentLength === 0) {
    return [];
  }

  const unitPerpendicularX = -segmentDy / segmentLength;
  const unitPerpendicularY = segmentDx / segmentLength;
  const corridorOffsetM = Math.max(sample.station.secondary_coverage_radius_m * 1.1, 1800);
  const { latOffset, lonOffset } = getMetersToDegreeOffsets(corridorOffsetM, sample.lat);

  const buildShiftedPoint = (point, direction) => ({
    lon: point[0] + direction * unitPerpendicularX * lonOffset,
    lat: point[1] + direction * unitPerpendicularY * latOffset
  });
  return [1, -1].map((direction) => ({
    waypoints: [
      buildShiftedPoint(before, direction),
      buildShiftedPoint(after, direction)
    ],
    reason: direction === 1 ? 'corridor_left' : 'corridor_right',
    target_sample_index: sample.sample_index,
    target_aqi: sample.station.aqi
  }));
}

// Returns the minimum distance (meters) from targetPoint to any sampled point on the route
function getMinimumDistanceToRouteMeters(targetPoint, routeCoordinates) {
  const sampledCoordinates = getRouteCoordinateSamples(routeCoordinates, LONG_ROUTE_SAMPLE_COUNT);
  return sampledCoordinates.reduce((minimumDistanceM, sample) => {
    const [lon, lat] = sample.coordinate;
    const distanceM = haversineDistanceMeters(targetPoint.lat, targetPoint.lon, lat, lon);
    return Math.min(minimumDistanceM, distanceM);
  }, Number.POSITIVE_INFINITY);
}

// Adds group metadata to perpendicular bypass candidates for use in waypoint planning
function buildPerpendicularBypassCandidatesForGroup(routeCoordinates, hotspotGroup) {
  return buildPerpendicularBypassCandidates(routeCoordinates, hotspotGroup.peak_sample).map((candidate) => ({
    ...candidate,
    hotspot_group_index: hotspotGroup.group_index,
    target_aqi: hotspotGroup.peak_aqi
  }));
}

// Filters out sequentially proximate waypoints to avoid redundant waypoints in a plan
function dedupeSequentialWaypoints(waypoints) {
  return waypoints.filter((waypoint, index, allWaypoints) => {
    if (index === 0) {
      return true;
    }
    const previousWaypoint = allWaypoints[index - 1];
    const distanceM = haversineDistanceMeters(
      previousWaypoint.lat,
      previousWaypoint.lon,
      waypoint.lat,
      waypoint.lon
    );
    return distanceM > 350;
  });
}

// Stable key for a waypoint plan, rounding coordinates to 5 decimal places
function getWaypointPlanKey(waypoints) {
  return JSON.stringify(waypoints.map((waypoint) => ([
    Number(waypoint.lon.toFixed(5)),
    Number(waypoint.lat.toFixed(5))
  ])));
}

// Builds a list of candidate charging/AQI stations near the hotspot that could act as clean detours
function buildNearbyCleanStationCandidatesForGroup(route, aqiContext, hotspotGroup) {
  const coordinates = route.geometry_polyline?.coordinates || [];
  const start = coordinates[0];
  const end = coordinates[coordinates.length - 1];

  if (!start || !end || !hotspotGroup) {
    return [];
  }

  const directDistanceM = haversineDistanceMeters(start[1], start[0], end[1], end[0]);

  if (!Number.isFinite(directDistanceM) || directDistanceM <= 0) {
    return [];
  }

  const sample = hotspotGroup.peak_sample;
  const maxDistanceToHotspotM = Math.max(sample.station.secondary_coverage_radius_m * 2, 4500);

  return aqiContext.stations
    .map((station) => {
      const startDistanceM = haversineDistanceMeters(start[1], start[0], station.latitude, station.longitude);
      const endDistanceM = haversineDistanceMeters(station.latitude, station.longitude, end[1], end[0]);
      const straightLineDetourRatio = (startDistanceM + endDistanceM) / directDistanceM;
      const progressRatio = startDistanceM / directDistanceM;
      const minimumDistanceToRouteM = getMinimumDistanceToRouteMeters(
        { lat: station.latitude, lon: station.longitude },
        coordinates
      );
      const distanceToHotspotM = haversineDistanceMeters(
        station.latitude,
        station.longitude,
        sample.lat,
        sample.lon
      );
      const estimatedImprovement = sample.station.aqi - station.aqi;

      return {
        waypoints: [
          { lon: station.longitude, lat: station.latitude }
        ],
        reason: 'clean_station_midpoint',
        station_name: station.name,
        station_aqi: station.aqi,
        hotspot_group_index: hotspotGroup.group_index,
        target_sample_index: sample.sample_index,
        target_aqi: sample.station.aqi,
        estimated_improvement: estimatedImprovement,
        straight_line_detour_ratio: straightLineDetourRatio,
        minimum_distance_to_route_m: minimumDistanceToRouteM,
        distance_to_hotspot_m: distanceToHotspotM,
        progress_ratio: progressRatio
      };
    })
    .filter((candidate) => candidate.station_name !== sample.station.name)
    .filter((candidate) => candidate.station_aqi < sample.station.aqi)
    .filter((candidate) => candidate.estimated_improvement >= 5)
    .filter((candidate) => candidate.distance_to_hotspot_m <= maxDistanceToHotspotM)
    .filter((candidate) => candidate.progress_ratio >= 0.12 && candidate.progress_ratio <= 0.88)
    .filter((candidate) => candidate.straight_line_detour_ratio <= 1.35)
    .filter((candidate) => candidate.minimum_distance_to_route_m >= 600)
    .sort((a, b) => {
      if (a.distance_to_hotspot_m !== b.distance_to_hotspot_m) {
        return a.distance_to_hotspot_m - b.distance_to_hotspot_m;
      }

      if (b.estimated_improvement !== a.estimated_improvement) {
        return b.estimated_improvement - a.estimated_improvement;
      }

      return a.straight_line_detour_ratio - b.straight_line_detour_ratio;
    })
    .slice(0, 3);
}

// Builds possible waypoint plans to detour around pollution hotspots (clean station stops or perpendicular bypasses)
function buildLowPollutionWaypointCandidates(route, aqiContext) {
  const pollutionSamples = getRoutePollutionSamples(
    route.geometry_polyline?.coordinates,
    aqiContext,
    LONG_ROUTE_SAMPLE_COUNT
  );

  if (!pollutionSamples.length) {
    return [];
  }

  const coordinates = route.geometry_polyline?.coordinates || [];
  if (!coordinates.length) {
    return [];
  }

  const hotspotGroups = getPollutionHotspotGroups(pollutionSamples, aqiContext)
    .filter((group) => group.is_actionable)
    .slice(0, 3);

  if (!hotspotGroups.length) {
    return [];
  }

  const groupCandidateBundles = hotspotGroups.map((group) => ({
    group,
    cleanCandidates: buildNearbyCleanStationCandidatesForGroup(route, aqiContext, group),
    corridorCandidates: buildPerpendicularBypassCandidatesForGroup(coordinates, group)
  })).filter((bundle) => bundle.cleanCandidates.length || bundle.corridorCandidates.length);

  if (!groupCandidateBundles.length) {
    return [];
  }

  const waypointPlans = [];
  const primaryMultiWaypointPlan = dedupeSequentialWaypoints(groupCandidateBundles.flatMap((bundle) => {
    const candidate = bundle.cleanCandidates[0] || bundle.corridorCandidates[0];
    return candidate ? candidate.waypoints : [];
  }));

  if (primaryMultiWaypointPlan.length) {
    waypointPlans.push({
      waypoints: primaryMultiWaypointPlan,
      reason: 'multi_hotspot_primary',
      hotspot_group_count: groupCandidateBundles.length,
      target_aqi: Math.max(...groupCandidateBundles.map((bundle) => bundle.group.peak_aqi ?? 0))
    });
  }

  const secondaryMultiWaypointPlan = dedupeSequentialWaypoints(groupCandidateBundles.flatMap((bundle) => {
    const candidate = bundle.cleanCandidates[1]
      || bundle.corridorCandidates[1]
      || bundle.cleanCandidates[0]
      || bundle.corridorCandidates[0];
    return candidate ? candidate.waypoints : [];
  }));

  if (secondaryMultiWaypointPlan.length) {
    waypointPlans.push({
      waypoints: secondaryMultiWaypointPlan,
      reason: 'multi_hotspot_secondary',
      hotspot_group_count: groupCandidateBundles.length,
      target_aqi: Math.max(...groupCandidateBundles.map((bundle) => bundle.group.peak_aqi ?? 0))
    });
  }

  groupCandidateBundles.forEach((bundle) => {
    [...bundle.cleanCandidates.slice(0, 2), ...bundle.corridorCandidates.slice(0, 1)].forEach((candidate) => {
      waypointPlans.push({
        ...candidate,
        hotspot_group_count: 1
      });
    });
  });

  const seenWaypointPlanKeys = new Set();
  return waypointPlans.filter((plan) => {
    const planKey = getWaypointPlanKey(plan.waypoints);
    if (seenWaypointPlanKeys.has(planKey)) {
      return false;
    }
    seenWaypointPlanKeys.add(planKey);
    return true;
  }).slice(0, LOW_POLLUTION_MAX_WAYPOINT_ATTEMPTS);
}

async function generateLowerPollutionCandidateRoutes(baseRoutes, startPoint, endPoint, aqiContext) {
  const generatedRoutes = [];
  const seenGeometryKeys = new Set(baseRoutes.map((route) => getGeometryKey(route.geometry_polyline)));
  const baseRoutesForGeneration = baseRoutes.slice(0, LOW_POLLUTION_MAX_BASE_ROUTES);

  if (!baseRoutesForGeneration.length) {
    return generatedRoutes;
  }

  const rerouteRequests = baseRoutesForGeneration.flatMap((baseRoute) => {
    return buildLowPollutionWaypointCandidates(baseRoute, aqiContext).map((waypoint) => ({
      base_route_id: baseRoute.id,
      waypoint
    }));
  });

  // For each waypoint candidate, request an OSRM reroute (via curl) and score the result
  const rerouteResults = await Promise.all(rerouteRequests.map(async ({ waypoint }, candidateIndex) => {
    try {
      const rerouteData = await fetchOsrmRouteViaCurl(
        [startPoint, ...waypoint.waypoints, endPoint],
        {
          alternatives: false,
          timeoutSeconds: LOW_POLLUTION_OSRM_TIMEOUT_S
        }
      );
      const reroute = rerouteData.routes && rerouteData.routes[0];
      if (!reroute) {
        return null;
      }

      const routeSummary = getRouteSummary(reroute, baseRoutes.length + candidateIndex);
      const normalizedRoute = {
        ...routeSummary,
        ...scoreRouteWithPollution(routeSummary, aqiContext)
      };

      const geometryKey = getGeometryKey(normalizedRoute.geometry_polyline);
      if (seenGeometryKeys.has(geometryKey)) {
        return null;
      }

      if (baseRoutes[0] && normalizedRoute.duration_s > baseRoutes[0].duration_s * LOW_POLLUTION_DURATION_CAP) {
        return null;
      }

      if (baseRoutes[0] && normalizedRoute.distance_m > baseRoutes[0].distance_m * LOW_POLLUTION_DISTANCE_CAP) {
        return null;
      }

      return normalizedRoute;
    } catch (error) {
      return null;
    }
  }));

  for (const normalizedRoute of rerouteResults) {
    if (!normalizedRoute) {
      continue;
    }

    const geometryKey = getGeometryKey(normalizedRoute.geometry_polyline);
    if (seenGeometryKeys.has(geometryKey)) {
      continue;
    }

    generatedRoutes.push(normalizedRoute);
    seenGeometryKeys.add(geometryKey);

    if (generatedRoutes.length >= LOW_POLLUTION_MAX_GENERATED_ROUTES) {
      break;
    }
  }

  return generatedRoutes;
}

// Selects the best lower-pollution route among candidates subject to practical bounds
function selectLowerPollutionRoute(candidateRoutes, referenceRoute = null) {
  if (!candidateRoutes.length) {
    return null;
  }
  const optimalRoute = referenceRoute || candidateRoutes[0];
  const practicalCandidates = candidateRoutes.filter((route) => {
    return route.duration_s <= optimalRoute.duration_s * LOW_POLLUTION_DURATION_CAP
      && route.distance_m <= optimalRoute.distance_m * LOW_POLLUTION_DISTANCE_CAP;
  });
  if (!practicalCandidates.length) {
    return optimalRoute;
  }
  return [...practicalCandidates].sort((a, b) => {
    if ((a.hotspot_group_count ?? Number.POSITIVE_INFINITY) !== (b.hotspot_group_count ?? Number.POSITIVE_INFINITY)) {
      return (a.hotspot_group_count ?? Number.POSITIVE_INFINITY) - (b.hotspot_group_count ?? Number.POSITIVE_INFINITY);
    }
    if (a.pollution_weighted_duration_s !== b.pollution_weighted_duration_s) {
      return a.pollution_weighted_duration_s - b.pollution_weighted_duration_s;
    }
    if ((a.hotspot_peak_aqi ?? Number.POSITIVE_INFINITY) !== (b.hotspot_peak_aqi ?? Number.POSITIVE_INFINITY)) {
      return (a.hotspot_peak_aqi ?? Number.POSITIVE_INFINITY) - (b.hotspot_peak_aqi ?? Number.POSITIVE_INFINITY);
    }
    if ((a.avg_aqi ?? Number.POSITIVE_INFINITY) !== (b.avg_aqi ?? Number.POSITIVE_INFINITY)) {
      return (a.avg_aqi ?? Number.POSITIVE_INFINITY) - (b.avg_aqi ?? Number.POSITIVE_INFINITY);
    }
    if (a.source !== b.source) {
      return a.source === 'osrm' ? -1 : 1;
    }
    return a.duration_s - b.duration_s;
  })[0];
}

// Broadcasts a reload event to all connected live reload clients to trigger a page refresh
function broadcastReload() {
  for (const client of liveReloadClients) {
    client.write('event: reload\n');
    client.write('data: now\n\n');
  }
}

// Closes all live reload client connections, typically called on server shutdown to clean up resources
function closeAllLiveReloadClients() {
  for (const client of liveReloadClients) {
    client.end();
  }
  liveReloadClients.clear();
}

app.use(cors());
app.use(express.json());
app.use(express.static('public'));
app.use('/lib', express.static('lib'));

// Endpoint for clients to connect to for live reload events; keeps connections open and broadcasts reload events on demand
app.get('/__live_reload', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write('event: ready\n');
  res.write('data: connected\n\n');

  liveReloadClients.add(res);
  req.on('close', () => {
    liveReloadClients.delete(res);
  });
});

// Serves different HTML pages based on User-Agent to optimize for mobile app webview or desktop browsers
app.get('/', (req, res) => {
  const userAgent = req.headers['user-agent'] || '';

  if (userAgent.includes('ShinRamyunApp')) {
    return res.sendFile(__dirname + '/public/pages/index-mobile.html');
  }

  if (/Mobile|Android|iPhone|iPad/i.test(userAgent)) {
    return res.sendFile(__dirname + '/public/pages/index-mobile.html');
  }

  return res.sendFile(__dirname + '/public/pages/index-desktop.html');
});

app.get('/leaflet', (req, res) => {
  return res.sendFile(__dirname + '/public/pages/index-leaflet.html');
});

// API endpoint for geocoding search; first tries bounded Nominatim, then falls back to a Google search scraper if results are insufficient or too broad
app.get('/api/geocode', async (req, res) => {
  const { q, lat, lon } = req.query;
  if (!q) return res.status(400).json({ error: 'Query parameter "q" is required' });

  try {
    // 1. Primary: Bounded Nominatim
    const osmUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&limit=5&addressdetails=1&viewbox=${HCMC_VIEWBOX}&bounded=1`;
    const osmResponse = await fetch(osmUrl, {
      headers: { 'User-Agent': 'GreenRouteHCMC-App/1.0' }
    });
    const osmData = await osmResponse.json();

    let results = osmData.map(r => ({
      lat: parseFloat(r.lat),
      lon: parseFloat(r.lon),
      display_name: r.display_name,
      source: 'osm',
      type: r.type
    }));
tar
    // 2. Optimized fallback: Zero-auth Google search scraper
    const hasNumbers = /\d/.test(q);
    const topResultIsBroad = results.length > 0 && ['highway', 'suburb', 'city', 'administrative'].includes(results[0].type);

    if (results.length === 0 || (topResultIsBroad && hasNumbers)) {
      const scrapedResults = await googleSearchScraper(q, lat, lon);
      if (scrapedResults) {
        results = [...scrapedResults, ...results];
      }
    }

    res.json(results);
  } catch (error) {
    console.error('Geocoding error:', error);
    res.status(500).json({ error: 'Failed to fetch geocoding data' });
  }
});

// API endpoint to retrieve AQI station data enriched with coverage metadata for use in route scoring and display
app.get('/api/aqi/zones', async (req, res) => {
  try {
    const zoneData = await loadAqiZoneData();
    res.json(zoneData);
  } catch (error) {
    console.error('AQI zones live refresh error:', error);

    try {
      const snapshotData = await loadAqiZoneSnapshotData();
      console.warn('Serving AQI station snapshot fallback.');
      return res.json(snapshotData);
    } catch (snapshotError) {
      console.error('AQI zones snapshot fallback error:', snapshotError);
      res.status(500).json({ error: 'Failed to load AQI station zones' });
    }
  }
});

// API endpoint to retrieve charging station dataset based on category
app.get('/api/datasets/charging/:category', async (req, res) => {
  const category = req.params.category;
  if (!VALID_CATEGORIES.has(category)) {
    return res.status(404).json({ error: 'Unknown charging dataset category' });
  }

  try {
    if (!SHOULD_USE_LIVE_CHARGING_REFRESH) {
      const snapshotPayload = await loadChargingSnapshotDataset(category);
      return res.json(snapshotPayload);
    }

    const payload = await getLiveChargingDataset(category);
    res.json(payload);
  } catch (error) {
    console.error('Charging dataset live refresh error:', error);

    try {
      const snapshotPayload = await loadChargingSnapshotDataset(category);
      console.warn(`Serving charging snapshot fallback for ${category}.`);
      return res.json(snapshotPayload);
    } catch (snapshotError) {
      console.error('Charging snapshot fallback error:', snapshotError);
      res.status(500).json({ error: 'Failed to load charging dataset' });
    }
  }
});

// Main API endpoint for route planning; accepts start/end coordinates and optional vehicle parameters, returns scored route options with pollution and battery swap considerations
app.get('/api/routes/plan', async (req, res) => {

  const { start, end, vehicleId } = req.query;
  if (!start || !end) return res.status(400).json({ error: 'Start and end coordinates are required' });

  // If a vehicleId is provided, attempt to load the vehicle's saved battery percentage and driving range to inform route planning options; these values take precedence over query parameters if present
  try {
    let optionsFromVehicle = {};
    if (vehicleId) {
      const vehicle = await getVehicleById(vehicleId);
      if (vehicle) {
        // Use vehicle's saved values if present
        if (vehicle.batteryPercent !== undefined && vehicle.batteryPercent !== null) {
          optionsFromVehicle.battery_pct = vehicle.batteryPercent;
        }
        if (vehicle.drivingRange !== undefined && vehicle.drivingRange !== null) {
          optionsFromVehicle.nominal_range_km = vehicle.drivingRange;
        }
      }
    }
    // Merge: vehicle values take precedence, then query, then defaults
    const batteryOptions = parseBatteryRouteOptions({ ...req.query, ...optionsFromVehicle });
    const startPoint = parseLonLatPair(start);
    const endPoint = parseLonLatPair(end);

    if (!startPoint || !endPoint) {
      return res.status(400).json({ error: 'Invalid coordinate format. Expected "lon,lat".' });
    }

    const routePlanResponse = await runAfterStationRefresh(async (stationRefresh) => {
      if (stationRefresh.status === 'failed') {
        console.warn('[stations] Route planning continuing with existing station data:', stationRefresh.error);
      }

      const aqiContext = await loadAqiZoneData();
      const batterySwapStations = await loadBatterySwapStations();
      const data = await fetchOsrmRoute([startPoint, endPoint], { alternatives: true });
      const osrmRoutes = normalizeRoutes(
        data.routes.map((route, index) => getRouteSummary(route, index))
      ).map((route) => ({
        ...route,
        ...scoreRouteWithPollution(route, aqiContext)
      }));

      const generatedLowPollutionRoutes = await generateLowerPollutionCandidateRoutes(
        osrmRoutes,
        startPoint,
        endPoint,
        aqiContext
      );

      const candidateRoutes = normalizeRoutes([...osrmRoutes, ...generatedLowPollutionRoutes]).map((route) => ({
        ...route,
        source: getRouteCandidateById(route.id, osrmRoutes) ? 'osrm' : 'aqi_reroute'
      }));

      const optimalRoute = osrmRoutes[0] || null;
      const alternativeRoute = osrmRoutes.find((route) => route.id !== optimalRoute?.id) || null;
      const lowerPollutionRoute = selectLowerPollutionRoute(candidateRoutes, optimalRoute);
      const batteryPlan = planBatterySwapStops({
        startPoint,
        endPoint,
        directDistanceM: optimalRoute?.distance_m,
        options: batteryOptions,
        stations: batterySwapStations
      });
      let batteryDetourRoute = null;
      let batteryDetourError = null;

      if (batteryPlan.charging_stops.length > 0) {
        try {
          const batteryWaypoints = batteryPlan.charging_stops.map((stop) => ({
            lat: stop.latitude,
            lon: stop.longitude
          }));
          const batteryRouteData = await fetchOsrmRoute(
            [startPoint, ...batteryWaypoints, endPoint],
            { alternatives: false }
          );
          const rawBatteryRoute = batteryRouteData.routes && batteryRouteData.routes[0];

          if (rawBatteryRoute) {
            const batteryRouteSummary = {
              ...getRouteSummary(rawBatteryRoute, candidateRoutes.length + generatedLowPollutionRoutes.length + 1),
              id: 'route-battery-swap'
            };
            const batteryRouteMetadata = buildSwapRouteBatteryMetadata(
              batteryRouteSummary,
              batteryPlan.charging_stops,
              batteryOptions
            );

            batteryDetourRoute = {
              ...batteryRouteSummary,
              ...scoreRouteWithPollution(batteryRouteSummary, aqiContext),
              ...batteryRouteMetadata,
              label: 'battery_swap',
              source: 'battery_swap_detour',
              feasibility_state: batteryPlan.feasibility_state
            };
          }
        } catch (error) {
          batteryDetourError = error.message || 'Battery-swap route calculation failed';
          console.warn('[routes] Battery-swap detour route failed:', batteryDetourError);
        }
      }

      const routes = [];
      const buildDirectRoute = (route, label) => ({
        ...route,
        ...buildDirectRouteBatteryMetadata(route, batteryOptions),
        label,
        feasibility_state: batteryPlan.feasibility_state
      });

      if (optimalRoute) {
        routes.push(buildDirectRoute(optimalRoute, 'optimal'));
      }

      if (alternativeRoute) {
        routes.push(buildDirectRoute(alternativeRoute, 'alternative'));
      }

      let lowerPollutionNote = null;
      let lowerPollutionRouteId = null;

      if (lowerPollutionRoute) {
        lowerPollutionRouteId = lowerPollutionRoute.id;

        if (lowerPollutionRoute.id === optimalRoute?.id) {
          lowerPollutionNote = 'Lowest-pollution route overlaps the optimal route.';
        } else if (lowerPollutionRoute.id === alternativeRoute?.id) {
          lowerPollutionNote = 'Lowest-pollution route overlaps the alternative route.';
        } else {
          routes.push(buildDirectRoute(lowerPollutionRoute, 'lower_pollution'));
        }
      }

      if (batteryDetourRoute) {
        routes.push(batteryDetourRoute);
      }

      if (routes.length === 0) {
        const noRoutesError = new Error('No valid route candidates returned');
        noRoutesError.statusCode = 400;
        throw noRoutesError;
      }

      const selectedChargingStops = batteryDetourRoute?.charging_stops || batteryPlan.charging_stops;

      return {
        feasibility: batteryPlan.feasibility_state,
        routes: routes,
        routing_info: {
          alternative_source: 'osrm',
          has_alternative: Boolean(alternativeRoute),
          note: alternativeRoute
            ? null
            : 'OSRM did not return a distinct alternative route for this trip.',
          warning: batteryPlan.warning || batteryDetourRoute?.battery_warning || null,
          city_average_aqi: aqiContext.city_average_aqi,
          station_count: aqiContext.station_count,
          lower_pollution_route_id: lowerPollutionRouteId,
          lower_pollution_note: lowerPollutionNote,
          generated_low_pollution_candidates: generatedLowPollutionRoutes.length,
          charging_stops: selectedChargingStops,
          battery: {
            starting_battery_pct: batteryPlan.starting_battery_pct,
            nominal_range_km: batteryPlan.nominal_range_km,
            danger_threshold_pct: batteryPlan.danger_threshold_pct,
            feasibility_state: batteryPlan.feasibility_state,
            direct_arrival_battery_pct: batteryPlan.direct_arrival_battery_pct,
            requires_charging_stop: batteryPlan.requires_charging_stop,
            requires_multiple_stops: batteryPlan.requires_multiple_stops,
            station_type: batteryPlan.station_type,
            detour_route_id: batteryDetourRoute?.id || null,
            detour_error: batteryDetourError
          },
          station_refresh: stationRefresh
        }
      };
    });

    res.json(routePlanResponse);
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({ error: error.message });
    }

    console.error('Routing error:', error);
    res.status(500).json({ error: 'Failed to fetch routing data' });
  }
});

// CRUD API endpoints for managing user vehicles, allowing clients to list, retrieve, create, update, and delete vehicle records which can be used to inform route planning with battery parameters
app.get('/api/vehicles', async (req, res) => {
  try {
    const vehicles = await listVehicles();
    res.json({ vehicles });
  } catch (error) {
    console.error('List vehicles error:', error);
    res.status(500).json({ error: 'Failed to load vehicles' });
  }
});

// Retrieves a specific vehicle by ID; returns 404 if not found
app.get('/api/vehicles/:id', async (req, res) => {
  try {
    const vehicle = await getVehicleById(req.params.id);

    if (!vehicle) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    res.json(vehicle);
  } catch (error) {
    console.error('Get vehicle error:', error);
    res.status(500).json({ error: 'Failed to load vehicle' });
  }
});

// Creates a new vehicle record with the provided data; expects validation and returns 400 with details if input is invalid
app.post('/api/vehicles', async (req, res) => {
  try {
    const created = await addVehicle(req.body);
    res.status(201).json(created);
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({
        error: error.message,
        details: error.details || []
      });
    }

    console.error('Create vehicle error:', error);
    res.status(500).json({ error: 'Failed to save vehicle' });
  }
});

// Updates an existing vehicle record by ID with the provided data; returns 404 if vehicle not found, or 400 with details if input is invalid
app.put('/api/vehicles/:id', async (req, res) => {
  try {
    const updated = await updateVehicle(req.params.id, req.body);

    if (!updated) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    res.json(updated);
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({
        error: error.message,
        details: error.details || []
      });
    }

    console.error('Update vehicle error:', error);
    res.status(500).json({ error: 'Failed to update vehicle' });
  }
});

// Deletes a vehicle record by ID; returns 404 if vehicle not found
app.delete('/api/vehicles/:id', async (req, res) => {
  try {
    const removed = await deleteVehicle(req.params.id);

    if (!removed) {
      return res.status(404).json({ error: 'Vehicle not found' });
    }

    res.status(204).send();
  } catch (error) {
    console.error('Delete vehicle error:', error);
    res.status(500).json({ error: 'Failed to delete vehicle' });
  }
});

// Start the server and listen on the specified port; also sets up command-line input handling for live reload and graceful shutdown
const server = app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
  console.log('Press r to reload connected browser tabs.');
  console.log('Press q to stop the server.');
});

// Gracefully shuts down the server by closing all live reload client connections and then stopping the server, allowing any in-flight requests to complete before exiting the process
function shutdown() {
  closeAllLiveReloadClients();
  server.close(() => {
    process.exit(0);
  });
}

// If the process is running in an interactive terminal, set up raw mode input handling to listen for specific key presses to trigger live reloads or server shutdowns
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding('utf8');

  process.stdin.on('data', (key) => {
    if (key === 'r' || key === 'R') {
      broadcastReload();
      console.log('Reload signal sent to connected browsers.');
      return;
    }

    if (key === 'q' || key === 'Q' || key === '\u0003') {
      console.log('Shutting down server...');
      shutdown();
    }
  });
}
