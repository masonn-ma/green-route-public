const lat = 10.8231;
const lon = 106.6297;

const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code&hourly=temperature_2m,relative_humidity_2m,wind_speed_10m`;

const districts = [
    // Urban districts
    { name: "District 1", lat: 10.7769, lon: 106.7009 },
    { name: "District 3", lat: 10.7842, lon: 106.6843 },
    { name: "District 4", lat: 10.7578, lon: 106.7050 },
    { name: "District 5", lat: 10.7540, lon: 106.6660 },
    { name: "District 6", lat: 10.7481, lon: 106.6350 },
    { name: "District 7", lat: 10.7296, lon: 106.7218 },
    { name: "District 8", lat: 10.7240, lon: 106.6353 },
    { name: "District 10", lat: 10.7724, lon: 106.6670 },
    { name: "District 11", lat: 10.7630, lon: 106.6438 },
    { name: "District 12", lat: 10.8678, lon: 106.6416 },

    // Special city
    { name: "Thu Duc City", lat: 10.8491, lon: 106.7537 },

    // Inner districts
    { name: "Binh Thanh", lat: 10.8106, lon: 106.7091 },
    { name: "Phu Nhuan", lat: 10.7991, lon: 106.6798 },
    { name: "Tan Binh", lat: 10.8033, lon: 106.6520 },
    { name: "Tan Phu", lat: 10.7905, lon: 106.6280 },
    { name: "Go Vap", lat: 10.8387, lon: 106.6686 },

    // Suburban / rural districts
    { name: "Binh Tan", lat: 10.7653, lon: 106.6000 },
    { name: "Binh Chanh", lat: 10.6942, lon: 106.5733 },
    { name: "Hoc Mon", lat: 10.8833, lon: 106.5833 },
    { name: "Cu Chi", lat: 11.0400, lon: 106.5000 },
    { name: "Nha Be", lat: 10.6583, lon: 106.7325 },
    { name: "Can Gio", lat: 10.4113, lon: 106.9547 }
];

const WMO_DESCRIPTIONS = {
    0: { desc: 'Clear Sky', icon: '☀️' },
    1: { desc: 'Mainly Clear', icon: '🌤️' },
    2: { desc: 'Partly Cloudy', icon: '⛅' },
    3: { desc: 'Overcast', icon: '☁️' },
    45: { desc: 'Fog', icon: '🌫️' },
    48: { desc: 'Icy Fog', icon: '🌫️' },
    51: { desc: 'Light Drizzle', icon: '🌦️' },
    53: { desc: 'Drizzle', icon: '🌦️' },
    55: { desc: 'Heavy Drizzle', icon: '🌧️' },
    61: { desc: 'Light Rain', icon: '🌧️' },
    63: { desc: 'Rain', icon: '🌧️' },
    65: { desc: 'Heavy Rain', icon: '🌧️' },
    71: { desc: 'Light Snow', icon: '🌨️' },
    73: { desc: 'Snow', icon: '❄️' },
    75: { desc: 'Heavy Snow', icon: '❄️' },
    80: { desc: 'Rain Showers', icon: '🌦️' },
    81: { desc: 'Rain Showers', icon: '🌧️' },
    82: { desc: 'Heavy Showers', icon: '🌧️' },
    95: { desc: 'Thunderstorm', icon: '⛈️' },
    96: { desc: 'Thunderstorm', icon: '⛈️' },
    99: { desc: 'Thunderstorm', icon: '⛈️' },
};

async function fetchWeatherAt(lat, lon) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,surface_pressure,weather_code&wind_speed_unit=kmh`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Open-Meteo error ${res.status}`);
    const data = await res.json();
    const c = data.current;
    const wmo = WMO_DESCRIPTIONS[c.weather_code] ?? { desc: 'Unknown', icon: '🌡️' };
    return {
        temp: Math.round(c.temperature_2m),
        humidity: Math.round(c.relative_humidity_2m),
        windSpeed: Math.round(c.wind_speed_10m),
        pressure: Math.round(c.surface_pressure),
        weatherDesc: wmo.desc,
        weatherIcon: wmo.icon,
    };
}

window.fetchWeatherAt = fetchWeatherAt;