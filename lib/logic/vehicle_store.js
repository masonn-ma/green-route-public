const fs = require('fs/promises');
const path = require('path');

const VEHICLE_DATA_PATH = path.join(__dirname, '..', '..', 'bin', 'oldData', 'vehicles.json');
const DEFAULT_VEHICLE_CLASS = 'battery_swap_bike';
const VEHICLE_CLASSES = new Set(['battery_swap_bike', 'charging_bike', 'charging_car']);
const VINFAST_DC250_COMPATIBLE_MODELS = new Set([
    'vf6',
    'vf7',
    'vf8',
    'vf9'
]);

function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function readLegacyVehicleBattery(value) {
    return value && typeof value === 'object' ? value['battery' + 'Capacity'] : undefined;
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
    if (!vehicle || typeof vehicle !== 'object' || Array.isArray(vehicle)) {
        return null;
    }

    const normalized = { ...vehicle };
    normalized.vehicleClass = normalizeVehicleClass(normalized.vehicleClass);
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

function validateVehiclePayload(payload) {
    const errors = [];

    if (!payload || typeof payload !== 'object') {
        return ['Payload must be a JSON object.'];
    }

    const brand = String(payload.brand || '').trim();
    const vehicleClass = normalizeVehicleClass(payload.vehicleClass);
    const batteryPercent = toFiniteNumber(payload.batteryPercent ?? readLegacyVehicleBattery(payload));
    const drivingRange = toFiniteNumber(payload.drivingRange);
    const year = payload.year === undefined || payload.year === null || payload.year === ''
        ? null
        : String(payload.year).trim();
    const model = payload.model === undefined || payload.model === null || payload.model === ''
        ? null
        : String(payload.model).trim();

    if (!brand) {
        errors.push('Brand is required.');
    }

    if (batteryPercent === null || batteryPercent < 0 || batteryPercent > 100) {
        errors.push('Battery percentage must be a number between 0 and 100.');
    }

    if (drivingRange === null || drivingRange < 0) {
        errors.push('Driving range must be a non-negative number.');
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

async function ensureStoreExists() {
    try {
        await fs.access(VEHICLE_DATA_PATH);
    } catch {
        await fs.mkdir(path.dirname(VEHICLE_DATA_PATH), { recursive: true });
        await fs.writeFile(VEHICLE_DATA_PATH, JSON.stringify({ vehicles: [] }, null, 2), 'utf8');
    }
}

async function readStore() {
    await ensureStoreExists();
    const raw = await fs.readFile(VEHICLE_DATA_PATH, 'utf8');
    const parsed = JSON.parse(raw);

    if (!parsed || !Array.isArray(parsed.vehicles)) {
        return { vehicles: [] };
    }

    return {
        ...parsed,
        vehicles: parsed.vehicles.map(normalizeVehicleRecord).filter(Boolean)
    };
}

async function writeStore(store) {
    await fs.writeFile(VEHICLE_DATA_PATH, JSON.stringify(store, null, 2), 'utf8');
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

async function listVehicles() {
    const store = await readStore();
    return store.vehicles;
}

async function getVehicleById(vehicleId) {
    const store = await readStore();
    return store.vehicles.find((vehicle) => vehicle.id === vehicleId) || null;
}

async function addVehicle(payload) {
    const { errors, value } = validateVehiclePayload(payload);

    if (errors.length > 0) {
        const error = new Error('Invalid vehicle payload.');
        error.statusCode = 400;
        error.details = errors;
        throw error;
    }

    const store = await readStore();
    const record = buildVehicleRecord(value);
    store.vehicles.unshift(record);
    await writeStore(store);

    return record;
}

async function updateVehicle(vehicleId, payload) {
    const { errors, value } = validateVehiclePayload(payload);

    if (errors.length > 0) {
        const error = new Error('Invalid vehicle payload.');
        error.statusCode = 400;
        error.details = errors;
        throw error;
    }

    const store = await readStore();
    const index = store.vehicles.findIndex((vehicle) => vehicle.id === vehicleId);

    if (index < 0) {
        return null;
    }

    const updated = {
        ...store.vehicles[index],
        ...value,
        updatedAt: new Date().toISOString()
    };

    store.vehicles[index] = updated;
    await writeStore(store);

    return updated;
}

async function deleteVehicle(vehicleId) {
    const store = await readStore();
    const beforeCount = store.vehicles.length;
    store.vehicles = store.vehicles.filter((vehicle) => vehicle.id !== vehicleId);

    if (store.vehicles.length === beforeCount) {
        return false;
    }

    await writeStore(store);
    return true;
}

module.exports = {
    listVehicles,
    getVehicleById,
    addVehicle,
    updateVehicle,
    deleteVehicle
};
