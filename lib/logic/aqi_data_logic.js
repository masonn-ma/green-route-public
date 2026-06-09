const AQI_ZONE_DATASET_TYPE = 'aqi.zones';
const AQI_ZONE_REFRESH_URL = '/api/aqi/zones';
const AQI_DATA_TTL_MS = 30 * 60 * 1000;

/**
 * Safely converts a value to a finite number.
 * @param {unknown} value
 * @returns {number|null}
 */
function toNumberOrNull(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

/**
 * Normalizes station names so small punctuation differences do not break joins.
 * @param {unknown} value
 * @returns {string}
 */
function normalizeStationName(value) {
    return String(value || '')
        .normalize('NFKC')
        .replace(/[–—]/g, '-')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

/**
 * Returns all detailed AQI station records from the address/detail file.
 * @param {{stations?: any[], unmapped_stations?: any[], historical_stations?: any[]}} raw
 * @returns {Array<any>}
 */
function extractDetailedStations(raw) {
    const mappedStations = Array.isArray(raw?.stations) ? raw.stations : [];
    const unmappedStations = Array.isArray(raw?.unmapped_stations) ? raw.unmapped_stations : [];
    const historicalStations = Array.isArray(raw?.historical_stations) ? raw.historical_stations : [];

    return [...mappedStations, ...unmappedStations, ...historicalStations];
}

/**
 * Builds a station lookup keyed by normalized name, preferring records with coordinates.
 * @param {Array<any>} stations
 * @returns {Map<string, any>}
 */
function buildDetailedStationLookup(stations) {
    const lookup = new Map();

    for (const station of Array.isArray(stations) ? stations : []) {
        const key = normalizeStationName(station?.name);
        if (!key) {
            continue;
        }

        const existing = lookup.get(key);
        const candidateHasCoordinates = toNumberOrNull(station?.latitude) !== null && toNumberOrNull(station?.longitude) !== null;
        const existingHasCoordinates = existing
            && toNumberOrNull(existing.latitude) !== null
            && toNumberOrNull(existing.longitude) !== null;

        if (!existing || (!existingHasCoordinates && candidateHasCoordinates)) {
            lookup.set(key, station);
        }
    }

    return lookup;
}

/**
 * Fetches and parses a JSON document from a URL.
 * @param {string} url
 * @returns {Promise<any>}
 */
async function fetchJson(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to load ${url} (${response.status})`);
    }
    return response.json();
}

async function loadAqiZonePayload(options = {}) {
    const store = typeof window !== 'undefined' ? window.greenRouteDataStore : null;
    if (store?.loadDatasetWithRefresh) {
        const record = await store.loadDatasetWithRefresh({
            regionId: options.regionId || 'hcmc',
            datasetType: AQI_ZONE_DATASET_TYPE,
            source: 'server_snapshot',
            refreshUrl: AQI_ZONE_REFRESH_URL,
            ttlMs: options.ttlMs || AQI_DATA_TTL_MS,
            forceRefresh: options.forceRefresh === true
        });

        return record?.payload || { stations: [] };
    }

    return fetchJson(AQI_ZONE_REFRESH_URL);
}

/**
 * Merges AQI station metrics with optional coordinate metadata.
 * @param {{name?: string, aqi?: number|string, last_updated?: string}} baseStation
 * @param {{name?: string, latitude?: number|string, longitude?: number|string, osm_address?: string, last_updated?: string}|undefined} coordinateStation
 * @returns {{name: string, aqi: number|null, last_updated: string|null, osm_address: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean, source: string}}
 */
function normalizeAqiStation(baseStation, coordinateStation) {
    const lat = toNumberOrNull(baseStation.latitude ?? coordinateStation?.latitude);
    const lon = toNumberOrNull(baseStation.longitude ?? coordinateStation?.longitude);

    return {
        name: baseStation.name || coordinateStation?.name || 'Unknown AQI Station',
        aqi: toNumberOrNull(baseStation.aqi),
        last_updated: baseStation.last_updated || coordinateStation?.last_updated || null,
        osm_address: baseStation.osm_address || coordinateStation?.osm_address || null,
        latitude: lat,
        longitude: lon,
        has_coordinates: lat !== null && lon !== null,
        source: 'aqi'
    };
}

/**
 * Loads AQI stations from the browser dataset cache, refreshing from the
 * server-side protected-source snapshot when needed.
 * @param {{includeCoordinates?: boolean, forceRefresh?: boolean, regionId?: string}} [options]
 * @returns {Promise<Array<{name: string, aqi: number|null, last_updated: string|null, osm_address: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean, source: string}>>}
 */
async function loadAqiStationsData(options = {}) {
    const zonePayload = await loadAqiZonePayload(options);

    if (Array.isArray(zonePayload?.stations)) {
        return zonePayload.stations.map((station) => normalizeAqiStation(station, station));
    }

    return [];
}

/**
 * Converts normalized AQI stations into Leaflet-friendly point objects.
 * @param {Array<{name: string, aqi: number|null, latitude: number|null, longitude: number|null, has_coordinates: boolean}>} stations
 * @param {{withPopupText?: boolean}} [options]
 * @returns {Array<{lat: number, lon: number, latlng: [number, number], aqi: number|null, name: string, popupText: string|null, station: any}>}
 */
function toAqiLeafletPoints(stations, options = {}) {
    const { withPopupText = true } = options;

    return (Array.isArray(stations) ? stations : [])
        .filter((station) => station.has_coordinates)
        .map((station) => ({
            lat: station.latitude,
            lon: station.longitude,
            latlng: [station.latitude, station.longitude],
            aqi: station.aqi,
            name: station.name,
            popupText: withPopupText
                ? `${station.name}<br>AQI: ${station.aqi ?? 'N/A'}`
                : null,
            station
        }));
}

/**
 * Converts normalized AQI stations to GeoJSON FeatureCollection.
 * @param {Array<{name: string, aqi: number|null, last_updated: string|null, osm_address: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean}>} stations
 * @returns {{type: 'FeatureCollection', features: Array<any>}}
 */
function toAqiGeoJson(stations) {
    const features = (Array.isArray(stations) ? stations : [])
        .filter((station) => station.has_coordinates)
        .map((station) => ({
            type: 'Feature',
            geometry: {
                type: 'Point',
                coordinates: [station.longitude, station.latitude]
            },
            properties: {
                name: station.name,
                aqi: station.aqi,
                last_updated: station.last_updated,
                osm_address: station.osm_address
            }
        }));

    return {
        type: 'FeatureCollection',
        features
    };
}

window.loadAqiStationsData = loadAqiStationsData;
window.toAqiLeafletPoints = toAqiLeafletPoints;
window.toAqiGeoJson = toAqiGeoJson;
