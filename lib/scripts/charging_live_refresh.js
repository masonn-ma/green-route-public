const { refreshVinFastStationPayloads } = require('./vinfast_station_refresh');
const { createLiveRefreshCache, DEFAULT_TTL_MS } = require('./live_refresh_cache');

const VALID_CATEGORIES = new Set(['car', 'bike', 'battery_swap']);

const chargingDatasetCache = createLiveRefreshCache({
    ttlMs: DEFAULT_TTL_MS,
    refreshFn: refreshVinFastStationPayloads
});

async function getLiveChargingDataset(category, options = {}) {
    if (!VALID_CATEGORIES.has(category)) {
        const error = new Error('Unknown charging dataset category');
        error.statusCode = 404;
        throw error;
    }

    const record = await (options.cache || chargingDatasetCache).get(options);
    const payload = record.payload?.[category];
    if (!payload) {
        throw new Error(`Charging dataset ${category} was not returned by live refresh.`);
    }

    return payload;
}

module.exports = {
    VALID_CATEGORIES,
    chargingDatasetCache,
    getLiveChargingDataset
};
