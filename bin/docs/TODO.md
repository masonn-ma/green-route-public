# Local-First Public Release TODO

## Server-Mediated Protected Refresh

- Move Cloudflare/IQAir-blocked refresh work into controlled backend jobs before public release.
- Add per-source rate limits, cooldowns, retries with backoff, and snapshot caching.
- Reason: browser-direct fetches are only suitable for CORS-friendly sources. Protected sources can fail under CORS, anti-bot challenges, or traffic spikes, and unmanaged client traffic can overload upstream services.

## Practical Hardening

- Bundle and minify frontend assets before shipping.
- Stop exposing scraper internals and raw implementation files as public static assets.
- Keep secrets, protected-source scraping logic, and refresh orchestration off the client.
- Harden the Android WebView wrapper before distribution.
- Reason: client code is inspectable. Hardening does not make ideas impossible to copy, but it reduces casual cloning, accidental leakage, and exposure of sensitive operational logic.

## IndexedDB For Heavy Local Data

- Keep vehicles, location, trip history, and settings in `localStorage`.
- Keep AQI, charging, battery-swap, and future regional datasets in IndexedDB.
- Reason: `localStorage` is commonly limited to around 5 MB and blocks the main thread. Current HCMC station snapshots are already large enough that regional expansion would be fragile without IndexedDB.

## Browser-Direct Source Policy

- Browser-direct refresh is acceptable only for sources that allow CORS and have acceptable usage terms.
- Protected or unstable sources should remain server-mediated.
- Reason: forcing protected sources into browser scraping exposes logic, loses centralized abuse protection, and can make the app fail unpredictably for users.
