import { Vec3 } from '../gl/mat.js';
import { PropMesh, PropView } from '../gl/scene3d.js';

/**
 * Particules : fumée en boules cernées, éclats, étincelles.
 * Elles rétrécissent au lieu de devenir transparentes, comme dans un dessin animé.
 */

interface Particle {
  mesh: PropMesh;
  p: Vec3;
  v: Vec3;
  size: number;
  grow: number;
  life: number;
  age: number;
  color: Vec3;
  glow: number;
  gravity: number;
  drag: number;
  spin: number;
}

const WHITE: Vec3 = [1, 1, 1];
const SMOKE: Vec3[] = [[0.93, 0.93, 0.95], [0.72, 0.72, 0.78], [0.5, 0.5, 0.58]];
const FIRE: Vec3[] = [[1, 0.97, 0.7], [1, 0.8, 0.2], [1, 0.5, 0.12]];
const VIOLET: Vec3[] = [[0.7, 0.3, 1], [0.88, 0.66, 1], [0.5, 0.15, 0.85]];

const pick = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)];
const spread = (k: number): number => (Math.random() * 2 - 1) * k;

export class Fx {
  private list: Particle[] = [];

  clear(): void {
    this.list = [];
  }

  update(dt: number): void {
    for (const o of this.list) {
      o.age += dt;
      o.v[1] -= o.gravity * dt;
      const k = Math.exp(-o.drag * dt);
      for (let i = 0; i < 3; i++) {
        o.v[i] *= k;
        o.p[i] += o.v[i] * dt;
      }
    }
    this.list = this.list.filter((o) => o.age < o.life);
  }

  views(): PropView[] {
    return this.list
      .filter((o) => o.age >= 0)
      .map((o) => {
        const k = o.age / o.life;
        const s = o.size * (1 + o.grow * Math.min(1, k * 3)) * (k > 0.35 ? 1 - (k - 0.35) / 0.65 : 1);
        return { mesh: o.mesh, x: o.p[0], y: o.p[1], z: o.p[2], yaw: o.age * o.spin, tilt: o.age * o.spin * 0.7, sx: s, sy: s, sz: s, color: o.color, glow: o.glow };
      });
  }

  private add(o: Partial<Particle> & { p: Vec3; v: Vec3 }): void {
    // Garde-fou pour les petits appareils.
    if (this.list.length > 260) return;
    this.list.push({ mesh: 'puff', size: 0.1, grow: 0, life: 0.6, age: 0, color: WHITE, glow: 0, gravity: 0, drag: 2, spin: 0, ...o });
  }

  /** Poussière derrière les chenilles, ou écume derrière un navire. */
  trail(p: Vec3, water: boolean, color: Vec3): void {
    this.add({
      p: [p[0] + spread(0.12), p[1] + 0.05, p[2] + spread(0.12)], v: [spread(0.2), water ? 0.15 : 0.45, spread(0.2)],
      size: 0.05 + Math.random() * 0.05, grow: 0.8, life: water ? 0.7 : 0.55, color: water ? WHITE : color, glow: water ? 0.6 : 0.3,
    });
  }

  smoke(p: Vec3, n: number, size = 0.12, up = 0.7): void {
    for (let i = 0; i < n; i++) {
      this.add({
        p: [p[0] + spread(0.08), p[1], p[2] + spread(0.08)], v: [spread(0.5), up * (0.5 + Math.random()), spread(0.5)],
        size: size * (0.6 + Math.random() * 0.7), grow: 1, life: 0.7 + Math.random() * 0.6, color: pick(SMOKE), glow: 0.4,
      });
    }
  }

  /** Copeaux et poussière du forage. */
  drill(p: Vec3, ground: Vec3): void {
    this.add({ mesh: 'shard', p: [...p], v: [spread(1.4), 1.6 + Math.random() * 1.6, spread(1.4)], size: 0.035 + Math.random() * 0.045, life: 0.7, color: pick(VIOLET), gravity: 6, drag: 0.3, spin: 9 });
    if (Math.random() < 0.6) this.add({ mesh: 'shard', p: [...p], v: [spread(1.8), 1 + Math.random() * 2, spread(1.8)], size: 0.03, life: 0.35, color: FIRE[0], glow: 1, gravity: 5, drag: 0.2, spin: 12 });
    if (Math.random() < 0.3) this.add({ p: [p[0] + spread(0.12), p[1] - 0.05, p[2] + spread(0.12)], v: [spread(0.9), 0.3, spread(0.9)], size: 0.05, grow: 1, life: 0.6, color: ground, glow: 0.2 });
  }

  crystalBurst(p: Vec3): void {
    for (let i = 0; i < 16; i++) this.add({ mesh: 'shard', p: [p[0], p[1] + 0.15, p[2]], v: [spread(1.8), 1.2 + Math.random() * 2, spread(1.8)], size: 0.04 + Math.random() * 0.06, life: 0.8, color: pick(VIOLET), gravity: 6, drag: 0.4, spin: 8 });
  }

  /** Éclair à la bouche du canon, dans la direction `d`. */
  muzzle(p: Vec3, d: Vec3, k: number): void {
    for (let i = 0; i < 6; i++) {
      const s = i * 0.55 * k;
      this.add({ p: [p[0] + d[0] * 0.05 * i * k, p[1] + d[1] * 0.05 * i * k, p[2] + d[2] * 0.05 * i * k], v: [d[0] * s, d[1] * s, d[2] * s], size: 0.12 * k * (1 - i * 0.12), grow: 0.4, life: 0.16, color: FIRE[Math.min(2, i >> 1)], glow: 1 });
    }
    for (let i = 0; i < 5; i++) this.add({ p: [...p], v: [d[0] * 1.4 + spread(0.5), d[1] * 1.4 + 0.3, d[2] * 1.4 + spread(0.5)], size: 0.07 * k, grow: 1.2, life: 0.6 + Math.random() * 0.3, color: pick(SMOKE), glow: 0.3, drag: 4 });
  }

  impact(p: Vec3, k = 1): void {
    for (let i = 0; i < 5; i++) this.add({ p: [p[0] + spread(0.08), p[1] + spread(0.08), p[2] + spread(0.08)], v: [spread(0.8), spread(0.8), spread(0.8)], size: 0.13 * k, grow: 0.7, life: 0.2, color: FIRE[i % 3], glow: 1 });
    for (let i = 0; i < 9 * k; i++) this.add({ mesh: 'shard', p: [...p], v: [spread(2.4), 1 + Math.random() * 2, spread(2.4)], size: 0.04 + Math.random() * 0.03, life: 0.5, color: i % 2 ? FIRE[1] : [0.25, 0.26, 0.32], glow: i % 2, gravity: 6, drag: 0.3, spin: 11 });
    this.smoke(p, Math.round(5 * k), 0.1 * k);
  }

  explosion(p: Vec3, team: Vec3): void {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 6.28;
      const r = Math.random() * 1.6;
      this.add({ p: [p[0], p[1] + 0.1, p[2]], v: [Math.cos(a) * r, Math.random() * 1.8, Math.sin(a) * r], size: 0.14 + Math.random() * 0.14, grow: 1, life: 0.3 + Math.random() * 0.25, color: pick(FIRE), glow: 1, drag: 4 });
    }
    for (let i = 0; i < 20; i++) this.add({ mesh: 'shard', p: [p[0], p[1] + 0.2, p[2]], v: [spread(2.8), 1.5 + Math.random() * 3, spread(2.8)], size: 0.06 + Math.random() * 0.09, life: 1, color: i % 3 ? team : [0.2, 0.21, 0.27], gravity: 7, drag: 0.3, spin: 9 });
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * 6.28;
      const r = 0.5 + Math.random() * 1.5;
      this.add({ p: [p[0], p[1] + 0.1, p[2]], v: [Math.cos(a) * r, 0.6 + Math.random() * 1.1, Math.sin(a) * r], size: 0.09 + Math.random() * 0.1, grow: 0.8, life: 1 + Math.random() * 0.7, age: -0.12 - Math.random() * 0.15, color: pick(SMOKE), glow: 0.4, drag: 2.6 });
    }
  }

  splash(p: Vec3): void {
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * 6.28;
      this.add({ p: [p[0] + Math.cos(a) * 0.4, p[1], p[2] + Math.sin(a) * 0.4], v: [Math.cos(a) * 1.1, 1.4 + Math.random() * 1.4, Math.sin(a) * 1.1], size: 0.06 + Math.random() * 0.06, life: 0.7, color: WHITE, glow: 0.6, gravity: 5, drag: 0.5 });
    }
  }

  thrust(p: Vec3): void {
    this.add({ p: [p[0] + spread(0.3), p[1], p[2] + spread(0.3)], v: [spread(0.3), -2.5, spread(0.3)], size: 0.2, grow: 0.5, life: 0.3, color: pick(FIRE), glow: 1 });
    this.add({ p: [p[0] + spread(0.4), p[1] - 0.3, p[2] + spread(0.4)], v: [spread(1.6), -0.6, spread(1.6)], size: 0.16, grow: 1, life: 1, color: pick(SMOKE), glow: 0.3 });
  }
}
