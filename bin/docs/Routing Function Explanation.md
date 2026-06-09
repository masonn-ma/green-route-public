# Routing Function Explanation

This document explains the current routing functionality in detail.

It covers:
- routing behaviors
- AQI zone logic
- low-pollution routing logic
- route scoring
- hotspot handling
- debug fields
- all currently introduced backend tuning variables and their purpose

This file is the functionality reference.

If you only need integration guidance between backend and frontend, use:
- `/public/pages/TODO.md`

## Files That Implement The Current Routing Function

Backend:
- `/index.js`

Desktop frontend:
- `/public/pages/index-desktop.html`
- `/public/js/routes.js`
- `/public/js/pollution.js`

Deprecated harness:
- `/public/pages/index-leaflet.html`
- `/public/js/app.js`

Runtime data:
- browser IndexedDB database `greenroute.localData`
- server-mediated refresh endpoints `/api/aqi/zones` and `/api/datasets/charging/:category`

AQI update source:
- `/scripts/scraper.js`

## High-Level Routing Modes

### `optimal`

Definition:
- the closest practical OSRM route among the native OSRM routes returned for the trip

How it is chosen:
1. request OSRM with `alternatives=true`
2. normalize route objects
3. deduplicate exact same geometries
4. sort by distance, then duration
5. first route becomes `optimal`

Meaning:
- not AQI-aware
- not synthetic
- baseline for comparison

### `alternative`

Definition:
- the second distinct native OSRM route, if OSRM returns any

Meaning:
- no forced-midpoint fake alternative
- closer to Google Maps behavior than the old fallback

### `lower_pollution`

Definition:
- the best practical route after AQI-aware comparison

Possible route sources:
- a native OSRM route
- an AQI-generated reroute

Priority rule:
- if a native OSRM route already avoids polluted stretches better, it should win
- AQI-generated reroutes only exist to fill gaps OSRM does not cover

### `battery_swap`

Definition:
- a detour route through a battery-swap station when the selected vehicle is `battery_swap_bike`

Notes:
- `duration_s` remains travel time.
- Battery-swap stops do not include charging-time estimates.
- Battery-swap routes do not add `travel_duration_s`, `charging_duration_s`, or `total_duration_s`.

### `charging_stop`

Definition:
- a detour route through a charging station when the selected vehicle is `charging_bike` or `charging_car`

Vehicle-to-dataset rules:
- `battery_swap_bike` uses `/api/datasets/charging/battery_swap`
- `charging_bike` uses `/api/datasets/charging/bike`
- `charging_car` uses `/api/datasets/charging/car`

Battery/range rules:
- `drivingRange` means full-battery range in km.
- Runtime usable range is `drivingRange * batteryPercent / 100`.

Charging output rules:
- `duration_s` remains travel time for compatibility.
- Charging detours also include `travel_duration_s`, `charging_duration_s`, and `total_duration_s`.
- Charging stops include `estimated_charging_minutes`, `charger_profile`, `slot_count`, and `target_battery_pct`.
- Unknown bike chargers default to AC motorbike charging.
- Unknown car chargers default to DC 60kW.
- DC 250kW timing is used only when the selected charging car has `supportsDc250Kw` enabled.

## AQI Data Model

The backend builds AQI zones from the live IQAir refresh service, then the browser stores the result in IndexedDB.

Each usable station must have:
- valid AQI
- valid latitude
- valid longitude

Stations without valid coordinates or AQI are ignored by the route scorer.

## AQI Coverage Logic

Each station is given:
- a primary coverage radius
- a secondary coverage radius
- a density tier

Tier purpose:
- clustered stations cover smaller zones
- isolated stations cover larger zones

When a coordinate must be assigned to a station:
1. use the nearest primary covering station if one exists
2. otherwise use the nearest secondary covering station
3. otherwise use the nearest station overall

This is how overlapping zones are resolved:
- nearest station wins

## Current Backend Variables And Purpose

All of these live in `/index.js`.

### General constants

`HCMC_VIEWBOX`
- Ho Chi Minh City search bounds for geocoding

AQI runtime source:
- `/api/aqi/zones` returns the live server-mediated AQI zone payload
- the browser persists that payload in IndexedDB

### AQI weighting constants

`MIN_POLLUTION_WEIGHT`
- minimum multiplier applied to very clean routes
- current value: `0.7`

`MAX_POLLUTION_WEIGHT`
- maximum multiplier applied to very polluted routes
- current value: `1.3`

Meaning:
- cleaner-than-average routes can score below `1.0`
- dirtier-than-average routes can score above `1.0`
- average AQI should trend around `1.0`

### Practical caps

`LOW_POLLUTION_DURATION_CAP`
- a low-pollution route must not exceed this duration ratio versus `optimal`
- current value: `1.15`

`LOW_POLLUTION_DISTANCE_CAP`
- a low-pollution route must not exceed this distance ratio versus `optimal`
- current value: `1.2`

Purpose:
- prevent illogically long or slow detours

### Sampling and generation constants

`LONG_ROUTE_SAMPLE_COUNT`
- number of route geometry points sampled for AQI scoring
- current value: `48`

`LOW_POLLUTION_OSRM_TIMEOUT_S`
- timeout used for AQI reroute routing calls
- current value: `4 seconds`

`LOW_POLLUTION_MAX_GENERATED_ROUTES`
- maximum number of AQI-generated reroutes kept after filtering
- current value: `3`

`LOW_POLLUTION_MAX_WAYPOINT_ATTEMPTS`
- maximum number of waypoint plans attempted
- current value: `4`

`LOW_POLLUTION_MAX_BASE_ROUTES`
- number of top OSRM base routes used as seeds for AQI reroute generation
- current value: `2`

Purpose:
- keep low-pollution route generation bounded
- prevent AQI reroute search from exploding in latency

## Helper Function Rules

### Basic utilities

`clamp(value, min, max)`
- keeps values inside allowed bounds

`toNumberOrNull(value)`
- safely converts numeric-like fields
- prevents bad coercion of missing values

`parseLonLatPair(value)`
- parses query params in `lon,lat` format

### Routing helpers

`buildOsrmRouteUrl(coordinates, options)`
- builds the OSRM request URL

`fetchOsrmRoute(coordinates, options)`
- fetches main native OSRM routes

`fetchOsrmRouteViaCurl(coordinates, options)`
- fetches AQI reroute candidates with explicit timeout behavior

`haversineDistanceMeters(lat1, lon1, lat2, lon2)`
- distance helper used everywhere in station and route logic

### Route normalization helpers

`getRouteSummary(route, index)`
- converts OSRM route to internal route shape

`normalizeRoutes(routes)`
- sorts and removes exact-duplicate route geometries

`getGeometryKey(geometry)`
- creates geometry dedupe key

## AQI Zone Construction

### `getCoverageTierAndRadius(nearestNeighborDistanceM)`

Purpose:
- determine whether a station is dense, medium, wide, or isolated
- assign primary and secondary coverage radii

### `loadAqiZoneData()`

Purpose:
- merge AQI metrics and coordinates
- compute:
  - station count
  - city average AQI
  - city bounds
  - recommended heat grid size
  - tiered coverage radii

### `getStationForCoordinate(lat, lon, stations)`

Purpose:
- choose the AQI station that should represent a coordinate

Priority:
1. nearest primary covering station
2. nearest secondary covering station
3. nearest station overall

## AQI Route Sampling Logic

### `getRouteCoordinateSamples(coordinates, maxSamples)`

Purpose:
- evenly downsample long route geometries

Reason:
- AQI scoring does not need every route coordinate
- scoring should remain bounded in time

### `getRoutePollutionSamples(routeCoordinates, aqiContext, maxSamples)`

Purpose:
- map route samples to AQI stations

Each pollution sample stores:
- `sample_index`
- `coordinate_index`
- `lat`
- `lon`
- `station`

## Hotspot Logic

### Why hotspot logic exists

A plain route-wide average is too weak.

If most of the route is clean but one section is bad:
- simple averaging dilutes the bad section

The goal is not:
- change the route because of one weak isolated noisy point

The goal is:
- react to meaningful polluted stretches
- react to one clearly severe hotspot

### `getPollutionHotspotGroups(pollutionSamples, aqiContext)`

Purpose:
- group consecutive polluted samples into meaningful polluted stretches

Definitions:
- polluted sample = AQI above city average
- severe hotspot = AQI at least `cityAverageAQI * 1.25`

Each group records:
- leading clean sample
- trailing clean sample
- peak sample
- peak AQI
- average AQI
- average hotspot multiplier
- sample count
- whether it is actionable

Actionable rule:
- actionable if there are at least `2` consecutive polluted samples
- or if one isolated point is severe enough

This is the current implementation of:
- do not overreact to a singular weak point
- do react to a true polluted section

## AQI Weight Formula

### `getAqiWeightMultiplier(aqiValue, cityAverageAqi)`

Current formula:

```text
weight = clamp(aqiValue / cityAverageAqi, 0.7, 1.3)
```

Meaning:
- route sample at city average AQI -> `1.0`
- cleaner-than-average sample -> less than `1.0`
- dirtier-than-average sample -> more than `1.0`

Example behavior near the current dataset:
- `AQI 52 -> 0.747x`
- `AQI 64 -> 0.919x`
- `AQI 69.66 -> 1.000x`
- `AQI 78 -> 1.120x`
- `AQI 94 -> 1.300x`
- `AQI 125.19 -> 1.300x`
- `AQI 153 -> 1.300x`

## Route Pollution Scoring

### `scoreRouteWithPollution(route, aqiContext)`

Purpose:
- turn sampled AQI data into route comparison metrics

Current scoring output:
- `avg_aqi`
- `pollution_weight_multiplier`
- `pollution_weighted_duration_s`
- `hotspot_group_count`
- `hotspot_peak_aqi`

Current scoring method:
1. sample route
2. compute full-route average AQI
3. compute full-route average multiplier
4. compute actionable hotspot groups
5. compute hotspot-weighted multiplier
6. blend the two multiplier views:
   - `40%` route-wide average multiplier
   - `60%` hotspot-group multiplier

Meaning:
- normal route-wide exposure still matters
- hotspot sections matter more than before

This is what “less diluted than simple route-wide averaging” means in the current code:
- hotspot sections count more than plain average alone

## Low-Pollution Candidate Generation

### High-level rule

The low-pollution generator treats polluted stretches as local avoidance problems.

It should:
- avoid polluted segments locally
- allow more than one midpoint if there are several polluted stretches
- prefer real OSRM alternatives when they already avoid polluted segments better

### Local detour anchor rule

If there is a long run of cleaner stations leading to one polluted station:
- the detour should begin near the polluted section
- not from some much earlier clean section

That is why cleaner stations are chosen based on distance to the hotspot, not only global route geometry.

### `buildPerpendicularBypassCandidates(routeCoordinates, sample)`

Purpose:
- build simple left/right bypasses around one polluted point

This is fallback behavior when a clean-station midpoint is not enough or not available.

### `buildPerpendicularBypassCandidatesForGroup(routeCoordinates, hotspotGroup)`

Purpose:
- attach bypass logic to the peak point of one hotspot group

### `getMinimumDistanceToRouteMeters(targetPoint, routeCoordinates)`

Purpose:
- avoid choosing stations that already sit on the current route

### `buildNearbyCleanStationCandidatesForGroup(route, aqiContext, hotspotGroup)`

Purpose:
- find cleaner stations close to one hotspot group

This is the main implementation of your rule:
- pick a less-polluted station close to the high-pollution point to act as the midpoint

Current filters:
- station must not be the same as the hotspot station
- station must be cleaner than the hotspot
- estimated improvement must be meaningful
- station must be near the hotspot
- station must be reasonably placed along the route
- station must not be too close to the existing route
- detour ratio must stay reasonable

Current sort order:
1. nearest to hotspot
2. highest AQI improvement
3. smallest detour ratio

### `dedupeSequentialWaypoints(waypoints)`

Purpose:
- avoid stacked or redundant multi-midpoint plans

### `getWaypointPlanKey(waypoints)`

Purpose:
- dedupe full waypoint plans

### `buildLowPollutionWaypointCandidates(route, aqiContext)`

Purpose:
- create waypoint plans for one base route

Current logic:
1. find actionable hotspot groups
2. for each group:
   - build nearby clean-station candidates
   - build corridor bypass candidates
3. assemble:
   - primary multi-hotspot plan
   - secondary multi-hotspot plan
   - per-hotspot single plans
4. dedupe plans
5. keep the best bounded set

Important behavior:
- can use more than `1` midpoint
- multi-hotspot plans are allowed
- still bounded by `LOW_POLLUTION_MAX_WAYPOINT_ATTEMPTS`

### `generateLowerPollutionCandidateRoutes(baseRoutes, startPoint, endPoint, aqiContext)`

Purpose:
- convert waypoint plans into actual rerouted routes

Current logic:
1. take up to top `2` base OSRM routes
2. build waypoint plans for each
3. request reroutes in parallel
4. reject:
   - duplicate geometries
   - over-time routes
   - over-distance routes
5. keep at most `3` generated routes

This is the implementation of:
- do not restrict low-pollution generation to the current `optimal` corridor only

## Final Low-Pollution Selection

### `selectLowerPollutionRoute(candidateRoutes, referenceRoute = null)`

Purpose:
- choose the final low-pollution route from:
  - native OSRM routes
  - AQI reroutes

Current sort priority:
1. fewer `hotspot_group_count`
2. lower `pollution_weighted_duration_s`
3. lower `hotspot_peak_aqi`
4. lower `avg_aqi`
5. prefer native `osrm` over synthetic `aqi_reroute`
6. lower raw duration

This is the implementation of your rule:
- if OSRM already gives a completely different route that avoids the polluted path, it should take priority

## Current Route Response Fields

### Route-level fields

Current route object may include:
- `id`
- `label`
- `distance_m`
- `duration_s`
- `travel_duration_s`
- `charging_duration_s`
- `total_duration_s`
- `geometry_polyline`
- `feasibility_state`
- `avg_aqi`
- `pollution_weight_multiplier`
- `pollution_weighted_duration_s`
- `hotspot_group_count`
- `hotspot_peak_aqi`
- `source`

### Response-level fields

Current `routing_info` may include:
- `alternative_source`
- `has_alternative`
- `note`
- `city_average_aqi`
- `station_count`
- `lower_pollution_route_id`
- `lower_pollution_note`
- `generated_low_pollution_candidates`
- `charging_stops`
- `battery`

## Frontend Explanation

The frontend does not decide the route logic.

It only:
- calls backend endpoints
- renders route choices
- renders AQI overlay
- surfaces debug information

### Desktop owners

Desktop routing state lives in `/public/js/routes.js`.

Important route state:
- `routeState.routes`
- `routeState.routeLayers`
- `routeState.routingInfo`
- `routeState.selectedRouteId`
- `routeState.aqiSnapshotAt`

Desktop AQI state lives in `/public/js/pollution.js`.

Important AQI state:
- `aqiZoneData`
- `aqiZoneDataFetchedAt`
- `isAqiOverlayVisible`
- `aqiBackgroundRefreshTimer`
- `aqiRefreshInFlight`

Desktop AQI control surface:
- `window.greenRouteAqiDesktop.loadZoneData()`
- `window.greenRouteAqiDesktop.refreshInBackground()`
- `window.greenRouteAqiDesktop.getSnapshot()`
- `window.greenRouteAqiDesktop.hasNewerDataThan(snapshotAt)`

### AQI overlay behavior

Frontend AQI overlay currently renders:
- AQI heat surface grid
- station markers

The overlay is for:
- route explanation
- AQI debugging

Desktop AQI freshness behavior:
- AQI zones are loaded from `/api/aqi/zones`
- the browser caches AQI data in `localStorage.greenRouteAqiZoneCacheV1`
- the freshness window is 30 minutes
- background refresh updates the live overlay only
- background refresh does not re-plan routes
- route cards and route geometry stay frozen until explicit re-plan or reload
- when AQI becomes newer than the route snapshot, desktop route info shows a stale-AQI note

### Debug mode behavior

Desktop UI currently emphasizes production route behavior over harness-specific debug controls.

## What The Current System Is Good At

The current logic is good at:
- preferring a native OSRM alternative when it avoids more polluted stretches
- penalizing severe hotspot corridors
- keeping low-pollution candidates practical
- building local detours near polluted sections
- allowing multiple midpoint plans when several polluted stretches exist

## Current Limitations

1. Public OSRM demo server is unstable under heavier testing.
- can return HTML
- can time out
- can reset connections

2. AQI reroute generation is still bounded.
- only a limited number of waypoint plans are tried
- only a limited number of reroutes are kept

3. `index-leaflet.html` is deprecated.
- desktop is now the primary frontend integration target
- harness-only behavior should not drive new feature work

4. AQI station quality depends on the latest scraper output.

## Practical Test URLs

Primary app:
- `http://localhost:3000/`

Direct desktop page:
- `http://localhost:3000/pages/index-desktop.html`
