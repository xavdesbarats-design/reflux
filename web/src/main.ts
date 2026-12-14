import { Action, Game, GameState, Unit } from './engine/game.js';
import { Hex, hexToPixel, key, pixelToHex } from './engine/hex.js';
import { LAST_ROUND, TERRAIN_LABEL, TIDE_PHASE_LABEL, UNITS } from './engine/rules.js';
import { seedFromString } from './engine/rng.js';
import { Camera, PLAYER_COLOR, PLAYER_NAME, Renderer } from './ui/render.js';

/**
 * Reflux — jalon 1 : carte hexagonale jouable à deux sur le même appareil.
 * Ce module gère la sauvegarde, la caméra, les entrées (doigt et souris) et l'interface.
 */

const SAVE_KEY = 'reflux.partie.v1';
const params = new URLSearchParams(location.search);
const forcedSeed = params.get('seed');

// ---------------------------------------------------------------- Partie et sauvegarde

function newGame(): Game {
  return Game.create(seedFromString(forcedSeed ?? String(Date.now())));
}

function loadGame(): Game {
  if (forcedSeed) return newGame();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as GameState;
      if (s.version === 1) return new Game(s);
    }
  } catch {
    /* sauvegarde illisible : nouvelle partie */
  }
  return newGame();
}

let game = loadGame();

function persist(): void {
  if (forcedSeed) return;
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.state));
  } catch {
    /* pas de stockage disponible */
  }
}
(window as unknown as { refluxPause: () => void }).refluxPause = persist;

// ---------------------------------------------------------------- Canvas et caméra

const canvas = document.getElementById('scene') as HTMLCanvasElement;
const renderer = new Renderer(canvas.getContext('2d')!);
const cam: Camera = { x: 0, y: 0, scale: 40 };
let dpr = 1;

function mapBounds(): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const c of game.state.cells) {
    const p = hexToPixel(c.q, c.r);
    minX = Math.min(minX, p.x - 1);
    maxX = Math.max(maxX, p.x + 1);
    minY = Math.min(minY, p.y - 1);
    maxY = Math.max(maxY, p.y + 1);
  }
  return { minX, maxX, minY, maxY };
}

/** Échelle qui montre toute la carte, sous la barre du haut. */
function fitScale(): number {
  const b = mapBounds();
  const top = (document.getElementById('bar')!.offsetHeight + 12) * dpr;
  return Math.min(canvas.width / (b.maxX - b.minX), (canvas.height - top) / (b.maxY - b.minY));
}

function fitView(): void {
  const b = mapBounds();
  cam.scale = fitScale();
  const top = (document.getElementById('bar')!.offsetHeight + 12) * dpr;
  cam.x = (b.minX + b.maxX) / 2;
  cam.y = (b.minY + b.maxY) / 2 - top / 2 / cam.scale;
}

function clampCamera(): void {
  const min = fitScale() * 0.9;
  cam.scale = Math.max(min, Math.min(min * 5, cam.scale));
  const b = mapBounds();
  cam.x = Math.max(b.minX, Math.min(b.maxX, cam.x));
  cam.y = Math.max(b.minY, Math.min(b.maxY, cam.y));
}

function resize(): void {
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  fitView();
  requestDraw();
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- Sélection

let selected: Unit | null = null;
/** Case de départ du dernier déplacement, pour pouvoir l'annuler. */
let moveOrigin: Hex | null = null;

function select(u: Unit | null): void {
  selected = u;
  moveOrigin = null;
  refresh();
}

function reachable(): Map<string, number> {
  return selected ? game.reachable(selected) : new Map();
}

function onTap(sx: number, sy: number): void {
  if (game.state.over) return;
  const w = renderer.screenToWorld(cam, sx * dpr, sy * dpr);
  const h = pixelToHex(w.x, w.y);
  if (!game.terrainAt(h.q, h.r)) return select(null);
  const u = game.unitAt(h.q, h.r);

  // Déplacement de l'unité sélectionnée
  if (selected && !moveOrigin && reachable().has(key(h.q, h.r))) {
    const from = { q: selected.q, r: selected.r };
    game.move(selected, h.q, h.r);
    moveOrigin = from;
    persist();
    refresh();
    return;
  }
  // Une unité déplacée doit d'abord finir son ordre
  if (selected && moveOrigin) {
    if (u === selected) return;
    finishUnit();
  }
  if (u) select(u === selected ? null : u);
  else {
    select(null);
    showCell(h);
  }
}

/** L'unité déplacée sans agir est considérée comme ayant fini. */
function finishUnit(): void {
  if (selected && moveOrigin && !selected.acted) game.wait(selected);
  persist();
}

// ---------------------------------------------------------------- Interface

const $ = (id: string) => document.getElementById(id)!;
const ACTION_LABEL: Record<Action, string> = {
  extraire: 'Extraire',
  deposer: 'Déposer à la base',
  transferer: 'Charger la barge',
};

function refresh(): void {
  const s = game.state;
  // Barre du haut
  $('round').textContent = `Tour ${s.round}/${LAST_ROUND}`;
  const who = $('who');
  who.textContent = PLAYER_NAME[s.current];
  who.style.background = PLAYER_COLOR[s.current];
  $('stock0').textContent = String(s.stock[0]);
  $('stock1').textContent = String(s.stock[1]);
  const tide = [0, 1, 2].map((i) => {
    const r = s.round + i;
    if (r > LAST_ROUND) return '';
    const lvl = game.level(r);
    return `<span class="tide l${lvl}${i === 0 ? ' now' : ''}" title="Tour ${r}">${TIDE_PHASE_LABEL[game.phase(r)]}</span>`;
  });
  $('tide').innerHTML = tide.join('');

  // Fiche d'unité
  const card = $('card');
  if (!selected) {
    card.hidden = true;
  } else {
    const u = selected;
    const def = UNITS[u.kind];
    const status = game.strandedLabel(u);
    const state = status ? `Immobilisée : ${status}` : u.owner !== s.current ? 'Unité adverse' : u.acted ? 'A terminé son tour' : u.moved ? 'Déplacée' : 'Prête';
    const t = game.terrainAt(u.q, u.r)!;
    card.innerHTML =
      `<h2 style="--c:${PLAYER_COLOR[u.owner]}">${def.label}</h2>` +
      `<p class="role">${def.role}</p>` +
      `<p>${state} · ${TERRAIN_LABEL[t]}${def.cargo ? ` · minerai ${u.cargo}/${def.cargo}` : ''}</p>` +
      '<div class="row" id="acts"></div>';
    const acts = $('acts');
    for (const a of game.actions(u)) acts.appendChild(button(ACTION_LABEL[a], () => doAction(a)));
    if (moveOrigin && !u.acted) {
      acts.appendChild(button('Terminer', () => { finishUnit(); select(null); }));
      acts.appendChild(button('Annuler', () => { game.undoMove(u, moveOrigin!); moveOrigin = null; persist(); refresh(); }));
    } else if (game.isReady(u) && !u.moved && game.actions(u).length) {
      acts.appendChild(button('Terminer', () => { game.wait(u); persist(); select(null); }));
    }
    card.hidden = false;
  }
  requestDraw();
}

function showCell(h: Hex): void {
  const t = game.terrainAt(h.q, h.r)!;
  const d = game.depositAt(h.q, h.r);
  const water = game.waterAt(h.q, h.r);
  const base = game.baseOwner(h.q, h.r);
  const card = $('card');
  card.innerHTML =
    `<h2>${base !== undefined ? 'Base ' + PLAYER_NAME[base] : TERRAIN_LABEL[t]}</h2>` +
    `<p>${water ? 'Sous l’eau' : 'À sec'}${d ? ` · gisement : ${d.amount} minerai` : ''}</p>`;
  card.hidden = false;
}

function button(label: string, fn: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', fn);
  return b;
}

function doAction(a: Action): void {
  if (!selected) return;
  game.act(selected, a);
  persist();
  select(null);
}

function endTurn(): void {
  finishUnit();
  select(null);
  game.endTurn();
  persist();
  refresh();
  if (game.state.over) showEnd();
  else showHandover();
}

function showHandover(): void {
  const s = game.state;
  const lvl = TIDE_PHASE_LABEL[game.phase()].toLowerCase();
  $('veil-title').textContent = `${PLAYER_NAME[s.current]}, à toi`;
  $('veil-title').style.setProperty('--c', PLAYER_COLOR[s.current]);
  $('veil-text').textContent = `Tour ${s.round}/${LAST_ROUND} · marée ${lvl} · stock ${s.stock[s.current]} minerai`;
  $('veil-btn').textContent = 'Jouer';
  $('veil').hidden = false;
}

function showEnd(): void {
  const w = game.winner();
  $('veil-title').textContent = w === null ? 'Égalité' : `Victoire ${PLAYER_NAME[w]}`;
  $('veil-title').style.setProperty('--c', w === null ? '#fff' : PLAYER_COLOR[w]);
  $('veil-text').textContent = `Les bases décollent. Score : ${PLAYER_NAME[0]} ${game.score(0)} · ${PLAYER_NAME[1]} ${game.score(1)} (minerai en stock + unités rentrées).`;
  $('veil-btn').textContent = 'Nouvelle partie';
  $('veil').hidden = false;
}

$('veil-btn').addEventListener('click', () => {
  $('veil').hidden = true;
  if (game.state.over) restart();
});
$('end').addEventListener('click', endTurn);
$('new').addEventListener('click', () => {
  if (confirmNew()) restart();
});
$('fit').addEventListener('click', () => { fitView(); requestDraw(); });

let newArmed = 0;
/** Double appui pour éviter d'effacer une partie par erreur (pas de fenêtre modale). */
function confirmNew(): boolean {
  const now = Date.now();
  const btn = $('new');
  if (now - newArmed < 2500) return true;
  newArmed = now;
  btn.textContent = 'Confirmer ?';
  setTimeout(() => (btn.textContent = 'Nouvelle partie'), 2500);
  return false;
}

function restart(): void {
  game = newGame();
  persist();
  $('new').textContent = 'Nouvelle partie';
  newArmed = 0;
  select(null);
  fitView();
  showHandover();
}

// ---------------------------------------------------------------- Entrées : doigt et souris

const pointers = new Map<number, { x: number; y: number }>();
let gesture: { startX: number; startY: number; moved: boolean; dist: number } | null = null;

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) gesture = { startX: e.clientX, startY: e.clientY, moved: false, dist: 0 };
  else if (gesture) {
    gesture.moved = true;
    gesture.dist = pinchDistance();
  }
});

canvas.addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev || !gesture) return;
  const cur = { x: e.clientX, y: e.clientY };
  if (pointers.size === 1) {
    if (Math.hypot(cur.x - gesture.startX, cur.y - gesture.startY) > 8) gesture.moved = true;
    if (gesture.moved) {
      cam.x -= ((cur.x - prev.x) * dpr) / cam.scale;
      cam.y -= ((cur.y - prev.y) * dpr) / cam.scale;
    }
    pointers.set(e.pointerId, cur);
  } else {
    // Pincer : zoom autour du milieu des deux doigts, et déplacement de ce milieu
    const before = midpoint();
    pointers.set(e.pointerId, cur);
    const after = midpoint();
    const d = pinchDistance();
    if (gesture.dist > 0) zoomAt(after.x, after.y, d / gesture.dist);
    gesture.dist = d;
    cam.x -= ((after.x - before.x) * dpr) / cam.scale;
    cam.y -= ((after.y - before.y) * dpr) / cam.scale;
  }
  clampCamera();
  requestDraw();
});

function endPointer(e: PointerEvent): void {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  if (pointers.size === 0) {
    if (gesture && !gesture.moved && e.type === 'pointerup') onTap(e.clientX, e.clientY);
    gesture = null;
  }
}
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
  clampCamera();
  requestDraw();
}, { passive: false });

function midpoint(): { x: number; y: number } {
  const p = [...pointers.values()];
  return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
}

function pinchDistance(): number {
  const p = [...pointers.values()];
  return p.length < 2 ? 0 : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
}

/** Zoom en gardant fixe le point du monde sous (sx, sy). */
function zoomAt(sx: number, sy: number, factor: number): void {
  const before = renderer.screenToWorld(cam, sx * dpr, sy * dpr);
  const min = fitScale() * 0.9;
  cam.scale = Math.max(min, Math.min(min * 5, cam.scale * factor));
  const after = renderer.screenToWorld(cam, sx * dpr, sy * dpr);
  cam.x += before.x - after.x;
  cam.y += before.y - after.y;
}

// Clavier (PC) : Entrée termine le tour, Échap désélectionne
window.addEventListener('keydown', (e) => {
  if (!$('veil').hidden) {
    if (e.key === 'Enter' || e.key === ' ') $('veil-btn').click();
    return;
  }
  if (e.key === 'Escape') {
    finishUnit();
    select(null);
  } else if (e.key === 'Enter') endTurn();
});

// ---------------------------------------------------------------- Boucle d'affichage

let pending = false;
function requestDraw(): void {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    renderer.draw(game, cam, { selected, reachable: moveOrigin ? new Map() : reachable() });
  });
}

resize();
refresh();
if (game.state.over) showEnd();
else showHandover();
