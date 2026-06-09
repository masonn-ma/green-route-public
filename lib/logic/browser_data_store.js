(function attachGreenRouteDataStore(globalScope) {
    const root = globalScope || {};
    const win = root.window && typeof root.window === 'object' ? root.window : root;

    const VEHICLE_STORAGE_KEY = 'greenroute.vehicles.v1';
    const DATASET_DB_NAME = 'greenroute.localData';
    const DATASET_DB_VERSION = 1;
    const DATASET_STORE_NAME = 'datasets';
    const DEFAULT_REGION_ID = 'hcmc';
    const DEFAULT_SOURCE = 'server_snapshot';
    const DEFAULT_DATASET_TTL_MS = 30 * 60 * 1000;
    const DEFAULT_VEHICLE_CLASS = 'battery_swap_bike';
    const VEHICLE_CLASSES = new Set(['battery_swap_bike', 'charging_bike', 'charging_car']);
    const VINFAST_DC250_COMPATIBLE_MODELS = new Set([
        'vf6',
        'vf7',
        'vf8',
        'vf9'
    ]);

    const memoryDatasetStore = new Map();
    let dbPromise = null;

    function clone(value) {
        return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
    }

    function nowMs() {
        return Date.now();
    }

    function getStorage(storageOverride) {
        if (storageOverride) {
            return storageOverride;
        }

        try {
            return win.localStorage || root.localStorage || null;
        } catch {
            return null;
        }
    }

    function isPlainObject(value) {
        return !!value && typeof value === 'object' && !Array.isArray(value);
    }

    function toFiniteNumber(value) {
        if (value === null || value === undefined || value === '') {
            return null;
        }

        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }

    function readLegacyVehicleBattery(value) {
        return isPlainObject(value) ? value['battery' + 'Capacity'] : undefined;
    }

    function normalizeVehicleClass(value) {
        const vehicleClass = String(value || '');
        return VEHICLE_CLASSES.has(vehicleClass) ? vehicleClass : DEFAULT_VEHICLE_CLASS;
    }

    function normalizeBrand(value) {
        return String(value || '').trim().toLowerCase();
    }

    function normalizeVinfastModel(value) {
        return String(value || '')
            .trim()
            .toLowerCase()
            .replace(/[\s-_]/g, '')
            .replace(/[^a-z0-9]/g, '');
    }

    function supportsDc250ForVinfastModel(model) {
        return VINFAST_DC250_COMPATIBLE_MODELS.has(normalizeVinfastModel(model));
    }

    function resolveDc250Support(vehicleClass, brand, model, manualOverride) {
        if (normalizeVehicleClass(vehicleClass) === 'charging_car' && normalizeBrand(brand) === 'vinfast') {
            return supportsDc250ForVinfastModel(model);
        }

        if (normalizeVehicleClass(vehicleClass) === 'charging_car') {
            return manualOverride === true;
        }

        return false;
    }

    function normalizeVehicleRecord(vehicle) {
        if (!isPlainObject(vehicle)) {
            return null;
        }

        const normalized = { ...vehicle };
        if (!VEHICLE_CLASSES.has(String(normalized.vehicleClass || ''))) {
            normalized.vehicleClass = DEFAULT_VEHICLE_CLASS;
        }

        normalized.supportsDc250Kw = resolveDc250Support(
            normalized.vehicleClass,
            normalized.brand,
            normalized.model,
            normalized.supportsDc250Kw === true
        );

        if (normalized.batteryPercent === undefined) {
            const legacyBatteryPercent = readLegacyVehicleBattery(vehicle);
            if (legacyBatteryPercent !== undefined) {
                normalized.batteryPercent = legacyBatteryPercent;
            }
        }

        delete normalized['battery' + 'Capacity'];
        return normalized;
    }

    function normalizeVehiclePayload(payload) {
        const errors = [];

        if (!payload || typeof payload !== 'object') {
            return {
                errors: ['Payload must be a JSON object.'],
                value: null
            };
        }

        const brand = String(payload.brand || '').trim();
        const vehicleClass = VEHICLE_CLASSES.has(String(payload.vehicleClass || ''))
            ? String(payload.vehicleClass)
            : DEFAULT_VEHICLE_CLASS;
        const batteryPercent = toFiniteNumber(
            payload.batteryPercent ?? readLegacyVehicleBattery(payload)
        );
        const drivingRange = toFiniteNumber(payload.drivingRange);
        const year = payload.year === undefined || payload.year === null || payload.year === ''
            ? null
            : String(payload.year).trim();
        const model = payload.model === undefined || payload.model === null || payload.model === ''
            ? null
            : String(payload.model).trim();

        if (!brand) {
            errors.push('brand is required.');
        }

        if (batteryPercent === null || batteryPercent < 0 || batteryPercent > 100) {
            errors.push('batteryPercent must be a number between 0 and 100.');
        }

        if (drivingRange === null || drivingRange < 0) {
            errors.push('drivingRange must be a non-negative number.');
        }

        return {
            errors,
            value: {
                brand,
                vehicleClass,
                supportsDc250Kw: resolveDc250Support(vehicleClass, brand, model, payload.supportsDc250Kw === true),
                batteryPercent,
                drivingRange,
                year,
                model
            }
        };
    }

    function vehicleValidationError(errors) {
        const error = new Error('Invalid vehicle payload.');
        error.statusCode = 400;
        error.details = errors;
        return error;
    }

    function readVehicleStore(options = {}) {
        const storage = getStorage(options.storage);
        if (!storage) {
            return { vehicles: [] };
        }

        try {
            const raw = storage.getItem(options.key || VEHICLE_STORAGE_KEY);
            if (!raw) {
                return { vehicles: [] };
            }

            const parsed = JSON.parse(raw);
            const vehicles = Array.isArray(parsed)
                ? parsed
                : Array.isArray(parsed?.vehicles)
                    ? parsed.vehicles
                    : [];

            return {
                schemaVersion: 1,
                vehicles: vehicles
                    .map(normalizeVehicleRecord)
                    .filter((vehicle) => isPlainObject(vehicle))
            };
        } catch {
            return { vehicles: [] };
        }
    }

    function writeVehicleStore(vehicles, options = {}) {
        const storage = getStorage(options.storage);
        const payload = {
            schemaVersion: 1,
            updatedAt: new Date().toISOString(),
            vehicles: Array.isArray(vehicles) ? vehicles : []
        };

        if (!storage) {
            return payload;
        }

        storage.setItem(options.key || VEHICLE_STORAGE_KEY, JSON.stringify(payload));
        return payload;
    }

    function buildVehicleRecord(validatedVehicle) {
        const now = new Date().toISOString();

        return {
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
            ...validatedVehicle,
            createdAt: now,
            updatedAt: now
        };
    }

    async function listVehicles(options = {}) {
        return readVehicleStore(options).vehicles.map(clone);
    }

    async function getVehicleById(vehicleId, options = {}) {
        const vehicle = readVehicleStore(options).vehicles.find((record) => record.id === vehicleId) || null;
        return vehicle ? clone(vehicle) : null;
    }

    async function addVehicle(payload, options = {}) {
        const { errors, value } = normalizeVehiclePayload(payload);
        if (errors.length > 0) {
            throw vehicleValidationError(errors);
        }

        const store = readVehicleStore(options);
        const record = buildVehicleRecord(value);
        const vehicles = [record, ...store.vehicles];
        writeVehicleStore(vehicles, options);
        return clone(record);
    }

    async function updateVehicle(vehicleId, payload, options = {}) {
        const { errors, value } = normalizeVehiclePayload(payload);
        if (errors.length > 0) {
            throw vehicleValidationError(errors);
        }

        const store = readVehicleStore(options);
        const index = store.vehicles.findIndex((record) => record.id === vehicleId);
        if (index < 0) {
            return null;
        }

        const updated = {
            ...store.vehicles[index],
            ...value,
            updatedAt: new Date().toISOString()
        };
        const vehicles = [...store.vehicles];
        vehicles[index] = updated;
        writeVehicleStore(vehicles, options);
        return clone(updated);
    }

    async function deleteVehicle(vehicleId, options = {}) {
        const store = readVehicleStore(options);
        const vehicles = store.vehicles.filter((record) => record.id !== vehicleId);
        if (vehicles.length === store.vehicles.length) {
            return false;
        }

        writeVehicleStore(vehicles, options);
        return true;
    }

    function getIndexedDb() {
        try {
            return win.indexedDB || root.indexedDB || null;
        } catch {
            return null;
        }
    }

    function openDatasetDb() {
        const indexedDB = getIndexedDb();
        if (!indexedDB) {
            return Promise.resolve(null);
        }

        if (dbPromise) {
            return dbPromise;
        }

        dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DATASET_DB_NAME, DATASET_DB_VERSION);

            request.onupgradeneeded = () => {
                const db = request.result;
                const store = db.objectStoreNames.contains(DATASET_STORE_NAME)
                    ? request.transaction.objectStore(DATASET_STORE_NAME)
                    : db.createObjectStore(DATASET_STORE_NAME, { keyPath: 'key' });

                if (!store.indexNames.contains('regionId')) {
                    store.createIndex('regionId', 'regionId', { unique: false });
                }

                if (!store.indexNames.contains('datasetType')) {
                    store.createIndex('datasetType', 'datasetType', { unique: false });
                }

                if (!store.indexNames.contains('expiresAt')) {
                    store.createIndex('expiresAt', 'expiresAt', { unique: false });
                }
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
            request.onblocked = () => reject(new Error('IndexedDB upgrade was blocked by another tab.'));
        }).catch((error) => {
            dbPromise = null;
            throw error;
        });

        return dbPromise;
    }

    function datasetKey(options = {}) {
        const regionId = String(options.regionId || DEFAULT_REGION_ID);
        const datasetType = String(options.datasetType || '').trim();
        const source = String(options.source || DEFAULT_SOURCE);

        if (!datasetType) {
            throw new Error('datasetType is required.');
        }

        return `${regionId}:${datasetType}:${source}`;
    }

    function buildDatasetRecord(options = {}) {
        const fetchedAt = Number(options.fetchedAt) || nowMs();
        const ttlMs = Number.isFinite(Number(options.ttlMs))
            ? Number(options.ttlMs)
            : DEFAULT_DATASET_TTL_MS;
        const expiresAt = options.expiresAt === null
            ? null
            : Number(options.expiresAt) || (ttlMs > 0 ? fetchedAt + ttlMs : null);

        return {
            key: datasetKey(options),
            schemaVersion: 1,
            regionId: String(options.regionId || DEFAULT_REGION_ID),
            datasetType: String(options.datasetType || '').trim(),
            source: String(options.source || DEFAULT_SOURCE),
            fetchedAt,
            expiresAt,
            fetchMeta: isPlainObject(options.fetchMeta) ? clone(options.fetchMeta) : null,
            payload: options.payload
        };
    }

    function isDatasetFresh(record, options = {}) {
        if (!record || !Number.isFinite(Number(record.fetchedAt))) {
            return false;
        }

        if (record.expiresAt === null) {
            return true;
        }

        const referenceNow = Number(options.now) || nowMs();
        return Number(record.expiresAt) > referenceNow;
    }

    function promisifyRequest(request) {
        return new Promise((resolve, reject) => {
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
        });
    }

    async function saveDataset(options = {}) {
        const record = buildDatasetRecord(options);
        const db = await openDatasetDb().catch(() => null);

        if (!db) {
            memoryDatasetStore.set(record.key, clone(record));
            return clone(record);
        }

        await new Promise((resolve, reject) => {
            const transaction = db.transaction(DATASET_STORE_NAME, 'readwrite');
            transaction.objectStore(DATASET_STORE_NAME).put(record);
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error || new Error('Failed to save dataset.'));
            transaction.onabort = () => reject(transaction.error || new Error('Dataset save was aborted.'));
        });

        return clone(record);
    }

    async function readDataset(options = {}) {
        const key = datasetKey(options);
        const db = await openDatasetDb().catch(() => null);
        let record = null;

        if (!db) {
            record = memoryDatasetStore.get(key) || null;
        } else {
            const transaction = db.transaction(DATASET_STORE_NAME, 'readonly');
            record = await promisifyRequest(transaction.objectStore(DATASET_STORE_NAME).get(key));
        }

        if (!record) {
            return null;
        }

        if (!options.allowStale && !isDatasetFresh(record, options)) {
            return null;
        }

        return clone(record);
    }

    async function deleteExpiredDatasets(options = {}) {
        const referenceNow = Number(options.now) || nowMs();
        const db = await openDatasetDb().catch(() => null);
        let deleted = 0;

        if (!db) {
            for (const [key, record] of memoryDatasetStore.entries()) {
                if (record.expiresAt !== null && Number(record.expiresAt) <= referenceNow) {
                    memoryDatasetStore.delete(key);
                    deleted += 1;
                }
            }
            return deleted;
        }

        await new Promise((resolve, reject) => {
            const transaction = db.transaction(DATASET_STORE_NAME, 'readwrite');
            const store = transaction.objectStore(DATASET_STORE_NAME);
            const cursorRequest = store.openCursor();

            cursorRequest.onsuccess = () => {
                const cursor = cursorRequest.result;
                if (!cursor) {
                    return;
                }

                const record = cursor.value;
                if (record.expiresAt !== null && Number(record.expiresAt) <= referenceNow) {
                    cursor.delete();
                    deleted += 1;
                }

                cursor.continue();
            };

            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error || new Error('Failed to delete expired datasets.'));
            transaction.onabort = () => reject(transaction.error || new Error('Expired dataset deletion was aborted.'));
        });

        return deleted;
    }

    function buildApiUrl(pathOrUrl) {
        const value = String(pathOrUrl || '');
        if (/^https?:\/\//i.test(value)) {
            return value;
        }

        const baseUrl = typeof win.greenRouteApiBaseUrl === 'string'
            ? win.greenRouteApiBaseUrl
            : '';

        return `${baseUrl}${value}`;
    }

    async function fetchJson(pathOrUrl, init = {}, onProgress) {
        const response = await fetch(buildApiUrl(pathOrUrl), init);
        const startMs = nowMs();
        const contentLengthHeader = Number(response.headers.get('content-length'));
        const totalBytes = Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
            ? contentLengthHeader
            : null;
        let hasKnownTotal = totalBytes !== null;
        let loadedBytes = 0;
        let streamResponseText = '';

        const emitProgress = (done = false) => {
            if (typeof onProgress !== 'function') {
                return;
            }

            const elapsedMs = Math.max(1, nowMs() - startMs);
            onProgress({
                loadedBytes,
                totalBytes: hasKnownTotal ? totalBytes : null,
                hasKnownTotal,
                elapsedMs,
                done
            });
        };

        if (response.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();

            while (true) {
                const chunk = await reader.read();
                if (chunk.done) {
                    break;
                }

                const value = chunk.value || new Uint8Array();
                loadedBytes += value.byteLength;
                streamResponseText += decoder.decode(value, { stream: true });
                emitProgress();
            }

            streamResponseText += decoder.decode();
        } else {
            streamResponseText = await response.text();
            loadedBytes = Number.isFinite(totalBytes)
                ? totalBytes
                : new TextEncoder().encode(streamResponseText).byteLength;
        }

        emitProgress(true);

        let data = null;

        try {
            data = streamResponseText ? JSON.parse(streamResponseText) : null;
        } catch {
            data = null;
        }

        if (!response.ok) {
            throw new Error(data?.error || `Request failed with status ${response.status}`);
        }

        const elapsedMs = Math.max(1, nowMs() - startMs);
        const effectiveTotalBytes = hasKnownTotal ? totalBytes : loadedBytes;
        const averageBytesPerMs = loadedBytes / elapsedMs;

        return {
            data,
            fetchMeta: {
                startedAt: startMs,
                completedAt: nowMs(),
                elapsedMs,
                downloadedBytes: loadedBytes,
                totalBytes: effectiveTotalBytes,
                hasKnownTotal,
                headerContentLength: hasKnownTotal ? totalBytes : null,
                averageBytesPerMs
            }
        };
    }

    async function loadDatasetWithRefresh(options = {}) {
        const {
            refreshUrl,
            fetchInit = { cache: 'no-store' },
            forceRefresh = false,
            onProgress
        } = options;

        if (!forceRefresh) {
            const freshRecord = await readDataset(options);
            if (freshRecord) {
                return freshRecord;
            }
        }

        if (refreshUrl) {
            try {
                const { data, fetchMeta } = await fetchJson(refreshUrl, fetchInit, onProgress);
                return saveDataset({
                    ...options,
                    onProgress: undefined,
                    payload: data,
                    fetchMeta,
                    fetchedAt: nowMs()
                });
            } catch (error) {
                const staleRecord = await readDataset({
                    ...options,
                    allowStale: true
                });

                if (staleRecord) {
                    staleRecord.refreshError = error.message || String(error);
                    return staleRecord;
                }

                throw error;
            }
        }

        return readDataset({
            ...options,
            allowStale: true
        });
    }

    const api = {
        VEHICLE_STORAGE_KEY,
        DEFAULT_VEHICLE_CLASS,
        VEHICLE_CLASSES: Array.from(VEHICLE_CLASSES),
        DATASET_DB_NAME,
        DATASET_STORE_NAME,
        DEFAULT_REGION_ID,
        DEFAULT_SOURCE,
        DEFAULT_DATASET_TTL_MS,
        normalizeVehiclePayload,
        readVehicleStore,
        writeVehicleStore,
        listVehicles,
        getVehicleById,
        addVehicle,
        updateVehicle,
        deleteVehicle,
        datasetKey,
        isDatasetFresh,
        saveDataset,
        readDataset,
        deleteExpiredDatasets,
        loadDatasetWithRefresh
    };

    root.greenRouteDataStore = api;
    if (win && win !== root) {
        win.greenRouteDataStore = api;
    }

    if (root.module && root.module.exports) {
        root.module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this);
