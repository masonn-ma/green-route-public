function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function normalizeStationName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function extractDetailedAqiStations(raw) {
  const mappedStations = Array.isArray(raw?.stations) ? raw.stations : [];
  const unmappedStations = Array.isArray(raw?.unmapped_stations) ? raw.unmapped_stations : [];
  const historicalStations = Array.isArray(raw?.historical_stations) ? raw.historical_stations : [];
  return [...mappedStations, ...unmappedStations, ...historicalStations];
}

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

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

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
    return { tier: 'dense', coverage_radius_m: primaryRadiusM, secondary_coverage_radius_m: secondaryRadiusM };
  }

  if (nearestNeighborDistanceM < 3000) {
    return { tier: 'medium', coverage_radius_m: primaryRadiusM, secondary_coverage_radius_m: secondaryRadiusM };
  }

  if (nearestNeighborDistanceM < 5000) {
    return { tier: 'wide', coverage_radius_m: primaryRadiusM, secondary_coverage_radius_m: secondaryRadiusM };
  }

  return { tier: 'isolated', coverage_radius_m: primaryRadiusM, secondary_coverage_radius_m: secondaryRadiusM };
}

function buildAqiZoneData(aqiRaw, coordinatesRaw) {
  const metricStations = Array.isArray(aqiRaw?.stations) ? aqiRaw.stations : [];
  const coordinateStations = extractDetailedAqiStations(coordinatesRaw);
  const coordinateByName = buildDetailedAqiStationLookup(coordinateStations);

  const stations = metricStations
    .map((metricStation) => {
      const coordinateStation = coordinateByName.get(normalizeStationName(metricStation.name));
      const latitude = toNumberOrNull(coordinateStation?.latitude);
      const longitude = toNumberOrNull(coordinateStation?.longitude);
      const aqi = toNumberOrNull(metricStation?.aqi);

      return {
        name: metricStation.name || coordinateStation?.name || 'Unknown AQI Station',
        aqi,
        latitude,
        longitude,
        osm_address: coordinateStation?.osm_address || null,
        last_updated: metricStation?.last_updated || coordinateStation?.last_updated || null,
        has_coordinates: latitude !== null && longitude !== null
      };
    })
    .filter((station) => station.has_coordinates && station.aqi !== null);

  const enrichedStations = stations.map((station) => {
    let nearestNeighborDistanceM = Number.POSITIVE_INFINITY;

    stations.forEach((candidate) => {
      if (candidate.name === station.name) return;
      const distanceM = haversineDistanceMeters(
        station.latitude,
        station.longitude,
        candidate.latitude,
        candidate.longitude
      );
      if (distanceM < nearestNeighborDistanceM) {
        nearestNeighborDistanceM = distanceM;
      }
    });

    const { tier, coverage_radius_m, secondary_coverage_radius_m } = getCoverageTierAndRadius(nearestNeighborDistanceM);
    return {
      ...station,
      nearest_neighbor_distance_m: Number.isFinite(nearestNeighborDistanceM)
        ? Math.round(nearestNeighborDistanceM)
        : null,
      coverage_tier: tier,
      coverage_radius_m,
      secondary_coverage_radius_m
    };
  });

  const cityAverageAqi = enrichedStations.length
    ? enrichedStations.reduce((sum, station) => sum + station.aqi, 0) / enrichedStations.length
    : null;
  const latitudes = enrichedStations.map((station) => station.latitude);
  const longitudes = enrichedStations.map((station) => station.longitude);
  const averageLatitude = latitudes.length
    ? latitudes.reduce((sum, latitude) => sum + latitude, 0) / latitudes.length
    : 10.7769;
  const latitudePadding = 6500 / 111320;
  const longitudePadding = 6500 / (111320 * Math.cos(averageLatitude * Math.PI / 180));

  return {
    stations: enrichedStations,
    station_count: enrichedStations.length,
    city_average_aqi: cityAverageAqi !== null ? Number(cityAverageAqi.toFixed(2)) : null,
    city_bounds: enrichedStations.length ? {
      south: Math.min(...latitudes) - latitudePadding,
      north: Math.max(...latitudes) + latitudePadding,
      west: Math.min(...longitudes) - longitudePadding,
      east: Math.max(...longitudes) + longitudePadding
    } : null,
    recommended_grid_cell_size_m: 900
  };
}

module.exports = {
  buildAqiZoneData,
  extractDetailedAqiStations,
  buildDetailedAqiStationLookup,
  normalizeStationName,
  toNumberOrNull,
  haversineDistanceMeters,
  getCoverageTierAndRadius
};
