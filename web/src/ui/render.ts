import { Game, Unit } from '../engine/game.js';
import { Hex, hexToPixel } from '../engine/hex.js';
import { MAX_HP, Terrain, UNITS, UnitKind } from '../engine/rules.js';

/**
 * Rendu canvas, style encrage : trait noir épais, papier clair, aplats codés
 * (bleu pour l'eau, une couleur par camp). L'unité de longueur du monde est
 * le rayon d'un hexagone ; la caméra la convertit en pixels.
 */

export const PLAYER_COLOR = ['#d8432a', '#e3a21a'];
export const PLAYER_NAME = ['Vermillon', 'Ocre'];

const PAPER = '#f3eee2';
const INK = '#111';
const SEA = '#1f56b5';
const FLOOD = '#5d93e2';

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
    ctx.fillStyle = '#0d0d0d';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(cam.scale, 0, 0, cam.scale, c.width / 2 - cam.x * cam.scale, c.height / 2 - cam.y * cam.scale);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const s = game.state;
    const next = s.round + 1;
    // 1. Cases
    for (const cell of s.cells) {
      const p = hexToPixel(cell.q, cell.r);
      const water = game.waterAt(cell.q, cell.r);
      hexPath(ctx, p.x, p.y, 1);
      if (water) {
        ctx.fillStyle = cell.t === 'mer' ? SEA : FLOOD;
        ctx.fill();
        waves(ctx, p.x, p.y, cell.q * 7 + cell.r * 13, cell.t === 'mer' ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.6)');
      } else {
        ctx.fillStyle = PAPER;
        ctx.fill();
        texture(ctx, cell.t, p.x, p.y, cell.q * 31 + cell.r * 17);
      }
    }
    // 2. Contours encrés (un seul tracé pour toutes les cases)
    ctx.beginPath();
    for (const cell of s.cells) {
      const p = hexToPixel(cell.q, cell.r);
      hexSubPath(ctx, p.x, p.y, 1);
    }
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.07;
    ctx.stroke();

    // 3. Annonce de la marée : cases qui changent au prochain tour
    if (next <= 20) {
      ctx.save();
      ctx.setLineDash([0.18, 0.14]);
      ctx.lineWidth = 0.09;
      for (const cell of s.cells) {
        const now = game.waterAt(cell.q, cell.r);
        const later = game.waterAt(cell.q, cell.r, next);
        if (now === later) continue;
        const p = hexToPixel(cell.q, cell.r);
        hexPath(ctx, p.x, p.y, 0.8);
        ctx.strokeStyle = later ? SEA : INK;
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
      hexPath(ctx, p.x, p.y, 0.86);
      ctx.fillStyle = 'rgba(255,255,255,.45)';
      ctx.fill();
      ctx.lineWidth = 0.08;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // 5 bis. Cases de débarquement
    for (const h of ov.unload) {
      const p = hexToPixel(h.q, h.r);
      hexPath(ctx, p.x, p.y, 0.86);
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
      hexPath(ctx, p.x, p.y, 1.04);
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
      hexPath(ctx, p.x, p.y, 0.95);
      ctx.lineWidth = 0.16;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      hexPath(ctx, p.x, p.y, 0.95);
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

/** Petit pseudo-aléatoire stable par case, pour varier les textures. */
function hash(n: number, i: number): number {
  const v = Math.sin(n * 12.9898 + i * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function waves(ctx: CanvasRenderingContext2D, x: number, y: number, seed: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.05;
  for (let i = 0; i < 2; i++) {
    const cx = x + (hash(seed, i) - 0.5) * 0.9;
    const cy = y + (i - 0.5) * 0.6;
    ctx.beginPath();
    ctx.moveTo(cx - 0.3, cy);
    ctx.quadraticCurveTo(cx - 0.15, cy - 0.12, cx, cy);
    ctx.quadraticCurveTo(cx + 0.15, cy + 0.12, cx + 0.3, cy);
    ctx.stroke();
  }
}

function texture(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, seed: number): void {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  if (t === 'plaine') {
    ctx.lineWidth = 0.035;
    for (let i = 0; i < 3; i++) {
      const cx = x + (hash(seed, i) - 0.5) * 1.1;
      const cy = y + (hash(seed, i + 9) - 0.5) * 1.0;
      ctx.beginPath();
      ctx.moveTo(cx - 0.06, cy);
      ctx.lineTo(cx - 0.1, cy - 0.12);
      ctx.moveTo(cx + 0.04, cy);
      ctx.lineTo(cx + 0.08, cy - 0.12);
      ctx.stroke();
    }
  } else if (t === 'marais') {
    // Roseaux : traits horizontaux et tiges
    ctx.lineWidth = 0.045;
    for (let i = 0; i < 4; i++) {
      const cx = x + (hash(seed, i) - 0.5) * 1.0;
      const cy = y + (i - 1.5) * 0.32;
      ctx.beginPath();
      ctx.moveTo(cx - 0.22, cy);
      ctx.lineTo(cx + 0.22, cy);
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + 0.03, cy - 0.18);
      ctx.stroke();
    }
  } else if (t === 'recif') {
    // Récif découvert : pointillé de rochers
    for (let i = 0; i < 14; i++) {
      const cx = x + (hash(seed, i) - 0.5) * 1.3;
      const cy = y + (hash(seed, i + 20) - 0.5) * 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, 0.035 + hash(seed, i + 40) * 0.05, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (t === 'crete') {
    // Crête : chevrons hachurés
    ctx.lineWidth = 0.06;
    for (const [dx, dy, s] of [[-0.3, 0.2, 0.42], [0.28, 0.12, 0.5], [0, -0.3, 0.38]]) {
      const cx = x + dx;
      const cy = y + dy;
      ctx.beginPath();
      ctx.moveTo(cx - s, cy + s * 0.5);
      ctx.lineTo(cx, cy - s * 0.6);
      ctx.lineTo(cx + s, cy + s * 0.5);
      ctx.stroke();
      ctx.lineWidth = 0.03;
      for (let k = 1; k < 4; k++) {
        const f = k / 4;
        ctx.beginPath();
        ctx.moveTo(cx + s * f, cy - s * 0.6 + s * 1.1 * f);
        ctx.lineTo(cx + s * f - 0.08, cy + s * 0.5);
        ctx.stroke();
      }
      ctx.lineWidth = 0.06;
    }
  }
}

function drawBase(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, color: string): void {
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
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cx, cy - h);
    ctx.lineTo(cx, cy + h * 0.45);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 0.025;
    ctx.stroke();
  }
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

/** Silhouettes vues de dessus, couleur du camp, contour encré. */
function drawUnit(ctx: CanvasRenderingContext2D, u: Unit, x: number, y: number, tired: boolean, stranded: boolean, passengers = 0): void {
  ctx.save();
  ctx.translate(x, y);
  if (u.owner === 1) ctx.rotate(Math.PI);
  if (tired) ctx.globalAlpha = 0.45;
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
  hexPath(ctx, x, y, 1);
  if (water) {
    ctx.fillStyle = t === 'mer' ? SEA : FLOOD;
    ctx.fill();
    waves(ctx, x, y, seed, t === 'mer' ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.6)');
  } else {
    ctx.fillStyle = PAPER;
    ctx.fill();
    texture(ctx, t, x, y, seed);
  }
  hexPath(ctx, x, y, 1);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.07;
  ctx.stroke();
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
