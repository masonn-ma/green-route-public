# GreenRoute Database Migration Plan

## Purpose

This document defines the database migration plan for GreenRoute as it moves from the current HCMC-focused MVP toward a Vietnam-wide public release. It is intended to be used as an assessment metric for implementation work, including Codex-assisted code changes.

The core principle is:

> The database stores public/shared operational data. The user device stores personal trip and vehicle data.

This preserves GreenRoute's privacy-first direction while allowing the app to scale beyond static JSON files and HCMC-only coverage.

---

## 1. Current Architecture Context

GreenRoute currently operates as a hybrid client-server application:

- Frontend: shared web/mobile interface, also loaded through Android WebView.
- Backend: Node.js/Express server that serves pages, static assets, data APIs, geocoding support, and route-related endpoints.
- Client storage: `localStorage` and IndexedDB store vehicle profiles, trip history, AQI data, and charging datasets locally.
- Data sources: OSRM, Nominatim, OpenStreetMap/CARTO tiles, IQAir, Open-Meteo, and VinFast station data.
- Route-planning logic: primarily browser-side through JavaScript, using cached local datasets.

The database migration should not break this architecture. It should replace fragile static/server JSON sources with a controlled backend data layer while keeping user-private data local.

---

## 2. Migration Goals

The database migration should solve four major problems.

### 2.1 Vietnam Expansion

GreenRoute must move from HCMC-only data toward national coverage. The database should support:

- HCMC;
- Hanoi;
- Da Nang;
- Binh Duong;
- Dong Nai;
- Can Tho;
- interprovincial/highway corridors;
- eventually all Vietnamese provinces/cities.

### 2.2 Controlled Regional Loading

Users should not download the full Vietnam dataset by default. The backend should provide region-scoped dataset packages based on:

- approximate current region;
- manually selected region;
- future corridor/intercity selection.

Example:

```text
User is near HCMC or selects HCMC
→ backend allows HCMC regional dataset
→ frontend stores HCMC package in IndexedDB
```

### 2.3 Privacy-First Data Boundary

The database must not become a user tracking system. It should not store:

- user accounts;
- personal vehicle profiles;
- current battery percentage;
- exact route history;
- search history;
- exact GPS trails;
- home/work inference;
- persistent hardware identifiers.

### 2.4 Abuse Resistance

The backend should make abuse slower, more expensive, and easier to detect. It should prevent:

- direct mass-download of all national data;
- frequent region enumeration;
- user-triggered scraping/refresh abuse;
- backend overload;
- upstream source overload;
- repeated expensive API calls.

The goal is not to make public station/AQI data impossible to scrape. That is unrealistic. The goal is to protect availability, cost, and upstream data sources.

---

## 3. Recommended Technology Stack

### 3.1 PostgreSQL + PostGIS

Use PostgreSQL as the main relational database and enable PostGIS for spatial/geographic data.

Required extension:

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

#### Justification

PostgreSQL is suitable because GreenRoute data is structured:

- regions;
- stations;
- station capabilities;
- AQI stations;
- AQI readings;
- vehicle model catalogue;
- dataset versions;
- refresh runs;
- data-quality records.

PostGIS is justified because GreenRoute is a geographic product. Even with region-based loading, the backend still needs:

- region/province filtering;
- station lookup by map bounds;
- radius search;
- coordinate validation;
- nearest-station queries;
- corridor-based future queries;
- spatial deduplication;
- national expansion.

The regional-loading model changes the query order, but does not remove the need for spatial capability:

```text
Before:
Search all Vietnam spatially.

After:
Select region first → query/filter spatially inside that region.
```

### 3.2 Node.js + Express

Keep the existing Node.js/Express backend.

#### Justification

GreenRoute already uses Express for backend endpoints and server-side data logic. Replacing storage does not require replacing the backend framework. The migration should be incremental.

### 3.3 Database Access

Recommended libraries:

```text
pg / node-postgres
node-pg-migrate or Knex migrations
Zod or Joi for validation
```

Avoid a heavy ORM initially. Spatial SQL and migration control are important, and raw SQL repositories are easier to audit.

Suggested structure:

```text
lib/
  db/
    pool.js
    migrations/
    repositories/
      region_repository.js
      station_repository.js
      aqi_repository.js
      vehicle_model_repository.js
      dataset_repository.js
      refresh_run_repository.js
```

### 3.4 Redis

Use Redis for short-lived operational state:

- rate-limit counters;
- dataset-token quota state;
- region-switching counters;
- refresh-job locks;
- cooldown state;
- temporary abuse signals.

PostgreSQL should not be used for high-frequency abuse counters unless traffic is very low.

### 3.5 Dataset Snapshot Delivery

Recommended model:

```text
PostgreSQL → snapshot generator → versioned regional dataset files → API/CDN delivery → IndexedDB cache
```

For public release, regional datasets should be generated as compressed versioned packages when possible:

```text
hcmc-2026-06-01.json.br
hanoi-2026-06-01.json.br
da-nang-2026-06-01.json.br
```

Use:

```text
ETag
Cache-Control
If-None-Match
Brotli/gzip compression
```

This reduces live database pressure and makes repeated normal use cheaper.

---

## 4. Data Classification

### 4.1 Server-Side Database Data

The following should be stored in PostgreSQL:

| Data | Store in DB | Reason |
|---|---:|---|
| Charging stations | Yes | Public operational data |
| Battery-swap stations | Yes | Public operational data |
| AQI station locations | Yes | Public environmental data |
| AQI readings | Yes | Public environmental data |
| Vehicle model catalogue | Yes | Public reference data only |
| Region/province boundaries | Yes | Required for regional slicing |
| Dataset versions | Yes | Required for cache/version control |
| Source observations/raw payloads | Yes | Required for traceability/debugging |
| Refresh job logs | Yes | Required for operations |
| Manual station corrections | Yes | Required for data quality |

### 4.2 Client-Only Data

The following should remain on the user's device:

| Data | Store on Server | Reason |
|---|---:|---|
| User-created vehicle profile | No | Personal/device-specific preference |
| Current battery percentage | No | Trip-specific private input |
| Route history | No | Reveals movement patterns |
| Search history | No | Reveals location intent |
| Selected language/theme/settings | No, unless strictly necessary | Local preference |
| Selected region | Prefer local-only | No need to centralize |

### 4.3 Short-Lived Abuse-Control Data

The following may be stored in Redis or short-retention logs:

| Data | Retention |
|---|---|
| IP prefix bucket | Short |
| Anonymous client hash | Short/medium |
| Dataset token ID | Short |
| Region request count | Short |
| Suspicious request pattern | Short |
| Coarse error counters | Short |

Do not store exact user route coordinates, full search history, MAC address, IMEI, serial number, or persistent device fingerprints.

---

## 5. Core Database Schema

### 5.1 Regions

Purpose: support Vietnam-wide region/province/city dataset slicing.

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE regions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT UNIQUE NOT NULL,
  public_slug TEXT UNIQUE NOT NULL,
  name_vi TEXT NOT NULL,
  name_en TEXT,
  level TEXT NOT NULL,
  parent_region_code TEXT,
  geom GEOMETRY(MULTIPOLYGON, 4326),
  bbox GEOMETRY(POLYGON, 4326),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX regions_geom_idx ON regions USING GIST (geom);
CREATE INDEX regions_code_idx ON regions (code);
CREATE INDEX regions_public_slug_idx ON regions (public_slug);
```

Example codes:

```text
vn-hcmc
vn-hanoi
vn-da-nang
vn-binh-duong
vn-dong-nai
```

Example public slugs:

```text
hcmc
hanoi
da-nang
binh-duong
dong-nai
```

---

### 5.2 Station Sources

Purpose: track data provenance.

```sql
CREATE TABLE station_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_name TEXT UNIQUE NOT NULL,
  source_type TEXT NOT NULL,
  source_url TEXT,
  terms_notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

Example sources:

```text
vinfast
openstreetmap
manual_curated
operator_public_page
government_open_data
```

---

### 5.3 Stations

Purpose: unified table for charging and battery-swap locations.

```sql
CREATE TABLE stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  source_name TEXT NOT NULL REFERENCES station_sources(source_name),
  external_id TEXT,

  station_type TEXT NOT NULL,
  operator_name TEXT,
  name_vi TEXT,
  name_en TEXT,
  address_vi TEXT,
  address_en TEXT,

  region_code TEXT REFERENCES regions(code),
  province_name TEXT,
  district_name TEXT,
  ward_name TEXT,

  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  geom GEOMETRY(POINT, 4326) NOT NULL,

  status TEXT NOT NULL DEFAULT 'unknown',
  is_visible_on_map BOOLEAN NOT NULL DEFAULT true,
  is_available_for_routing BOOLEAN NOT NULL DEFAULT true,

  coordinate_quality TEXT NOT NULL DEFAULT 'unknown',
  verification_status TEXT NOT NULL DEFAULT 'unverified',
  confidence_score NUMERIC(4, 3),

  opening_hours TEXT,
  phone TEXT,
  source_url TEXT,

  first_seen_at TIMESTAMPTZ,
  last_seen_at TIMESTAMPTZ,
  last_verified_at TIMESTAMPTZ,

  raw_payload JSONB,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (source_name, station_type, external_id)
);

CREATE INDEX stations_geom_idx ON stations USING GIST (geom);
CREATE INDEX stations_region_idx ON stations (region_code);
CREATE INDEX stations_type_idx ON stations (station_type);
CREATE INDEX stations_status_idx ON stations (status);
CREATE INDEX stations_visible_idx ON stations (is_visible_on_map);
CREATE INDEX stations_operator_idx ON stations (operator_name);
```

Recommended `station_type` values:

```text
car_charging
bike_charging
battery_swap
mixed_charging
unknown
```

Recommended `coordinate_quality` values:

```text
verified_exact
operator_reported
geocoded_address
estimated_area
invalid
unknown
```

Recommended `verification_status` values:

```text
verified
source_reported
needs_review
rejected
stale
```

---

### 5.4 Station Capabilities

Purpose: represent charger/swap support without overloading the station table.

```sql
CREATE TABLE station_capabilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,

  vehicle_class TEXT NOT NULL,
  connector_type TEXT,
  charger_power_kw NUMERIC(8, 2),
  slot_count INTEGER,
  supports_battery_swap BOOLEAN NOT NULL DEFAULT false,
  supports_charging BOOLEAN NOT NULL DEFAULT true,

  notes TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX station_capabilities_station_idx ON station_capabilities (station_id);
CREATE INDEX station_capabilities_vehicle_class_idx ON station_capabilities (vehicle_class);
CREATE INDEX station_capabilities_connector_idx ON station_capabilities (connector_type);
```

Example `vehicle_class` values:

```text
electric_motorbike
electric_car
electric_bicycle
unknown
```

---

### 5.5 Station Deduplication

Purpose: track suspected duplicate stations across multiple sources.

```sql
CREATE TABLE station_duplicate_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_station_id UUID REFERENCES stations(id),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE station_duplicate_group_members (
  group_id UUID NOT NULL REFERENCES station_duplicate_groups(id) ON DELETE CASCADE,
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  confidence_score NUMERIC(4, 3),
  match_reason TEXT,
  PRIMARY KEY (group_id, station_id)
);
```

Deduplication signals:

- same source external ID;
- similar name;
- close coordinates;
- same address;
- same operator;
- same phone/source URL;
- same mall/building.

Uncertain duplicates should be flagged for review, not aggressively merged.

---

### 5.6 AQI Stations

Purpose: store AQI station/source metadata.

```sql
CREATE TABLE aqi_stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  source_name TEXT NOT NULL,
  external_id TEXT,
  name TEXT NOT NULL,
  station_url TEXT,

  region_code TEXT REFERENCES regions(code),
  location_label TEXT,
  address TEXT,

  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  geom GEOMETRY(POINT, 4326) NOT NULL,

  coordinate_source TEXT,
  coordinate_verification_status TEXT,
  confidence_score NUMERIC(4, 3),

  is_active BOOLEAN NOT NULL DEFAULT true,
  raw_payload JSONB,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (source_name, external_id)
);

CREATE INDEX aqi_stations_geom_idx ON aqi_stations USING GIST (geom);
CREATE INDEX aqi_stations_region_idx ON aqi_stations (region_code);
```

---

### 5.7 AQI Readings

Purpose: store time-based AQI snapshots.

```sql
CREATE TABLE aqi_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  aqi_station_id UUID NOT NULL REFERENCES aqi_stations(id) ON DELETE CASCADE,

  aqi INTEGER,
  pm25 NUMERIC(8, 2),
  pm10 NUMERIC(8, 2),
  temperature_c NUMERIC(6, 2),
  humidity_pct NUMERIC(6, 2),
  wind_speed_ms NUMERIC(6, 2),

  observed_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  raw_payload JSONB
);

CREATE INDEX aqi_readings_station_time_idx
ON aqi_readings (aqi_station_id, observed_at DESC);

CREATE INDEX aqi_readings_fetched_idx
ON aqi_readings (fetched_at DESC);
```

Public app responses usually only need the latest reading per AQI station. Full history should be kept only if storage and operational needs justify it.

---

### 5.8 Vehicle Model Catalogue

Purpose: public vehicle model templates only, not user-created profiles.

```sql
CREATE TABLE vehicle_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  vehicle_class TEXT NOT NULL,

  default_range_km NUMERIC(8, 2),
  battery_capacity_kwh NUMERIC(8, 2),

  supports_charging BOOLEAN NOT NULL DEFAULT true,
  supports_battery_swap BOOLEAN NOT NULL DEFAULT false,
  connector_type TEXT,

  source_name TEXT,
  source_url TEXT,
  confidence_score NUMERIC(4, 3),

  is_active BOOLEAN NOT NULL DEFAULT true,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (brand, model, vehicle_class)
);
```

A user may select a public model and edit their own local copy. The edited copy remains on-device.

---

### 5.9 Dataset Versions

Purpose: track generated regional packages.

```sql
CREATE TABLE dataset_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  dataset_type TEXT NOT NULL,
  region_code TEXT REFERENCES regions(code),

  version TEXT NOT NULL,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  checksum TEXT NOT NULL,
  storage_path TEXT,
  content_encoding TEXT,
  record_count INTEGER,
  size_bytes BIGINT,

  is_current BOOLEAN NOT NULL DEFAULT false,

  metadata JSONB,

  UNIQUE (dataset_type, region_code, version)
);

CREATE INDEX dataset_versions_current_idx
ON dataset_versions (dataset_type, region_code, is_current);
```

Example dataset types:

```text
regional_bundle
stations
aqi
vehicle_models
```

---

### 5.10 Refresh Runs

Purpose: track ETL, source refresh, scraper runs, and failures.

```sql
CREATE TABLE refresh_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  source_name TEXT NOT NULL,
  dataset_type TEXT NOT NULL,
  region_code TEXT,

  status TEXT NOT NULL,

  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,

  records_seen INTEGER DEFAULT 0,
  records_inserted INTEGER DEFAULT 0,
  records_updated INTEGER DEFAULT 0,
  records_rejected INTEGER DEFAULT 0,

  error_message TEXT,
  metadata JSONB
);

CREATE INDEX refresh_runs_source_idx ON refresh_runs (source_name);
CREATE INDEX refresh_runs_status_idx ON refresh_runs (status);
CREATE INDEX refresh_runs_started_idx ON refresh_runs (started_at DESC);
```

---

### 5.11 Data Quality Issues

Purpose: track known data problems.

```sql
CREATE TABLE data_quality_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,

  issue_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  description TEXT,

  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
```

Example issue types:

```text
missing_coordinates
suspected_duplicate
stale_station
invalid_address
low_confidence_geocode
operator_status_unknown
```

---

## 6. Regional Dataset Design

### 6.1 Regional Bundle Shape

Example API response:

```json
{
  "region": {
    "code": "hcmc",
    "nameVi": "Thành phố Hồ Chí Minh",
    "version": "2026-06-01T00:00:00Z"
  },
  "stations": [],
  "aqiStations": [],
  "latestAqiReadings": [],
  "vehicleModels": [],
  "metadata": {
    "generatedAt": "2026-06-01T00:00:00Z",
    "checksum": "sha256...",
    "dataFreshness": {
      "stations": "2026-06-01T00:00:00Z",
      "aqi": "2026-06-01T08:00:00Z"
    }
  }
}
```

### 6.2 Region Selection Flow

Recommended flow:

```text
1. User opens GreenRoute.
2. Client calls /api/bootstrap.
3. Backend estimates coarse region from IP or default locale.
4. Backend returns suggested region and signed token.
5. UI shows suggested region.
6. User can manually change region.
7. Browser downloads region package.
8. Browser stores package in IndexedDB.
```

IP should be treated only as a rough current-region hint. It should not be described as where the user lives.

---

## 7. API Design

### 7.1 Public APIs

```text
GET /api/bootstrap
GET /api/regions
GET /api/datasets/region/:regionCode
GET /api/datasets/region/:regionCode/metadata
GET /api/vehicle-models
```

Optional later:

```text
GET /api/stations/nearby?lat=&lng=&radius=
GET /api/aqi/latest?region=
GET /api/datasets/corridor?region=&polyline=
```

For privacy, avoid corridor APIs initially because they require sending route geometry or origin/destination to the server. Prefer regional bundle + client-side corridor selection.

### 7.2 APIs That Must Not Be Public

```text
GET /api/datasets/all
GET /api/stations?country=vietnam
POST /api/refresh
POST /api/scrape
POST /api/vehicles
PUT /api/vehicles/:id
DELETE /api/vehicles/:id
```

Public users should not be able to trigger refresh/scraping jobs or write personal vehicle profiles to the server.

---

## 8. Security Design

### 8.1 Threat Model

Assume attackers can use:

- Burp Suite;
- curl;
- browser DevTools;
- custom scripts;
- modified APKs;
- VPN/proxy rotation;
- fake user-agent strings;
- changed localStorage values;
- replayed tokens until expiry.

Therefore:

> The client is untrusted.

Every authorization and quota decision must be enforced server-side.

### 8.2 What GreenRoute Is Protecting

The regional station and AQI datasets are not highly confidential. They are public/derived operational data.

The system is protecting:

1. backend availability;
2. database availability;
3. upstream data sources;
4. bandwidth cost;
5. refresh infrastructure;
6. operational logic;
7. privacy-first user trust.

The realistic security goal is:

> Make automated abuse slow, costly, rate-limited, and unable to trigger expensive backend work.

### 8.3 Dataset Access Tokens

Use short-lived, server-signed tokens.

Flow:

```text
GET /api/bootstrap
→ server returns suggested region + dataset token
```

Token payload:

```json
{
  "scope": "dataset:read",
  "region": "hcmc",
  "exp": 1710000000,
  "jti": "random-token-id"
}
```

Then:

```text
GET /api/datasets/region/hcmc
Authorization: Bearer <token>
```

Server checks:

- valid signature;
- not expired;
- correct scope;
- token region matches requested region;
- token ID has not exceeded quota;
- requester has not exceeded IP/ASN/client limits.

If a request is tampered with in Burp Suite, for example changing `/hcmc` to `/hanoi`, the server must reject it unless the token is valid for Hanoi.

### 8.4 Rate Limiting Strategy

Use multiple weak signals together.

| Signal | Trust Level | Use |
|---|---:|---|
| IP address | Medium | Basic rate limiting |
| IP prefix | Medium | VPN/mobile-network abuse control |
| ASN / hosting provider | Medium | Detect datacenter scraping |
| Token ID | High | Per-issued-token quota |
| Region requested | High | Detect region enumeration |
| Anonymous client hash | Low-Medium | Additional friction signal |
| User-Agent | Low | Pattern detection only |
| MAC address | Do not use | Not reliable or privacy-safe |

Suggested starting limits:

| Action | Example Limit |
|---|---|
| `/api/bootstrap` | 20/hour per IP prefix |
| Regional dataset pull | 10/hour per token/client |
| Region switching | 5 regions/hour per IP prefix |
| Metadata check | Higher limit, because cheap endpoint |
| Route planning | Separate quota |
| Geocoding | Separate stricter quota |
| Refresh trigger | Not public |

These are starting values and should be adjusted using real traffic observations.

### 8.5 Anonymous Client ID

A random client ID may be generated client-side:

```js
crypto.randomUUID()
```

Store locally:

```text
greenroute_client_id
```

Send it to the backend for rate limiting. Treat it as weak because it can be deleted or changed.

Server should store only:

```text
HMAC(server_secret, client_id)
```

Do not store the raw client ID.

A “Clear local data” button should delete it.

### 8.6 Hardware Identifiers and Fingerprinting

Do not use:

- MAC address;
- IMEI;
- serial number;
- persistent device fingerprinting;
- invasive browser fingerprinting.

These conflict with the privacy-first positioning and are not necessary for a public EV route-planning app.

### 8.7 Admin and Refresh Security

Separate public APIs from internal/admin operations.

Public:

```text
GET regional datasets
GET metadata
GET vehicle model catalogue
```

Internal/admin:

```text
POST refresh source
POST generate dataset snapshot
POST approve station correction
POST mark duplicate
```

Admin operations require:

- authentication;
- role-based access;
- CSRF protection if browser-based;
- audit logs;
- IP allowlist or VPN if practical;
- no public exposure.

Refresh jobs should run as scheduled backend workers, not from user requests.

---

## 9. Database Security

### 9.1 Network Isolation

Recommended deployment:

```text
Public Internet
  ↓
CDN / reverse proxy
  ↓
Express API
  ↓
Private network
  ↓
PostgreSQL
```

PostgreSQL must not be publicly accessible.

### 9.2 Database Roles

Use separate database users.

| Role | Permission |
|---|---|
| `greenroute_app_read` | Read-only access for public API |
| `greenroute_worker_write` | Insert/update station, AQI, refresh data |
| `greenroute_admin` | Manual correction/admin tools |
| `greenroute_migration` | Schema migrations only |

The public API should not connect using a superuser.

### 9.3 Secrets

Use environment variables or a secret manager for:

```text
DATABASE_URL
REDIS_URL
TOKEN_SIGNING_SECRET
ADMIN_SESSION_SECRET
SOURCE_API_KEYS
```

Never commit these into Git.

### 9.4 Logging

Do not log:

- exact route start/end coordinates;
- full search queries if they may contain home/work addresses;
- raw user vehicle profile;
- precise GPS trails;
- raw client identifiers.

Acceptable logs:

- endpoint name;
- coarse region code;
- status code;
- response time;
- dataset version;
- error category;
- short-lived abuse bucket.

---

## 10. Data Refresh and ETL Design

### 10.1 Refresh Pipeline

Recommended flow:

```text
Scheduled job
  ↓
Fetch/source scrape
  ↓
Normalize
  ↓
Validate
  ↓
Deduplicate
  ↓
Upsert into PostgreSQL
  ↓
Record refresh_run
  ↓
Generate regional snapshots
  ↓
Publish snapshot metadata
```

### 10.2 Validation Rules

Reject or flag records with:

- missing coordinates;
- coordinates outside Vietnam;
- coordinates outside expected province;
- invalid station type;
- impossible charger power;
- duplicate external ID;
- suspiciously changed location;
- stale source data.

### 10.3 Manual Correction Layer

Do not blindly overwrite manual corrections.

Example:

```text
source says address A
manual curator corrected address to B
next refresh should preserve B unless explicitly reviewed
```

Initial approach:

- use `verification_status`;
- use `confidence_score`;
- use `data_quality_issues`;
- only add a detailed manual-overrides table if needed later.

---

## 11. Frontend Impact

The frontend should not require a full rewrite.

Current behavior:

```text
Load datasets → cache in IndexedDB → route planner uses local data
```

New behavior:

```text
Bootstrap region → download regional dataset → cache in IndexedDB → route planner uses local data
```

Keep route planning client-side where possible. This avoids sending origin/destination or route geometry to the backend.

---

## 12. Migration Phases

### Phase 0 — Data Inventory

List all current data files and fields.

Expected inputs:

```text
car_charging_stations.json
bike_charging_stations.json
battery_swap_stations.json
aqi_stations.json
aqi_stations(find_address).json
vehicle defaults
```

Deliverable:

```text
docs/data_inventory.md
```

Must include:

- file path;
- record count;
- fields;
- source;
- known issues;
- target DB table.

### Phase 1 — Add PostgreSQL/PostGIS

Add:

```text
docker-compose.db.yml
migrations/
lib/db/pool.js
lib/db/repositories/
```

Deliverable:

```text
Database starts locally and migrations run cleanly.
```

### Phase 2 — Create Schema

Implement:

```text
regions
station_sources
stations
station_capabilities
station_duplicate_groups
station_duplicate_group_members
aqi_stations
aqi_readings
vehicle_models
dataset_versions
refresh_runs
data_quality_issues
```

Deliverable:

```text
npm run db:migrate
```

### Phase 3 — Seed Existing JSON

Create:

```text
scripts/seed_from_json.js
```

Requirements:

- idempotent;
- no duplicate inserts;
- validates coordinates;
- records rejected rows;
- logs import summary.

Deliverable:

```text
npm run db:seed
```

### Phase 4 — Replace Read Endpoints

Change existing dataset APIs to read from PostgreSQL.

Start with:

```text
GET /api/datasets/charging/car
GET /api/datasets/charging/bike
GET /api/datasets/charging/battery-swap
GET /api/aqi/zones
```

Keep response shape compatible.

Deliverable:

```text
Frontend works without knowing the database was added.
```

### Phase 5 — Add Regional Bundle Endpoint

Add:

```text
GET /api/bootstrap
GET /api/datasets/region/:regionCode
GET /api/datasets/region/:regionCode/metadata
```

Deliverable:

```text
Frontend can download one regional bundle and cache it in IndexedDB.
```

### Phase 6 — Snapshot Generation

Create:

```text
scripts/generate_region_snapshot.js
```

Output:

```text
dist/datasets/hcmc-<version>.json.br
dist/datasets/hanoi-<version>.json.br
```

Deliverable:

```text
Dataset is served from generated snapshot, not live DB query every time.
```

### Phase 7 — Move Refresh Jobs to DB

Modify refresh modules so they write into PostgreSQL instead of production JSON as the source of truth.

Deliverable:

```text
Refresh job updates DB and creates new dataset version.
```

### Phase 8 — Remove Public Refresh/Scraper Dependency

Ensure public users cannot trigger refresh or scraper code.

Deliverable:

```text
Public API only serves cached/snapshot data.
```

### Phase 9 — Abuse Controls

Add:

```text
Redis rate limiter
signed dataset token
region-scope validation
dataset request quotas
region-switching limits
ETag/304 support
```

Deliverable:

```text
Burp-tampered region requests fail unless token scope matches.
```

---

## 13. Acceptance Criteria for Codex Assessment

Codex implementation should be assessed against these points.

### 13.1 Architecture

- [ ] PostgreSQL + PostGIS is used for shared/public operational data.
- [ ] Redis or equivalent short-lived store is used for abuse counters, not permanent user tracking.
- [ ] Existing Node.js/Express architecture is preserved unless a change is explicitly justified.
- [ ] Frontend route planning remains client-side where possible.
- [ ] No personal trip history is moved into the backend database.

### 13.2 Database Schema

- [ ] Migrations create all required core tables.
- [ ] Spatial columns use PostGIS geometry types.
- [ ] Spatial indexes exist for region and station queries.
- [ ] Station capabilities are separated from station identity.
- [ ] AQI readings are separate from AQI stations.
- [ ] Dataset versions are tracked.
- [ ] Refresh runs are tracked.
- [ ] Data-quality issues can be recorded.

### 13.3 Data Migration

- [ ] Existing JSON station/AQI data can be imported.
- [ ] Seed scripts are idempotent.
- [ ] Duplicate station insertion is avoided.
- [ ] Invalid coordinates are rejected or flagged.
- [ ] Import logs include inserted/updated/rejected counts.

### 13.4 API Compatibility

- [ ] Existing frontend dataset calls still work during migration.
- [ ] Existing response shape is preserved until the frontend is intentionally updated.
- [ ] Regional dataset endpoints are added.
- [ ] No public endpoint returns the full Vietnam dataset.
- [ ] Public users cannot trigger refresh or scraping.

### 13.5 Privacy

- [ ] User-created vehicle profiles remain local-only.
- [ ] Current battery percentage remains local-only.
- [ ] Route history remains local-only.
- [ ] Search history remains local-only.
- [ ] Exact route coordinates are not logged by default.
- [ ] No MAC address, IMEI, serial number, or persistent hardware fingerprint is collected.

### 13.6 Abuse Resistance

- [ ] Dataset access uses signed, short-lived tokens.
- [ ] Tokens are scoped to a region.
- [ ] Region mismatch is rejected server-side.
- [ ] Rate limiting is enforced server-side.
- [ ] Burp Suite tampering cannot bypass region-token checks.
- [ ] CDN/cache headers or ETag support are implemented for dataset packages.
- [ ] Refresh jobs cannot be triggered by public users.

### 13.7 Deployment Safety

- [ ] PostgreSQL is not publicly accessible.
- [ ] Public API does not connect using a database superuser.
- [ ] Database roles are separated.
- [ ] Secrets are loaded from environment variables or secret manager.
- [ ] No secrets are committed to Git.

### 13.8 Testing

- [ ] Unit tests cover repository functions.
- [ ] Migration tests verify tables/indexes exist.
- [ ] Seed tests verify idempotency.
- [ ] API tests verify regional access and token rejection.
- [ ] Frontend smoke tests confirm route planning still works.
- [ ] IndexedDB caching still works after regional dataset download.

---

## 14. Caveats

### 14.1 Public Data Cannot Be Made Secret

A determined attacker can eventually scrape public regional packages. The system should focus on limiting abuse, cost, and service disruption rather than attempting perfect secrecy.

### 14.2 IP Geolocation Is Approximate

IP-based region detection should be treated only as a rough suggestion. The UI must allow manual region selection.

### 14.3 No-Login Design Reduces Attribution

Without accounts, abuse attribution is weaker. The system must rely on:

- token quotas;
- IP/ASN rate limits;
- CDN controls;
- short-lived counters;
- request behavior.

This is an acceptable trade-off for privacy-first operation.

### 14.4 Regional Packages May Grow Large

As coverage expands, city/province packages may become large. Later optimizations may include:

- district packages;
- corridor packages;
- map-bounds loading;
- compressed binary formats;
- tile-like dataset loading.

### 14.5 Client-Side Route Planning Limits Backend Optimization

Keeping route planning client-side protects privacy, but limits server-side analytics and optimization. Features requiring server-side trip data should remain optional and require explicit user consent.

### 14.6 Snapshot Data Can Become Stale

Versioned regional snapshots improve performance, but may become stale. Mitigation:

- show `lastUpdated`;
- show source confidence;
- show “availability not guaranteed”;
- refresh AQI more frequently than station locations;
- separate station freshness from AQI freshness.

---

## 15. Recommended First Implementation Ticket

```text
Implement PostgreSQL/PostGIS database foundation and migrate charging/battery-swap station JSON into DB while preserving existing dataset API response shapes.
```

Acceptance criteria:

```text
1. PostgreSQL + PostGIS runs locally.
2. Migrations create regions, station_sources, stations, station_capabilities, and refresh_runs.
3. Existing station JSON can be seeded idempotently.
4. Existing charging dataset endpoints read from DB.
5. Frontend route planning and station markers still work.
6. User vehicle profiles and route history remain local-only.
7. No public endpoint returns all Vietnam data.
```

---

## 16. Final Target Architecture

```text
PostgreSQL + PostGIS
  - source of truth for public datasets

Redis
  - short-lived abuse counters and token state

Express API
  - validates region tokens
  - serves region metadata
  - serves cached/snapshot datasets

Snapshot generator
  - produces versioned regional dataset packages

IndexedDB
  - stores regional package on user device

localStorage
  - stores user vehicle profile, route history, settings, selected region

No login
No MAC address
No permanent hardware fingerprint
No server-side trip history
```

This design supports scalable regional data loading, backend-controlled public datasets, privacy-first user handling, and realistic abuse resistance for GreenRoute's public launch.
