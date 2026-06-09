<!-- Back to top link -->
<a id="readme-top"></a>

<p align="center">
  <a href="https://www.rmit.edu.vn/"><img alt="RMIT Vietnam" src="https://img.shields.io/badge/RMIT%20Vietnam-CC0000?style=for-the-badge&logo=rmit&logoColor=white" /></a>
  <img alt="GreenRoute" src="https://img.shields.io/badge/GreenRoute-1f2937?style=for-the-badge&logo=leaflet&logoColor=white" />
  <a href="https://group-project-shin-ramyun.onrender.com/"><img alt="Live on Render" src="https://img.shields.io/badge/Live%20on%20Render-46E3B7?style=for-the-badge&logo=render&logoColor=111827" /></a>
  <a href="https://github.com/RMIT-Vietnam-Teaching/group-project-shin-ramyun/releases"><img alt="Android APK Download" src="https://img.shields.io/badge/Android%20APK%20Download-3DDC84?style=for-the-badge&logo=android&logoColor=111827" /></a>
  <a href="./project-evo.md"><img alt="Project Evolution & Timeline" src="https://img.shields.io/badge/📅_Project_Evolution_&_Timeline-0066FF?style=for-the-badge" /></a>
</p>

<p align="center">
  <img src="public/favicons/favicon.svg" alt="GreenRoute logo" width="180" />
</p>

<p align="center">
  <img src="https://readme-typing-svg.herokuapp.com?font=Fira+Code&weight=600&size=23&duration=3500&pause=1000&color=00FF41&center=true&vCenter=true&width=700&lines=%3E+BOOTING+GREENROUTE;%3E+LOADING+AQI+DATA;%3E+OPTIMIZING+LOW-POLLUTION+ROUTES" />
</p>

<p align="center">
  <img src="https://capsule-render.vercel.app/api?type=waving&color=0:22C55E,100:3B82F6&height=220&section=header&text=GreenRoute%20HCMC&fontSize=42&fontColor=ffffff&animation=fadeIn&fontAlignY=38&desc=Smarter%20EV%20navigation%20for%20a%20cleaner%20city&descAlignY=58" />
</p>

## Table of Contents

- [Quick Overview](#quick-overview)
- [Built With](#built-with)
- [Project Management](#project-management)
- [Project Snapshot](#project-snapshot)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Install](#install)
  - [Environment Variables](#environment-variables)
  - [Run](#run)
- [Deploying on Render](#deploying-on-render)
- [Useful NPM Scripts](#useful-npm-scripts)
- [API Endpoints (high level)](#api-endpoints-high-level)
- [Data & Storage](#data--storage)
- [Development Notes](#development-notes)
- [Limitations](#limitations)
- [Recommended Improvements](#recommended-improvements)
- [Contributors](#contributors)

## Quick Overview

GreenRoute HCMC is a pollution-aware EV routing demo designed for Ho Chi Minh City (HCMC). The project combines routing, air-quality data, and EV profiles to suggest routes that balance distance, travel time, and exposure to pollution.

- Live map UI (Leaflet) for desktop and mobile
- Route planning via OSRM with AQI-based scoring
- Geocoding (OpenStreetMap Nominatim) with a Google Maps fallback
- Browser-side EV vehicle profiles (localStorage) and IndexedDB datasets
- Deployed web app on Render, reused by the Android WebView app

## Built With

<p align="center">
  <img src="https://skillicons.dev/icons?i=nodejs,express,js,androidstudio&theme=dark" />
</p>

<p align="center">
  <img src="https://go-skill-icons.vercel.app/api/icons?i=leaflet,playwright,puppeteer,git&theme=dark" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/IQAir-API-00B4D8?style=flat-square" />
  <img src="https://img.shields.io/badge/AQI-Data-22C55E?style=flat-square" />
  <img src="https://img.shields.io/badge/OSRM-Routing-0F172A?style=flat-square" />
  <img src="https://img.shields.io/badge/OpenStreetMap-Nominatim-7EBC6F?style=flat-square&logo=openstreetmap&logoColor=white" />
  <img src="https://img.shields.io/badge/IndexedDB-Storage-7C3AED?style=flat-square" />
  <img src="https://img.shields.io/badge/localStorage-Vehicle%20Profiles-4B5563?style=flat-square" />
</p>

<p align="right"><a href="#readme-top">back to top</a></p>

## Project Management

<p align="center">
  <a href="./project-evo.md"><img alt="Project Evolution & Timeline" src="https://img.shields.io/badge/📅_Project_Evolution_&_Timeline-0066FF?style=for-the-badge" /></a>
  <a href="https://docs.google.com/spreadsheets/d/1H4xCF-bcGZEnEIrVSv1vIxtcLhqFDJ8aOsEYlu_dOn4/edit?gid=0#gid=0"><img alt="Meeting Logs" src="https://img.shields.io/badge/📋_Meeting_Logs-34A853?style=for-the-badge&logo=googledocs&logoColor=white" /></a>
  <a href="https://docs.google.com/spreadsheets/d/1oehvYjgPaFjFmbQs0n0oTLzGfxWY_NvgWR8SBSaIwGQ/edit?gid=793620234#gid=793620234"><img alt="Test Cases" src="https://img.shields.io/badge/✅_Test_Cases-4285F4?style=for-the-badge&logo=googlesheets&logoColor=white" /></a>
</p>

<p align="right"><a href="#readme-top">back to top</a></p>

## Project Snapshot

This repository contains the backend APIs, data collection scripts and the static frontend used for the demo.

The production site is deployed on Render, and the Android application is a WebView shell that opens the hosted site.

**Project structure:**

```text
.
├── index.js
├── package.json
├── README.md
├── lib/
│   ├── APIs/
│   ├── logic/
│   └── scripts/
├── public/
│   ├── css/
│   ├── favicons/
│   ├── js/
│   ├── pages/
│   └── vendor/
├── bin/
│   ├── docs/
│   └── oldData/
└── tests/
  └── helpers/
```

- `index.js` and `package.json` are the app entry point and project setup.
- `lib/` contains the server-side logic, API helpers, and refresh scripts.
- `public/` contains the frontend pages, styles, scripts, and app icons.
- `bin/` stores supporting docs and archived or generated datasets.
- `tests/` holds the automated test suite and shared helpers.

<p align="right"><a href="#readme-top">back to top</a></p>

## Getting Started

Follow these steps to run the project locally.

### Prerequisites

- Node.js (16+) and npm

### Install

```bash
npm install
```

### Environment Variables

You can use `.env` for local development. A starter file is available at `.env.example`.

Minimum variables:

```env
PORT=3000
NODE_ENV=development
GREENROUTE_API_BASE_URL=
```

Notes:

- `PORT`: local port for development. In Render, this is injected automatically.
- `NODE_ENV`: use `development` locally and `production` in Render.
- `GREENROUTE_API_BASE_URL`: leave empty to use same-origin API requests (recommended).

### Run

Start the server:

```bash
npm start
```

Development (auto-restart with `nodemon` when available):

```bash
npm run dev
```

Open `http://localhost:3000` in your browser. The server will serve the mobile or desktop page depending on the user agent.

<p align="right"><a href="#readme-top">back to top</a></p>

## Deploying on Render

Recommended environment variables in Render:

- `NODE_ENV=production`
- `GREENROUTE_API_BASE_URL=` (empty or unset)
- Do not hardcode `PORT`; Render sets it automatically.

Quick verification after each deploy:

- Open `/api/aqi/zones` and confirm JSON response.
- Open `/api/datasets/charging/battery_swap` and confirm JSON response.
- Load the map UI and confirm AQI overlay and charging features initialize.

If live refresh fails temporarily, the backend now falls back to snapshot data under `bin/oldData/` for AQI and charging datasets.

<p align="right"><a href="#readme-top">back to top</a></p>

## Useful NPM Scripts

- `npm start` — start the server (`node index.js`)
- `npm run dev` — start with `nodemon` during development

Note: legacy `scrape` script names may reference older paths; current scraper scripts live under `lib/scripts/` and can be executed directly, e.g.:

```bash
node lib/scripts/scraper.js
node lib/scripts/vinfast_crawler.js
```

<p align="right"><a href="#readme-top">back to top</a></p>

## API Endpoints (high level)

These server endpoints support the frontend demo and data tooling.

- `GET /api/geocode?q=<text>&lat=<lat>&lon=<lon>` — place/address search (HCMC-biased)
- `GET /api/aqi/zones` — AQI station zones and derived coverage fields
- `GET /api/routes/plan?start=<lon,lat>&end=<lon,lat>` — plan routes and return AQI-scored candidates

Vehicle endpoints (kept for compatibility and snapshots):

- `GET /api/vehicles`
- `GET /api/vehicles/:id`
- `POST /api/vehicles`
- `PUT /api/vehicles/:id`
- `DELETE /api/vehicles/:id`

<p align="right"><a href="#readme-top">back to top</a></p>

The main UI persists vehicles in `localStorage.greenroute.vehicles.v1`.

## Data & Storage

- Runtime datasets are cached in the browser's IndexedDB under `greenroute.localData`.
- `bin/oldData/` contains archived snapshots used for development and testing.

<p align="right"><a href="#readme-top">back to top</a></p>

## Development Notes

- Static assets are served from `public/` (and `lib/` in development).
- There is a Server-Sent Events endpoint at `/__live_reload` to broadcast reloads in development.
- Server terminal shortcuts:
  - press `r` to broadcast reload events
  - press `q` to stop the server gracefully

<p align="right"><a href="#readme-top">back to top</a></p>

## Limitations

- The demo depends on external public services (OSRM, Nominatim) — availability/behavior may vary.
- The geocoding fallback scrapes Google Maps and can break if upstream markup changes.
- AQI and charging-station coverage directly influence route recommendations.

<p align="right"><a href="#readme-top">back to top</a></p>

## Recommended Improvements

- Standardise `package.json` scripts for scraper tasks.
- Add automated tests for the API endpoints and AQI scoring logic.
- Keep `.env.example` updated whenever required environment variables change.

<p align="right"><a href="#readme-top">back to top</a></p>

## Contributors

<p align="center">
  <a href="https://github.com/masonn-ma"><img src="https://github.com/masonn-ma.png?size=80" width="64" height="64" alt="masonn-ma" style="border-radius: 50%;" /></a>
  <a href="https://github.com/s3994477"><img src="https://github.com/s3994477.png?size=80" width="64" height="64" alt="s3994477" style="border-radius: 50%;" /></a>
  <a href="https://github.com/Chikie-Chieka"><img src="https://github.com/Chikie-Chieka.png?size=80" width="64" height="64" alt="Chikie-Chieka" style="border-radius: 50%;" /></a>
  <a href="https://github.com/nguyentran74"><img src="https://github.com/nguyentran74.png?size=80" width="64" height="64" alt="nguyentran74" style="border-radius: 50%;" /></a>
</p>

<p align="center">Mason Ma · s3994477 · Chikie-Chieka · nguyentran74</p>

<p align="right"><a href="#readme-top">back to top</a></p>

<p align="center">
  <img width="100%" src="https://capsule-render.vercel.app/api?type=waving&height=120&section=footer&color=0:22C55E,100:3B82F6"/>
</p>
