/* Console commands to test local storage 
 * saveCurrentDirectionTripToHistory()
 * addDirectionTripToHistory(customTrip)
 * getDirectionTripHistory()
 * printDirectionTripHistory()
 * clearDirectionTripHistory()
 * removeOldestDirectionTripFromHistory() 
*/

const DIRECTION_TRIP_HISTORY_KEY = 'greenroute.directionTripHistory';
const DIRECTION_TRIP_HISTORY_LIMIT = 3;

function cloneDirectionLocation(location) {
    if (!location) return null;
    return {
        lat: location.lat,
        lon: location.lon,
        display_name: location.display_name,
        type: location.type
    };
}

function cloneDirectionTrip(trip) {
    if (!trip) return null;

    return {
        startLocation: cloneDirectionLocation(trip.startLocation),
        endLocation: cloneDirectionLocation(trip.endLocation),
        directionOptions: { ...(trip.directionOptions || {}) },
        addedAt: trip.addedAt
    };
}

function getDirectionTripHistory() {
    if (typeof window.localStorage === 'undefined') {
        return [];
    }

    try {
        const rawHistory = window.localStorage.getItem(DIRECTION_TRIP_HISTORY_KEY);
        const parsedHistory = rawHistory ? JSON.parse(rawHistory) : [];
        return Array.isArray(parsedHistory) ? parsedHistory.map(cloneDirectionTrip).filter(Boolean) : [];
    } catch (error) {
        console.warn('[direction] failed to read trip history from localStorage:', error);
        return [];
    }
}

function saveDirectionTripHistory(history) {
    if (typeof window.localStorage === 'undefined') {
        throw new Error('localStorage is not available in this browser context.');
    }

    window.localStorage.setItem(DIRECTION_TRIP_HISTORY_KEY, JSON.stringify(history));
}

function buildDirectionTripSnapshot(directionTrip) {
    const sourceTrip = directionTrip && typeof directionTrip === 'object'
        ? directionTrip
        : (typeof window.getDirectionContext === 'function' ? window.getDirectionContext() : null);

    return {
        startLocation: cloneDirectionLocation(sourceTrip && sourceTrip.startLocation),
        endLocation: cloneDirectionLocation(sourceTrip && sourceTrip.endLocation),
        directionOptions: { ...((sourceTrip && sourceTrip.directionOptions) || {}) },
        addedAt: new Date().toISOString()
    };
}

function addDirectionTripToHistory(directionTrip) {
    const snapshot = buildDirectionTripSnapshot(directionTrip);
    const history = getDirectionTripHistory();

    // Replace this console-driven helper with your UI save action once the route summary exists.
    history.unshift(snapshot);

    // Keep only the three most recent trips so the storage stays small and predictable.
    const trimmedHistory = history.slice(0, DIRECTION_TRIP_HISTORY_LIMIT);
    saveDirectionTripHistory(trimmedHistory);

    console.log('[direction] trip saved to localStorage:', snapshot);
    console.log('[direction] current trip history:', trimmedHistory);

    return cloneDirectionTrip(snapshot);
}

function removeOldestDirectionTripFromHistory() {
    const history = getDirectionTripHistory();
    if (history.length === 0) {
        console.log('[direction] no stored trips to remove.');
        return [];
    }

    const trimmedHistory = history.slice(0, DIRECTION_TRIP_HISTORY_LIMIT);
    saveDirectionTripHistory(trimmedHistory);
    console.log('[direction] trip history refreshed:', trimmedHistory);
    return trimmedHistory.map(cloneDirectionTrip);
}

function clearDirectionTripHistory() {
    if (typeof window.localStorage === 'undefined') {
        throw new Error('localStorage is not available in this browser context.');
    }

    window.localStorage.removeItem(DIRECTION_TRIP_HISTORY_KEY);
    console.log('[direction] trip history cleared.');
}

function printDirectionTripHistory() {
    const history = getDirectionTripHistory();
    console.log('[direction] stored trip history:', history);
    return history;
}

function saveCurrentDirectionTripToHistory() {
    return addDirectionTripToHistory();
}

window.getDirectionTripHistory = getDirectionTripHistory;
window.addDirectionTripToHistory = addDirectionTripToHistory;
window.saveCurrentDirectionTripToHistory = saveCurrentDirectionTripToHistory;
window.printDirectionTripHistory = printDirectionTripHistory;
window.clearDirectionTripHistory = clearDirectionTripHistory;
window.removeOldestDirectionTripFromHistory = removeOldestDirectionTripFromHistory;