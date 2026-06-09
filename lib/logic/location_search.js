const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';
let searchResultMarker = null;
let searchDebounceTimer = null;
let latestSearchToken = 0;
let currentActiveSearchInput = 'searchInput';

const locationSearchContext = {
    latestQuery: '',
    latestResults: [],
    latestLocation: null
};

function cloneLocation(loc) {
    if (!loc) return null;
    return {
        lat: loc.lat,
        lon: loc.lon,
        display_name: loc.display_name,
        type: loc.type
    };
}

function getLocationSearchContext() {
    return {
        latestQuery: locationSearchContext.latestQuery,
        latestResults: locationSearchContext.latestResults.map((item) => cloneLocation(item)),
        latestLocation: cloneLocation(locationSearchContext.latestLocation)
    };
}

function updateLatestLocationContext(query, results) {
    locationSearchContext.latestQuery = query;
    locationSearchContext.latestResults = results.map((item) => cloneLocation(item));
    locationSearchContext.latestLocation = results.length > 0 ? cloneLocation(results[0]) : null;
}

function logLatestLocationContext() {
    console.log('[search] latest saved location context:', getLocationSearchContext());
}

function getLocationTitle(displayName) {
    const name = String(displayName || '').trim();
    if (!name) return 'Selected Place';

    return name.split(',')[0].trim() || 'Selected Place';
}

function updateLocationDetailsCard(result) {
    const detailPanel = document.querySelector('.detailsBox');
    const locationCard = document.getElementById('locationDetailCard');
    const titleEl = document.getElementById('locationDetailTitle');
    const addressEl = document.getElementById('locationDetailAddress');
    const hoursEl = document.getElementById('locationDetailHours');
    const directionBtn = document.getElementById('locationDetailDirectionBtn');

    if (!detailPanel || !locationCard) return;

    const chargingCard = detailPanel.querySelector('.charging');
    if (chargingCard) chargingCard.style.display = 'none';

    locationCard.style.display = 'block';

    if (titleEl) {
        titleEl.textContent = getLocationTitle(result.display_name);
    }

    if (addressEl) {
        addressEl.textContent = result.display_name || 'Address unavailable';
    }

    if (hoursEl) {
        hoursEl.textContent = 'Not available';
    }

    if (directionBtn) {
        directionBtn.onclick = (e) => {
            e.preventDefault();

            const destInput = document.getElementById('destInput');
            if (destInput) {
                destInput.value = result.display_name || '';
            }

            const searchInfo = document.getElementById('search-info');
            if (searchInfo) searchInfo.classList.remove('show');

            const directionInfo = document.getElementById('direction-info');
            const menuBtn = document.getElementById('menuBtn');
            const menuDropdown = document.getElementById('dropdown');
            const modalBackdrop = document.getElementById('modal-backdrop');

            if (menuBtn) menuBtn.style.display = 'none';
            if (menuDropdown) menuDropdown.classList.add('show');
            if (directionInfo) directionInfo.classList.add('show');
            if (modalBackdrop) modalBackdrop.classList.add('show');
        };
    }

    detailPanel.classList.remove('hidden');
    document.body.classList.add('details-open');
}

function renderSearchInfo(result) {
    const searchInfo = document.getElementById('search-info');
    if (!searchInfo) return;

    searchInfo.innerHTML = `
        <div class="search-result-item">
            <div class="search-result-title">${result.display_name}</div>
            <button class="direction-btn" id="directionFromSearch">🧭 Set as Destination</button>
        </div>
    `;
    searchInfo.classList.add('show');

    const directionBtn = document.getElementById('directionFromSearch');
    if (directionBtn) {
        directionBtn.onclick = (e) => {
            e.preventDefault();

            const destInput = document.getElementById('destInput');
            if (destInput) {
                destInput.value = result.display_name;
            }

            const startInput = document.getElementById('startInput');

            // Auto-fill start field with user location if available and empty
            if (startInput && !startInput.value.trim()) {
                let userLocation = null;

                // Try to get user location from location helpers
                try {
                    if (window.greenRouteLocation && typeof window.greenRouteLocation.loadUserLocation === 'function') {
                        userLocation = window.greenRouteLocation.loadUserLocation();
                    }
                } catch (e) {
                    console.warn('[location_search] Error loading user location from greenRouteLocation:', e);
                }

                // Fallback to app instance user location
                if (!userLocation && window.greenRouteApp && window.greenRouteApp.userLocation) {
                    try {
                        userLocation = {
                            lat: window.greenRouteApp.userLocation.lat,
                            lon: window.greenRouteApp.userLocation.lon
                        };
                    } catch (e) {
                        console.warn('[location_search] Error accessing greenRouteApp.userLocation:', e);
                    }
                }

                // Set start field if location is available
                if (userLocation && typeof userLocation.lat === 'number' && typeof userLocation.lon === 'number') {
                    try {
                        startInput.value = `Current Location (${userLocation.lat.toFixed(4)}, ${userLocation.lon.toFixed(4)})`;
                    } catch (e) {
                        console.warn('[location_search] Error formatting location:', e);
                        startInput.value = 'Current Location';
                    }
                } else if (!startInput.value.trim()) {
                    startInput.value = 'Current Location';
                }
            }

            const searchInfo = document.getElementById('search-info');
            searchInfo.classList.remove('show');

            const directionInfo = document.getElementById('direction-info');
            const menuBtn = document.getElementById('menuBtn');
            const menuDropdown = document.getElementById('dropdown');
            const modalBackdrop = document.getElementById('modal-backdrop');

            if (menuBtn) menuBtn.style.display = 'none';
            if (menuDropdown) menuDropdown.classList.add('show');
            if (directionInfo) directionInfo.classList.add('show');
        };
    }
}

function handleResolvedSearchResult(result, options = {}) {
    const shouldRenderMarker = options.renderMarker !== false;

    if (shouldRenderMarker) {
        renderFirstResultMarker([result]);
    }

    renderSearchInfo(result);
    updateLocationDetailsCard(result);
}

/* -------------------------------------- SEARCH --------------------------------------------- */

/**
 * Query Nominatim with a plain search string from a form input.
 * @param {string} inputText
 * @returns {Promise<Array<{lat:number, lon:number, display_name:string, type:string}>>}
 */
async function queryLocationData(inputText) {
    const query = String(inputText || '').trim();
    if (query.length < 2) return [];

    const params = new URLSearchParams({
        q: query,
        format: 'json',
        addressdetails: '1',
        limit: '5'
    });

    const response = await fetch(`${NOMINATIM_SEARCH_URL}?${params.toString()}`, {
        headers: {
            'Accept-Language': 'en'
        }
    });

    if (!response.ok) {
        throw new Error(`Nominatim request failed with status ${response.status}`);
    }

    const rawResults = await response.json();
    return rawResults.map((item) => ({
        lat: Number(item.lat),
        lon: Number(item.lon),
        display_name: item.display_name,
        type: item.type || 'unknown'
    }));
}

/**
 * Renders a marker for the first search result on the map.
 * @param {Array<{lat:number, lon:number, display_name:string, type:string}>} results
 * @returns {boolean}
 */
function renderFirstResultMarker(results) {
    const firstResult = results[0];

    if (typeof map === 'undefined') {
        console.warn('[search] map is not available yet.');
        return false;
    }

    if (searchResultMarker && typeof map !== 'undefined') {
        map.removeLayer(searchResultMarker);
        searchResultMarker = null;
    }

    searchResultMarker = L.marker([firstResult.lat, firstResult.lon]).addTo(map);
    searchResultMarker.on('click', (e) => {
        e.originalEvent.stopPropagation();
        handleResolvedSearchResult(firstResult, { renderMarker: false });
    });
    map.setView([firstResult.lat, firstResult.lon], 16);

    console.log('[search] marker updated from first result:', {
        display_name: firstResult.display_name,
        lat: firstResult.lat,
        lon: firstResult.lon,
        type: firstResult.type
    });

    return true;
}

/**
 * 
 * @param {string} query 
 * @param {number} token 
 * @returns {Promise<void>}
 */
async function runLiveLocationSearch(query, token, activeInputId) {
    try {
        console.log(`[search] querying Nominatim for: "${query}" from ${activeInputId}`);
        const results = await queryLocationData(query);

        if (token !== latestSearchToken) {
            console.log('[search] stale response ignored.');
            return;
        }

        currentActiveSearchInput = activeInputId;
        populateSuggestions(results, activeInputId);
    } catch (error) {
        console.error('[search] location search failed:', error);
        populateSuggestions([], activeInputId);
    }
}

function getSuggestionsContainerId(inputId) {
    if (inputId === 'searchInput') return 'suggestions';
    if (inputId === 'startInput') return 'startSuggestions';
    if (inputId === 'destInput') return 'destSuggestions';
    return 'suggestions';
}

function resolveUserLocation() {
    let userLocation = null;

    try {
        if (window.greenRouteLocation && typeof window.greenRouteLocation.loadUserLocation === 'function') {
            userLocation = window.greenRouteLocation.loadUserLocation();
        }
    } catch (error) {
        console.warn('[location_search] Failed to load user location from greenRouteLocation:', error);
    }

    if (!userLocation && window.greenRouteApp && window.greenRouteApp.userLocation) {
        userLocation = window.greenRouteApp.userLocation;
    }

    if (userLocation && (typeof userLocation.lat === 'number' || typeof userLocation.latitude === 'number')) {
        return {
            lat: Number(userLocation.lat ?? userLocation.latitude),
            lon: Number(userLocation.lon ?? userLocation.longitude),
            display_name: 'Current Location',
            type: 'user_location'
        };
    }

    return null;
}

function createCurrentLocationSuggestionItem(activeInputId) {
    const item = document.createElement('div');
    item.className = 'suggestion-item';
    item.textContent = '📍 Current Location';

    item.onclick = () => {
        const input = document.getElementById(activeInputId);
        const userLocation = resolveUserLocation();

        if (input) {
            if (userLocation && Number.isFinite(userLocation.lat) && Number.isFinite(userLocation.lon)) {
                input.value = `Current Location`;
            } else {
                input.value = 'Current Location';
            }
        }

        const suggestionsDiv = document.getElementById(getSuggestionsContainerId(activeInputId));
        if (suggestionsDiv) {
            suggestionsDiv.classList.remove('show');
        }
    };

    return item;
}

/**
 * Populates a suggestion list for the given input field.
 * @param {Array<{lat:number, lon:number, display_name:string, type:string}>} results
 * @param {string} activeInputId
 */
function populateSuggestions(results, activeInputId = 'searchInput') {
    const suggestionsDiv = document.getElementById(getSuggestionsContainerId(activeInputId));
    if (!suggestionsDiv) return;

    suggestionsDiv.innerHTML = '';
    const showCurrentLocation = activeInputId === 'startInput' || activeInputId === 'destInput';

    if (showCurrentLocation) {
        suggestionsDiv.appendChild(createCurrentLocationSuggestionItem(activeInputId));
    }

    if (results.length > 0) {
        results.slice(0, 3).forEach(result => {
            const item = document.createElement('div');
            item.className = 'suggestion-item';
            item.textContent = result.display_name.split(',').slice(0, 3).join(',');

            item.onclick = () => {
                const input = document.getElementById(activeInputId);
                if (input) input.value = result.display_name;

                if (activeInputId === 'searchInput') {
                    handleResolvedSearchResult(result, { renderMarker: true });
                }

                suggestionsDiv.classList.remove('show');
            };

            suggestionsDiv.appendChild(item);
        });
    }

    if (showCurrentLocation || results.length > 0) {
        suggestionsDiv.classList.add('show');
    } else {
        suggestionsDiv.classList.remove('show');
    }

    if (activeInputId === 'searchInput') {
        const searchContainer = document.querySelector('.search-container');
        if (searchContainer) searchContainer.style.height = '';
    }
}

/**
 * Handles live input for a location field.
 * @param {Event} event
 */
function handleLocationSearchInput(event) {
    const input = event.target;
    if (!input) return;

    const activeInputId = input.id;
    const query = input.value.trim();
    const suggestionsDiv = document.getElementById(getSuggestionsContainerId(activeInputId));

    if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer);
    }

    if (query.length < 2) {
        if (activeInputId === 'startInput' || activeInputId === 'destInput') {
            populateSuggestions([], activeInputId);
        } else if (suggestionsDiv) {
            suggestionsDiv.classList.remove('show');
            suggestionsDiv.innerHTML = '';
        }
        return;
    }

    latestSearchToken += 1;
    const token = latestSearchToken;

    // Show searching message
    if (suggestionsDiv) {
        suggestionsDiv.innerHTML = '<div class="suggestion-item" style="text-align: center; color: #999; font-style: italic;">Searching location...</div>';
        suggestionsDiv.classList.add('show');
    }
    if (activeInputId === 'searchInput') {
        const searchContainer = document.querySelector('.search-container');
        if (searchContainer) searchContainer.style.height = '';
    }

    searchDebounceTimer = setTimeout(() => {
        runLiveLocationSearch(query, token, activeInputId);
    }, 350);
}

/**
 * Run a submit search and render marker from the first result.
 * @param {string} query
 * @returns {Promise<Array<{lat:number, lon:number, display_name:string, type:string}>>}
 */
async function runSubmitLocationSearch(query) {
    const trimmed = String(query || '').trim();
    if (trimmed.length < 2) {
        console.log('[search] submit ignored: need at least 2 characters.');
        return [];
    }

    latestSearchToken += 1;
    const token = latestSearchToken;

    try {
        console.log(`[search] submit query: "${trimmed}"`);
        const results = await queryLocationData(trimmed);

        if (token !== latestSearchToken) {
            console.log('[search] stale submit response ignored.');
            return [];
        }

        if (!results.length) {
            updateLatestLocationContext(trimmed, []);
            console.log('[search] submit returned no results.');
            return [];
        }

        console.log('[search] submit resolved; rendering marker for first result only.');
        const didRenderMarker = renderFirstResultMarker(results);

        if (didRenderMarker) {
            updateLatestLocationContext(trimmed, results);
            console.log('[search] location context committed after marker render.');
            logLatestLocationContext();
        }

        return results;
    } catch (error) {
        console.error('[search] submit search failed:', error);
        return [];
    }
}

function handleLocationSearchSubmit(event) {
    event.preventDefault();

    if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer);
    }

    const input = document.getElementById('searchInput');
    if (!input) return;

    runSubmitLocationSearch(input.value).then(results => {
        if (results.length > 0) {
            const result = results[0];

            // Set input value to the first result's display name
            input.value = result.display_name;

            // Hide suggestions
            const suggestionsDiv = document.getElementById('suggestions');
            if (suggestionsDiv) {
                suggestionsDiv.classList.remove('show');
            }

            // Show and populate search info
            handleResolvedSearchResult(result, { renderMarker: false });

        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('searchInput');
    const searchForm = document.getElementById('searchForm');

    if (searchInput) {
        searchInput.addEventListener('input', handleLocationSearchInput);
    }

    const startInput = document.getElementById('startInput');
    const destInput = document.getElementById('destInput');

    if (startInput) {
        startInput.addEventListener('input', handleLocationSearchInput);
        startInput.addEventListener('focus', () => {
            if (!startInput.value.trim()) {
                populateSuggestions([], 'startInput');
            }
        });
    }

    if (destInput) {
        destInput.addEventListener('input', handleLocationSearchInput);
        destInput.addEventListener('focus', () => {
            if (!destInput.value.trim()) {
                populateSuggestions([], 'destInput');
            }
        });
    }

    if (searchForm) {
        searchForm.addEventListener('submit', handleLocationSearchSubmit);
    }
});

function clearSearchMarker() {
    if (searchResultMarker && typeof map !== 'undefined') {
        map.removeLayer(searchResultMarker);
        searchResultMarker = null;
    }
}

window.queryLocationData = queryLocationData;
window.getLocationSearchContext = getLocationSearchContext;
window.getLatestLocationData = () => cloneLocation(locationSearchContext.latestLocation);
window.logLatestLocationContext = logLatestLocationContext;
window.clearSearchMarker = clearSearchMarker;
