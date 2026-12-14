import { Hex, distance, hexToPixel, key, neighbors } from '../engine/hex.js';
import { Rng } from '../engine/rng.js';
import { Terrain } from '../engine/rules.js';

/**
 * Génération de carte à partir d'une graine.
 * La carte est symétrique par rotation d'un demi-tour autour de la case (0, 0) :
 * la case (q, r) du joueur 1 correspond à (-q, -r) chez le joueur 2.
 * Les deux camps sont donc strictement à égalité.
 */

/** Demi-hauteur de la carte en rangées (13 rangées au total). */
export const MAP_ROWS = 6;
/** Demi-largeur de la carte en largeurs d'hexagone. */
export const MAP_HALF_WIDTH = 9;

export interface Cell {
  q: number;
  r: number;
  t: Terrain;
}

export interface Deposit {
  q: number;
  r: number;
  amount: number;
}

export interface GeneratedMap {
  cells: Cell[];
  bases: [Hex, Hex];
  deposits: Deposit[];
}

/** Toutes les cases de la carte, en rangées de haut en bas. */
export function mapShape(): Hex[] {
  const out: Hex[] = [];
  for (let r = -MAP_ROWS; r <= MAP_ROWS; r++) {
    for (let q = -MAP_HALF_WIDTH - MAP_ROWS; q <= MAP_HALF_WIDTH + MAP_ROWS; q++) {
      if (Math.abs(q + r / 2) <= MAP_HALF_WIDTH) out.push({ q, r });
    }
  }
  return out;
}

const mirror = (h: Hex): Hex => ({ q: -h.q + 0, r: -h.r + 0 });

/** Bases : à l'ouest pour le joueur 1, à l'est pour le joueur 2. */
const BASE_1: Hex = { q: -8, r: 2 };

/** Part de chaque terrain, du plus bas au plus haut. */
const TERRAIN_SHARE: [Terrain, number][] = [
  ['mer', 0.27],
  ['recif', 0.14],
  ['marais', 0.14],
  ['plaine', 0.35],
  ['crete', 0.1],
];

export function generateMap(seed: number): GeneratedMap {
  const rng = new Rng(seed);
  const shape = mapShape();
  const base1 = BASE_1;
  const base2 = mirror(base1);

  // Relief : quelques bosses et creux aléatoires, rendus symétriques.
  const blobs = Array.from({ length: 9 }, () => ({
    x: rng.range(-MAP_HALF_WIDTH * 1.7, MAP_HALF_WIDTH * 1.7),
    y: rng.range(-MAP_ROWS * 1.5, MAP_ROWS * 1.5),
    s: rng.range(2.5, 5.5),
    a: rng.range(-0.7, 0.7),
  }));
  const p1 = hexToPixel(base1.q, base1.r);
  const raw = (x: number, y: number): number => {
    let h = 0;
    for (const b of blobs) h += b.a * Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (2 * b.s * b.s));
    // Chaque camp démarre sur un plateau de terre ferme…
    h += 1.1 * Math.exp(-((x - p1.x) ** 2 + (y - p1.y) ** 2) / 18);
    // … et une passe d'eau sépare les deux moitiés au centre.
    h -= 0.45 * Math.exp(-(x * x) / 8);
    return h;
  };
  const height = new Map<string, number>();
  for (const h of shape) {
    const p = hexToPixel(h.q, h.r);
    height.set(key(h.q, h.r), (raw(p.x, p.y) + raw(-p.x, -p.y)) / 2);
  }

  // Seuils par quantiles : la proportion de chaque terrain est stable d'une carte à l'autre.
  const sorted = [...height.values()].sort((a, b) => a - b);
  const thresholds: number[] = [];
  let acc = 0;
  for (const [, share] of TERRAIN_SHARE) {
    acc += share;
    thresholds.push(sorted[Math.min(sorted.length - 1, Math.floor(acc * sorted.length))]);
  }
  const terrain = new Map<string, Terrain>();
  for (const h of shape) {
    const v = height.get(key(h.q, h.r))!;
    let i = 0;
    while (i < TERRAIN_SHARE.length - 1 && v >= thresholds[i]) i++;
    terrain.set(key(h.q, h.r), TERRAIN_SHARE[i][0]);
  }

  // Abords des bases : terre ferme praticable.
  for (const b of [base1, base2]) {
    terrain.set(key(b.q, b.r), 'plaine');
    for (const n of neighbors(b)) {
      const k = key(n.q, n.r);
      if (terrain.has(k)) terrain.set(k, 'plaine');
    }
  }

  // Gisements : tirés dans la moitié ouest, puis recopiés en miroir.
  const deposits: Deposit[] = [];
  const candidates = rng.shuffle(
    shape.filter((h) => {
      const t = terrain.get(key(h.q, h.r))!;
      const x = hexToPixel(h.q, h.r).x;
      return x < -0.5 && t !== 'mer' && t !== 'crete' && distance(h, base1) >= 2;
    }),
  );
  const taken: Hex[] = [];
  let reefs = 0;
  for (const h of candidates) {
    if (taken.length >= 6) break;
    const t = terrain.get(key(h.q, h.r))!;
    if (taken.some((o) => distance(o, h) < 3)) continue;
    // On veut au moins deux gisements riches sur les récifs.
    if (t !== 'recif' && taken.length >= 4 && reefs < 2) continue;
    if (t === 'recif') reefs++;
    taken.push(h);
    const amount = 3 + rng.int(2) + (t === 'recif' ? 1 : 0);
    deposits.push({ q: h.q, r: h.r, amount });
    const m = mirror(h);
    deposits.push({ q: m.q, r: m.r, amount });
  }

  const cells: Cell[] = shape.map((h) => ({ q: h.q, r: h.r, t: terrain.get(key(h.q, h.r))! }));
  return { cells, bases: [base1, base2], deposits };
}

/** Case de mer libre la plus proche d'un point de départ (parcours en largeur). */
export function nearestSea(map: GeneratedMap, from: Hex, avoid: Set<string>): Hex | null {
  const terrain = new Map(map.cells.map((c) => [key(c.q, c.r), c.t]));
  const seen = new Set([key(from.q, from.r)]);
  let frontier = [from];
  while (frontier.length) {
    const next: Hex[] = [];
    for (const h of frontier) {
      for (const n of neighbors(h)) {
        const k = key(n.q, n.r);
        if (seen.has(k) || !terrain.has(k)) continue;
        seen.add(k);
        if (terrain.get(k) === 'mer' && !avoid.has(k)) return n;
        next.push(n);
      }
    }
    frontier = next;
  }
  return null;
}
