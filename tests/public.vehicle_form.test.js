const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function readPage(relativePath) {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

for (const page of ['public/pages/index-desktop.html', 'public/pages/index-mobile.html']) {
  test(`${page} exposes vehicle category and charging-car 250kW checkbox`, () => {
    const html = readPage(page);

    assert.match(html, /id="vehicleClassInput"/);
    assert.match(html, /value="battery_swap_bike"/);
    assert.match(html, /value="charging_bike"/);
    assert.match(html, /value="charging_car"/);
    assert.match(html, /id="supportsDc250Input"/);
    assert.match(html, /id="modelInput"/);
    assert.match(html, /id="vinfastModelList"/);
    assert.match(html, /Can the car battery take full advantage of 250kW charging\?/);
  });
}
