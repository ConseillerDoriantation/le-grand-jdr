// Caméra locale. La vue ne déplace ni les joueurs ni les éléments de décor.
// Les coordonnées conservées sont le centre du plateau en unités Konva,
// jamais les dimensions de l'écran ni celles du panneau de droite.
import { vttCameraAxis } from './vtt-fog-performance.js';

export function zoomAt(view, point, scale) {
  const ratio = scale / view.scale;
  return { scale, x:point.x - (point.x - view.x) * ratio, y:point.y - (point.y - view.y) * ratio };
}

export function zoomDelta(event, height) {
  const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? height : 1;
  // Pavé tactile : respecter les petites variations. Une molette qui remonte
  // puis redescend doit retrouver exactement son échelle de départ.
  const pixels = event.deltaY * unit * (event.ctrlKey && !event.deltaMode ? 5 : 1);
  return Math.max(-3, Math.min(3, -pixels / 100));
}

export function frameScene(size, map, center = null) {
  const scale = center?.scale || Math.min(size.width / map.width, size.height / map.height, 2);
  return {
    scale,
    x:vttCameraAxis(size.width / 2 - (center?.x ?? map.width / 2) * scale, size.width, map.width * scale),
    y:vttCameraAxis(size.height / 2 - (center?.y ?? map.height / 2) * scale, size.height, map.height * scale),
  };
}

export function cameraCenter(view, size) {
  return { scale:view.scale, x:(size.width / 2 - view.x) / view.scale, y:(size.height / 2 - view.y) / view.scale };
}

export function sceneSize(page, cell) {
  return page?.cols > 0 && page?.rows > 0 ? { width:page.cols * cell, height:page.rows * cell } : null;
}

// Une seule transformation par image, y compris si plusieurs crans de molette
// s’additionnent. Les autres interactions (clic, changement de scène) vident
// la file avant de convertir une position écran en case.
export function createTableCamera(stage, { cell, minScale, maxScale, syncHandles, scaleLabel }) {
  const views = new Map();
  let pageId = null, map = null, auto = true, applying = false;
  let queued = null, frame = 0;
  const current = () => ({ ...stage.position(), scale:stage.scaleX() });
  const minimum = () => map ? Math.min(minScale, frameScene(stage.size(),map).scale) : minScale;
  function paint() {
    if (!scaleLabel) return;
    const value = Math.round(stage.scaleX() * 100) + ' %';
    if (scaleLabel.textContent !== value) scaleLabel.textContent = value;
  }
  function apply(view) {
    applying = true;
    const scaled = stage.scaleX() !== view.scale;
    if (scaled) stage.scale({ x:view.scale, y:view.scale });
    stage.position({ x:view.x, y:view.y });
    if (scaled) syncHandles();
    applying = false;
  }
  function flush() {
    if (!queued) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    const view = queued;
    queued = null;
    apply(view);
  }
  function zoom(point, steps, absolute = null) {
    if (!map || !point || (!steps && absolute == null)) return;
    const prev = queued || current();
    const scale = Math.max(minimum(),Math.min(maxScale,absolute ?? prev.scale * Math.pow(1.1,steps)));
    if (scale === prev.scale) return;
    auto = false;
    queued = zoomAt(prev,point,scale);
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function fit() {
    flush();
    auto = true;
    if (map) apply(frameScene(stage.size(),map));
  }
  function center(x,y,scale = stage.scaleX()) {
    flush();
    auto = false;
    if (map) apply(frameScene(stage.size(),map,{ x, y, scale:Math.min(maxScale,Math.max(minimum(),scale)) }));
  }
  function scene(page) {
    flush();
    const next = sceneSize(page,cell);
    if (!next || !page?.id) return;
    if (pageId === page.id && map?.width === next.width && map?.height === next.height) return;
    if (pageId && pageId !== page.id && map) {
      if (auto) views.delete(pageId);
      else views.set(pageId,{ ...map, focus:cameraCenter(current(),stage.size()) });
    }
    const last = views.get(page.id);
    pageId = page.id;
    map = next;
    if (last?.width === map.width && last.height === map.height) {
      center(last.focus.x, last.focus.y, last.focus.scale);
    } else fit();
    paint();
  }
  function resize(width,height) {
    if (!width || !height || (stage.width() === width && stage.height() === height)) return;
    flush();
    const focus = !auto && map ? cameraCenter(current(),stage.size()) : null;
    stage.size({width,height});
    if (map) apply(frameScene({width,height},map,focus));
  }
  function wheel({ evt }) {
    evt.preventDefault();
    zoom(stage.getPointerPosition(), zoomDelta(evt,stage.height()));
  }
  stage.on('wheel.camera',wheel);
  stage.on('xChange.camera yChange.camera scaleXChange.camera', event => {
    if (!applying) auto = false;
    if (event.type === 'scaleXChange') paint();
  });
  const canvas = stage.container();
  canvas.addEventListener('pointerdown',flush,true);
  paint();
  return {
    scene, resize, fit, center, minimum, flush,
    step(steps,absolute) { zoom({x:stage.width()/2,y:stage.height()/2},steps,absolute); },
    destroy() {
      if (frame) cancelAnimationFrame(frame);
      queued = null;
      stage.off('.camera');
      canvas.removeEventListener('pointerdown',flush,true);
      views.clear();
    },
  };
}

// Le déplacement de la caméra intervient AVANT que Konva ne démarre le
// glissement d'un pion ou qu'une structure ne reçoive le clic du plateau.
export function bindTablePan(stage, { canHoldSpace, onChange, spaceAction }) {
  const box = stage.container();
  let hold = false, drag = null, frame = 0, pending = null;
  let tap = null, pointerButton = null, spaceTarget = null;
  const canPan = target => canHoldSpace(target, target === pointerButton);
  const sync = () => {
    box.toggleAttribute('data-grab', hold);
    box.toggleAttribute('data-grabbing', !!drag);
  };
  const keydown = event => {
    if (event.code !== 'Space') { tap = pointerButton = null; return; }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing ||
        event.defaultPrevented || !canPan(event.target)) return;
    event.preventDefault();
    if (!hold && !event.repeat) {
      hold = true;
      spaceTarget = event.target;
      tap = !drag && spaceAction?.();
      sync();
    }
  };
  const keyup = event => {
    if (event.code !== 'Space') return;
    const run = event.target === spaceTarget && tap;
    spaceTarget = null;
    tap = null;
    hold = false;
    sync();
    if (run && !drag && !event.defaultPrevented && !event.isComposing && canPan(event.target)) {
      event.preventDefault();
      run();
    }
  };
  function flush() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (pending) stage.position(pending);
    pending = null;
  }
  function stop(event) {
    if (!drag || (event && event.button !== drag.button)) return;
    if (event) { event.stopPropagation(); event.preventDefault(); }
    flush();
    drag = null;
    window.removeEventListener('mousemove',move,true);
    window.removeEventListener('mouseup',stop,true);
    onChange(false);
    sync();
  }
  function move(event) {
    if (!drag) return;
    if (!(event.buttons & drag.mask)) { stop(); return; }
    event.preventDefault();
    event.stopPropagation();
    pending = { x:event.clientX - drag.x, y:event.clientY - drag.y };
    if (!frame) frame = requestAnimationFrame(flush);
  }
  function down(event) {
    tap = null;
    if (drag || (event.button !== 1 && !(event.button === 0 && hold))) return;
    if (!event.target.closest('.konvajs-content')) return;
    event.preventDefault();
    event.stopPropagation();
    drag = {
      x:event.clientX - stage.x(), y:event.clientY - stage.y(),
      button:event.button, mask:event.button === 1 ? 4 : 1,
    };
    onChange(true);
    sync();
    window.addEventListener('mousemove',move,true);
    window.addEventListener('mouseup',stop,true);
  }
  function blur() { tap = pointerButton = spaceTarget = null; hold = false; stop(); sync(); }
  function aux(event) { if (event.button === 1) event.preventDefault(); }
  box.addEventListener('mousedown', down, true);
  box.addEventListener('auxclick', aux, true);
  // Un clic souris sur le HUD (zoom, PV…) laisse le bouton au focus.
  // Le prochain Espace vise la table ; après Tab, le bouton garde son action native.
  const cancelTap = event => {
    tap = null;
    // Le glisser du plateau annule le mousedown natif : sans ceci le
    // dernier bouton cliqué resterait actif après le glisser.
    if (pointerButton && document.activeElement === pointerButton && event.target?.closest?.('.konvajs-content')) {
      pointerButton.blur();
    }
    pointerButton = event.target?.closest?.('#vtt-root button') || null;
  };
  window.addEventListener('pointerdown', cancelTap, true);
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  window.addEventListener('blur', blur);
  return () => {
    blur();
    box.removeEventListener('mousedown', down, true);
    box.removeEventListener('auxclick', aux, true);
    window.removeEventListener('pointerdown', cancelTap, true);
    window.removeEventListener('keydown', keydown);
    window.removeEventListener('keyup', keyup);
    window.removeEventListener('blur', blur);
  };
}
