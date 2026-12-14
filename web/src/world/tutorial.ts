import { Scenario } from '../engine/game.js';
import { Terrain } from '../engine/rules.js';
import { Cell, Deposit } from './mapgen.js';

/**
 * Carte réduite du tutoriel : 5 rangées, un chenal entre les deux camps.
 * Chaque rangée est écrite de gauche à droite ; les rangées impaires sont
 * décalées d'un demi-hexagone vers la droite.
 *   .  plaine   ~ mer   , récif   " marais   ^ crête
 *   B  base vermillon   b base ocre   $ gisement sur plaine
 */
const ROWS: { r: number; q0: number; line: string }[] = [
  { r: -2, q0: -3, line: '.$.~~~..^' },
  { r: -1, q0: -3, line: '...~~,..' },
  { r: 0, q0: -4, line: '.B.~~~.b.' },
  { r: 1, q0: -4, line: '...~~~..' },
  { r: 2, q0: -5, line: '^."~~,".' + '.' },
];

const TERRAIN: Record<string, Terrain> = { '.': 'plaine', '~': 'mer', ',': 'recif', '"': 'marais', '^': 'crete', B: 'plaine', b: 'plaine', $: 'plaine' };

export function tutorialScenario(): Scenario {
  const cells: Cell[] = [];
  const deposits: Deposit[] = [];
  const bases: [{ q: number; r: number }, { q: number; r: number }] = [{ q: 0, r: 0 }, { q: 0, r: 0 }];
  for (const row of ROWS) {
    [...row.line].forEach((ch, i) => {
      const q = row.q0 + i;
      cells.push({ q, r: row.r, t: TERRAIN[ch] });
      if (ch === 'B') bases[0] = { q, r: row.r };
      if (ch === 'b') bases[1] = { q, r: row.r };
      if (ch === '$') deposits.push({ q, r: row.r, amount: 3 });
    });
  }
  return {
    cells,
    bases,
    deposits,
    // Identifiants attribués dans l'ordre : 1 foreuse, 2 rôdeur, 3 barge, 4 foreuse ocre.
    units: [
      { owner: 0, kind: 'foreuse', q: -4, r: 1 },
      { owner: 0, kind: 'rodeur', q: -2, r: 0 },
      { owner: 0, kind: 'barge', q: -1, r: 0 },
      { owner: 1, kind: 'foreuse', q: 2, r: 0 },
    ],
    stock: [3, 3],
    // Tour 1 : marée descendante, tour 2 : basse, tour 3 : montante, tour 4 : haute.
    tideOffset: 3,
    lastRound: 8,
  };
}
