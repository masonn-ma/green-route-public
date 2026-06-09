const AQI_ZONE_DATASET_TYPE = 'aqi.zones';
const AQI_ZONE_DATASET_SOURCE = 'server_snapshot';
const AQI_ZONE_REGION_ID = 'hcmc';

export class GreenRouteMap {
    constructor(mapContainerId) {
        this.map = null;
        this.mapContainerId = mapContainerId;
        this.origin = null;
        this.destination = null;
        this.routeLayers = [];
        this.routeOptions = [];
        this.routingInfo = null;
        this.aqiZoneData = null;
        this.aqiZoneDataFetchedAt = 0;
        this.aqiOverlayLayer = null;
        this.aqiOverlayVisible = false;
        this.routeAqiSnapshotAt = 0;
        this.selectedRouteId = null;
        this.markers = [];
        this.userLocation = null;
        this.userLocationStorageKey = 'greenRouteUserLocationV1';
        this.userLocationMaxAgeMs = 30 * 60 * 1000;
        this.aqiBackgroundRefreshTimer = null;
        this.aqiRefreshInFlight = null;
        this.aqiRefreshLifecycleBound = false;
        this.boundAqiVisibilityRefresh = null;
        this.debounceTimer = null;
        this.debugMode = typeof window !== 'undefined'
            && new URLSearchParams(window.location.search).get('debug') === '1';
    }

    isValidLocation(location) {
        return !!location
            && Number.isFinite(location.lat)
            && Number.isFinite(location.lon)
            && location.lat >= -90
            && location.lat <= 90
            && location.lon >= -180
            && location.lon <= 180;
    }

    setUserLocation(location, source = 'unknown', persist = true) {
        if (!this.isValidLocation(location)) return null;

        this.userLocation = {
            lat: Number(location.lat),
            lon: Number(location.lon),
            source,
            updatedAt: Date.now()
        };

        if (persist) {
            this.saveUserLocation(this.userLocation);
        }

        return this.userLocation;
    }

    saveUserLocation(location) {
        if (typeof window === 'undefined' || !window.localStorage || !this.isValidLocation(location)) {
            return;
        }

        const payload = {
            lat: Number(location.lat),
            lon: Number(location.lon),
            source: location.source || 'geolocation',
            updatedAt: Number(location.updatedAt) || Date.now()
        };

        try {
            window.localStorage.setItem(this.userLocationStorageKey, JSON.stringify(payload));
        } catch (err) {
            console.warn('Could not persist user location:', err);
        }
    }

    loadStoredUserLocation(maxAgeMs = this.userLocationMaxAgeMs) {
        if (typeof window === 'undefined' || !window.localStorage) {
            return null;
        }

        try {
            const raw = window.localStorage.getItem(this.userLocationStorageKey);
            if (!raw) return null;

            const parsed = JSON.parse(raw);
            if (!this.isValidLocation(parsed)) return null;

            const updatedAt = Number(parsed.updatedAt) || 0;
            const isFreshEnough = maxAgeMs <= 0 || (Date.now() - updatedAt) <= maxAgeMs;
            if (!isFreshEnough) return null;

            return {
                lat: Number(parsed.lat),
                lon: Number(parsed.lon),
                source: parsed.source || 'storage',
                updatedAt
            };
        } catch (err) {
            console.warn('Could not load stored user location:', err);
            return null;
        }
    }

    clearStoredUserLocation() {
        if (typeof window === 'undefined' || !window.localStorage) {
            return;
        }

        try {
            window.localStorage.removeItem(this.userLocationStorageKey);
        } catch (err) {
            console.warn('Could not clear stored user location:', err);
        }
    }

    async retrieveUserLocation({
        forceRefresh = false,
        maxAgeMs = this.userLocationMaxAgeMs,
        timeoutMs = 10000,
        enableHighAccuracy = false
    } = {}) {
        if (!forceRefresh) {
            const cached = this.loadStoredUserLocation(maxAgeMs);
            if (cached) {
                return this.setUserLocation(cached, 'storage', false);
            }
        }

        if (!navigator.geolocation) {
            return null;
        }

        return new Promise((resolve) => {
            navigator.geolocation.getCurrentPosition(
                (pos) => {
                    const location = {
                        lat: pos.coords.latitude,
                        lon: pos.coords.longitude
                    };

                    resolve(this.setUserLocation(location, 'geolocation', true));
                },
                (err) => {
                    console.warn('Could not get geolocation:', err);
                    resolve(this.userLocation || this.loadStoredUserLocation(maxAgeMs));
                },
                {
                    enableHighAccuracy,
                    timeout: timeoutMs,
                    maximumAge: maxAgeMs
                }
            );
        });
    }

    initializeUserLocation() {
        const stored = this.loadStoredUserLocation();
        if (stored) {
            this.setUserLocation(stored, 'storage', false);
        }

        // Refresh in background to keep location current for later route/search actions.
        this.retrieveUserLocation({ forceRefresh: !stored }).catch(() => { });
    }

    init() {
        if (!document.getElementById(this.mapContainerId)) return;

        this.map = L.map(this.mapContainerId, {
            zoomControl: false
        }).setView([10.7769, 106.7009], 13); // Default to District 1, HCMC

        L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
            attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
            subdomains: 'abcd',
            maxZoom: 19
        }).addTo(this.map);

        // Soft colored style with cooler grays on roads while keeping green/water areas visible.
        this.map.getPane('tilePane').style.filter = 'saturate(0.74) hue-rotate(8deg) brightness(1.01) contrast(0.97)';

        L.control.zoom({ position: 'bottomright' }).addTo(this.map);
        this.map.createPane('aqiHeatmapPane');
        this.map.getPane('aqiHeatmapPane').style.zIndex = '320';
        this.map.createPane('aqiZonePane');
        this.map.getPane('aqiZonePane').style.zIndex = '340';
        this.map.createPane('aqiMarkerPane');
        this.map.getPane('aqiMarkerPane').style.zIndex = '360';

        this.initializeUserLocation();

        this.bindEvents();
        this.syncAqiToggleButton();
        this.syncDebugToggleButton();
        this.applyDebugVisibility();
    }

    getApiBaseUrl() {
        if (typeof window === 'undefined') return '';

        if (typeof window.greenRouteApiBaseUrl === 'string') {
            return window.greenRouteApiBaseUrl;
        }

        return '';
    }

    buildApiUrl(path) {
        const apiBaseUrl = this.getApiBaseUrl();
        return `${apiBaseUrl}${path}`;
    }

    getAqiRefreshControl() {
        if (typeof window !== 'undefined' && window.greenRouteAqiRefresh) {
            return window.greenRouteAqiRefresh;
        }

        return null;
    }

    getDataStore() {
        if (typeof window !== 'undefined' && window.greenRouteDataStore) {
            return window.greenRouteDataStore;
        }

        return null;
    }

    getAqiRefreshIntervalMs() {
        return this.getAqiRefreshControl()?.AQI_ZONE_CACHE_TTL_MS || (30 * 60 * 1000);
    }

    setAqiZoneData(zoneData, fetchedAt = Date.now()) {
        if (!zoneData || typeof zoneData !== 'object') {
            return null;
        }

        this.aqiZoneData = zoneData;
        this.aqiZoneDataFetchedAt = Number(fetchedAt) || Date.now();
        return this.aqiZoneData;
    }

    getAqiZoneRecord() {
        if (!this.aqiZoneData || !Number.isFinite(this.aqiZoneDataFetchedAt) || this.aqiZoneDataFetchedAt <= 0) {
            return null;
        }

        return {
            fetchedAt: this.aqiZoneDataFetchedAt,
            data: this.aqiZoneData
        };
    }

    isAqiZoneDataFresh(fetchedAt = this.aqiZoneDataFetchedAt) {
        if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) {
            return false;
        }

        const refreshControl = this.getAqiRefreshControl();
        if (refreshControl?.isAqiZoneCacheFresh) {
            return refreshControl.isAqiZoneCacheFresh({
                fetchedAt,
                data: this.aqiZoneData || {}
            });
        }

        return (Date.now() - fetchedAt) <= this.getAqiRefreshIntervalMs();
    }

    async getStoredAqiZoneRecord({ freshOnly = false } = {}) {
        const dataStore = this.getDataStore();
        if (dataStore?.readDataset) {
            const datasetRecord = await dataStore.readDataset({
                regionId: AQI_ZONE_REGION_ID,
                datasetType: AQI_ZONE_DATASET_TYPE,
                source: AQI_ZONE_DATASET_SOURCE,
                allowStale: !freshOnly
            });

            if (datasetRecord) {
                return {
                    fetchedAt: datasetRecord.fetchedAt,
                    data: datasetRecord.payload
                };
            }
        }

        const refreshControl = this.getAqiRefreshControl();
        if (!refreshControl) {
            return null;
        }

        if (freshOnly && typeof refreshControl.readFreshAqiZoneCache === 'function') {
            return refreshControl.readFreshAqiZoneCache();
        }

        if (typeof refreshControl.readAqiZoneCache === 'function') {
            return refreshControl.readAqiZoneCache();
        }

        return null;
    }

    async writeStoredAqiZoneRecord(zoneData, fetchedAt = Date.now()) {
        const dataStore = this.getDataStore();
        if (dataStore?.saveDataset) {
            const datasetRecord = await dataStore.saveDataset({
                regionId: AQI_ZONE_REGION_ID,
                datasetType: AQI_ZONE_DATASET_TYPE,
                source: AQI_ZONE_DATASET_SOURCE,
                ttlMs: this.getAqiRefreshIntervalMs(),
                fetchedAt,
                payload: zoneData
            });

            return {
                fetchedAt: datasetRecord.fetchedAt,
                data: datasetRecord.payload
            };
        }

        const refreshControl = this.getAqiRefreshControl();
        if (refreshControl?.writeAqiZoneCache) {
            return refreshControl.writeAqiZoneCache(zoneData, { fetchedAt });
        }

        return {
            fetchedAt: Number(fetchedAt) || Date.now(),
            data: zoneData
        };
    }

    hasNewerLiveAqiThanCurrentRoute() {
        return this.routeOptions.length > 0
            && Number.isFinite(this.routeAqiSnapshotAt)
            && this.routeAqiSnapshotAt > 0
            && Number.isFinite(this.aqiZoneDataFetchedAt)
            && this.aqiZoneDataFetchedAt > this.routeAqiSnapshotAt;
    }

    stopAqiBackgroundRefresh() {
        if (typeof window !== 'undefined' && this.aqiBackgroundRefreshTimer) {
            window.clearTimeout(this.aqiBackgroundRefreshTimer);
        }
        this.aqiBackgroundRefreshTimer = null;
    }

    bindAqiRefreshLifecycle() {
        if (this.aqiRefreshLifecycleBound) {
            return;
        }

        this.boundAqiVisibilityRefresh = () => {
            const isVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
            if (!isVisible) {
                return;
            }

            this.refreshAqiDataInBackground().catch(() => { });
        };

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', this.boundAqiVisibilityRefresh);
        }

        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('focus', this.boundAqiVisibilityRefresh);
        }

        this.aqiRefreshLifecycleBound = true;
    }

    startAqiBackgroundRefresh() {
        if (typeof window === 'undefined') {
            return;
        }

        this.stopAqiBackgroundRefresh();
        this.bindAqiRefreshLifecycle();

        const refreshControl = this.getAqiRefreshControl();
        const nextDelayMs = refreshControl?.getNextAqiZoneRefreshDelayMs
            ? refreshControl.getNextAqiZoneRefreshDelayMs(this.getAqiZoneRecord())
            : this.getAqiRefreshIntervalMs();

        const delayMs = Number.isFinite(nextDelayMs) && nextDelayMs > 0
            ? nextDelayMs
            : this.getAqiRefreshIntervalMs();

        this.aqiBackgroundRefreshTimer = window.setTimeout(() => {
            this.refreshAqiDataInBackground({ forceRefresh: true }).catch(() => { });
        }, delayMs);
    }

    async refreshAqiDataInBackground({ forceRefresh = false } = {}) {
        if (!forceRefresh && this.isAqiZoneDataFresh()) {
            this.startAqiBackgroundRefresh();
            return this.aqiZoneData;
        }

        if (this.aqiRefreshInFlight) {
            return this.aqiRefreshInFlight;
        }

        this.aqiRefreshInFlight = (async () => {
            try {
                const previousFetchedAt = this.aqiZoneDataFetchedAt;
                const zoneData = await this.loadAqiZoneData({ forceRefresh: true });
                const didUpdate = this.aqiZoneDataFetchedAt > previousFetchedAt;

                if (didUpdate && this.aqiOverlayVisible) {
                    this.renderAqiOverlayFromZoneData(zoneData);
                }

                if (didUpdate && this.routeOptions.length > 0) {
                    this.renderRouteStatus();
                }

                return zoneData;
            } catch (error) {
                console.warn('Could not refresh AQI data in background:', error);
                return this.aqiZoneData;
            } finally {
                this.aqiRefreshInFlight = null;
            }
        })();

        return this.aqiRefreshInFlight;
    }

    async fetchJson(path, init = {}) {
        const response = await fetch(this.buildApiUrl(path), init);
        const responseText = await response.text();

        try {
            const data = JSON.parse(responseText);

            if (!response.ok) {
                throw new Error(data.error || `Request failed with status ${response.status}`);
            }

            return data;
        } catch (parseError) {
            if (!response.ok) {
                throw new Error(`Route service returned status ${response.status} instead of JSON. Check that the app is running on http://localhost:3000.`);
            }

            throw new Error('Route service returned a non-JSON response. Check that the app is running on http://localhost:3000.');
        }
    }

    async searchLocation(query) {
        if (!query || query.length < 3) return [];
        try {
            let url = `/api/geocode?q=${encodeURIComponent(query + ", Ho Chi Minh City")}`;
            if (this.userLocation) {
                url += `&lat=${this.userLocation.lat}&lon=${this.userLocation.lon}`;
            }
            return await this.fetchJson(url);
        } catch (err) {
            console.error('Search error:', err);
            return [];
        }
    }

    showDropdown(inputId, results) {
        const dropdownId = inputId === 'origin-input' ? 'origin-results' : 'dest-results';
        const dropdown = document.createElement('div');
        dropdown.id = dropdownId;
        dropdown.className = 'results-dropdown';

        const input = document.getElementById(inputId);
        const rect = input.getBoundingClientRect();

        const existing = document.getElementById(dropdownId);
        if (existing) existing.remove();

        if (results.length === 0) return;

        dropdown.style.cssText = `
            position: absolute;
            top: ${rect.bottom + window.scrollY}px;
            left: ${rect.left + window.scrollX}px;
            width: ${rect.width}px;
            background: white;
            border-radius: 8px;
            box-shadow: 0 4px 15px rgba(0,0,0,0.1);
            z-index: 2000;
            max-height: 200px;
            overflow-y: auto;
        `;

        results.forEach(res => {
            const item = document.createElement('div');
            item.className = 'result-item';
            item.style.padding = '10px 14px';
            item.style.cursor = 'pointer';
            item.style.borderBottom = '1px solid #f0f0f0';
            item.style.fontSize = '12px';
            item.style.display = 'flex';
            item.style.justifyContent = 'space-between';
            item.style.alignItems = 'center';

            const text = document.createElement('span');
            text.innerText = res.display_name.split(',').slice(0, 3).join(',');

            const badge = document.createElement('span');
            badge.innerText = res.source.includes('google') ? 'Google' : 'OSM';
            badge.style.fontSize = '10px';
            badge.style.background = res.source.includes('google') ? '#4285F4' : '#7f8c8d';
            badge.style.color = 'white';
            badge.style.padding = '2px 6px';
            badge.style.borderRadius = '4px';
            badge.style.marginLeft = '8px';

            item.appendChild(text);
            item.appendChild(badge);

            item.onclick = () => {
                input.value = text.innerText;
                if (inputId === 'origin-input') {
                    this.origin = { lat: res.lat, lon: res.lon, label: text.innerText };
                } else {
                    this.destination = { lat: res.lat, lon: res.lon, label: text.innerText };
                }
                dropdown.remove();
                this.updateMarkers();
            };
            dropdown.appendChild(item);
        });

        document.body.appendChild(dropdown);
    }

    getWaypointMarkerStyle(kind) {
        const isDestination = kind === 'destination';

        return {
            radius: 9,
            color: '#ffffff',
            weight: 2.5,
            fillColor: isDestination ? '#10b981' : '#2563eb',
            fillOpacity: 0.95,
            pane: 'markerPane'
        };
    }

    getWaypointHaloStyle(kind) {
        const isDestination = kind === 'destination';

        return {
            radius: 18,
            color: isDestination ? '#10b981' : '#2563eb',
            weight: 1.5,
            opacity: 0.32,
            fillColor: isDestination ? '#10b981' : '#2563eb',
            fillOpacity: 0.12,
            pane: 'markerPane'
        };
    }

    createWaypointMarker(lat, lon, kind) {
        const halo = L.circleMarker([lat, lon], this.getWaypointHaloStyle(kind));
        const core = L.circleMarker([lat, lon], this.getWaypointMarkerStyle(kind));

        return L.layerGroup([halo, core]);
    }

    updateMarkers() {
        this.markers.forEach(m => m.remove());
        this.markers = [];

        if (this.origin) {
            const originMarker = this.createWaypointMarker(this.origin.lat, this.origin.lon, 'origin');
            originMarker.addTo(this.map);
            this.markers.push(originMarker);
        }
        if (this.destination) {
            const destinationMarker = this.createWaypointMarker(this.destination.lat, this.destination.lon, 'destination');
            destinationMarker.addTo(this.map);
            this.markers.push(destinationMarker);
        }

        if (this.origin && this.destination && this.markers.length > 0) {
            const group = new L.featureGroup(this.markers);
            this.map.fitBounds(group.getBounds(), { padding: [50, 50] });
        }
    }

    formatRouteLabel(label) {
        if (label === 'optimal') return 'Optimal';
        if (label === 'alternative') return 'Alternative';
        if (label === 'lower_pollution') return 'Lower Pollution';
        if (label === 'battery_swap') return 'Battery Swap';
        if (label === 'charging_stop') return 'Charging Stop';
        return label || 'Route';
    }

    formatDurationRoundedUp(seconds) {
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

    getAqiColor(aqi) {
        if (!Number.isFinite(aqi)) return '#95a5a6';
        if (aqi <= 50) return '#2dc0a7';
        if (aqi <= 100) return '#f1c40f';
        if (aqi <= 150) return '#f39c12';
        if (aqi <= 200) return '#e74c3c';
        if (aqi <= 300) return '#8e44ad';
        return '#641e16';
    }

    clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    }

    getAqiHeatOpacity(aqi, cityAverageAqi) {
        if (!Number.isFinite(aqi)) return 0.08;
        if (!Number.isFinite(cityAverageAqi) || cityAverageAqi <= 0) {
            return 0.18;
        }

        const ratio = this.clamp((aqi / cityAverageAqi), 0.65, 1.45);
        return this.clamp(0.1 + ((ratio - 0.65) / 0.8) * 0.22, 0.1, 0.32);
    }

    getGridStepDegrees(cellSizeMeters, averageLatitude) {
        const latStep = cellSizeMeters / 111320;
        const lonStep = cellSizeMeters / (111320 * Math.cos(averageLatitude * Math.PI / 180));

        return { latStep, lonStep };
    }

    getStationForHeatPoint(lat, lon, stations) {
        let nearestStation = null;
        let nearestDistanceM = Number.POSITIVE_INFINITY;
        let primaryStation = null;
        let primaryDistanceM = Number.POSITIVE_INFINITY;
        let secondaryStation = null;
        let secondaryDistanceM = Number.POSITIVE_INFINITY;

        stations.forEach((station) => {
            const distanceM = this.getDistanceMeters(lat, lon, station.latitude, station.longitude);

            if (distanceM < nearestDistanceM) {
                nearestDistanceM = distanceM;
                nearestStation = station;
            }

            if (distanceM <= station.coverage_radius_m && distanceM < primaryDistanceM) {
                primaryDistanceM = distanceM;
                primaryStation = station;
            }

            if (distanceM <= station.secondary_coverage_radius_m && distanceM < secondaryDistanceM) {
                secondaryDistanceM = distanceM;
                secondaryStation = station;
            }
        });

        return primaryStation || secondaryStation || nearestStation;
    }

    getDistanceMeters(lat1, lon1, lat2, lon2) {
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

    async loadAqiZoneData({ forceRefresh = false } = {}) {
        if (!forceRefresh && this.aqiZoneData && this.isAqiZoneDataFresh()) {
            this.startAqiBackgroundRefresh();
            return this.aqiZoneData;
        }

        if (!forceRefresh) {
            const storedFreshRecord = await this.getStoredAqiZoneRecord({ freshOnly: true });
            if (storedFreshRecord) {
                this.setAqiZoneData(storedFreshRecord.data, storedFreshRecord.fetchedAt);
                this.startAqiBackgroundRefresh();
                return this.aqiZoneData;
            }
        }

        try {
            const zoneData = await this.fetchJson('/api/aqi/zones', { cache: 'no-store' });
            const storedRecord = await this.writeStoredAqiZoneRecord(zoneData);

            this.setAqiZoneData(storedRecord?.data || zoneData, storedRecord?.fetchedAt || Date.now());
            this.startAqiBackgroundRefresh();
            return this.aqiZoneData;
        } catch (error) {
            const storedRecord = await this.getStoredAqiZoneRecord({ freshOnly: false });
            if (storedRecord) {
                this.setAqiZoneData(storedRecord.data, storedRecord.fetchedAt);
                this.startAqiBackgroundRefresh();
                return this.aqiZoneData;
            }

            if (this.aqiZoneData) {
                this.startAqiBackgroundRefresh();
                return this.aqiZoneData;
            }

            throw error;
        }
    }

    syncAqiToggleButton() {
        const toggleButton = document.getElementById('aqi-toggle-btn');
        if (!toggleButton) return;

        toggleButton.innerText = this.aqiOverlayVisible ? 'Hide AQI Zones' : 'Show AQI Zones';
        toggleButton.classList.toggle('active', this.aqiOverlayVisible);
    }

    syncDebugToggleButton() {
        const toggleButton = document.getElementById('debug-toggle-btn');
        if (!toggleButton) return;

        toggleButton.innerText = this.debugMode ? 'Debug Mode: On' : 'Debug Mode: Off';
        toggleButton.classList.toggle('active', this.debugMode);
    }

    applyDebugVisibility() {
        const debugRows = document.querySelectorAll('[data-debug-row="true"]');
        debugRows.forEach((row) => {
            row.style.display = this.debugMode ? 'flex' : 'none';
        });
    }

    toggleDebugMode() {
        this.debugMode = !this.debugMode;
        this.syncDebugToggleButton();
        this.applyDebugVisibility();

        if (this.selectedRouteId) {
            this.selectRoute(this.selectedRouteId);
        } else {
            this.renderRouteStatus();
        }
    }

    buildAqiStationPopup(station) {
        const address = station.osm_address || 'Address unavailable';
        const primaryCoverageKm = (station.coverage_radius_m / 1000).toFixed(2);
        const secondaryCoverageKm = (station.secondary_coverage_radius_m / 1000).toFixed(2);
        return `
            <strong>${station.name}</strong><br>
            AQI: ${station.aqi ?? 'N/A'}<br>
            Address: ${address}<br>
            Primary zone: ${primaryCoverageKm} km<br>
            Secondary zone: ${secondaryCoverageKm} km
        `;
    }

    buildAqiHeatmapLayer(zoneData) {
        const stations = Array.isArray(zoneData.stations) ? zoneData.stations : [];
        const bounds = zoneData.city_bounds;

        if (!stations.length || !bounds) {
            return L.layerGroup([]);
        }

        const averageLatitude = (bounds.north + bounds.south) / 2;
        const cellSizeMeters = Number(zoneData.recommended_grid_cell_size_m) || 900;
        const { latStep, lonStep } = this.getGridStepDegrees(cellSizeMeters, averageLatitude);
        const cells = [];

        for (let lat = bounds.south; lat < bounds.north; lat += latStep) {
            for (let lon = bounds.west; lon < bounds.east; lon += lonStep) {
                const cellNorth = Math.min(bounds.north, lat + latStep);
                const cellEast = Math.min(bounds.east, lon + lonStep);
                const centerLat = (lat + cellNorth) / 2;
                const centerLon = (lon + cellEast) / 2;
                const station = this.getStationForHeatPoint(centerLat, centerLon, stations);
                const color = this.getAqiColor(station?.aqi);
                const fillOpacity = this.getAqiHeatOpacity(station?.aqi, zoneData.city_average_aqi);

                cells.push(L.rectangle([[lat, lon], [cellNorth, cellEast]], {
                    pane: 'aqiHeatmapPane',
                    stroke: false,
                    fillColor: color,
                    fillOpacity
                }));
            }
        }

        return L.layerGroup(cells);
    }

    renderAqiOverlayFromZoneData(zoneData) {
        const stations = Array.isArray(zoneData.stations) ? zoneData.stations : [];

        if (this.aqiOverlayLayer) {
            this.aqiOverlayLayer.remove();
        }

        const layers = [this.buildAqiHeatmapLayer(zoneData)];

        stations.forEach((station) => {
            if (!Number.isFinite(station.latitude) || !Number.isFinite(station.longitude)) {
                return;
            }

            const color = this.getAqiColor(station.aqi);
            const latlng = [station.latitude, station.longitude];

            const secondaryCoverageCircle = L.circle(latlng, {
                pane: 'aqiZonePane',
                radius: station.secondary_coverage_radius_m,
                color,
                weight: 1,
                opacity: 0.18,
                dashArray: '6 6',
                fillColor: color,
                fillOpacity: 0.04
            }).bindPopup(this.buildAqiStationPopup(station));

            const coverageCircle = L.circle(latlng, {
                pane: 'aqiZonePane',
                radius: station.coverage_radius_m,
                color,
                weight: 1,
                opacity: 0.45,
                fillColor: color,
                fillOpacity: 0.16
            }).bindPopup(this.buildAqiStationPopup(station));

            const stationMarker = L.circleMarker(latlng, {
                pane: 'aqiMarkerPane',
                radius: 5,
                color: '#ffffff',
                weight: 1.5,
                fillColor: color,
                fillOpacity: 0.95
            }).bindPopup(this.buildAqiStationPopup(station));

            layers.push(secondaryCoverageCircle, coverageCircle, stationMarker);
        });

        this.aqiOverlayLayer = L.layerGroup(layers);
        this.aqiOverlayLayer.addTo(this.map);
        this.aqiOverlayVisible = true;
        this.syncAqiToggleButton();
    }

    async renderAqiOverlay() {
        const zoneData = await this.loadAqiZoneData();
        this.renderAqiOverlayFromZoneData(zoneData);
    }

    hideAqiOverlay() {
        if (this.aqiOverlayLayer) {
            this.aqiOverlayLayer.remove();
        }

        this.aqiOverlayVisible = false;
        this.syncAqiToggleButton();
    }

    async toggleAqiOverlay() {
        if (this.aqiOverlayVisible) {
            this.hideAqiOverlay();
            return;
        }

        try {
            await this.renderAqiOverlay();
        } catch (error) {
            showToast(`Could not load AQI zones: ${error.message}`, 'error');
        }
    }

    getRouteStyle(route, isSelected) {
        const palette = {
            optimal: {
                active: '#27ae60',
                idle: '#7bd9a6'
            },
            alternative: {
                active: '#2980b9',
                idle: '#8cc6eb'
            },
            lower_pollution: {
                active: '#16a085',
                idle: '#8ad9c9'
            }
        };
        const colors = palette[route.label] || {
            active: '#34495e',
            idle: '#b8c1cc'
        };

        return {
            color: isSelected ? colors.active : colors.idle,
            weight: isSelected ? 7 : 5,
            opacity: isSelected ? 0.95 : 0.75
        };
    }

    clearRoutes() {
        this.routeLayers.forEach(({ layer }) => layer.remove());
        this.routeLayers = [];
        this.routeOptions = [];
        this.routingInfo = null;
        this.selectedRouteId = null;

        const routeOptionsPanel = document.getElementById('route-options');
        if (routeOptionsPanel) {
            routeOptionsPanel.innerHTML = '';
            routeOptionsPanel.style.display = 'none';
        }

        const routeStatus = document.getElementById('route-status');
        if (routeStatus) {
            routeStatus.innerText = '';
            routeStatus.style.display = 'none';
        }
    }

    updateRouteStats(route) {
        const statsPanel = document.getElementById('stats-panel');
        if (!statsPanel || !route) return;

        statsPanel.style.display = 'flex';

        const routeLabelEl = document.getElementById('route-label-val');
        if (routeLabelEl) {
            routeLabelEl.innerText = this.formatRouteLabel(route.label);
        }

        const distanceEl = document.getElementById('dist-val');
        if (distanceEl) {
            distanceEl.innerText = (route.distance_m / 1000).toFixed(2) + ' km';
        }

        const timeEl = document.getElementById('time-val');
        if (timeEl) {
            timeEl.innerText = Number.isFinite(Number(route.total_duration_s))
                ? this.formatDurationRoundedUp(route.total_duration_s)
                : this.formatDurationRoundedUp(route.duration_s);
        }

        const aqiEl = document.getElementById('aqi-val');
        if (aqiEl) {
            aqiEl.innerText = Number.isFinite(route.avg_aqi) ? route.avg_aqi.toFixed(1) : '--';
        }

        const weightEl = document.getElementById('aqi-weight-val');
        if (weightEl) {
            weightEl.innerText = Number.isFinite(route.pollution_weight_multiplier)
                ? route.pollution_weight_multiplier.toFixed(3) + 'x'
                : '--';
        }

        const hotspotGroupsEl = document.getElementById('hotspot-groups-val');
        if (hotspotGroupsEl) {
            hotspotGroupsEl.innerText = Number.isFinite(route.hotspot_group_count)
                ? String(route.hotspot_group_count)
                : '--';
        }

        const hotspotPeakEl = document.getElementById('hotspot-peak-val');
        if (hotspotPeakEl) {
            hotspotPeakEl.innerText = Number.isFinite(route.hotspot_peak_aqi)
                ? route.hotspot_peak_aqi.toFixed(0)
                : '--';
        }
    }

    renderRouteOptions() {
        const panel = document.getElementById('route-options');
        if (!panel) return;

        panel.innerHTML = '';

        if (!this.routeOptions.length) {
            panel.style.display = 'none';
            return;
        }

        panel.style.display = 'flex';

        this.routeOptions.forEach((route) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'route-option-btn';
            button.dataset.routeId = route.id;

            if (route.id === this.selectedRouteId) {
                button.classList.add('active');
            }

            const badges = [];
            if (route.label === 'lower_pollution') {
                badges.push('Low Pollution');
            } else if (this.routingInfo?.lower_pollution_route_id === route.id) {
                badges.push('Lowest AQI');
            }

            const badgeMarkup = badges.length
                ? `<span class="route-option-badge">${badges.join(' • ')}</span>`
                : '';

            button.innerHTML = `
                <span class="route-option-title"><span>${this.formatRouteLabel(route.label)}</span>${badgeMarkup}</span>
                <span class="route-option-meta">${(route.distance_m / 1000).toFixed(2)} km • ${Number.isFinite(Number(route.total_duration_s)) ? this.formatDurationRoundedUp(route.total_duration_s) : this.formatDurationRoundedUp(route.duration_s)} • AQI ${Number.isFinite(route.avg_aqi) ? route.avg_aqi.toFixed(1) : 'N/A'}</span>
            `;

            button.onclick = () => this.selectRoute(route.id);
            panel.appendChild(button);
        });
    }

    renderRouteStatus() {
        const routeStatus = document.getElementById('route-status');
        if (!routeStatus) return;

        const notes = [];

        if (this.routingInfo && typeof this.routingInfo.note === 'string' && this.routingInfo.note) {
            notes.push(this.routingInfo.note);
        }

        if (this.routingInfo && typeof this.routingInfo.lower_pollution_note === 'string' && this.routingInfo.lower_pollution_note) {
            notes.push(this.routingInfo.lower_pollution_note);
        }

        if (this.routingInfo && Number.isFinite(this.routingInfo.city_average_aqi)) {
            notes.push(`City average AQI: ${this.routingInfo.city_average_aqi.toFixed(1)}`);
        }

        if (this.hasNewerLiveAqiThanCurrentRoute()) {
            notes.push('AQI map updated after this route was planned. Re-plan to refresh route AQI comparison.');
        }

        if (this.debugMode && this.selectedRouteId) {
            const selectedRoute = this.routeOptions.find((route) => route.id === this.selectedRouteId);
            if (selectedRoute) {
                const debugBits = [];

                if (Number.isFinite(selectedRoute.hotspot_group_count)) {
                    debugBits.push(`hotspot groups ${selectedRoute.hotspot_group_count}`);
                }

                if (Number.isFinite(selectedRoute.hotspot_peak_aqi)) {
                    debugBits.push(`peak hotspot AQI ${selectedRoute.hotspot_peak_aqi.toFixed(0)}`);
                }

                if (selectedRoute.source) {
                    debugBits.push(`source ${selectedRoute.source}`);
                }

                if (debugBits.length) {
                    notes.push(`Debug: ${debugBits.join(' • ')}`);
                }
            }
        }

        if (!notes.length) {
            routeStatus.innerText = '';
            routeStatus.style.display = 'none';
            return;
        }

        routeStatus.innerText = notes.join(' ');
        routeStatus.style.display = 'block';
    }

    selectRoute(routeId) {
        const selectedRoute = this.routeOptions.find((route) => route.id === routeId);
        if (!selectedRoute) return;

        this.selectedRouteId = routeId;

        this.routeLayers.forEach(({ route, layer }) => {
            layer.setStyle(this.getRouteStyle(route, route.id === routeId));

            if (route.id === routeId && typeof layer.bringToFront === 'function') {
                layer.bringToFront();
            }
        });

        this.renderRouteOptions();
        this.updateRouteStats(selectedRoute);
    }

    renderRoutes(routes, routingInfo = null) {
        this.clearRoutes();
        this.routeOptions = Array.isArray(routes) ? routes : [];
        this.routingInfo = routingInfo;

        this.routeLayers = this.routeOptions.map((route) => {
            const layer = L.geoJSON(route.geometry_polyline, {
                style: this.getRouteStyle(route, route.label === 'optimal')
            }).addTo(this.map);

            layer.on('click', () => this.selectRoute(route.id));

            return { route, layer };
        });

        const defaultRoute = this.routeOptions.find((route) => route.label === 'optimal') || this.routeOptions[0] || null;
        if (!defaultRoute) return;

        this.selectedRouteId = defaultRoute.id;
        this.selectRoute(defaultRoute.id);
        this.renderRouteStatus();

        const routeGroup = L.featureGroup(this.routeLayers.map(({ layer }) => layer));
        if (routeGroup.getBounds().isValid()) {
            this.map.fitBounds(routeGroup.getBounds(), { padding: [40, 40] });
        }
    }

    async planRoute() {
        if (!this.origin || !this.destination) {
            showToast('Please select both origin and destination', 'warning');
            return;
        }

        const startBtn = document.getElementById('plan-btn');
        if (startBtn) {
            startBtn.innerText = 'Planning...';
            startBtn.disabled = true;
        }

        try {
            let data = null;
            const planner = typeof window !== 'undefined' ? window.greenRouteClientPlanner : null;
            if (!planner?.planRouteWithLocalData) {
                throw new Error('Browser-local route planner is unavailable.');
            }

            if (window.greenRouteDatasetFreshness?.ensureFreshDatasets) {
                const freshness = await window.greenRouteDatasetFreshness.ensureFreshDatasets({
                    vehicleClass: 'battery_swap_bike'
                });
                if (freshness.warningMessage) {
                    showToast(freshness.warningMessage, 'warning', 3000);
                }
            }

            data = await planner.planRouteWithLocalData(this.origin, this.destination, {});

            if (data.error) throw new Error(data.error);
            if (!Array.isArray(data.routes) || data.routes.length === 0) {
                throw new Error('No routes returned');
            }

            try {
                if (!this.isAqiZoneDataFresh()) {
                    await this.loadAqiZoneData();
                }
            } catch (aqiError) {
                console.warn('Could not refresh AQI zone cache during route planning:', aqiError);
            }

            this.routeAqiSnapshotAt = Number.isFinite(this.aqiZoneDataFetchedAt) && this.aqiZoneDataFetchedAt > 0
                ? this.aqiZoneDataFetchedAt
                : Date.now();
            this.renderRoutes(data.routes, data.routing_info || null);

        } catch (err) {
            showToast('Could not calculate route: ' + err.message, 'error');
        } finally {
            if (startBtn) {
                startBtn.innerText = 'Plan Route';
                startBtn.disabled = false;
            }
        }
    }

    bindEvents() {
        // DOM bindings - handled safely with checks
        ['origin-input', 'dest-input'].forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('input', (e) => {
                    clearTimeout(this.debounceTimer);
                    this.debounceTimer = setTimeout(async () => {
                        const results = await this.searchLocation(e.target.value);
                        this.showDropdown(id, results);
                    }, 500);
                });
            }
        });

        document.addEventListener('click', (e) => {
            if (!e.target.matches('input')) {
                const drops = document.querySelectorAll('.results-dropdown');
                drops.forEach(d => d.remove());
            }
        });

        const planBtn = document.getElementById('plan-btn');
        if (planBtn) {
            planBtn.onclick = () => this.planRoute();
        }

        const aqiToggleBtn = document.getElementById('aqi-toggle-btn');
        if (aqiToggleBtn) {
            aqiToggleBtn.onclick = () => this.toggleAqiOverlay();
        }

        const debugToggleBtn = document.getElementById('debug-toggle-btn');
        if (debugToggleBtn) {
            debugToggleBtn.onclick = () => this.toggleDebugMode();
        }
    }
}
