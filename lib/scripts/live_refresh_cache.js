const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_FAILURE_COOLDOWN_MS = 60 * 1000;

function createLiveRefreshCache(options = {}) {
    const ttlMs = Number(options.ttlMs) || DEFAULT_TTL_MS;
    const failureCooldownMs = Number(options.failureCooldownMs) || DEFAULT_FAILURE_COOLDOWN_MS;
    const refreshFn = options.refreshFn;

    if (typeof refreshFn !== 'function') {
        throw new Error('refreshFn is required.');
    }

    let cachedRecord = null;
    let inFlight = null;
    let lastFailure = null;

    function isFresh(now = Date.now()) {
        return cachedRecord && (now - cachedRecord.fetchedAt) <= ttlMs;
    }

    async function get(options = {}) {
        const now = Number(options.now) || Date.now();
        if (!options.forceRefresh && isFresh(now)) {
            return cachedRecord;
        }

        if (lastFailure && !cachedRecord && (now - lastFailure.at) < failureCooldownMs) {
            throw lastFailure.error;
        }

        if (!inFlight) {
            inFlight = Promise.resolve()
                .then(() => refreshFn(options))
                .then((payload) => {
                    cachedRecord = {
                        payload,
                        fetchedAt: Date.now()
                    };
                    lastFailure = null;
                    return cachedRecord;
                })
                .catch((error) => {
                    lastFailure = {
                        at: Date.now(),
                        error
                    };
                    throw error;
                })
                .finally(() => {
                    inFlight = null;
                });
        }

        return inFlight;
    }

    function getCached() {
        return cachedRecord;
    }

    function clear() {
        cachedRecord = null;
        inFlight = null;
        lastFailure = null;
    }

    return {
        get,
        getCached,
        clear,
        isFresh
    };
}

module.exports = {
    DEFAULT_TTL_MS,
    DEFAULT_FAILURE_COOLDOWN_MS,
    createLiveRefreshCache
};
