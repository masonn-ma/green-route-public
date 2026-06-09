const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function compareByName(a, b) {
    return String(a?.name || '').localeCompare(String(b?.name || ''), 'vi', { sensitivity: 'base' });
}

async function verifyStation(page, station, index, total) {
    console.log(`[${index + 1}/${total}] Verifying: ${station.name}`);

    const query = encodeURIComponent(`${station.name} Ho Chi Minh City`);
    const mapsUrl = `https://www.google.com/maps/search/${query}?hl=en`;

    try {
        await page.goto(mapsUrl, { waitUntil: 'load', timeout: 30000 });
        await page.waitForTimeout(4000);

        const currentUrl = page.url();
        let latitude = null;
        let longitude = null;
        let address = null;

        const match = currentUrl.match(/@([0-9.-]+),([0-9.-]+),/);
        if (match) {
            latitude = parseFloat(match[1]);
            longitude = parseFloat(match[2]);
        }

        const addressText = await page.evaluate(() => {
            const addressButtons = Array.from(document.querySelectorAll('button[aria-label^="Address:"]'));
            if (addressButtons.length > 0) {
                return addressButtons[0].getAttribute('aria-label').replace('Address: ', '').trim();
            }

            const text = document.body.innerText;
            const fallbackMatch = text.match(/([0-9A-Za-z \/,]+, (Phường|Quan|Quận|District) [0-9A-Za-z]+,.*)/i);
            return fallbackMatch ? fallbackMatch[1] : null;
        });

        if (addressText) {
            address = addressText;
        }

        if (latitude !== null && longitude !== null) {
            console.log(`   -> Found! Lat: ${latitude}, Lon: ${longitude}, Addr: ${address}`);
            return {
                ...station,
                latitude,
                longitude,
                osm_address: address || station.osm_address || 'Address not fully resolved, but location found.'
            };
        }

        console.log('   -> Could not pinpoint on Google Maps.');
        return station;
    } catch (error) {
        console.error(`   -> Error verifying ${station.name}:`, error.message);
        return station;
    }
}

async function verifyLocations() {
    const dataPath = path.resolve(__dirname, '..', '..', 'bin', 'oldData', 'aqi_stations(find_address).json');
    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));

    const currentStations = Array.isArray(data.stations) ? data.stations : [];
    const currentUnmappedStations = Array.isArray(data.unmapped_stations) ? data.unmapped_stations : [];
    const historicalStations = Array.isArray(data.historical_stations) ? data.historical_stations : [];

    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext();
    const page = await context.newPage();

    const verifiedCurrentStations = [];
    const allCurrentStations = [...currentStations, ...currentUnmappedStations];

    for (let i = 0; i < allCurrentStations.length; i += 1) {
        verifiedCurrentStations.push(await verifyStation(page, allCurrentStations[i], i, allCurrentStations.length));
    }

    const verifiedHistoricalStations = [];
    for (let i = 0; i < historicalStations.length; i += 1) {
        verifiedHistoricalStations.push(await verifyStation(page, historicalStations[i], i, historicalStations.length));
    }

    await browser.close();

    data.stations = verifiedCurrentStations
        .filter((station) => toFiniteNumber(station.latitude) !== null && toFiniteNumber(station.longitude) !== null)
        .map((station) => {
            const updatedStation = { ...station };
            delete updatedStation.coordinate_lookup_found;
            delete updatedStation.reason;
            return updatedStation;
        })
        .sort(compareByName);

    data.unmapped_stations = verifiedCurrentStations
        .filter((station) => toFiniteNumber(station.latitude) === null || toFiniteNumber(station.longitude) === null)
        .map((station) => ({
            ...station,
            coordinate_lookup_found: true,
            reason: station.reason || 'coordinate_record_missing_lat_lon'
        }))
        .sort(compareByName);

    data.historical_stations = verifiedHistoricalStations.sort(compareByName);

    if (data.metadata && typeof data.metadata === 'object') {
        const detailedStations = [...data.stations, ...data.unmapped_stations, ...data.historical_stations];
        data.metadata.mapped_station_count = data.stations.length;
        data.metadata.unmapped_station_count = data.unmapped_stations.length;
        data.metadata.historical_station_count = data.historical_stations.length;
        data.metadata.coordinate_lookup_count = detailedStations.length;
        data.metadata.coordinate_lookup_with_coordinates_count = detailedStations.filter((station) => (
            toFiniteNumber(station.latitude) !== null && toFiniteNumber(station.longitude) !== null
        )).length;
    }

    fs.writeFileSync(dataPath, JSON.stringify(data, null, 2));
    console.log(`\nVerification complete. Current mapped stations: ${data.stations.length}. Current unmapped stations: ${data.unmapped_stations.length}.`);
}

verifyLocations();
