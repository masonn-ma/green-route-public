# Charging Station Metadata Explanation
This describes the charging station payload returned by `/api/datasets/charging/:category` and stored in IndexedDB.


## Top-Level Metadata

`metadata.invalid_by_issue` is the active audit summary for coordinate quality.

- `"null"` means valid coordinates. It is a string key because JSON object keys must be strings.
- Any other key is an invalid-coordinate reason, such as:
  - `source_placeholder_1_1`: VinFast provided placeholder coordinates `1,1`.
  - `outside_vietnam_bounds`: VinFast coordinates are outside the accepted Vietnam coordinate bounds.
  - `missing_coordinates`: source latitude or longitude is missing.
  - `non_numeric_coordinates`: source latitude or longitude is not numeric.

The counts in `invalid_by_issue` should add up to the number of records in `stations`.

## Coordinates

`latitude` and `longitude` are the runtime coordinates used by the app.

- Valid station: `latitude` and `longitude` are numeric and match the numeric value of the source fields.
- Invalid station: `latitude` and `longitude` are `null`, so the station is not used for map points, GeoJSON, search, or recommendation.

`source_latitude` and `source_longitude` preserve the original VinFast values for audit.

- These may be strings.
- They are kept even when the source values are bad, such as `1.000000` or impossible longitude values.

## Availability

`availability_source` explains where runtime availability came from.

- `charging_status`: availability was mapped from VinFast `charging_status`.
- `missing_charging_status`: VinFast did not provide `charging_status`; currently this mainly applies to battery-swap stations.

Current generated datasets only contain:

```json
{
  "charging_status": 1287,
  "missing_charging_status": 2645
}
```

`is_visible_on_map` controls whether a station can become a map/GeoJSON point. It requires valid coordinates.

`is_available_for_use` controls whether a station can be used for future search, ranking, or charging-stop recommendation. It requires valid coordinates and an allowed availability state.

`UNAVAILABLE` stations are excluded from generated JSON entirely. They can reappear after a future scrape if VinFast changes their status.

## Charging Capability Sources

VinFast station snapshots currently do not expose reliable per-station connector power for every record. Car charging records can be enriched from the public Google My Maps KML export for "Trạm sạc VinFast - Nhanh DC" when the local KML snapshot is available.

Matched Google My Maps records set:

- `charger_profiles`: all parsed port groups from `Cổng sạc`, sorted from highest to lowest kW.
- `charger_profile`: the highest-power primary profile mapped into the current route timing model.
- `charger_power_kw`: the primary profile kW.
- `slot_count`: the primary profile slot count.
- `slot_count_label`: the raw `Cổng sạc` text for audit.
- `capability_source = "google_mymaps_kml"`.
- `capability_match`: coordinate or name/address match metadata.

The route planner stores every parsed profile but still maps intermediate car DC powers conservatively for v1:

- `>= 200kW`: `car_dc_250`
- `50kW` to `< 200kW`: `car_dc_60`
- `25kW` to `< 50kW`: `car_dc_30`
- lower AC-style powers: `car_ac_11`

Missing or unmatched capability metadata falls back to category defaults:

- Bike charging station: `charger_profile = "bike_ac"`, `slot_count = 2`, `slot_count_label = "2-4"`, `target_battery_pct = 100`.
- Car charging station: `charger_profile = "car_dc_60"`, `charger_power_kw = 60`, `slot_count = 2`, `target_battery_pct = 80`.
- Battery-swap station: no charging-time fields are added.
