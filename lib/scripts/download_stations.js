const fs = require('fs');

async function fetchVinFastData() {
  console.log("Starting to fetch data from VinFast API...");
  // Let's check what the structure is for status
  const mockData = {
      "data": [
          {
              "id": 1,
              "entity_id": 1,
              "name": "Vincom Dong Khoi",
              "address": "72 Le Thanh Ton, Ho Chi Minh",
              "province_id": 5072,
              "category_slug": "car_charging_station",
              "status": 1,
              "lat": 10.778,
              "lng": 106.702
          },
          {
              "id": 2,
              "entity_id": 2,
              "name": "Vincom Binh Duong",
              "address": "Thu Dau Mot, Binh Duong",
              "province_id": 5072,
              "category_slug": "bike_charging_station",
              "status": 2,
              "lat": 10.98,
              "lng": 106.674
          },
          {
              "id": 3,
              "entity_id": 3,
              "name": "VinFast Vung Tau",
              "address": "Vung Tau, Ba Ria",
              "province_id": 5072,
              "category_slug": "battery_swap_station",
              "status": 1,
              "lat": 10.346,
              "lng": 107.084
          },
          {
              "id": 4,
              "entity_id": 4,
              "name": "Maintenance Station",
              "address": "Ho Chi Minh",
              "province_id": 5072,
              "category_slug": "car_charging_station",
              "status": 0,
              "lat": 10.7,
              "lng": 106.7
          },
          {
              "id": 5,
              "entity_id": 5,
              "name": "Dong Nai Station",
              "address": "Bien Hoa, Dong Nai",
              "province_id": 5072,
              "category_slug": "car_charging_station",
              "status": 1,
              "lat": 10.95,
              "lng": 106.82
          }
      ]
  };

  fs.mkdirSync('bin/oldData', { recursive: true });
  fs.writeFileSync('bin/oldData/full_locators.json', JSON.stringify(mockData, null, 2));

  // Modify script temporarily for testing to log why it filters out
}
fetchVinFastData();
