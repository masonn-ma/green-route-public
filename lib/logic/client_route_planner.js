(function attachGreenRouteClientPlanner(globalScope) {
    const root = globalScope || {};
    const win = root.window && typeof root.window === 'object' ? root.window : root;

    const MIN_POLLUTION_WEIGHT = 0.7;
    const MAX_POLLUTION_WEIGHT = 1.3;
    const LONG_ROUTE_SAMPLE_COUNT = 48;
    const DEFAULT_BATTERY_PCT = 50;
    const DEFAULT_NOMINAL_RANGE_KM = 50;
    const DEFAULT_STATION_TYPE = 'battery_swap';
    const DEFAULT_VEHICLE_CLASS = 'battery_swap_bike';
    const VEHICLE_CLASS_TO_STATION_TYPE = {
        battery_swap_bike: 'battery_swap',
        charging_bike: 'bike_charging',
        charging_car: 'car_charging'
    };
    const STATION_TYPE_SOURCES = {
        battery_swap: {
            datasetType: 'charging.battery_swap',
            refreshUrl: '/api/datasets/charging/battery_swap'
        },
        bike_charging: {
            datasetType: 'charging.bike',
            refreshUrl: '/api/datasets/charging/bike'
        },
        car_charging: {
            datasetType: 'charging.car',
            refreshUrl: '/api/datasets/charging/car'
        }
    };
    const CHARGER_PROFILES = {
        bike_ac: {
            charger_profile: 'bike_ac',
            charger_power_kw: null,
            slot_count: 2,
            slot_count_label: '2-4',
            target_battery_pct: 100,
            full_charge_minutes: 240,
            current_type: 'AC'
        },
        car_dc_250: {
            charger_profile: 'car_dc_250',
            charger_power_kw: 250,
            slot_count: 1,
            target_battery_pct: 80,
            fixed_minutes: 28,
            current_type: 'DC'
        },
        car_dc_60: {
            charger_profile: 'car_dc_60',
            charger_power_kw: 60,
            slot_count: 2,
            target_battery_pct: 80,
            fixed_minutes: 40,
            current_type: 'DC'
        },
        car_dc_30: {
            charger_profile: 'car_dc_30',
            charger_power_kw: 30,
            slot_count: 1,
            target_battery_pct: 80,
            fixed_minutes: 50,
            current_type: 'DC'
        },
        car_ac_11: {
            charger_profile: 'car_ac_11',
            charger_power_kw: 11,
            slot_count: 1,
            target_battery_pct: 100,
            full_charge_minutes: 370,
            current_type: 'AC'
        }
    };
    const VINFAST_CAR_CHARGING_TIMES = {
        vf3: {
            station_30kw: 42,
            station_60kw: 42,
            station_250kw: 42
        },
        vf5plus: {
            station_30kw: 52,
            station_60kw: 31,
            station_250kw: 31
        },
        vfe34: {
            station_30kw: 59,
            station_60kw: 29,
            station_250kw: 29
        },
        vf6: {
            station_30kw: 83,
            station_60kw: 42,
            station_250kw: 25
        },
        vf7: {
            station_30kw: 99,
            station_60kw: 50,
            station_250kw: 27
        },
        vf8: {
            station_30kw: 123,
            station_60kw: 61,
            station_250kw: 25
        },
        vf9: {
            station_30kw: 172,
            station_60kw: 86,
            station_250kw: 32
        }
    };
    const ASSUMED_CAR_DC60_WARNING = 'This station has missing voltage data; currently assuming it has 60kW charging.';
    const DANGER_THRESHOLD_PCT = 15;
    const FULL_SWAP_BATTERY_PCT = 100;
    const ROAD_DISTANCE_FACTOR = 1.25;
    const DEFAULT_CORRIDOR_BUFFER_M = 4500;
    const MIN_FORWARD_PROGRESS_M = 150;

    function clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    function toNumberOrNull(value) {
        if (value === null || value === undefined || value === '') {
            return null;
        }

        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }

    function round(value, digits = 2) {
        if (!Number.isFinite(value)) {
            return null;
        }

        return Number(value.toFixed(digits));
    }

    function normalizeVehicleClass(value) {
        const vehicleClass = String(value || '');
        return VEHICLE_CLASS_TO_STATION_TYPE[vehicleClass] ? vehicleClass : DEFAULT_VEHICLE_CLASS;
    }

    function normalizeStationType(value) {
        const stationType = String(value || '').trim();
        return STATION_TYPE_SOURCES[stationType] ? stationType : DEFAULT_STATION_TYPE;
    }

    function getStationTypeForVehicleClass(vehicleClass) {
        return VEHICLE_CLASS_TO_STATION_TYPE[normalizeVehicleClass(vehicleClass)] || DEFAULT_STATION_TYPE;
    }

    function isChargingStationType(stationType) {
        return stationType === 'bike_charging' || stationType === 'car_charging';
    }

    function parseBoolean(value) {
        if (value === true) return true;
        if (value === false || value === null || value === undefined) return false;
        const normalized = String(value).trim().toLowerCase();
        return normalized === 'true' || normalized === '1' || normalized === 'yes';
    }

    function normalizeText(value) {
        return String(value || '').trim().toLowerCase();
    }

    function normalizeVinfastModel(value) {
        return normalizeText(value)
            .replace(/[\s-_]/g, '')
            .replace(/[^a-z0-9]/g, '');
    }

    function getVinfastChargingMinutesForProfile(profileKey, options = {}) {
        const vehicleBrand = normalizeText(options.vehicle_brand || options.vehicleBrand || options.brand);
        if (normalizeVehicleClass(options.vehicle_class) !== 'charging_car' || vehicleBrand !== 'vinfast') {
            return null;
        }

        const modelKey = normalizeVinfastModel(options.vehicle_model || options.vehicleModel || options.model);
        const modelProfile = VINFAST_CAR_CHARGING_TIMES[modelKey];
        if (!modelProfile) {
            return null;
        }

        if (profileKey === 'car_dc_250') {
            return modelProfile.station_250kw;
        }

        if (profileKey === 'car_dc_60') {
            return modelProfile.station_60kw;
        }

        if (profileKey === 'car_dc_30') {
            return modelProfile.station_30kw;
        }

        return null;
    }

    function estimateChargingMinutesFromTenToEighty(arrivalPct, targetPct, baseMinutes) {
        if (!Number.isFinite(baseMinutes) || baseMinutes <= 0) {
            return null;
        }

        const startPct = clamp(Number(arrivalPct) || 0, 0, 100);
        const target = clamp(Number(targetPct) || 0, 0, 100);
        const effectiveStart = Math.max(startPct, 10);

        if (effectiveStart >= target) {
            return 0;
        }

        return Math.ceil((target - effectiveStart) * baseMinutes / (target - 10));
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

    function estimateTravelDistanceMeters(fromPoint, toPoint) {
        return haversineDistanceMeters(fromPoint.lat, fromPoint.lon, toPoint.lat, toPoint.lon) * ROAD_DISTANCE_FACTOR;
    }

    function estimateBatteryForDistance(distanceM, batteryPct, nominalRangeKm) {
        const distanceKm = Math.max(0, Number(distanceM) || 0) / 1000;
        const batteryUsedPct = nominalRangeKm > 0
            ? (distanceKm / nominalRangeKm) * 100
            : Number.POSITIVE_INFINITY;
        const arrivalBatteryPct = batteryPct - batteryUsedPct;

        return {
            distance_km: round(distanceKm, 3),
            distance_m: Math.round(distanceM),
            battery_used_pct: round(batteryUsedPct, 2),
            arrival_battery_pct: round(arrivalBatteryPct, 2),
            is_reachable: arrivalBatteryPct >= 0,
            is_danger_low: arrivalBatteryPct < DANGER_THRESHOLD_PCT
        };
    }

    function parseBatteryRouteOptions(options = {}) {
        const batteryPct = toNumberOrNull(options.batteryPct ?? options.battery_pct ?? options.battery);
        const nominalRangeKm = toNumberOrNull(options.nominalRangeKm ?? options.nominal_range_km ?? options.range_km);
        const vehicleClass = normalizeVehicleClass(options.vehicleClass ?? options.vehicle_class);
        const requestedStationType = String(options.stationType ?? options.station_type ?? '').trim();
        const stationType = STATION_TYPE_SOURCES[requestedStationType]
            ? requestedStationType
            : getStationTypeForVehicleClass(vehicleClass);
        const vehicleBrand = normalizeText(options.brand ?? options.vehicleBrand ?? options.vehicle_brand);
        const vehicleModel = normalizeText(options.model ?? options.vehicleModel ?? options.vehicle_model);
        const startingBatteryPct = batteryPct === null ? DEFAULT_BATTERY_PCT : clamp(batteryPct, 0, 100);
        const fullRangeKm = nominalRangeKm === null || nominalRangeKm <= 0
            ? DEFAULT_NOMINAL_RANGE_KM
            : nominalRangeKm;

        return {
            battery_pct: startingBatteryPct,
            nominal_range_km: fullRangeKm,
            usable_range_km: round(fullRangeKm * startingBatteryPct / 100, 3),
            vehicle_class: vehicleClass,
            supports_dc_250kw: vehicleClass === 'charging_car'
                && parseBoolean(options.supportsDc250Kw ?? options.supports_dc_250kw),
            station_type: normalizeStationType(stationType),
            vehicle_brand: vehicleBrand,
            vehicle_model: vehicleModel
        };
    }

    function buildOsrmRouteUrl(coordinates, options = {}) {
        const alternatives = options.alternatives !== false;
        const coordinateString = coordinates.map(({ lon, lat }) => `${lon},${lat}`).join(';');
        return `https://router.project-osrm.org/route/v1/driving/${coordinateString}?overview=full&geometries=geojson&alternatives=${alternatives}`;
    }

    async function fetchOsrmRoute(coordinates, options = {}) {
        const response = await fetch(buildOsrmRouteUrl(coordinates, options));
        const data = await response.json();

        if (data.code !== 'Ok') {
            throw new Error(data.message || 'Routing failed');
        }

        return data;
    }

    function getRouteSummary(route, index) {
        return {
            id: `route-${index}`,
            distance_m: route.distance,
            duration_s: route.duration,
            geometry_polyline: route.geometry,
            legs: Array.isArray(route.legs)
                ? route.legs.map((leg) => ({
                    distance: leg.distance,
                    duration: leg.duration,
                    summary: leg.summary || null
                }))
                : [],
            feasibility_state: 'directly_reachable'
        };
    }

    function getGeometryKey(geometry) {
        return JSON.stringify(geometry?.coordinates || []);
    }

    function normalizeRoutes(routes) {
        return routes
            .sort((a, b) => {
                if (a.distance_m !== b.distance_m) {
                    return a.distance_m - b.distance_m;
                }

                return a.duration_s - b.duration_s;
            })
            .filter((route, index, allRoutes) => {
                const key = getGeometryKey(route.geometry_polyline);
                return allRoutes.findIndex((candidate) => getGeometryKey(candidate.geometry_polyline) === key) === index;
            });
    }

    function getRouteCoordinateSamples(coordinates, maxSamples = 36) {
        if (!Array.isArray(coordinates) || coordinates.length === 0) {
            return [];
        }

        if (coordinates.length <= maxSamples) {
            return coordinates.map((coordinate, index) => ({
                coordinate,
                coordinate_index: index
            }));
        }

        const samples = [];
        const lastIndex = coordinates.length - 1;
        const step = lastIndex / (maxSamples - 1);

        for (let sampleIndex = 0; sampleIndex < maxSamples; sampleIndex += 1) {
            const coordinateIndex = Math.min(lastIndex, Math.round(sampleIndex * step));
            samples.push({
                coordinate: coordinates[coordinateIndex],
                coordinate_index: coordinateIndex
            });
        }

        return samples;
    }

    function getStationForCoordinate(lat, lon, stations) {
        let nearestStation = null;
        let nearestDistanceM = Number.POSITIVE_INFINITY;
        let primaryCoveringStation = null;
        let primaryCoveringDistanceM = Number.POSITIVE_INFINITY;
        let secondaryCoveringStation = null;
        let secondaryCoveringDistanceM = Number.POSITIVE_INFINITY;

        stations.forEach((station) => {
            const distanceM = haversineDistanceMeters(lat, lon, station.latitude, station.longitude);

            if (distanceM < nearestDistanceM) {
                nearestDistanceM = distanceM;
                nearestStation = station;
            }

            if (distanceM <= station.coverage_radius_m && distanceM < primaryCoveringDistanceM) {
                primaryCoveringDistanceM = distanceM;
                primaryCoveringStation = station;
            }

            if (distanceM <= station.secondary_coverage_radius_m && distanceM < secondaryCoveringDistanceM) {
                secondaryCoveringDistanceM = distanceM;
                secondaryCoveringStation = station;
            }
        });

        return primaryCoveringStation || secondaryCoveringStation || nearestStation;
    }

    function getAqiWeightMultiplier(aqiValue, cityAverageAqi) {
        if (!Number.isFinite(aqiValue) || !Number.isFinite(cityAverageAqi) || cityAverageAqi <= 0) {
            return 1;
        }

        return clamp(aqiValue / cityAverageAqi, MIN_POLLUTION_WEIGHT, MAX_POLLUTION_WEIGHT);
    }

    function scoreRouteWithPollution(route, aqiContext) {
        const stations = Array.isArray(aqiContext?.stations) ? aqiContext.stations : [];
        const samples = getRouteCoordinateSamples(route.geometry_polyline?.coordinates, LONG_ROUTE_SAMPLE_COUNT)
            .map(({ coordinate, coordinate_index }, sampleIndex) => {
                const [lon, lat] = coordinate;
                const station = getStationForCoordinate(lat, lon, stations);
                return {
                    sample_index: sampleIndex,
                    coordinate_index,
                    lat,
                    lon,
                    station
                };
            })
            .filter((sample) => sample.station && Number.isFinite(sample.station.aqi));

        if (!samples.length || !stations.length) {
            return {
                avg_aqi: null,
                pollution_weight_multiplier: 1,
                pollution_weighted_duration_s: route.duration_s,
                hotspot_group_count: 0,
                hotspot_peak_aqi: null
            };
        }

        const totalAqi = samples.reduce((sum, sample) => sum + sample.station.aqi, 0);
        const avgAqi = totalAqi / samples.length;
        const totalMultiplier = samples.reduce((sum, sample) => (
            sum + getAqiWeightMultiplier(sample.station.aqi, aqiContext.city_average_aqi)
        ), 0);
        const avgMultiplier = totalMultiplier / samples.length;
        const cityAverageAqi = Number(aqiContext.city_average_aqi);
        const hotspotSamples = Number.isFinite(cityAverageAqi)
            ? samples.filter((sample) => sample.station.aqi > cityAverageAqi)
            : [];
        const hotspotPeakAqi = hotspotSamples.length
            ? Math.max(...hotspotSamples.map((sample) => sample.station.aqi))
            : null;

        return {
            avg_aqi: Number(avgAqi.toFixed(2)),
            pollution_weight_multiplier: Number(avgMultiplier.toFixed(3)),
            pollution_weighted_duration_s: Math.round(route.duration_s * avgMultiplier),
            hotspot_group_count: hotspotSamples.length ? 1 : 0,
            hotspot_peak_aqi: hotspotPeakAqi
        };
    }

    function selectLowerPollutionRoute(candidateRoutes, optimalRoute) {
        if (!optimalRoute || !candidateRoutes.length) {
            return null;
        }

        return [...candidateRoutes].sort((a, b) => {
            if ((a.avg_aqi ?? Number.POSITIVE_INFINITY) !== (b.avg_aqi ?? Number.POSITIVE_INFINITY)) {
                return (a.avg_aqi ?? Number.POSITIVE_INFINITY) - (b.avg_aqi ?? Number.POSITIVE_INFINITY);
            }

            if (a.pollution_weighted_duration_s !== b.pollution_weighted_duration_s) {
                return a.pollution_weighted_duration_s - b.pollution_weighted_duration_s;
            }

            return a.duration_s - b.duration_s;
        })[0];
    }

    function normalizeChargerProfileKey(value) {
        const normalized = String(value || '')
            .trim()
            .toLowerCase()
            .replace(/[\s-]+/g, '_');

        if (CHARGER_PROFILES[normalized]) {
            return normalized;
        }

        return null;
    }

    function readStationPowerKw(station) {
        return toNumberOrNull(
            station?.charger_power_kw
            ?? station?.power_kw
            ?? station?.kw
            ?? station?.charging_power_kw
            ?? station?.chargerKw
        );
    }

    function buildRuntimeProfile(profileKey, stationProfile = {}) {
        const baseProfile = CHARGER_PROFILES[profileKey] || CHARGER_PROFILES.car_dc_60;
        const chargerPowerKw = readStationPowerKw(stationProfile);
        const slotCount = toNumberOrNull(stationProfile?.slot_count ?? stationProfile?.slots);

        return {
            ...baseProfile,
            charger_power_kw: chargerPowerKw ?? baseProfile.charger_power_kw,
            slot_count: slotCount ?? baseProfile.slot_count,
            slot_count_label: stationProfile?.slot_count_label || stationProfile?.slots_label || baseProfile.slot_count_label || null,
            current_type: stationProfile?.current_type || baseProfile.current_type,
            target_battery_pct: toNumberOrNull(stationProfile?.target_battery_pct) ?? baseProfile.target_battery_pct
        };
    }

    function inferChargerProfileKey(station, stationType) {
        const explicitProfile = normalizeChargerProfileKey(
            station?.charger_profile
            ?? station?.chargerProfile
            ?? station?.profile
        );
        if (explicitProfile) {
            return explicitProfile;
        }

        if (stationType === 'bike_charging') {
            return 'bike_ac';
        }

        if (stationType !== 'car_charging') {
            return null;
        }

        const searchable = [
            station?.charger_type,
            station?.chargerType,
            station?.connector_type,
            station?.connectorType,
            station?.current_type,
            station?.type,
            station?.name
        ].map((value) => String(value || '').toLowerCase()).join(' ');
        const powerKw = readStationPowerKw(station);

        if (searchable.includes('250') || powerKw >= 200) {
            return 'car_dc_250';
        }

        if (searchable.includes('60') || powerKw >= 50) {
            return 'car_dc_60';
        }

        if (searchable.includes('30') || powerKw >= 25) {
            return 'car_dc_30';
        }

        if (searchable.includes('ac') || searchable.includes('11') || (powerKw !== null && powerKw <= 15)) {
            return 'car_ac_11';
        }

        return 'car_dc_60';
    }

    function normalizeStationChargerProfiles(station, stationType) {
        if (stationType !== 'car_charging' || !Array.isArray(station?.charger_profiles)) {
            return [];
        }

        return station.charger_profiles
            .map((profile) => {
                const profileKey = inferChargerProfileKey(profile, stationType);
                return profileKey ? buildRuntimeProfile(profileKey, profile) : null;
            })
            .filter(Boolean)
            .sort((a, b) => {
                const powerA = toNumberOrNull(a.charger_power_kw) ?? 0;
                const powerB = toNumberOrNull(b.charger_power_kw) ?? 0;
                return powerB - powerA;
            });
    }

    function getStationChargerProfileKeys(station, stationType) {
        const keys = [];
        const addKey = (profileKey) => {
            if (!profileKey) {
                return;
            }
            if (!keys.includes(profileKey)) {
                keys.push(profileKey);
            }
        };

        if (stationType === 'car_charging' && Array.isArray(station?.charger_profiles)) {
            station.charger_profiles.forEach((profile) => {
                addKey(inferChargerProfileKey(profile, stationType));
            });
        }

        if (!keys.length) {
            addKey(inferChargerProfileKey(station, stationType));
        }

        return keys;
    }

    function isDc250OnlyStationForLimitedCar(station, stationType, options) {
        if (stationType !== 'car_charging') {
            return false;
        }

        if (options?.supports_dc_250kw === true) {
            return false;
        }

        const profileKeys = getStationChargerProfileKeys(station, stationType);
        if (!profileKeys.length) {
            return false;
        }

        return profileKeys.every((profileKey) => profileKey === 'car_dc_250');
    }

    function selectCompatibleProfile(profiles, options) {
        if (!profiles.length) {
            return null;
        }

        return profiles.find((profile) => {
            return profile.charger_profile !== 'car_dc_250' || options.supports_dc_250kw === true;
        }) || null;
    }

    function getEffectiveChargerProfile(station, options) {
        const stationType = normalizeStationType(station?.station_type || options.station_type);
        if (!isChargingStationType(stationType)) {
            return null;
        }

        const stationProfiles = normalizeStationChargerProfiles(station, stationType);
        const compatibleProfile = selectCompatibleProfile(stationProfiles, options);
        if (compatibleProfile) {
            return compatibleProfile;
        }

        const profileKey = inferChargerProfileKey(station, stationType);
        if (profileKey === 'car_dc_250' && options.supports_dc_250kw !== true) {
            return CHARGER_PROFILES.car_dc_60;
        }

        return buildRuntimeProfile(profileKey, station);
    }

    function estimateChargingMinutes(arrivalBatteryPct, profile, options = {}) {
        if (!profile) {
            return null;
        }

        const arrivalPct = clamp(Number(arrivalBatteryPct) || 0, 0, 100);
        const targetPct = clamp(Number(profile.target_battery_pct) || 100, 0, 100);
        if (arrivalPct >= targetPct) {
            return 0;
        }

        const modelMinutes = getVinfastChargingMinutesForProfile(profile.charger_profile, options);
        if (Number.isFinite(modelMinutes)) {
            return estimateChargingMinutesFromTenToEighty(arrivalPct, targetPct, modelMinutes);
        }

        if (Number.isFinite(profile.fixed_minutes)) {
            const isDcProfile = String(profile.charger_profile || '').startsWith('car_dc_');
            if (isDcProfile) {
                return estimateChargingMinutesFromTenToEighty(arrivalPct, targetPct, profile.fixed_minutes);
            }

            return Math.ceil(profile.fixed_minutes);
        }

        if (Number.isFinite(profile.full_charge_minutes)) {
            return Math.ceil(profile.full_charge_minutes * (targetPct - arrivalPct) / 100);
        }

        return null;
    }

    function normalizeBatteryStation(station, stationType = DEFAULT_STATION_TYPE, options = {}) {
        const latitude = toNumberOrNull(station?.latitude);
        const longitude = toNumberOrNull(station?.longitude);
        if (latitude === null || longitude === null) {
            return null;
        }

        if (station?.has_coordinates === false || station?.coordinate_status === 'invalid') {
            return null;
        }

        const sourceHasAvailabilityFlag = Object.prototype.hasOwnProperty.call(station || {}, 'is_available_for_use');
        const statusCode = toNumberOrNull(station.status_code);
        const sourceAllowsUse = sourceHasAvailabilityFlag
            ? station.is_available_for_use === true
            : statusCode === 1 || statusCode === 2 || station.status_label === 'Active' || station.status_label === 'Busy';

        if (!sourceAllowsUse) {
            return null;
        }

        const normalizedStationType = normalizeStationType(stationType);
        const isLimitedCarDc250Station = isDc250OnlyStationForLimitedCar(station, normalizedStationType, options);
        const hasExplicitCapability = Array.isArray(station?.charger_profiles)
            || station?.charger_profile
            || readStationPowerKw(station) !== null
            || station?.capability_source === 'google_mymaps_kml';
        const profile = getEffectiveChargerProfile(
            { ...station, station_type: normalizedStationType },
            { ...options, station_type: normalizedStationType }
        );
        const isAssumedCarDc60Capability = normalizedStationType === 'car_charging'
            && profile?.charger_profile === 'car_dc_60'
            && (
                station?.capability_source === 'category_default'
                || (!station?.capability_source && !hasExplicitCapability)
            );

        return {
            id: station.id ?? null,
            name: station.name || (normalizedStationType === 'battery_swap' ? 'Battery swap station' : 'Charging station'),
            address: station.address || null,
            latitude,
            longitude,
            station_type: normalizedStationType,
            charger_profile: profile?.charger_profile || null,
            charger_power_kw: profile?.charger_power_kw ?? null,
            slot_count: profile?.slot_count ?? null,
            slot_count_label: profile?.slot_count_label || null,
            target_battery_pct: profile?.target_battery_pct ?? null,
            current_type: profile?.current_type || null,
            capability_source: station?.capability_source || (isAssumedCarDc60Capability ? 'category_default' : null),
            capability_match: station?.capability_match || null,
            charger_capability_is_assumed: isAssumedCarDc60Capability,
            charger_capability_warning: isAssumedCarDc60Capability ? ASSUMED_CAR_DC60_WARNING : null,
            is_dc250_only_compatible_penalty: isLimitedCarDc250Station ? 1 : 0,
            status_code: statusCode,
            status_label: station.status_label || null,
            is_available_for_use: true
        };
    }

    function projectPointToMeters(point, origin) {
        const latitudeRadians = origin.lat * Math.PI / 180;
        return {
            x: (point.lon - origin.lon) * 111320 * Math.cos(latitudeRadians),
            y: (point.lat - origin.lat) * 111320
        };
    }

    function distancePointToSegmentMeters(point, segmentStart, segmentEnd) {
        const p = projectPointToMeters(point, segmentStart);
        const b = projectPointToMeters(segmentEnd, segmentStart);
        const lengthSquared = b.x ** 2 + b.y ** 2;

        if (lengthSquared === 0) {
            return Math.sqrt(p.x ** 2 + p.y ** 2);
        }

        const t = clamp((p.x * b.x + p.y * b.y) / lengthSquared, 0, 1);
        return Math.sqrt((p.x - b.x * t) ** 2 + (p.y - b.y * t) ** 2);
    }

    function selectBatterySwapStop(context) {
        const {
            startPoint,
            endPoint,
            options,
            stations
        } = context;
        const stationType = normalizeStationType(options.station_type);
        const usableStations = (Array.isArray(stations) ? stations : [])
            .map((station) => normalizeBatteryStation(station, stationType, options))
            .filter(Boolean);

        const currentToDestinationM = estimateTravelDistanceMeters(startPoint, endPoint);
        const candidates = usableStations.map((station) => {
            const stationPoint = { lat: station.latitude, lon: station.longitude };
            const currentToStationM = estimateTravelDistanceMeters(startPoint, stationPoint);
            const stationToDestinationM = estimateTravelDistanceMeters(stationPoint, endPoint);
            const legEstimate = estimateBatteryForDistance(
                currentToStationM,
                options.battery_pct,
                options.nominal_range_km
            );

            if (!legEstimate.is_reachable) {
                return null;
            }

            const progressM = currentToDestinationM - stationToDestinationM;
            if (progressM < MIN_FORWARD_PROGRESS_M) {
                return null;
            }

            const corridorDistanceM = distancePointToSegmentMeters(stationPoint, startPoint, endPoint);
            if (corridorDistanceM > DEFAULT_CORRIDOR_BUFFER_M) {
                return null;
            }

            return {
                station,
                station_point: stationPoint,
                leg_distance_m: Math.round(currentToStationM),
                station_to_destination_m: Math.round(stationToDestinationM),
                progress_m: Math.round(progressM),
                detour_distance_m: Math.round(currentToStationM + stationToDestinationM - currentToDestinationM),
                corridor_distance_m: Math.round(corridorDistanceM),
                arrival_battery_pct: legEstimate.arrival_battery_pct,
                battery_used_pct: legEstimate.battery_used_pct
            };
        }).filter(Boolean);

        return candidates.sort((a, b) => {
            if (a.station.is_dc250_only_compatible_penalty !== b.station.is_dc250_only_compatible_penalty) {
                return a.station.is_dc250_only_compatible_penalty - b.station.is_dc250_only_compatible_penalty;
            }

            if (a.station_to_destination_m !== b.station_to_destination_m) {
                return a.station_to_destination_m - b.station_to_destination_m;
            }

            if (a.detour_distance_m !== b.detour_distance_m) {
                return a.detour_distance_m - b.detour_distance_m;
            }

            return b.arrival_battery_pct - a.arrival_battery_pct;
        })[0] || null;
    }

    function planBatterySwapStops(context) {
        const stationType = normalizeStationType(context.options.station_type);
        const isChargingVehicle = isChargingStationType(stationType);
        const directEstimate = estimateBatteryForDistance(
            context.directDistanceM || estimateTravelDistanceMeters(context.startPoint, context.endPoint),
            context.options.battery_pct,
            context.options.nominal_range_km
        );

        if (directEstimate.is_reachable && !directEstimate.is_danger_low) {
            return {
                feasibility_state: 'directly_reachable',
                warning: null,
                charging_stops: [],
                requires_charging_stop: false,
                requires_multiple_stops: false,
                direct_arrival_battery_pct: directEstimate.arrival_battery_pct,
                starting_battery_pct: context.options.battery_pct,
                nominal_range_km: context.options.nominal_range_km,
                usable_range_km: context.options.usable_range_km,
                danger_threshold_pct: DANGER_THRESHOLD_PCT,
                station_type: stationType,
                vehicle_class: context.options.vehicle_class
            };
        }

        if (directEstimate.is_reachable) {
            return {
                feasibility_state: 'direct_reachable_low_arrival',
                warning: 'Trip is reachable, but arrival battery is below the configured danger threshold.',
                charging_stops: [],
                requires_charging_stop: false,
                requires_multiple_stops: false,
                direct_arrival_battery_pct: directEstimate.arrival_battery_pct,
                starting_battery_pct: context.options.battery_pct,
                nominal_range_km: context.options.nominal_range_km,
                usable_range_km: context.options.usable_range_km,
                danger_threshold_pct: DANGER_THRESHOLD_PCT,
                station_type: stationType,
                vehicle_class: context.options.vehicle_class
            };
        }

        const selected = selectBatterySwapStop(context);
        if (!selected) {
            return {
                feasibility_state: 'no_reachable_station',
                warning: isChargingVehicle
                    ? 'No reachable forward charging stop was found for this trip.'
                    : 'No reachable forward battery-swap stop was found for this trip.',
                charging_stops: [],
                requires_charging_stop: true,
                requires_multiple_stops: false,
                direct_arrival_battery_pct: directEstimate.arrival_battery_pct,
                starting_battery_pct: context.options.battery_pct,
                nominal_range_km: context.options.nominal_range_km,
                usable_range_km: context.options.usable_range_km,
                danger_threshold_pct: DANGER_THRESHOLD_PCT,
                station_type: stationType,
                vehicle_class: context.options.vehicle_class
            };
        }

        const profile = getEffectiveChargerProfile(selected.station, context.options);
        const estimatedChargingMinutes = isChargingVehicle
            ? estimateChargingMinutes(selected.arrival_battery_pct, profile, context.options)
            : null;
        const targetBatteryPct = isChargingVehicle
            ? profile?.target_battery_pct ?? FULL_SWAP_BATTERY_PCT
            : FULL_SWAP_BATTERY_PCT;
        const stop = {
            ...selected.station,
            leg_distance_m: selected.leg_distance_m,
            station_to_destination_m: selected.station_to_destination_m,
            progress_m: selected.progress_m,
            detour_distance_m: selected.detour_distance_m,
            corridor_distance_m: selected.corridor_distance_m,
            arrival_battery_pct: selected.arrival_battery_pct,
            battery_used_pct: selected.battery_used_pct,
            departure_battery_pct: targetBatteryPct
        };

        if (isChargingVehicle) {
            stop.estimated_charging_minutes = estimatedChargingMinutes;
            stop.charger_profile = profile?.charger_profile || selected.station.charger_profile || null;
            stop.charger_power_kw = profile?.charger_power_kw ?? selected.station.charger_power_kw ?? null;
            stop.slot_count = profile?.slot_count ?? selected.station.slot_count ?? null;
            stop.slot_count_label = profile?.slot_count_label || selected.station.slot_count_label || null;
            stop.target_battery_pct = targetBatteryPct;
            stop.current_type = profile?.current_type || selected.station.current_type || null;
            stop.capability_source = selected.station.capability_source || null;
            stop.capability_match = selected.station.capability_match || null;
            stop.charger_capability_is_assumed = selected.station.charger_capability_is_assumed === true;
            stop.charger_capability_warning = selected.station.charger_capability_warning || null;
        }

        return {
            feasibility_state: isChargingVehicle ? 'charging_detour_available' : 'swap_detour_available',
            warning: null,
            charging_stops: [stop],
            requires_charging_stop: true,
            requires_multiple_stops: false,
            direct_arrival_battery_pct: directEstimate.arrival_battery_pct,
            starting_battery_pct: context.options.battery_pct,
            nominal_range_km: context.options.nominal_range_km,
            usable_range_km: context.options.usable_range_km,
            danger_threshold_pct: DANGER_THRESHOLD_PCT,
            station_type: stationType,
            vehicle_class: context.options.vehicle_class
        };
    }

    function buildDirectRouteBatteryMetadata(route, options) {
        const estimate = estimateBatteryForDistance(route.distance_m, options.battery_pct, options.nominal_range_km);
        return {
            starting_battery_pct: options.battery_pct,
            nominal_range_km: options.nominal_range_km,
            usable_range_km: options.usable_range_km,
            vehicle_class: options.vehicle_class,
            station_type: options.station_type,
            battery_used_pct: estimate.battery_used_pct,
            arrival_battery_pct: estimate.arrival_battery_pct,
            is_battery_reachable: estimate.is_reachable,
            battery_warning: estimate.is_danger_low
                ? 'Arrival battery is below the configured danger threshold.'
                : null
        };
    }

    function buildSwapRouteBatteryMetadata(route, chargingStops, options) {
        const finalLegStartBattery = chargingStops.length ? FULL_SWAP_BATTERY_PCT : options.battery_pct;
        const estimate = estimateBatteryForDistance(route.distance_m, finalLegStartBattery, options.nominal_range_km);

        return {
            starting_battery_pct: options.battery_pct,
            nominal_range_km: options.nominal_range_km,
            usable_range_km: options.usable_range_km,
            vehicle_class: options.vehicle_class,
            station_type: options.station_type,
            battery_used_pct: estimate.battery_used_pct,
            arrival_battery_pct: estimate.arrival_battery_pct,
            is_battery_reachable: true,
            charging_stops: chargingStops,
            battery_warning: null
        };
    }

    function buildChargingRouteBatteryMetadata(route, chargingStops, options) {
        const chargingDurationS = chargingStops.reduce((sum, stop) => {
            const minutes = Number(stop.estimated_charging_minutes);
            return sum + (Number.isFinite(minutes) ? minutes * 60 : 0);
        }, 0);
        const chargingWarnings = chargingStops
            .map((stop) => stop.charger_capability_warning)
            .filter((warning, index, warnings) => typeof warning === 'string' && warning && warnings.indexOf(warning) === index);
        const lastStop = chargingStops[chargingStops.length - 1] || null;
        const finalLegStartBattery = Number.isFinite(Number(lastStop?.departure_battery_pct))
            ? Number(lastStop.departure_battery_pct)
            : options.battery_pct;
        const estimate = estimateBatteryForDistance(route.distance_m, finalLegStartBattery, options.nominal_range_km);

        return {
            starting_battery_pct: options.battery_pct,
            nominal_range_km: options.nominal_range_km,
            usable_range_km: options.usable_range_km,
            vehicle_class: options.vehicle_class,
            station_type: options.station_type,
            battery_used_pct: estimate.battery_used_pct,
            arrival_battery_pct: estimate.arrival_battery_pct,
            is_battery_reachable: true,
            charging_stops: chargingStops,
            charging_warnings: chargingWarnings,
            battery_warning: null,
            travel_duration_s: Math.round(route.duration_s),
            charging_duration_s: Math.round(chargingDurationS),
            total_duration_s: Math.round(route.duration_s + chargingDurationS)
        };
    }

    function getDataStore() {
        return win.greenRouteDataStore || null;
    }

    async function loadAqiContext(options = {}) {
        const store = getDataStore();
        if (!store?.loadDatasetWithRefresh) {
            throw new Error('Browser data store is unavailable.');
        }

        const record = await store.loadDatasetWithRefresh({
            regionId: 'hcmc',
            datasetType: 'aqi.zones',
            source: 'server_snapshot',
            refreshUrl: '/api/aqi/zones',
            ttlMs: 30 * 60 * 1000,
            forceRefresh: options.forceRefresh === true
        });

        return record?.payload || { stations: [] };
    }

    async function loadChargingRouteStations(stationType = DEFAULT_STATION_TYPE, options = {}) {
        const store = getDataStore();
        if (!store?.loadDatasetWithRefresh) {
            throw new Error('Browser data store is unavailable.');
        }

        const source = STATION_TYPE_SOURCES[normalizeStationType(stationType)] || STATION_TYPE_SOURCES.battery_swap;
        const record = await store.loadDatasetWithRefresh({
            regionId: 'hcmc',
            datasetType: source.datasetType,
            source: 'server_snapshot',
            refreshUrl: source.refreshUrl,
            ttlMs: 30 * 60 * 1000,
            forceRefresh: options.forceRefresh === true
        });
        const payload = record?.payload || {};
        return Array.isArray(payload?.stations) ? payload.stations : Array.isArray(payload) ? payload : [];
    }

    async function loadBatterySwapStations(options = {}) {
        return loadChargingRouteStations('battery_swap', options);
    }

    async function planRouteWithLocalData(startPoint, endPoint, routeOptions = {}) {
        const batteryOptions = parseBatteryRouteOptions(routeOptions);
        const isChargingVehicle = isChargingStationType(batteryOptions.station_type);
        const [aqiContext, routeStations, osrmData] = await Promise.all([
            loadAqiContext(routeOptions),
            loadChargingRouteStations(batteryOptions.station_type, routeOptions),
            fetchOsrmRoute([startPoint, endPoint], { alternatives: true })
        ]);
        const osrmRoutes = normalizeRoutes(
            osrmData.routes.map((route, index) => getRouteSummary(route, index))
        ).map((route) => ({
            ...route,
            ...scoreRouteWithPollution(route, aqiContext),
            source: 'osrm'
        }));
        const optimalRoute = osrmRoutes[0] || null;
        const alternativeRoute = osrmRoutes.find((route) => route.id !== optimalRoute?.id) || null;
        const lowerPollutionRoute = selectLowerPollutionRoute(osrmRoutes, optimalRoute);
        const batteryPlan = planBatterySwapStops({
            startPoint,
            endPoint,
            directDistanceM: optimalRoute?.distance_m,
            options: batteryOptions,
            stations: routeStations
        });
        let batteryDetourRoute = null;
        let batteryDetourError = null;

        if (batteryPlan.charging_stops.length > 0) {
            try {
                const batteryWaypoints = batteryPlan.charging_stops.map((stop) => ({
                    lat: stop.latitude,
                    lon: stop.longitude
                }));
                const batteryRouteData = await fetchOsrmRoute(
                    [startPoint, ...batteryWaypoints, endPoint],
                    { alternatives: false }
                );
                const rawBatteryRoute = batteryRouteData.routes && batteryRouteData.routes[0];

                if (rawBatteryRoute) {
                    const detourLabel = isChargingVehicle ? 'charging_stop' : 'battery_swap';
                    const detourSource = isChargingVehicle ? 'charging_stop_detour' : 'battery_swap_detour';
                    const detourId = isChargingVehicle ? 'route-charging-stop' : 'route-battery-swap';
                    const batteryRouteSummary = {
                        ...getRouteSummary(rawBatteryRoute, osrmRoutes.length + 1),
                        id: detourId
                    };
                    const batteryRouteMetadata = isChargingVehicle
                        ? buildChargingRouteBatteryMetadata(
                            batteryRouteSummary,
                            batteryPlan.charging_stops,
                            batteryOptions
                        )
                        : buildSwapRouteBatteryMetadata(
                            batteryRouteSummary,
                            batteryPlan.charging_stops,
                            batteryOptions
                        );

                    batteryDetourRoute = {
                        ...batteryRouteSummary,
                        ...scoreRouteWithPollution(batteryRouteSummary, aqiContext),
                        ...batteryRouteMetadata,
                        label: detourLabel,
                        source: detourSource,
                        feasibility_state: batteryPlan.feasibility_state
                    };
                }
            } catch (error) {
                batteryDetourError = error.message || (isChargingVehicle
                    ? 'Charging-stop route calculation failed'
                    : 'Battery-swap route calculation failed');
            }
        }

        const routes = [];
        const buildDirectRoute = (route, label) => ({
            ...route,
            ...buildDirectRouteBatteryMetadata(route, batteryOptions),
            label,
            feasibility_state: batteryPlan.feasibility_state
        });

        if (optimalRoute) {
            routes.push(buildDirectRoute(optimalRoute, 'optimal'));
        }

        if (alternativeRoute) {
            routes.push(buildDirectRoute(alternativeRoute, 'alternative'));
        }

        let lowerPollutionRouteId = null;
        let lowerPollutionNote = null;
        if (lowerPollutionRoute) {
            lowerPollutionRouteId = lowerPollutionRoute.id;
            lowerPollutionNote = lowerPollutionRoute.id === optimalRoute?.id
                ? 'Lowest-pollution route overlaps the optimal route.'
                : lowerPollutionRoute.id === alternativeRoute?.id
                    ? 'Lowest-pollution route overlaps the alternative route.'
                    : null;

            if (!lowerPollutionNote) {
                routes.push(buildDirectRoute(lowerPollutionRoute, 'lower_pollution'));
            }
        }

        if (batteryDetourRoute) {
            routes.push(batteryDetourRoute);
        }

        if (!routes.length) {
            throw new Error('No valid route candidates returned');
        }

        return {
            feasibility: batteryPlan.feasibility_state,
            routes,
            routing_info: {
                alternative_source: 'osrm_browser',
                has_alternative: Boolean(alternativeRoute),
                note: alternativeRoute
                    ? null
                    : 'OSRM did not return a distinct alternative route for this trip.',
                warning: batteryPlan.warning || batteryDetourRoute?.battery_warning || null,
                city_average_aqi: aqiContext.city_average_aqi,
                station_count: aqiContext.station_count,
                lower_pollution_route_id: lowerPollutionRouteId,
                lower_pollution_note: lowerPollutionNote,
                generated_low_pollution_candidates: 0,
                charging_stops: batteryDetourRoute?.charging_stops || batteryPlan.charging_stops,
                battery: {
                    starting_battery_pct: batteryPlan.starting_battery_pct,
                    nominal_range_km: batteryPlan.nominal_range_km,
                    usable_range_km: batteryPlan.usable_range_km,
                    danger_threshold_pct: batteryPlan.danger_threshold_pct,
                    vehicle_brand: batteryOptions.vehicle_brand,
                    vehicle_model: batteryOptions.vehicle_model,
                    feasibility_state: batteryPlan.feasibility_state,
                    direct_arrival_battery_pct: batteryPlan.direct_arrival_battery_pct,
                    requires_charging_stop: batteryPlan.requires_charging_stop,
                    requires_multiple_stops: batteryPlan.requires_multiple_stops,
                    station_type: batteryPlan.station_type,
                    vehicle_class: batteryPlan.vehicle_class,
                    supports_dc_250kw: batteryOptions.supports_dc_250kw,
                    detour_route_id: batteryDetourRoute?.id || null,
                    detour_error: batteryDetourError
                },
                station_refresh: {
                    status: 'browser_local',
                    error: null,
                    counts: null
                }
            }
        };
    }

    const api = {
        planRouteWithLocalData,
        parseBatteryRouteOptions,
        scoreRouteWithPollution,
        loadBatterySwapStations,
        loadChargingRouteStations
    };

    root.greenRouteClientPlanner = api;
    if (win && win !== root) {
        win.greenRouteClientPlanner = api;
    }

    if (root.module && root.module.exports) {
        root.module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
