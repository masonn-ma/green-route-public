// routes.js - Route Planning and Display

const routeState = {
    routes: [],
    routeLayers: [],
    routingInfo: null,
    selectedRouteId: null,
    startMarker: null,
    destinationMarker: null,
    aqiSnapshotAt: 0,
    chargingMarkers: []
};

const AQI_STALE_ROUTE_NOTE = 'AQI map updated after this route was planned. Re-plan to refresh route AQI comparison.';

// Color scheme for different route types
const routeColors = {
    optimal: '#2ecc71',           // Green - best overall route
    alternative: '#3498db',        // Blue - alternative route
    lower_pollution: '#f39c12',    // Orange - best for air quality
    battery_swap: '#8e44ad',       // Purple - battery-swap detour route
    charging_stop: '#d35400',      // Orange-red - charging detour route
    default: '#95a5a6'             // Gray - fallback
};

// Get API base URL (matches index-leaflet.html pattern)
function getApiBaseUrl() {
    if (typeof window.greenRouteApiBaseUrl === 'string') {
        return window.greenRouteApiBaseUrl;
    }
    return '';
}

function buildApiUrl(path) {
    return `${getApiBaseUrl()}${path}`;
}

async function fetchJson(path) {
    const response = await fetch(buildApiUrl(path));
    const responseText = await response.text();
    try {
        const data = JSON.parse(responseText);
        if (!response.ok) {
            throw new Error(data.error || `Request failed with status ${response.status}`);
        }
        return data;
    } catch (parseError) {
        if (!response.ok) {
            throw new Error(`Route service returned status ${response.status}.`);
        }
        throw new Error('Route service returned a non-JSON response.');
    }
}

async function fetchRoutePlan(startCoords, endCoords, params) {
    const planner = typeof window !== 'undefined' ? window.greenRouteClientPlanner : null;
    if (planner?.planRouteWithLocalData) {
        return planner.planRouteWithLocalData(startCoords, endCoords, {
            battery_pct: Number(params.get('battery_pct')),
            nominal_range_km: Number(params.get('nominal_range_km')),
            station_type: params.get('station_type'),
            vehicle_class: params.get('vehicle_class'),
            supports_dc_250kw: params.get('supports_dc_250kw'),
            vehicle_brand: params.get('vehicle_brand') || null,
            vehicle_model: params.get('vehicle_model') || null
        });
    }

    throw new Error('Browser-local route planner is unavailable.');
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatBatteryPct(value) {
    const number = Number(value);
    return Number.isFinite(number) ? `${number.toFixed(1)}%` : 'N/A';
}

function formatDurationRoundedUp(seconds) {
    const totalMinutes = Math.ceil(Math.max(0, Number(seconds) || 0) / 60);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (hours > 0 && minutes > 0) {
        return `${hours}h ${String(minutes).padStart(2, '0')}m`;
    }

    if (hours > 0) {
        return `${hours}h`;
    }

    return `${minutes}m`;
}

function toBooleanParam(value) {
    if (value === true) return 'true';
    const normalized = String(value ?? '').trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes' ? 'true' : 'false';
}

function formatFeasibilityState(value) {
    const labels = {
        directly_reachable: 'Directly reachable',
        direct_reachable_low_arrival: 'Reachable with low arrival battery',
        swap_detour_available: 'Battery-swap stop required',
        charging_detour_available: 'Charging stop required',
        multi_stop_swap_detour_available: 'Multiple battery-swap stops required',
        no_reachable_station: 'No reachable energy-stop chain'
    };

    return labels[value] || value || 'Unknown';
}

function getRouteTypeLabel(label) {
    if (label === 'lower_pollution') {
        return 'Lower Pollution';
    }

    if (label === 'optimal') {
        return 'Optimal';
    }

    if (label === 'alternative') {
        return 'Alternative';
    }

    if (label === 'battery_swap') {
        return 'Battery Swap';
    }

    if (label === 'charging_stop') {
        return 'Charging Stop';
    }

    return label || 'Route';
}

function getBatteryWarningText(routingInfo) {
    if (!routingInfo) return null;

    if (typeof routingInfo.warning === 'string' && routingInfo.warning) {
        return routingInfo.warning;
    }

    const feasibilityState = routingInfo.battery?.feasibility_state;
    if (feasibilityState === 'no_reachable_station') {
        const stationType = routingInfo.battery?.station_type;
        return stationType === 'battery_swap'
            ? 'No reachable forward battery-swap chain was found for this trip.'
            : 'No reachable forward charging-stop chain was found for this trip.';
    }

    return null;
}

// Get route style based on type
function getRouteStyle(route, isSelected = false) {
    const color = routeColors[route.label] || routeColors.default;
    return {
        color: color,
        weight: isSelected ? 6 : 4,
        opacity: isSelected ? 1 : 0.7,
        lineCap: 'round',
        lineJoin: 'round'
    };
}

function clearChargingMarkers() {
    routeState.chargingMarkers.forEach(marker => map.removeLayer(marker));
    routeState.chargingMarkers = [];
}

function renderChargingMarkersForRoute(route) {
    clearChargingMarkers();

    const stops = getChargingStopsForRoute(route);
    if (!stops.length) return;

    const icon = L.divIcon({
        className: '',
        html: `<div style="
            background: rgba(255,255,255,0.96);
            border: 2.5px solid #8e44ad;
            border-radius: 50%;
            width: 34px;
            height: 34px;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 17px;
            box-shadow: 0 4px 14px rgba(142,68,173,0.35);
            cursor: pointer;
        ">⚡</div>`,
        iconSize: [34, 34],
        iconAnchor: [17, 17]
    });

    stops.forEach((stop, index) => {
        const lat = Number(stop.latitude ?? stop.lat);
        const lon = Number(stop.longitude ?? stop.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

        const arrival = Number.isFinite(Number(stop.arrival_battery_pct))
            ? `${Number(stop.arrival_battery_pct).toFixed(1)}%` : 'N/A';
        const departure = Number.isFinite(Number(stop.departure_battery_pct))
            ? `${Number(stop.departure_battery_pct).toFixed(1)}%` : 'N/A';
        const estimatedChargingMinutes = Number(stop.estimated_charging_minutes);
        const chargingLine = Number.isFinite(estimatedChargingMinutes)
            ? `<br><span style="color:#5a6175;">Charge: ${formatDurationRoundedUp(estimatedChargingMinutes * 60)} to ${formatBatteryPct(stop.target_battery_pct)}</span>`
            : '';
        const chargerLabel = stop.charger_profile
            ? `<br><span style="color:#5a6175;">Profile: ${escapeHtml(stop.charger_profile)}</span>`
            : '';
        const capabilityWarning = stop.charger_capability_warning
            ? `<br><span style="color:#9a5b00;">${escapeHtml(stop.charger_capability_warning)}</span>`
            : '';
        const fallbackName = route.label === 'battery_swap' ? 'Battery swap station' : 'Charging station';

        const marker = L.marker([lat, lon], { icon })
            .bindPopup(`
                <div style="font-size:13px; min-width:160px;">
                    <strong>⚡ Stop ${index + 1}</strong><br>
                    ${escapeHtml(stop.name || fallbackName)}<br>
                    <span style="color:#5a6175;">Arrive: ${arrival} → Depart: ${departure}</span>
                    ${chargingLine}
                    ${chargerLabel}
                    ${capabilityWarning}
                </div>
            `)
            .addTo(map);

        routeState.chargingMarkers.push(marker);
    });
}

// Clear all routes from map
function clearRoutes() {
    clearChargingMarkers();

    routeState.routeLayers.forEach(layer => {
        map.removeLayer(layer);
    });
    routeState.routeLayers = [];
    routeState.routes = [];
    routeState.routingInfo = null;
    routeState.selectedRouteId = null;
    routeState.aqiSnapshotAt = 0;

    if (routeState.startMarker) {
        map.removeLayer(routeState.startMarker);
        routeState.startMarker = null;
    }

    if (routeState.destinationMarker) {
        map.removeLayer(routeState.destinationMarker);
        routeState.destinationMarker = null;
    }

    const directionRouteInfo = document.getElementById('direction-route-info');
    if (directionRouteInfo) directionRouteInfo.innerHTML = '';
}

function getDesktopAqiApi() {
    if (typeof window !== 'undefined' && window.greenRouteAqiDesktop) {
        return window.greenRouteAqiDesktop;
    }

    return null;
}

function isDesktopAqiSnapshotFresh(snapshot) {
    const fetchedAt = Number(snapshot?.fetchedAt);
    if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) {
        return false;
    }

    const refreshControl = typeof window !== 'undefined' ? window.greenRouteAqiRefresh : null;
    if (refreshControl?.isAqiZoneCacheFresh) {
        return refreshControl.isAqiZoneCacheFresh({
            fetchedAt,
            data: snapshot?.data || {}
        });
    }

    const ttlMs = Number(refreshControl?.AQI_ZONE_CACHE_TTL_MS);
    return Number.isFinite(ttlMs)
        ? Date.now() - fetchedAt <= ttlMs
        : Date.now() - fetchedAt <= (30 * 60 * 1000);
}

function getRouteInfoNotes() {
    const notes = [];

    if (routeState.routingInfo && typeof routeState.routingInfo.note === 'string' && routeState.routingInfo.note) {
        notes.push(routeState.routingInfo.note);
    }

    if (routeState.routingInfo && typeof routeState.routingInfo.lower_pollution_note === 'string' && routeState.routingInfo.lower_pollution_note) {
        notes.push(routeState.routingInfo.lower_pollution_note);
    }

    const batteryWarning = getBatteryWarningText(routeState.routingInfo);
    if (batteryWarning) {
        notes.push(batteryWarning);
    }

    if (routeState.routingInfo && Number.isFinite(routeState.routingInfo.city_average_aqi)) {
        notes.push(`City average AQI: ${routeState.routingInfo.city_average_aqi.toFixed(1)}`);
    }

    if (getDesktopAqiApi()?.hasNewerDataThan(routeState.aqiSnapshotAt)) {
        notes.push(AQI_STALE_ROUTE_NOTE);
    }

    return notes;
}

function getChargingStopsForRoute(route) {
    if (Array.isArray(route?.charging_stops) && route.charging_stops.length) {
        return route.charging_stops;
    }

    if (
        Array.isArray(routeState.routingInfo?.charging_stops)
        && (route.label === 'battery_swap' || route.label === 'charging_stop')
    ) {
        return routeState.routingInfo.charging_stops;
    }

    return [];
}

function getRouteBatteryMarkup(route) {
    const batteryInfo = routeState.routingInfo?.battery || null;
    const feasibilityState = route.feasibility_state || batteryInfo?.feasibility_state;
    const stops = getChargingStopsForRoute(route);
    const isChargingRoute = route.label === 'charging_stop';
    const warningMarkup = route.battery_warning
        ? `<div class="search-result-meta">${escapeHtml(route.battery_warning)}</div>`
        : '';
    const stopMarkup = stops.length
        ? `
            <div class="search-result-title">
                ${isChargingRoute ? 'Charging stops' : 'Battery-swap stops'}: <strong>${stops.length}</strong>
            </div>
            ${stops.map((stop, index) => `
                <div class="search-result-meta">
                    ${index + 1}. ${escapeHtml(stop.name || (isChargingRoute ? 'Charging station' : 'Battery swap station'))}
                    ${Number.isFinite(Number(stop.arrival_battery_pct))
                        ? ` arrival ${formatBatteryPct(stop.arrival_battery_pct)}`
                        : ''}
                    ${Number.isFinite(Number(stop.departure_battery_pct))
                        ? `, depart ${formatBatteryPct(stop.departure_battery_pct)}`
                        : ''}
                    ${Number.isFinite(Number(stop.estimated_charging_minutes))
                        ? `, charge ${formatDurationRoundedUp(Number(stop.estimated_charging_minutes) * 60)}`
                        : ''}
                    ${stop.charger_profile
                        ? `, ${escapeHtml(stop.charger_profile)}`
                        : ''}
                    ${Number.isFinite(Number(stop.slot_count))
                        ? `, slots ${Number(stop.slot_count)}`
                        : stop.slot_count_label
                            ? `, slots ${escapeHtml(stop.slot_count_label)}`
                            : ''}
                    ${Number.isFinite(Number(stop.target_battery_pct))
                        ? `, target ${formatBatteryPct(stop.target_battery_pct)}`
                        : ''}
                </div>
                ${stop.charger_capability_warning
                    ? `<div class="search-result-meta">${escapeHtml(stop.charger_capability_warning)}</div>`
                    : ''}
            `).join('')}
        `
        : '';

    return `
        <div class="search-result-title">
            Feasibility: <strong>${escapeHtml(formatFeasibilityState(feasibilityState))}</strong>
        </div>
        <div class="search-result-title">
            Arrival battery: <strong>${formatBatteryPct(route.arrival_battery_pct ?? batteryInfo?.direct_arrival_battery_pct)}</strong>
        </div>
        ${warningMarkup}
        ${stopMarkup}
    `;
}

// Select a specific route
function selectRoute(routeId) {
    routeState.selectedRouteId = routeId;

    let selectedRoute = null;

    routeState.routeLayers.forEach((layer) => {
        const layerRouteId = layer.__routeId;
        const route = routeState.routes.find((r) => r.id === layerRouteId);
        if (!route) return;

        const isSelected = route.id === routeId;
        layer.setStyle(getRouteStyle(route, isSelected));
        if (isSelected) {
            layer.bringToFront();
            selectedRoute = route;
        }
    });

    if (selectedRoute) {
        renderChargingMarkersForRoute(selectedRoute);
    }

    displayRouteInfo(routeId);
}

// Display route information in UI
function displayRouteInfo(routeId) {
    const route = routeState.routes.find(r => r.id === routeId);
    if (!route) return;

    const info = document.getElementById('search-info');
    const directionRouteInfo = document.getElementById('direction-route-info');
    if (!info && !directionRouteInfo) return;

    const distanceKm = (route.distance_m / 1000).toFixed(1);
    const hasChargingBreakdown = Number.isFinite(Number(route.travel_duration_s))
        && Number.isFinite(Number(route.charging_duration_s))
        && Number.isFinite(Number(route.total_duration_s));
    const durationMarkup = hasChargingBreakdown
        ? `
                <div class="search-result-title">
                    ⏱️ Travel time: <strong>${formatDurationRoundedUp(route.travel_duration_s)}</strong>
                </div>
                <div class="search-result-title">
                    ⚡ Charging time: <strong>${formatDurationRoundedUp(route.charging_duration_s)}</strong>
                </div>
                <div class="search-result-title">
                    ⏱️ Total time: <strong>${formatDurationRoundedUp(route.total_duration_s)}</strong>
                </div>
        `
        : `
                <div class="search-result-title">
                    ⏱️ Duration: <strong>${formatDurationRoundedUp(route.duration_s)}</strong>
                </div>
        `;
    const avgAqi = route.avg_aqi ? route.avg_aqi.toFixed(1) : 'N/A';
    const pollutionWeight = route.pollution_weight_multiplier ? route.pollution_weight_multiplier.toFixed(2) : 'N/A';

    const routeTypeLabel = getRouteTypeLabel(route.label);

    const notes = getRouteInfoNotes();
    const notesMarkup = notes.length
        ? notes.map((note) => `<div class="search-result-meta">${escapeHtml(note)}</div>`).join('')
        : '';
    const batteryMarkup = getRouteBatteryMarkup(route);

    const html = `
        <div class="search-result-list">
            <div class="search-result-item">
                <div class="search-result-status">
                    <strong style="color: ${routeColors[route.label] || routeColors.default}">
                        ● ${routeTypeLabel}
                    </strong>
                </div>
                <div class="search-result-title">
                    📍 Distance: <strong>${distanceKm} km</strong>
                </div>
                ${durationMarkup}
                <div class="search-result-title">
                    💨 Avg AQI: <strong>${avgAqi}</strong>
                </div>
                <div class="search-result-title">
                    ⚠️ Pollution Factor: <strong>${pollutionWeight}x</strong>
                </div>
                ${batteryMarkup}
                ${notesMarkup}
            </div>
        </div>
    `;

    if (info) info.innerHTML = html;
    if (directionRouteInfo) directionRouteInfo.innerHTML = html;
}

// Render routes on map from API response
function renderRoutes(routes, routingInfo = null, options = {}) {
    clearRoutes();

    routeState.routes = Array.isArray(routes) ? routes : [];
    routeState.routingInfo = routingInfo;
    routeState.aqiSnapshotAt = Number(options.aqiSnapshotAt) || 0;

    if (routeState.routes.length === 0) {
        console.warn('No routes to render');
        return;
    }

    // Convert routes to GeoJSON and display
    routeState.routes.forEach((route) => {
        const geometry = route.geometry_polyline;
        if (!geometry) {
            console.warn('Route missing geometry:', route);
            return;
        }

        try {
            const layer = L.geoJSON(geometry, {
                style: getRouteStyle(route, false)
            }).addTo(map);

            // Keep a stable route-to-layer mapping for correct re-styling on selection.
            layer.__routeId = route.id;

            layer.on('click', () => selectRoute(route.id));

            const popupDuration = Number.isFinite(Number(route.total_duration_s))
                ? `Travel: ${formatDurationRoundedUp(route.travel_duration_s)}<br>Charging: ${formatDurationRoundedUp(route.charging_duration_s)}<br>Total: ${formatDurationRoundedUp(route.total_duration_s)}`
                : `Duration: ${formatDurationRoundedUp(route.duration_s)}`;

            // Add popup on hover
            layer.bindPopup(`
                <div style="font-size: 12px;">
                    <strong style="color: ${routeColors[route.label] || routeColors.default}">
                        ${getRouteTypeLabel(route.label).toUpperCase()}
                    </strong>
                    <br>Distance: ${(route.distance_m / 1000).toFixed(1)} km
                    <br>${popupDuration}
                    <br>Avg AQI: ${route.avg_aqi ? route.avg_aqi.toFixed(1) : 'N/A'}
                    <br>Arrival battery: ${formatBatteryPct(route.arrival_battery_pct)}
                </div>
            `);

            routeState.routeLayers.push(layer);
        } catch (err) {
            console.error('Error rendering route:', err, route);
        }
    });

    // Make sure at least one route layer exists before selecting and fitting bounds
    if (routeState.routeLayers.length === 0) {
        console.warn('No route layers were rendered; skipping map fit.');
        return;
    }

    const preferredRoute = getPreferredRouteForSelection(routeState.routes, routeState.routingInfo);
    if (preferredRoute) {
        selectRoute(preferredRoute.id);

        // Fit map to route bounds
        const featureGroup = L.featureGroup(routeState.routeLayers);
        const bounds = featureGroup.getBounds();
        if (bounds.isValid()) {
            map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
        }
    }
}

function getPreferredRouteForSelection(routes, routingInfo) {
    const batteryRouteId = routingInfo?.battery?.detour_route_id;
    const requiresStop = routingInfo?.battery?.requires_charging_stop === true;

    if (requiresStop) {
        const batteryRoute = routes.find((route) => route.id === batteryRouteId)
            || routes.find((route) => route.label === 'battery_swap')
            || routes.find((route) => route.label === 'charging_stop');
        if (batteryRoute) {
            return batteryRoute;
        }
    }

    return routes.find(r => r.label === 'optimal') || routes[0];
}

// Plan route from start and end coordinates
async function planRoute(startCoords, endCoords, options = {}) {
    if (!startCoords || !endCoords) {
        console.error('Invalid coordinates provided');
        return;
    }

    try {
        const startStr = `${startCoords.lon},${startCoords.lat}`;
        const endStr = `${endCoords.lon},${endCoords.lat}`;
        const batteryPct = Number(options.batteryPct ?? options.battery_pct ?? 50);
        const nominalRangeKm = Number(options.nominalRangeKm ?? options.nominal_range_km ?? 50);
        const stationType = options.stationType || options.station_type || 'battery_swap';
        const vehicleClass = options.vehicleClass || options.vehicle_class || 'battery_swap_bike';
        const supportsDc250Kw = options.supportsDc250Kw ?? options.supports_dc_250kw ?? false;
    const params = new URLSearchParams({
        start: startStr,
        end: endStr,
        battery_pct: Number.isFinite(batteryPct) ? String(batteryPct) : '50',
        nominal_range_km: Number.isFinite(nominalRangeKm) ? String(nominalRangeKm) : '50',
        station_type: stationType,
        vehicle_class: vehicleClass,
        vehicle_brand: options.brand || '',
        vehicle_model: options.model || '',
        supports_dc_250kw: toBooleanParam(supportsDc250Kw)
    });

        console.log(`Planning route from ${startStr} to ${endStr}`);

        const data = await fetchRoutePlan(startCoords, endCoords, params);

        if (!Array.isArray(data.routes) || data.routes.length === 0) {
            throw new Error('No routes returned from server');
        }

        let aqiSnapshotAt = 0;

        try {
            const desktopAqiApi = getDesktopAqiApi();
            if (desktopAqiApi?.loadZoneData) {
                const existingSnapshot = typeof desktopAqiApi.getSnapshot === 'function'
                    ? desktopAqiApi.getSnapshot()
                    : null;
                if (!isDesktopAqiSnapshotFresh(existingSnapshot)) {
                    await desktopAqiApi.loadZoneData();
                }

                const snapshot = typeof desktopAqiApi.getSnapshot === 'function'
                    ? desktopAqiApi.getSnapshot()
                    : existingSnapshot;
                aqiSnapshotAt = Number(snapshot?.fetchedAt) || 0;
            }
        } catch (aqiError) {
            console.warn('[routes] Failed to sync desktop AQI snapshot after route planning:', aqiError);
        }

        if (!aqiSnapshotAt) {
            aqiSnapshotAt = Date.now();
        }

        renderRoutes(data.routes, data.routing_info || null, { aqiSnapshotAt });
        renderRouteEndpointMarkers(startCoords, endCoords);
        persistTripHistorySnapshot(startCoords, endCoords);
        showBatteryRouteWarning(data.routing_info || null);
    } catch (err) {
        console.error('Route planning error:', err);
        window.showToast ? window.showToast('Could not calculate route: ' + err.message, 'error') : alert('Could not calculate route: ' + err.message);
    }
}

function showBatteryRouteWarning(routingInfo) {
    const warningText = getBatteryWarningText(routingInfo);

    if (warningText) {
        window.showToast ? window.showToast(warningText, 'warning') : alert(warningText);
    }
}

function getCoordinateValue(location, primaryKey, fallbackKey) {
    if (!location) return null;
    const value = Number(location[primaryKey] ?? location[fallbackKey]);
    return Number.isFinite(value) ? value : null;
}

function createEndpointIcon(label, kind) {
    return L.divIcon({
        className: `route-endpoint-marker route-endpoint-marker-${kind}`,
        html: `<span>${escapeHtml(label)}</span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
    });
}

function resolveUserLocation() {
    let userLocation = null;

    try {
        if (window.greenRouteLocation && typeof window.greenRouteLocation.loadUserLocation === 'function') {
            userLocation = window.greenRouteLocation.loadUserLocation();
        }
    } catch (error) {
        console.warn('[routes] Failed to load user location from greenRouteLocation:', error);
    }

    if (!userLocation && window.greenRouteApp && window.greenRouteApp.userLocation) {
        userLocation = window.greenRouteApp.userLocation;
    }

    if (!userLocation) {
        return null;
    }

    const lat = Number(userLocation.lat ?? userLocation.latitude);
    const lon = Number(userLocation.lon ?? userLocation.longitude);

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return null;
    }

    return { lat, lon };
}

function isCurrentLocationStart(startCoords) {
    if (!startCoords) return false;

    const locationType = String(startCoords.type || '').toLowerCase();
    const displayName = String(startCoords.display_name || '').toLowerCase();
    if (locationType === 'user_location' || displayName.includes('current location')) {
        return true;
    }

    if (!window.greenRouteLocation || typeof window.greenRouteLocation.loadUserLocation !== 'function') {
        return false;
    }

    const userLocation = window.greenRouteLocation.loadUserLocation();
    if (!userLocation) return false;

    const startLat = getCoordinateValue(startCoords, 'lat', 'latitude');
    const startLon = getCoordinateValue(startCoords, 'lon', 'longitude');
    const userLat = getCoordinateValue(userLocation, 'lat', 'latitude');
    const userLon = getCoordinateValue(userLocation, 'lon', 'longitude');

    if (startLat === null || startLon === null || userLat === null || userLon === null) {
        return false;
    }

    const epsilon = 0.0001;
    return Math.abs(startLat - userLat) <= epsilon && Math.abs(startLon - userLon) <= epsilon;
}

function renderStartLocationMarker(startCoords) {
    if (typeof map === 'undefined' || !startCoords) return;

    if (routeState.startMarker) {
        map.removeLayer(routeState.startMarker);
        routeState.startMarker = null;
    }

    const lat = getCoordinateValue(startCoords, 'lat', 'latitude');
    const lon = getCoordinateValue(startCoords, 'lon', 'longitude');
    if (lat === null || lon === null) {
        return;
    }

    routeState.startMarker = L.marker([lat, lon], {
        title: 'Start Location',
        icon: createEndpointIcon('S', 'start')
    }).addTo(map);
}

function renderDestinationLocationMarker(endCoords) {
    if (typeof map === 'undefined' || !endCoords) return;

    if (routeState.destinationMarker) {
        map.removeLayer(routeState.destinationMarker);
        routeState.destinationMarker = null;
    }

    const lat = getCoordinateValue(endCoords, 'lat', 'latitude');
    const lon = getCoordinateValue(endCoords, 'lon', 'longitude');
    if (lat === null || lon === null) {
        return;
    }

    routeState.destinationMarker = L.marker([lat, lon], {
        title: 'Destination Location',
        icon: createEndpointIcon('D', 'destination')
    }).addTo(map);
}

function renderRouteEndpointMarkers(startCoords, endCoords) {
    renderStartLocationMarker(startCoords);
    renderDestinationLocationMarker(endCoords);
}

function getLocationSignature(location) {
    if (!location) return '';
    const lat = Number(location.lat ?? location.latitude);
    const lon = Number(location.lon ?? location.longitude);
    const name = String(location.display_name || '').trim().toLowerCase();

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return name;
    }

    return `${lat.toFixed(6)},${lon.toFixed(6)}|${name}`;
}

function persistTripHistorySnapshot(startCoords, endCoords) {
    if (typeof window.addDirectionTripToHistory !== 'function') {
        return;
    }

    const snapshot = {
        startLocation: startCoords,
        endLocation: endCoords,
        directionOptions: {}
    };

    if (typeof window.getDirectionTripHistory === 'function') {
        const history = window.getDirectionTripHistory();
        const latest = Array.isArray(history) && history.length > 0 ? history[0] : null;

        if (latest) {
            const sameStart = getLocationSignature(latest.startLocation) === getLocationSignature(startCoords);
            const sameEnd = getLocationSignature(latest.endLocation) === getLocationSignature(endCoords);

            if (sameStart && sameEnd) {
                return;
            }
        }
    }

    window.addDirectionTripToHistory(snapshot);
}

// Get coordinates from direction suggestion/context
async function getPlanRouteCoordinates() {
    const dirContext = typeof getDirectionContext === 'function' ? getDirectionContext() : null;

    // First, try to get from direction context
    if (dirContext && dirContext.startLocation && dirContext.endLocation) {
        return {
            start: dirContext.startLocation,
            end: dirContext.endLocation
        };
    }

    // Fallback: Try to search for locations from input text
    const startInput = document.getElementById('startInput');
    const destInput = document.getElementById('destInput');

    if (!startInput || !destInput) {
        throw new Error('Location inputs not found');
    }

    const startText = startInput.value.trim();
    const destText = destInput.value.trim();

    if (!startText) {
        throw new Error('Please enter a start location');
    }

    if (!destText) {
        throw new Error('Please enter a destination');
    }

    // Check if start location is "Current Location" and resolve it
    let startResults = [];
    if (startText.toLowerCase().includes('current location')) {
        const userLoc = resolveUserLocation();
        if (userLoc) {
            startResults = [{
                lat: userLoc.lat,
                lon: userLoc.lon,
                display_name: 'Current Location',
                type: 'user_location'
            }];
        }
    } else {
        // Query location normally
        startResults = typeof queryLocationData === 'function'
            ? await queryLocationData(startText)
            : [];
    }

    // Query destination location
    let destResults = [];
    if (destText.toLowerCase().includes('current location')) {
        const userLoc = resolveUserLocation();
        if (userLoc) {
            destResults = [{
                lat: userLoc.lat,
                lon: userLoc.lon,
                display_name: 'Current Location',
                type: 'user_location'
            }];
        }
    }

    if (destResults.length === 0) {
        destResults = typeof queryLocationData === 'function'
            ? await queryLocationData(destText)
            : [];
    }

    if (startResults.length === 0) {
        throw new Error(`No results found for start location: "${startText}"`);
    }

    if (destResults.length === 0) {
        throw new Error(`No results found for destination: "${destText}"`);
    }

    return {
        start: startResults[0],
        end: destResults[0]
    };
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('greenroute:aqi-updated', () => {
        if (!routeState.selectedRouteId) {
            return;
        }

        displayRouteInfo(routeState.selectedRouteId);
    });
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        planRoute,
        renderRoutes,
        selectRoute,
        clearRoutes,
        routeState,
        getPreferredRouteForSelection,
        getBatteryWarningText,
        formatDurationRoundedUp
    };
}
