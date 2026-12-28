import { Mat4, Vec3, apply, chain, cross, identity, mul, norm, rotX, rotY, rotZ, sub, translate } from './mat.js';

/**
 * Fabrique de maillages à facettes : tous les modèles du jeu sont construits
 * par le code à partir de formes simples, sans fichier 3D à charger.
 *
 * Un sommet = position (3), normale de facette (3), normale lissée (3, pour le
 * contour encré), couleur (3), part de couleur de camp (1), pièce mobile (1).
 */

export const STRIDE = 14;

/** Couleur « camp » : teinte du joueur, multipliée par une nuance (1 = pleine). */
export interface TeamShade {
  team: number;
}
export type Paint = string | TeamShade;
export const team = (shade = 1): TeamShade => ({ team: shade });

export function rgb(hex: string): Vec3 {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

type Axis = 'x' | 'y' | 'z';

export class Builder {
  private data: number[] = [];
  private stack: Mat4[] = [identity()];
  private color: Vec3 = [1, 1, 1];
  private isTeam = 0;
  private part = 0;
  private inked = 1;

  paint(p: Paint): this {
    if (typeof p === 'string') {
      this.color = rgb(p);
      this.isTeam = 0;
    } else {
      this.color = [p.team, p.team, p.team];
      this.isTeam = 1;
    }
    return this;
  }

  /** Les formes suivantes appartiennent à la pièce mobile `i` (voir `pose` dans models.ts). */
  piece(i: number): this {
    this.part = i;
    return this;
  }

  /** Dessine `fn` sans contour : brins d'herbe et détails trop fins pour un trait. */
  bare(fn: () => void): this {
    this.inked = 0;
    fn();
    this.inked = 1;
    return this;
  }

  /** Exécute `fn` dans un repère transformé. */
  at(m: Mat4 | Vec3, fn: () => void): this {
    const t = m instanceof Float32Array ? m : translate(m[0], m[1], m[2]);
    this.stack.push(mul(this.stack[this.stack.length - 1], t));
    fn();
    this.stack.pop();
    return this;
  }

  /** Face plane, sommets dans le sens trigonométrique vus de l'extérieur. */
  face(...pts: Vec3[]): this {
    const m = this.stack[this.stack.length - 1];
    const w = pts.map((p) => apply(m, p));
    for (let i = 1; i < w.length - 1; i++) {
      const c = cross(sub(w[i], w[0]), sub(w[i + 1], w[0]));
      if (Math.hypot(...c) < 1e-9) continue;
      const n = norm(c);
      for (const p of [w[0], w[i], w[i + 1]]) {
        this.data.push(...p, ...n, this.inked, 0, 0, ...this.color, this.isTeam, this.part);
      }
    }
    return this;
  }

  /** Relie deux anneaux de même taille (le second est « au-dessus »). */
  private band(a: Vec3[], b: Vec3[]): void {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      this.face(a[i], a[j], b[j], b[i]);
    }
  }

  /** Empile des anneaux horizontaux tournant dans le sens trigonométrique vu du dessus. */
  rings(rings: Vec3[][], capBottom = true, capTop = true): this {
    if (capBottom) this.face(...[...rings[0]].reverse());
    for (let i = 0; i < rings.length - 1; i++) this.band(rings[i], rings[i + 1]);
    if (capTop) this.face(...rings[rings.length - 1]);
    return this;
  }

  /** Boîte centrée en (x, z), posée à la hauteur y, au dessus rétréci de `taper`. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, taper = 0.03): this {
    const ring = (yy: number, k: number): Vec3[] => {
      const a = w / 2 - k;
      const b = d / 2 - k;
      return [[x - a, yy, z + b], [x + a, yy, z + b], [x + a, yy, z - b], [x - a, yy, z - b]];
    };
    if (taper <= 0) return this.rings([ring(y, 0), ring(y + h, 0)]);
    return this.rings([ring(y, 0), ring(y + h - taper, 0), ring(y + h, taper)]);
  }

  /** Corps de révolution : liste de [hauteur, rayon] le long d'un axe. */
  lathe(profile: [number, number][], seg = 10, axis: Axis = 'y'): this {
    const m = axis === 'x' ? rotZ(-Math.PI / 2) : axis === 'z' ? rotX(Math.PI / 2) : identity();
    return this.at(m, () => {
      const rings = profile.map(([h, r]) => circle(Math.max(r, 1e-4), h, seg));
      this.rings(rings, profile[0][1] > 0.001, profile[profile.length - 1][1] > 0.001);
    });
  }

  cyl(p: Vec3, r: number, h: number, seg = 10, axis: Axis = 'y', r2 = r): this {
    return this.at(p, () => this.lathe([[0, r], [h, r2]], seg, axis));
  }

  /** Boule à facettes, éventuellement irrégulière (`jitter`) et écrasée. */
  ball(p: Vec3, r: number, opt: { detail?: number; squash?: number; jitter?: number; seed?: number } = {}): this {
    const { detail = 1, squash = 1, jitter = 0, seed = 1 } = opt;
    const bump = (v: Vec3): Vec3 => {
      const n = Math.sin(v[0] * 127.1 + v[1] * 311.7 + v[2] * 74.7 + seed * 17.3) * 43758.5453;
      const k = r * (1 + jitter * ((n - Math.floor(n)) * 2 - 1));
      return [p[0] + v[0] * k, p[1] + v[1] * k * squash, p[2] + v[2] * k];
    };
    for (const [a, b, c] of icosphere(detail)) this.face(bump(a), bump(b), bump(c));
    return this;
  }

  /** Polygone du plan (x, y) épaissi le long de z : chenilles, flancs. */
  slab(profile: [number, number][], z0: number, z1: number): this {
    const front = profile.map(([x, y]): Vec3 => [x, y, z1]);
    const back = profile.map(([x, y]): Vec3 => [x, y, z0]);
    this.face(...front);
    this.face(...[...back].reverse());
    for (let i = 0; i < profile.length; i++) {
      const j = (i + 1) % profile.length;
      this.face(back[i], back[j], front[j], front[i]);
    }
    return this;
  }

  /** Coque de navire : sections le long de x, [x, demi-largeur haute, demi-largeur basse, bas, haut]. */
  hull(st: [number, number, number, number, number][], deck = true): this {
    const sec = ([x, wt, wb, y0, y1]: [number, number, number, number, number]): Vec3[] => [[x, y0, -wb], [x, y0, wb], [x, y1, wt], [x, y1, -wt]];
    const s = st.map(sec);
    this.face(...[...s[0]]);
    this.face(...[...s[s.length - 1]].reverse());
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i];
      const b = s[i + 1];
      this.face(a[0], b[0], b[1], a[1]);
      this.face(a[1], b[1], b[2], a[2]);
      this.face(b[0], a[0], a[3], b[3]);
      if (deck) this.face(a[2], b[2], b[3], a[3]);
    }
    return this;
  }

  /** Tube droit entre deux points. */
  rod(a: Vec3, b: Vec3, r: number, r2 = r, seg = 5): this {
    const d = sub(b, a);
    const len = Math.hypot(...d);
    const yaw = Math.atan2(d[2], d[0]);
    const pitch = Math.asin(d[1] / len);
    return this.at(chain(translate(...a), rotY(yaw), rotZ(pitch)), () => this.lathe([[0, r], [len, r2]], seg, 'x'));
  }

  /** Tableau final, avec les normales lissées par pièce pour le contour. */
  build(): Float32Array {
    const d = this.data;
    const acc = new Map<string, Vec3[]>();
    const id = (i: number) => `${Math.round(d[i] * 500)},${Math.round(d[i + 1] * 500)},${Math.round(d[i + 2] * 500)},${d[i + 13]}`;
    for (let i = 0; i < d.length; i += STRIDE) {
      const k = id(i);
      const n: Vec3 = [d[i + 3], d[i + 4], d[i + 5]];
      const list = acc.get(k) ?? [];
      // Une même orientation ne compte qu'une fois, sinon le découpage en triangles fausse la moyenne.
      if (!list.some((o) => o[0] * n[0] + o[1] * n[1] + o[2] * n[2] > 0.99)) list.push(n);
      acc.set(k, list);
    }
    for (let i = 0; i < d.length; i += STRIDE) {
      // Sans contour : une normale nulle, donc aucun débord.
      if (!d[i + 6]) continue;
      const s: Vec3 = [0, 0, 0];
      for (const n of acc.get(id(i))!) for (let a = 0; a < 3; a++) s[a] += n[a];
      const n = Math.hypot(...s) < 0.05 ? [d[i + 3], d[i + 4], d[i + 5]] : norm(s);
      d[i + 6] = n[0];
      d[i + 7] = n[1];
      d[i + 8] = n[2];
    }
    return new Float32Array(d);
  }
}

export { rotX, rotY, rotZ, translate, chain };

/** Anneau horizontal, sens trigonométrique vu du dessus. */
export function circle(r: number, y: number, seg: number, cx = 0, cz = 0): Vec3[] {
  return Array.from({ length: seg }, (_, i): Vec3 => {
    const a = (-i / seg) * Math.PI * 2;
    return [cx + r * Math.cos(a), y, cz + r * Math.sin(a)];
  });
}

/** Contour d'hexagone pointe en haut (vers -z) aux coins arrondis, sens trigonométrique vu du dessus. */
export function hexRing(R: number, corner: number, y: number, steps = 3): Vec3[] {
  const out: Vec3[] = [];
  // Centre de l'arrondi : le coin reculé de façon à rester tangent aux deux côtés.
  const back = R - corner / Math.cos(Math.PI / 6);
  for (let i = 0; i < 6; i++) {
    const a = -(Math.PI / 3) * i - Math.PI / 2;
    for (let s = 0; s <= steps; s++) {
      const b = a + Math.PI / 6 - (Math.PI / 3) * (s / steps);
      out.push([back * Math.cos(a) + corner * Math.cos(b), y, back * Math.sin(a) + corner * Math.sin(b)]);
    }
  }
  return out;
}

const cache = new Map<number, [Vec3, Vec3, Vec3][]>();
function icosphere(detail: number): [Vec3, Vec3, Vec3][] {
  const hit = cache.get(detail);
  if (hit) return hit;
  const t = (1 + Math.sqrt(5)) / 2;
  const v = ([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]] as Vec3[]).map(norm);
  const f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  let tris = f.map(([a, b, c]): [Vec3, Vec3, Vec3] => [v[a], v[b], v[c]]);
  const mid = (a: Vec3, b: Vec3): Vec3 => norm([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
  for (let i = 0; i < detail; i++) {
    tris = tris.flatMap(([a, b, c]): [Vec3, Vec3, Vec3][] => {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
    });
  }
  cache.set(detail, tris);
  return tris;
}
