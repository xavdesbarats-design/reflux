import { Hex, distance, key, neighbors } from './hex.js';
import {
  BASE_DEFENSE, BASE_INCOME, DAMAGE, HOME_RADIUS, LAST_ROUND, MAX_HP, NAVAL_SPAWN_RADIUS, PASSENGER_SLOTS, RANGE, RIDGE_RANGE_BONUS,
  TERRAIN_DEFENSE, Terrain, TideLevel, UNITS, UnitKind, isIndirect, isWater, moveCost, tideLevel,
} from './rules.js';
import { Cell, Deposit, generateMap, nearestSea } from '../world/mapgen.js';

/**
 * État et règles d'une partie.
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
  /** Points de vie, de 1 à 10. */
  hp: number;
  /** Minerai transporté. */
  cargo: number;
  /** Identifiant de la barge qui transporte l'unité, sinon null. */
  aboard: number | null;
  moved: boolean;
  acted: boolean;
}

export type EndReason = 'score' | 'capture';

export interface GameState {
  version: 2;
  seed: number;
  cells: Cell[];
  bases: [Hex, Hex];
  deposits: Deposit[];
  units: Unit[];
  /** Tour de table, de 1 à lastRound ; la marée avance à chaque tour. */
  round: number;
  lastRound: number;
  /** Décalage du cycle de marée (scénarios). */
  tideOffset: number;
  current: Player;
  stock: [number, number];
  /** La base du joueur courant a déjà produit ce tour-ci. */
  produced: boolean;
  nextId: number;
  over: boolean;
  winner: Player | null;
  endReason: EndReason | null;
}

export type Action = 'extraire' | 'deposer' | 'transferer' | 'attaquer' | 'debarquer';

export interface Scenario {
  cells: Cell[];
  bases: [Hex, Hex];
  deposits: Deposit[];
  units: { owner: Player; kind: UnitKind; q: number; r: number; hp?: number; cargo?: number }[];
  stock: [number, number];
  tideOffset: number;
  lastRound: number;
}

export interface AttackPreview {
  damage: number;
  /** Dégâts de la riposte (0 si la cible est détruite ou ne peut pas riposter). */
  counter: number;
}

/**
 * Journal des ordres accomplis, pour l'affichage : le moteur applique l'ordre
 * d'un coup, puis l'interface le met en scène à partir de ces faits.
 * Les événements ne contiennent que des copies, jamais de référence à l'état.
 */
export type GameEvent =
  /** `path` part de la case d'origine ; `barge` est renseigné si l'unité embarque à la fin. */
  | { t: 'move'; unit: number; path: Hex[]; barge: number | null }
  | { t: 'undo'; unit: number }
  /** `left` : minerai restant dans le gisement après l'extraction. */
  | { t: 'extract'; unit: number; at: Hex; left: number; cargo: number }
  | { t: 'deposit'; unit: number; base: Hex; amount: number }
  | { t: 'transfer'; unit: number; barge: number; amount: number }
  /** `lost` : unités détruites, passagers compris. */
  | { t: 'attack'; att: number; def: number; damage: number; counter: number; lost: number[] }
  | { t: 'unload'; unit: number; barge: number; to: Hex }
  | { t: 'produce'; unit: number; at: Hex; base: Hex }
  | { t: 'tide'; from: TideLevel; to: TideLevel }
  | { t: 'takeoff' };

export class Game {
  state: GameState;
  /** Écouteur de l'affichage ; sans effet sur les règles. */
  onEvent: ((e: GameEvent) => void) | null = null;
  private terrain = new Map<string, Terrain>();

  constructor(state: GameState | (Omit<GameState, 'version'> & { version: number })) {
    this.state = migrate(state);
    for (const c of this.state.cells) this.terrain.set(key(c.q, c.r), c.t);
  }

  static create(seed: number): Game {
    const map = generateMap(seed);
    const g = new Game(emptyState(seed, map.cells, map.bases, map.deposits));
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

  /** Partie préparée à la main (tutoriel). */
  static fromScenario(sc: Scenario): Game {
    const st = emptyState(0, sc.cells, sc.bases, sc.deposits);
    st.tideOffset = sc.tideOffset;
    st.lastRound = sc.lastRound;
    const g = new Game(st);
    for (const u of sc.units) {
      const n = g.spawn(u.owner, u.kind, u);
      n.hp = u.hp ?? MAX_HP;
      n.cargo = u.cargo ?? 0;
    }
    st.stock = [...sc.stock];
    for (const u of st.units) u.moved = u.acted = false;
    return g;
  }

  // ------------------------------------------------------------ Lecture

  terrainAt(q: number, r: number): Terrain | undefined {
    return this.terrain.get(key(q, r));
  }

  /** Phase de marée (0 basse, 1 montante, 2 haute, 3 descendante) d'un tour donné. */
  phase(round = this.state.round): number {
    return (round - 1 + this.state.tideOffset) % 4;
  }

  level(round = this.state.round): TideLevel {
    return tideLevel(this.phase(round));
  }

  waterAt(q: number, r: number, round = this.state.round): boolean {
    const t = this.terrainAt(q, r);
    return t !== undefined && isWater(t, this.level(round));
  }

  /** Unité visible sur la case (les passagers d'une barge n'y sont pas comptés). */
  unitAt(q: number, r: number): Unit | undefined {
    return this.state.units.find((u) => u.q === q && u.r === r && u.aboard === null);
  }

  unitById(id: number): Unit | undefined {
    return this.state.units.find((u) => u.id === id);
  }

  passengers(barge: Unit): Unit[] {
    return this.state.units.filter((u) => u.aboard === barge.id);
  }

  /** Places libres dans une barge (minerai : 1 place, unité : 2 places). */
  freeSlots(barge: Unit): number {
    return UNITS.barge.cargo - barge.cargo - PASSENGER_SLOTS * this.passengers(barge).length;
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
    if (u.aboard !== null) return false;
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

  /** Chemin suivi jusqu'à une case atteignable, case de départ comprise. */
  private pathTo(u: Unit, q: number, r: number): Hex[] {
    const from = new Map<string, Hex>();
    this.reachable(u, from);
    const path: Hex[] = [{ q, r }];
    while (path[0].q !== u.q || path[0].r !== u.r) {
      const prev = from.get(key(path[0].q, path[0].r));
      if (!prev) break;
      path.unshift({ q: prev.q, r: prev.r });
    }
    return path;
  }

  /**
   * Cases atteignables (coût minimal), parcours de Dijkstra.
   * `from`, s'il est fourni, reçoit la case précédente de chaque case visitée.
   * On traverse ses propres unités mais pas celles de l'adversaire ;
   * on ne s'arrête que sur une case libre, ou dans une barge alliée qui a de la place.
   */
  reachable(u: Unit, from?: Map<string, Hex>): Map<string, number> {
    const out = new Map<string, number>();
    if (!this.isReady(u) || u.moved || u.aboard !== null) return out;
    const level = this.level();
    const budget = UNITS[u.kind].move;
    const best = new Map<string, number>([[key(u.q, u.r), 0]]);
    const open: { h: Hex; c: number }[] = [{ h: { q: u.q, r: u.r }, c: 0 }];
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
        from?.set(k, h);
        open.push({ h: n, c: nc });
      }
    }
    for (const [k, c] of best) {
      const [q, r] = k.split(',').map(Number);
      if (!this.unitAt(q, r)) out.set(k, c);
    }
    // Embarquement : une case de plus vers une barge alliée adjacente.
    if (UNITS[u.kind].medium === 'terre') {
      for (const b of this.state.units) {
        if (b.kind !== 'barge' || b.owner !== u.owner || b.aboard !== null) continue;
        if (this.freeSlots(b) < PASSENGER_SLOTS) continue;
        let cost = Infinity;
        for (const n of neighbors(b)) {
          const c = best.get(key(n.q, n.r));
          if (c === undefined || c + 1 >= cost) continue;
          cost = c + 1;
          from?.set(key(b.q, b.r), n);
        }
        if (cost <= budget) out.set(key(b.q, b.r), cost);
      }
    }
    return out;
  }

  /** La case est-elle une barge alliée (embarquement) pour cette unité ? */
  bargeFor(u: Unit, q: number, r: number): Unit | undefined {
    const b = this.unitAt(q, r);
    return b && b.kind === 'barge' && b.owner === u.owner && b !== u ? b : undefined;
  }

  /** Unités alliées adjacentes capables de recevoir du minerai. */
  private transferTarget(u: Unit): Unit | undefined {
    return neighbors(u)
      .map((n) => this.unitAt(n.q, n.r))
      .find((o) => o && o.owner === u.owner && o.kind === 'barge' && this.freeSlots(o) > 0);
  }

  /** Portée d'attaque effective (le mortier gagne 1 case sur une crête). */
  range(u: Unit): { min: number; max: number } | null {
    const r = RANGE[u.kind];
    if (!r) return null;
    const bonus = isIndirect(u.kind) && this.terrainAt(u.q, u.r) === 'crete' ? RIDGE_RANGE_BONUS : 0;
    return { min: r.min, max: r.max + bonus };
  }

  /** Cibles que l'unité peut attaquer maintenant. */
  targets(u: Unit): Unit[] {
    const r = this.range(u);
    if (!r || !this.isReady(u) || u.aboard !== null) return [];
    if (isIndirect(u.kind) && u.moved) return [];
    return this.state.units.filter((o) => {
      if (o.owner === u.owner || o.aboard !== null) return false;
      const d = distance(u, o);
      return d >= r.min && d <= r.max && DAMAGE[u.kind][o.kind] > 0;
    });
  }

  private defense(u: Unit): number {
    if (this.isStranded(u)) return 0;
    if (this.baseOwner(u.q, u.r) !== undefined) return BASE_DEFENSE;
    if (UNITS[u.kind].medium === 'eau') return 0;
    return TERRAIN_DEFENSE[this.terrainAt(u.q, u.r)!];
  }

  private damage(att: Unit, attHp: number, def: Unit): number {
    const base = DAMAGE[att.kind][def.kind];
    return Math.max(base > 0 ? 1 : 0, Math.round((base * attHp) / MAX_HP * (1 - this.defense(def))));
  }

  /** Dégâts annoncés avant de confirmer une attaque (le combat n'a aucun hasard). */
  preview(att: Unit, def: Unit): AttackPreview {
    const damage = Math.min(def.hp, this.damage(att, att.hp, def));
    const left = def.hp - damage;
    let counter = 0;
    const r = this.range(def);
    const d = distance(att, def);
    if (left > 0 && r && !isIndirect(def.kind) && !this.isStranded(def) && d >= r.min && d <= r.max) {
      counter = Math.min(att.hp, this.damage(def, left, att));
    }
    return { damage, counter };
  }

  /** Actions possibles pour l'unité, dans l'ordre d'affichage. */
  actions(u: Unit): Action[] {
    if (!this.isReady(u)) return [];
    const out: Action[] = [];
    if (u.aboard !== null) return out;
    const def = UNITS[u.kind];
    if (this.targets(u).length) out.push('attaquer');
    if (u.kind === 'foreuse' && u.cargo < def.cargo && this.depositAt(u.q, u.r)) out.push('extraire');
    if (u.cargo > 0 && distance(u, this.state.bases[u.owner]) <= 1) out.push('deposer');
    if (u.kind === 'foreuse' && u.cargo > 0 && this.transferTarget(u)) out.push('transferer');
    if (u.kind === 'barge' && this.passengers(u).some((p) => !p.acted) && this.unloadCells(u).length) out.push('debarquer');
    return out;
  }

  /** Cases où une barge peut débarquer un passager : terre ferme libre adjacente. */
  unloadCells(barge: Unit): Hex[] {
    const level = this.level();
    return neighbors(barge).filter((n) => {
      const t = this.terrainAt(n.q, n.r);
      return t && !isWater(t, level) && !this.unitAt(n.q, n.r);
    });
  }

  /** Score : minerai en stock + 1 par unité proche de sa base. */
  score(p: Player): number {
    const base = this.state.bases[p];
    const home = this.state.units.filter((u) => u.owner === p && distance(u, base) <= HOME_RADIUS).length;
    return this.state.stock[p] + home;
  }

  // ------------------------------------------------------------ Production

  /** Case où apparaîtrait une unité produite, ou null si la base est encombrée. */
  spawnCell(kind: UnitKind): Hex | null {
    const base = this.state.bases[this.state.current];
    if (UNITS[kind].medium === 'terre') return this.unitAt(base.q, base.r) ? null : base;
    // Les navires sont mis à l'eau au plus près de la base, à 3 cases au plus.
    const docks = this.state.cells
      .filter((c) => distance(c, base) <= NAVAL_SPAWN_RADIUS && this.waterAt(c.q, c.r) && !this.unitAt(c.q, c.r))
      .sort((a, b) => distance(a, base) - distance(b, base) || a.q - b.q || a.r - b.r);
    return docks.length ? { q: docks[0].q, r: docks[0].r } : null;
  }

  canProduce(kind: UnitKind): boolean {
    const s = this.state;
    return !s.over && !s.produced && s.stock[s.current] >= UNITS[kind].cost && this.spawnCell(kind) !== null;
  }

  produce(kind: UnitKind): Unit | null {
    if (!this.canProduce(kind)) return null;
    const at = this.spawnCell(kind)!;
    this.state.stock[this.state.current] -= UNITS[kind].cost;
    this.state.produced = true;
    const u = this.spawn(this.state.current, kind, at);
    u.moved = u.acted = true;
    this.onEvent?.({ t: 'produce', unit: u.id, at: { ...at }, base: { ...this.state.bases[this.state.current] } });
    return u;
  }

  // ------------------------------------------------------------ Ordres

  move(u: Unit, q: number, r: number): boolean {
    if (!this.reachable(u).has(key(q, r))) return false;
    const barge = this.bargeFor(u, q, r);
    const path = this.onEvent ? this.pathTo(u, q, r) : [];
    u.q = q;
    u.r = r;
    u.moved = true;
    if (barge) {
      // Embarquer termine l'activation.
      u.aboard = barge.id;
      u.acted = true;
    }
    this.onEvent?.({ t: 'move', unit: u.id, path, barge: barge ? barge.id : null });
    return true;
  }

  /** Annule un déplacement tant que l'unité n'a pas agi. */
  undoMove(u: Unit, from: Hex): void {
    if (u.acted || this.unitAt(from.q, from.r)) return;
    u.q = from.q;
    u.r = from.r;
    u.moved = false;
    this.onEvent?.({ t: 'undo', unit: u.id });
  }

  act(u: Unit, a: Action): boolean {
    if (!this.actions(u).includes(a) || a === 'attaquer' || a === 'debarquer') return false;
    if (a === 'extraire') {
      const d = this.depositAt(u.q, u.r)!;
      d.amount--;
      u.cargo++;
      this.onEvent?.({ t: 'extract', unit: u.id, at: { q: u.q, r: u.r }, left: d.amount, cargo: u.cargo });
    } else if (a === 'deposer') {
      this.state.stock[u.owner] += u.cargo;
      this.onEvent?.({ t: 'deposit', unit: u.id, base: { ...this.state.bases[u.owner] }, amount: u.cargo });
      u.cargo = 0;
    } else if (a === 'transferer') {
      const t = this.transferTarget(u)!;
      const n = Math.min(u.cargo, this.freeSlots(t));
      t.cargo += n;
      u.cargo -= n;
      this.onEvent?.({ t: 'transfer', unit: u.id, barge: t.id, amount: n });
    }
    this.wait(u);
    return true;
  }

  attack(att: Unit, def: Unit): AttackPreview | null {
    if (!this.targets(att).includes(def)) return null;
    const p = this.preview(att, def);
    def.hp -= p.damage;
    att.hp -= p.counter;
    const lost: number[] = [];
    for (const u of [def, att]) if (u.hp <= 0) lost.push(...this.destroy(u));
    if (att.hp > 0) this.wait(att);
    this.onEvent?.({ t: 'attack', att: att.id, def: def.id, damage: p.damage, counter: p.counter, lost });
    return p;
  }

  /** Débarque un passager sur une case de terre adjacente à la barge. */
  unload(barge: Unit, passenger: Unit, q: number, r: number): boolean {
    if (passenger.aboard !== barge.id || passenger.acted || barge.owner !== this.state.current) return false;
    if (!this.unloadCells(barge).some((h) => h.q === q && h.r === r)) return false;
    passenger.aboard = null;
    passenger.q = q;
    passenger.r = r;
    passenger.moved = passenger.acted = true;
    this.onEvent?.({ t: 'unload', unit: passenger.id, barge: barge.id, to: { q, r } });
    return true;
  }

  /** Termine l'activation de l'unité. */
  wait(u: Unit): void {
    u.moved = true;
    u.acted = true;
  }

  endTurn(): void {
    const s = this.state;
    if (s.over) return;
    // Prise de la base adverse : une unité de combat terrestre y termine son tour.
    const enemyBase = s.bases[s.current === 0 ? 1 : 0];
    const raider = this.unitAt(enemyBase.q, enemyBase.r);
    if (raider && raider.owner === s.current && RANGE[raider.kind] && UNITS[raider.kind].medium === 'terre') {
      return this.finish(s.current, 'capture');
    }
    if (s.current === 1) {
      if (s.round >= s.lastRound) return this.finish(null, 'score');
      const from = this.level();
      s.round++;
      if (this.level() !== from) this.onEvent?.({ t: 'tide', from, to: this.level() });
    }
    s.current = s.current === 0 ? 1 : 0;
    this.beginTurn();
  }

  private finish(winner: Player | null, reason: EndReason): void {
    const s = this.state;
    s.over = true;
    s.endReason = reason;
    if (reason === 'score') {
      const a = this.score(0);
      const b = this.score(1);
      s.winner = a === b ? null : a > b ? 0 : 1;
      this.onEvent?.({ t: 'takeoff' });
    } else s.winner = winner;
  }

  private beginTurn(): void {
    const p = this.state.current;
    this.state.stock[p] += BASE_INCOME;
    this.state.produced = false;
    for (const u of this.state.units) {
      if (u.owner !== p) continue;
      u.moved = false;
      u.acted = false;
    }
  }

  /** Retire l'unité et ses passagers ; rend leurs identifiants. */
  private destroy(u: Unit): number[] {
    const gone = [u.id, ...this.passengers(u).map((p) => p.id)];
    this.state.units = this.state.units.filter((o) => !gone.includes(o.id));
    return gone;
  }

  private spawn(owner: Player, kind: UnitKind, at: Hex): Unit {
    const u: Unit = { id: this.state.nextId++, owner, kind, q: at.q, r: at.r, hp: MAX_HP, cargo: 0, aboard: null, moved: false, acted: false };
    this.state.units.push(u);
    return u;
  }
}

function emptyState(seed: number, cells: Cell[], bases: [Hex, Hex], deposits: Deposit[]): GameState {
  return {
    version: 2, seed, cells, bases, deposits, units: [], round: 1, lastRound: LAST_ROUND, tideOffset: 0,
    current: 0, stock: [0, 0], produced: false, nextId: 1, over: false, winner: null, endReason: null,
  };
}

/** Met à niveau une sauvegarde du jalon 1. */
function migrate(s: Omit<GameState, 'version'> & { version: number }): GameState {
  if (s.version === 2) return s as GameState;
  const st = s as GameState;
  st.version = 2;
  st.lastRound ??= LAST_ROUND;
  st.tideOffset ??= 0;
  st.produced ??= false;
  st.winner ??= null;
  st.endReason ??= st.over ? 'score' : null;
  for (const u of st.units) {
    u.hp ??= MAX_HP;
    u.aboard ??= null;
  }
  return st;
}
