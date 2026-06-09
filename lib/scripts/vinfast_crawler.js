const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const {
  DEFAULT_CAPABILITY_KML_FILE,
  VINFAST_FAST_CHARGING_KML_URL
} = require('./vinfast_data_processor');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const OUTPUT_FILE = path.join(REPO_ROOT, 'bin', 'oldData', 'full_locators.json');

async function saveFastChargingCapabilityKml() {
  const response = await fetch(VINFAST_FAST_CHARGING_KML_URL, {
    headers: {
      'user-agent': 'GreenRouteHCMC-App/1.0',
      accept: 'application/vnd.google-earth.kml+xml,text/xml,*/*'
    }
  });

  if (!response.ok) {
    throw new Error(`Google My Maps KML fetch failed (${response.status})`);
  }

  const body = await response.text();
  fs.mkdirSync(path.dirname(DEFAULT_CAPABILITY_KML_FILE), { recursive: true });
  fs.writeFileSync(DEFAULT_CAPABILITY_KML_FILE, body);
  console.log(`Saved charging capability KML to ${DEFAULT_CAPABILITY_KML_FILE}`);
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext(devices['iPhone 13']);
  const page = await context.newPage();

  page.on('request', request => {
    if (request.url().includes('get-locators')) {
        console.log("XHR Request URL:", request.url());
        console.log("XHR Request Method:", request.method());
        console.log("XHR Request Body Data:", request.postData());
        console.log("XHR Headers:", request.headers());
    }
  });

  console.log("Navigating to Vinfast website...");
  try {
     await page.goto('https://vinfastauto.com/vn_vi/tim-kiem-showroom-tram-sac', { waitUntil: 'domcontentloaded', timeout: 60000 });
     console.log("Wait for UI to settle...");
     
     await page.waitForTimeout(5000);
     
     // Fetch the locator feed. Province filtering and coordinate validation happen
     // in vinfast_data_processor.js so the raw source remains auditable.
     const body = await page.evaluate(async () => {
         try {
             const r = await fetch('/vn_vi/get-locators', {
                 method: 'GET'
             });
             return await r.text();
         } catch(e) {
             return "Error: " + e;
         }
     });
     console.log("In-page fetch snippet returned length:", body.length);
     fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
     fs.writeFileSync(OUTPUT_FILE, body);
     console.log(`Saved raw locator feed to ${OUTPUT_FILE}`);

     try {
       await saveFastChargingCapabilityKml();
     } catch (error) {
       console.warn(`Charging capability KML refresh skipped: ${error.message}`);
     }

  } catch (e) {
     console.error("Error navigating:", e);
  } finally {
     await browser.close();
  }
})();
