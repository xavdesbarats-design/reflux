/**
 * Règles fixes du jeu (cadrage v0.1) : terrains, marée, unités.
 * Les nombres sont regroupés ici pour faciliter l'équilibrage.
 */

// ---------------------------------------------------------------- Terrain

export type Terrain = 'mer' | 'recif' | 'marais' | 'plaine' | 'crete';

export const TERRAIN_LABEL: Record<Terrain, string> = {
  mer: 'Mer',
  recif: 'Récif',
  marais: 'Marais',
  plaine: 'Plaine',
  crete: 'Crête',
};

/** Bonus de défense (fraction des dégâts évités), utilisé au jalon 2. */
export const TERRAIN_DEFENSE: Record<Terrain, number> = {
  mer: 0,
  recif: 0,
  marais: 0,
  plaine: 0.1,
  crete: 0.3,
};

// ---------------------------------------------------------------- Marée

/** Niveau d'eau : 0 basse, 1 moyenne, 2 haute. */
export type TideLevel = 0 | 1 | 2;

export const TIDE_CYCLE: readonly TideLevel[] = [0, 1, 2, 1];
export const TIDE_PHASE_LABEL = ['Basse', 'Montante', 'Haute', 'Descendante'];
export const TIDE_LEVEL_LABEL = ['basse', 'moyenne', 'haute'];

export function tideLevel(phase: number): TideLevel {
  return TIDE_CYCLE[((phase % 4) + 4) % 4];
}

/** La case est-elle sous l'eau à ce niveau de marée ? */
export function isWater(t: Terrain, level: TideLevel): boolean {
  if (t === 'mer') return true;
  if (t === 'recif') return level >= 1;
  if (t === 'marais') return level >= 2;
  return false;
}

// ---------------------------------------------------------------- Unités

export type UnitKind = 'foreuse' | 'rodeur' | 'mortier' | 'barge' | 'vedette';
export type Medium = 'terre' | 'eau';

export interface UnitDef {
  label: string;
  cost: number;
  medium: Medium;
  move: number;
  /** Les véhicules lourds ne franchissent pas les crêtes. */
  heavy: boolean;
  cargo: number;
  role: string;
}

export const UNITS: Record<UnitKind, UnitDef> = {
  foreuse: { label: 'Foreuse', cost: 2, medium: 'terre', move: 3, heavy: true, cargo: 2, role: 'Extrait et porte 2 minerais. Ne combat pas.' },
  rodeur: { label: 'Rôdeur', cost: 3, medium: 'terre', move: 4, heavy: false, cargo: 0, role: 'Blindé de base, attaque au contact.' },
  mortier: { label: 'Mortier', cost: 4, medium: 'terre', move: 2, heavy: true, cargo: 0, role: 'Tire à 2–3 cases, ne bouge pas et tire le même tour.' },
  barge: { label: 'Barge', cost: 3, medium: 'eau', move: 5, heavy: false, cargo: 4, role: 'Transporte du minerai sur l’eau.' },
  vedette: { label: 'Vedette', cost: 4, medium: 'eau', move: 5, heavy: false, cargo: 0, role: 'Attaque les navires et la côte.' },
};

/** Coût d'entrée d'une case pour une unité, ou Infinity si interdite. */
export function moveCost(kind: UnitKind, t: Terrain, level: TideLevel): number {
  const def = UNITS[kind];
  const water = isWater(t, level);
  if (def.medium === 'eau') return water ? 1 : Infinity;
  if (water) return Infinity;
  if (t === 'crete') return def.heavy ? Infinity : 2;
  if (t === 'marais') return 2;
  return 1;
}

// ---------------------------------------------------------------- Partie

export const LAST_ROUND = 20;
export const BASE_INCOME = 1;
/** Rayon autour de la base dans lequel une unité compte 1 point à la fin. */
export const HOME_RADIUS = 2;
