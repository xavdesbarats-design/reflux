import { Hex, distance, key, neighbors } from './hex.js';
import { BASE_INCOME, HOME_RADIUS, LAST_ROUND, Terrain, TideLevel, UNITS, UnitKind, isWater, moveCost, tideLevel } from './rules.js';
import { Cell, Deposit, generateMap, nearestSea } from '../world/mapgen.js';

/**
 * État et règles d'une partie (jalon 1 : déplacement, marée, minerai).
 * Tout l'état est un objet JSON simple : sauvegarde = JSON.stringify(game.state).
 * Aucune part de hasard en cours de partie : seule la carte dépend de la graine.
 */

export type Player = 0 | 1;

export interface Unit {
  id: number;
  owner: Player;
  kind: UnitKind;
  q: number;
  r: number;
  /** Minerai transporté. */
  cargo: number;
  moved: boolean;
  acted: boolean;
}

export interface GameState {
  version: 1;
  seed: number;
  cells: Cell[];
  bases: [Hex, Hex];
  deposits: Deposit[];
  units: Unit[];
  /** Tour de table, de 1 à LAST_ROUND ; la marée avance à chaque tour. */
  round: number;
  current: Player;
  stock: [number, number];
  nextId: number;
  over: boolean;
}

export type Action = 'extraire' | 'deposer' | 'transferer';

export class Game {
  state: GameState;
  private terrain = new Map<string, Terrain>();

  constructor(state: GameState) {
    this.state = state;
    for (const c of state.cells) this.terrain.set(key(c.q, c.r), c.t);
  }

  static create(seed: number): Game {
    const map = generateMap(seed);
    const state: GameState = {
      version: 1,
      seed,
      cells: map.cells,
      bases: map.bases,
      deposits: map.deposits,
      units: [],
      round: 1,
      current: 0,
      stock: [0, 0],
      nextId: 1,
      over: false,
    };
    const g = new Game(state);
    // Armée de départ du joueur 1, puis la même en miroir pour le joueur 2.
    const b = map.bases[0];
    const land = neighbors(b).filter((n) => g.terrainAt(n.q, n.r) === 'plaine');
    const start: { kind: UnitKind; at: Hex }[] = [
      { kind: 'foreuse', at: land[0] },
      { kind: 'foreuse', at: land[2 % land.length] },
      { kind: 'rodeur', at: land[4 % land.length] },
    ];
    const sea = nearestSea(map, b, new Set());
    if (sea) start.push({ kind: 'barge', at: sea });
    for (const owner of [0, 1] as Player[]) {
      for (const s of start) {
        const at = owner === 0 ? s.at : { q: -s.at.q + 0, r: -s.at.r + 0 };
        g.spawn(owner, s.kind, at);
      }
    }
    g.beginTurn();
    return g;
  }

  // ------------------------------------------------------------ Lecture

  terrainAt(q: number, r: number): Terrain | undefined {
    return this.terrain.get(key(q, r));
  }

  /** Phase de marée (0 basse, 1 montante, 2 haute, 3 descendante) d'un tour donné. */
  phase(round = this.state.round): number {
    return (round - 1) % 4;
  }

  level(round = this.state.round): TideLevel {
    return tideLevel(this.phase(round));
  }

  waterAt(q: number, r: number, round = this.state.round): boolean {
    const t = this.terrainAt(q, r);
    return t !== undefined && isWater(t, this.level(round));
  }

  unitAt(q: number, r: number): Unit | undefined {
    return this.state.units.find((u) => u.q === q && u.r === r);
  }

  unitById(id: number): Unit | undefined {
    return this.state.units.find((u) => u.id === id);
  }

  depositAt(q: number, r: number): Deposit | undefined {
    return this.state.deposits.find((d) => d.q === q && d.r === r && d.amount > 0);
  }

  baseOwner(q: number, r: number): Player | undefined {
    const i = this.state.bases.findIndex((b) => b.q === q && b.r === r);
    return i < 0 ? undefined : (i as Player);
  }

  /** Unité terrestre sous l'eau (noyée) ou navire à sec (échoué) : immobilisée. */
  isStranded(u: Unit): boolean {
    const water = this.waterAt(u.q, u.r);
    return UNITS[u.kind].medium === 'terre' ? water : !water;
  }

  strandedLabel(u: Unit): string | null {
    if (!this.isStranded(u)) return null;
    return UNITS[u.kind].medium === 'terre' ? 'noyée' : 'échouée';
  }

  /** L'unité peut-elle encore faire quelque chose ce tour-ci ? */
  isReady(u: Unit): boolean {
    return !this.state.over && u.owner === this.state.current && !u.acted && !this.isStranded(u);
  }

  /**
   * Cases atteignables (coût minimal), parcours de Dijkstra.
   * On traverse ses propres unités mais pas celles de l'adversaire ;
   * on ne s'arrête que sur une case libre.
   */
  reachable(u: Unit): Map<string, number> {
    const out = new Map<string, number>();
    if (!this.isReady(u) || u.moved) return out;
    const level = this.level();
    const budget = UNITS[u.kind].move;
    const best = new Map<string, number>([[key(u.q, u.r), 0]]);
    let open: { h: Hex; c: number }[] = [{ h: { q: u.q, r: u.r }, c: 0 }];
    while (open.length) {
      open.sort((a, b) => a.c - b.c);
      const { h, c } = open.shift()!;
      if (c > (best.get(key(h.q, h.r)) ?? Infinity)) continue;
      for (const n of neighbors(h)) {
        const t = this.terrainAt(n.q, n.r);
        if (!t) continue;
        const nc = c + moveCost(u.kind, t, level);
        if (nc > budget) continue;
        const other = this.unitAt(n.q, n.r);
        if (other && other.owner !== u.owner) continue;
        const k = key(n.q, n.r);
        if (nc >= (best.get(k) ?? Infinity)) continue;
        best.set(k, nc);
        open.push({ h: n, c: nc });
      }
    }
    for (const [k, c] of best) {
      const [q, r] = k.split(',').map(Number);
      if (!this.unitAt(q, r)) out.set(k, c);
    }
    return out;
  }

  /** Unités alliées adjacentes capables de recevoir du minerai. */
  private transferTarget(u: Unit): Unit | undefined {
    return neighbors(u)
      .map((n) => this.unitAt(n.q, n.r))
      .find((o) => o && o.owner === u.owner && o.kind === 'barge' && o.cargo < UNITS.barge.cargo && !this.isStranded(o));
  }

  /** Actions possibles pour l'unité, dans l'ordre d'affichage. */
  actions(u: Unit): Action[] {
    if (!this.isReady(u)) return [];
    const out: Action[] = [];
    const def = UNITS[u.kind];
    if (u.kind === 'foreuse' && u.cargo < def.cargo && this.depositAt(u.q, u.r)) out.push('extraire');
    if (u.cargo > 0 && distance(u, this.state.bases[u.owner]) <= 1) out.push('deposer');
    if (u.kind === 'foreuse' && u.cargo > 0 && this.transferTarget(u)) out.push('transferer');
    return out;
  }

  /** Score : minerai en stock + 1 par unité proche de sa base. */
  score(p: Player): number {
    const base = this.state.bases[p];
    const home = this.state.units.filter((u) => u.owner === p && distance(u, base) <= HOME_RADIUS).length;
    return this.state.stock[p] + home;
  }

  winner(): Player | null {
    const a = this.score(0);
    const b = this.score(1);
    return a === b ? null : a > b ? 0 : 1;
  }

  // ------------------------------------------------------------ Ordres

  move(u: Unit, q: number, r: number): boolean {
    if (!this.reachable(u).has(key(q, r))) return false;
    u.q = q;
    u.r = r;
    u.moved = true;
    return true;
  }

  /** Annule un déplacement tant que l'unité n'a pas agi. */
  undoMove(u: Unit, from: Hex): void {
    if (u.acted || this.unitAt(from.q, from.r)) return;
    u.q = from.q;
    u.r = from.r;
    u.moved = false;
  }

  act(u: Unit, a: Action): boolean {
    if (!this.actions(u).includes(a)) return false;
    if (a === 'extraire') {
      const d = this.depositAt(u.q, u.r)!;
      d.amount--;
      u.cargo++;
    } else if (a === 'deposer') {
      this.state.stock[u.owner] += u.cargo;
      u.cargo = 0;
    } else if (a === 'transferer') {
      const t = this.transferTarget(u)!;
      const n = Math.min(u.cargo, UNITS.barge.cargo - t.cargo);
      t.cargo += n;
      u.cargo -= n;
    }
    this.wait(u);
    return true;
  }

  /** Termine l'activation de l'unité. */
  wait(u: Unit): void {
    u.moved = true;
    u.acted = true;
  }

  endTurn(): void {
    if (this.state.over) return;
    if (this.state.current === 1) {
      if (this.state.round >= LAST_ROUND) {
        this.state.over = true;
        return;
      }
      this.state.round++;
    }
    this.state.current = this.state.current === 0 ? 1 : 0;
    this.beginTurn();
  }

  private beginTurn(): void {
    const p = this.state.current;
    this.state.stock[p] += BASE_INCOME;
    for (const u of this.state.units) {
      if (u.owner !== p) continue;
      u.moved = false;
      u.acted = false;
    }
  }

  private spawn(owner: Player, kind: UnitKind, at: Hex): Unit {
    const u: Unit = { id: this.state.nextId++, owner, kind, q: at.q, r: at.r, cargo: 0, moved: false, acted: false };
    this.state.units.push(u);
    return u;
  }
}
