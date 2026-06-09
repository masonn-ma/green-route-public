const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createLocalStorageMock() {
  const store = new Map();

  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    }
  };
}

function loadBrowserScript(relativePath, overrides = {}) {
  const scriptPath = path.resolve(process.cwd(), relativePath);
  const code = fs.readFileSync(scriptPath, 'utf8');

  const context = {
    console,
    window: {
      localStorage: createLocalStorageMock()
    },
    document: {
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      createElement: () => ({})
    },
    fetch: async () => ({
      ok: true,
      json: async () => ([])
    }),
    setTimeout,
    clearTimeout,
    URLSearchParams,
    map: undefined,
    L: undefined,
    ...overrides
  };

  context.window = {
    ...context.window,
    ...(overrides.window || {})
  };

  context.document = {
    ...context.document,
    ...(overrides.document || {})
  };

  const vmContext = vm.createContext(context);
  vm.runInContext(code, vmContext, { filename: relativePath });

  return vmContext;
}

module.exports = {
  loadBrowserScript,
  createLocalStorageMock
};
