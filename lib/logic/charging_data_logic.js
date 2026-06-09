const CHARGING_DATA_SOURCES = {
    car: {
        datasetType: 'charging.car',
        refreshUrl: '/api/datasets/charging/car'
    },
    bike: {
        datasetType: 'charging.bike',
        refreshUrl: '/api/datasets/charging/bike'
    },
    battery_swap: {
        datasetType: 'charging.battery_swap',
        refreshUrl: '/api/datasets/charging/battery_swap'
    }
};
const CHARGING_DATA_TTL_MS = 30 * 60 * 1000;

/**
 * Safely converts a value to a finite number.
 * @param {unknown} value
 * @returns {number|null}
 */
function toNumberOrNull(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function validateChargingCoordinates(latitude, longitude) {
    if (latitude === null || longitude === null) {
        return false;
    }

    if (latitude === 1 && longitude === 1) {
        return false;
    }

    return latitude >= 8
        && latitude <= 23.5
        && longitude >= 102
        && longitude <= 110;
}

/**
 * Fetches and parses charging-station JSON from a URL.
 * @param {string} url
 * @returns {Promise<any>}
 */
async function fetchChargingJson(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Failed to load ${url} (${response.status})`);
    }
    return response.json();
}

async function loadChargingPayload(category, options = {}) {
    const source = CHARGING_DATA_SOURCES[category];
    if (!source) {
        return [];
    }

    const store = typeof window !== 'undefined' ? window.greenRouteDataStore : null;
    if (store?.loadDatasetWithRefresh) {
        const record = await store.loadDatasetWithRefresh({
            regionId: options.regionId || 'hcmc',
            datasetType: source.datasetType,
            source: 'server_snapshot',
            refreshUrl: source.refreshUrl,
            ttlMs: options.ttlMs || CHARGING_DATA_TTL_MS,
            forceRefresh: options.forceRefresh === true
        });

        return record?.payload || [];
    }

    return fetchChargingJson(source.refreshUrl);
}

function getChargingStationsArray(raw) {
    if (Array.isArray(raw)) {
        return raw;
    }

    if (Array.isArray(raw?.stations)) {
        return raw.stations;
    }

    return [];
}

/**
 * Normalizes one charging station record into frontend/Leaflet-friendly shape.
 * @param {{id?: string|number, name?: string, address?: string, latitude?: number|string, longitude?: number|string, status_code?: number|string, status_label?: string, type?: string}} station
 * @param {'car'|'bike'|'battery_swap'} category
 * @returns {{id: string|number|null, name: string, address: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean, status_code: number|null, status_label: string|null, type: string|null, category: string, source: string}}
 */
function normalizeChargingStation(station, category) {
    const latitude = toNumberOrNull(station.latitude);
    const longitude = toNumberOrNull(station.longitude);
    const statusCode = toNumberOrNull(station.status_code);
    const sourceHasQualityFlags = Object.prototype.hasOwnProperty.call(station, 'has_coordinates')
        || Object.prototype.hasOwnProperty.call(station, 'coordinate_status');
    const sourceMarksValid = station.has_coordinates === true && station.coordinate_status === 'valid';
    const sourceMarksInvalid = station.has_coordinates === false || station.coordinate_status === 'invalid';
    const coordinatesAreValid = validateChargingCoordinates(latitude, longitude);
    const hasCoordinates = coordinatesAreValid
        && (sourceHasQualityFlags ? sourceMarksValid && !sourceMarksInvalid : true);
    const sourceHasAvailabilityFlag = Object.prototype.hasOwnProperty.call(station, 'is_available_for_use');
    const sourceAllowsUse = sourceHasAvailabilityFlag
        ? station.is_available_for_use === true
        : statusCode === 1 || statusCode === 2 || station.status_label === 'Active' || station.status_label === 'Busy';
    const isVisibleOnMap = hasCoordinates
        && (Object.prototype.hasOwnProperty.call(station, 'is_visible_on_map')
            ? station.is_visible_on_map === true
            : true);
    const isAvailableForUse = hasCoordinates && sourceAllowsUse;

    return {
        id: station.id || null,
        name: station.name || 'Unknown Station',
        address: station.address || null,
        latitude,
        longitude,
        source_latitude: station.source_latitude ?? null,
        source_longitude: station.source_longitude ?? null,
        has_coordinates: hasCoordinates,
        coordinate_status: hasCoordinates ? 'valid' : 'invalid',
        coordinate_issue: hasCoordinates
            ? null
            : station.coordinate_issue || 'invalid_coordinates',
        source_province_id: station.source_province_id || null,
        source_status_code: station.source_status_code ?? null,
        source_charging_status: station.source_charging_status ?? null,
        availability_source: station.availability_source || null,
        status_code: statusCode,
        status_label: station.status_label || null,
        is_visible_on_map: isVisibleOnMap,
        is_available_for_use: isAvailableForUse,
        type: station.type || null,
        category,
        source: 'ev_charging'
    };
}

/**
 * Loads charging stations by category and optionally filters active stations.
 * @param {{categories?: Array<'car'|'bike'|'battery_swap'>, onlyActive?: boolean, forceRefresh?: boolean, regionId?: string}} [options]
 * @returns {Promise<Array<{id: string|number|null, name: string, address: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean, status_code: number|null, status_label: string|null, type: string|null, category: string, source: string}>>}
 */
async function loadChargingStationsData(options = {}) {
    const {
        categories = ['car', 'bike', 'battery_swap'],
        onlyActive = false
    } = options;

    const validCategories = categories.filter((c) => CHARGING_DATA_SOURCES[c]);
    const payloads = await Promise.all(
        validCategories.map(async (category) => {
            const raw = await loadChargingPayload(category, options);
            const stations = getChargingStationsArray(raw);
            return stations.map((s) => normalizeChargingStation(s, category));
        })
    );

    const merged = payloads.flat();
    if (!onlyActive) return merged;

    return merged.filter((station) => station.is_available_for_use === true);
}

/**
 * Converts normalized charging stations into Leaflet-friendly point objects.
 * @param {Array<{name: string, category: string, address: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean}>} stations
 * @param {{withPopupText?: boolean}} [options]
 * @returns {Array<{lat: number, lon: number, latlng: [number, number], name: string, category: string, popupText: string|null, station: any}>}
 */
function toChargingLeafletPoints(stations, options = {}) {
    const { withPopupText = true } = options;

    return (Array.isArray(stations) ? stations : [])
        .filter((station) => station.has_coordinates === true && station.coordinate_status === 'valid' && station.is_visible_on_map !== false)
        .map((station) => ({
            lat: station.latitude,
            lon: station.longitude,
            latlng: [station.latitude, station.longitude],
            name: station.name,
            category: station.category,
            popupText: withPopupText
                ? `${station.name}<br>${station.category}<br>${station.address || 'No address'}`
                : null,
            station
        }));
}

/**
 * Converts normalized charging stations into GeoJSON FeatureCollection.
 * @param {Array<{id: string|number|null, name: string, address: string|null, category: string, status_code: number|null, status_label: string|null, type: string|null, latitude: number|null, longitude: number|null, has_coordinates: boolean}>} stations
 * @returns {{type: 'FeatureCollection', features: Array<any>}}
 */
function toChargingGeoJson(stations) {
    const features = (Array.isArray(stations) ? stations : [])
        .filter((station) => station.has_coordinates === true && station.coordinate_status === 'valid' && station.is_visible_on_map !== false)
        .map((station) => ({
            type: 'Feature',
            geometry: {
                type: 'Point',
                coordinates: [station.longitude, station.latitude]
            },
            properties: {
                id: station.id,
                name: station.name,
                address: station.address,
                category: station.category,
                status_code: station.status_code,
                status_label: station.status_label,
                source_status_code: station.source_status_code,
                source_charging_status: station.source_charging_status,
                availability_source: station.availability_source,
                is_available_for_use: station.is_available_for_use,
                type: station.type,
                coordinate_status: station.coordinate_status,
                source_province_id: station.source_province_id
            }
        }));

    return {
        type: 'FeatureCollection',
        features
    };
}

window.loadChargingStationsData = loadChargingStationsData;
window.toChargingLeafletPoints = toChargingLeafletPoints;
window.toChargingGeoJson = toChargingGeoJson;
