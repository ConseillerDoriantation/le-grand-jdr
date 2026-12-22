// Ne pas importer la table avant d'avoir isolé ses préférences (raccourcis,
// zoom, dernier pion, brouillons...). Chaque redémarrage recrée ce document.
function temporaryStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: i => [...values.keys()][i] ?? null,
    getItem: key => values.get(String(key)) ?? null,
    setItem(key, value) { values.set(String(key), String(value)); },
    removeItem(key) { values.delete(String(key)); },
    clear() { values.clear(); },
  };
}

if (window.parent !== window && document.querySelector('#training-controls')) {
  for (const key of ['localStorage', 'sessionStorage']) {
    Object.defineProperty(window, key, { value: temporaryStorage() });
  }
  window.startTraining = async (seed, controls) => {
    delete window.startTraining;
    document.documentElement.dataset.theme = seed.theme;
    const { start } = await import('./table.js');
    await start(JSON.parse(JSON.stringify(seed)), controls);
  };
}
