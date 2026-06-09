(function attachDatasetFreshnessGate(globalScope) {
  const root = globalScope || {};
  const win = root.window && typeof root.window === 'object' ? root.window : root;

  const REGION_ID = 'hcmc';
  const SOURCE = 'server_snapshot';
  const FRESHNESS_TTL_MS = 30 * 60 * 1000;
  const DEFAULT_TRANSFER_SPEED_BYTES_PER_SEC = 150 * 1024;
  const UNKNOWN_SPEED_BYTES_PER_MS = DEFAULT_TRANSFER_SPEED_BYTES_PER_SEC / 1000;
  const ETA_MIN_SAMPLE_COUNT = 2;
  const ETA_MIN_SAMPLE_MS = 8 * 1000;
  const STALE_WARNING_MS = 10 * 1000;
  const STALE_ALERT_MS = 30 * 1000;
  const OVERLAY_TICK_MS = 1000;
  const PROGRESS_PHASE = {
    CONNECTING: 'connecting',
    WAITING_FOR_CHUNK: 'waiting_for_chunk',
    DOWNLOADING: 'downloading',
    PROCESSING: 'processing',
    COMPLETE: 'complete'
  };
  const DATASET_SIZE_HINTS = {
    default: 180 * 1024,
    'aqi.zones': 64 * 1024,
    'charging.battery_swap': 180 * 1024,
    'charging.bike': 180 * 1024,
    'charging.car': 240 * 1024
  };
  const DATASETS = {
    aqi: {
      id: 'aqi',
      label: 'AQI',
      loadingText: 'Loading AQI Station data',
      datasetType: 'aqi.zones',
      refreshUrl: '/api/aqi/zones'
    },
    battery_swap_bike: {
      id: 'charging',
      label: 'Charging Station',
      loadingText: 'Loading Charging Station data',
      datasetType: 'charging.battery_swap',
      refreshUrl: '/api/datasets/charging/battery_swap'
    },
    charging_bike: {
      id: 'charging',
      label: 'Charging Station',
      loadingText: 'Loading Charging Station data',
      datasetType: 'charging.bike',
      refreshUrl: '/api/datasets/charging/bike'
    },
    charging_car: {
      id: 'charging',
      label: 'Charging Station',
      loadingText: 'Loading Charging Station data',
      datasetType: 'charging.car',
      refreshUrl: '/api/datasets/charging/car'
    }
  };
  const TRANSFER_STATS_KEY = 'greenroute.datasetRefreshStats.v1';
  const SKIPPED_REFRESH_KEY = 'greenroute.skippedRefreshTypes.v1';

  let overlayEl = null;
  let labelListEl = null;
  let closeButtonEl = null;
  let activeAbortController = null;
  let overlayTicker = null;
  let skippedRefreshDatasetTypes = null;
  const labelElMap = new Map();
  const progressStateMap = new Map();
  const transferProfiles = {
    loaded: false,
    value: {}
  };

  function getStore() {
    return win.greenRouteDataStore || null;
  }

  function normalizeVehicleClass(value) {
    return DATASETS[value] ? value : 'battery_swap_bike';
  }

  function getChargingDatasetForVehicleClass(vehicleClass) {
    return DATASETS[normalizeVehicleClass(vehicleClass)];
  }

  function getStorage() {
    try {
      return win.localStorage || null;
    } catch {
      return null;
    }
  }

  function getSkippedRefreshTypes() {
    if (skippedRefreshDatasetTypes !== null) {
      return skippedRefreshDatasetTypes;
    }

    const parsed = {};

    if (typeof win.sessionStorage === 'undefined') {
      skippedRefreshDatasetTypes = parsed;
      return skippedRefreshDatasetTypes;
    }

    try {
      const raw = win.sessionStorage.getItem(SKIPPED_REFRESH_KEY);
      if (raw) {
        const parsedValue = JSON.parse(raw);
        if (parsedValue && typeof parsedValue === 'object') {
          Object.values(parsedValue).forEach((value) => {
            const datasetType = String(value || '').trim();
            if (datasetType) {
              parsed[datasetType] = true;
            }
          });
        }
      }
    } catch {
      // ignore storage read failures in restricted environments
    }

    skippedRefreshDatasetTypes = parsed;
    return skippedRefreshDatasetTypes;
  }

  function persistSkippedRefreshTypes() {
    const storage = typeof win.sessionStorage === 'undefined' ? null : win.sessionStorage;
    if (!storage) {
      return;
    }

    try {
      storage.setItem(SKIPPED_REFRESH_KEY, JSON.stringify(Object.keys(skippedRefreshDatasetTypes || {})));
    } catch {
      // ignore storage write failures in restricted environments
    }
  }

  function hasSessionSkip(datasetType) {
    const types = getSkippedRefreshTypes();
    return !!types[String(datasetType || '')];
  }

  function markSessionSkip(datasetType) {
    const type = String(datasetType || '').trim();
    if (!type) {
      return;
    }

    const types = getSkippedRefreshTypes();
    types[type] = true;
    skippedRefreshDatasetTypes = types;
    persistSkippedRefreshTypes();
  }

  function toFiniteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function toPositiveNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
  }

  function estimateBytes(value) {
    if (value === null || value === undefined) {
      return null;
    }

    try {
      const serialized = JSON.stringify(value);
      if (typeof TextEncoder === 'function') {
        return new TextEncoder().encode(serialized).byteLength;
      }

      return serialized.length;
    } catch {
      return null;
    }
  }

  function readTransferProfiles() {
    if (transferProfiles.loaded) {
      return transferProfiles.value;
    }

    const storage = getStorage();
    let parsed = {};

    if (storage) {
      const raw = storage.getItem(TRANSFER_STATS_KEY);
      if (raw) {
        try {
          const parsedValue = JSON.parse(raw);
          if (parsedValue && typeof parsedValue === 'object') {
            parsed = parsedValue;
          }
        } catch {
          parsed = {};
        }
      }
    }

    transferProfiles.loaded = true;
    transferProfiles.value = parsed;
    return parsed;
  }

  function writeTransferProfiles(profiles) {
    const storage = getStorage();
    if (!storage) {
      transferProfiles.value = profiles;
      transferProfiles.loaded = true;
      return;
    }

    try {
      storage.setItem(TRANSFER_STATS_KEY, JSON.stringify(profiles));
    } catch {
      // ignore storage write failures in restricted environments
    }

    transferProfiles.value = profiles;
    transferProfiles.loaded = true;
  }

  function updateTransferProfile(datasetType, record) {
    const meta = record?.fetchMeta;
    if (!record || !meta || !datasetType) {
      return;
    }

    const profiles = readTransferProfiles();
    const previous = profiles[datasetType] || {};
    const averageBytesPerMs = Number(meta.averageBytesPerMs);
    const totalBytes = Number(meta.totalBytes);
    const next = {
      datasetType,
      lastBytesPerMs: Number.isFinite(averageBytesPerMs) && averageBytesPerMs > 0
        ? averageBytesPerMs
        : Number.isFinite(previous.lastBytesPerMs) ? previous.lastBytesPerMs : null,
      lastTotalBytes: Number.isFinite(totalBytes) && totalBytes > 0
        ? totalBytes
        : previous.lastTotalBytes || null,
      lastUpdatedAt: Number(meta.completedAt) || Date.now(),
      sampleCount: Number(previous.sampleCount || 0) + 1
    };

    if (!next.lastBytesPerMs) {
      delete next.lastBytesPerMs;
    }
    if (!next.lastTotalBytes) {
      delete next.lastTotalBytes;
    }

    profiles[datasetType] = next;
    writeTransferProfiles(profiles);
  }

  function getTransferProfile(datasetType) {
    const profiles = readTransferProfiles();
    return profiles[datasetType] || {};
  }

  function formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value < 0) {
      return '--';
    }

    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let idx = 0;
    let normalized = value;

    while (normalized >= 1024 && idx < units.length - 1) {
      normalized /= 1024;
      idx += 1;
    }

    const decimals = idx === 0 ? 0 : normalized >= 10 ? 1 : 2;
    return `${normalized.toFixed(decimals)} ${units[idx]}`;
  }

  function formatEta(ms) {
    const totalSeconds = Math.max(1, Math.ceil(Number(ms || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;

    if (hours > 0) {
      return `${hours}h ${String(remainingMinutes).padStart(2, '0')}m`;
    }

    if (minutes > 0) {
      return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
    }

    return `${seconds}s`;
  }

  function isEtaReady(state, now) {
    if (!state || !Number.isFinite(toPositiveNumber(state.totalBytes)) || state.isTotalHinted) {
      return false;
    }

    if (!Number.isFinite(toPositiveNumber(state.loadedBytes))) {
      return false;
    }

    const elapsedMs = Math.max(0, now - Number(state.startedAt || now));
    if (elapsedMs < ETA_MIN_SAMPLE_MS) {
      return false;
    }

    return (Number(state.sampleCount) || 0) >= ETA_MIN_SAMPLE_COUNT
      && (state.phase === PROGRESS_PHASE.DOWNLOADING || state.phase === PROGRESS_PHASE.WAITING_FOR_CHUNK || state.phase === PROGRESS_PHASE.PROCESSING);
  }

  function computeEta(state) {
    const totalBytes = toPositiveNumber(state.totalBytes);
    const loadedBytes = toPositiveNumber(state.loadedBytes) ?? 0;
    const speed = Number(
      state.instantBytesPerMs
      || state.avgBytesPerMs
      || state.baselineBytesPerMs
      || UNKNOWN_SPEED_BYTES_PER_MS
    );

    if (!Number.isFinite(totalBytes) || !Number.isFinite(loadedBytes)) {
      return null;
    }

    if (!Number.isFinite(speed) || speed <= 0) {
      return null;
    }

    const remainingBytes = Math.max(0, totalBytes - loadedBytes);
    if (remainingBytes <= 0) {
      return 0;
    }

    return Math.ceil((remainingBytes / speed) * 1000);
  }

  function formatProgressPhase(state, now) {
    if (!state) {
      return 'Preparing request';
    }

    const phase = state.phase || PROGRESS_PHASE.CONNECTING;
    const noProgressMs = Math.max(0, now - Number(state.lastProgressAt || state.startedAt || now));
    const hasStartedDownloading = state.progressEventSeen || state.sampleCount > 0 || toPositiveNumber(state.loadedBytes) > 0;

    if (phase === PROGRESS_PHASE.PROCESSING || phase === PROGRESS_PHASE.COMPLETE) {
      return 'Processing and caching locally';
    }

    if (!hasStartedDownloading) {
      if (noProgressMs >= STALE_ALERT_MS) {
        return 'No response yet, server is taking longer than usual';
      }
      if (noProgressMs >= STALE_WARNING_MS) {
        return 'Connecting, waiting for first response';
      }
      return 'Connecting to server';
    }

    if (phase === PROGRESS_PHASE.WAITING_FOR_CHUNK) {
      if (noProgressMs >= STALE_ALERT_MS) {
        return 'No progress for a while while downloading';
      }
      if (noProgressMs >= STALE_WARNING_MS) {
        return 'Still downloading, waiting for next chunk';
      }
      return 'Downloading response';
    }

    if (noProgressMs >= STALE_ALERT_MS) {
      return 'Downloading slowly (no progress for 30s)';
    }
    if (noProgressMs >= STALE_WARNING_MS) {
      return 'Downloading slowly';
    }

    return 'Downloading data';
  }

  function buildProgressLine(dataset, state, now = Date.now()) {
    const loadingText = dataset.loadingText || 'Loading dataset';
    if (!state) {
      return loadingText;
    }

    const knownTotal = toPositiveNumber(state.totalBytes);
    const loaded = toPositiveNumber(state.loadedBytes) ?? 0;
    const phaseText = formatProgressPhase(state, now);
    const etaReady = isEtaReady(state, now);
    const etaMs = etaReady ? computeEta(state) : null;
    const etaText = etaMs === null ? 'est. unknown'
      : `~${formatEta(etaMs)} left`;

    let dataText = `${formatBytes(loaded)} loaded`;
    if (Number.isFinite(knownTotal) && knownTotal > 0) {
      if (state.isTotalHinted) {
        dataText = `${formatBytes(loaded)} loaded · ~${formatBytes(knownTotal)} estimated`;
      } else {
        const pct = Math.min(100, Math.round((loaded / knownTotal) * 100));
        dataText = `${formatBytes(loaded)} / ${formatBytes(knownTotal)} (${pct}%)`;
      }
    }

    if (state.phase === PROGRESS_PHASE.PROCESSING || state.phase === PROGRESS_PHASE.COMPLETE) {
      return `${loadingText} · ${phaseText} · ${dataText} · ${etaText}`;
    }

    return `${loadingText} · ${phaseText} · ${dataText} · ${etaText}`;
  }

  function upsertProgressState(dataset, options = {}) {
    const profile = getTransferProfile(dataset.datasetType);
    const record = options.record || null;
    const recordTotalBytes = toPositiveNumber(record?.fetchMeta?.totalBytes);
    const recordDownloadedBytes = toPositiveNumber(record?.fetchMeta?.downloadedBytes);
    const payloadBytes = record?.payload ? estimateBytes(record.payload) : null;
    const hintedTotalBytes = DATASET_SIZE_HINTS[dataset.datasetType]
      || DATASET_SIZE_HINTS.default;
    let totalBytesSource = null;
    let selectedTotalBytes = null;
    const explicitTotalBytes = toPositiveNumber(options.totalBytes);
    if (explicitTotalBytes) {
      selectedTotalBytes = explicitTotalBytes;
      totalBytesSource = 'option';
    } else if (toPositiveNumber(profile.lastTotalBytes)) {
      selectedTotalBytes = toPositiveNumber(profile.lastTotalBytes);
      totalBytesSource = 'profile';
    } else if (recordTotalBytes) {
      selectedTotalBytes = recordTotalBytes;
      totalBytesSource = 'record_total';
    } else if (recordDownloadedBytes) {
      selectedTotalBytes = recordDownloadedBytes;
      totalBytesSource = 'record_downloaded';
    } else if (toPositiveNumber(payloadBytes)) {
      selectedTotalBytes = toPositiveNumber(payloadBytes);
      totalBytesSource = 'payload';
    } else if (toPositiveNumber(hintedTotalBytes)) {
      selectedTotalBytes = toPositiveNumber(hintedTotalBytes);
      totalBytesSource = 'hint';
    }

    const initState = {
      dataset,
      datasetType: dataset.datasetType,
      datasetLabel: dataset.loadingText,
      loadedBytes: 0,
      totalBytes: selectedTotalBytes,
      isTotalHinted: totalBytesSource === 'hint',
      phase: PROGRESS_PHASE.CONNECTING,
      startedAt: Date.now(),
      lastProgressAt: Date.now(),
      lastSpeedSampleAt: Date.now(),
      sampleCount: 0,
      progressEventSeen: false,
      baselineBytesPerMs: Number.isFinite(Number(profile.lastBytesPerMs))
        ? Number(profile.lastBytesPerMs)
        : UNKNOWN_SPEED_BYTES_PER_MS,
      avgBytesPerMs: 0,
      instantBytesPerMs: null
    };

    progressStateMap.set(dataset.datasetType, initState);
    return initState;
  }

  function updateProgressLine(datasetType) {
    const state = progressStateMap.get(datasetType);
    const lineEl = labelElMap.get(datasetType);
    if (!state || !lineEl) {
      return;
    }
    const dataset = state.dataset;
    const now = Date.now();
    lineEl.textContent = buildProgressLine(dataset, state, now);
  }

  function buildDatasetOptions(dataset, extra = {}) {
    return {
      regionId: REGION_ID,
      datasetType: dataset.datasetType,
      source: SOURCE,
      refreshUrl: dataset.refreshUrl,
      ttlMs: FRESHNESS_TTL_MS,
      ...extra
    };
  }

  function isFresh(record, now = Date.now()) {
    return !!record
      && Number.isFinite(Number(record.fetchedAt))
      && (now - Number(record.fetchedAt)) <= FRESHNESS_TTL_MS;
  }

  function getAgeMs(record, now = Date.now()) {
    return Math.max(0, now - (Number(record?.fetchedAt) || 0));
  }

  function formatAge(ms) {
    const totalMinutes = Math.max(1, Math.ceil(Number(ms || 0) / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    if (hours <= 0) {
      return `${minutes}m`;
    }

    if (minutes <= 0) {
      return `${hours}h`;
    }

    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }

  function ensureOverlay() {
    if (overlayEl) {
      return overlayEl;
    }

    overlayEl = document.createElement('div');
    overlayEl.id = 'datasetFreshnessOverlay';
    overlayEl.className = 'dataset-freshness-overlay hidden';
    overlayEl.innerHTML = `
      <button type="button" class="dataset-freshness-close" aria-label="Use saved data">X</button>
      <div class="dataset-freshness-panel">
        <div class="dataset-freshness-spinner" aria-hidden="true"></div>
        <div class="dataset-freshness-lines"></div>
      </div>
    `;
    closeButtonEl = overlayEl.querySelector('.dataset-freshness-close');
    labelListEl = overlayEl.querySelector('.dataset-freshness-lines');
    document.body.appendChild(overlayEl);
    return overlayEl;
  }

  function startProgressTicker() {
    if (overlayTicker) {
      return;
    }

    overlayTicker = win.setInterval(() => {
      progressStateMap.forEach((state, datasetType) => {
        if (!state || !state.datasetType) {
          return;
        }

        const now = Date.now();
        const hasProgress = state.progressEventSeen || toPositiveNumber(state.loadedBytes) > 0;
        if (!hasProgress && state.phase === PROGRESS_PHASE.CONNECTING) {
          // keep as-is; stalled message comes from phase text
        } else if (
          state.phase === PROGRESS_PHASE.CONNECTING
          || state.phase === PROGRESS_PHASE.WAITING_FOR_CHUNK
          || state.phase === PROGRESS_PHASE.DOWNLOADING
        ) {
          const noProgressMs = now - Number(state.lastProgressAt || state.startedAt || now);
          if (!hasProgress) {
            state.phase = PROGRESS_PHASE.CONNECTING;
          } else if (noProgressMs >= STALE_ALERT_MS && toPositiveNumber(state.totalBytes)) {
            state.phase = PROGRESS_PHASE.WAITING_FOR_CHUNK;
          } else {
            state.phase = PROGRESS_PHASE.DOWNLOADING;
          }
        }

        if (state.phase === PROGRESS_PHASE.COMPLETE) {
          updateProgressLine(state.datasetType);
          return;
        }

        updateProgressLine(state.datasetType);
      });
    }, OVERLAY_TICK_MS);
  }

  function stopProgressTicker() {
    if (overlayTicker) {
      win.clearInterval(overlayTicker);
      overlayTicker = null;
    }
  }

  function showOverlay(progressStates, canCancel, onCancel) {
    if (typeof document === 'undefined') {
      return;
    }

    ensureOverlay();
    labelListEl.innerHTML = '';
    labelElMap.clear();

    progressStates.forEach((progressState) => {
      const lineEl = document.createElement('div');
      lineEl.className = 'dataset-freshness-line';
      lineEl.dataset.datasetType = progressState.datasetType;
      lineEl.textContent = buildProgressLine(progressState.dataset, progressState);
      labelElMap.set(progressState.datasetType, lineEl);
      labelListEl.appendChild(lineEl);
    });
    closeButtonEl.hidden = !canCancel;
    closeButtonEl.onclick = canCancel ? onCancel : null;
    overlayEl.classList.remove('hidden');
    startProgressTicker();
  }

  function hideOverlay() {
    if (overlayEl) {
      overlayEl.classList.add('hidden');
    }
    stopProgressTicker();
  }

  async function getDatasetState(dataset, now = Date.now()) {
    const store = getStore();
    if (!store?.readDataset) {
      throw new Error('Browser data store is unavailable.');
    }

    const record = await store.readDataset({
      ...buildDatasetOptions(dataset),
      allowStale: true
    });

    return {
      dataset,
      record,
      isMissing: !record,
      isFresh: isFresh(record, now),
      ageMs: getAgeMs(record, now)
    };
  }

  function buildWarningMessage(staleStates) {
    const stale = staleStates.filter((state) => state.record && !state.isFresh);
    if (!stale.length) {
      return null;
    }

    const labels = [...new Set(stale.map((state) => state.dataset.label))];
    const oldestAgeMs = Math.max(...stale.map((state) => state.ageMs));
    const labelText = labels.length === 2
      ? `${labels[0]} and ${labels[1]}`
      : labels[0];

    return `Data for ${labelText} was loaded ${formatAge(oldestAgeMs)} ago`;
  }

  async function refreshDataset(dataset, signal, onProgress) {
    const store = getStore();
    if (!store?.loadDatasetWithRefresh) {
      throw new Error('Browser data store is unavailable.');
    }

    return store.loadDatasetWithRefresh(buildDatasetOptions(dataset, {
      forceRefresh: true,
      fetchInit: {
        cache: 'no-store',
        signal
      },
      onProgress
    }));
  }

  function handleProgress(datasetType, progressEvent) {
    const state = progressStateMap.get(datasetType);
    if (!state) {
      return;
    }

    const loaded = Number(progressEvent.loadedBytes ?? progressEvent.loaded);
    const total = Number(progressEvent.totalBytes ?? progressEvent.total);
    const elapsedMs = Number(progressEvent.elapsedMs);
    const hasKnownTotal = progressEvent.hasKnownTotal === true;
    const isDone = progressEvent.done === true;
    const now = Date.now();
    const normalizedLoaded = Number.isFinite(loaded) ? loaded : toPositiveNumber(state.loadedBytes) ?? 0;
    const previousLoaded = toPositiveNumber(state.loadedBytes) ?? 0;
    const previousSampleAt = toPositiveNumber(state.lastSpeedSampleAt) || now;

    state.progressEventSeen = true;
    state.lastProgressAt = now;

    if (Number.isFinite(loaded) && loaded >= 0) {
      state.loadedBytes = loaded;
    }
    if (Number.isFinite(total) && total > 0) {
      state.totalBytes = total;
      state.isTotalHinted = false;
    }
    if (Number.isFinite(elapsedMs) && elapsedMs > 0) {
      const elapsedSinceLastSample = now - previousSampleAt;
      const loadedDelta = Number.isFinite(normalizedLoaded) && Number.isFinite(previousLoaded)
        ? normalizedLoaded - previousLoaded
        : 0;
      if (Number.isFinite(elapsedSinceLastSample) && elapsedSinceLastSample > 0 && loadedDelta >= 0) {
        const instantSpeed = loadedDelta / elapsedSinceLastSample;
        if (Number.isFinite(instantSpeed) && instantSpeed > 0) {
          state.instantBytesPerMs = instantSpeed;
          state.avgBytesPerMs = state.avgBytesPerMs
            ? ((state.avgBytesPerMs + instantSpeed) / 2)
            : instantSpeed;
          state.sampleCount = Number(state.sampleCount || 0) + 1;
          state.lastSpeedSampleAt = now;
        }
      }
    } else if (!state.lastSpeedSampleAt) {
      state.lastSpeedSampleAt = now;
    }

    if (isDone) {
      state.phase = PROGRESS_PHASE.PROCESSING;
    } else if (state.phase === PROGRESS_PHASE.CONNECTING) {
      state.phase = toPositiveNumber(state.totalBytes)
        ? PROGRESS_PHASE.DOWNLOADING
        : PROGRESS_PHASE.WAITING_FOR_CHUNK;
    }

    if (hasKnownTotal && toPositiveNumber(total)) {
      state.isTotalHinted = false;
      state.totalBytes = total;
    }

    state.phase = state.phase || PROGRESS_PHASE.DOWNLOADING;
    updateProgressLine(datasetType);
  }

  async function ensureFreshDatasets(options = {}) {
    const datasets = [
      DATASETS.aqi,
      getChargingDatasetForVehicleClass(options.vehicleClass)
    ];
    const uniqueDatasets = datasets.filter((dataset, index, all) => (
      all.findIndex((candidate) => candidate.datasetType === dataset.datasetType) === index
    ));
    const now = Number(options.now) || Date.now();
    const states = await Promise.all(uniqueDatasets.map((dataset) => getDatasetState(dataset, now)));
    const pendingStates = states.filter((state) => (
      !state.isFresh
      && !(state.record && hasSessionSkip(state.dataset.datasetType))
    ));

    if (states.some((state) => state.record && hasSessionSkip(state.dataset.datasetType))) {
      states.forEach((state) => {
        if (hasSessionSkip(state.dataset.datasetType)) {
          if (!state.isFresh && state.record) {
            state.isFresh = true;
          }
        }
      });
    }

    if (!pendingStates.length) {
      return {
        usedStale: false,
        warningMessage: null,
        states
      };
    }

    const canCancel = pendingStates.every((state) => state.record);
    let cancelled = false;
    activeAbortController = typeof AbortController !== 'undefined'
      ? new AbortController()
      : null;

    const pendingProgressStates = pendingStates.map((state) => upsertProgressState(state.dataset, {
      totalBytes: state.record?.fetchMeta?.totalBytes,
      record: state.record
    }));

    showOverlay(
      pendingProgressStates,
      canCancel,
      () => {
        cancelled = true;
        pendingProgressStates.forEach((progressState) => {
          markSessionSkip(progressState.datasetType);
        });
        if (activeAbortController) {
          activeAbortController.abort();
        }
        hideOverlay();
      }
    );

    try {
      const refreshedStates = await Promise.all(pendingStates.map((state) => {
        return refreshDataset(
          state.dataset,
          activeAbortController?.signal,
          (event) => handleProgress(state.dataset.datasetType, event)
        ).then((record) => ({ datasetType: state.dataset.datasetType, record }));
      }));

      refreshedStates.forEach(({ datasetType, record }) => {
        updateProgressLine(datasetType);
        if (record?.fetchMeta) {
          updateTransferProfile(datasetType, record);
          const state = progressStateMap.get(datasetType);
          if (state && state.dataset) {
            state.phase = PROGRESS_PHASE.COMPLETE;
            state.loadedBytes = Number(record.fetchMeta.downloadedBytes ?? state.loadedBytes);
            state.totalBytes = Number(record.fetchMeta.totalBytes ?? state.totalBytes ?? 0);
            state.instantBytesPerMs = 0;
            updateProgressLine(datasetType);
          }
        }
      });

      if (cancelled && canCancel) {
        return {
          usedStale: true,
          warningMessage: buildWarningMessage(pendingStates),
          states
        };
      }
      return {
        usedStale: false,
        warningMessage: null,
        states
      };
    } catch (error) {
      if (cancelled && canCancel) {
        return {
          usedStale: true,
          warningMessage: buildWarningMessage(pendingStates),
          states
        };
      }
      throw error;
    } finally {
      progressStateMap.clear();
      labelElMap.clear();
      activeAbortController = null;
      hideOverlay();
    }
  }

  const api = {
    REGION_ID,
    SOURCE,
    FRESHNESS_TTL_MS,
    DATASETS,
    normalizeVehicleClass,
    getChargingDatasetForVehicleClass,
    buildDatasetOptions,
    isFresh,
    formatAge,
    ensureFreshDatasets
  };

  root.greenRouteDatasetFreshness = api;
  if (win && win !== root) {
    win.greenRouteDatasetFreshness = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
      win.setTimeout(() => {
        ensureFreshDatasets({ vehicleClass: 'battery_swap_bike' }).catch((error) => {
          console.warn('[datasets] Initial freshness check failed:', error);
        });
      }, 0);
    }, { once: true });
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
