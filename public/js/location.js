// location.js
let userMarker = null;
const USER_LOCATION_STORAGE_KEY = 'greenRouteUserLocationV1';
const USER_LOCATION_MAX_AGE_MS = 30 * 60 * 1000;

// Note: This file assumes `map` is already initialized by map.js and available in the global scope.
function isValidLocation(location) {
    return !!location
        && Number.isFinite(location.latitude)
        && Number.isFinite(location.longitude)
        && location.latitude >= -90
        && location.latitude <= 90
        && location.longitude >= -180
        && location.longitude <= 180;
}

// Persists the user's location in localStorage with a timestamp for freshness checks later.
function saveUserLocation(location) {
    if (!isValidLocation(location)) return;

    const payload = {
        lat: Number(location.latitude),
        lon: Number(location.longitude),
        updatedAt: Date.now(),
        source: location.source || 'geolocation'
    };

    try {
        localStorage.setItem(USER_LOCATION_STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
        console.warn('Unable to persist user location:', err);
    }
}

// Loads the user's location from localStorage if it's still fresh enough based on the provided max age.
function loadUserLocation(maxAgeMs = USER_LOCATION_MAX_AGE_MS) {
    try {
        const raw = localStorage.getItem(USER_LOCATION_STORAGE_KEY);
        if (!raw) return null;

        const parsed = JSON.parse(raw);
        const updatedAt = Number(parsed.updatedAt) || 0;
        const isFreshEnough = maxAgeMs <= 0 || (Date.now() - updatedAt) <= maxAgeMs;

        if (!isFreshEnough) return null;

        const location = {
            latitude: Number(parsed.lat),
            longitude: Number(parsed.lon),
            source: parsed.source || 'storage'
        };

        return isValidLocation(location) ? location : null;
    } catch (err) {
        console.warn('Unable to read stored user location:', err);
        return null;
    }
}

// Clears the stored user location from localStorage, useful for testing or if the user wants to reset their location data.
function clearUserLocation() {
    try {
        localStorage.removeItem(USER_LOCATION_STORAGE_KEY);
    } catch (err) {
        console.warn('Unable to clear stored user location:', err);
    }
}

// Renders a marker on the map at the specified latitude and longitude, optionally centering the map on that location.
function renderUserLocationMarker(latitude, longitude, shouldCenter = true) {
    if (typeof map === 'undefined') return;

    if (userMarker) {
        map.removeLayer(userMarker);
    }

    const halo = L.circleMarker([latitude, longitude], {
        radius: 20,
        color: '#2563eb',
        weight: 2,
        opacity: 0.3,
        fillColor: '#2563eb',
        fillOpacity: 0.12
    });

    const core = L.circleMarker([latitude, longitude], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 0.96
    });

    userMarker = L.layerGroup([halo, core]).addTo(map);

    if (shouldCenter) {
        map.setView([latitude, longitude], 15);
    }
}

// Main function to retrieve the user's location using the Geolocation API, with options to control behavior and fallback to stored location if available and fresh enough.
function locateUser(options = {}) {
    const {
        shouldCenter = true,
        forceRefresh = false,
        silent = false
    } = options;

    if (!forceRefresh) {
        const stored = loadUserLocation();
        if (stored) {
            renderUserLocationMarker(stored.latitude, stored.longitude, shouldCenter);
        }
    }

    if (!navigator.geolocation) {
        if (!silent) window.showToast ? window.showToast('Geolocation not supported', 'error') : alert('Geolocation not supported');
        return;
    }

    navigator.geolocation.getCurrentPosition(
        pos => {
            const { latitude, longitude } = pos.coords;

            saveUserLocation({ latitude, longitude, source: 'geolocation' });
            renderUserLocationMarker(latitude, longitude, shouldCenter);
        },
        err => {
            if (!silent) {
                const msg = err && err.code === 1 ? 'Location access denied' : 'Could not get location';
                window.showToast ? window.showToast(msg, 'error') : alert(msg);
            }
        },
        {
            enableHighAccuracy: false,
            timeout: 10000,
            maximumAge: USER_LOCATION_MAX_AGE_MS
        }
    );
}

// Button click
const locateBtn = document.getElementById("locateBtn");
if (locateBtn) {
    locateBtn.addEventListener("click", () => locateUser({ shouldCenter: true, forceRefresh: true }));
}

// Auto retrieve location on initial load and keep stored fallback available.
locateUser({ shouldCenter: false, forceRefresh: false, silent: true });

// Expose helpers so other scripts can reuse location state later.
window.greenRouteLocation = {
    locateUser,
    loadUserLocation,
    saveUserLocation,
    clearUserLocation
};