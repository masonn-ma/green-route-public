const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { loadWithMocks } = require('./helpers/loadWithMocks');

const modulePath = path.resolve(process.cwd(), 'lib/APIs/googleSearchScraper.js');

test('googleSearchScraper parses !3d and !4d coordinates from redirect location header', async () => {
  const mockFetch = async () => ({
    status: 302,
    headers: {
      get: (key) => {
        if (key === 'location') {
          return 'https://www.google.com/maps/place/Test+Place/!3d10.7777!4d106.6999';
        }

        return null;
      }
    },
    text: async () => ''
  });

  const googleSearchScraper = loadWithMocks(modulePath, {
    'node-fetch': mockFetch
  });

  const result = await googleSearchScraper('Test Place', 10.7, 106.6);

  assert.ok(Array.isArray(result));
  assert.equal(result.length, 1);
  assert.equal(result[0].lat, 10.7777);
  assert.equal(result[0].lon, 106.6999);
  assert.equal(result[0].source, 'google-search');
});

test('googleSearchScraper parses @lat,lon from HTML body when response is 200', async () => {
  const mockFetch = async () => ({
    status: 200,
    headers: {
      get: () => null
    },
    text: async () => '<html>...@10.8123,106.6554,17z...</html>'
  });

  const googleSearchScraper = loadWithMocks(modulePath, {
    'node-fetch': mockFetch
  });

  const result = await googleSearchScraper('Some Address');

  assert.ok(Array.isArray(result));
  assert.equal(result[0].lat, 10.8123);
  assert.equal(result[0].lon, 106.6554);
});

test('googleSearchScraper parses coordinates from pasted Google Maps URLs without fetching', async () => {
  let fetchCalled = false;
  const mockFetch = async () => {
    fetchCalled = true;
    return {
      status: 200,
      headers: {
        get: () => null
      },
      text: async () => ''
    };
  };

  const googleSearchScraper = loadWithMocks(modulePath, {
    'node-fetch': mockFetch
  });

  const atResult = await googleSearchScraper('https://www.google.com/maps/place/Test/@10.762622,106.660172,17z');
  assert.equal(atResult[0].lat, 10.762622);
  assert.equal(atResult[0].lon, 106.660172);

  const embeddedResult = await googleSearchScraper('https://www.google.com/maps/place/Test/!3d10.7777!4d106.6999');
  assert.equal(embeddedResult[0].lat, 10.7777);
  assert.equal(embeddedResult[0].lon, 106.6999);
  assert.equal(fetchCalled, false);
});

test('googleSearchScraper does not return the user-location bias as a search result', async () => {
  const mockFetch = async () => ({
    status: 200,
    headers: {
      get: () => null
    },
    text: async () => '<html>Search page centered at @10.801234,106.701234,15z</html>'
  });

  const googleSearchScraper = loadWithMocks(modulePath, {
    'node-fetch': mockFetch
  });

  const result = await googleSearchScraper('Missing Place', 10.801234, 106.701234);
  assert.equal(result, null);
});

test('googleSearchScraper returns null when no coordinates are discoverable', async () => {
  const mockFetch = async () => ({
    status: 302,
    headers: {
      get: () => 'https://www.google.com/maps/search/no-coordinates'
    },
    text: async () => ''
  });

  const googleSearchScraper = loadWithMocks(modulePath, {
    'node-fetch': mockFetch
  });

  const result = await googleSearchScraper('Unknown Place');
  assert.equal(result, null);
});
