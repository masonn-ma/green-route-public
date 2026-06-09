const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_INPUT_FILE = path.join(REPO_ROOT, 'bin', 'oldData', 'full_locators.json');
const DEFAULT_OUTPUT_DIR = path.join(REPO_ROOT, 'bin', 'oldData');
const DEFAULT_CAPABILITY_KML_FILE = path.join(REPO_ROOT, 'bin', 'oldData', 'vinfast_fast_charging_stations.kml');
const VINFAST_FAST_CHARGING_KML_URL = 'https://www.google.com/maps/d/kml?mid=1iIZ3L3KEKU0fg5XsIQ6hbRl7NVY8JNA&forcekml=1';
const GOOGLE_MYMAPS_CAPABILITY_SOURCE = 'google_mymaps_kml';

const HCMC_PROVINCE_ID = '5072';
const TARGET_CATEGORIES = new Set([
    'car_charging_station',
    'bike_charging_station',
    'battery_swap_station'
]);
const EXCLUDED_CHARGING_STATUSES = new Set(['UNAVAILABLE']);
const VIETNAM_COORDINATE_BOUNDS = {
    minLat: 8,
    maxLat: 23.5,
    minLon: 102,
    maxLon: 110
};
const CAPABILITY_COORDINATE_MATCH_RADIUS_M = 100;
const CAPABILITY_TEXT_MATCH_RADIUS_M = 1000;
const CAPABILITY_TEXT_MATCH_THRESHOLD = 0.55;

function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function decodeXmlEntities(value) {
    return String(value || '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .trim();
}

function getTagBlocks(xml, tagName) {
    const blocks = [];
    const pattern = new RegExp(`<${tagName}\\b[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
    let match;

    while ((match = pattern.exec(String(xml || ''))) !== null) {
        blocks.push(match[1]);
    }

    return blocks;
}

function getFirstTagText(xml, tagName) {
    const block = getTagBlocks(xml, tagName)[0];
    return block === undefined ? null : decodeXmlEntities(block.replace(/<[^>]+>/g, ' '));
}

function normalizeLookupText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[đĐ]/g, 'd')
        .toLowerCase()
        .replace(/[^a-z0-9.,]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function tokenizeMatchText(value) {
    const ignored = new Set([
        'tram',
        'sac',
        'cong',
        'kw',
        'dien',
        'vinfast',
        'tp',
        'hcm',
        'ho',
        'chi',
        'minh'
    ]);

    return normalizeLookupText(value)
        .replace(/[.,]/g, ' ')
        .split(/\s+/)
        .filter((token) => token.length >= 2 && !ignored.has(token));
}

function calculateTextMatchScore(left, right) {
    const leftTokens = new Set(tokenizeMatchText(left));
    const rightTokens = new Set(tokenizeMatchText(right));

    if (!leftTokens.size || !rightTokens.size) {
        return 0;
    }

    let intersection = 0;
    leftTokens.forEach((token) => {
        if (rightTokens.has(token)) {
            intersection += 1;
        }
    });

    return intersection / Math.min(leftTokens.size, rightTokens.size);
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

function roundNumber(value, digits = 2) {
    if (!Number.isFinite(value)) {
        return null;
    }

    return Number(value.toFixed(digits));
}

function isSourceHcmcProvince(station) {
    return String(station?.province_id || '') === HCMC_PROVINCE_ID;
}

function isTargetCategory(station) {
    return TARGET_CATEGORIES.has(String(station?.category_slug || ''));
}

function normalizeChargingStatus(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    return String(value).trim().toUpperCase();
}

function isExcludedChargingStatus(station) {
    const chargingStatus = normalizeChargingStatus(station?.charging_status);
    return chargingStatus !== null && EXCLUDED_CHARGING_STATUSES.has(chargingStatus);
}

function validateSourceCoordinates(latRaw, lonRaw) {
    const missingLat = latRaw === null || latRaw === undefined || latRaw === '';
    const missingLon = lonRaw === null || lonRaw === undefined || lonRaw === '';

    if (missingLat || missingLon) {
        return {
            valid: false,
            latitude: null,
            longitude: null,
            issue: 'missing_coordinates'
        };
    }

    const latitude = toFiniteNumber(latRaw);
    const longitude = toFiniteNumber(lonRaw);

    if (latitude === null || longitude === null) {
        return {
            valid: false,
            latitude: null,
            longitude: null,
            issue: 'non_numeric_coordinates'
        };
    }

    if (latitude === 1 && longitude === 1) {
        return {
            valid: false,
            latitude: null,
            longitude: null,
            issue: 'source_placeholder_1_1'
        };
    }

    if (
        latitude < VIETNAM_COORDINATE_BOUNDS.minLat
        || latitude > VIETNAM_COORDINATE_BOUNDS.maxLat
        || longitude < VIETNAM_COORDINATE_BOUNDS.minLon
        || longitude > VIETNAM_COORDINATE_BOUNDS.maxLon
    ) {
        return {
            valid: false,
            latitude: null,
            longitude: null,
            issue: 'outside_vietnam_bounds'
        };
    }

    return {
        valid: true,
        latitude,
        longitude,
        issue: null
    };
}

function getStationTypes(station) {
    let multiType = [];
    if (Array.isArray(station.multiple_type)) {
        multiType = station.multiple_type.map(String);
    } else if (station.multiple_type) {
        multiType = String(station.multiple_type).split(',').map((s) => s.trim());
    }

    const t = String(station.type);
    return {
        hasCar: station.category_slug === 'car_charging_station' || multiType.includes('2444') || t === '2444',
        hasBike: station.category_slug === 'bike_charging_station' || multiType.includes('2445') || t === '2445',
        hasBattery: station.category_slug === 'battery_swap_station' || multiType.includes('5841') || t === '5841'
    };
}

function mapChargingAvailability(chargingStatusRaw) {
    const chargingStatus = normalizeChargingStatus(chargingStatusRaw);

    if (chargingStatus === 'ACTIVE') {
        return {
            status_code: 1,
            status_label: 'Active',
            status_allows_use: true,
            availability_source: 'charging_status'
        };
    }

    if (chargingStatus === 'BUSY') {
        return {
            status_code: 2,
            status_label: 'Busy',
            status_allows_use: true,
            availability_source: 'charging_status'
        };
    }

    if (chargingStatus === 'OUTOFSERVICE' || chargingStatus === 'INACTIVE') {
        return {
            status_code: 3,
            status_label: 'Maintenance',
            status_allows_use: false,
            availability_source: 'charging_status'
        };
    }

    if (chargingStatus === null) {
        return {
            status_code: 0,
            status_label: 'Unknown',
            status_allows_use: true,
            availability_source: 'missing_charging_status'
        };
    }

    return {
        status_code: 0,
        status_label: 'Unknown',
        status_allows_use: false,
        availability_source: 'charging_status'
    };
}

function getExtendedDataFields(placemarkXml) {
    const fields = {};
    const dataPattern = /<Data\b[^>]*\bname=(["'])(.*?)\1[^>]*>[\s\S]*?<value>([\s\S]*?)<\/value>[\s\S]*?<\/Data>/gi;
    const simpleDataPattern = /<SimpleData\b[^>]*\bname=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/SimpleData>/gi;
    let match;

    while ((match = dataPattern.exec(String(placemarkXml || ''))) !== null) {
        fields[decodeXmlEntities(match[2])] = decodeXmlEntities(match[3].replace(/<[^>]+>/g, ' '));
    }

    while ((match = simpleDataPattern.exec(String(placemarkXml || ''))) !== null) {
        fields[decodeXmlEntities(match[2])] = decodeXmlEntities(match[3].replace(/<[^>]+>/g, ' '));
    }

    return fields;
}

function getExtendedDataField(fields, candidates) {
    const normalizedCandidates = new Set(candidates.map(normalizeLookupText));

    for (const [key, value] of Object.entries(fields || {})) {
        if (normalizedCandidates.has(normalizeLookupText(key))) {
            return value || null;
        }
    }

    return null;
}

function parseKmlCoordinates(value) {
    const coordinateText = String(value || '').trim().split(/\s+/)[0] || '';
    const [lonRaw, latRaw] = coordinateText.split(',');
    const latitude = toFiniteNumber(latRaw);
    const longitude = toFiniteNumber(lonRaw);

    if (latitude === null || longitude === null) {
        return {
            latitude: null,
            longitude: null
        };
    }

    return {
        latitude,
        longitude
    };
}

function mapPowerKwToCarProfile(powerKw) {
    const power = toFiniteNumber(powerKw);

    if (power === null) {
        return 'car_dc_60';
    }

    if (power >= 200) {
        return 'car_dc_250';
    }

    if (power >= 50) {
        return 'car_dc_60';
    }

    if (power >= 25) {
        return 'car_dc_30';
    }

    return 'car_ac_11';
}

function buildChargerProfileFromPower(slotCount, powerKw) {
    const chargerProfile = mapPowerKwToCarProfile(powerKw);
    const isAcProfile = chargerProfile === 'car_ac_11';

    return {
        slot_count: slotCount,
        power_kw: powerKw,
        charger_power_kw: powerKw,
        charger_profile: chargerProfile,
        current_type: isAcProfile ? 'AC' : 'DC',
        target_battery_pct: isAcProfile ? 100 : 80
    };
}

function parseChargingPortProfiles(portText) {
    const normalized = normalizeLookupText(portText)
        .replace(/(\d)\s+kw\b/g, '$1kw')
        .replace(/\bkw\b/g, 'kw');
    const profilePattern = /(\d+)\s*(?:cong|port|ports|slot|slots)\s*(\d+(?:[.,]\d+)?)\s*kw/g;
    const profilesByPower = new Map();
    let match;

    while ((match = profilePattern.exec(normalized)) !== null) {
        const slotCount = Number(match[1]);
        const powerKw = Number(String(match[2]).replace(',', '.'));

        if (!Number.isFinite(slotCount) || slotCount <= 0 || !Number.isFinite(powerKw) || powerKw <= 0) {
            continue;
        }

        const existing = profilesByPower.get(powerKw);
        if (existing) {
            existing.slot_count += slotCount;
        } else {
            profilesByPower.set(powerKw, buildChargerProfileFromPower(slotCount, powerKw));
        }
    }

    return [...profilesByPower.values()]
        .sort((a, b) => b.power_kw - a.power_kw);
}

function extractDocumentUpdatedAt(kmlText) {
    const description = getFirstTagText(kmlText, 'description') || '';
    const match = description.match(/c[aậ]p nh[aậ]t l[aầ]n cu[oố]i\s*([0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i)
        || normalizeLookupText(description).match(/cap nhat lan cuoi\s*([0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i);

    return match ? match[1] : null;
}

function parseCapabilityPlacemark(placemarkXml, folderName, documentUpdatedAt) {
    const fields = getExtendedDataFields(placemarkXml);
    const kmlCoordinates = parseKmlCoordinates(getFirstTagText(placemarkXml, 'coordinates'));
    const latitude = toFiniteNumber(getExtendedDataField(fields, ['Latitude'])) ?? kmlCoordinates.latitude;
    const longitude = toFiniteNumber(getExtendedDataField(fields, ['Longitude'])) ?? kmlCoordinates.longitude;
    const rawPortText = getExtendedDataField(fields, ['Cổng sạc', 'Cong sac']);
    const chargerProfiles = parseChargingPortProfiles(rawPortText);

    if (latitude === null || longitude === null || chargerProfiles.length === 0) {
        return null;
    }

    return {
        source: GOOGLE_MYMAPS_CAPABILITY_SOURCE,
        name: getFirstTagText(placemarkXml, 'name'),
        address: getExtendedDataField(fields, ['Địa Chỉ', 'Dia Chi']),
        latitude,
        longitude,
        raw_port_text: rawPortText,
        charger_profiles: chargerProfiles,
        source_folder: folderName || null,
        station_kind: getExtendedDataField(fields, ['Trạm sạc', 'Tram sac']),
        operating_hours: getExtendedDataField(fields, ['Thời gian hoạt động', 'Thoi gian hoat dong']),
        parking: getExtendedDataField(fields, ['Gửi xe', 'Gui xe']),
        source_updated_at: getExtendedDataField(fields, ['Cập nhật lần cuối', 'Cap nhat lan cuoi']) || documentUpdatedAt
    };
}

function parseVinFastCapabilityKml(kmlText) {
    const documentUpdatedAt = extractDocumentUpdatedAt(kmlText);
    const folderBlocks = getTagBlocks(kmlText, 'Folder');
    const sourceBlocks = folderBlocks.length
        ? folderBlocks.map((folderXml) => ({
            folderName: getFirstTagText(folderXml, 'name'),
            xml: folderXml
        }))
        : [{ folderName: null, xml: kmlText }];
    const capabilities = [];

    sourceBlocks.forEach(({ folderName, xml }) => {
        getTagBlocks(xml, 'Placemark').forEach((placemarkXml) => {
            const capability = parseCapabilityPlacemark(placemarkXml, folderName, documentUpdatedAt);
            if (capability) {
                capabilities.push(capability);
            }
        });
    });

    return capabilities;
}

function readCapabilitySources(options = {}) {
    if (Array.isArray(options.carCapabilities)) {
        return options.carCapabilities;
    }

    if (typeof options.capabilityKmlText === 'string' && options.capabilityKmlText.trim()) {
        return parseVinFastCapabilityKml(options.capabilityKmlText);
    }

    const capabilityKmlFile = Object.prototype.hasOwnProperty.call(options, 'capabilityKmlFile')
        ? options.capabilityKmlFile
        : null;

    if (capabilityKmlFile && fs.existsSync(capabilityKmlFile)) {
        return parseVinFastCapabilityKml(fs.readFileSync(capabilityKmlFile, 'utf8'));
    }

    return [];
}

function getStationMatchText(station) {
    return `${station?.name || ''} ${station?.address || ''}`;
}

function getCapabilityMatchText(capability) {
    return `${capability?.name || ''} ${capability?.address || ''}`;
}

function findBestCapabilityMatch(station, capabilities, usedCapabilityIndexes, options = {}) {
    const coordinateRadiusM = options.coordinateRadiusM || CAPABILITY_COORDINATE_MATCH_RADIUS_M;
    const textRadiusM = options.textRadiusM || CAPABILITY_TEXT_MATCH_RADIUS_M;
    const textThreshold = options.textThreshold || CAPABILITY_TEXT_MATCH_THRESHOLD;
    const stationHasCoordinates = Number.isFinite(Number(station?.latitude)) && Number.isFinite(Number(station?.longitude));
    const stationText = getStationMatchText(station);
    let bestCoordinateMatch = null;
    let bestTextMatch = null;

    capabilities.forEach((capability, index) => {
        if (usedCapabilityIndexes?.has(index)) {
            return;
        }

        const capabilityHasCoordinates = Number.isFinite(Number(capability?.latitude)) && Number.isFinite(Number(capability?.longitude));
        const distanceM = stationHasCoordinates && capabilityHasCoordinates
            ? haversineDistanceMeters(
                Number(station.latitude),
                Number(station.longitude),
                Number(capability.latitude),
                Number(capability.longitude)
            )
            : Number.POSITIVE_INFINITY;
        const textScore = calculateTextMatchScore(stationText, getCapabilityMatchText(capability));

        if (distanceM <= coordinateRadiusM) {
            const candidate = {
                index,
                capability,
                method: 'coordinate',
                distance_m: roundNumber(distanceM, 1),
                text_score: roundNumber(textScore, 3),
                confidence: roundNumber(Math.max(0.75, 1 - (distanceM / coordinateRadiusM)), 3)
            };

            if (!bestCoordinateMatch
                || candidate.distance_m < bestCoordinateMatch.distance_m
                || (candidate.distance_m === bestCoordinateMatch.distance_m && candidate.text_score > bestCoordinateMatch.text_score)
            ) {
                bestCoordinateMatch = candidate;
            }
            return;
        }

        if (distanceM <= textRadiusM && textScore >= textThreshold) {
            const candidate = {
                index,
                capability,
                method: 'name_address',
                distance_m: roundNumber(distanceM, 1),
                text_score: roundNumber(textScore, 3),
                confidence: roundNumber(Math.min(0.95, textScore), 3)
            };

            if (!bestTextMatch
                || candidate.text_score > bestTextMatch.text_score
                || (candidate.text_score === bestTextMatch.text_score && candidate.distance_m < bestTextMatch.distance_m)
            ) {
                bestTextMatch = candidate;
            }
        }
    });

    return bestCoordinateMatch || bestTextMatch;
}

function buildCapabilityFields(match) {
    const profiles = match.capability.charger_profiles
        .map((profile) => ({
            charger_profile: profile.charger_profile,
            charger_power_kw: profile.charger_power_kw,
            power_kw: profile.power_kw,
            slot_count: profile.slot_count,
            target_battery_pct: profile.target_battery_pct,
            current_type: profile.current_type
        }))
        .sort((a, b) => b.power_kw - a.power_kw);
    const primaryProfile = profiles[0];

    return {
        charger_profiles: profiles,
        charger_profile: primaryProfile.charger_profile,
        charger_power_kw: primaryProfile.charger_power_kw,
        slot_count: primaryProfile.slot_count,
        slot_count_label: match.capability.raw_port_text || null,
        target_battery_pct: primaryProfile.target_battery_pct,
        current_type: primaryProfile.current_type,
        capability_source: GOOGLE_MYMAPS_CAPABILITY_SOURCE,
        capability_source_updated_at: match.capability.source_updated_at || null,
        capability_match: {
            method: match.method,
            distance_m: match.distance_m,
            text_score: match.text_score,
            confidence: match.confidence,
            source_name: match.capability.name || null,
            source_address: match.capability.address || null,
            source_folder: match.capability.source_folder || null
        }
    };
}

function enrichCarStationsWithCapabilities(carStations, capabilities, options = {}) {
    const usedCapabilityIndexes = new Set();
    const matchedStationIds = [];

    const enrichedStations = carStations.map((station) => {
        const match = findBestCapabilityMatch(station, capabilities, usedCapabilityIndexes, options);
        if (!match) {
            return station;
        }

        usedCapabilityIndexes.add(match.index);
        matchedStationIds.push(station.id);

        return {
            ...station,
            ...buildCapabilityFields(match)
        };
    });

    return {
        stations: enrichedStations,
        summary: {
            capability_source: capabilities.length ? GOOGLE_MYMAPS_CAPABILITY_SOURCE : null,
            capability_record_count: capabilities.length,
            capability_matched_station_count: matchedStationIds.length,
            capability_unmatched_record_count: Math.max(0, capabilities.length - usedCapabilityIndexes.size),
            capability_matched_station_ids: matchedStationIds.slice(0, 20)
        }
    };
}

function mapStation(station) {
    const coordinates = validateSourceCoordinates(station.lat, station.lng);
    const availability = mapChargingAvailability(station.charging_status);

    return {
        id: station.entity_id || station.id,
        name: station.name,
        address: station.address,
        latitude: coordinates.valid ? coordinates.latitude : null,
        longitude: coordinates.valid ? coordinates.longitude : null,
        source_latitude: station.lat ?? null,
        source_longitude: station.lng ?? null,
        has_coordinates: coordinates.valid,
        coordinate_status: coordinates.valid ? 'valid' : 'invalid',
        coordinate_issue: coordinates.issue,
        source_province_id: String(station.province_id || ''),
        source_status_code: station.status ?? null,
        source_charging_status: station.charging_status ?? null,
        availability_source: availability.availability_source,
        status_code: availability.status_code,
        status_label: availability.status_label,
        is_visible_on_map: coordinates.valid,
        is_available_for_use: coordinates.valid && availability.status_allows_use
    };
}

function getDefaultChargingCapability(category) {
    if (category === 'car') {
        return {
            charger_profile: 'car_dc_60',
            charger_power_kw: 60,
            slot_count: 2,
            slot_count_label: null,
            target_battery_pct: 80,
            capability_source: 'category_default'
        };
    }

    if (category === 'bike') {
        return {
            charger_profile: 'bike_ac',
            charger_power_kw: null,
            slot_count: 2,
            slot_count_label: '2-4',
            target_battery_pct: 100,
            capability_source: 'category_default'
        };
    }

    return {};
}

function shouldKeepStation(station) {
    return isSourceHcmcProvince(station)
        && isTargetCategory(station)
        && !isExcludedChargingStatus(station);
}

function processVinFastPayload(payload, options = {}) {
    const items = Array.isArray(payload?.data) ? payload.data : [];
    const carCapabilities = readCapabilitySources(options);
    const hcmcTargetStations = items.filter((station) => isSourceHcmcProvince(station) && isTargetCategory(station));
    const excludedUnavailableStations = hcmcTargetStations.filter(isExcludedChargingStatus);
    const hcmcStations = hcmcTargetStations.filter(shouldKeepStation);

    const carStations = [];
    const bikeStations = [];
    const batteryStations = [];
    const invalidCoordinateStations = [];

    hcmcStations.forEach((station) => {
        const mapped = mapStation(station);
        const stationTypes = getStationTypes(station);

        if (!mapped.has_coordinates) {
            invalidCoordinateStations.push(mapped);
        }

        if (stationTypes.hasCar) {
            carStations.push({ ...mapped, ...getDefaultChargingCapability('car'), type: 'car charging station' });
        }
        if (stationTypes.hasBike) {
            bikeStations.push({ ...mapped, ...getDefaultChargingCapability('bike'), type: 'bike charging station' });
        }
        if (stationTypes.hasBattery) {
            batteryStations.push({ ...mapped, type: 'battery swap station' });
        }
    });

    const capabilityMerge = enrichCarStationsWithCapabilities(carStations, carCapabilities, options.capabilityMatchOptions);
    const enrichedCarStations = capabilityMerge.stations;
    const allStations = [...enrichedCarStations, ...bikeStations, ...batteryStations];

    return {
        carStations: enrichedCarStations,
        bikeStations,
        batteryStations,
        allStations,
        summary: {
            raw_count: items.length,
            hcmc_target_station_count: hcmcTargetStations.length,
            excluded_unavailable_count: excludedUnavailableStations.length,
            hcmc_station_count: hcmcStations.length,
            car_station_count: enrichedCarStations.length,
            bike_station_count: bikeStations.length,
            battery_swap_station_count: batteryStations.length,
            invalid_coordinate_record_count: allStations.filter((station) => !station.has_coordinates).length,
            invalid_coordinate_source_count: invalidCoordinateStations.length,
            ...capabilityMerge.summary
        }
    };
}

function countByCoordinateIssue(stations) {
    return stations
        .reduce((counts, station) => {
            const issue = station.coordinate_status === 'valid'
                ? 'null'
                : station.coordinate_issue || 'unknown';
            counts[issue] = (counts[issue] || 0) + 1;
            return counts;
        }, {});
}

function buildStationPayload(stations) {
    return {
        metadata: {
            invalid_by_issue: countByCoordinateIssue(stations)
        },
        stations
    };
}

function writeJson(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function processVinFastData(options = {}) {
    const inputFile = options.inputFile || DEFAULT_INPUT_FILE;
    const outputDir = options.outputDir || DEFAULT_OUTPUT_DIR;

    console.log(`Processing data from ${inputFile}...`);

    if (!fs.existsSync(inputFile)) {
        throw new Error(`Input file ${inputFile} not found.`);
    }

    const rawData = fs.readFileSync(inputFile, 'utf8');
    const payload = JSON.parse(rawData);
    const capabilityKmlFile = Object.prototype.hasOwnProperty.call(options, 'capabilityKmlFile')
        ? options.capabilityKmlFile
        : DEFAULT_CAPABILITY_KML_FILE;
    const result = processVinFastPayload(payload, {
        ...options,
        capabilityKmlFile
    });

    writeJson(path.join(outputDir, 'car_charging_stations.json'), buildStationPayload(result.carStations));
    writeJson(path.join(outputDir, 'bike_charging_stations.json'), buildStationPayload(result.bikeStations));
    writeJson(path.join(outputDir, 'battery_swap_stations.json'), buildStationPayload(result.batteryStations));

    console.log(`Raw records: ${result.summary.raw_count}`);
    console.log(`Filtered HCMC source province records: ${result.summary.hcmc_target_station_count}`);
    console.log(`Excluded ${result.summary.excluded_unavailable_count} unavailable stations.`);
    console.log(`Saved ${result.carStations.length} car stations, ${result.bikeStations.length} bike stations, ${result.batteryStations.length} battery swap stations.`);
    console.log(`Flagged ${result.summary.invalid_coordinate_record_count} category records with invalid coordinates.`);
    if (result.summary.capability_record_count > 0) {
        console.log(`Matched ${result.summary.capability_matched_station_count} car charger capability records from ${GOOGLE_MYMAPS_CAPABILITY_SOURCE}; ${result.summary.capability_unmatched_record_count} KML records were left as audit-only.`);
    }

    return result;
}

if (require.main === module) {
    try {
        processVinFastData();
    } catch (error) {
        console.error('Error processing VinFast data:', error);
        process.exitCode = 1;
    }
}

module.exports = {
    DEFAULT_CAPABILITY_KML_FILE,
    VINFAST_FAST_CHARGING_KML_URL,
    GOOGLE_MYMAPS_CAPABILITY_SOURCE,
    HCMC_PROVINCE_ID,
    TARGET_CATEGORIES,
    VIETNAM_COORDINATE_BOUNDS,
    EXCLUDED_CHARGING_STATUSES,
    processVinFastData,
    processVinFastPayload,
    validateSourceCoordinates,
    mapChargingAvailability,
    buildStationPayload,
    mapPowerKwToCarProfile,
    parseChargingPortProfiles,
    parseVinFastCapabilityKml,
    enrichCarStationsWithCapabilities
};
