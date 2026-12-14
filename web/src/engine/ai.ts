import { Game, Player, Unit } from './game.js';
import { Hex, distance, key, neighbors } from './hex.js';
import { PASSENGER_SLOTS, RANGE, UNITS, UnitKind, isIndirect, isWater } from './rules.js';

/**
 * IA simple (jalon 3) : pure et déterministe, sans hasard.
 * Elle joue le tour du joueur courant unité par unité ; c'est un générateur
 * pour que l'interface puisse redessiner la carte entre deux ordres.
 *
 * Priorités : prendre la base adverse si possible, frapper là où l'échange
 * est favorable, récolter et rapporter le minerai, ne jamais finir son tour
 * sur une case que la marée va recouvrir.
 */

/** Ordre de jeu : les mortiers tirent avant que les autres ne bougent. */
const ORDER: UnitKind[] = ['mortier', 'rodeur', 'vedette', 'foreuse', 'barge'];

/** Valeur d'une unité, pour juger un échange de coups. */
const VALUE: Record<UnitKind, number> = { foreuse: 3, rodeur: 3, mortier: 4, barge: 3, vedette: 4 };

export function* aiTurn(game: Game): Generator<string, void, void> {
  const me = game.state.current;
  const produced = produce(game, me);
  if (produced) yield produced;
  const mine = () => game.state.units.filter((u) => u.owner === me && u.aboard === null);
  for (const kind of ORDER) {
    for (const u of mine().filter((x) => x.kind === kind)) {
      if (!game.unitById(u.id) || !game.isReady(u)) continue;
      const log = kind === 'foreuse' ? playDrill(game, u) : kind === 'barge' ? playBarge(game, u) : playFighter(game, u);
      if (log) yield log;
    }
  }
}

// ---------------------------------------------------------------- Production

function produce(game: Game, me: Player): string | null {
  const s = game.state;
  const units = s.units.filter((u) => u.owner === me);
  const count = (k: UnitKind) => units.filter((u) => u.kind === k).length;
  const base = s.bases[me];
  const threat = s.units.some((u) => u.owner !== me && RANGE[u.kind] && distance(u, base) <= 4);
  const late = s.round >= s.lastRound - 5;
  let want: UnitKind | null = null;
  if (threat) want = 'rodeur';
  else if (late) want = null; // fin de partie : on garde le minerai pour le score
  else if (count('foreuse') < 3) want = 'foreuse';
  else if (count('rodeur') < 2) want = 'rodeur';
  else if (count('mortier') < 1) want = 'mortier';
  else if (s.stock[me] >= 8) want = 'rodeur';
  if (!want || !game.canProduce(want)) return null;
  game.produce(want);
  return `produit ${UNITS[want].label.toLowerCase()}`;
}

// ---------------------------------------------------------------- Aides

/** Exécute `fn` comme si l'unité était sur la case h. */
function at<T>(u: Unit, h: Hex, fn: () => T): T {
  const q = u.q, r = u.r;
  u.q = h.q;
  u.r = h.r;
  try {
    return fn();
  } finally {
    u.q = q;
    u.r = r;
  }
}

/** La case sera-t-elle sûre au prochain tour (pas noyée, pas échouée) ? */
function safeNextTide(game: Game, u: Unit, h: Hex): boolean {
  const water = game.waterAt(h.q, h.r, game.state.round + 1);
  return UNITS[u.kind].medium === 'terre' ? !water : water;
}

/** Cases d'arrivée possibles (case actuelle comprise), embarquement exclu. */
function destinations(game: Game, u: Unit): Hex[] {
  const out: Hex[] = [{ q: u.q, r: u.r }];
  for (const k of game.reachable(u).keys()) {
    const [q, r] = k.split(',').map(Number);
    if (!game.bargeFor(u, q, r)) out.push({ q, r });
  }
  return out;
}

/** Meilleure case pour se rapprocher de `goal` (distance à vol d'oiseau, marée prise en compte). */
function stepToward(game: Game, u: Unit, goal: Hex): Hex {
  let best: Hex = { q: u.q, r: u.r };
  let bestScore = Infinity;
  for (const h of destinations(game, u)) {
    const score = distance(h, goal) * 10 + (safeNextTide(game, u, h) ? 0 : 25) + (h.q === u.q && h.r === u.r ? 1 : 0);
    if (score < bestScore || (score === bestScore && key(h.q, h.r) < key(best.q, best.r))) {
      best = h;
      bestScore = score;
    }
  }
  return best;
}

function moveTo(game: Game, u: Unit, h: Hex): void {
  if (h.q !== u.q || h.r !== u.r) game.move(u, h.q, h.r);
}

// ---------------------------------------------------------------- Combattants

function playFighter(game: Game, u: Unit): string | null {
  const s = game.state;
  const me = u.owner;
  const enemyBase = s.bases[me === 0 ? 1 : 0];
  const ownBase = s.bases[me];

  // 1. Prise de base : une unité terrestre qui peut y entrer y va.
  if (UNITS[u.kind].medium === 'terre' && game.reachable(u).has(key(enemyBase.q, enemyBase.r))) {
    game.move(u, enemyBase.q, enemyBase.r);
    game.wait(u);
    return `${label(u)} entre dans la base adverse`;
  }

  // 2. Meilleure attaque : depuis la case actuelle (mortier) ou depuis une case atteignable.
  let best: { from: Hex; target: Unit; score: number } | null = null;
  const froms = isIndirect(u.kind) ? [{ q: u.q, r: u.r }] : destinations(game, u);
  for (const from of froms) {
    at(u, from, () => {
      // Les cibles sont calculées comme si l'unité n'avait pas encore bougé.
      for (const t of game.targets(u)) {
        const p = game.preview(u, t);
        const kill = p.damage >= t.hp;
        let score = (p.damage / 10) * VALUE[t.kind] * 10 - (p.counter / 10) * VALUE[u.kind] * 10 + (kill ? 15 : 0);
        if (!safeNextTide(game, u, from)) score -= 20;
        if (!best || score > best.score) best = { from, target: t, score };
      }
    });
  }
  const chosen = best as { from: Hex; target: Unit; score: number } | null;
  if (chosen && chosen.score > 0) {
    moveTo(game, u, chosen.from);
    game.attack(u, chosen.target);
    return `${label(u)} attaque`;
  }
  if (isIndirect(u.kind) && u.moved) return null;

  // 3. Déplacement : défendre la base menacée, sinon marcher sur l'ennemi le plus proche ou sa base.
  const enemies = s.units.filter((o) => o.owner !== me && o.aboard === null);
  // Pas de chemin terrestre vers la base adverse : on rejoint une barge.
  if (UNITS[u.kind].medium === 'terre' && !isIndirect(u.kind) && !landConnected(game, u, enemyBase)) {
    const barge = ferryFor(game, u);
    if (barge) {
      if (game.reachable(u).has(key(barge.q, barge.r))) {
        game.move(u, barge.q, barge.r);
        return `${label(u)} embarque`;
      }
      moveTo(game, u, stepToward(game, u, barge));
      game.wait(u);
      return `${label(u)} rejoint la barge`;
    }
  }
  const threat = enemies.filter((o) => distance(o, ownBase) <= 4).sort((a, b) => distance(a, u) - distance(b, u))[0];
  let goal: Hex = enemyBase;
  if (threat) goal = threat;
  else if (UNITS[u.kind].medium === 'eau') {
    const ships = enemies.filter((o) => UNITS[o.kind].medium === 'eau');
    goal = ships.sort((a, b) => distance(a, u) - distance(b, u))[0] ?? enemyBase;
  } else {
    const prey = enemies.filter((o) => o.kind === 'foreuse').sort((a, b) => distance(a, u) - distance(b, u))[0];
    if (prey && distance(prey, u) < distance(enemyBase, u)) goal = prey;
  }
  // Le mortier reste en retrait : il s'arrête à portée de tir.
  if (isIndirect(u.kind) && distance(u, goal) <= RANGE[u.kind]!.max + 1) {
    game.wait(u);
    return null;
  }
  moveTo(game, u, stepToward(game, u, goal));
  if (!isIndirect(u.kind)) {
    // Après le déplacement, une cible favorable peut être à portée.
    const t = game.targets(u).find((o) => game.preview(u, o).counter <= game.preview(u, o).damage);
    if (t) {
      game.attack(u, t);
      return `${label(u)} attaque`;
    }
  }
  if (game.unitById(u.id)) game.wait(u);
  return `${label(u)} avance`;
}

// ---------------------------------------------------------------- Foreuses

function playDrill(game: Game, u: Unit): string | null {
  const s = game.state;
  const base = s.bases[u.owner];
  const late = s.round >= s.lastRound - 3;

  if (game.actions(u).includes('deposer') && (u.cargo >= 2 || late || !game.depositAt(u.q, u.r))) {
    game.act(u, 'deposer');
    return 'foreuse dépose du minerai';
  }
  const roundsLeft = s.lastRound - s.round;
  if (u.cargo >= UNITS.foreuse.cargo || (u.cargo > 0 && (late || distance(u, base) / 2 + 1 >= roundsLeft))) {
    // Retour à la base : la case atteignable la plus proche d'elle.
    moveTo(game, u, stepToward(game, u, base));
    if (game.actions(u).includes('deposer')) game.act(u, 'deposer');
    else game.wait(u);
    return 'foreuse rentre';
  }
  if (game.actions(u).includes('extraire')) {
    game.act(u, 'extraire');
    return 'foreuse extrait';
  }
  // Gisement le plus proche, à sec, que n'occupe pas déjà une autre foreuse.
  const taken = new Set(s.units.filter((o) => o !== u && o.kind === 'foreuse').map((o) => key(o.q, o.r)));
  // On préfère un gisement à sec maintenant ; un gisement noyé coûte un détour pondéré.
  const cost = (d: Hex) => distance(d, u) + (game.waterAt(d.q, d.r) ? 4 : 0) + distance(d, base) * 0.3;
  const targets = s.deposits
    .filter((d) => d.amount > 0 && !taken.has(key(d.q, d.r)))
    .sort((a, b) => cost(a) - cost(b) || key(a.q, a.r).localeCompare(key(b.q, b.r)));
  const goal = targets[0];
  if (!goal) {
    moveTo(game, u, stepToward(game, u, base));
    game.wait(u);
    return 'foreuse rentre';
  }
  const reach = game.reachable(u);
  if (reach.has(key(goal.q, goal.r)) && safeNextTide(game, u, goal)) {
    game.move(u, goal.q, goal.r);
    if (game.actions(u).includes('extraire')) game.act(u, 'extraire');
    else game.wait(u);
    return 'foreuse extrait';
  }
  moveTo(game, u, stepToward(game, u, goal));
  game.wait(u);
  return 'foreuse avance';
}

// ---------------------------------------------------------------- Barges

function playBarge(game: Game, u: Unit): string | null {
  const s = game.state;
  const base = s.bases[u.owner];
  const enemyBase = s.bases[u.owner === 0 ? 1 : 0];
  const aboard = game.passengers(u);
  if (aboard.length) {
    // Traversée : on se rapproche de la base adverse puis on débarque au plus près.
    moveTo(game, u, stepToward(game, u, enemyBase));
    const cells = game.unloadCells(u).sort((a, b) => distance(a, enemyBase) - distance(b, enemyBase) || key(a.q, a.r).localeCompare(key(b.q, b.r)));
    let landed = 0;
    for (const p of aboard) {
      const c = cells.find((h) => !game.unitAt(h.q, h.r) && landConnected(game, h, enemyBase));
      if (!c || p.acted) continue;
      game.unload(u, p, c.q, c.r);
      landed++;
    }
    game.wait(u);
    return landed ? 'barge débarque des troupes' : 'barge traverse';
  }
  // Une unité attend d'être transportée : on va la chercher.
  const waiting = s.units
    .filter((o) => o.owner === u.owner && o.aboard === null && RANGE[o.kind] && !isIndirect(o.kind) && UNITS[o.kind].medium === 'terre' && !landConnected(game, o, enemyBase))
    .sort((a, b) => distance(a, u) - distance(b, u))[0];
  if (waiting && game.freeSlots(u) >= PASSENGER_SLOTS && u.cargo === 0) {
    if (distance(u, waiting) > 1) moveTo(game, u, stepToward(game, u, waiting));
    game.wait(u);
    return 'barge vient chercher des troupes';
  }
  if (game.actions(u).includes('deposer')) {
    game.act(u, 'deposer');
    return 'barge dépose du minerai';
  }
  if (u.cargo > 0) {
    moveTo(game, u, stepToward(game, u, base));
    if (game.actions(u).includes('deposer')) game.act(u, 'deposer');
    else game.wait(u);
    return 'barge rentre';
  }
  game.wait(u);
  return null;
}

function label(u: Unit): string {
  return UNITS[u.kind].label.toLowerCase();
}

/** Barge alliée qui a de la place pour une unité. */
function ferryFor(game: Game, u: Unit): Unit | undefined {
  return game.state.units
    .filter((b) => b.owner === u.owner && b.kind === 'barge' && b.aboard === null && game.freeSlots(b) >= PASSENGER_SLOTS && b.cargo === 0)
    .sort((a, b) => distance(a, u) - distance(b, u))[0];
}

/** Existe-t-il un chemin par la terre (marée moyenne) entre deux cases ? */
function landConnected(game: Game, from: Hex, to: Hex): boolean {
  const dry = (h: Hex) => {
    const t = game.terrainAt(h.q, h.r);
    return t !== undefined && !isWater(t, 1);
  };
  const seen = new Set([key(from.q, from.r)]);
  const todo: Hex[] = [from];
  while (todo.length) {
    const h = todo.pop()!;
    if (h.q === to.q && h.r === to.r) return true;
    for (const n of neighbors(h)) {
      const k = key(n.q, n.r);
      if (seen.has(k) || !dry(n)) continue;
      seen.add(k);
      todo.push(n);
    }
  }
  return false;
}
