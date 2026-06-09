const fs = require('fs/promises');
const path = require('path');
const fetch = require('node-fetch');
const { chromium, devices } = require('playwright');

const {
    buildStationPayload,
    VINFAST_FAST_CHARGING_KML_URL,
    processVinFastPayload
} = require('./vinfast_data_processor');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_OUTPUT_DIR = path.join(REPO_ROOT, 'bin', 'oldData');
const VINFAST_LOCATORS_URL = 'https://vinfastauto.com/vn_vi/get-locators';
const DEFAULT_FETCH_TIMEOUT_MS = 30000;

let inFlightRefresh = null;
let inFlightLivePayloads = null;

async function fetchVinFastLocatorPayload(options = {}) {
    const {
        fetchImpl = fetch,
        locatorUrl = VINFAST_LOCATORS_URL,
        timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
    } = options;

    const response = await fetchImpl(locatorUrl, {
        headers: {
            'user-agent': 'GreenRouteHCMC-App/1.0',
            accept: 'application/json,text/plain,*/*'
        },
        timeout: timeoutMs
    });

    if (!response || response.ok === false) {
        const status = response?.status ? ` (${response.status})` : '';
        throw new Error(`VinFast locator refresh failed${status}`);
    }

    const payload = typeof response.json === 'function'
        ? await response.json()
        : JSON.parse(await response.text());

    if (!Array.isArray(payload?.data)) {
        throw new Error('VinFast locator response did not include a data array');
    }

    return payload;
}

async function fetchVinFastLocatorPayloadWithBrowser(options = {}) {
    const {
        browserLauncher = chromium,
        locatorPath = '/vn_vi/get-locators',
        pageUrl = 'https://vinfastauto.com/vn_vi/tim-kiem-showroom-tram-sac'
    } = options;
    const browser = await browserLauncher.launch({ headless: true });

    try {
        const context = await browser.newContext(devices['iPhone 13']);
        const page = await context.newPage();
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(1500);
        const text = await page.evaluate(async (path) => {
            const response = await fetch(path, { method: 'GET' });
            return response.text();
        }, locatorPath);
        const payload = JSON.parse(text);

        if (!Array.isArray(payload?.data)) {
            throw new Error('VinFast browser locator response did not include a data array');
        }

        return payload;
    } finally {
        await browser.close();
    }
}

async function fetchVinFastCapabilityKml(options = {}) {
    const {
        fetchImpl = fetch,
        kmlUrl = VINFAST_FAST_CHARGING_KML_URL,
        timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
    } = options;
    const response = await fetchImpl(kmlUrl, {
        headers: {
            'user-agent': 'GreenRouteHCMC-App/1.0',
            accept: 'application/vnd.google-earth.kml+xml,text/xml,*/*'
        },
        timeout: timeoutMs
    });

    if (!response || response.ok === false) {
        const status = response?.status ? ` (${response.status})` : '';
        throw new Error(`VinFast capability KML refresh failed${status}`);
    }

    return typeof response.text === 'function' ? response.text() : String(response);
}

async function fetchVinFastLocatorPayloadForLiveRefresh(options = {}) {
    if (options.locatorPayload) {
        return options.locatorPayload;
    }

    try {
        return await fetchVinFastLocatorPayload(options);
    } catch (error) {
        if (options.disableBrowserFallback) {
            throw error;
        }
        return fetchVinFastLocatorPayloadWithBrowser(options);
    }
}

async function writeJsonAtomic(filePath, data) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });

    const tempFilePath = path.join(
        path.dirname(filePath),
        `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`
    );

    try {
        await fs.writeFile(tempFilePath, JSON.stringify(data, null, 2));
        await fs.rename(tempFilePath, filePath);
    } catch (error) {
        await fs.rm(tempFilePath, { force: true }).catch(() => {});
        throw error;
    }
}

async function writeStationDataFiles(result, options = {}) {
    const outputDir = options.outputDir || DEFAULT_OUTPUT_DIR;

    await Promise.all([
        writeJsonAtomic(
            path.join(outputDir, 'car_charging_stations.json'),
            buildStationPayload(result.carStations)
        ),
        writeJsonAtomic(
            path.join(outputDir, 'bike_charging_stations.json'),
            buildStationPayload(result.bikeStations)
        ),
        writeJsonAtomic(
            path.join(outputDir, 'battery_swap_stations.json'),
            buildStationPayload(result.batteryStations)
        )
    ]);
}

function buildUpdatedRefreshResult(processed, fetchedAt = new Date()) {
    return {
        status: 'updated',
        fetched_at: fetchedAt.toISOString(),
        error: null,
        counts: {
            car: processed.carStations.length,
            bike: processed.bikeStations.length,
            battery_swap: processed.batteryStations.length
        }
    };
}

function buildFailedRefreshResult(error) {
    return {
        status: 'failed',
        fetched_at: null,
        error: error instanceof Error ? error.message : String(error),
        counts: null
    };
}

async function performVinFastStationRefresh(options = {}) {
    try {
        const payload = await fetchVinFastLocatorPayload(options);
        const processed = processVinFastPayload(payload);
        await writeStationDataFiles(processed, options);
        return buildUpdatedRefreshResult(processed, new Date());
    } catch (error) {
        return buildFailedRefreshResult(error);
    }
}

function buildChargingPayloads(processed) {
    return {
        car: buildStationPayload(processed.carStations),
        bike: buildStationPayload(processed.bikeStations),
        battery_swap: buildStationPayload(processed.batteryStations)
    };
}

async function refreshVinFastStationPayloads(options = {}) {
    const [payload, capabilityKmlText] = await Promise.all([
        fetchVinFastLocatorPayloadForLiveRefresh(options),
        options.capabilityKmlText !== undefined
            ? Promise.resolve(options.capabilityKmlText)
            : fetchVinFastCapabilityKml(options).catch((error) => {
                if (options.requireCapabilityKml) {
                    throw error;
                }
                return '';
            })
    ]);
    const processed = processVinFastPayload(payload, { capabilityKmlText });
    return buildChargingPayloads(processed);
}

function refreshVinFastStationPayloadsCached(options = {}) {
    if (inFlightLivePayloads) {
        return inFlightLivePayloads;
    }

    inFlightLivePayloads = refreshVinFastStationPayloads(options)
        .finally(() => {
            inFlightLivePayloads = null;
        });

    return inFlightLivePayloads;
}

function refreshVinFastStations(options = {}) {
    if (inFlightRefresh) {
        return inFlightRefresh;
    }

    inFlightRefresh = performVinFastStationRefresh(options)
        .finally(() => {
            inFlightRefresh = null;
        });

    return inFlightRefresh;
}

async function runAfterStationRefresh(routePlanner, options = {}) {
    const {
        refreshFn = refreshVinFastStations,
        refreshOptions = {}
    } = options;

    const stationRefresh = await refreshFn(refreshOptions);
    return routePlanner(stationRefresh);
}

module.exports = {
    VINFAST_LOCATORS_URL,
    DEFAULT_FETCH_TIMEOUT_MS,
    fetchVinFastLocatorPayload,
    fetchVinFastLocatorPayloadWithBrowser,
    fetchVinFastCapabilityKml,
    fetchVinFastLocatorPayloadForLiveRefresh,
    writeJsonAtomic,
    writeStationDataFiles,
    buildChargingPayloads,
    refreshVinFastStationPayloads,
    refreshVinFastStationPayloadsCached,
    performVinFastStationRefresh,
    refreshVinFastStations,
    runAfterStationRefresh
};
