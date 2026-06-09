const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const SITE_ORIGIN = 'https://www.iqair.com';
const CITY_URL = `${SITE_ORIGIN}/vi/vietnam/ho-chi-minh-city`;
const REGION_PREFIX = '/vi/vietnam/ho-chi-minh-city/';
const MAX_RETRIES = 3;
const PROFILE_CONCURRENCY = 3;
const AQI_UNFETCHABLE_TTL_MS = 72 * 60 * 60 * 1000;

function resolveDataPath(filename) {
    return path.resolve(__dirname, '..', '..', 'bin', 'oldData', filename);
}

function normalizeStationName(name) {
    return String(name || '')
        .normalize('NFKC')
        .replace(/[–—]/g, '-')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function sortUnique(values) {
    return Array.from(new Set((Array.isArray(values) ? values : []).filter(Boolean))).sort((a, b) => (
        String(a).localeCompare(String(b), 'vi', { sensitivity: 'base' })
    ));
}

function normalizeProfileUrl(value) {
    if (!value) {
        return null;
    }

    const raw = String(value).trim();
    if (!raw) {
        return null;
    }

    if (/^https?:\/\//i.test(raw)) {
        return raw;
    }

    const withoutLeadingSlash = raw.replace(/^\/+/, '');
    const localeAwarePath = withoutLeadingSlash.startsWith('vi/')
        ? withoutLeadingSlash
        : `vi/${withoutLeadingSlash}`;

    return `${SITE_ORIGIN}/${localeAwarePath}`;
}

function buildCoordinateLookup(coordinateStations) {
    const lookup = new Map();

    for (const station of coordinateStations) {
        const key = normalizeStationName(station?.name);
        if (!key) {
            continue;
        }

        const existing = lookup.get(key);
        const candidateHasCoordinates = toFiniteNumber(station.latitude) !== null && toFiniteNumber(station.longitude) !== null;
        const existingHasCoordinates = existing
            && toFiniteNumber(existing.latitude) !== null
            && toFiniteNumber(existing.longitude) !== null;

        if (!existing || (!existingHasCoordinates && candidateHasCoordinates)) {
            lookup.set(key, station);
        }
    }

    return lookup;
}

function hasFiniteCoordinates(station) {
    return toFiniteNumber(station?.latitude) !== null && toFiniteNumber(station?.longitude) !== null;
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

function extractDetailedStations(payload) {
    const mappedStations = Array.isArray(payload?.stations) ? payload.stations : [];
    const unmappedStations = Array.isArray(payload?.unmapped_stations) ? payload.unmapped_stations : [];
    const historicalStations = Array.isArray(payload?.historical_stations) ? payload.historical_stations : [];

    return [...mappedStations, ...unmappedStations, ...historicalStations]
        .filter((station) => station && typeof station === 'object');
}

function fallbackStationNameFromHref(href) {
    const slug = String(href || '').split('/').pop() || 'unknown-station';
    return decodeURIComponent(slug)
        .replace(/-/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function parseAqiFromCardLines(lines) {
    const establishmentIndex = lines.findIndex((line) => /^(Ngày thành lập|Established)$/i.test(line));

    if (establishmentIndex > 0) {
        for (let i = establishmentIndex - 1; i >= 0; i -= 1) {
            if (/^\d{1,3}$/.test(lines[i])) {
                return Number(lines[i]);
            }
        }
    }

    for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (/^\d{1,3}$/.test(lines[i])) {
            return Number(lines[i]);
        }
    }

    return null;
}

function parseStationCard(card, contributor) {
    const lines = String(card?.text || '')
        .replace(/\u00A0/g, ' ')
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean);

    const stationPath = String(card?.href || '').trim();

    return {
        name: lines[0] || fallbackStationNameFromHref(stationPath),
        aqi: parseAqiFromCardLines(lines),
        location_label: lines[1] || null,
        station_path: stationPath,
        station_url: new URL(stationPath, SITE_ORIGIN).toString(),
        contributor_names: contributor?.name ? [contributor.name] : [],
        contributor_profile_urls: contributor?.profile_url ? [contributor.profile_url] : []
    };
}

function mergeStationRecords(existing, incoming) {
    return {
        ...existing,
        name: existing.name || incoming.name,
        aqi: existing.aqi ?? incoming.aqi,
        location_label: existing.location_label || incoming.location_label,
        contributor_names: sortUnique([...(existing.contributor_names || []), ...(incoming.contributor_names || [])]),
        contributor_profile_urls: sortUnique([...(existing.contributor_profile_urls || []), ...(incoming.contributor_profile_urls || [])])
    };
}

function parseEpochMs(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const numericValue = Number(value);
    if (Number.isFinite(numericValue)) {
        return numericValue;
    }

    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
}

function resolveLastFetchedAtMsFromLastUpdated(station, fallbackMs) {
    const fromLastUpdated = parseEpochMs(station?.last_updated);
    if (fromLastUpdated !== null) {
        return fromLastUpdated;
    }

    return Number.isFinite(fallbackMs) ? fallbackMs : Date.now();
}

function stripLegacySuccessfulTimestamp(station) {
    if (!station || typeof station !== 'object') {
        return station;
    }

    const cleaned = { ...station };
    if (Object.prototype.hasOwnProperty.call(cleaned, 'last_successful_fetch_at')) {
        delete cleaned.last_successful_fetch_at;
    }

    return cleaned;
}

function compareByUnfetchableThenName(a, b) {
    const aUnfetchable = Boolean(a?.unfetchable_in_latest_fetch);
    const bUnfetchable = Boolean(b?.unfetchable_in_latest_fetch);
    if (aUnfetchable !== bUnfetchable) {
        return (bUnfetchable ? 1 : 0) - (aUnfetchable ? 1 : 0);
    }

    return compareByName(a, b);
}

function mergeAqiStationsWithFallback(previousStations, currentStations, generatedAt, nowMs = Date.now()) {
    const generatedAtIso = generatedAt || new Date(nowMs).toISOString();
    const generatedAtMs = parseEpochMs(generatedAt) ?? nowMs;

    const previousList = Array.isArray(previousStations) ? previousStations : [];
    const currentList = Array.isArray(currentStations) ? currentStations : [];
    const previousByName = new Map();
    const currentByName = new Set();
    const mergedCurrentStations = [];
    const retainedStations = [];
    let evictedUnfetchableCount = 0;

    for (const station of previousList) {
        const key = normalizeStationName(station?.name);
        if (!key) {
            continue;
        }
        if (!previousByName.has(key)) {
            previousByName.set(key, station);
        }
    }

    for (const station of currentList) {
        const key = normalizeStationName(station?.name);
        if (!key) {
            continue;
        }

        const previousStation = previousByName.get(key);
        const mergedStation = previousStation ? {
            ...previousStation,
            ...station,
            contributor_names: sortUnique([
                ...(Array.isArray(previousStation?.contributor_names) ? previousStation.contributor_names : []),
                ...(Array.isArray(station?.contributor_names) ? station.contributor_names : [])
            ]),
            contributor_profile_urls: sortUnique([
                ...(Array.isArray(previousStation?.contributor_profile_urls) ? previousStation.contributor_profile_urls : []),
                ...(Array.isArray(station?.contributor_profile_urls) ? station.contributor_profile_urls : [])
            ]),
            name: station.name || previousStation?.name || null
        } : { ...station };

        const mergedStationSanitized = stripLegacySuccessfulTimestamp(mergedStation);
        const currentRunStation = {
            ...mergedStationSanitized,
            unfetchable_in_latest_fetch: false,
            last_updated: generatedAtIso
        };

        mergedCurrentStations.push(currentRunStation);
        currentByName.add(key);
    }

    for (const [key, station] of previousByName.entries()) {
        if (currentByName.has(key)) {
            continue;
        }

        const lastSuccessfulAt = resolveLastFetchedAtMsFromLastUpdated(station, generatedAtMs);
        if ((generatedAtMs - lastSuccessfulAt) > AQI_UNFETCHABLE_TTL_MS) {
            evictedUnfetchableCount += 1;
            continue;
        }

        retainedStations.push(stripLegacySuccessfulTimestamp({
            ...station,
            unfetchable_in_latest_fetch: true,
            last_updated: station?.last_updated || generatedAtIso
        }));
    }

    return {
        mergedCurrentStations,
        retainedStations: retainedStations.sort(compareByName),
        retainedUnfetchableCount: retainedStations.length,
        evictedUnfetchableCount
    };
}

function partitionStations(scrapedStations, coordinateLookup, pageCoordinateLookup, generatedAt) {
    const mappedStations = [];
    const unmappedStations = [];
    const coordinateVerificationMismatches = [];
    const verificationSummary = {
        iqair_verified_count: 0,
        iqair_match_count: 0,
        iqair_replaced_count: 0,
        iqair_added_count: 0,
        lookup_fallback_count: 0,
        unresolved_coordinate_count: 0
    };

    for (const station of scrapedStations) {
        const coordinateStation = coordinateLookup.get(normalizeStationName(station.name));
        const stationPageCoordinates = pageCoordinateLookup.get(normalizeStationName(station.name));
        const lookupLatitude = toFiniteNumber(coordinateStation?.latitude);
        const lookupLongitude = toFiniteNumber(coordinateStation?.longitude);
        const pageLatitude = toFiniteNumber(stationPageCoordinates?.latitude);
        const pageLongitude = toFiniteNumber(stationPageCoordinates?.longitude);

        let latitude = null;
        let longitude = null;
        let coordinateSource = null;
        let coordinateVerificationStatus = 'unverified_no_coordinates';
        let coordinateLookupDistanceM = null;

        if (pageLatitude !== null && pageLongitude !== null) {
            verificationSummary.iqair_verified_count += 1;
            latitude = pageLatitude;
            longitude = pageLongitude;
            coordinateSource = 'iqair_station_page';

            if (lookupLatitude !== null && lookupLongitude !== null) {
                const distanceM = haversineDistanceMeters(
                    lookupLatitude,
                    lookupLongitude,
                    pageLatitude,
                    pageLongitude
                );
                coordinateLookupDistanceM = Math.round(distanceM);

                if (distanceM <= 50) {
                    coordinateVerificationStatus = 'verified_against_iqair_match';
                    verificationSummary.iqair_match_count += 1;
                } else {
                    coordinateVerificationStatus = 'verified_against_iqair_replaced_lookup';
                    verificationSummary.iqair_replaced_count += 1;
                    coordinateVerificationMismatches.push({
                        name: station.name,
                        station_url: station.station_url,
                        lookup_latitude: lookupLatitude,
                        lookup_longitude: lookupLongitude,
                        iqair_latitude: pageLatitude,
                        iqair_longitude: pageLongitude,
                        distance_m: Math.round(distanceM)
                    });
                }
            } else {
                coordinateVerificationStatus = 'verified_from_iqair_page_only';
                verificationSummary.iqair_added_count += 1;
            }
        } else if (lookupLatitude !== null && lookupLongitude !== null) {
            latitude = lookupLatitude;
            longitude = lookupLongitude;
            coordinateSource = 'lookup_file_fallback';
            coordinateVerificationStatus = 'lookup_only_iqair_coordinates_unavailable';
            verificationSummary.lookup_fallback_count += 1;
        } else {
            verificationSummary.unresolved_coordinate_count += 1;
        }

        const mergedStation = {
            name: station.name,
            aqi: station.aqi,
            last_updated: generatedAt,
            station_path: station.station_path,
            station_url: station.station_url,
            location_label: station.location_label || null,
            contributor_names: station.contributor_names || [],
            contributor_profile_urls: station.contributor_profile_urls || [],
            osm_address: coordinateStation?.osm_address || null,
            latitude,
            longitude,
            coordinate_last_updated: coordinateSource === 'lookup_file_fallback'
                ? coordinateStation?.last_updated || null
                : coordinateSource === 'iqair_station_page'
                    ? generatedAt
                    : null,
            coordinate_source: coordinateSource,
            coordinate_verification_status: coordinateVerificationStatus,
            coordinate_lookup_distance_m: coordinateLookupDistanceM
        };

        if (latitude !== null && longitude !== null) {
            mappedStations.push(mergedStation);
            continue;
        }

        unmappedStations.push({
            ...mergedStation,
            coordinate_lookup_found: Boolean(coordinateStation),
            reason: coordinateStation
                ? 'coordinate_record_missing_lat_lon'
                : 'missing_coordinate_record'
        });
    }

    return {
        mappedStations,
        unmappedStations,
        coordinateVerificationMismatches,
        verificationSummary
    };
}

function toMinimalStations(scrapedStations, generatedAt) {
    return scrapedStations.map((station) => ({
        name: station.name,
        aqi: station.aqi,
        last_updated: station.last_updated || generatedAt,
        unfetchable_in_latest_fetch: Boolean(station.unfetchable_in_latest_fetch)
    }));
}

async function waitForCityDetails(page) {
    await page.waitForFunction(
        () => window.__reactRouterContext?.state?.loaderData?.['routes/$']?.details?.contributors?.length > 0,
        undefined,
        { timeout: 30000 }
    );
}

async function navigateWithRetries(page, url, label) {
    let lastError;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
        try {
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
            await page.waitForTimeout(1500);

            const title = await page.title();
            if (/Vercel Security Checkpoint/i.test(title)) {
                throw new Error(`blocked by security checkpoint: ${title}`);
            }

            return;
        } catch (error) {
            lastError = error;
            if (attempt < MAX_RETRIES) {
                console.warn(`Retrying ${label} (${attempt}/${MAX_RETRIES}) after: ${error.message}`);
                await page.waitForTimeout(attempt * 2000);
            }
        }
    }

    throw lastError;
}

async function extractProfilePageData(page) {
    return page.evaluate((regionPrefix) => {
        const cardByHref = new Map();

        for (const anchor of document.querySelectorAll('a[href]')) {
            const href = anchor.getAttribute('href');
            if (!href || !href.startsWith(regionPrefix)) {
                continue;
            }

            const text = String(anchor.innerText || '')
                .replace(/\u00A0/g, ' ')
                .trim();

            if (!text) {
                continue;
            }

            const existing = cardByHref.get(href);
            if (!existing || text.length > existing.text.length) {
                cardByHref.set(href, { href, text });
            }
        }

        const pagination = Array.from(new Set(
            Array.from(document.querySelectorAll('a[href*="?page="]'))
                .map((anchor) => anchor.getAttribute('href'))
                .filter(Boolean)
        ));

        return {
            stationCards: Array.from(cardByHref.values()),
            pagination
        };
    }, REGION_PREFIX);
}

async function extractStationPageCoordinates(page) {
    return page.evaluate(() => {
        const routeData = window.__reactRouterContext?.state?.loaderData?.['routes/$'];
        const coordinates = routeData?.details?.coordinates || null;
        const latitude = coordinates?.latitude;
        const longitude = coordinates?.longitude;

        return {
            latitude: Number.isFinite(Number(latitude)) ? Number(latitude) : null,
            longitude: Number.isFinite(Number(longitude)) ? Number(longitude) : null
        };
    });
}

async function collectStationPageCoordinates(context, station) {
    const page = await context.newPage();

    try {
        await navigateWithRetries(page, station.station_url, station.name);
        const coordinates = await extractStationPageCoordinates(page);

        return {
            station,
            latitude: coordinates.latitude,
            longitude: coordinates.longitude
        };
    } catch (error) {
        return {
            station,
            latitude: null,
            longitude: null,
            error: error.message
        };
    } finally {
        await page.close();
    }
}

async function collectContributorStations(context, contributor) {
    if (!contributor.profile_url) {
        return {
            contributor,
            stations: [],
            profile_pages_visited: [],
            scrape_error: null
        };
    }

    const page = await context.newPage();
    const queue = [contributor.profile_url];
    const visited = new Set();
    const stationsByUrl = new Map();

    try {
        while (queue.length) {
            const currentUrl = queue.shift();
            if (visited.has(currentUrl)) {
                continue;
            }

            visited.add(currentUrl);
            await navigateWithRetries(page, currentUrl, contributor.name);

            const { stationCards, pagination } = await extractProfilePageData(page);
            for (const card of stationCards) {
                const parsed = parseStationCard(card, contributor);
                const key = parsed.station_url;
                const existing = stationsByUrl.get(key);
                stationsByUrl.set(key, existing ? mergeStationRecords(existing, parsed) : parsed);
            }

            for (const relativePageUrl of pagination) {
                const absolutePageUrl = new URL(relativePageUrl, SITE_ORIGIN).toString();
                if (!visited.has(absolutePageUrl)) {
                    queue.push(absolutePageUrl);
                }
            }
        }

        return {
            contributor,
            stations: Array.from(stationsByUrl.values()),
            profile_pages_visited: Array.from(visited),
            scrape_error: null
        };
    } catch (error) {
        return {
            contributor,
            stations: Array.from(stationsByUrl.values()),
            profile_pages_visited: Array.from(visited),
            scrape_error: error.message
        };
    } finally {
        await page.close();
    }
}

async function mapWithConcurrency(items, concurrency, worker) {
    const results = new Array(items.length);
    let cursor = 0;

    async function runWorker() {
        while (true) {
            const index = cursor;
            cursor += 1;

            if (index >= items.length) {
                return;
            }

            results[index] = await worker(items[index], index);
        }
    }

    const workers = Array.from(
        { length: Math.max(1, Math.min(concurrency, items.length)) },
        () => runWorker()
    );

    await Promise.all(workers);
    return results;
}

function compareByName(a, b) {
    return String(a?.name || '').localeCompare(String(b?.name || ''), 'vi', { sensitivity: 'base' });
}

function buildContributorMismatchRecords(results) {
    return results
        .filter((result) => result.contributor.expected_station_count !== result.stations.length || result.scrape_error)
        .map((result) => {
            const delta = result.stations.length - result.contributor.expected_station_count;

            return {
                contributor_name: result.contributor.name,
                contributor_type: result.contributor.type,
                contributor_subtype: result.contributor.subtype,
                profile_url: result.contributor.profile_url,
                expected_station_count: result.contributor.expected_station_count,
                scraped_station_count: result.stations.length,
                delta,
                scrape_error: result.scrape_error,
                reason: result.scrape_error
                    ? 'profile_scrape_error'
                    : delta < 0
                        ? 'profile_exposed_fewer_region_station_cards_than_city_overview'
                        : 'profile_exposed_more_region_station_cards_than_city_overview',
                scraped_station_urls: result.stations
                    .map((station) => station.station_url)
                    .sort((a, b) => a.localeCompare(b))
            };
        })
        .sort((a, b) => (
            Math.abs(b.delta) - Math.abs(a.delta)
            || String(a.contributor_name).localeCompare(String(b.contributor_name), 'vi', { sensitivity: 'base' })
        ));
}

function buildUnresolvedStations(results, contributorsWithoutProfile) {
    const unresolved = [];

    for (const contributor of contributorsWithoutProfile) {
        if (contributor.expected_station_count > 0) {
            unresolved.push({
                station_name: null,
                contributor_name: contributor.name,
                contributor_type: contributor.type,
                contributor_subtype: contributor.subtype,
                profile_url: null,
                estimated_missing_station_count: contributor.expected_station_count,
                reason: 'contributor_has_no_profile_url_on_city_overview',
                scraped_station_urls: []
            });
        }
    }

    for (const result of results) {
        const missingCount = result.contributor.expected_station_count - result.stations.length;
        if (missingCount <= 0) {
            continue;
        }

        unresolved.push({
            station_name: null,
            contributor_name: result.contributor.name,
            contributor_type: result.contributor.type,
            contributor_subtype: result.contributor.subtype,
            profile_url: result.contributor.profile_url,
            estimated_missing_station_count: missingCount,
            reason: result.scrape_error
                ? 'profile_scrape_error'
                : 'profile_exposed_fewer_region_station_cards_than_city_overview',
            scraped_station_urls: result.stations
                .map((station) => station.station_url)
                .sort((a, b) => a.localeCompare(b))
        });
    }

    return unresolved.sort((a, b) => (
        b.estimated_missing_station_count - a.estimated_missing_station_count
        || String(a.contributor_name).localeCompare(String(b.contributor_name), 'vi', { sensitivity: 'base' })
    ));
}

async function scrapeIQAir(options = {}) {
    const {
        writeFiles = true,
        previousPayload = null,
        coordinatePayload = null,
        launchOptions = {}
    } = options;
    console.log('Launching browser...');
    const browser = await chromium.launch({ headless: true, ...launchOptions });
    const context = await browser.newContext({
        locale: 'vi-VN',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
    });
    const page = await context.newPage();

    try {
        console.log(`Loading city overview: ${CITY_URL}`);
        await navigateWithRetries(page, CITY_URL, 'Ho Chi Minh City overview');
        await waitForCityDetails(page);

        const cityDetails = await page.evaluate(() => {
            const details = window.__reactRouterContext.state.loaderData['routes/$'].details;
            return {
                activeStationsCount: details.activeStationsCount,
                contributors: (details.contributors || []).map((contributor) => ({
                    name: contributor.name || null,
                    type: contributor.type || null,
                    subtype: contributor.subtype || null,
                    stationsCount: contributor.stationsCount || 0,
                    url: contributor.url || null
                }))
            };
        });

        const contributors = cityDetails.contributors.map((contributor) => ({
            name: contributor.name,
            type: contributor.type,
            subtype: contributor.subtype,
            expected_station_count: Number(contributor.stationsCount) || 0,
            profile_url: normalizeProfileUrl(contributor.url)
        }));

        const contributorsWithProfile = contributors.filter((contributor) => contributor.profile_url);
        const contributorsWithoutProfile = contributors.filter((contributor) => !contributor.profile_url);

        console.log(`Scraping ${contributorsWithProfile.length} contributor profiles with region filter ${REGION_PREFIX}`);
        const contributorResults = await mapWithConcurrency(
            contributorsWithProfile,
            PROFILE_CONCURRENCY,
            (contributor) => collectContributorStations(context, contributor)
        );

        const stationsByUrl = new Map();
        for (const result of contributorResults) {
            for (const station of result.stations) {
                const existing = stationsByUrl.get(station.station_url);
                stationsByUrl.set(
                    station.station_url,
                    existing ? mergeStationRecords(existing, station) : station
                );
            }
        }

        const scrapedStations = Array.from(stationsByUrl.values()).sort(compareByName);
        let coordinateData = previousPayload || coordinatePayload;
        if (!coordinateData && writeFiles) {
            const coordinatePath = resolveDataPath('aqi_stations(find_address).json');
            coordinateData = JSON.parse(fs.readFileSync(coordinatePath, 'utf8'));
        }
        const coordinateStations = extractDetailedStations(coordinateData);
        const coordinateLookup = buildCoordinateLookup(coordinateStations);
        const generatedAt = new Date().toISOString();
        const generatedAtMs = Date.parse(generatedAt);
        const stationPageCoordinateResults = await mapWithConcurrency(
            scrapedStations,
            PROFILE_CONCURRENCY,
            (station) => collectStationPageCoordinates(context, station)
        );
        const pageCoordinateLookup = new Map(
            stationPageCoordinateResults
                .filter((result) => result.latitude !== null && result.longitude !== null)
                .map((result) => [normalizeStationName(result.station.name), result])
        );
        const stationPageCoordinateCount = pageCoordinateLookup.size;
        const {
            mappedStations,
            unmappedStations,
            coordinateVerificationMismatches,
            verificationSummary
        } = partitionStations(
            scrapedStations,
            coordinateLookup,
            pageCoordinateLookup,
            generatedAt
        );
        const currentRunStations = [...mappedStations, ...unmappedStations];
        const {
            mergedCurrentStations,
            retainedStations,
            retainedUnfetchableCount,
            evictedUnfetchableCount
        } = mergeAqiStationsWithFallback(
            coordinateStations,
            currentRunStations,
            generatedAt,
            generatedAtMs
        );
        const mergedDetailedStations = [...mergedCurrentStations, ...retainedStations]
            .sort(compareByUnfetchableThenName);
        const minimalStations = toMinimalStations(mergedDetailedStations, generatedAt)
            .sort(compareByUnfetchableThenName);
        const historicalStations = retainedStations;
        const allDetailedStations = [...mergedDetailedStations];

        const contributorMismatchRecords = buildContributorMismatchRecords(contributorResults);
        const unresolvedStations = buildUnresolvedStations(contributorResults, contributorsWithoutProfile);
        const expectedStationCount = Number(cityDetails.activeStationsCount) || contributors.reduce(
            (sum, contributor) => sum + contributor.expected_station_count,
            0
        );
        const missingStationCount = Math.max(expectedStationCount - scrapedStations.length, 0);
        const estimatedMissingFromSourcesCount = unresolvedStations.reduce(
            (sum, record) => sum + record.estimated_missing_station_count,
            0
        );
        const extraStationCountFromMismatches = contributorMismatchRecords.reduce(
            (sum, record) => sum + Math.max(record.delta, 0),
            0
        );
        const scrapeErrors = contributorMismatchRecords.filter((record) => record.scrape_error);

        const detailedPayload = {
            metadata: {
                generated_at: generatedAt,
                source_url: CITY_URL,
                region_prefix: REGION_PREFIX,
                expected_station_count: expectedStationCount,
                scraped_station_count: scrapedStations.length,
                missing_station_count: missingStationCount,
                mapped_station_count: mappedStations.length,
                unmapped_station_count: unmappedStations.length,
                unresolved_station_source_count: unresolvedStations.length,
                historical_station_count: historicalStations.length,
                merged_station_count: mergedDetailedStations.length,
                retained_unfetchable_count: retainedUnfetchableCount,
                evicted_unfetchable_count: evictedUnfetchableCount,
                latest_fetch_timestamp: generatedAt,
                estimated_missing_from_sources_count: estimatedMissingFromSourcesCount,
                extra_station_count_from_mismatches: extraStationCountFromMismatches,
                contributor_count: contributors.length,
                contributors_with_profile_count: contributorsWithProfile.length,
                contributors_without_profile_count: contributorsWithoutProfile.length,
                contributor_station_mismatch_count: contributorMismatchRecords.length,
                contributor_scrape_error_count: scrapeErrors.length,
                station_page_coordinate_count: stationPageCoordinateCount,
                coordinate_verification_match_count: verificationSummary.iqair_match_count,
                coordinate_verification_replaced_count: verificationSummary.iqair_replaced_count,
                coordinate_verification_added_count: verificationSummary.iqair_added_count,
                coordinate_lookup_fallback_count: verificationSummary.lookup_fallback_count,
                coordinate_verification_mismatch_count: coordinateVerificationMismatches.length,
                coordinate_lookup_count: allDetailedStations.length,
                coordinate_lookup_with_coordinates_count: allDetailedStations.filter((station) => (
                    toFiniteNumber(station.latitude) !== null && toFiniteNumber(station.longitude) !== null
                )).length
            },
            stations: mappedStations,
            unmapped_stations: unmappedStations,
            unresolved_stations: unresolvedStations,
            contributor_station_mismatches: contributorMismatchRecords,
            coordinate_verification_mismatches: coordinateVerificationMismatches,
            historical_stations: historicalStations
        };

        if (writeFiles) {
            const detailPath = resolveDataPath('aqi_stations(find_address).json');
            fs.writeFileSync(detailPath, JSON.stringify(detailedPayload, null, 2));

            const dataPath = resolveDataPath('aqi_stations.json');
            fs.writeFileSync(dataPath, JSON.stringify({ stations: minimalStations }, null, 2));

            console.log(`Saved ${mappedStations.length} mapped stations, ${unmappedStations.length} unmapped stations, and ${historicalStations.length} historical stations to ${detailPath}`);
            console.log(`Saved ${minimalStations.length} minimal AQI station records to ${dataPath}`);
        }
        console.log(`Scraped ${scrapedStations.length} unique stations from contributor profiles; city overview reports ${expectedStationCount}`);
        console.log(`Verified coordinates on IQAir pages for ${verificationSummary.iqair_verified_count} stations: ${verificationSummary.iqair_match_count} matched the lookup file, ${verificationSummary.iqair_replaced_count} replaced lookup coordinates, and ${verificationSummary.iqair_added_count} filled previously missing coordinates.`);
        console.log(`AQI merge summary: merged stations ${mergedDetailedStations.length}, retained-unfetchable ${retainedUnfetchableCount}, evicted-unfetchable ${evictedUnfetchableCount}`);

        if (unresolvedStations.length) {
            console.log('Unresolved stations still requiring individual follow-up:');
            for (const record of unresolvedStations) {
                console.log(`- ${record.contributor_name}: ${record.estimated_missing_station_count} (${record.reason})`);
            }
        }
        return {
            detailedPayload,
            minimalPayload: { stations: minimalStations }
        };
    } catch (error) {
        console.error('An error occurred during scraping:', error);
        if (writeFiles) {
            process.exitCode = 1;
            return null;
        }
        throw error;
    } finally {
        await context.close();
        await browser.close();
    }
}

if (require.main === module) {
    scrapeIQAir();
}

module.exports = {
    scrapeIQAir,
    mergeAqiStationsWithFallback,
    parseEpochMs,
    AQI_UNFETCHABLE_TTL_MS,
    parseStationCard,
    partitionStations,
    compareByUnfetchableThenName
};
