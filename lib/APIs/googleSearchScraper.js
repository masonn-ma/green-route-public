const fetch = require('node-fetch');

/**
 * Zero-Auth Google Search Scraper
 * Extracts coordinates from Google Maps public search redirects.
 */
function coordinatesMatch(a, b) {
    if (!a || !b) {
        return false;
    }

    const epsilon = 0.000001;
    return Math.abs(a.lat - b.lat) <= epsilon && Math.abs(a.lon - b.lon) <= epsilon;
}

function buildCoordinatePair(latRaw, lonRaw, excludedCoordinates = null) {
    const lat = parseFloat(latRaw);
    const lon = parseFloat(lonRaw);

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return null;
    }

    const coordinates = { lat, lon };
    return coordinatesMatch(coordinates, excludedCoordinates) ? null : coordinates;
}

function extractGoogleMapsCoordinates(value, options = {}) {
    const text = String(value || '');
    const { excludedCoordinates = null } = options;

    const embeddedCoordinateRegex = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g;
    let embeddedCoordinateMatch;
    while ((embeddedCoordinateMatch = embeddedCoordinateRegex.exec(text))) {
        const coordinates = buildCoordinatePair(
            embeddedCoordinateMatch[1],
            embeddedCoordinateMatch[2],
            excludedCoordinates
        );
        if (coordinates) {
            return coordinates;
        }
    }

    const atCoordinateRegex = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g;
    let atCoordinateMatch;
    while ((atCoordinateMatch = atCoordinateRegex.exec(text))) {
        const coordinates = buildCoordinatePair(
            atCoordinateMatch[1],
            atCoordinateMatch[2],
            excludedCoordinates
        );
        if (coordinates) {
            return coordinates;
        }
    }

    return null;
}

function buildGoogleSearchResult(q, coordinates) {
    return [{
        lat: coordinates.lat,
        lon: coordinates.lon,
        display_name: q,
        source: 'google-search',
        type: 'house'
    }];
}

async function googleSearchScraper(q, userLat, userLon) {
    try {
        const coordinatesFromQuery = extractGoogleMapsCoordinates(q);
        if (coordinatesFromQuery) {
            return buildGoogleSearchResult(q, coordinatesFromQuery);
        }

        // Bias search towards user's current location or HCMC center
        const hasUserBias = Number.isFinite(Number(userLat)) && Number.isFinite(Number(userLon));
        const biasCoordinates = hasUserBias
            ? { lat: Number(userLat), lon: Number(userLon) }
            : null;
        const bias = biasCoordinates ? `@${biasCoordinates.lat},${biasCoordinates.lon},15z` : '';
        const url = `https://www.google.com/maps/search/${encodeURIComponent(q + ", Ho Chi Minh City")}/${bias}`;

        console.log(`Scraping: ${url}`);

        const response = await fetch(url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
                'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7'
            },
            redirect: 'manual' // We want to capture the Location header
        });

        const redirectLocation = response.headers.get('location');
        if (redirectLocation) {
            const coordinatesFromRedirect = extractGoogleMapsCoordinates(redirectLocation);
            if (coordinatesFromRedirect) {
                return buildGoogleSearchResult(q, coordinatesFromRedirect);
            }
        }

        // If it's a direct HTML response, the coordinates might be in the source
        if (response.status === 200) {
            const body = await response.text();
            const coordinatesFromBody = extractGoogleMapsCoordinates(body, {
                excludedCoordinates: biasCoordinates
            });
            if (coordinatesFromBody) {
                return buildGoogleSearchResult(q, coordinatesFromBody);
            }
        }
    } catch (error) {
        console.error('Scraper error:', error);
    }
    return null;
}

module.exports = googleSearchScraper;
