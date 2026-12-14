import { Action } from '../engine/game.js';
import { Hex } from '../engine/hex.js';
import { UnitKind } from '../engine/rules.js';

/**
 * Déroulé du tutoriel guidé sur la petite carte.
 * Chaque étape attend un geste précis ; le reste de l'interface est verrouillé.
 */

export type Expect =
  | { kind: 'continue' }
  | { kind: 'select'; unit: number }
  | { kind: 'move'; unit: number; to: Hex }
  | { kind: 'action'; unit: number; action: Action }
  | { kind: 'attack'; unit: number; target: number }
  | { kind: 'unload'; to: Hex }
  | { kind: 'produce'; what: UnitKind }
  | { kind: 'endTurn' };

export interface Step {
  text: string;
  mark?: Hex[];
  expect: Expect;
}

const BASE: Hex = { q: -3, r: 0 };
const ENEMY_BASE: Hex = { q: 3, r: 0 };
const FOREUSE = 1;
const RODEUR = 2;
const BARGE = 3;
const CIBLE = 4;

export const STEPS: Step[] = [
  // Tour 1
  { text: 'Voici ta base vermillon. Tout le minerai que tu y rapportes compte pour la victoire.', mark: [BASE], expect: { kind: 'continue' } },
  { text: 'En face, la base ocre. Termine ton tour avec une unité de combat dessus et tu gagnes sur-le-champ.', mark: [ENEMY_BASE], expect: { kind: 'continue' } },
  { text: 'Touche ta foreuse pour la sélectionner.', mark: [{ q: -4, r: 1 }], expect: { kind: 'select', unit: FOREUSE } },
  { text: 'Les cases éclaircies sont celles qu’elle peut atteindre. Envoie-la sur le gisement de minerai.', mark: [{ q: -2, r: -2 }], expect: { kind: 'move', unit: FOREUSE, to: { q: -2, r: -2 } } },
  { text: 'Touche « Extraire ». La foreuse charge 1 minerai : le losange sous elle se noircit.', expect: { kind: 'action', unit: FOREUSE, action: 'extraire' } },
  { text: 'Ton rôdeur, un blindé, doit traverser le chenal. Sélectionne-le.', mark: [{ q: -2, r: 0 }], expect: { kind: 'select', unit: RODEUR } },
  { text: 'Fais-le monter dans la barge : déplace-le directement sur elle.', mark: [{ q: -1, r: 0 }], expect: { kind: 'move', unit: RODEUR, to: { q: -1, r: 0 } } },
  { text: 'Les cases en pointillé changeront au prochain tour : la marée descend et va découvrir les récifs. Touche « Fin de tour ».', mark: [{ q: 2, r: -1 }, { q: 0, r: 2 }], expect: { kind: 'endTurn' } },
  // Tour 2
  { text: 'Marée basse : les récifs sont à sec. Ta base t’a rapporté 1 minerai, comme à chaque tour.', expect: { kind: 'continue' } },
  { text: 'Sélectionne ta foreuse.', mark: [{ q: -2, r: -2 }], expect: { kind: 'select', unit: FOREUSE } },
  { text: 'Ramène-la contre ta base.', mark: [{ q: -3, r: -1 }], expect: { kind: 'move', unit: FOREUSE, to: { q: -3, r: -1 } } },
  { text: 'Touche « Déposer à la base » : ton stock augmente, en haut de l’écran.', expect: { kind: 'action', unit: FOREUSE, action: 'deposer' } },
  { text: 'Sélectionne la barge qui porte ton rôdeur (carré vermillon sous elle).', mark: [{ q: -1, r: 0 }], expect: { kind: 'select', unit: BARGE } },
  { text: 'Traverse le chenal : place la barge contre la rive ennemie.', mark: [{ q: 1, r: 1 }], expect: { kind: 'move', unit: BARGE, to: { q: 1, r: 1 } } },
  { text: 'Touche « Débarquer ».', expect: { kind: 'action', unit: BARGE, action: 'debarquer' } },
  { text: 'Pose le rôdeur sur la plaine marquée, au contact de la foreuse ocre.', mark: [{ q: 2, r: 1 }], expect: { kind: 'unload', to: { q: 2, r: 1 } } },
  { text: 'Ta base produit une unité par tour, payée en minerai. Touche ta base, puis produis un mortier.', mark: [BASE], expect: { kind: 'produce', what: 'mortier' } },
  { text: 'Le mortier tire à 2 ou 3 cases, mais jamais le tour où il se déplace. Touche « Fin de tour ».', expect: { kind: 'endTurn' } },
  // Tour 3
  { text: 'La marée remonte et recouvre les récifs. Une unité terrestre recouverte est noyée et bloquée ; une barge à sec est échouée.', expect: { kind: 'continue' } },
  { text: 'Sélectionne ton rôdeur.', mark: [{ q: 2, r: 1 }], expect: { kind: 'select', unit: RODEUR } },
  { text: 'Touche « Attaquer », puis la foreuse ocre. Les dégâts s’affichent avant de confirmer : aucun hasard.', mark: [{ q: 2, r: 0 }], expect: { kind: 'attack', unit: RODEUR, target: CIBLE } },
  { text: 'Touché ! Les dégâts dépendent des PV de l’attaquant et de l’abri du terrain. Une foreuse ne riposte pas ; un blindé, si.', expect: { kind: 'continue' } },
  { text: 'Touche « Fin de tour ».', expect: { kind: 'endTurn' } },
  // Tour 4
  { text: 'La voie est libre. Sélectionne ton rôdeur.', mark: [{ q: 2, r: 1 }], expect: { kind: 'select', unit: RODEUR } },
  { text: 'Entre dans la base ocre.', mark: [ENEMY_BASE], expect: { kind: 'move', unit: RODEUR, to: ENEMY_BASE } },
  { text: 'Touche « Fin de tour » pour prendre la base.', expect: { kind: 'endTurn' } },
];

export const OUTRO =
  'Base prise, victoire ! En partie normale, vous avez 20 tours à deux. Si personne ne prend de base, celle qui a le plus de minerai en stock gagne (plus 1 point par unité rentrée).';
