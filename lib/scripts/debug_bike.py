import json

with open('bin/oldData/full_locators.json', 'r') as f:
    data = json.load(f).get('data', [])

print("Length: ", len(data))
hcm_bike_count = 0
for station in data:
    if not station: continue
    
    cat = station.get('category_slug', '')
    addr = (station.get('address', '') or '').lower()
    
    if cat == 'bike_charging_station':
        if 'ho chi minh' in addr or 'hcm' in addr or 'thu duc' in addr:
            hcm_bike_count += 1

print(f"HCMC pure bike stations: {hcm_bike_count}")
