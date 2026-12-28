import { Terrain, UNITS, UnitKind } from '../engine/rules.js';
import { Scene3D } from '../gl/scene3d.js';
import { PLAYER_COLOR, drawBaseIcon, drawDepositIcon, drawTile, drawUnitIcon } from './render.js';
import { drawVignette } from './vignette.js';

/**
 * Écrans d'explication avant la première partie : le but, la marée,
 * les unités, le déroulé d'un tour, la victoire. Chaque écran a sa vignette encrée.
 */

/** Une case de vignette : son terrain et ce qui s'y trouve. */
export interface VignetteTile {
  x: number;
  t: Terrain;
  water?: boolean;
  seed: number;
  unit?: [UnitKind, 0 | 1];
  base?: 0 | 1;
  deposit?: number;
}

interface Slide {
  title: string;
  text: string;
  /** Cases alignées, en unités « rayon d'hexagone », centrées sur (0, 0). */
  tiles: VignetteTile[];
  /** Annotations par-dessus : légendes, flèches. */
  note?: (ctx: CanvasRenderingContext2D) => void;
  /** Largeur et hauteur de la vignette, en rayons d'hexagone. */
  w: number;
  h: number;
}

const S3 = Math.sqrt(3);

const SLIDES: Slide[] = [
  {
    title: 'Ruée sur une planète à marées',
    text: 'Deux équipes de prospection, vermillon et ocre, se disputent les gisements de minerai. Vous avez 20 tours pour en extraire le plus possible et le rapporter à votre base avant qu’elle ne décolle.',
    w: 9, h: 3.4,
    tiles: [
      { x: -3 * S3 / 2 - 0.4, t: 'plaine', seed: 3, base: 0 },
      { x: -S3 / 2, t: 'plaine', seed: 5, unit: ['foreuse', 0] },
      { x: S3 / 2, t: 'plaine', seed: 7, deposit: 4 },
      { x: 3 * S3 / 2 + 0.4, t: 'mer', water: true, seed: 9 },
    ],
  },
  {
    title: 'La marée redessine la carte',
    text: 'La marée suit un cycle de 4 tours : basse, montante, haute, descendante. La mer ne bouge jamais ; les récifs ne sont à sec qu’à marée basse ; les marais sont noyés à marée haute. Les cases en pointillé changent au tour suivant.',
    w: 9, h: 3.4,
    tiles: [
      { x: -3 * S3 / 2 - 0.3, t: 'recif', seed: 2 },
      { x: -S3 / 2 - 0.1, t: 'recif', water: true, seed: 2 },
      { x: S3 / 2 + 0.1, t: 'marais', seed: 6 },
      { x: 3 * S3 / 2 + 0.3, t: 'marais', water: true, seed: 6 },
    ],
    note(ctx) {
      label(ctx, 'récif à sec', -3 * S3 / 2 - 0.3, 1.5);
      label(ctx, 'récif noyé', -S3 / 2 - 0.1, 1.5);
      label(ctx, 'marais à sec', S3 / 2 + 0.1, 1.5);
      label(ctx, 'marais noyé', 3 * S3 / 2 + 0.3, 1.5);
    },
  },
  {
    title: 'Pris par la mer',
    text: 'Une unité terrestre recouverte par la marée est noyée ; un navire posé à sec est échoué. Rien n’est détruit, mais l’unité reste bloquée sans riposter jusqu’à ce que la marée la libère. Anticipez !',
    w: 6, h: 3.4,
    tiles: [
      { x: -S3 / 2 - 0.3, t: 'marais', water: true, seed: 4, unit: ['rodeur', 0] },
      { x: S3 / 2 + 0.3, t: 'recif', seed: 6, unit: ['barge', 1] },
    ],
    note(ctx) {
      strike(ctx, -S3 / 2 - 0.3, 0);
      strike(ctx, S3 / 2 + 0.3, 0);
      label(ctx, 'noyée', -S3 / 2 - 0.3, 1.5);
      label(ctx, 'échouée', S3 / 2 + 0.3, 1.5);
    },
  },
  {
    title: 'Cinq unités, un rôle chacune',
    text: (['foreuse', 'rodeur', 'mortier', 'barge', 'vedette'] as UnitKind[])
      .map((k) => `<b>${UNITS[k].label}</b> (${UNITS[k].cost} minerais) : ${UNITS[k].role}`)
      .join('<br>'),
    w: 11, h: 2.8,
    tiles: (['foreuse', 'rodeur', 'mortier', 'barge', 'vedette'] as UnitKind[]).map((k, i): VignetteTile => {
      const sea = UNITS[k].medium === 'eau';
      return { x: (i - 2) * 2.1, t: sea ? 'mer' : 'plaine', water: sea, seed: i + 1, unit: [k, 0] };
    }),
  },
  {
    title: 'Un tour de jeu',
    text: 'Chaque unité se déplace une fois, puis agit une fois : extraire, déposer, attaquer, embarquer ou débarquer. Votre base rapporte 1 minerai par tour et produit au plus une unité par tour. Le minerai sert à produire… ou à marquer des points.',
    w: 6, h: 3.4,
    tiles: [
      { x: -S3 / 2 - 0.3, t: 'plaine', seed: 2, unit: ['foreuse', 0] },
      { x: S3 / 2 + 0.3, t: 'plaine', seed: 3, deposit: 3 },
    ],
    note: (ctx) => arrow(ctx, -0.35, 0, 0.5, 0),
  },
  {
    title: 'Deux façons de gagner',
    text: 'Au tour 20, les bases décollent : le score vaut le minerai en stock plus 1 point par unité à 2 cases ou moins de sa base. Ou bien, victoire immédiate : terminez votre tour avec une unité de combat sur la base adverse. Le combat n’a aucun hasard : les dégâts sont annoncés avant de confirmer.',
    w: 6, h: 3.4,
    tiles: [
      { x: -S3 / 2 - 0.3, t: 'plaine', seed: 2, unit: ['rodeur', 0] },
      { x: S3 / 2 + 0.3, t: 'plaine', seed: 3, base: 1 },
    ],
    note: (ctx) => arrow(ctx, -0.35, 0, 0.5, 0),
  },
];

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.fillStyle = '#fff';
  ctx.font = '0.36px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function strike(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = '#111';
  ctx.fillRect(-0.6, -0.07, 1.2, 0.14);
  ctx.restore();
}

function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - 0.2, y1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - 0.3, y1 - 0.2);
  ctx.lineTo(x1 - 0.3, y1 + 0.2);
  ctx.closePath();
  ctx.fill();
}

/** Vignette sans WebGL : les cases du rendu 2D. */
function draw2D(ctx: CanvasRenderingContext2D, tiles: VignetteTile[]): void {
  for (const c of tiles) {
    drawTile(ctx, c.t, c.water ?? false, c.x, 0, c.seed);
    if (c.base !== undefined) drawBaseIcon(ctx, c.base, c.x, 0);
    if (c.deposit) drawDepositIcon(ctx, c.x, 0, c.deposit);
    if (c.unit) drawUnitIcon(ctx, c.unit[0], c.unit[1], c.x, 0);
  }
}

/** Affiche les écrans ; `onDone(true)` si le joueur choisit d'enchaîner sur la carte guidée. */
export function showIntro(root: HTMLElement, onDone: (practice: boolean) => void, scene: Scene3D | null): void {
  let i = 0;
  root.hidden = false;
  const render = () => {
    const s = SLIDES[i];
    const last = i === SLIDES.length - 1;
    root.innerHTML =
      '<div class="panel intro">' +
      `<p class="count">${i + 1} / ${SLIDES.length}</p>` +
      '<canvas class="vignette"></canvas>' +
      `<h1 style="--c:${PLAYER_COLOR[0]}">${s.title}</h1>` +
      `<p class="text">${s.text}</p>` +
      '<div class="row center">' +
      (i > 0 ? '<button data-k="prev">Précédent</button>' : '<button data-k="skip">Passer</button>') +
      (last ? '<button data-k="play" class="inv">Essayer sur une petite carte</button>' : '<button data-k="next" class="inv">Suivant</button>') +
      '</div></div>';
    const cv = root.querySelector('canvas')!;
    const dpr = window.devicePixelRatio || 1;
    const cssH = Math.min(150, window.innerHeight * 0.22);
    const scale = cssH / s.h;
    cv.style.height = cssH + 'px';
    cv.style.width = s.w * scale + 'px';
    cv.width = Math.round(s.w * scale * dpr);
    cv.height = Math.round(cssH * dpr);
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, cv.width / 2, cv.height / 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    if (scene) drawVignette(scene, ctx, s.tiles, s.h);
    else draw2D(ctx, s.tiles);
    s.note?.(ctx);
  };
  root.onclick = (e) => {
    const k = (e.target as HTMLElement).dataset?.k;
    if (k === 'prev') i--;
    else if (k === 'next') i++;
    else if (k === 'skip' || k === 'play') {
      root.hidden = true;
      root.onclick = null;
      onDone(k === 'play');
      return;
    } else return;
    render();
  };
  render();
}
