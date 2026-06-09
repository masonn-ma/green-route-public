const directionContext = {
    startLocation: null,
    endLocation: null,
    directionOptions: {}
};

function cloneDirectionLocation(location) {
    if (!location) return null;
    return {
        lat: location.lat,
        lon: location.lon,
        display_name: location.display_name,
        type: location.type
    };
}

function getDirectionContext() {
    return {
        startLocation: cloneDirectionLocation(directionContext.startLocation),
        endLocation: cloneDirectionLocation(directionContext.endLocation),
        directionOptions: { ...directionContext.directionOptions }
    };
}

function assignDirectionLocation(endpoint, location) {
    if (endpoint !== 'start' && endpoint !== 'end') {
        throw new Error('endpoint must be "start" or "end"');
    }

    const clonedLocation = cloneDirectionLocation(location);
    if (endpoint === 'start') {
        directionContext.startLocation = clonedLocation;
        console.log('[direction] start location assigned:', clonedLocation);
        return;
    }

    directionContext.endLocation = clonedLocation;
    console.log('[direction] end location assigned:', clonedLocation);
}

function updateDirectionOptions(options) {
    directionContext.directionOptions = {
        ...directionContext.directionOptions,
        ...(options || {})
    };

    console.log('[direction] options updated:', directionContext.directionOptions);
}

function logDirectionContext() {
    console.log('[direction] current context:', getDirectionContext());
}

async function setDirectionLocationFromInput(endpoint, inputText) {
    if (typeof window.queryLocationData !== 'function') {
        throw new Error('queryLocationData is not available. Load location_search.js before direction_logic.js.');
    }

    const query = String(inputText || '').trim();
    if (query.length < 2) {
        console.log('[direction] query too short. Need at least 2 characters.');
        return null;
    }

    console.log(`[direction] querying location for ${endpoint}: "${query}"`);
    const results = await window.queryLocationData(query);

    if (!results.length) {
        console.log(`[direction] no results for ${endpoint} query.`);
        return null;
    }

    const firstResult = results[0];
    assignDirectionLocation(endpoint, firstResult);
    return cloneDirectionLocation(firstResult);
}

async function setStartLocationFromInput(inputText) {
    return setDirectionLocationFromInput('start', inputText);
}

async function setEndLocationFromInput(inputText) {
    return setDirectionLocationFromInput('end', inputText);
}

function setStartLocationFromLatestSearch() {
    if (typeof window.getLatestLocationData !== 'function') {
        throw new Error('getLatestLocationData is not available.');
    }

    const latest = window.getLatestLocationData();
    if (!latest) {
        console.log('[direction] no latest saved location to use as start.');
        return null;
    }

    assignDirectionLocation('start', latest);
    return cloneDirectionLocation(latest);
}

function setEndLocationFromLatestSearch() {
    if (typeof window.getLatestLocationData !== 'function') {
        throw new Error('getLatestLocationData is not available.');
    }

    const latest = window.getLatestLocationData();
    if (!latest) {
        console.log('[direction] no latest saved location to use as end.');
        return null;
    }

    assignDirectionLocation('end', latest);
    return cloneDirectionLocation(latest);
}

window.getDirectionContext = getDirectionContext;
window.assignDirectionLocation = assignDirectionLocation;
window.updateDirectionOptions = updateDirectionOptions;
window.logDirectionContext = logDirectionContext;
window.setDirectionLocationFromInput = setDirectionLocationFromInput;
window.setStartLocationFromInput = setStartLocationFromInput;
window.setEndLocationFromInput = setEndLocationFromInput;
window.setStartLocationFromLatestSearch = setStartLocationFromLatestSearch;
window.setEndLocationFromLatestSearch = setEndLocationFromLatestSearch;
