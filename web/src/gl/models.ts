import { Rng } from '../engine/rng.js';
import { Terrain, UnitKind } from '../engine/rules.js';
import { Builder, Paint, STRIDE, chain, circle, hexRing, rotX, rotY, rotZ, team, translate } from './builder.js';
import { Mat4, Vec3, identity, mul } from './mat.js';

/**
 * Modèles 3D du jeu, dans l'esprit des visuels dessinés : volumes ronds, aplats vifs.
 * Repère d'un véhicule : l'avant vers +x, le haut vers +y, posé au sol en (0, 0, 0).
 * Repère d'une tuile : (0, 0, 0) au centre de la face supérieure.
 */

const METAL = '#4a4e5c';
const DARK = '#2b2d38';
const STEEL = '#b9bfcc';
const GLASS = '#8fdcff';
const WHITE = '#f7f4ea';
const LAMP = '#fff3a8';

// ---------------------------------------------------------------- Relief

/** Rayon visible d'une tuile (1 = rayon de la grille) : l'écart forme le joint. */
export const TILE_R = 0.955;
export const TILE_CORNER = 0.17;

/** Hauteur de la face supérieure de chaque terrain. */
export const TOP: Record<Terrain, number> = { mer: -0.8, recif: -0.3, marais: -0.1, plaine: 0.1, crete: 0.34 };
/** Hauteur de la mer selon le niveau de marée (0 basse, 1 moyenne, 2 haute). */
export const SEA = [-0.42, -0.19, 0.03];
/** Hauteur de la plateforme d'une base au-dessus de sa tuile. */
export const BASE_H = 0.15;
/** Bas des tuiles : le plateau flotte au-dessus de ce niveau. */
export const FLOOR = -1.15;

const LAND: Record<Terrain, { top: string; rim: string; side: string }> = {
  plaine: { top: '#7ed348', rim: '#a4ea6c', side: '#a8713f' },
  marais: { top: '#62ab62', rim: '#86c982', side: '#6d5b45' },
  recif: { top: '#fbd57c', rim: '#ffe8a8', side: '#d29a4c' },
  crete: { top: '#d99a55', rim: '#efbb7c', side: '#8f5c36' },
  mer: { top: '#2a7fb8', rim: '#2a7fb8', side: '#1b4f86' },
};

function slabTile(b: Builder, t: Terrain): void {
  const c = LAND[t];
  const foot = FLOOR - TOP[t];
  b.paint(c.side).rings([hexRing(TILE_R, TILE_CORNER, foot), hexRing(TILE_R, TILE_CORNER, -0.1)], false, false);
  // Bande supérieure de la couleur du sol, puis chanfrein clair : la tuile se lit comme une pièce posée.
  b.paint(c.top).rings([hexRing(TILE_R, TILE_CORNER, -0.1), hexRing(TILE_R, TILE_CORNER, -0.035)], false, false);
  b.paint(c.rim).rings([hexRing(TILE_R, TILE_CORNER, -0.035), hexRing(TILE_R - 0.045, TILE_CORNER - 0.03, 0)], false, false);
  b.paint(c.top).face(...hexRing(TILE_R - 0.045, TILE_CORNER - 0.03, 0));
}

/** Tache plate et irrégulière, posée juste au-dessus du sol. */
function patch(b: Builder, x: number, z: number, rx: number, rz: number, y: number, seed: number): void {
  const pts = circle(1, y, 14).map(([cx, , cz], i): Vec3 => {
    const k = 1 + 0.14 * Math.sin(i * 1.8 + seed) + 0.07 * Math.sin(i * 3.1 + seed * 2);
    return [x + cx * rx * k, y, z + cz * rz * k];
  });
  b.face(...pts);
}

function tuft(b: Builder, x: number, z: number, s: number, rng: Rng, color = '#3f9e2c'): void {
  b.bare(() => blades(b, x, z, s * 1.15, rng, color));
}

function blades(b: Builder, x: number, z: number, s: number, rng: Rng, color: string): void {
  const n = 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const out = i === 0 ? 0 : 0.1 * s;
    b.paint(i % 2 ? color : '#5dc23c');
    b.rod([x + Math.cos(a) * 0.02, -0.01, z + Math.sin(a) * 0.02], [x + Math.cos(a) * out, 0.2 * s * rng.range(0.8, 1.2), z + Math.sin(a) * out], 0.04 * s, 0.001, 3);
  }
}

function flower(b: Builder, x: number, z: number, color: string): void {
  b.bare(() => petals(b, x, z, color));
}

function petals(b: Builder, x: number, z: number, color: string): void {
  b.paint('#3f9e2c').rod([x, 0, z], [x, 0.09, z], 0.012, 0.012, 3);
  b.paint(color);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    b.ball([x + Math.cos(a) * 0.055, 0.1, z + Math.sin(a) * 0.055], 0.042, { detail: 0, squash: 0.6 });
  }
  b.paint('#ffd23f').ball([x, 0.115, z], 0.028, { detail: 0 });
}

function rock(b: Builder, x: number, z: number, s: number, seed: number, color = '#a9a6a8'): void {
  b.paint(color).ball([x, s * 0.25, z], s, { detail: 1, squash: 0.7, jitter: 0.13, seed });
}

function bush(b: Builder, x: number, z: number, s: number): void {
  b.paint('#2f9a35').ball([x, s * 0.5, z], s, { squash: 0.85 });
  b.paint('#3fb23f').ball([x - s * 0.55, s * 0.4, z + s * 0.35], s * 0.62, { squash: 0.85 });
  b.paint('#58cc4c').ball([x - s * 0.1, s * 0.95, z + s * 0.1], s * 0.62, { squash: 0.8 });
}

function tree(b: Builder, x: number, z: number, s: number): void {
  b.paint('#8a5a34').rod([x, -0.02, z], [x, s * 0.9, z], s * 0.2, s * 0.14, 6);
  b.at([x, s * 0.7, z], () => bush(b, 0, 0, s * 0.8));
}

function reeds(b: Builder, x: number, z: number, rng: Rng): void {
  for (let i = 0; i < 3; i++) {
    const px = x + rng.range(-0.07, 0.07);
    const pz = z + rng.range(-0.07, 0.07);
    const h = rng.range(0.3, 0.44);
    b.paint('#3c8a3a').rod([px, 0, pz], [px + 0.02, h, pz], 0.014, 0.01, 3);
    b.paint('#9a5527').cyl([px + 0.02, h - 0.03, pz], 0.032, 0.12, 6);
  }
  tuft(b, x + 0.05, z + 0.06, 0.9, rng);
}

function coral(b: Builder, x: number, z: number, s: number, rng: Rng, color = '#ff6f8b'): void {
  b.paint(color);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng.range(-0.3, 0.3);
    const m: Vec3 = [x + Math.cos(a) * 0.08 * s, 0.14 * s, z + Math.sin(a) * 0.08 * s];
    b.rod([x, 0, z], m, 0.035 * s, 0.03 * s, 5);
    for (const d of [-0.5, 0.5]) {
      b.rod(m, [m[0] + Math.cos(a + d) * 0.09 * s, rng.range(0.24, 0.34) * s, m[2] + Math.sin(a + d) * 0.09 * s], 0.028 * s, 0.02 * s, 5);
    }
  }
}

function starfish(b: Builder, x: number, z: number, s: number): void {
  b.paint('#ff8a3c');
  const pts: Vec3[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -(i / 10) * Math.PI * 2;
    const r = i % 2 ? s * 0.42 : s;
    pts.push([x + Math.cos(a) * r, 0, z + Math.sin(a) * r]);
  }
  for (let i = 0; i < 10; i++) b.face(pts[i], pts[(i + 1) % 10], [x, s * 0.35, z]);
}

/** Pic rocheux à pans coupés, avec éventuellement une calotte de neige. */
function peak(b: Builder, x: number, z: number, r: number, h: number, seed: number, snow: boolean): void {
  const seg = 7;
  const lvl = (k: number, y: number): Vec3[] =>
    circle(1, y, seg).map(([cx, , cz], i): Vec3 => {
      const j = 1 + 0.2 * Math.sin(i * 2.4 + seed) + 0.1 * Math.sin(i * 5 + seed * 3 + y * 7);
      return [x + cx * r * k * j, y, z + cz * r * k * j];
    });
  b.paint('#a86b3c').rings([lvl(1, -0.02), lvl(0.74, h * 0.34)], false, false);
  b.paint('#c98a50').rings([lvl(0.74, h * 0.34), lvl(0.4, h * 0.68)], false, false);
  b.paint(snow ? '#ffffff' : '#e8b27a').rings([lvl(0.4, h * 0.68), lvl(0.09, h)], false, true);
}

/** Trois variantes par terrain ; le décor laisse le centre libre pour les unités. */
const DECOR: Record<Terrain, ((b: Builder, rng: Rng) => void)[]> = {
  plaine: [
    (b, rng) => {
      b.paint('#92e058');
      patch(b, -0.15, 0.1, 0.45, 0.3, 0.004, 1);
      for (const [x, z] of [[-0.6, -0.2], [0.1, -0.68], [0.55, 0.42], [-0.35, 0.62]]) tuft(b, x, z, 1, rng);
      flower(b, 0.55, -0.35, '#ff8fb8');
      flower(b, -0.62, 0.22, '#ffffff');
      flower(b, 0.12, 0.7, '#ff8fb8');
    },
    (b, rng) => {
      b.paint('#6cc23a');
      patch(b, 0.1, 0.05, 0.5, 0.34, 0.004, 2);
      tree(b, -0.42, -0.55, 0.22);
      bush(b, 0.6, -0.3, 0.13);
      bush(b, -0.66, 0.2, 0.1);
      tuft(b, 0.42, 0.55, 1, rng);
      tuft(b, 0.08, -0.7, 0.9, rng);
    },
    (b, rng) => {
      b.paint('#92e058');
      patch(b, 0.2, -0.1, 0.4, 0.42, 0.004, 3);
      rock(b, 0.58, -0.32, 0.15, 4);
      rock(b, 0.7, -0.1, 0.08, 5);
      rock(b, -0.55, 0.42, 0.1, 6);
      tuft(b, -0.55, -0.35, 1.1, rng);
      tuft(b, 0.25, 0.68, 0.9, rng);
    },
    // Sous une base : terrain nu.
    () => {},
  ],
  marais: [
    (b, rng) => {
      puddle(b, 0.32, -0.38, 0.33, 0.2, 1);
      puddle(b, -0.34, 0.4, 0.34, 0.2, 2);
      reeds(b, -0.45, -0.42, rng);
      reeds(b, 0.52, 0.36, rng);
      tuft(b, 0, 0.72, 0.8, rng);
    },
    (b, rng) => {
      puddle(b, 0, 0.02, 0.58, 0.42, 3);
      lily(b, 0.5, 0.05);
      lily(b, -0.44, 0.2);
      reeds(b, -0.42, -0.5, rng);
      reeds(b, 0.45, -0.48, rng);
      tuft(b, -0.1, 0.66, 1, rng);
    },
    (b, rng) => {
      puddle(b, -0.42, -0.32, 0.26, 0.18, 4);
      puddle(b, 0.4, 0.42, 0.28, 0.18, 5);
      puddle(b, 0.45, -0.38, 0.2, 0.13, 6);
      reeds(b, 0.02, -0.66, rng);
      reeds(b, -0.52, 0.4, rng);
      b.paint('#7b5b43').rod([0.66, -0.02, 0.05], [0.7, 0.34, 0.02], 0.05, 0.03, 6).rod([0.69, 0.2, 0.03], [0.55, 0.4, 0.05], 0.03, 0.012, 5);
    },
  ],
  recif: [
    (b, rng) => {
      ripples(b);
      coral(b, -0.52, 0.32, 1.15, rng);
      rock(b, 0.42, -0.5, 0.18, 7, '#8d90a3');
      rock(b, 0.62, -0.34, 0.09, 8, '#8d90a3');
      rock(b, 0.48, 0.5, 0.1, 9, '#8d90a3');
    },
    (b) => {
      ripples(b);
      starfish(b, 0.5, 0.36, 0.17);
      rock(b, -0.5, -0.42, 0.13, 10, '#8d90a3');
      b.at([-0.5, 0.05, 0.42], () => b.paint('#ffb8a8').lathe([[-0.1, 0.02], [0, 0.09], [0.06, 0.06], [0.14, 0.004]], 8, 'x'));
    },
    (b, rng) => {
      ripples(b);
      coral(b, -0.48, -0.44, 1.2, rng);
      coral(b, 0.58, 0.3, 0.95, rng, '#ff9a5c');
      b.paint('#5fd0dc');
      patch(b, 0.42, -0.42, 0.18, 0.14, 0.008, 2);
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        rock(b, 0.42 + Math.cos(a) * 0.22, -0.42 + Math.sin(a) * 0.17, 0.065, i, '#a58f72');
      }
    },
  ],
  crete: [
    (b, rng) => {
      peak(b, -0.36, -0.42, 0.42, 0.78, 1, false);
      peak(b, 0.36, -0.5, 0.34, 0.56, 2, false);
      rock(b, 0.7, 0.05, 0.1, 11, '#b98556');
      tuft(b, -0.6, 0.35, 0.8, rng);
    },
    (b) => {
      peak(b, 0.02, -0.46, 0.5, 1, 3, true);
      peak(b, 0.55, -0.3, 0.22, 0.4, 4, false);
      rock(b, -0.62, -0.02, 0.12, 12, '#b98556');
      rock(b, 0.3, 0.66, 0.08, 13, '#b98556');
    },
    (b, rng) => {
      peak(b, -0.54, -0.22, 0.27, 0.46, 5, false);
      peak(b, -0.08, -0.56, 0.36, 0.72, 6, true);
      peak(b, 0.46, -0.4, 0.33, 0.6, 7, false);
      tuft(b, 0.6, 0.32, 0.8, rng);
      rock(b, -0.5, 0.48, 0.08, 14, '#b98556');
    },
  ],
  // Fonds marins : devinés par transparence sous la surface.
  mer: [
    (b) => {
      rock(b, -0.3, 0.2, 0.26, 15, '#4e9ac4');
      rock(b, 0.2, 0.4, 0.14, 16, '#4e9ac4');
    },
    (b) => {
      b.paint('#3d97c9');
      patch(b, 0.1, -0.1, 0.5, 0.35, 0.02, 4);
    },
    (b, rng) => {
      for (const [x, z] of [[0.3, -0.3], [-0.2, 0.1], [0.1, 0.4]]) tuft(b, x, z, 1.7, rng, '#2f8f96');
    },
  ],
};

function puddle(b: Builder, x: number, z: number, rx: number, rz: number, seed: number): void {
  b.paint('#3f8a52');
  patch(b, x, z, rx * 1.13, rz * 1.16, 0.004, seed);
  b.paint('#23a3a8');
  patch(b, x, z, rx, rz, 0.009, seed);
  b.paint('#8ff0ea');
  patch(b, x - rx * 0.3, z - rz * 0.4, rx * 0.35, rz * 0.16, 0.013, seed);
}

function lily(b: Builder, x: number, z: number): void {
  b.paint('#8ee04a').face(...circle(0.085, 0.02, 8, x, z));
}

function ripples(b: Builder): void {
  b.paint('#efc163');
  for (let i = 0; i < 3; i++) {
    const z = -0.38 + i * 0.36;
    for (let s = 0; s < 6; s++) {
      const x0 = -0.5 + s * 0.17;
      const w = (x: number) => z + Math.sin(x * 7 + i * 2) * 0.05;
      const t = (x: number) => 0.022 * Math.cos((x * Math.PI) / 1.06);
      const x1 = x0 + 0.17;
      b.face([x0, 0.005, w(x0) + t(x0)], [x1, 0.005, w(x1) + t(x1)], [x1, 0.005, w(x1) - t(x1)], [x0, 0.005, w(x0) - t(x0)]);
    }
  }
}

export const variants = (t: Terrain): number => DECOR[t].length;
export const BARE = 3;

export function tileModel(t: Terrain, variant: number): Float32Array {
  const b = new Builder();
  slabTile(b, t);
  DECOR[t][variant](b, new Rng(variant * 97 + 13));
  return b.build();
}

// ---------------------------------------------------------------- Minerai et effets

function crystal(b: Builder, h: number, r: number, light: Paint, dark: Paint): void {
  const base = circle(r * 0.8, 0, 6);
  const mid = circle(r, h * 0.62, 6);
  const tip: Vec3 = [r * 0.2, h, 0];
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    b.paint(i % 2 ? light : dark).face(base[i], base[j], mid[j], mid[i]);
    b.paint(i % 2 ? '#e7b8ff' : light).face(mid[i], mid[j], tip);
  }
}

/** Un cristal de gisement : un grand prisme et deux petits. */
export function crystalModel(): Float32Array {
  const b = new Builder();
  const c = (m: Mat4, h: number, r: number) => b.at(m, () => crystal(b, h, r, '#b14dff', '#7a22d6'));
  c(rotZ(-0.08), 0.42, 0.095);
  c(chain(translate(0.09, 0, 0.05), rotZ(-0.45)), 0.25, 0.06);
  c(chain(translate(-0.08, 0, 0.05), rotZ(0.5)), 0.21, 0.055);
  b.paint('#77718a').ball([0.05, 0.02, 0.1], 0.07, { detail: 0, squash: 0.7 }).ball([-0.08, 0.02, -0.06], 0.075, { detail: 0, squash: 0.7 });
  return b.build();
}

/** Pépite de minerai transportée. */
export function nuggetModel(): Float32Array {
  const b = new Builder();
  b.paint('#b14dff').ball([0, 0.07, 0], 0.095, { detail: 0, jitter: 0.12, seed: 3 });
  b.paint('#e7b8ff').ball([0.03, 0.12, 0.02], 0.045, { detail: 0 });
  return b.build();
}

export function puffModel(): Float32Array {
  const d = new Builder().paint('#ffffff').ball([0, 0, 0], 1, { detail: 2 }).build();
  // Boule lisse : la normale d'éclairage est celle de la sphère, pas celle de la facette.
  for (let i = 0; i < d.length; i += STRIDE) for (let k = 0; k < 3; k++) d[i + 3 + k] = d[i + k];
  return d;
}

export function shardModel(): Float32Array {
  return new Builder().paint('#ffffff').box(0, -0.5, 0, 1, 1, 1, 0.2).build();
}

// ---------------------------------------------------------------- Véhicules

function tracks(b: Builder, len: number, z: number, w: number, r: number): void {
  const h = len / 2 - r;
  const prof: [number, number][] = [];
  for (let i = 0; i <= 5; i++) {
    const a = -Math.PI / 2 + (i / 5) * Math.PI;
    prof.push([h + Math.cos(a) * r, r + Math.sin(a) * r]);
  }
  for (let i = 0; i <= 5; i++) {
    const a = Math.PI / 2 + (i / 5) * Math.PI;
    prof.push([-h + Math.cos(a) * r, r + Math.sin(a) * r]);
  }
  for (const s of [-1, 1]) {
    b.paint(DARK).slab(prof, s * z - w / 2, s * z + w / 2);
    // Patins et galets
    b.paint('#5b5f70');
    for (let i = 0; i < 7; i++) b.box(-h + (i / 6) * 2 * h, 2 * r - 0.004, s * z, 0.05, 0.022, w + 0.02, 0);
    for (let i = 0; i < 4; i++) {
      const x = -h + (i / 3) * 2 * h;
      b.paint(STEEL).cyl([x, r, s > 0 ? z + w / 2 - 0.01 : -z - w / 2 - 0.02], r * 0.52, 0.03, 8, 'z');
    }
  }
}

function drill(): Builder {
  const b = new Builder();
  tracks(b, 0.92, 0.31, 0.17, 0.13);
  b.paint(team(0.8)).box(-0.02, 0.12, 0, 0.84, 0.16, 0.44);
  b.paint(team()).box(0.14, 0.28, 0, 0.44, 0.13, 0.46);
  // Cabine
  b.paint(team()).box(0.1, 0.4, 0, 0.26, 0.17, 0.32, 0.05);
  b.paint(GLASS).box(0.225, 0.43, 0, 0.03, 0.1, 0.24, 0).box(0.1, 0.44, 0, 0.16, 0.08, 0.335, 0);
  b.paint(LAMP).ball([0.36, 0.42, 0.15], 0.035, { detail: 0 }).ball([0.36, 0.42, -0.15], 0.035, { detail: 0 });
  // Benne ouverte
  b.paint(METAL).box(-0.29, 0.27, 0, 0.36, 0.03, 0.46, 0);
  b.paint(team());
  for (const z of [-0.23, 0.23]) b.box(-0.29, 0.28, z, 0.38, 0.17, 0.045, 0.012);
  b.box(-0.47, 0.28, 0, 0.045, 0.17, 0.5, 0.012).box(-0.11, 0.28, 0, 0.045, 0.17, 0.46, 0.012);
  // Échappement
  b.paint(STEEL).cyl([-0.06, 0.4, -0.19], 0.032, 0.26, 7).cyl([-0.06, 0.4, 0.19], 0.032, 0.26, 7);
  // Bras puis foret
  b.piece(1).paint(METAL).box(0.05, -0.08, 0, 0.16, 0.16, 0.3).paint(team()).cyl([0.1, 0, 0], 0.19, 0.08, 12, 'x').paint(DARK).cyl([0.18, 0, 0], 0.165, 0.04, 12, 'x');
  b.piece(2);
  const seg = 12;
  const rows = 9;
  const L = 0.4;
  const ring = (k: number): Vec3[] => circle(1, 0, seg).map(([c, , s], i) => {
    // Filet hélicoïdal : le rayon varie en dents de scie le long de la spirale.
    const f = (((i / seg + k * 3) % 1) + 1) % 1;
    const r = 0.17 * (1 - k * 0.97) * (0.78 + 0.34 * f);
    return [k * L, c * r, s * r];
  });
  // Sans contour : le filet est trop serré pour porter un trait.
  b.bare(() => {
    for (let j = 0; j < rows; j++) {
      const a = ring(j / rows);
      const c = ring((j + 1) / rows);
      for (let i = 0; i < seg; i++) {
        const n = (i + 1) % seg;
        b.paint((i + j * 4) % 12 < 4 ? '#e4e8f0' : STEEL).face(a[i], c[i], c[n], a[n]);
      }
    }
  });
  return b;
}

function rover(): Builder {
  const b = new Builder();
  tracks(b, 1, 0.33, 0.18, 0.14);
  b.paint(team(0.82)).box(0, 0.13, 0, 0.9, 0.16, 0.48);
  b.paint(team()).box(-0.02, 0.28, 0, 0.84, 0.1, 0.56, 0.05);
  b.paint(team(0.8)).box(-0.4, 0.3, 0, 0.12, 0.12, 0.36);
  b.paint(DARK).cyl([-0.47, 0.32, -0.13], 0.035, 0.12, 7).cyl([-0.47, 0.32, 0.13], 0.035, 0.12, 7);
  b.paint(LAMP).ball([0.42, 0.33, 0.2], 0.035, { detail: 0 }).ball([0.42, 0.33, -0.2], 0.035, { detail: 0 });
  // Tourelle ronde
  b.piece(1);
  b.paint(DARK).lathe([[0, 0.24], [0.03, 0.24]], 14);
  b.paint(team()).lathe([[0.03, 0.27], [0.12, 0.27], [0.19, 0.21], [0.23, 0.12]], 14);
  b.paint(team(0.8)).lathe([[0.22, 0.1], [0.26, 0.09]], 10);
  b.paint(GLASS).box(0.17, 0.13, 0.1, 0.09, 0.06, 0.08, 0.01);
  b.paint(METAL).box(0.25, 0.05, 0, 0.1, 0.12, 0.16, 0.02);
  b.paint(DARK).rod([-0.14, 0.18, -0.12], [-0.2, 0.52, -0.14], 0.01, 0.006, 4);
  b.piece(2).paint(STEEL).cyl([0, 0, 0], 0.05, 0.34, 10, 'x').paint(DARK).cyl([0.28, 0, 0], 0.075, 0.1, 10, 'x');
  return b;
}

function mortar(): Builder {
  const b = new Builder();
  tracks(b, 1, 0.33, 0.18, 0.14);
  b.paint(team(0.82)).box(-0.02, 0.13, 0, 0.92, 0.17, 0.48);
  b.paint(team()).box(-0.36, 0.28, 0, 0.2, 0.16, 0.5);
  b.paint(GLASS).box(-0.26, 0.34, 0.14, 0.03, 0.07, 0.14, 0);
  b.paint(STEEL).cyl([-0.46, 0.44, 0], 0.045, 0.1, 7);
  // Béquilles arrière
  b.paint(METAL).rod([-0.44, 0.2, 0.2], [-0.6, 0.02, 0.24], 0.03).rod([-0.44, 0.2, -0.2], [-0.6, 0.02, -0.24], 0.03);
  b.piece(1);
  b.paint(DARK).lathe([[0, 0.27], [0.04, 0.27]], 14);
  b.paint(team()).lathe([[0.04, 0.24], [0.1, 0.22]], 14);
  for (const z of [-0.15, 0.15]) b.box(0, 0.06, z, 0.24, 0.22, 0.06);
  // Gros tube, incliné autour de son axe
  b.piece(2);
  b.paint(team(0.9)).cyl([-0.16, 0, 0], 0.115, 0.16, 12, 'x');
  b.paint(METAL).cyl([-0.02, 0, 0], 0.09, 0.42, 12, 'x');
  b.paint(STEEL).cyl([0.36, 0, 0], 0.09, 0.14, 12, 'x', 0.135);
  b.paint(DARK).cyl([0.485, 0, 0], 0.095, 0.02, 12, 'x');
  return b;
}

/** Longueur du pont de la barge et hauteur à laquelle les véhicules y reposent. */
export const DECK_Y = 0.13;
/** Axe de la rampe avant. */
export const RAMP = { x: 0.62, y: 0.12 };

function barge(): Builder {
  const b = new Builder();
  b.paint(DARK).hull([[-0.78, 0.4, 0.34, -0.12, 0.02], [0.45, 0.4, 0.34, -0.12, 0.02], [0.64, 0.36, 0.3, -0.02, 0.02]]);
  b.paint(team()).hull([[-0.78, 0.42, 0.4, 0.02, 0.12], [0.45, 0.42, 0.4, 0.02, 0.12], [0.64, 0.37, 0.36, 0.02, 0.12]]);
  b.paint('#c79a62').box(0.12, 0.11, 0, 0.98, 0.022, 0.66, 0);
  b.paint('#a87c48');
  for (let i = 0; i < 6; i++) b.box(-0.28 + i * 0.16, 0.131, 0, 0.014, 0.004, 0.66, 0);
  // Bastingages
  b.paint(team());
  for (const s of [-1, 1]) {
    b.box(-0.08, 0.12, s * 0.38, 1.36, 0.13, 0.07, 0.015);
    b.paint(DARK);
    for (const x of [-0.45, 0, 0.4]) b.cyl([x, 0.09, s > 0 ? 0.41 : -0.47], 0.075, 0.06, 9, 'z');
    b.paint(team());
  }
  // Château arrière
  b.box(-0.6, 0.12, 0, 0.3, 0.24, 0.6, 0.03);
  b.paint(WHITE).box(-0.6, 0.36, 0, 0.24, 0.16, 0.42, 0.03);
  b.paint(GLASS).box(-0.475, 0.41, 0, 0.02, 0.08, 0.34, 0);
  b.paint(team(0.85)).box(-0.6, 0.52, 0, 0.3, 0.035, 0.48, 0.01);
  b.paint(STEEL).rod([-0.68, 0.54, 0.1], [-0.68, 0.76, 0.1], 0.012).cyl([-0.68, 0.54, -0.14], 0.04, 0.12, 7);
  // Rampe d'embarquement, à charnière basse
  b.piece(1).paint(METAL).box(0.0, 0, 0, 0.035, 0.34, 0.62, 0);
  b.paint('#f2c62f');
  for (let i = 0; i < 4; i++) b.box(-0.019, 0.05 + i * 0.075, 0, 0.008, 0.026, 0.52, 0);
  return b;
}

function launch(): Builder {
  const b = new Builder();
  b.paint(DARK).hull([[-0.62, 0.24, 0.16, -0.12, 0.03], [0.1, 0.27, 0.14, -0.12, 0.03], [0.5, 0.16, 0.05, -0.06, 0.05], [0.78, 0.012, 0.005, 0.04, 0.08]]);
  b.paint(team()).hull([[-0.62, 0.27, 0.24, 0.03, 0.15], [0.1, 0.3, 0.27, 0.03, 0.16], [0.5, 0.18, 0.16, 0.05, 0.2], [0.8, 0.014, 0.012, 0.08, 0.25]]);
  b.paint(WHITE).hull([[-0.6, 0.21, 0.21, 0.15, 0.155], [0.1, 0.24, 0.24, 0.16, 0.166], [0.45, 0.14, 0.14, 0.19, 0.2]]);
  b.paint(team()).box(-0.22, 0.15, 0, 0.34, 0.15, 0.36, 0.05);
  b.paint(GLASS).box(-0.045, 0.2, 0, 0.03, 0.075, 0.26, 0).box(-0.2, 0.205, 0, 0.2, 0.065, 0.372, 0);
  b.paint(team(0.85)).box(-0.24, 0.3, 0, 0.26, 0.03, 0.3, 0.01);
  b.paint(STEEL).rod([-0.3, 0.32, 0.08], [-0.34, 0.58, 0.08], 0.01, 0.006, 4);
  b.paint(WHITE).ball([-0.22, 0.36, -0.07], 0.05, { squash: 0.7 });
  for (const z of [-0.12, 0.12]) b.paint(DARK).box(-0.68, 0.02, z, 0.14, 0.2, 0.13).paint(STEEL).box(-0.68, 0.2, z, 0.12, 0.04, 0.12);
  b.piece(1).paint(METAL).lathe([[0, 0.13], [0.04, 0.13]], 12).paint(team()).lathe([[0.04, 0.12], [0.11, 0.1], [0.14, 0.05]], 12);
  b.piece(2).paint(STEEL);
  for (const z of [-0.035, 0.035]) b.cyl([0, 0, z], 0.022, 0.28, 7, 'x');
  return b;
}

const VEHICLES: Record<UnitKind, () => Builder> = { foreuse: drill, rodeur: rover, mortier: mortar, barge, vedette: launch };

export function unitModel(kind: UnitKind): Float32Array {
  return VEHICLES[kind]().build();
}

/** Taille affichée : les modèles tiennent dans une case sans toucher les bords. */
export const UNIT_SCALE: Record<UnitKind, number> = { foreuse: 0.92, rodeur: 0.95, mortier: 0.92, barge: 1, vedette: 0.95 };

/** Réglages des pièces mobiles d'un véhicule. */
export interface Pose {
  /** Tourelle, relative à la caisse (radians). */
  turret: number;
  /** Bras de forage : inclinaison vers le bas ; tube du mortier : élévation. */
  arm: number;
  /** Rotation du foret. */
  spin: number;
  /** Recul du canon, de 0 à 1. */
  recoil: number;
  /** Ouverture de la rampe, de 0 (relevée) à 1 (posée). */
  ramp: number;
}

/** Tube du mortier au repos. */
export const MORTAR_REST = 0.55;

export function restPose(kind: UnitKind): Pose {
  return { turret: 0, arm: kind === 'mortier' ? MORTAR_REST : 0, spin: 0, recoil: 0, ramp: 0 };
}

/** Matrices des trois pièces (caisse, pièce 1, pièce 2) dans le repère du véhicule. */
export function pieces(kind: UnitKind, p: Pose): [Mat4, Mat4, Mat4] {
  const I = identity();
  switch (kind) {
    case 'foreuse': {
      const arm = chain(translate(0.3, 0.27, 0), rotZ(-p.arm));
      return [I, arm, chain(arm, translate(0.2, 0, 0), rotX(p.spin))];
    }
    case 'rodeur': {
      const t = chain(translate(-0.04, 0.37, 0), rotY(p.turret));
      return [I, t, chain(t, translate(0.28 - p.recoil * 0.14, 0.11, 0))];
    }
    case 'mortier': {
      const t = chain(translate(0.05, 0.3, 0), rotY(p.turret));
      return [I, t, chain(t, translate(0, 0.22, 0), rotZ(p.arm), translate(-p.recoil * 0.16, 0, 0))];
    }
    case 'vedette': {
      const t = chain(translate(0.27, 0.18, 0), rotY(p.turret));
      return [I, t, chain(t, translate(0.08 - p.recoil * 0.09, 0.07, 0))];
    }
    case 'barge':
      return [I, chain(translate(RAMP.x, RAMP.y, 0), rotZ(-0.12 - p.ramp * 1.75)), I];
  }
}

/** Bouche du canon dans le repère du véhicule. */
export function muzzle(kind: UnitKind, p: Pose): Mat4 {
  const reach = kind === 'rodeur' ? 0.4 : kind === 'mortier' ? 0.52 : 0.3;
  return mul(pieces(kind, p)[2], translate(reach, 0, 0));
}

// ---------------------------------------------------------------- Base

export function baseModel(): Float32Array {
  const b = new Builder();
  b.paint(DARK).rings([hexRing(0.8, 0.1, 0), hexRing(0.88, 0.1, 0.05)], true, false);
  b.paint(METAL).rings([hexRing(0.88, 0.1, 0.05), hexRing(0.88, 0.1, 0.12), hexRing(0.84, 0.09, 0.145)], false, true);
  // Bandes de danger sur le pourtour, à la couleur du camp
  for (let i = 0; i < 6; i++) {
    b.at(rotY((i * Math.PI) / 3), () => {
      b.paint(team());
      for (const z of [-0.22, -0.11, 0, 0.11, 0.22]) b.face([0.6, 0.149, z + 0.05], [0.7, 0.149, z + 0.02], [0.7, 0.149, z - 0.04], [0.6, 0.149, z - 0.01]);
    });
  }
  // Aire de décollage : anneau du camp et croix
  b.paint(team()).lathe([[0.14, 0.54], [0.165, 0.54]], 24);
  b.paint('#5d6272').lathe([[0.15, 0.46], [0.17, 0.46]], 24);
  b.paint(WHITE);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    b.at(chain(rotY(a), translate(0.38, 0.17, 0)), () => b.box(0, 0, 0, 0.03, 0.005, 0.16, 0));
  }
  b.box(0, 0.17, 0, 0.3, 0.005, 0.035, 0).box(0, 0.17, 0, 0.035, 0.005, 0.3, 0);
  // Tours aux six angles ; celles de devant restent basses pour ne rien cacher
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    const x = Math.cos(a) * 0.76;
    const z = Math.sin(a) * 0.76;
    const h = z > 0.2 ? 0.16 : 0.3;
    b.paint(METAL).cyl([x, 0.1, z], 0.1, h, 8);
    b.paint(team()).cyl([x, 0.1 + h, z], 0.11, 0.05, 8);
    if (z < -0.6) {
      // Parabole
      b.paint(STEEL).cyl([x, 0.15 + h, z], 0.02, 0.1, 5);
      b.at(chain(translate(x, 0.3 + h, z), rotX(0.7)), () => b.paint(WHITE).lathe([[0, 0.02], [0.03, 0.09], [0.07, 0.14]], 10).paint(team()).ball([0, 0.1, 0], 0.025, { detail: 0 }));
    } else if (z < 0) b.paint(STEEL).rod([x, 0.15 + h, z], [x, 0.42 + h, z], 0.014).paint('#ff5a4a').ball([x, 0.44 + h, z], 0.03, { detail: 0 });
    else b.paint(LAMP).ball([x, 0.17 + h, z], 0.045, { detail: 0 });
  }
  return b.build();
}

/** Dalle d'eau unitaire : de y = 0 à y = 1, étirée par le rendu. */
export function waterModel(): Float32Array {
  const b = new Builder().paint('#ffffff');
  b.rings([hexRing(TILE_R, TILE_CORNER, 0), hexRing(TILE_R, TILE_CORNER, 1)], false, true);
  return b.build();
}

/** Carré plat pour les marquages au sol et la mer du large. */
export function planeModel(): Float32Array {
  return new Builder().paint('#ffffff').face([-1, 0, 1], [1, 0, 1], [1, 0, -1], [-1, 0, -1]).build();
}

