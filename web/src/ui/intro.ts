import { UNITS, UnitKind } from '../engine/rules.js';
import { PLAYER_COLOR, drawBaseIcon, drawDepositIcon, drawTile, drawUnitIcon } from './render.js';

/**
 * Écrans d'explication avant la première partie : le but, la marée,
 * les unités, le déroulé d'un tour, la victoire. Chaque écran a sa vignette encrée.
 */

interface Slide {
  title: string;
  text: string;
  /** Vignette : dessin en unités « rayon d'hexagone », centrée sur (0, 0). */
  draw: (ctx: CanvasRenderingContext2D) => void;
  /** Largeur et hauteur de la vignette, en rayons d'hexagone. */
  w: number;
  h: number;
}

const S3 = Math.sqrt(3);

const SLIDES: Slide[] = [
  {
    title: 'Ruée sur une planète à marées',
    text: 'Deux équipes de prospection, vermillon et ocre, se disputent les gisements de minerai. Vous avez 20 tours pour en extraire le plus possible et le rapporter à votre base avant qu’elle ne décolle.',
    w: 9, h: 3,
    draw(ctx) {
      drawTile(ctx, 'plaine', false, -3 * S3 / 2 - 0.4, 0, 3);
      drawBaseIcon(ctx, 0, -3 * S3 / 2 - 0.4, 0);
      drawTile(ctx, 'plaine', false, -S3 / 2, 0, 5);
      drawUnitIcon(ctx, 'foreuse', 0, -S3 / 2, 0);
      drawTile(ctx, 'plaine', false, S3 / 2, 0, 7);
      drawDepositIcon(ctx, S3 / 2, 0, 4);
      drawTile(ctx, 'mer', true, 3 * S3 / 2 + 0.4, 0, 9);
    },
  },
  {
    title: 'La marée redessine la carte',
    text: 'La marée suit un cycle de 4 tours : basse, montante, haute, descendante. La mer ne bouge jamais ; les récifs ne sont à sec qu’à marée basse ; les marais sont noyés à marée haute. Les cases en pointillé changent au tour suivant.',
    w: 9, h: 3,
    draw(ctx) {
      const xs = [-3 * S3 / 2 - 0.3, -S3 / 2 - 0.1, S3 / 2 + 0.1, 3 * S3 / 2 + 0.3];
      drawTile(ctx, 'recif', false, xs[0], 0, 2);
      drawTile(ctx, 'recif', true, xs[1], 0, 4);
      drawTile(ctx, 'marais', false, xs[2], 0, 6);
      drawTile(ctx, 'marais', true, xs[3], 0, 8);
      label(ctx, 'récif à sec', xs[0], 1.4);
      label(ctx, 'récif noyé', xs[1], 1.4);
      label(ctx, 'marais à sec', xs[2], 1.4);
      label(ctx, 'marais noyé', xs[3], 1.4);
    },
  },
  {
    title: 'Pris par la mer',
    text: 'Une unité terrestre recouverte par la marée est noyée ; un navire posé à sec est échoué. Rien n’est détruit, mais l’unité reste bloquée sans riposter jusqu’à ce que la marée la libère. Anticipez !',
    w: 6, h: 3,
    draw(ctx) {
      drawTile(ctx, 'marais', true, -S3 / 2 - 0.3, 0, 4);
      drawUnitIcon(ctx, 'rodeur', 0, -S3 / 2 - 0.3, 0);
      strike(ctx, -S3 / 2 - 0.3, 0);
      drawTile(ctx, 'recif', false, S3 / 2 + 0.3, 0, 6);
      drawUnitIcon(ctx, 'barge', 1, S3 / 2 + 0.3, 0);
      strike(ctx, S3 / 2 + 0.3, 0);
      label(ctx, 'noyée', -S3 / 2 - 0.3, 1.4);
      label(ctx, 'échouée', S3 / 2 + 0.3, 1.4);
    },
  },
  {
    title: 'Cinq unités, un rôle chacune',
    text: (['foreuse', 'rodeur', 'mortier', 'barge', 'vedette'] as UnitKind[])
      .map((k) => `<b>${UNITS[k].label}</b> (${UNITS[k].cost} minerais) : ${UNITS[k].role}`)
      .join('<br>'),
    w: 11, h: 2.6,
    draw(ctx) {
      (['foreuse', 'rodeur', 'mortier', 'barge', 'vedette'] as UnitKind[]).forEach((k, i) => {
        const x = (i - 2) * 2.1;
        drawTile(ctx, UNITS[k].medium === 'eau' ? 'mer' : 'plaine', UNITS[k].medium === 'eau', x, 0, i + 1);
        drawUnitIcon(ctx, k, 0, x, 0);
      });
    },
  },
  {
    title: 'Un tour de jeu',
    text: 'Chaque unité se déplace une fois, puis agit une fois : extraire, déposer, attaquer, embarquer ou débarquer. Votre base rapporte 1 minerai par tour et produit au plus une unité par tour. Le minerai sert à produire… ou à marquer des points.',
    w: 6, h: 3,
    draw(ctx) {
      drawTile(ctx, 'plaine', false, -S3 / 2 - 0.3, 0, 2);
      drawUnitIcon(ctx, 'foreuse', 0, -S3 / 2 - 0.3, 0);
      drawTile(ctx, 'plaine', false, S3 / 2 + 0.3, 0, 3);
      drawDepositIcon(ctx, S3 / 2 + 0.3, 0, 3);
      arrow(ctx, -0.5, 0, 0.5, 0);
    },
  },
  {
    title: 'Deux façons de gagner',
    text: 'Au tour 20, les bases décollent : le score vaut le minerai en stock plus 1 point par unité à 2 cases ou moins de sa base. Ou bien, victoire immédiate : terminez votre tour avec une unité de combat sur la base adverse. Le combat n’a aucun hasard : les dégâts sont annoncés avant de confirmer.',
    w: 6, h: 3,
    draw(ctx) {
      drawTile(ctx, 'plaine', false, -S3 / 2 - 0.3, 0, 2);
      drawUnitIcon(ctx, 'rodeur', 0, -S3 / 2 - 0.3, 0);
      drawTile(ctx, 'plaine', false, S3 / 2 + 0.3, 0, 3);
      drawBaseIcon(ctx, 1, S3 / 2 + 0.3, 0);
      arrow(ctx, -0.5, 0, 0.5, 0);
    },
  },
];

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  ctx.fillStyle = '#fff';
  ctx.font = '0.36px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function strike(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-Math.PI / 4);
  ctx.fillStyle = '#111';
  ctx.fillRect(-0.6, -0.07, 1.2, 0.14);
  ctx.restore();
}

function arrow(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#fff';
  ctx.lineWidth = 0.12;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1 - 0.2, y1);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x1 - 0.3, y1 - 0.2);
  ctx.lineTo(x1 - 0.3, y1 + 0.2);
  ctx.closePath();
  ctx.fill();
}

/** Affiche les écrans ; `onDone(true)` si le joueur choisit d'enchaîner sur la carte guidée. */
export function showIntro(root: HTMLElement, onDone: (practice: boolean) => void): void {
  let i = 0;
  root.hidden = false;
  const render = () => {
    const s = SLIDES[i];
    const last = i === SLIDES.length - 1;
    root.innerHTML =
      '<div class="panel intro">' +
      `<p class="count">${i + 1} / ${SLIDES.length}</p>` +
      '<canvas class="vignette"></canvas>' +
      `<h1 style="--c:${PLAYER_COLOR[0]}">${s.title}</h1>` +
      `<p class="text">${s.text}</p>` +
      '<div class="row center">' +
      (i > 0 ? '<button data-k="prev">Précédent</button>' : '<button data-k="skip">Passer</button>') +
      (last ? '<button data-k="play" class="inv">Essayer sur une petite carte</button>' : '<button data-k="next" class="inv">Suivant</button>') +
      '</div></div>';
    const cv = root.querySelector('canvas')!;
    const dpr = window.devicePixelRatio || 1;
    const cssH = Math.min(150, window.innerHeight * 0.22);
    const scale = cssH / s.h;
    cv.style.height = cssH + 'px';
    cv.style.width = s.w * scale + 'px';
    cv.width = Math.round(s.w * scale * dpr);
    cv.height = Math.round(cssH * dpr);
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, cv.width / 2, cv.height / 2);
    ctx.lineJoin = ctx.lineCap = 'round';
    s.draw(ctx);
  };
  root.onclick = (e) => {
    const k = (e.target as HTMLElement).dataset?.k;
    if (k === 'prev') i--;
    else if (k === 'next') i++;
    else if (k === 'skip' || k === 'play') {
      root.hidden = true;
      root.onclick = null;
      onDone(k === 'play');
      return;
    } else return;
    render();
  };
  render();
}
