// ══════════════════════════════════════════════════════════════════════════════
// FEUILLES DE STYLE À LA DEMANDE — source unique du chargement CSS lazy.
// Utilisé par le routeur (CSS par page, core/navigation.js) et par les modules
// partagés dont le style n'a pas à peser sur le boot (ex. pages libres).
// ══════════════════════════════════════════════════════════════════════════════
import { ASSET_VERSION } from '../core/version.js';

// Version des assets pour le CSS lazy. On la lit en priorité sur un <link>
// eager d'index.html (re-téléchargé à chaque reload → toujours à jour), et NON
// sur le module version.js : ce module, importé sans cache-buster, peut rester
// en cache navigateur et faire pointer le CSS lazy vers une ancienne variante
// ?v=… → le CSS n'était jamais rafraîchi sans vidage manuel du cache. Repli sur
// ASSET_VERSION si aucun lien eager n'est trouvé.
let _assetVerCache = null;
export function assetVersion() {
  if (_assetVerCache) return _assetVerCache;
  const link = document.querySelector('link[rel="stylesheet"][href*="/assets/css/"][href*="v="]');
  const m = link && link.href.match(/[?&]v=([^&]+)/);
  _assetVerCache = (m && m[1]) || ASSET_VERSION;
  return _assetVerCache;
}

function _eagerLink(file) {
  return [...document.querySelectorAll('link[rel="stylesheet"][href*="/assets/css/"]')]
    .find(link => new URL(link.href, location.href).pathname.endsWith(`/assets/css/${file}`)) || null;
}

const _pending = new Map();

// Feuilles sorties d'index.html : leur ancre de cascade d'origine, pour qu'un
// chargement à la demande (routeur ou module) les remette à la même place.
const CASCADE_ANCHORS = {
  'free-page.css': 'quick-view.css',
};

/**
 * Charge `assets/css/<file>` une seule fois (même version que les liens eager :
 * bumper la version invalide TOUT le CSS d'un coup, eager comme lazy).
 * Déjà présent en <link> → résolu immédiatement, sans doublon.
 * `before` : feuille eager avant laquelle insérer le lien, pour conserver
 * l'ordre de cascade qu'elle avait dans index.html (défaut : CASCADE_ANCHORS ;
 * sinon ajout en fin de <head>).
 * @returns {Promise<void>} résolue au chargement (ou à l'échec, sans bloquer le rendu)
 */
export function ensureStylesheet(file, { before = CASCADE_ANCHORS[file] || '' } = {}) {
  if (_pending.has(file)) return _pending.get(file);
  if (_eagerLink(file)) {
    const done = Promise.resolve();
    _pending.set(file, done);
    return done;
  }
  const promise = new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `./assets/css/${file}?v=${assetVersion()}`;
    link.onload = () => resolve();
    link.onerror = () => { console.warn('[css] feuille non chargée :', file); resolve(); };
    const anchor = before ? _eagerLink(before) : null;
    if (anchor) anchor.before(link);
    else document.head.appendChild(link);
  });
  _pending.set(file, promise);
  return promise;
}
