const menuBtn = document.getElementById("menuBtn");
const dropdown = document.getElementById("dropdown");
const topBar = document.getElementById("topBar");
const closeBtn = document.getElementById("closeBtn");
const searchInput = document.getElementById("searchInput");
const suggestions = document.getElementById("suggestions");
const searchContainer = document.querySelector(".search-container");
const vehicleBtn = document.getElementById("vehicleBtn");
const vehicleInfo = document.getElementById("vehicle-info");
const modalBackdrop = document.getElementById("modal-backdrop");
const vehicleEditBackdrop = document.getElementById("vehicleEdit-backdrop");
const clearBtn = document.getElementById("vClearBtn");
const directionBtn = document.getElementById("directionBtn");
const directionInfo = document.getElementById("direction-info");
const dClearBtn = document.getElementById("dClearBtn");
const searchInfo = document.getElementById("search-info");
const historyBtn = document.getElementById("historyBtn");
const historyInfo = document.getElementById("history-info");
const hClearBtn = document.getElementById("hClearBtn");
const vehicleNameDisplay = document.getElementById("vehicleNameDisplay");

let isOpen = false;

// Initialize map switch indicator
function initMapSwitch() {
  const sw = document.querySelector('.map-switch');
  const ind = document.querySelector('.map-switch-indicator');
  const btns = sw.querySelectorAll('.map-switch-btn');

  function moveIndicator(btn) {
    ind.style.left = btn.offsetLeft + 'px';
    ind.style.width = btn.offsetWidth + 'px';
  }

  btns.forEach(btn => {
    btn.addEventListener('click', () => {
      btns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      moveIndicator(btn);
    });
  });

  // Init on whichever button starts active
  const active = sw.querySelector('.map-switch-btn.active');
  if (active) moveIndicator(active);
}

document.addEventListener('DOMContentLoaded', initMapSwitch);

// Initialize AQI legend minimize button
function initLegendMinimize() {
  const legend = document.getElementById('aqiLegend');
  const minimizeBtn = document.querySelector('.legend-minimize-btn');

  if (minimizeBtn) {
    minimizeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      legend.classList.toggle('minimized');
      minimizeBtn.textContent = legend.classList.contains('minimized') ? '+' : '−';
    });
  }
}

document.addEventListener('DOMContentLoaded', initLegendMinimize);

// OPEN MENU
menuBtn.addEventListener("click", (e) => {
  e.stopPropagation(); // prevent instant close

  isOpen = true;

  dropdown.classList.add("show");
  topBar.classList.add("open");

  menuBtn.style.display = "none";
});

// CLOSE MENU (button)
closeBtn.addEventListener("click", (e) => {
  e.stopPropagation();

  closeMenu();
});

// CLOSE MENU (outside click)
document.addEventListener("click", (e) => {
  // Don't close if direction panel is open
  if (directionInfo.classList.contains('show')) {
    return;
  }

  if (!e.target.closest(".dropdown") && !e.target.closest(".vehicle-info") && !e.target.closest(".vehicle-item") && !e.target.closest(".modal") && !e.target.closest(".direction-info") && !e.target.closest(".search-info") && !e.target.closest(".backdrop") && !e.target.closest(".vehicle-edit-backdrop") && !e.target.closest(".left-section") && !e.target.closest(".history-info")) {
    closeMenu();
  }
});

// REUSABLE CLOSE FUNCTION
function closeMenu() {
  isOpen = false;

  dropdown.classList.remove("show");
  topBar.classList.remove("open");
  vehicleInfo.classList.remove("show");
  directionInfo.classList.remove("show");
  historyInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");
  searchContainer.inert = false; // Re-enable search when menu is closed

  menuBtn.style.display = "flex";
}

// SUGGESTIONS
// Show when clicked
// searchInput.addEventListener("focus", () => {
//   suggestions.classList.add("show");
//   searchContainer.style.height = "auto"; // expand container for suggestions
// });

// Hide when clicking outside
document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-container")) {
    suggestions.classList.remove("show");
    searchContainer.style.height = ""; // reset to CSS default height
  }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-info") && !e.target.closest(".search-container")) {
    searchInfo.classList.remove("show");
  }
});

// VEHICLE
vehicleBtn.addEventListener("click", () => {
  vehicleInfo.classList.add("show");
  modalBackdrop.classList.add("show");
  historyInfo.classList.remove("show");
  directionInfo.classList.remove("show");
  searchContainer.inert = true; // Disable search while vehicle info is open
});

// Clear button to close vehicle info
clearBtn.addEventListener("click", () => {
  vehicleInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");
  searchContainer.inert = false; // Re-enable search when vehicle info is closed
});

// DIRECTION
directionBtn.addEventListener("click", () => {
  directionInfo.classList.add("show");
  vehicleInfo.classList.remove("show");
  historyInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");
  searchContainer.inert = true; // Disable search while direction info is open

  // Populate start dropdown with "Current Location" option using stored user location
  populateStartDropdownWithUserLocation();
});

// Clear button to close direction info
dClearBtn.addEventListener("click", () => {
  directionInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");
  searchContainer.inert = false; // Re-enable search when direction info is closed
  if (typeof window.clearSearchMarker === 'function') {
    window.clearSearchMarker();
  }
  if (typeof clearRoutes === 'function') {
    clearRoutes();
  }
});

// Minimize button to close direction info panel without clearing routes
const dMinimizeBtn = document.getElementById("dMinimizeBtn");
dMinimizeBtn.addEventListener("click", () => {
  directionInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");
  searchContainer.inert = false; // Re-enable search when direction info is closed
  // Note: Routes are NOT cleared when minimizing
});

// HISTORY
historyBtn.addEventListener("click", () => {
  historyInfo.classList.add("show");
  directionInfo.classList.remove("show");
  vehicleInfo.classList.remove("show");
  modalBackdrop.classList.add("show");
  searchContainer.inert = true; // Disable search while history info is open

  // Populate history list
  renderTripHistory();
});

// Clear button to close history info
hClearBtn.addEventListener("click", () => {
  historyInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");
  searchContainer.inert = false; // Re-enable search when history info is closed
});

// Populate start dropdown with current location option
function populateStartDropdownWithUserLocation() {
  const startDropdown = document.getElementById("startDropdown");
  if (!startDropdown) return;

  // Clear existing items
  startDropdown.innerHTML = '';

  // Try to load user location from storage
  let userLocation = null;
  if (window.greenRouteLocation && typeof window.greenRouteLocation.loadUserLocation === 'function') {
    userLocation = window.greenRouteLocation.loadUserLocation();
  }

  // Always add current location option
  const currentLocItem = document.createElement('div');
  currentLocItem.className = 'dropdown-item';
  currentLocItem.textContent = '📍 Current Location';
  currentLocItem.style.cursor = 'pointer';

  currentLocItem.addEventListener('click', async (e) => {
    e.stopPropagation();

    const startInput = document.getElementById('startInput');
    if (!startInput) return;

    // Use stored location if available, otherwise request fresh location
    if (userLocation) {
      startInput.value = `Current Location (${userLocation.lat.toFixed(4)}, ${userLocation.lon.toFixed(4)})`;
    } else {
      startInput.value = 'Detecting location...';

      // Request location if available
      if (window.greenRouteLocation && typeof window.greenRouteLocation.loadUserLocation === 'function') {
        const freshLocation = window.greenRouteLocation.loadUserLocation(0); // Check with any age
        if (freshLocation) {
          startInput.value = `Current Location (${freshLocation.lat.toFixed(4)}, ${freshLocation.lon.toFixed(4)})`;
        } else {
          // Fallback: just set as "Current Location" text
          startInput.value = 'Current Location';
        }
      } else {
        startInput.value = 'Current Location';
      }
    }

    startDropdown.classList.remove('show');
  });

  startDropdown.appendChild(currentLocItem);

  // Add any other preset options if desired
  const homeItem = document.createElement('div');
  homeItem.className = 'dropdown-item';
  homeItem.textContent = '🏠 Home';
  startDropdown.appendChild(homeItem);

  const workItem = document.createElement('div');
  workItem.className = 'dropdown-item';
  workItem.textContent = '💼 Work';
  startDropdown.appendChild(workItem);
}

// VEHICLE MANAGEMENT
const vehicleListEl = document.getElementById("vehicleList");
const modal = document.getElementById("vehicleModal");

let vehicles = [];

let selectedVehicleIndex = null;
let chosenVehicle = null;
const CHOSEN_VEHICLE_STORAGE_KEY = 'greenroute.chosenVehicleId.v1';
const DEFAULT_VEHICLE_CLASS = 'battery_swap_bike';
const VEHICLE_CLASS_LABELS = {
  battery_swap_bike: 'Battery-swap bike',
  charging_bike: 'Charging bike',
  charging_car: 'Charging car'
};
const VEHICLE_CLASS_STATION_TYPES = {
  battery_swap_bike: 'battery_swap',
  charging_bike: 'bike_charging',
  charging_car: 'car_charging'
};
const VINFAST_DC250_COMPATIBLE_MODELS = new Set([
  'vf6',
  'vf7',
  'vf8',
  'vf9'
]);

function normalizeBrand(value) {
  return String(value || '').trim().toLowerCase();
}

function isChargingVinfastCar(vehicleClass, brand) {
  return normalizeVehicleClass(vehicleClass) === 'charging_car' && normalizeBrand(brand) === 'vinfast';
}

function normalizeVinfastModel(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-_]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function supportsDc250ForVinfastModel(model) {
  return VINFAST_DC250_COMPATIBLE_MODELS.has(normalizeVinfastModel(model));
}

function resolveDc250Support(vehicleClass, brand, model, manualOverride) {
  if (normalizeVehicleClass(vehicleClass) === 'charging_car' && normalizeBrand(brand) === 'vinfast') {
    return supportsDc250ForVinfastModel(model);
  }

  if (normalizeVehicleClass(vehicleClass) === 'charging_car') {
    return manualOverride === true;
  }

  return false;
}

function normalizeVehicleClass(value) {
  return VEHICLE_CLASS_LABELS[value] ? value : DEFAULT_VEHICLE_CLASS;
}

function getVehicleClassLabel(value) {
  return VEHICLE_CLASS_LABELS[normalizeVehicleClass(value)];
}

function getStationTypeForVehicleClass(value) {
  return VEHICLE_CLASS_STATION_TYPES[normalizeVehicleClass(value)] || 'battery_swap';
}

function getChosenVehicleStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function readChosenVehicleId() {
  const storage = getChosenVehicleStorage();
  if (!storage) {
    return null;
  }

  return storage.getItem(CHOSEN_VEHICLE_STORAGE_KEY);
}

function writeChosenVehicleId(vehicleId) {
  const storage = getChosenVehicleStorage();
  if (!storage) {
    return;
  }

  if (vehicleId) {
    storage.setItem(CHOSEN_VEHICLE_STORAGE_KEY, String(vehicleId));
  } else {
    storage.removeItem(CHOSEN_VEHICLE_STORAGE_KEY);
  }
}

function updateDc250CompatibilityVisibility() {
  const vehicleClassInput = document.getElementById("vehicleClassInput");
  const group = document.getElementById("dc250CompatibilityGroup");
  const checkbox = document.getElementById("supportsDc250Input");
  const brandInput = document.getElementById("brandInput");
  if (!vehicleClassInput || !group || !checkbox || !brandInput) {
    return;
  }

  const isChargingCar = normalizeVehicleClass(vehicleClassInput.value) === 'charging_car';
  const isVinfastChargingCar = isChargingVinfastCar(vehicleClassInput.value, brandInput.value);
  const shouldShow = isChargingCar && !isVinfastChargingCar;
  group.classList.toggle('hidden', !shouldShow);
  checkbox.disabled = !shouldShow;
  if (!shouldShow) {
    checkbox.checked = false;
  }
}

function updateVinfastModelVisibility() {
  const brandInput = document.getElementById("brandInput");
  const vehicleClassInput = document.getElementById("vehicleClassInput");
  const modelLabel = document.getElementById("vinfastModelGroup");
  const modelInputGroup = document.getElementById("vinfastModelGroupInput");
  if (!brandInput || !vehicleClassInput || !modelLabel || !modelInputGroup) {
    return;
  }

  const shouldShowModel = isChargingVinfastCar(vehicleClassInput.value, brandInput.value);
  modelLabel.style.display = shouldShowModel ? '' : 'none';
  modelInputGroup.style.display = shouldShowModel ? '' : 'none';
  if (!shouldShowModel) {
    const modelInput = document.getElementById("modelInput");
    if (modelInput) {
      modelInput.value = '';
    }
  }
}

function updateVehicleNameDisplay() {
  if (!vehicleNameDisplay) {
    return;
  }

  if (!chosenVehicle) {
    vehicleNameDisplay.textContent = "No vehicle";
    return;
  }

  const brand = chosenVehicle.brand || "Unnamed vehicle";
  const hasRange = Number.isFinite(Number(chosenVehicle.drivingRange));
  const modelSuffix = chosenVehicle.model ? ` (${chosenVehicle.model})` : '';

  vehicleNameDisplay.textContent = hasRange
    ? `${brand}${modelSuffix} (${chosenVehicle.drivingRange} km)`
    : `${brand}${modelSuffix}`;
}

function getVehicleStore() {
  if (typeof window !== 'undefined' && window.greenRouteDataStore) {
    return window.greenRouteDataStore;
  }

  throw new Error('Local vehicle storage is unavailable.');
}

const VEHICLE_FIELD_LABELS = {
  brand: 'Brand',
  batteryPercent: 'Battery percentage',
  drivingRange: 'Driving range',
  model: 'Model',
  year: 'Year'
};

const VEHICLE_VALIDATION_MESSAGES = {
  batteryPercent: 'Please enter a valid battery percentage between 0 and 100.',
  drivingRange: 'Please enter a valid driving range.'
};

function formatVehicleSaveError(error) {
  const details = Array.isArray(error?.details) ? error.details : [];
  const requiredFields = [];
  const otherMessages = [];

  details.forEach((detail) => {
    if (typeof detail !== 'string') {
      return;
    }

    const requiredMatch = detail.match(/^([a-zA-Z][\w]*) is required\.$/);
    if (requiredMatch) {
      if (requiredMatch[1] === 'brand') {
        requiredFields.push('Please select a brand');
      } else {
        requiredFields.push(VEHICLE_FIELD_LABELS[requiredMatch[1]] || requiredMatch[1]);
      }
      return;
    }

    const readableMessage = VEHICLE_VALIDATION_MESSAGES[
      detail.match(/^([a-zA-Z][\w]*) must /)?.[1]
    ];
    if (readableMessage) {
      otherMessages.push(readableMessage);
      return;
    }

    otherMessages.push(detail);
  });

  if (requiredFields.length > 0) {
    if (requiredFields.length === 1) {
      return requiredFields[0] === 'Please select a brand'
        ? requiredFields[0]
        : `Please fill in ${requiredFields[0]}.`;
    }

    const lastField = requiredFields[requiredFields.length - 1];
    if (requiredFields.includes('Please select a brand')) {
      return `Please select a brand, and fill in ${requiredFields.filter((field) => field !== 'Please select a brand').join(', ')}.`;
    }

    return `Please fill in ${requiredFields.slice(0, -1).join(', ')} and ${lastField}.`;
  }

  if (otherMessages.length > 0) {
    return otherMessages.join(' ');
  }

  return error?.message || 'Failed to save vehicle';
}

function buildVehiclePayloadFromForm() {
  const toNumberOrNull = (value) => {
    const normalized = String(value ?? '').trim();
    if (!normalized) {
      return null;
    }

    const number = Number(normalized);
    return Number.isFinite(number) ? number : null;
  };

  const brand = document.getElementById("brandInput").value;
  const vehicleClass = normalizeVehicleClass(document.getElementById("vehicleClassInput")?.value);
  const batteryPercent = toNumberOrNull(document.getElementById("batteryInput").value);
  const drivingRange = toNumberOrNull(document.getElementById("rangeInput").value);
  const model = document.getElementById("modelInput")?.value;
  const checkboxManualValue = document.getElementById("supportsDc250Input")?.checked === true;
  const supportsDc250Kw = resolveDc250Support(
    vehicleClass,
    brand,
    model,
    checkboxManualValue
  );

  if (batteryPercent !== null && (batteryPercent < 0 || batteryPercent > 100)) {
    throw new Error('Battery percentage must be between 0 and 100.');
  }

  if (isChargingVinfastCar(vehicleClass, brand) && !model?.trim()) {
    throw new Error('Please enter the VinFast model.');
  }

  return {
    brand,
    vehicleClass,
    supportsDc250Kw,
    batteryPercent,
    drivingRange,
    model: model?.trim() || null
  };
}

async function refreshVehicles() {
  vehicles = await getVehicleStore().listVehicles();
  const savedVehicleId = readChosenVehicleId();

  if (chosenVehicle?.id) {
    chosenVehicle = vehicles.find((vehicle) => vehicle.id === chosenVehicle.id) || null;
    if (!chosenVehicle) {
      writeChosenVehicleId(null);
    }
  }

  if (!chosenVehicle && savedVehicleId) {
    chosenVehicle = vehicles.find((vehicle) => vehicle.id === savedVehicleId) || null;
    if (!chosenVehicle) {
      writeChosenVehicleId(null);
    }
  }

  if (chosenVehicle?.id) {
    const chosenIndex = vehicles.findIndex((vehicle) => vehicle.id === chosenVehicle.id);
    selectedVehicleIndex = chosenIndex >= 0 ? chosenIndex : selectedVehicleIndex;
    applyVehicleBatteryToSlider(chosenVehicle?.batteryPercent);
  }

  updateVehicleNameDisplay();

  if (
    selectedVehicleIndex !== null
    && (selectedVehicleIndex < 0 || selectedVehicleIndex >= vehicles.length)
  ) {
    selectedVehicleIndex = null;
  }
}

// 🔄 Render list
function renderVehicles() {
  vehicleListEl.innerHTML = "";

  vehicles.forEach((v, index) => {
    const item = document.createElement("div");
    item.className = "vehicle-item";

    if (index === selectedVehicleIndex) {
      item.classList.add("selected");
    }

    item.innerHTML = `
      <div class="vehicle-header">
        <span>${v.brand}</span>
        <button class="expandBtn">▼</button>
      </div>

      <div class="vehicle-details">
        <div>
          🚙 Type: ${getVehicleClassLabel(v.vehicleClass)} <br>
          🔋 Battery Percentage: ${v.batteryPercent}% <br>
          ⚡ Range: ${v.drivingRange} km
          ${v.model ? `<br>🚗 Model: ${v.model}` : ''}
          ${normalizeVehicleClass(v.vehicleClass) === 'charging_car' ? `<br>⚡ 250kW support: ${resolveDc250Support(v.vehicleClass, v.brand, v.model, v.supportsDc250Kw) ? 'Yes' : 'No'}` : ''}
        </div>
        <div class="vehicle-edits">
          <button class="editBtn">Edit</button>
          <button class="deleteBtn">Delete</button>
        </div>
      </div>
    `;

    // Select vehicle
    item.addEventListener("click", () => {
      selectedVehicleIndex = index;
      renderVehicles();
    });

    // Expand toggle
    item.querySelector(".expandBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      const details = item.querySelector(".vehicle-details");
      const btn = item.querySelector(".expandBtn");

      details.classList.toggle("show");
      btn.classList.toggle("rotate");
    });

    // Delete
    item.querySelector(".deleteBtn").addEventListener("click", async (e) => {
      e.stopPropagation();

      try {
        await getVehicleStore().deleteVehicle(v.id);
        await refreshVehicles();
        if (chosenVehicle?.id === v.id) {
          chosenVehicle = null;
          writeChosenVehicleId(null);
          updateVehicleNameDisplay();
        }
        selectedVehicleIndex = null;
        renderVehicles();
      } catch (error) {
        console.error('Delete vehicle failed:', error);
        showToast(error.message || 'Failed to delete vehicle', 'error');
      }
    });

    // Edit
    item.querySelector(".editBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      openModal(v, index);
      vehicleEditBackdrop.classList.add("show");
      menuBtn.inert = true; // Disable menu button while modal is open
      dropdown.inert = true; // Disable dropdown while modal is open
      searchContainer.inert = true; // Disable search while modal is open
    });

    vehicleListEl.appendChild(item);
  });
}

// Choose button
document.getElementById("chooseBtn").addEventListener("click", () => {
  if (selectedVehicleIndex !== null) {
    chosenVehicle = vehicles[selectedVehicleIndex];
    writeChosenVehicleId(chosenVehicle?.id);
    applyVehicleBatteryToSlider(chosenVehicle?.batteryPercent);
    updateVehicleNameDisplay();
    console.log("Chosen Vehicle:", chosenVehicle);
    showToast('Vehicle selected: ' + chosenVehicle.brand, 'success');
  }
});

// Add button
document.getElementById("addBtn").addEventListener("click", () => {
  openModal();
  vehicleEditBackdrop.classList.add("show");
  menuBtn.inert = true; // Disable menu button while modal is open
  dropdown.inert = true; // Disable dropdown while modal is open
  searchContainer.inert = true; // Disable search while modal is open
});

// Open modal
function openModal(vehicle = null, index = null) {
  modal.classList.add("show");
  vehicleInfo.classList.remove("show");
  modalBackdrop.classList.remove("show");

  document.getElementById("brandInput").value = vehicle?.brand || "";
  document.getElementById("vehicleClassInput").value = normalizeVehicleClass(vehicle?.vehicleClass);
  document.getElementById("supportsDc250Input").checked = resolveDc250Support(
    vehicle?.vehicleClass,
    vehicle?.brand,
    vehicle?.model,
    vehicle?.supportsDc250Kw
  );
  document.getElementById("batteryInput").value = vehicle?.batteryPercent ?? "";
  document.getElementById("rangeInput").value = vehicle?.drivingRange || "";
  const modelInput = document.getElementById("modelInput");
  if (modelInput) {
    modelInput.value = vehicle?.model || "";
  }
  updateDc250CompatibilityVisibility();
  updateVinfastModelVisibility();

  modal.dataset.editIndex = index;
  modal.dataset.editId = vehicle?.id || "";
}

document.getElementById("vehicleClassInput")?.addEventListener("change", updateDc250CompatibilityVisibility);
document.getElementById("vehicleClassInput")?.addEventListener("change", updateVinfastModelVisibility);
document.getElementById("brandInput")?.addEventListener("change", updateDc250CompatibilityVisibility);
document.getElementById("brandInput")?.addEventListener("change", updateVinfastModelVisibility);

// Save vehicle
document.getElementById("saveVehicle").addEventListener("click", async () => {
  const editId = modal.dataset.editId;
  const hadVehicles = Array.isArray(vehicles) && vehicles.length > 0;
  const batteryInputValue = Number(document.getElementById("batteryInput").value);

  if (Number.isFinite(batteryInputValue) && (batteryInputValue < 0 || batteryInputValue > 100)) {
    showToast('Battery percentage must be between 0 and 100.', 'warning');
    return;
  }

  try {
    const payload = buildVehiclePayloadFromForm();
    let addedVehicle = null;

    if (editId) {
      await getVehicleStore().updateVehicle(editId, payload);
    } else {
      addedVehicle = await getVehicleStore().addVehicle(payload);
    }

    if (!editId && !hadVehicles && addedVehicle?.id) {
      chosenVehicle = addedVehicle;
      writeChosenVehicleId(addedVehicle.id);
      applyVehicleBatteryToSlider(chosenVehicle?.batteryPercent);
      updateVehicleNameDisplay();
    }

    await refreshVehicles();
    modal.classList.remove("show");
    vehicleInfo.classList.add("show");
    vehicleEditBackdrop.classList.remove("show");
    modalBackdrop.classList.add("show");
    menuBtn.inert = false; // Re-enable menu button after modal is closed
    dropdown.inert = false; // Re-enable dropdown after modal is closed
    searchContainer.inert = false; // Re-enable search after modal is closed

    renderVehicles();
    showToast(editId ? 'Vehicle updated successfully.' : 'Vehicle added successfully.', 'success');
  } catch (error) {
    console.error('Save vehicle failed:', error);
    showToast(formatVehicleSaveError(error), 'error');
  }
});

// Close modal
document.getElementById("closeModal").addEventListener("click", () => {
  modal.classList.remove("show");
  vehicleInfo.classList.add("show");
  vehicleEditBackdrop.classList.remove("show");
  modalBackdrop.classList.add("show");
  menuBtn.inert = false; // Re-enable menu button after modal is closed
  dropdown.inert = false; // Re-enable dropdown after modal is closed 
  searchContainer.inert = false; // Re-enable search after modal is closed
});

// Init
refreshVehicles()
  .then(() => {
    renderVehicles();
  })
  .catch((error) => {
    console.error('Load vehicles failed:', error);
    showToast('Could not load vehicles from local storage.', 'error');
  });

// Vehicle toggle
const vehicleBtns = document.querySelectorAll(".vehicle-btn");
let selectedVehicleType = "car";

vehicleBtns.forEach(btn => {
  btn.addEventListener("click", () => {
    vehicleBtns.forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    selectedVehicleType = btn.dataset.type;
    console.log("Vehicle:", selectedVehicleType);
  });
});

// Dropdown logic
function setupDropdown(inputId, dropdownId) {
  const input = document.getElementById(inputId);
  const dropdown = document.getElementById(dropdownId);

  if (!dropdown) {
    console.warn(`Dropdown ${dropdownId} not found`);
    return;
  }

  // Show dropdown
  input.addEventListener("focus", () => {
    dropdown.classList.add("show");
  });

  // Dropdown button click
  input.nextElementSibling.addEventListener("click", (e) => {
    e.stopPropagation();
    dropdown.classList.toggle("show");
  });

  // Select item
  dropdown.querySelectorAll(".dropdown-item").forEach(item => {
    item.addEventListener("click", () => {
      input.value = item.textContent;
      dropdown.classList.remove("show");
    });
  });

  // Close when clicking outside
  document.addEventListener("click", (e) => {
    if (!e.target.closest(`#${dropdownId}`) && e.target !== input) {
      dropdown.classList.remove("show");
    }
  });
}

// Close direction suggestions when clicking outside
function setupDirectionSuggestions() {
  const startInput = document.getElementById('startInput');
  const startSuggestions = document.getElementById('startSuggestions');
  const destInput = document.getElementById('destInput');
  const destSuggestions = document.getElementById('destSuggestions');

  document.addEventListener("click", (e) => {
    // Close start suggestions if clicking outside
    if (startSuggestions && !e.target.closest('#startSuggestions') && !e.target.closest('#startInput')) {
      startSuggestions.classList.remove("show");
    }

    // Close destination suggestions if clicking outside
    if (destSuggestions && !e.target.closest('#destSuggestions') && !e.target.closest('#destInput')) {
      destSuggestions.classList.remove("show");
    }
  });
}

// Apply to both fields
setupDropdown("startInput", "startDropdown");
setupDropdown("destInput", "destDropdown");

// Setup direction suggestions close behavior
setupDirectionSuggestions();

// Close detail box
const detailCloseBtns = document.querySelectorAll('.detail-close');
const detailPanel = document.querySelector('.detailsBox');
if (detailCloseBtns.length && detailPanel) {
  detailCloseBtns.forEach(button => {
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      detailPanel.classList.add('hidden');
      document.body.classList.remove('details-open');
    });
  });
}

// Slider value
const slider = document.getElementById("batterySlider");
const sliderContainer = slider.parentElement;

// Create tooltip element
const tooltip = document.createElement("div");
tooltip.className = "battery-tooltip";
sliderContainer.appendChild(tooltip);

// Current battery %
const batteryPercent = document.getElementById("battery-percent");

function updateTooltip() {
  const value = slider.value;
  tooltip.textContent = value + "%";

  const percent = (value - slider.min) / (slider.max - slider.min);

  // Better positioning (more consistent across devices)
  const sliderWidth = slider.offsetWidth;
  const thumbOffset = 16; // safer than hardcoded 24/31 guess

  const x = (percent * (sliderWidth - thumbOffset) + (thumbOffset / 2)) + 20;
  tooltip.style.left = `${x}px`;
}

function updateBatteryPercent() {
  if (batteryPercent) {
    batteryPercent.innerHTML = slider.value + "%";
  }
}

function clampBatteryPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return null;
  }

  return Math.max(0, Math.min(100, Math.round(number)));
}

function applyVehicleBatteryToSlider(savedBatteryPercent) {
  if (!slider) {
    return;
  }

  const clampedBatteryPercent = clampBatteryPercent(savedBatteryPercent);
  if (clampedBatteryPercent === null) {
    return;
  }

  slider.value = String(clampedBatteryPercent);
  updateBatteryPercent();
  updateTooltip();
}

// Show tooltip on hover
slider.addEventListener("touchstart", () => {
  tooltip.classList.add("show");
  updateTooltip();
  updateBatteryPercent();
});

slider.addEventListener("touchend", () => {
  tooltip.classList.remove("show");
});

// Update tooltip position while dragging
slider.addEventListener("input", () => {
  console.log("Battery:", slider.value);
  updateBatteryPercent();
  if (tooltip.classList.contains("show")) {
    updateTooltip();
  }
});

updateBatteryPercent();

function getRouteBatteryOptions() {
  const batteryPct = Number(slider?.value);
  const vehicleClass = normalizeVehicleClass(chosenVehicle?.vehicleClass);
  const nominalRangeKm = Number(chosenVehicle?.drivingRange);

  return {
    batteryPct: Number.isFinite(batteryPct) ? batteryPct : 50,
    nominalRangeKm: Number.isFinite(nominalRangeKm) && nominalRangeKm > 0 ? nominalRangeKm : 50,
    vehicleClass,
    supportsDc250Kw: resolveDc250Support(
      chosenVehicle?.vehicleClass,
      chosenVehicle?.brand,
      chosenVehicle?.model,
      chosenVehicle?.supportsDc250Kw
    ),
    model: chosenVehicle?.model || null,
    brand: chosenVehicle?.brand || null,
    stationType: getStationTypeForVehicleClass(vehicleClass)
  };
}

// Plan Route Button Handler
const planRouteBtn = document.getElementById("planRouteBtn");
if (planRouteBtn) {
  planRouteBtn.addEventListener("click", async () => {
    // Call getPlanRouteCoordinates from routes.js to handle both context and input fallback
    if (typeof getPlanRouteCoordinates !== 'function') {
      showToast('Route planning unavailable. Make sure routes.js is loaded.', 'error');
      return;
    }

    planRouteBtn.disabled = true;
    planRouteBtn.innerText = '⏳ Planning...';

    try {
      if (typeof window.clearSearchMarker === 'function') {
        window.clearSearchMarker();
      }

      const coords = await getPlanRouteCoordinates();
      const routeOptions = getRouteBatteryOptions();

      if (window.greenRouteDatasetFreshness?.ensureFreshDatasets) {
        const freshness = await window.greenRouteDatasetFreshness.ensureFreshDatasets({
          vehicleClass: routeOptions.vehicleClass
        });
        if (freshness.warningMessage) {
          showToast(freshness.warningMessage, 'warning', 3000);
        }
      }

      if (typeof planRoute === 'function') {
        await planRoute(coords.start, coords.end, routeOptions);
      } else {
        showToast('Route planning unavailable. Make sure routes.js is loaded.', 'error');
      }
    } catch (err) {
      console.error('Route planning failed:', err);
      showToast(err.message || 'Could not plan route', 'error');
    } finally {
      planRouteBtn.disabled = false;
      planRouteBtn.innerText = '🗺️ Plan Route';
    }
  });
}

// HISTORY RENDERING
function renderTripHistory() {
  const historyList = document.getElementById("historyList");
  if (!historyList) return;

  // Get trip history from localStorage
  const trips = typeof getDirectionTripHistory === 'function'
    ? getDirectionTripHistory()
    : [];

  // Clear existing items
  historyList.innerHTML = '';

  if (trips.length === 0) {
    historyList.innerHTML = '<div style="padding: 16px; text-align: center; color: #888;">No trip history yet</div>';
    return;
  }

  // Create list of trip items
  trips.forEach((trip, index) => {
    const startName = trip.startLocation?.display_name || 'Unknown Start';
    const endName = trip.endLocation?.display_name || 'Unknown End';
    const tripDate = trip.addedAt ? new Date(trip.addedAt).toLocaleDateString() : 'Unknown Date';
    const tripTime = trip.addedAt ? new Date(trip.addedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';

    const historyItem = document.createElement('div');
    historyItem.className = 'history-item';
    historyItem.style.cssText = `
      padding: 12px;
      border: 1px solid #ddd;
      border-radius: 8px;
      margin-bottom: 8px;
      cursor: pointer;
      transition: background-color 0.2s;
      background-color: #f9f9f9;
    `;

    historyItem.innerHTML = `
      <div style="display: flex; justify-content: space-between; align-items: start; gap: 8px;">
        <div style="flex: 1; min-width: 0;">
          <div style="font-weight: 600; font-size: 14px; color: #333; margin-bottom: 4px;">
            📍 ${startName}
          </div>
          <div style="font-weight: 600; font-size: 14px; color: #333; margin-bottom: 8px;">
            📍 ${endName}
          </div>
          <div style="font-size: 12px; color: #888;">
            ${tripDate} ${tripTime}
          </div>
        </div>
        <button type="button" class="load-trip-btn">Load</button>
      </div>
    `;

    // Add hover effect
    historyItem.addEventListener('mouseenter', () => {
      historyItem.style.backgroundColor = '#f0f0f0';
    });
    historyItem.addEventListener('mouseleave', () => {
      historyItem.style.backgroundColor = '#f9f9f9';
    });

    // Load trip when button clicked
    const loadBtn = historyItem.querySelector('.load-trip-btn');
    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      loadTripFromHistory(trip);
    });

    historyList.appendChild(historyItem);
  });
}

// Load trip back into direction form
function loadTripFromHistory(trip) {
  const startInput = document.getElementById('startInput');
  const destInput = document.getElementById('destInput');

  if (startInput && trip.startLocation) {
    startInput.value = trip.startLocation.display_name;
  }

  if (destInput && trip.endLocation) {
    destInput.value = trip.endLocation.display_name;
  }

  // Close history panel and open direction panel
  historyInfo.classList.remove("show");
  directionInfo.classList.add("show");
  modalBackdrop.classList.remove("show");

  console.log('[history] Loaded trip:', trip);
}
