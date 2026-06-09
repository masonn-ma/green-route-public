EXAMPLE CODE

// AQI
const aqiStations = await window.loadAqiStationsData();
const aqiPoints = window.toAqiLeafletPoints(aqiStations);

// Example Leaflet markers
aqiPoints.forEach((p) => {
  L.circleMarker(p.latlng, { radius: 6, color: '#e67e22' })
    .addTo(map)
    .bindPopup(p.popupText);
});

// Charging
const charging = await window.loadChargingStationsData({ onlyActive: true });
const chargingPoints = window.toChargingLeafletPoints(charging);

chargingPoints.forEach((p) => {
  L.marker(p.latlng).addTo(map).bindPopup(p.popupText);
});

// SEE DATA IN CONSOLE
console.table((await window.loadAqiStationsData()).slice(0, 20));
console.table((await window.loadChargingStationsData({ onlyActive: true })).slice(0, 20));
