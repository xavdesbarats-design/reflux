import { Game, Unit } from '../engine/game.js';
import { Hex, hexToPixel } from '../engine/hex.js';
import { MAX_HP, Terrain, UNITS, UnitKind } from '../engine/rules.js';
import { image } from './assets.js';
import { GROUT, drawTerrain, roundedHex, tileArt, variantOf } from './tiles.js';

/**
 * Rendu canvas, style anime : tuiles aux couleurs vives et coins arrondis,
 * unités cernées d'un trait sombre, une couleur par camp. Les images générées
 * (voir `assets.ts`) remplacent les versions dessinées dès qu'elles sont chargées.
 * L'unité de longueur du monde est le rayon d'un hexagone.
 */

export const PLAYER_COLOR = ['#d8432a', '#e3a21a'];
export const PLAYER_NAME = ['Vermillon', 'Ocre'];

const INK = '#1d1f2b';

export interface Camera {
  /** Centre de la vue, en unités monde. */
  x: number;
  y: number;
  /** Pixels (physiques) par unité monde. */
  scale: number;
}

export interface Overlay {
  selected: Unit | null;
  reachable: Map<string, number>;
  /** Unités adverses attaquables par l'unité sélectionnée. */
  targets: Unit[];
  /** Cible dont on affiche l'aperçu des dégâts. */
  aimed: Unit | null;
  /** Cases de débarquement possibles. */
  unload: Hex[];
  /** Cases désignées par le tutoriel. */
  marks: Hex[];
}

export class Renderer {
  constructor(private ctx: CanvasRenderingContext2D) {}

  worldToScreen(cam: Camera, x: number, y: number): { x: number; y: number } {
    const c = this.ctx.canvas;
    return { x: (x - cam.x) * cam.scale + c.width / 2, y: (y - cam.y) * cam.scale + c.height / 2 };
  }

  screenToWorld(cam: Camera, sx: number, sy: number): { x: number; y: number } {
    const c = this.ctx.canvas;
    return { x: (sx - c.width / 2) / cam.scale + cam.x, y: (sy - c.height / 2) / cam.scale + cam.y };
  }

  draw(game: Game, cam: Camera, ov: Overlay): void {
    const ctx = this.ctx;
    const c = ctx.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#121822';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(cam.scale, 0, 0, cam.scale, c.width / 2 - cam.x * cam.scale, c.height / 2 - cam.y * cam.scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const s = game.state;
    const next = s.round + 1;
    // 1. Joints : un fond sombre sous toute la carte
    ctx.beginPath();
    for (const cell of s.cells) {
      const p = hexToPixel(cell.q, cell.r);
      hexSubPath(ctx, p.x, p.y, 1.02);
    }
    ctx.fillStyle = GROUT;
    ctx.fill();
    ctx.lineWidth = 0.08;
    ctx.strokeStyle = GROUT;
    ctx.stroke();

    // 2. Tuiles arrondies, 3 variantes par terrain
    for (const cell of s.cells) {
      const p = hexToPixel(cell.q, cell.r);
      drawTerrain(ctx, tileArt(cell.t, game.waterAt(cell.q, cell.r)), variantOf(cell.q, cell.r), p.x, p.y);
    }

    // 3. Annonce de la marée : cases qui changent au prochain tour
    if (next <= 20) {
      ctx.save();
      ctx.setLineDash([0.16, 0.14]);
      ctx.lineWidth = 0.06;
      for (const cell of s.cells) {
        const now = game.waterAt(cell.q, cell.r);
        const later = game.waterAt(cell.q, cell.r, next);
        if (now === later) continue;
        const p = hexToPixel(cell.q, cell.r);
        roundedHex(ctx, p.x, p.y, 0.78, 0.14);
        ctx.strokeStyle = later ? '#0b4f9c' : '#fff';
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Bases et gisements
    s.bases.forEach((b, i) => drawBase(ctx, hexToPixel(b.q, b.r), PLAYER_COLOR[i]));
    for (const d of s.deposits) {
      if (d.amount <= 0) continue;
      const p = hexToPixel(d.q, d.r);
      drawDeposit(ctx, p.x, p.y, d.amount, game.waterAt(d.q, d.r));
    }

    // 5. Cases atteignables
    for (const k of ov.reachable.keys()) {
      const [q, r] = k.split(',').map(Number);
      const p = hexToPixel(q, r);
      roundedHex(ctx, p.x, p.y, 0.86, 0.15);
      ctx.fillStyle = 'rgba(255,255,255,.42)';
      ctx.fill();
      ctx.lineWidth = 0.07;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }

    // 5 bis. Cases de débarquement
    for (const h of ov.unload) {
      const p = hexToPixel(h.q, h.r);
      roundedHex(ctx, p.x, p.y, 0.86, 0.15);
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.fill();
      ctx.lineWidth = 0.1;
      ctx.setLineDash([0.2, 0.12]);
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 6. Unités (les passagers d'une barge ne sont pas dessinés)
    for (const u of s.units) {
      if (u.aboard !== null) continue;
      const p = hexToPixel(u.q, u.r);
      const tired = u.owner === s.current && u.acted;
      const passengers = s.units.filter((o) => o.aboard === u.id).length;
      drawUnit(ctx, u, p.x, p.y, tired, game.isStranded(u), passengers);
    }

    // 7. Cibles : réticule encré
    for (const t of ov.targets) {
      const p = hexToPixel(t.q, t.r);
      reticle(ctx, p.x, p.y, t === ov.aimed);
    }

    // 8. Repères du tutoriel : double anneau et flèche
    for (const h of ov.marks) {
      const p = hexToPixel(h.q, h.r);
      roundedHex(ctx, p.x, p.y, 1.0, 0.18);
      ctx.lineWidth = 0.22;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.lineWidth = 0.09;
      ctx.setLineDash([0.22, 0.12]);
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - 1.05);
      ctx.lineTo(p.x - 0.32, p.y - 1.6);
      ctx.lineTo(p.x + 0.32, p.y - 1.6);
      ctx.closePath();
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 0.07;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
    if (ov.selected) {
      const p = hexToPixel(ov.selected.q, ov.selected.r);
      roundedHex(ctx, p.x, p.y, 0.93, 0.16);
      ctx.lineWidth = 0.16;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      roundedHex(ctx, p.x, p.y, 0.93, 0.16);
      ctx.lineWidth = 0.07;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------- Primitives

function hexSubPath(ctx: CanvasRenderingContext2D, x: number, y: number, R: number): void {
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    const px = x + R * Math.cos(a);
    const py = y + R * Math.sin(a);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function hexPath(ctx: CanvasRenderingContext2D, x: number, y: number, R: number): void {
  ctx.beginPath();
  hexSubPath(ctx, x, y, R);
}


function drawBase(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, color: string): void {
  const img = image(`base_${PLAYER_COLOR.indexOf(color)}.png`);
  if (img) {
    ctx.drawImage(img, p.x - 0.95, p.y - 0.95, 1.9, 1.9);
    return;
  }
  hexPath(ctx, p.x, p.y, 0.9);
  ctx.fillStyle = INK;
  ctx.fill();
  hexPath(ctx, p.x, p.y, 0.62);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 0.08;
  ctx.strokeStyle = '#fff';
  ctx.stroke();
  // Aire de décollage
  ctx.beginPath();
  ctx.arc(p.x, p.y, 0.28, 0, Math.PI * 2);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.beginPath();
  for (let i = 0; i < 3; i++) {
    const a = (Math.PI * 2 * i) / 3 - Math.PI / 2;
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + Math.cos(a) * 0.28, p.y + Math.sin(a) * 0.28);
  }
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 0.06;
  ctx.stroke();
}

function drawDeposit(ctx: CanvasRenderingContext2D, x: number, y: number, amount: number, submerged: boolean): void {
  ctx.save();
  if (submerged) ctx.globalAlpha = 0.5;
  const img = image('gisement.png');
  if (img) ctx.drawImage(img, x - 0.62, y - 0.62, 1.24, 1.24);
  else drawCrystals(ctx, x, y);
  ctx.restore();
  // Quantité restante
  ctx.beginPath();
  ctx.arc(x + 0.42, y + 0.42, 0.2, 0, Math.PI * 2);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.lineWidth = 0.05;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = 'bold 0.28px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(amount), x + 0.42, y + 0.44);
}

function drawCrystals(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  // Cristaux facettés
  const crystals: [number, number, number][] = [[-0.22, 0.05, 0.32], [0.05, -0.08, 0.42], [0.28, 0.1, 0.28]];
  for (const [dx, dy, h] of crystals) {
    const cx = x + dx;
    const cy = y + dy;
    ctx.beginPath();
    ctx.moveTo(cx, cy - h);
    ctx.lineTo(cx + h * 0.4, cy);
    ctx.lineTo(cx, cy + h * 0.45);
    ctx.lineTo(cx - h * 0.4, cy);
    ctx.closePath();
    ctx.fillStyle = '#8b5cf6';
    ctx.fill();
    ctx.lineWidth = 0.04;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - h);
    ctx.lineTo(cx, cy + h * 0.45);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 0.025;
    ctx.stroke();
  }
}

/** Silhouettes vues de dessus, couleur du camp, contour encré. */
function drawUnit(ctx: CanvasRenderingContext2D, u: Unit, x: number, y: number, tired: boolean, stranded: boolean, passengers = 0): void {
  ctx.save();
  ctx.translate(x, y);
  if (tired) ctx.globalAlpha = 0.45;
  const sprite = image(`units/${u.kind}_${u.owner}.png`);
  if (sprite) {
    // Les images regardent vers la droite ; l'ocre regarde vers la gauche.
    // Ombre douce au sol, puis le véhicule à la taille de la case.
    ctx.beginPath();
    ctx.ellipse(0.04, 0.3, 0.68, 0.24, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    ctx.fill();
    if (u.owner === 1) ctx.scale(-1, 1);
    ctx.drawImage(sprite, -0.84, -0.84, 1.68, 1.68);
    ctx.restore();
    drawUnitBadges(ctx, u, x, y, stranded, passengers);
    return;
  }
  if (u.owner === 1) ctx.rotate(Math.PI);
  ctx.fillStyle = PLAYER_COLOR[u.owner];
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.07;
  if (u.kind === 'foreuse') {
    roundRect(ctx, -0.38, -0.26, 0.56, 0.52, 0.08);
    ctx.fill();
    ctx.stroke();
    // Chenilles
    ctx.fillStyle = INK;
    ctx.fillRect(-0.42, -0.36, 0.64, 0.1);
    ctx.fillRect(-0.42, 0.26, 0.64, 0.1);
    // Foret
    ctx.beginPath();
    ctx.moveTo(0.18, -0.18);
    ctx.lineTo(0.55, 0);
    ctx.lineTo(0.18, 0.18);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.stroke();
  } else if (u.kind === 'rodeur') {
    roundRect(ctx, -0.42, -0.3, 0.78, 0.6, 0.1);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fillRect(-0.46, -0.4, 0.86, 0.1);
    ctx.fillRect(-0.46, 0.3, 0.86, 0.1);
    ctx.beginPath();
    ctx.arc(-0.04, 0, 0.18, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0.12, 0);
    ctx.lineTo(0.6, 0);
    ctx.lineWidth = 0.1;
    ctx.stroke();
  } else if (u.kind === 'mortier') {
    // Châssis court, plateforme ronde et long tube
    roundRect(ctx, -0.4, -0.3, 0.6, 0.6, 0.08);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fillRect(-0.44, -0.4, 0.68, 0.1);
    ctx.fillRect(-0.44, 0.3, 0.68, 0.1);
    ctx.beginPath();
    ctx.arc(-0.1, 0, 0.22, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.fillRect(-0.1, -0.08, 0.72, 0.16);
    ctx.beginPath();
    ctx.arc(-0.1, 0, 0.08, 0, Math.PI * 2);
    ctx.fill();
  } else if (u.kind === 'vedette') {
    // Vedette : coque fine et tourelle
    ctx.beginPath();
    ctx.moveTo(0.65, 0);
    ctx.quadraticCurveTo(0.2, -0.24, -0.5, -0.18);
    ctx.lineTo(-0.5, 0.18);
    ctx.quadraticCurveTo(0.2, 0.24, 0.65, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 0.13, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0.1, 0);
    ctx.lineTo(0.45, 0);
    ctx.lineWidth = 0.08;
    ctx.stroke();
  } else {
    // Barge : coque large et pont de chargement
    ctx.beginPath();
    ctx.moveTo(0.6, 0);
    ctx.quadraticCurveTo(0.3, -0.3, -0.5, -0.26);
    ctx.lineTo(-0.5, 0.26);
    ctx.quadraticCurveTo(0.3, 0.3, 0.6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff';
    roundRect(ctx, -0.36, -0.13, 0.5, 0.26, 0.04);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  drawUnitBadges(ctx, u, x, y, stranded, passengers);
}

function drawUnitBadges(ctx: CanvasRenderingContext2D, u: Unit, x: number, y: number, stranded: boolean, passengers: number): void {
  // Chargement de minerai : petits losanges
  const cap = UNITS[u.kind].cargo;
  for (let i = 0; i < cap; i++) {
    const cx = x - (cap - 1) * 0.13 + i * 0.26;
    const cy = y + 0.62;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 0.11);
    ctx.lineTo(cx + 0.09, cy);
    ctx.lineTo(cx, cy + 0.11);
    ctx.lineTo(cx - 0.09, cy);
    ctx.closePath();
    // Minerai en noir, passagers (2 places chacun) à la couleur du camp
    ctx.fillStyle = i < u.cargo ? INK : i < u.cargo + passengers * 2 ? PLAYER_COLOR[u.owner] : '#fff';
    ctx.fill();
    ctx.lineWidth = 0.035;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  if (u.hp < MAX_HP) {
    // Points de vie restants
    ctx.beginPath();
    ctx.arc(x - 0.5, y - 0.45, 0.22, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 0.3px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(u.hp), x - 0.5, y - 0.43);
  }

  if (stranded) {
    // Unité immobilisée : barre noire en travers
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-Math.PI / 4);
    ctx.fillStyle = INK;
    ctx.fillRect(-0.6, -0.07, 1.2, 0.14);
    ctx.restore();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}


function reticle(ctx: CanvasRenderingContext2D, x: number, y: number, strong: boolean): void {
  ctx.save();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = strong ? 0.2 : 0.16;
  const draw = () => {
    ctx.beginPath();
    ctx.arc(x, y, 0.72, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(x + dx * 0.5, y + dy * 0.5);
      ctx.lineTo(x + dx * 0.95, y + dy * 0.95);
    }
    ctx.stroke();
  };
  draw();
  ctx.strokeStyle = INK;
  ctx.lineWidth = strong ? 0.1 : 0.07;
  draw();
  ctx.restore();
}

// ---------------------------------------------------------------- Vignettes (écrans d'explication)

/** Dessine une case isolée, éventuellement sous l'eau, centrée en (x, y) unités. */
export function drawTile(ctx: CanvasRenderingContext2D, t: Terrain, water: boolean, x: number, y: number, seed = 1): void {
  hexPath(ctx, x, y, 1.02);
  ctx.fillStyle = GROUT;
  ctx.fill();
  drawTerrain(ctx, tileArt(t, water), seed % 3, x, y);
}

export function drawUnitIcon(ctx: CanvasRenderingContext2D, kind: UnitKind, owner: 0 | 1, x: number, y: number): void {
  const u: Unit = { id: 0, owner, kind, q: 0, r: 0, hp: MAX_HP, cargo: 0, aboard: null, moved: false, acted: false };
  drawUnit(ctx, u, x, y, false, false);
}

export function drawBaseIcon(ctx: CanvasRenderingContext2D, owner: 0 | 1, x: number, y: number): void {
  drawBase(ctx, { x, y }, PLAYER_COLOR[owner]);
}

export function drawDepositIcon(ctx: CanvasRenderingContext2D, x: number, y: number, amount: number): void {
  drawDeposit(ctx, x, y, amount, false);
}
