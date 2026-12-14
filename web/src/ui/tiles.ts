import { Terrain } from '../engine/rules.js';
import { image } from './assets.js';

/**
 * Tuiles de terrain, style anime : aplats vifs, contour doux, coins arrondis.
 * Chaque terrain existe en 3 variantes, choisies de façon stable selon la case.
 * Une tuile est une image (`img/tiles/<nom>_<1..3>.png`) découpée dans un hexagone
 * arrondi ; sans image, une version dessinée la remplace.
 */

/** Nom des visuels : un terrain sous l'eau de marée devient un « haut-fond ». */
export type TileArt = 'plaine' | 'marais' | 'recif' | 'crete' | 'mer' | 'hautfond';

export const TILE_ARTS: TileArt[] = ['plaine', 'marais', 'recif', 'crete', 'mer', 'hautfond'];
export const VARIANTS = 3;

/** Rayon visible d'une tuile (1 = rayon de la grille) : l'écart forme le joint. */
export const TILE_RADIUS = 0.955;
/** Rayon des coins arrondis, en unités de grille. */
const CORNER = 0.17;
/** Couleur des joints entre tuiles. */
export const GROUT = '#24303f';

export function tileArt(t: Terrain, water: boolean): TileArt {
  if (!water) return t === 'mer' ? 'mer' : t;
  return t === 'mer' ? 'mer' : 'hautfond';
}

/** Variante stable d'une case (0, 1 ou 2), répartie sans motif visible. */
export function variantOf(q: number, r: number): number {
  let h = Math.imul(q, 374761393) ^ Math.imul(r, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) % VARIANTS;
}

/** Hexagone (pointe en haut) aux coins arrondis. */
export function roundedHex(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, corner = CORNER): void {
  const pts: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    pts.push([x + R * Math.cos(a), y + R * Math.sin(a)]);
  }
  ctx.beginPath();
  const mid = (i: number) => {
    const a = pts[i];
    const b = pts[(i + 1) % 6];
    return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  };
  const m0 = mid(5);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 0; i < 6; i++) {
    const p = pts[i];
    const m = mid(i);
    ctx.arcTo(p[0], p[1], m[0], m[1], corner);
  }
  ctx.closePath();
}

/** Dessine la tuile d'une case centrée en (x, y). */
export function drawTerrain(ctx: CanvasRenderingContext2D, art: TileArt, variant: number, x: number, y: number): void {
  const R = TILE_RADIUS;
  const img = image(`tiles/${art}_${variant + 1}.png`);
  ctx.save();
  roundedHex(ctx, x, y, R);
  ctx.clip();
  if (img) {
    // L'image carrée couvre tout l'hexagone ; le découpage donne des bords nets.
    const s = R * 2.02;
    ctx.drawImage(img, x - s / 2, y - s / 2, s, s);
  } else {
    PAINTERS[art](ctx, x, y, variant);
  }
  ctx.restore();
  bevel(ctx, x, y, R);
}

/** Liseré clair en haut, ombre en bas : la tuile se lit comme une pièce posée. */
function bevel(ctx: CanvasRenderingContext2D, x: number, y: number, R: number): void {
  const g = ctx.createLinearGradient(x, y - R, x, y + R);
  g.addColorStop(0, 'rgba(255,255,255,.55)');
  g.addColorStop(0.45, 'rgba(255,255,255,0)');
  g.addColorStop(0.6, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,.35)');
  roundedHex(ctx, x, y, R - 0.035, CORNER - 0.02);
  ctx.lineWidth = 0.07;
  ctx.strokeStyle = g;
  ctx.stroke();
}

// ---------------------------------------------------------------- Versions dessinées (repli)

type Painter = (ctx: CanvasRenderingContext2D, x: number, y: number, v: number) => void;

function rnd(seed: number, i: number): number {
  const s = Math.sin(seed * 91.17 + i * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

function fillAll(ctx: CanvasRenderingContext2D, x: number, y: number, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(x - 1.1, y - 1.1, 2.2, 2.2);
}

function blob(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

const PAINTERS: Record<TileArt, Painter> = {
  plaine(ctx, x, y, v) {
    fillAll(ctx, x, y, ['#7fd052', '#88d65b', '#76c84a'][v]);
    // Taches d'herbe plus claire
    for (let i = 0; i < 3; i++) blob(ctx, x + (rnd(v, i) - 0.5) * 1.1, y + (rnd(v, i + 7) - 0.5) * 1.1, 0.3, 0.18, 'rgba(255,255,255,.12)');
    if (v === 0) {
      // Touffes d'herbe
      ctx.strokeStyle = '#4d9a2f';
      ctx.lineWidth = 0.05;
      for (let i = 0; i < 5; i++) {
        const cx = x + (rnd(11, i) - 0.5) * 1.1;
        const cy = y + (rnd(12, i) - 0.5) * 1.0;
        ctx.beginPath();
        ctx.moveTo(cx - 0.07, cy + 0.06);
        ctx.lineTo(cx - 0.1, cy - 0.07);
        ctx.moveTo(cx, cy + 0.06);
        ctx.lineTo(cx, cy - 0.1);
        ctx.moveTo(cx + 0.07, cy + 0.06);
        ctx.lineTo(cx + 0.1, cy - 0.07);
        ctx.stroke();
      }
    } else if (v === 1) {
      // Fleurs
      for (let i = 0; i < 7; i++) {
        const cx = x + (rnd(21, i) - 0.5) * 1.2;
        const cy = y + (rnd(22, i) - 0.5) * 1.1;
        blob(ctx, cx, cy, 0.06, 0.06, i % 2 ? '#fff6c2' : '#ffd23f');
      }
    } else {
      // Buissons ronds
      for (let i = 0; i < 2; i++) {
        const cx = x + (i ? 0.3 : -0.25);
        const cy = y + (i ? 0.2 : -0.25);
        blob(ctx, cx, cy + 0.06, 0.22, 0.12, 'rgba(0,0,0,.18)');
        blob(ctx, cx, cy, 0.2, 0.17, '#3f9a3a');
        blob(ctx, cx - 0.06, cy - 0.05, 0.08, 0.06, '#7bd36a');
      }
    }
  },
  marais(ctx, x, y, v) {
    fillAll(ctx, x, y, ['#6aa76a', '#73ad6c', '#64a166'][v]);
    const pools = [[[-0.25, -0.15, 0.35, 0.2], [0.3, 0.35, 0.25, 0.14]], [[0.1, 0, 0.45, 0.25]], [[-0.3, 0.3, 0.28, 0.16], [0.25, -0.3, 0.3, 0.16], [0.35, 0.25, 0.15, 0.09]]][v];
    for (const [dx, dy, rx, ry] of pools) {
      blob(ctx, x + dx, y + dy, rx, ry, '#3f8f9c');
      blob(ctx, x + dx - rx * 0.25, y + dy - ry * 0.3, rx * 0.4, ry * 0.25, 'rgba(255,255,255,.35)');
    }
    // Roseaux
    ctx.strokeStyle = '#2f6b33';
    ctx.lineWidth = 0.045;
    for (let i = 0; i < 6; i++) {
      const cx = x + (rnd(31 + v, i) - 0.5) * 1.2;
      const cy = y + (rnd(41 + v, i) - 0.5) * 1.1;
      ctx.beginPath();
      ctx.moveTo(cx, cy + 0.12);
      ctx.lineTo(cx + 0.03, cy - 0.12);
      ctx.stroke();
      blob(ctx, cx + 0.03, cy - 0.13, 0.025, 0.06, '#8a5a2b');
    }
  },
  recif(ctx, x, y, v) {
    fillAll(ctx, x, y, ['#f2d690', '#f5dc9c', '#eed08a'][v]);
    // Rides de sable
    ctx.strokeStyle = 'rgba(180,140,70,.45)';
    ctx.lineWidth = 0.035;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(x - 0.7, y + i * 0.35 + 0.05 * v);
      ctx.quadraticCurveTo(x, y + i * 0.35 - 0.12, x + 0.7, y + i * 0.35 + 0.05);
      ctx.stroke();
    }
    // Rochers et coraux
    for (let i = 0; i < 4 + v; i++) {
      const cx = x + (rnd(51 + v, i) - 0.5) * 1.1;
      const cy = y + (rnd(61 + v, i) - 0.5) * 1.0;
      if (i % 3 === 2) {
        blob(ctx, cx, cy, 0.12, 0.09, '#f27d72');
        blob(ctx, cx - 0.03, cy - 0.03, 0.05, 0.03, '#ffc0b8');
      } else {
        blob(ctx, cx, cy + 0.04, 0.14, 0.07, 'rgba(0,0,0,.15)');
        blob(ctx, cx, cy, 0.13, 0.1, '#9c9a94');
        blob(ctx, cx - 0.04, cy - 0.04, 0.06, 0.04, '#d6d3cc');
      }
    }
  },
  crete(ctx, x, y, v) {
    fillAll(ctx, x, y, ['#c89a63', '#c2925a', '#cfa36d'][v]);
    const peaks = [[[-0.28, 0.25, 0.42], [0.3, 0.2, 0.36]], [[0, 0.25, 0.55]], [[-0.35, 0.3, 0.32], [0.05, 0.15, 0.48], [0.4, 0.35, 0.28]]][v];
    for (const [dx, dy, s] of peaks) {
      const cx = x + dx;
      const by = y + dy;
      // Ombre portée, face sombre, face éclairée, neige
      blob(ctx, cx + 0.05, by + 0.04, s * 0.9, s * 0.22, 'rgba(0,0,0,.2)');
      ctx.beginPath();
      ctx.moveTo(cx - s, by);
      ctx.lineTo(cx, by - s * 1.3);
      ctx.lineTo(cx + s, by);
      ctx.closePath();
      ctx.fillStyle = '#9a6b3f';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - s, by);
      ctx.lineTo(cx, by - s * 1.3);
      ctx.lineTo(cx + s * 0.1, by);
      ctx.closePath();
      ctx.fillStyle = '#e2b884';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.3, by - s * 0.9);
      ctx.lineTo(cx, by - s * 1.3);
      ctx.lineTo(cx + s * 0.3, by - s * 0.9);
      ctx.lineTo(cx + s * 0.1, by - s * 0.98);
      ctx.lineTo(cx - s * 0.1, by - s * 0.88);
      ctx.closePath();
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }
  },
  mer(ctx, x, y, v) {
    fillAll(ctx, x, y, ['#2f86d6', '#2b80d0', '#3390dd'][v]);
    waves(ctx, x, y, v, 'rgba(160,220,255,.75)');
  },
  hautfond(ctx, x, y, v) {
    fillAll(ctx, x, y, ['#4cc0e0', '#52c6e4', '#47b9db'][v]);
    // Fond sableux visible sous l'eau
    for (let i = 0; i < 3; i++) blob(ctx, x + (rnd(71 + v, i) - 0.5) * 1.0, y + (rnd(81 + v, i) - 0.5) * 0.9, 0.28, 0.16, 'rgba(242,214,144,.35)');
    waves(ctx, x, y, v + 3, 'rgba(255,255,255,.8)');
  },
};

function waves(ctx: CanvasRenderingContext2D, x: number, y: number, v: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.055;
  for (let i = 0; i < 3; i++) {
    const cx = x + (rnd(91 + v, i) - 0.5) * 0.9;
    const cy = y + (i - 1) * 0.42 + (rnd(95 + v, i) - 0.5) * 0.1;
    ctx.beginPath();
    ctx.moveTo(cx - 0.25, cy);
    ctx.quadraticCurveTo(cx - 0.12, cy - 0.1, cx, cy);
    ctx.quadraticCurveTo(cx + 0.12, cy + 0.1, cx + 0.25, cy);
    ctx.stroke();
  }
}
