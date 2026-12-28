import { aiTurn } from './engine/ai.js';
import { Action, Game, GameState, Unit } from './engine/game.js';
import { Hex, hexToPixel, key, pixelToHex } from './engine/hex.js';
import { MAX_HP, TERRAIN_LABEL, TIDE_PHASE_LABEL, UNITS, UnitKind } from './engine/rules.js';
import { seedFromString } from './engine/rng.js';
import { Scene3D } from './gl/scene3d.js';
import { onAssetLoaded } from './ui/assets.js';
import { showIntro } from './ui/intro.js';
import { Camera, Overlay, PLAYER_COLOR, PLAYER_NAME, Renderer } from './ui/render.js';
import { Stage } from './ui/stage.js';
import { OUTRO, STEPS } from './ui/tutorial.js';
import { tutorialScenario } from './world/tutorial.js';

/**
 * Reflux — interface : menu, partie contre l'IA, partie à deux sur le même appareil, tutoriel guidé.
 * Ce module gère la sauvegarde, la caméra, les entrées (doigt et souris) et les panneaux.
 * L'image vient de la scène 3D (`ui/stage.ts`), ou du rendu 2D si WebGL 2 manque (`?2d` pour le forcer).
 */

/** Une sauvegarde par mode : partie à deux, partie contre l'IA. */
const SAVE_KEYS = { versus: 'reflux.partie.v1', solo: 'reflux.solo.v1' };
const INTRO_KEY = 'reflux.intro.vue';
const CAMERA_KEY = 'reflux.camera';
const params = new URLSearchParams(location.search);
const forcedSeed = params.get('seed');

// ---------------------------------------------------------------- Partie et sauvegarde

type Mode = 'versus' | 'solo' | 'tutorial';
/** Modes de partie complète (sauvegardés). */
type Match = 'versus' | 'solo';
let mode: Mode = 'versus';

function newGame(): Game {
  return Game.create(seedFromString(forcedSeed ?? String(Date.now())));
}

function savedGame(m: Match): Game | null {
  if (forcedSeed) return null;
  try {
    const raw = localStorage.getItem(SAVE_KEYS[m]);
    if (raw) return new Game(JSON.parse(raw) as GameState);
  } catch {
    /* sauvegarde illisible */
  }
  return null;
}

let game = newGame();

function persist(): void {
  if (forcedSeed || mode === 'tutorial') return;
  try {
    localStorage.setItem(SAVE_KEYS[mode], JSON.stringify(game.state));
  } catch {
    /* pas de stockage disponible */
  }
}
(window as unknown as { refluxPause: () => void }).refluxPause = persist;

// ---------------------------------------------------------------- Canvas et caméra

const canvas = document.getElementById('scene') as HTMLCanvasElement;
/** Calque 2D : pastilles et effets par-dessus la 3D, ou toute la carte en rendu 2D. */
const layer = document.getElementById('layer') as HTMLCanvasElement;
const renderer = new Renderer(layer.getContext('2d')!);
const cam: Camera = { x: 0, y: 0, scale: 40 };
const scene = params.has('2d') ? null : Scene3D.create(canvas);
const stage = scene && new Stage(scene, layer.getContext('2d')!, cam);
let dpr = 1;
/** Finesse du rendu 3D, abaissée si l'appareil peine à tenir la cadence. */
let quality = 1;
const $ = (id: string) => document.getElementById(id)!;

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

/** Marges réservées à l'interface (barre en haut, consigne du tutoriel en bas). */
function insets(): { top: number; bottom: number } {
  const top = ($('bar').offsetHeight + 14) * dpr;
  const guide = $('guide');
  const bottom = guide.hidden ? 8 * dpr : (guide.offsetHeight + 16) * dpr;
  return { top, bottom };
}

function fitScale(): number {
  const b = mapBounds();
  const { top, bottom } = insets();
  if (stage) return stage.fit(b, top, bottom).scale;
  return Math.min(canvas.width / (b.maxX - b.minX), (canvas.height - top - bottom) / (b.maxY - b.minY));
}

function fitView(): void {
  const b = mapBounds();
  const { top, bottom } = insets();
  if (stage) {
    Object.assign(cam, stage.fit(b, top, bottom));
    return;
  }
  cam.scale = fitScale();
  cam.x = (b.minX + b.maxX) / 2;
  cam.y = (b.minY + b.maxY) / 2 - (top - bottom) / 2 / cam.scale;
}

function clampCamera(): void {
  const min = fitScale() * 0.9;
  cam.scale = Math.max(min, Math.min(min * 5, cam.scale));
  const b = mapBounds();
  cam.x = Math.max(b.minX, Math.min(b.maxX, cam.x));
  cam.y = Math.max(b.minY, Math.min(b.maxY, cam.y));
}

/** Point de la carte sous un pixel de l'écran. */
function toWorld(sx: number, sy: number): { x: number; y: number } {
  return stage ? stage.pick(sx, sy) : renderer.screenToWorld(cam, sx, sy);
}

function resize(): void {
  dpr = window.devicePixelRatio || 1;
  // Au-delà de 2 pixels par point, la 3D coûte cher sans gain visible.
  if (stage) dpr = Math.min(dpr, 2) * quality;
  canvas.width = layer.width = Math.round(window.innerWidth * dpr);
  canvas.height = layer.height = Math.round(window.innerHeight * dpr);
  fitView();
  requestDraw();
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- Tutoriel : autorisations

type Ev =
  | { t: 'select'; id: number }
  | { t: 'move'; id: number; to: Hex }
  | { t: 'action'; id: number; action: Action }
  | { t: 'aim'; target: number }
  | { t: 'attack'; id: number; target: number }
  | { t: 'unload'; to: Hex }
  | { t: 'base' }
  | { t: 'produce'; what: UnitKind }
  | { t: 'endTurn' }
  | { t: 'continue' };

let step = 0;
const same = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;

/** Le geste est-il autorisé à cette étape du tutoriel ? */
function permit(ev: Ev): boolean {
  if (mode !== 'tutorial') return true;
  const x = STEPS[step]?.expect;
  if (!x) return false;
  switch (ev.t) {
    case 'select':
      return 'unit' in x && x.unit === ev.id;
    case 'move':
      return x.kind === 'move' && x.unit === ev.id && same(x.to, ev.to);
    case 'action':
      return (x.kind === 'action' && x.unit === ev.id && x.action === ev.action) || (x.kind === 'attack' && ev.action === 'attaquer');
    case 'aim':
    case 'attack':
      return x.kind === 'attack' && x.target === ev.target;
    case 'unload':
      return x.kind === 'unload' && same(x.to, ev.to);
    case 'base':
      return x.kind === 'produce';
    case 'produce':
      return x.kind === 'produce' && x.what === ev.what;
    case 'endTurn':
      return x.kind === 'endTurn';
    case 'continue':
      return x.kind === 'continue';
  }
}

/** Fait avancer le tutoriel si le geste accompli est celui attendu. */
function progress(ev: Ev): void {
  if (mode !== 'tutorial') return;
  const x = STEPS[step]?.expect;
  if (!x) return;
  const ok =
    (x.kind === 'select' && ev.t === 'select' && ev.id === x.unit) ||
    (x.kind === 'move' && ev.t === 'move') ||
    (x.kind === 'action' && ev.t === 'action' && ev.action === x.action) ||
    (x.kind === 'attack' && ev.t === 'attack') ||
    (x.kind === 'unload' && ev.t === 'unload') ||
    (x.kind === 'produce' && ev.t === 'produce') ||
    (x.kind === 'endTurn' && ev.t === 'endTurn') ||
    (x.kind === 'continue' && ev.t === 'continue');
  if (!ok) return;
  step++;
  enterStep();
}

function enterStep(): void {
  const s = STEPS[step];
  // Étape « sélectionne » déjà accomplie : on passe.
  if (s && s.expect.kind === 'select' && selected?.id === s.expect.unit) {
    step++;
    return enterStep();
  }
  renderGuide();
  refresh();
}

function renderGuide(): void {
  const g = $('guide');
  if (mode !== 'tutorial') {
    g.hidden = true;
    return;
  }
  g.hidden = false;
  const s = STEPS[step];
  if (!s) {
    g.innerHTML = `<p>${OUTRO}</p><div class="row"><button class="inv" data-g="menu">Retour au menu</button><button data-g="solo">Affronter l’IA</button></div>`;
    return;
  }
  g.innerHTML =
    `<p class="count">Tutoriel · ${step + 1}/${STEPS.length}</p><p>${s.text}</p>` +
    '<div class="row">' +
    (s.expect.kind === 'continue' ? '<button class="inv" data-g="continue">Continuer</button>' : '') +
    '<button data-g="quit">Quitter le tutoriel</button></div>';
}

$('guide').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).dataset?.g;
  if (k === 'continue' && permit({ t: 'continue' })) progress({ t: 'continue' });
  else if (k === 'quit' || k === 'menu') showMenu();
  else if (k === 'solo') startMatch('solo', true);
});

// ---------------------------------------------------------------- Sélection et modes

type Ui =
  | { k: 'idle' }
  | { k: 'attack' }
  | { k: 'aim'; target: Unit }
  | { k: 'unload'; passenger: Unit }
  | { k: 'base' }
  | { k: 'cell'; h: Hex };

let ui: Ui = { k: 'idle' };
let selected: Unit | null = null;
/** Case de départ du dernier déplacement, pour pouvoir l'annuler. */
let moveOrigin: Hex | null = null;

function select(u: Unit | null): void {
  selected = u;
  moveOrigin = null;
  ui = { k: 'idle' };
  refresh();
}

function reachable(): Map<string, number> {
  return selected && ui.k === 'idle' && !moveOrigin ? game.reachable(selected) : new Map();
}

/** Vrai pendant que l'IA joue : les gestes du joueur sont ignorés. */
let aiPlaying = false;
const humanTurn = () => !(mode === 'solo' && game.state.current === 1);

function onTap(sx: number, sy: number): void {
  // Pendant une animation, toucher l'écran l'accélère.
  if (stage?.tap()) return;
  if (game.state.over || aiPlaying || !humanTurn()) return;
  const w = toWorld(sx * dpr, sy * dpr);
  const h = stage ? stage.pickHex(sx * dpr, sy * dpr) : pixelToHex(w.x, w.y);
  if (!game.terrainAt(h.q, h.r)) {
    if (mode !== 'tutorial') select(null);
    return;
  }
  const u = game.unitAt(h.q, h.r);

  // Choix d'une cible
  if (selected && (ui.k === 'attack' || ui.k === 'aim' || ui.k === 'idle') && u && game.targets(selected).includes(u)) {
    if (!permit({ t: 'aim', target: u.id })) return;
    ui = { k: 'aim', target: u };
    refresh();
    return;
  }
  // Débarquement
  if (selected && ui.k === 'unload') {
    if (game.unloadCells(selected).some((c) => same(c, h))) {
      if (!permit({ t: 'unload', to: h })) return;
      game.unload(selected, ui.passenger, h.q, h.r);
      persist();
      select(null);
      progress({ t: 'unload', to: h });
    } else if (mode !== 'tutorial') {
      ui = { k: 'idle' };
      refresh();
    }
    return;
  }
  // Déplacement de l'unité sélectionnée
  if (selected && reachable().has(key(h.q, h.r))) {
    if (!permit({ t: 'move', id: selected.id, to: h })) return;
    const from = { q: selected.q, r: selected.r };
    game.move(selected, h.q, h.r);
    const embarked = selected.aboard !== null;
    persist();
    if (embarked) select(null);
    else {
      moveOrigin = from;
      refresh();
    }
    progress({ t: 'move', id: 0, to: h });
    return;
  }
  if (mode === 'tutorial') {
    // Dans le tutoriel, seuls les gestes attendus comptent.
    if (u && u !== selected && permit({ t: 'select', id: u.id })) {
      select(u);
      progress({ t: 'select', id: u.id });
    } else if (!u && isOwnBase(h) && permit({ t: 'base' })) {
      selected = null;
      ui = { k: 'base' };
      refresh();
    }
    return;
  }
  // Partie à deux
  if (selected && moveOrigin) {
    if (u === selected) return;
    finishUnit();
  }
  if (u) select(u === selected ? null : u);
  else if (isOwnBase(h)) {
    select(null);
    ui = { k: 'base' };
    refresh();
  } else {
    select(null);
    ui = { k: 'cell', h };
    refresh();
  }
}

function isOwnBase(h: Hex): boolean {
  return game.baseOwner(h.q, h.r) === game.state.current;
}

/** L'unité déplacée sans agir est considérée comme ayant fini. */
function finishUnit(): void {
  if (selected && moveOrigin && !selected.acted) game.wait(selected);
  persist();
}

// ---------------------------------------------------------------- Panneaux

const ACTION_LABEL: Record<Action, string> = {
  attaquer: 'Attaquer',
  extraire: 'Extraire',
  deposer: 'Déposer à la base',
  transferer: 'Charger la barge',
  debarquer: 'Débarquer',
};

function refresh(): void {
  const s = game.state;
  $('round').textContent = `Tour ${s.round}/${s.lastRound}`;
  const who = $('who');
  who.textContent = PLAYER_NAME[s.current];
  who.style.background = PLAYER_COLOR[s.current];
  $('stock0').textContent = String(s.stock[0]);
  $('stock1').textContent = String(s.stock[1]);
  $('tide').innerHTML = [0, 1, 2]
    .map((i) => {
      const r = s.round + i;
      if (r > s.lastRound) return '';
      return `<span class="tide l${game.level(r)}${i === 0 ? ' now' : ''}" title="Tour ${r}">${TIDE_PHASE_LABEL[game.phase(r)]}</span>`;
    })
    .join('');
  ($('end') as HTMLButtonElement).disabled = (mode === 'tutorial' && !permit({ t: 'endTurn' })) || aiPlaying || !humanTurn();
  renderCard();
  stage?.touch();
  requestDraw();
}

/** Laisse finir les animations avant d'agir. */
function afterScene(fn: () => void): void {
  if (!stage) return fn();
  const played = game;
  stage.whenIdle(() => game === played && fn());
}

function renderCard(): void {
  const card = $('card');
  card.innerHTML = '';
  card.hidden = true;
  if (ui.k === 'base') return baseCard(card);
  if (ui.k === 'cell') return cellCard(card, ui.h);
  if (!selected) return;
  const u = selected;
  const s = game.state;
  const def = UNITS[u.kind];
  const status = game.strandedLabel(u);
  const state = status ? `Immobilisée : ${status}` : u.owner !== s.current ? 'Unité adverse' : u.acted ? 'A terminé son tour' : u.moved ? 'Déplacée' : 'Prête';
  const t = game.terrainAt(u.q, u.r)!;
  let html =
    `<h2 style="--c:${PLAYER_COLOR[u.owner]}">${def.label} <small>${u.hp}/${MAX_HP} PV</small></h2>` +
    `<p class="role">${def.role}</p>` +
    `<p>${state} · ${TERRAIN_LABEL[t]}${u.kind === 'foreuse' ? ` · minerai ${u.cargo}/${def.cargo}` : ''}</p>`;
  if (u.kind === 'barge') {
    const pas = game.passengers(u).map((p) => UNITS[p.kind].label.toLowerCase());
    html += `<p>À bord : ${u.cargo} minerai${pas.length ? ', ' + pas.join(', ') : ''}</p>`;
  }
  if (ui.k === 'attack') html += '<p class="hint">Touche une cible marquée d’un réticule.</p>';
  if (ui.k === 'unload') html += '<p class="hint">Touche une case en pointillé pour débarquer.</p>';
  if (ui.k === 'aim') {
    const p = game.preview(u, ui.target);
    const left = ui.target.hp - p.damage;
    html +=
      `<p class="hint">${UNITS[ui.target.kind].label} adverse : <b>−${p.damage} PV</b> (${left > 0 ? `reste ${left}` : 'détruite'}).` +
      ` Riposte : ${p.counter ? `<b>−${p.counter} PV</b> pour toi` : 'aucune'}.</p>`;
  }
  card.innerHTML = html + '<div class="row" id="acts"></div>';
  const acts = $('acts');
  const add = (label: string, fn: () => void, main = false) => acts.appendChild(button(label, fn, main));

  if (ui.k === 'aim') {
    const target = ui.target;
    if (permit({ t: 'attack', id: u.id, target: target.id })) add('Confirmer l’attaque', () => doAttack(u, target), true);
    if (mode !== 'tutorial') add('Annuler', () => { ui = { k: 'idle' }; refresh(); });
  } else if (ui.k === 'attack' || ui.k === 'unload') {
    if (mode !== 'tutorial') add('Annuler', () => { ui = { k: 'idle' }; refresh(); });
  } else {
    for (const a of game.actions(u)) {
      if (!permit({ t: 'action', id: u.id, action: a })) continue;
      if (a === 'debarquer') {
        for (const p of game.passengers(u).filter((p) => !p.acted)) {
          add(`Débarquer ${UNITS[p.kind].label.toLowerCase()}`, () => {
            ui = { k: 'unload', passenger: p };
            progress({ t: 'action', id: u.id, action: a });
            refresh();
          }, true);
        }
      } else if (a === 'attaquer') {
        add('Attaquer', () => { ui = { k: 'attack' }; progress({ t: 'action', id: u.id, action: a }); refresh(); }, true);
      } else add(ACTION_LABEL[a], () => doAction(u, a), true);
    }
    if (mode !== 'tutorial') {
      if (moveOrigin && !u.acted) {
        add('Terminer', () => { finishUnit(); select(null); });
        add('Annuler', () => { game.undoMove(u, moveOrigin!); moveOrigin = null; persist(); refresh(); });
      } else if (game.isReady(u) && !u.moved && game.actions(u).length) {
        add('Terminer', () => { game.wait(u); persist(); select(null); });
      }
    }
  }
  card.hidden = false;
}

function baseCard(card: HTMLElement): void {
  const s = game.state;
  const p = s.current;
  card.innerHTML =
    `<h2 style="--c:${PLAYER_COLOR[p]}">Base ${PLAYER_NAME[p]}</h2>` +
    `<p>Stock : <b>${s.stock[p]}</b> minerai. ${s.produced ? 'Production faite pour ce tour.' : 'Une unité par tour.'}</p>` +
    '<div class="prod" id="prod"></div>';
  const prod = $('prod');
  for (const k of Object.keys(UNITS) as UnitKind[]) {
    const def = UNITS[k];
    const allowed = game.canProduce(k) && permit({ t: 'produce', what: k });
    const b = button(`${def.label} · ${def.cost}`, () => {
      game.produce(k);
      persist();
      ui = { k: 'idle' };
      refresh();
      progress({ t: 'produce', what: k });
    });
    b.disabled = !allowed;
    b.title = !game.spawnCell(k) ? (def.medium === 'eau' ? 'Pas d’eau libre à 3 cases de la base' : 'La base est occupée') : def.role;
    prod.appendChild(b);
  }
  card.hidden = false;
}

function cellCard(card: HTMLElement, h: Hex): void {
  const t = game.terrainAt(h.q, h.r)!;
  const d = game.depositAt(h.q, h.r);
  const base = game.baseOwner(h.q, h.r);
  card.innerHTML =
    `<h2>${base !== undefined ? 'Base ' + PLAYER_NAME[base] : TERRAIN_LABEL[t]}</h2>` +
    `<p>${game.waterAt(h.q, h.r) ? 'Sous l’eau' : 'À sec'}${d ? ` · gisement : ${d.amount} minerai` : ''}</p>`;
  card.hidden = false;
}

function button(label: string, fn: () => void, main = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.textContent = label;
  if (main) b.className = 'inv';
  b.addEventListener('click', fn);
  return b;
}

function doAction(u: Unit, a: Action): void {
  if (!permit({ t: 'action', id: u.id, action: a })) return;
  game.act(u, a);
  persist();
  select(null);
  progress({ t: 'action', id: u.id, action: a });
}

function doAttack(u: Unit, target: Unit): void {
  if (!permit({ t: 'attack', id: u.id, target: target.id })) return;
  game.attack(u, target);
  persist();
  select(null);
  progress({ t: 'attack', id: u.id, target: target.id });
}

function endTurn(): void {
  if (!permit({ t: 'endTurn' }) || aiPlaying || !humanTurn() || game.state.over) return;
  finishUnit();
  select(null);
  game.endTurn();
  // Tutoriel : l'adversaire ne joue pas, son tour passe aussitôt.
  if (mode === 'tutorial' && !game.state.over && game.state.current === 1) game.endTurn();
  persist();
  refresh();
  if (mode === 'tutorial') {
    progress({ t: 'endTurn' });
    if (game.state.over) {
      step = STEPS.length;
      renderGuide();
    }
  } else if (game.state.over) afterScene(showEnd);
  else if (mode === 'solo') runAi();
  else afterScene(showHandover);
}

/** Tour de l'IA, ordre par ordre, avec une pause pour qu'on suive ses mouvements. */
function runAi(): void {
  if (mode !== 'solo' || game.state.current !== 1 || game.state.over) return;
  aiPlaying = true;
  toast('L’IA ocre joue…');
  refresh();
  const it = aiTurn(game);
  const played = game;
  const finish = () => {
    aiPlaying = false;
    persist();
    refresh();
    if (game.state.over) showEnd();
    else toast(`À toi · tour ${game.state.round}/${game.state.lastRound} · marée ${TIDE_PHASE_LABEL[game.phase()].toLowerCase()}`);
  };
  if (stage) {
    // La scène réclame l'ordre suivant quand elle a fini de jouer le précédent.
    stage.next = () => {
      if (it.next().done) {
        stage.next = null;
        game.endTurn();
        afterScene(finish);
      }
      refresh();
    };
    return;
  }
  const tick = () => {
    if (game !== played || mode !== 'solo') {
      aiPlaying = false;
      return;
    }
    const r = it.next();
    requestDraw();
    if (!r.done) {
      setTimeout(tick, 380);
      return;
    }
    game.endTurn();
    finish();
  };
  setTimeout(tick, 450);
}

let toastTimer = 0;
function toast(text: string): void {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), 2600);
}

// ---------------------------------------------------------------- Voile, fin de partie, menu

function showHandover(): void {
  const s = game.state;
  const lvl = TIDE_PHASE_LABEL[game.phase()].toLowerCase();
  veil(`${PLAYER_NAME[s.current]}, à toi`, PLAYER_COLOR[s.current], `Tour ${s.round}/${s.lastRound} · marée ${lvl} · stock ${s.stock[s.current]} minerai`, 'Jouer');
}

function showEnd(): void {
  const s = game.state;
  const w = s.winner;
  const why = s.endReason === 'capture'
    ? `La base ${PLAYER_NAME[w === 0 ? 1 : 0]} est prise.`
    : `Les bases décollent. Score : ${PLAYER_NAME[0]} ${game.score(0)} · ${PLAYER_NAME[1]} ${game.score(1)} (minerai en stock + unités rentrées).`;
  const title = w === null ? 'Égalité' : mode === 'solo' ? (w === 0 ? 'Victoire !' : 'Défaite') : `Victoire ${PLAYER_NAME[w]}`;
  veil(title, w === null ? '#fff' : PLAYER_COLOR[w], why, 'Menu');
}

let veilAction: () => void = () => {};
function veil(title: string, color: string, text: string, btn: string, action: () => void = () => {}): void {
  $('veil-title').textContent = title;
  $('veil-title').style.setProperty('--c', color);
  $('veil-text').textContent = text;
  $('veil-btn').textContent = btn;
  veilAction = action;
  $('veil').hidden = false;
}
$('veil-btn').addEventListener('click', () => {
  $('veil').hidden = true;
  if (game.state.over && mode !== 'tutorial') showMenu();
  else veilAction();
});

function showMenu(): void {
  const solo = savedGame('solo');
  const duo = savedGame('versus');
  const m = $('menu');
  m.innerHTML =
    '<div class="panel menu"><h1 class="logo">REFLUX</h1><p class="sub">Stratégie au rythme des marées</p>' +
    (solo && !solo.state.over ? `<button class="inv" data-m="resume-solo">Reprendre contre l’IA <small>(tour ${solo.state.round})</small></button>` : '') +
    (duo && !duo.state.over ? `<button class="inv" data-m="resume">Reprendre à deux <small>(tour ${duo.state.round})</small></button>` : '') +
    '<button data-m="solo">Nouvelle partie contre l’IA</button>' +
    '<button data-m="versus">Nouvelle partie à deux</button>' +
    '<button data-m="tuto">Tutoriel guidé</button>' +
    '<button data-m="rules">Règles du jeu</button>' +
    (stage ? `<button data-m="camera">Caméra d’action : ${stage.cinematic ? 'oui' : 'non'}</button>` : '') +
    '</div>';
  m.hidden = false;
  $('veil').hidden = true;
}

$('menu').addEventListener('click', (e) => {
  const k = (e.target as HTMLElement).closest('button')?.dataset.m;
  if (!k) return;
  if (k === 'camera') {
    stage!.cinematic = !stage!.cinematic;
    try {
      localStorage.setItem(CAMERA_KEY, stage!.cinematic ? '1' : '0');
    } catch {
      /* pas de stockage */
    }
    return showMenu();
  }
  $('menu').hidden = true;
  if (k === 'resume') startMatch('versus', false);
  else if (k === 'versus') startMatch('versus', true);
  else if (k === 'resume-solo') startMatch('solo', false);
  else if (k === 'solo') startMatch('solo', true);
  else if (k === 'tuto') startTutorial();
  else if (k === 'rules') showIntro($('intro'), (practice) => (practice ? startTutorial() : showMenu()), scene);
});

function startMatch(m: Match, fresh: boolean): void {
  mode = m;
  game = (!fresh && savedGame(m)) || newGame();
  aiPlaying = false;
  stage?.load(game);
  persist();
  $('menu').hidden = true;
  select(null);
  renderGuide();
  fitView();
  refresh();
  if (game.state.over) showEnd();
  else if (m === 'versus') showHandover();
  else if (game.state.current === 1) runAi();
  else toast(`Tu joues vermillon · tour ${game.state.round}/${game.state.lastRound}`);
}

function startTutorial(): void {
  mode = 'tutorial';
  game = Game.fromScenario(tutorialScenario());
  stage?.load(game);
  step = 0;
  $('menu').hidden = true;
  $('veil').hidden = true;
  select(null);
  renderGuide();
  fitView();
  enterStep();
}

$('end').addEventListener('click', endTurn);
$('menu-btn').addEventListener('click', () => { finishUnit(); showMenu(); });
$('fit').addEventListener('click', () => { fitView(); requestDraw(); });
$('base-btn').addEventListener('click', () => {
  if (game.state.over || !permit({ t: 'base' })) return;
  select(null);
  ui = { k: 'base' };
  refresh();
});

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
      // Le point saisi reste sous le doigt
      const a = toWorld(prev.x * dpr, prev.y * dpr);
      const b = toWorld(cur.x * dpr, cur.y * dpr);
      cam.x += a.x - b.x;
      cam.y += a.y - b.y;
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
  const before = toWorld(sx * dpr, sy * dpr);
  const min = fitScale() * 0.9;
  cam.scale = Math.max(min, Math.min(min * 5, cam.scale * factor));
  const after = toWorld(sx * dpr, sy * dpr);
  cam.x += before.x - after.x;
  cam.y += before.y - after.y;
}

// Clavier (PC) : Entrée termine le tour, Échap annule
window.addEventListener('keydown', (e) => {
  if (!$('menu').hidden || !$('intro').hidden) return;
  if (!$('veil').hidden) {
    if (e.key === 'Enter' || e.key === ' ') $('veil-btn').click();
    return;
  }
  if (e.key === 'Escape' && mode !== 'tutorial') {
    finishUnit();
    select(null);
  } else if (e.key === 'Enter') endTurn();
});

// ---------------------------------------------------------------- Boucle d'affichage

function overlay(): Overlay {
  const targets = selected && (ui.k === 'attack' || ui.k === 'aim') ? game.targets(selected) : [];
  const unload = selected && ui.k === 'unload' ? game.unloadCells(selected) : [];
  const marks = mode === 'tutorial' ? STEPS[step]?.mark ?? [] : [];
  return { selected, reachable: reachable(), targets, aimed: ui.k === 'aim' ? ui.target : null, unload, marks };
}

let pending = false;
/** Rendu 2D : une image à la demande. La scène 3D, elle, vit en continu. */
function requestDraw(): void {
  if (stage || pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    renderer.draw(game, cam, overlay());
  });
}

/** Pas d'images à l'arrêt : l'eau n'a pas besoin de plus de 30 images par seconde. */
const IDLE_STEP = 30;
let lastFrame = 0;
let slow = 0;

function loop(now: number): void {
  requestAnimationFrame(loop);
  const covered = !$('menu').hidden || !$('intro').hidden;
  const gap = now - lastFrame;
  const active = stage!.busy || pointers.size > 0;
  if (covered || (!active && gap < IDLE_STEP)) return;
  lastFrame = now;
  stage!.frame(gap / 1000, overlay(), dpr);
  watchPace(gap, active);
}

/** Appareil trop lent pendant les animations : on réduit la finesse par paliers. */
function watchPace(gap: number, active: boolean): void {
  if (!active || gap > 400 || params.has('hd')) return;
  slow = Math.max(0, slow + (gap > 30 ? 1 : -2));
  if (slow < 45 || quality < 0.5) return;
  slow = 0;
  quality *= 0.8;
  const { x, y, scale } = cam;
  const before = dpr;
  resize();
  Object.assign(cam, { x, y, scale: (scale * dpr) / before });
}

// ---------------------------------------------------------------- Lancement

onAssetLoaded(requestDraw);

/** Aide aux tests automatisés : position à l'écran (pixels CSS) du centre d'une case. */
(window as unknown as { refluxScreenOf: (q: number, r: number) => { x: number; y: number } }).refluxScreenOf = (q, r) => {
  const p = hexToPixel(q, r);
  const s = stage ? stage.project([p.x, 0, p.y]) : renderer.worldToScreen(cam, p.x, p.y);
  return { x: s.x / dpr, y: s.y / dpr };
};

if (stage) {
  stage.load(game);
  stage.onCine = (on) => document.body.classList.toggle('cine', on);
  let choice: string | null = null;
  try {
    choice = localStorage.getItem(CAMERA_KEY);
  } catch {
    /* pas de stockage */
  }
  // Par défaut oui, sauf si l'appareil demande de limiter les mouvements.
  stage.cinematic = choice === null ? !matchMedia('(prefers-reduced-motion: reduce)').matches : choice === '1';
  requestAnimationFrame(loop);
}
(window as unknown as { refluxBusy: () => boolean }).refluxBusy = () => stage?.busy ?? false;

resize();
refresh();
let introSeen = false;
try {
  introSeen = localStorage.getItem(INTRO_KEY) === '1';
} catch {
  /* pas de stockage */
}
if (forcedSeed) startMatch(params.has('solo') ? 'solo' : 'versus', true);
else if (params.has('tuto')) startTutorial();
else if (!introSeen) {
  // Premier lancement : les écrans d'explication, puis la carte guidée.
  try {
    localStorage.setItem(INTRO_KEY, '1');
  } catch {
    /* pas de stockage */
  }
  showIntro($('intro'), (practice) => (practice ? startTutorial() : showMenu()), scene);
} else showMenu();
