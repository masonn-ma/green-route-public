const { scrapeIQAir } = require('./scraper');
const { buildAqiZoneData } = require('../logic/aqi_zone_builder');
const { createLiveRefreshCache, DEFAULT_TTL_MS } = require('./live_refresh_cache');

let latestDetailedPayloadForMerge = null;

async function refreshAqiZonePayload(options = {}) {
    const scrapeResult = await (options.scrapeFn || scrapeIQAir)({
        writeFiles: false,
        previousPayload: options.previousPayload || latestDetailedPayloadForMerge || null,
        coordinatePayload: options.coordinatePayload || null,
        launchOptions: options.launchOptions || {}
    });

    if (!scrapeResult?.minimalPayload || !scrapeResult?.detailedPayload) {
        throw new Error('AQI refresh did not return usable station payloads.');
    }
    latestDetailedPayloadForMerge = scrapeResult.detailedPayload;

    return buildAqiZoneData(scrapeResult.minimalPayload, scrapeResult.detailedPayload);
}

const aqiZoneCache = createLiveRefreshCache({
    ttlMs: DEFAULT_TTL_MS,
    refreshFn: refreshAqiZonePayload
});

async function getLiveAqiZoneData(options = {}) {
    const cache = options.cache || aqiZoneCache;
    if (!options.previousPayload && cache === aqiZoneCache && latestDetailedPayloadForMerge) {
        options.previousPayload = latestDetailedPayloadForMerge;
    }
    const record = await (options.cache || aqiZoneCache).get(options);
    return record.payload;
}

module.exports = {
    refreshAqiZonePayload,
    getLiveAqiZoneData,
    aqiZoneCache
};
