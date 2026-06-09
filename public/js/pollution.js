// pollution.js
const pollutionGrid = [];
const aqiHeatLayer = L.layerGroup();
const aqiMarkerLayer = L.layerGroup();
const aqiMarkerClusterLayer = typeof L.markerClusterGroup === 'function'
    ? L.markerClusterGroup({
        showCoverageOnHover: false,
        spiderfyOnMaxZoom: true,
        disableClusteringAtZoom: 16,
        maxClusterRadius: 56,
        iconCreateFunction(cluster) {
            const stats = getClusterAqiStats(cluster);
            const category = getAqiCategory(stats.average);
            const averageLabel = Math.round(stats.average);

            return L.divIcon({
                html: `
                    <div
                        class="aqi-cluster-badge"
                        title="${stats.count} stations · Avg AQI ${averageLabel}"
                        style="
                            width:36px;
                            height:36px;
                            border-radius:50%;
                            display:flex;
                            align-items:center;
                            justify-content:center;
                            background:${category.color};
                            border:1px solid #222;
                            box-shadow:none;
                            color:#fff;
                            font-weight:700;
                            font-size:12px;
                            line-height:1;
                            text-shadow:0 1px 2px rgba(0,0,0,0.35);
                            opacity:0.95;
                            font-family:var(--font-main, 'DM Sans', system-ui, sans-serif);
                        "
                    >
                        <span>${averageLabel}</span>
                    </div>
                `,
                className: 'aqi-cluster-icon',
                iconSize: [36, 36]
            });
        }
    })
    : null;
const AQI_REGION_PAD = 0.35;
const AQI_UPDATED_EVENT_NAME = 'greenroute:aqi-updated';
const AQI_ZONE_DATASET_TYPE = 'aqi.zones';
const AQI_ZONE_DATASET_SOURCE = 'server_snapshot';
const AQI_ZONE_REGION_ID = 'hcmc';

let isAqiOverlayVisible = false;
let aqiZoneData = null;
let aqiZoneDataFetchedAt = 0;
let aqiBackgroundRefreshTimer = null;
let aqiRefreshInFlight = null;
let aqiRefreshLifecycleBound = false;
let boundAqiLifecycleRefresh = null;
let aqiStationMarkers = [];
let aqiHeatmapRafId = null;

function normalizeAqiValue(rawAqi) {
    const value = Number(rawAqi);
    return Number.isFinite(value) ? value : 100;
}

function getColor(aqi) {
    if (aqi <= 50) return "#9cd84e";
    if (aqi <= 100) return "#facf39";
    if (aqi <= 150) return "#f99049";
    if (aqi <= 200) return "#f65e5f";
    if (aqi <= 300) return "#a070b6";
    return "#a06a7b";
}

function getAqiRefreshControl() {
    if (typeof window !== 'undefined' && window.greenRouteAqiRefresh) {
        return window.greenRouteAqiRefresh;
    }

    return null;
}

function getDataStore() {
    if (typeof window !== 'undefined' && window.greenRouteDataStore) {
        return window.greenRouteDataStore;
    }

    return null;
}

function getAqiRefreshIntervalMs() {
    return getAqiRefreshControl()?.AQI_ZONE_CACHE_TTL_MS || (30 * 60 * 1000);
}

function getApiBaseUrl() {
    if (typeof window === 'undefined') {
        return '';
    }

    if (typeof window.greenRouteApiBaseUrl === 'string') {
        return window.greenRouteApiBaseUrl;
    }

    return '';
}

function buildApiUrl(path) {
    return `${getApiBaseUrl()}${path}`;
}

async function fetchJson(path, init = {}) {
    const response = await fetch(buildApiUrl(path), init);
    const responseText = await response.text();

    try {
        const data = JSON.parse(responseText);
        if (!response.ok) {
            throw new Error(data.error || `Request failed with status ${response.status}`);
        }

        return data;
    } catch (parseError) {
        if (!response.ok) {
            throw new Error(`AQI service returned status ${response.status}.`);
        }

        throw new Error('AQI service returned a non-JSON response.');
    }
}

function getAqiZoneRecord() {
    if (!aqiZoneData || !Number.isFinite(aqiZoneDataFetchedAt) || aqiZoneDataFetchedAt <= 0) {
        return null;
    }

    return {
        fetchedAt: aqiZoneDataFetchedAt,
        data: aqiZoneData
    };
}

function getAqiZoneSnapshot() {
    const record = getAqiZoneRecord();
    if (!record) {
        return null;
    }

    return {
        fetchedAt: record.fetchedAt,
        data: record.data
    };
}

function dispatchAqiUpdatedEvent(fetchedAt) {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') {
        return;
    }

    const detail = { fetchedAt };
    const event = typeof CustomEvent === 'function'
        ? new CustomEvent(AQI_UPDATED_EVENT_NAME, { detail })
        : { type: AQI_UPDATED_EVENT_NAME, detail };

    window.dispatchEvent(event);
}

function setAqiZoneData(zoneData, fetchedAt = Date.now()) {
    if (!zoneData || typeof zoneData !== 'object') {
        return null;
    }

    const previousFetchedAt = aqiZoneDataFetchedAt;

    aqiZoneData = zoneData;
    aqiZoneDataFetchedAt = Number(fetchedAt) || Date.now();

    if (aqiZoneDataFetchedAt !== previousFetchedAt) {
        dispatchAqiUpdatedEvent(aqiZoneDataFetchedAt);
    }

    return aqiZoneData;
}

function isAqiZoneDataFresh(fetchedAt = aqiZoneDataFetchedAt) {
    if (!Number.isFinite(fetchedAt) || fetchedAt <= 0) {
        return false;
    }

    const refreshControl = getAqiRefreshControl();
    if (refreshControl?.isAqiZoneCacheFresh) {
        return refreshControl.isAqiZoneCacheFresh({
            fetchedAt,
            data: aqiZoneData || {}
        });
    }

    return (Date.now() - fetchedAt) <= getAqiRefreshIntervalMs();
}

async function readStoredAqiZoneRecord({ freshOnly = false } = {}) {
    const dataStore = getDataStore();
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

    const refreshControl = getAqiRefreshControl();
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

async function writeStoredAqiZoneRecord(zoneData, fetchedAt = Date.now()) {
    const dataStore = getDataStore();
    if (dataStore?.saveDataset) {
        const datasetRecord = await dataStore.saveDataset({
            regionId: AQI_ZONE_REGION_ID,
            datasetType: AQI_ZONE_DATASET_TYPE,
            source: AQI_ZONE_DATASET_SOURCE,
            ttlMs: getAqiRefreshIntervalMs(),
            fetchedAt,
            payload: zoneData
        });

        return {
            fetchedAt: datasetRecord.fetchedAt,
            data: datasetRecord.payload
        };
    }

    const refreshControl = getAqiRefreshControl();
    if (refreshControl?.writeAqiZoneCache) {
        return refreshControl.writeAqiZoneCache(zoneData, { fetchedAt });
    }

    return {
        fetchedAt: Number(fetchedAt) || Date.now(),
        data: zoneData
    };
}

function hasNewerDataThan(snapshotAt) {
    const normalizedSnapshotAt = Number(snapshotAt);
    return Number.isFinite(normalizedSnapshotAt)
        && normalizedSnapshotAt > 0
        && Number.isFinite(aqiZoneDataFetchedAt)
        && aqiZoneDataFetchedAt > normalizedSnapshotAt;
}

function stopAqiBackgroundRefresh() {
    if (typeof window !== 'undefined' && aqiBackgroundRefreshTimer) {
        window.clearTimeout(aqiBackgroundRefreshTimer);
    }

    aqiBackgroundRefreshTimer = null;
}

function bindAqiRefreshLifecycle() {
    if (aqiRefreshLifecycleBound) {
        return;
    }

    boundAqiLifecycleRefresh = () => {
        const isVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
        if (!isVisible) {
            return;
        }

        refreshAqiDataInBackground().catch(() => { });
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', boundAqiLifecycleRefresh);
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('focus', boundAqiLifecycleRefresh);
    }

    aqiRefreshLifecycleBound = true;
}

function startAqiBackgroundRefresh() {
    if (typeof window === 'undefined') {
        return;
    }

    stopAqiBackgroundRefresh();
    bindAqiRefreshLifecycle();

    const refreshControl = getAqiRefreshControl();
    const nextDelayMs = refreshControl?.getNextAqiZoneRefreshDelayMs
        ? refreshControl.getNextAqiZoneRefreshDelayMs(getAqiZoneRecord())
        : getAqiRefreshIntervalMs();

    const delayMs = Number.isFinite(nextDelayMs) && nextDelayMs > 0
        ? nextDelayMs
        : getAqiRefreshIntervalMs();

    aqiBackgroundRefreshTimer = window.setTimeout(() => {
        refreshAqiDataInBackground({ forceRefresh: true }).catch(() => { });
    }, delayMs);
}

async function loadZoneData({ forceRefresh = false } = {}) {
    if (!forceRefresh && aqiZoneData && isAqiZoneDataFresh()) {
        startAqiBackgroundRefresh();
        return aqiZoneData;
    }

    if (!forceRefresh) {
        const storedFreshRecord = await readStoredAqiZoneRecord({ freshOnly: true });
        if (storedFreshRecord) {
            setAqiZoneData(storedFreshRecord.data, storedFreshRecord.fetchedAt);
            startAqiBackgroundRefresh();
            return aqiZoneData;
        }
    }

    try {
        const zoneData = await fetchJson('/api/aqi/zones', { cache: 'no-store' });
        const storedRecord = await writeStoredAqiZoneRecord(zoneData);

        setAqiZoneData(storedRecord?.data || zoneData, storedRecord?.fetchedAt || Date.now());
        startAqiBackgroundRefresh();
        return aqiZoneData;
    } catch (error) {
        const storedRecord = await readStoredAqiZoneRecord({ freshOnly: false });
        if (storedRecord) {
            setAqiZoneData(storedRecord.data, storedRecord.fetchedAt);
            startAqiBackgroundRefresh();
            return aqiZoneData;
        }

        if (aqiZoneData) {
            startAqiBackgroundRefresh();
            return aqiZoneData;
        }

        throw error;
    }
}

async function refreshAqiDataInBackground({ forceRefresh = false } = {}) {
    if (!forceRefresh && isAqiZoneDataFresh()) {
        startAqiBackgroundRefresh();
        return aqiZoneData;
    }

    if (aqiRefreshInFlight) {
        return aqiRefreshInFlight;
    }

    aqiRefreshInFlight = (async () => {
        try {
            const previousFetchedAt = aqiZoneDataFetchedAt;
            const zoneData = await loadZoneData({ forceRefresh: true });
            const didUpdate = aqiZoneDataFetchedAt > previousFetchedAt;

            if (didUpdate && isAqiOverlayVisible) {
                applyZoneDataToOverlay(zoneData);
            }

            return zoneData;
        } catch (error) {
            console.warn('Failed to refresh desktop AQI data in background:', error);
            return aqiZoneData;
        } finally {
            aqiRefreshInFlight = null;
        }
    })();

    return aqiRefreshInFlight;
}

function aqiToRgb(aqi) {
    // Each category holds its legend color throughout, with an 8-unit smooth
    // transition band at each breakpoint (±4 from the boundary).
    const stops = [
        { v: 0, r: 0x9c, g: 0xd8, b: 0x4e },  // Good (#9cd84e)
        { v: 46, r: 0x9c, g: 0xd8, b: 0x4e },
        { v: 54, r: 0xfa, g: 0xcf, b: 0x39 },  // Moderate (#facf39)
        { v: 96, r: 0xfa, g: 0xcf, b: 0x39 },
        { v: 104, r: 0xf9, g: 0x90, b: 0x49 },  // Unhealthy Sensitive (#f99049)
        { v: 146, r: 0xf9, g: 0x90, b: 0x49 },
        { v: 154, r: 0xf6, g: 0x5e, b: 0x5f },  // Unhealthy (#f65e5f)
        { v: 196, r: 0xf6, g: 0x5e, b: 0x5f },
        { v: 204, r: 0xa0, g: 0x70, b: 0xb6 },  // Very Unhealthy (#a070b6)
        { v: 296, r: 0xa0, g: 0x70, b: 0xb6 },
        { v: 310, r: 0xa0, g: 0x6a, b: 0x7b }   // Hazardous (#a06a7b)
    ];
    const clamped = Math.max(0, Math.min(aqi, 310));
    for (let i = 0; i < stops.length - 1; i++) {
        const a = stops[i], b = stops[i + 1];
        if (clamped <= b.v) {
            const t = (clamped - a.v) / (b.v - a.v);
            return {
                r: Math.round(a.r + t * (b.r - a.r)),
                g: Math.round(a.g + t * (b.g - a.g)),
                b: Math.round(a.b + t * (b.b - a.b))
            };
        }
    }
    const last = stops[stops.length - 1];
    return { r: last.r, g: last.g, b: last.b };
}

function drawPollutionHeatmap(stations) {
    aqiHeatLayer.clearLayers();
    if (!stations.length) return;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;

    const pts = [];
    for (const s of stations) {
        const lat = Number(s.lat);
        const lon = Number(s.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            continue;
        }

        pts.push({
            lat,
            lon,
            aqi: normalizeAqiValue(s.value ?? s.aqi)
        });

        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
    }

    if (!pts.length) {
        return;
    }

    minLat -= AQI_REGION_PAD;
    maxLat += AQI_REGION_PAD;
    minLon -= AQI_REGION_PAD;
    maxLon += AQI_REGION_PAD;

    const zoom = typeof map?.getZoom === 'function' ? map.getZoom() : 13;
    const stationCount = pts.length;
    const renderSize = zoom >= 15 ? 320 : (zoom >= 12 ? 256 : 220);
    const W = renderSize;
    const H = renderSize;

    // Coarse grid dramatically reduces interpolation cost, then upscales smoothly.
    const sampleSize = Math.max(72, Math.min(128, Math.round(renderSize / (stationCount > 40 ? 3.8 : 3.2))));
    const SW = sampleSize;
    const SH = sampleSize;

    const sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = SW;
    sampleCanvas.height = SH;
    const sampleCtx = sampleCanvas.getContext('2d');
    const sampleImageData = sampleCtx.createImageData(SW, SH);
    const sampleData = sampleImageData.data;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    const latRange = maxLat - minLat;
    const lonRange = maxLon - minLon;

    for (let py = 0; py < SH; py++) {
        const lat = maxLat - ((py + 0.5) / SH) * latRange;
        for (let px = 0; px < SW; px++) {
            const lon = minLon + ((px + 0.5) / SW) * lonRange;
            let wSum = 0;
            let vSum = 0;
            let exact = -1;

            for (const s of pts) {
                const dLat = lat - s.lat;
                const dLon = lon - s.lon;
                const d2 = dLat * dLat + dLon * dLon;
                if (d2 < 1e-10) {
                    exact = s.aqi;
                    break;
                }

                const w = 1 / d2;
                vSum += w * s.aqi;
                wSum += w;
            }

            const aqi = exact >= 0 ? exact : vSum / wSum;
            const c = aqiToRgb(aqi);
            const edgeDist = Math.min(
                (lat - minLat) / latRange,
                (maxLat - lat) / latRange,
                (lon - minLon) / lonRange,
                (maxLon - lon) / lonRange
            );
            const t = Math.min(1, edgeDist / 0.08);
            const alpha = Math.round(120 * t * t);
            const i = (py * SW + px) * 4;
            sampleData[i] = c.r;
            sampleData[i + 1] = c.g;
            sampleData[i + 2] = c.b;
            sampleData[i + 3] = alpha;
        }
    }

    sampleCtx.putImageData(sampleImageData, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(sampleCanvas, 0, 0, W, H);

    aqiHeatLayer.addLayer(L.imageOverlay(canvas.toDataURL(), [[minLat, minLon], [maxLat, maxLon]], {
        opacity: 1,
        interactive: false
    }));
}

function getAqiCategory(aqi) {
    if (aqi <= 50) return { label: "Good", emoji: "🙂", color: "#9cd84e" };
    if (aqi <= 100) return { label: "Moderate", emoji: "😐", color: "#facf39" };
    if (aqi <= 150) return { label: "Unhealthy for Sensitive Groups", emoji: "😷", color: "#f99049" };
    if (aqi <= 200) return { label: "Unhealthy", emoji: "🤒", color: "#f65e5f" };
    if (aqi <= 300) return { label: "Very Unhealthy", emoji: "😨", color: "#a070b6" };
    return { label: "Hazardous", emoji: "☠️", color: "#a06a7b" };
}

function getClusterAqiStats(cluster) {
    const childMarkers = cluster.getAllChildMarkers();
    let sum = 0;

    childMarkers.forEach((marker) => {
        sum += normalizeAqiValue(marker.options.aqiValue);
    });

    const count = childMarkers.length;
    const average = count > 0 ? (sum / count) : 100;
    return { count, average };
}

function getAqiHeatmapPointsForCurrentZoom() {
    const canAggregateByCluster = Boolean(
        aqiMarkerClusterLayer
        && map
        && typeof aqiMarkerClusterLayer.getVisibleParent === 'function'
        && Array.isArray(aqiStationMarkers)
        && aqiStationMarkers.length > 0
    );

    if (!canAggregateByCluster) {
        return pollutionGrid;
    }

    const aggregated = new Map();

    aqiStationMarkers.forEach((stationMarker) => {
        const parent = aqiMarkerClusterLayer.getVisibleParent(stationMarker) || stationMarker;
        const latLng = parent?.getLatLng?.() || stationMarker.getLatLng();
        const key = L.stamp(parent || stationMarker);
        const existing = aggregated.get(key) || {
            lat: latLng.lat,
            lon: latLng.lng,
            sum: 0,
            count: 0
        };

        existing.sum += normalizeAqiValue(stationMarker.options.aqiValue);
        existing.count += 1;
        aggregated.set(key, existing);
    });

    if (aggregated.size === 0) {
        return pollutionGrid;
    }

    return Array.from(aggregated.values()).map((entry) => ({
        lat: entry.lat,
        lon: entry.lon,
        value: entry.count > 0 ? (entry.sum / entry.count) : 100
    }));
}

function refreshAqiHeatmapForCurrentZoom() {
    const heatmapPoints = getAqiHeatmapPointsForCurrentZoom();
    drawPollutionHeatmap(heatmapPoints);
}

function scheduleAqiHeatmapRefresh() {
    if (!isAqiOverlayVisible) {
        return;
    }

    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        refreshAqiHeatmapForCurrentZoom();
        return;
    }

    if (aqiHeatmapRafId) {
        window.cancelAnimationFrame(aqiHeatmapRafId);
    }

    aqiHeatmapRafId = window.requestAnimationFrame(() => {
        aqiHeatmapRafId = null;
        refreshAqiHeatmapForCurrentZoom();
    });
}

function formatAqiDetails(point) {
    const value = Math.round(normalizeAqiValue(point.aqi ?? point.value));
    const category = getAqiCategory(value);
    const concentration = Math.max(1, (value / 500 * 85)).toFixed(1);
    const stationName = point.name || point.station?.name || 'AQI Station';
    const stationAddress = point.station?.osm_address || 'Address unavailable';
    const lastUpdated = point.station?.last_updated || 'N/A';

    return `
        <div class="aqi-popup-card">
            <div class="aqi-popup-header">
                <div class="aqi-popup-title">${stationName}</div>
                <div class="aqi-popup-subtitle">Updated: ${lastUpdated}</div>
            </div>

            <div class="aqi-popup-scorebar" style="background: linear-gradient(180deg, ${category.color}33, ${category.color}1a); border-color: ${category.color};">
                <div class="aqi-popup-score-block">
                    <span class="aqi-score-value">${value}</span>
                    <span class="aqi-score-label">US AQI</span>
                </div>
                <div class="aqi-score-status">
                    <span class="aqi-score-type">${category.label}</span>
                    <span class="aqi-score-emoji">${category.emoji}</span>
                </div>
            </div>

            <div class="aqi-popup-meta">
                <div class="aqi-popup-main">
                    <div class="aqi-popup-main-label">Address</div>
                    <div class="aqi-popup-main-value">${stationAddress}</div>
                </div>
                <div class="aqi-popup-main-large">${concentration} µg/m³</div>
            </div>

            <div class="aqi-popup-weather">
                <div class="aqi-weather-row"><span class="weather-icon-temp">🌡️ --°</span><span class="weather-desc">Loading…</span></div>
                <div class="aqi-weather-row"><span>Humidity</span><strong class="weather-humidity">--%</strong></div>
                <div class="aqi-weather-row"><span>Wind</span><strong class="weather-wind">-- km/h</strong></div>
                <div class="aqi-weather-row"><span>Pressure</span><strong class="weather-pressure">-- mbar</strong></div>
            </div>
        </div>
    `;
}

function drawAqiMarkers() {
    aqiMarkerLayer.clearLayers();
    if (aqiMarkerClusterLayer) {
        aqiMarkerClusterLayer.clearLayers();
    }
    aqiStationMarkers = [];

    pollutionGrid.forEach(point => {
        const center = [point.lat, point.lon];
        const value = Math.round(normalizeAqiValue(point.value));
        const category = getAqiCategory(value);

        const marker = L.circleMarker(center, {
            radius: 16,
            fillColor: category.color,
            color: "#222",
            weight: 1,
            fillOpacity: 0.95,
            aqiValue: value,
            interactive: true
        });

        marker.bindTooltip(value.toString(), {
            permanent: true,
            direction: "center",
            className: "aqi-label"
        }).openTooltip();

        marker.bindPopup(formatAqiDetails(point), {
            maxWidth: 300,
            className: 'aqi-popup',
            closeButton: true
        });

        marker.on('popupopen', async () => {
            if (window.innerWidth <= 768) {
                requestAnimationFrame(() => {
                    const el = marker.getPopup()?.getElement();
                    const popupHeight = el ? el.offsetHeight : 250;
                    const markerPx = map.latLngToContainerPoint(marker.getLatLng());
                    const targetPx = L.point(
                        map.getSize().x / 2,
                        map.getSize().y / 2 + popupHeight / 2
                    );
                    map.panBy(markerPx.subtract(targetPx), { animate: true, duration: 0.3 });
                });
            }

            if (typeof window.fetchWeatherAt !== 'function') return;
            try {
                const weather = await window.fetchWeatherAt(point.lat, point.lon);
                const el = marker.getPopup().getElement();
                if (!el) return;
                el.querySelector('.weather-icon-temp').textContent = `${weather.weatherIcon} ${weather.temp}°`;
                el.querySelector('.weather-desc').textContent = weather.weatherDesc;
                el.querySelector('.weather-humidity').textContent = `${weather.humidity}%`;
                el.querySelector('.weather-wind').textContent = `${weather.windSpeed} km/h`;
                el.querySelector('.weather-pressure').textContent = `${weather.pressure} mbar`;
            } catch (_) { /* keep the loading placeholders on error */ }
        });

        if (aqiMarkerClusterLayer) {
            aqiMarkerClusterLayer.addLayer(marker);
        } else {
            aqiMarkerLayer.addLayer(marker);
        }

        aqiStationMarkers.push(marker);
    });
}

function setAqiOverlayVisible(visible) {
    isAqiOverlayVisible = visible;

    if (visible) {
        if (!map.hasLayer(aqiHeatLayer)) {
            aqiHeatLayer.addTo(map);
        }
        if (aqiMarkerClusterLayer && !map.hasLayer(aqiMarkerClusterLayer)) {
            aqiMarkerClusterLayer.addTo(map);
        } else if (!aqiMarkerClusterLayer && !map.hasLayer(aqiMarkerLayer)) {
            aqiMarkerLayer.addTo(map);
        }

        refreshAqiHeatmapForCurrentZoom();
    } else {
        if (map.hasLayer(aqiHeatLayer)) {
            map.removeLayer(aqiHeatLayer);
        }
        if (aqiMarkerClusterLayer && map.hasLayer(aqiMarkerClusterLayer)) {
            map.removeLayer(aqiMarkerClusterLayer);
        }
        if (map.hasLayer(aqiMarkerLayer)) {
            map.removeLayer(aqiMarkerLayer);
        }

        if (typeof window !== 'undefined' && aqiHeatmapRafId) {
            window.cancelAnimationFrame(aqiHeatmapRafId);
            aqiHeatmapRafId = null;
        }
    }
}

function loadAqiPointsFromZoneData(zoneData) {
    return (Array.isArray(zoneData?.stations) ? zoneData.stations : [])
        .filter((station) => Number.isFinite(Number(station.latitude)) && Number.isFinite(Number(station.longitude)))
        .map((station) => ({
            lat: Number(station.latitude),
            lon: Number(station.longitude),
            aqi: station.aqi,
            name: station.name,
            station
        }));
}

function setPollutionGridFromPoints(points) {
    pollutionGrid.length = 0;
    points.forEach(point => {
        pollutionGrid.push({
            lat: point.lat,
            lon: point.lon,
            value: normalizeAqiValue(point.aqi),
            name: point.name,
            station: point.station || null
        });
    });
}

function applyZoneDataToOverlay(zoneData) {
    const points = loadAqiPointsFromZoneData(zoneData);

    if (points.length === 0) {
        pollutionGrid.length = 0;
        aqiHeatLayer.clearLayers();
        aqiMarkerLayer.clearLayers();
        aqiStationMarkers = [];
        if (aqiMarkerClusterLayer) {
            aqiMarkerClusterLayer.clearLayers();
        }
        return;
    }

    setPollutionGridFromPoints(points);
    drawAqiMarkers();
    refreshAqiHeatmapForCurrentZoom();
}

async function initializeAqiOverlay() {
    try {
        const zoneData = await loadZoneData();
        applyZoneDataToOverlay(zoneData);
    } catch (error) {
        console.error('Failed to initialize desktop AQI overlay:', error);
        aqiHeatLayer.clearLayers();
        aqiMarkerLayer.clearLayers();
    }

    const normalButton = document.getElementById('normalMapBtn');
    const aqiButton = document.getElementById('aqiMapBtn');
    const legend = document.getElementById('aqiLegend');

    function setMapMode(isAqi) {
        setAqiOverlayVisible(isAqi);
        if (normalButton) normalButton.classList.toggle('active', !isAqi);
        if (aqiButton) aqiButton.classList.toggle('active', isAqi);
        if (legend) legend.classList.toggle('hidden', !isAqi);

        if (isAqi) {
            scheduleAqiHeatmapRefresh();
        }
    }

    if (normalButton) {
        normalButton.addEventListener('click', () => setMapMode(false));
    }

    if (aqiButton) {
        aqiButton.addEventListener('click', () => setMapMode(true));
    }

    if (map && typeof map.on === 'function') {
        map.on('zoomend', scheduleAqiHeatmapRefresh);
    }

    setMapMode(false);
}

window.greenRouteAqiDesktop = {
    loadZoneData,
    refreshInBackground: refreshAqiDataInBackground,
    getSnapshot: getAqiZoneSnapshot,
    hasNewerDataThan,
    stopBackgroundRefresh: stopAqiBackgroundRefresh
};

// DRAW POLLUTION
if (typeof map !== "undefined") {
    initializeAqiOverlay();
}

function getPollutionAt(lat, lon) {
    let closest = null;
    let minDist = Infinity;
    for (let i = 0; i < pollutionGrid.length; i++) {
        const cell = pollutionGrid[i];
        const d = Math.abs(cell.lat - lat) + Math.abs(cell.lon - lon);
        if (d < minDist) {
            minDist = d;
            closest = cell;
        }
    }
    if (!closest) {
        return 100;
    }

    return normalizeAqiValue(closest.value);
}
