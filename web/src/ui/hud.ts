import { UnitKind, MAX_HP, UNITS } from '../engine/rules.js';
import { Vec3 } from '../gl/mat.js';
import { PLAYER_COLOR } from './render.js';

/**
 * Calque 2D par-dessus la scène 3D : pastilles, réticules, flèches du tutoriel,
 * dégâts et éclairs d'impact. Trait noir, papier blanc.
 */

const INK = '#1d1f2b';
const FONT = 'Georgia, serif';

export type Project = (p: Vec3) => { x: number; y: number };

export interface Badge {
  at: Vec3;
  kind: UnitKind;
  owner: number;
  hp: number;
  cargo: number;
  passengers: number;
  stranded: boolean;
}

export interface Popup {
  at: Vec3;
  text: string;
  age: number;
}

export class Hud {
  constructor(private ctx: CanvasRenderingContext2D, private project: Project) {}

  clear(): void {
    const c = this.ctx.canvas;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.globalAlpha = 1;
    this.ctx.clearRect(0, 0, c.width, c.height);
    this.ctx.lineJoin = this.ctx.lineCap = 'round';
  }

  set alpha(a: number) {
    this.ctx.globalAlpha = a;
  }

  /** Quantité restante d'un gisement. */
  amount(at: Vec3, n: number, u: number): void {
    const p = this.project(at);
    this.disc(p.x, p.y, u * 0.19, '#fff', String(n), INK);
  }

  private disc(x: number, y: number, r: number, fill: string, text: string, color: string): void {
    const c = this.ctx;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = r * 0.24;
    c.strokeStyle = fill === INK ? '#fff' : INK;
    c.stroke();
    c.fillStyle = color;
    c.font = `bold ${r * 1.45}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, x, y + r * 0.08);
  }

  unit(b: Badge, u: number): void {
    const c = this.ctx;
    const p = this.project(b.at);
    const cap = UNITS[b.kind].cargo;
    for (let i = 0; i < cap; i++) {
      const x = p.x + (i - (cap - 1) / 2) * u * 0.25;
      const y = p.y + u * 0.6;
      c.beginPath();
      c.moveTo(x, y - u * 0.12);
      c.lineTo(x + u * 0.1, y);
      c.lineTo(x, y + u * 0.12);
      c.lineTo(x - u * 0.1, y);
      c.closePath();
      // Minerai en noir, passagers (2 places chacun) à la couleur du camp
      c.fillStyle = i < b.cargo ? INK : i < b.cargo + b.passengers * 2 ? PLAYER_COLOR[b.owner] : '#fff';
      c.fill();
      c.lineWidth = u * 0.045;
      c.strokeStyle = INK;
      c.stroke();
    }
    if (b.hp < MAX_HP) this.disc(p.x - u * 0.55, p.y - u * 0.5, u * 0.21, INK, String(b.hp), '#fff');
    if (b.stranded) {
      // Unité immobilisée : barre encrée en travers
      for (const [w, color] of [[0.2, '#fff'], [0.12, INK]] as [number, string][]) {
        c.beginPath();
        c.moveTo(p.x - u * 0.42, p.y + u * 0.42);
        c.lineTo(p.x + u * 0.42, p.y - u * 0.42);
        c.lineWidth = u * w;
        c.strokeStyle = color;
        c.stroke();
      }
    }
  }

  reticle(at: Vec3, u: number, strong: boolean): void {
    const c = this.ctx;
    const p = this.project(at);
    for (const [w, color] of [[strong ? 0.2 : 0.16, '#fff'], [strong ? 0.1 : 0.07, INK]] as [number, string][]) {
      c.beginPath();
      c.arc(p.x, p.y, u * 0.72, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        c.moveTo(p.x + dx * u * 0.5, p.y + dy * u * 0.5);
        c.lineTo(p.x + dx * u * 0.95, p.y + dy * u * 0.95);
      }
      c.lineWidth = u * w;
      c.strokeStyle = color;
      c.stroke();
    }
  }

  /** Flèche du tutoriel, qui sautille au-dessus de la case. */
  arrow(at: Vec3, u: number, time: number): void {
    const c = this.ctx;
    const p = this.project(at);
    const y = p.y - u * (0.95 + 0.12 * Math.abs(Math.sin(time * 3.2)));
    c.beginPath();
    c.moveTo(p.x, y);
    c.lineTo(p.x - u * 0.34, y - u * 0.55);
    c.lineTo(p.x + u * 0.34, y - u * 0.55);
    c.closePath();
    c.fillStyle = '#fff';
    c.fill();
    c.lineWidth = u * 0.08;
    c.strokeStyle = INK;
    c.stroke();
  }

  popup(p: Popup, h: number): void {
    const c = this.ctx;
    const s = this.project(p.at);
    const k = Math.min(1, p.age / 0.14);
    const size = h * 0.1 * (1.7 - 0.7 * k);
    c.globalAlpha = p.age > 0.95 ? Math.max(0, 1 - (p.age - 0.95) / 0.3) : 1;
    c.font = `italic bold ${size}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const y = s.y - h * 0.05 * p.age;
    c.lineWidth = size * 0.24;
    c.strokeStyle = INK;
    c.strokeText(p.text, s.x, y);
    c.fillStyle = '#fff';
    c.fillText(p.text, s.x, y);
    c.globalAlpha = 1;
  }

  /** Lignes de vitesse encrées, rayonnant depuis l'impact. */
  lines(at: Vec3, age: number, seed: number): void {
    const c = this.ctx;
    const p = this.project(at);
    const { width, height } = c.canvas;
    const far = Math.hypot(width, height);
    const near = height * (0.3 + age * 0.9);
    c.globalAlpha = 1 - age / 0.22;
    c.fillStyle = INK;
    c.beginPath();
    for (let i = 0; i < 46; i++) {
      const r = Math.sin(seed * 9.7 + i * 78.233) * 43758.5453;
      const f = r - Math.floor(r);
      const a = ((i + f * 0.8) / 46) * Math.PI * 2;
      const w = 0.006 + f * 0.017;
      const d = near * (0.9 + f * 0.5);
      c.moveTo(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d);
      c.lineTo(p.x + Math.cos(a - w) * far, p.y + Math.sin(a - w) * far);
      c.lineTo(p.x + Math.cos(a + w) * far, p.y + Math.sin(a + w) * far);
      c.closePath();
    }
    c.fill();
    c.globalAlpha = 1;
  }
}
