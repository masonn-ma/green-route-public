# Backend-Frontend Wiring Guide

This file documents how the current backend endpoints are wired into the desktop frontend.

This file does not explain the internal routing rules or AQI scoring formulas. Those are documented in:
- `/bin/Routing Function Explanation.md`

`index-desktop.html` is now the primary integration target.

`index-leaflet.html` is a deprecated harness:
- it can still exist for isolated experiments
- it is no longer the source of truth for AQI refresh behavior

## Wiring Goal

The integration rule remains:
- backend decides
- frontend renders

Backend should:
- geocode user text
- fetch routes
- score routes
- prepare AQI zone data
- return structured route metadata

Frontend should:
- collect user input
- call backend endpoints
- render the desktop map
- render route results
- render the AQI overlay
- keep live AQI current without silently changing the active route

Do not move route scoring into the browser.

## Files And Responsibilities

Backend:
- `/index.js`

Desktop frontend page:
- `/public/pages/index-desktop.html`

Desktop AQI owner:
- `/public/js/pollution.js`

Desktop route owner:
- `/public/js/routes.js`

Desktop menu and explicit route-plan trigger:
- `/public/js/menu.js`

Location search and direction context helpers:
- `/lib/logic/location_search.js`
- `/lib/logic/direction_logic.js`

AQI refresh helper:
- `/lib/logic/aqi_refresh_control.js`

Backend AQI data source:
- live IQAir refresh service with server-side memory cache
- browser IndexedDB persists the returned `/api/aqi/zones` payload

AQI refresh script:
- `/scripts/scraper.js`

## Endpoint Wiring

### 1. `GET /api/geocode`

Purpose:
- convert user text input into candidate coordinates

Desktop callers:
- `queryLocationData()` in `/lib/logic/location_search.js`
- direction and search UI flows in `/public/js/menu.js`

Desktop flow:
1. user types into `#searchInput`, `#startInput`, or `#destInput`
2. frontend requests `/api/geocode`
3. suggestion UI renders candidate locations
4. the chosen result is stored in desktop direction/search state
5. later route planning reads that stored state

Backend response should provide enough data for selection UI:
- `lat`
- `lon`
- `display_name`
- `source`
- `type`

### 2. `GET /api/routes/plan`

Purpose:
- return route candidates and route metadata for the current trip

Desktop caller:
- `planRoute(startCoords, endCoords)` in `/public/js/routes.js`

Desktop trigger:
- explicit click on `#planRouteBtn` from `/public/js/menu.js`

Desktop flow:
1. user chooses start and destination
2. user clicks `#planRouteBtn`
3. `getPlanRouteCoordinates()` resolves the selected coordinates
4. the dataset freshness gate refreshes missing/stale AQI and charging datasets into IndexedDB
5. `planRoute()` calls browser-local `greenRouteClientPlanner.planRouteWithLocalData()`
6. the planner returns:
   - `routes`
   - `routing_info`
7. `renderRoutes()` renders route geometry on the map
7. `selectRoute()` sets the active route
8. `displayRouteInfo()` renders the selected route into:
   - `#search-info`
   - `#direction-route-info`

Important desktop behavior:
- route geometry stays frozen until the user explicitly plans again or reloads the page
- background AQI refresh must not call `/api/routes/plan`
- if live AQI becomes newer than the route snapshot, the UI shows a stale-AQI note instead of changing the route result

Backend must return frontend-ready route objects.

Required route fields:
- `id`
- `label`
- `distance_m`
- `duration_s`
- `geometry_polyline`

Displayed route metrics:
- `avg_aqi`
- `pollution_weight_multiplier`
- `hotspot_group_count`
- `hotspot_peak_aqi`

Response-level fields used by the desktop route info:
- `routing_info.note`
- `routing_info.lower_pollution_route_id`
- `routing_info.lower_pollution_note`
- `routing_info.city_average_aqi`
- `routing_info.generated_low_pollution_candidates`

### 3. `GET /api/aqi/zones`

Purpose:
- return AQI zone and heatmap source data for overlay rendering

Desktop caller:
- `window.greenRouteAqiDesktop.loadZoneData()` in `/public/js/pollution.js`

Desktop AQI flow:
1. desktop AQI state loads during overlay initialization
2. `loadZoneData()` reads AQI in this order:
   - fresh in-memory state
   - fresh `localStorage.greenRouteAqiZoneCacheV1`
   - network fetch to `/api/aqi/zones` with `cache: 'no-store'`
3. successful network loads update:
   - in-memory AQI state
   - `localStorage.greenRouteAqiZoneCacheV1`
4. background refresh re-checks every 30 minutes while the page is open
5. `visibilitychange` and window `focus` also re-check freshness
6. if AQI overlay is visible, refreshed AQI redraws the overlay
7. if AQI overlay is hidden, cache/state refresh silently
8. AQI changes dispatch `greenroute:aqi-updated`

Important desktop AQI behavior:
- AQI overlay and route UI now read the same backend AQI view from `/api/aqi/zones`
- AQI refresh updates the live map only
- AQI refresh does not mutate selected route, route geometry, route cards, or displayed route metrics

Backend must return:
- `stations`
- `city_average_aqi`
- `city_bounds`
- `recommended_grid_cell_size_m`

Each station should include:
- `name`
- `aqi`
- `latitude`
- `longitude`
- `osm_address`
- `coverage_radius_m`
- `secondary_coverage_radius_m`

## Desktop AQI API

`/public/js/pollution.js` exposes:
- `window.greenRouteAqiDesktop.loadZoneData({ forceRefresh = false } = {})`
- `window.greenRouteAqiDesktop.refreshInBackground({ forceRefresh = false } = {})`
- `window.greenRouteAqiDesktop.getSnapshot()`
- `window.greenRouteAqiDesktop.hasNewerDataThan(snapshotAt)`

Cross-script freshness event:
- `greenroute:aqi-updated`

`/public/js/routes.js` listens for that event and only re-renders route info text.

It does not:
- re-plan routes
- swap the selected route
- redraw route geometry

## DOM Id Wiring Reference

Desktop AQI controls:
- `#normalMapBtn`
- `#aqiMapBtn`
- `#aqiLegend`

Desktop route controls:
- `#startInput`
- `#destInput`
- `#planRouteBtn`

Desktop route info targets:
- `#search-info`
- `#direction-route-info`

## AQI Refresh Contract

Browser cache key:
- `greenRouteAqiZoneCacheV1`

Cache record shape:

```json
{
  "fetchedAt": 1710000000000,
  "data": {
    "stations": []
  }
}
```

Cache freshness window:
- `30 * 60 * 1000`

If `localStorage` is unavailable:
- desktop falls back to in-memory state plus network

## Manual Verification URLs

Primary app URL:
- `http://localhost:3000/`

Direct desktop page URL:
- `http://localhost:3000/pages/index-desktop.html`

If testing from another preview server, API calls must still resolve back to the Node app server.
