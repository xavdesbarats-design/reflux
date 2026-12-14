/**
 * Géométrie hexagonale en coordonnées axiales (q, r), pointe en haut.
 * Pur calcul, sans affichage : le rendu convertit en pixels via `hexToPixel`.
 * Référence : la troisième coordonnée cubique vaut s = -q - r.
 */

export interface Hex {
  q: number;
  r: number;
}

/** Les 6 directions, dans le sens horaire en partant de l'est. */
export const DIRECTIONS: readonly Hex[] = [
  { q: 1, r: 0 },
  { q: 1, r: -1 },
  { q: 0, r: -1 },
  { q: -1, r: 0 },
  { q: -1, r: 1 },
  { q: 0, r: 1 },
];

/** Clé texte unique d'une case, pour les tables. */
export function key(q: number, r: number): string {
  return q + ',' + r;
}

export function neighbors(h: Hex): Hex[] {
  return DIRECTIONS.map((d) => ({ q: h.q + d.q, r: h.r + d.r }));
}

export function distance(a: Hex, b: Hex): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

const SQRT3 = Math.sqrt(3);

/** Centre de la case en unités « rayon d'hexagone = 1 ». */
export function hexToPixel(q: number, r: number): { x: number; y: number } {
  return { x: SQRT3 * (q + r / 2), y: 1.5 * r };
}

/** Case qui contient le point (x, y) exprimé en rayons d'hexagone. */
export function pixelToHex(x: number, y: number): Hex {
  const qf = (SQRT3 / 3) * x - y / 3;
  const rf = (2 / 3) * y;
  return roundHex(qf, rf);
}

function roundHex(qf: number, rf: number): Hex {
  const sf = -qf - rf;
  let q = Math.round(qf);
  let r = Math.round(rf);
  const s = Math.round(sf);
  const dq = Math.abs(q - qf);
  const dr = Math.abs(r - rf);
  const ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { q: q + 0, r: r + 0 };
}
