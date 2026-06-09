// map.js
const map = L.map('map', {
    zoomControl: false
}).setView([10.78, 106.69], 13);

L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    attribution: '&copy; OpenStreetMap contributors &copy; CARTO',
    subdomains: 'abcd',
    maxZoom: 19
}).addTo(map);

// Soft colored style with cooler grays on roads while keeping green/water areas visible.
map.getPane('tilePane').style.filter = 'saturate(1) hue-rotate(8deg) brightness(1.02) contrast(0.95)';