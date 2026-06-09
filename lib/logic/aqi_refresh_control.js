(function attachAqiRefreshControl(globalScope) {
    const root = globalScope || {};
    const win = root.window && typeof root.window === 'object' ? root.window : root;

    const AQI_ZONE_CACHE_KEY = 'greenRouteAqiZoneCacheV1';
    const AQI_ZONE_CACHE_TTL_MS = 30 * 60 * 1000;

    function getStorage(storageOverride) {
        if (storageOverride) {
            return storageOverride;
        }

        if (win && win.localStorage) {
            return win.localStorage;
        }

        if (root.localStorage) {
            return root.localStorage;
        }

        return null;
    }

    function isPlainObject(value) {
        return !!value && typeof value === 'object' && !Array.isArray(value);
    }

    function normalizeNow(nowOverride) {
        const now = Number(nowOverride);
        return Number.isFinite(now) ? now : Date.now();
    }

    function isAqiZoneCacheRecord(value) {
        return isPlainObject(value)
            && Number.isFinite(Number(value.fetchedAt))
            && Number(value.fetchedAt) > 0
            && isPlainObject(value.data);
    }

    function readAqiZoneCache(options = {}) {
        const {
            storage: storageOverride,
            key = AQI_ZONE_CACHE_KEY
        } = options;

        const storage = getStorage(storageOverride);
        if (!storage) {
            return null;
        }

        try {
            const raw = storage.getItem(key);
            if (!raw) {
                return null;
            }

            const parsed = JSON.parse(raw);
            return isAqiZoneCacheRecord(parsed) ? parsed : null;
        } catch (error) {
            return null;
        }
    }

    function isAqiZoneCacheFresh(record, options = {}) {
        const {
            now,
            maxAgeMs = AQI_ZONE_CACHE_TTL_MS
        } = options;

        if (!isAqiZoneCacheRecord(record)) {
            return false;
        }

        return (normalizeNow(now) - Number(record.fetchedAt)) <= Number(maxAgeMs);
    }

    function readFreshAqiZoneCache(options = {}) {
        const record = readAqiZoneCache(options);
        return isAqiZoneCacheFresh(record, options) ? record : null;
    }

    function writeAqiZoneCache(data, options = {}) {
        const {
            storage: storageOverride,
            key = AQI_ZONE_CACHE_KEY,
            fetchedAt = Date.now()
        } = options;

        if (!isPlainObject(data)) {
            return null;
        }

        const record = {
            fetchedAt: Number(fetchedAt) || Date.now(),
            data
        };

        const storage = getStorage(storageOverride);
        if (!storage) {
            return record;
        }

        try {
            storage.setItem(key, JSON.stringify(record));
        } catch (error) {
            // Ignore storage write failures and still return the fresh in-memory record.
        }

        return record;
    }

    function getNextAqiZoneRefreshDelayMs(record, options = {}) {
        const {
            now,
            maxAgeMs = AQI_ZONE_CACHE_TTL_MS
        } = options;

        if (!isAqiZoneCacheRecord(record)) {
            return Number(maxAgeMs);
        }

        const remainingMs = Number(maxAgeMs) - (normalizeNow(now) - Number(record.fetchedAt));
        return Math.max(0, remainingMs);
    }

    const api = {
        AQI_ZONE_CACHE_KEY,
        AQI_ZONE_CACHE_TTL_MS,
        isAqiZoneCacheRecord,
        readAqiZoneCache,
        readFreshAqiZoneCache,
        writeAqiZoneCache,
        isAqiZoneCacheFresh,
        getNextAqiZoneRefreshDelayMs
    };

    root.greenRouteAqiRefresh = api;
    if (win && win !== root) {
        win.greenRouteAqiRefresh = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
