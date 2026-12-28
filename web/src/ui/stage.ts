import { Game, GameEvent } from '../engine/game.js';
import { DIRECTIONS, Hex, hexToPixel, key, pixelToHex } from '../engine/hex.js';
import { Terrain, TideLevel, UNITS, UnitKind } from '../engine/rules.js';
import { Mat4, Vec3, apply, chain, norm, rotY, scale, sub, translate } from '../gl/mat.js';
import { BARE, BASE_H, DECK_Y, MORTAR_REST, Pose, SEA, TOP, UNIT_SCALE, muzzle, restPose } from '../gl/models.js';
import { CameraPose, Decal, FOV, PropView, Scene3D, TileView, UnitView, eyeOf, viewMatrix } from '../gl/scene3d.js';
import { Fx } from './fx.js';
import { Hud, Popup } from './hud.js';
import { Camera, Overlay } from './render.js';
import { variantOf } from './tiles.js';

/**
 * Mise en scène 3D. Le moteur applique un ordre d'un coup et le signale par un
 * événement ; la scène garde sa propre image des unités (les « acteurs ») et
 * joue les événements l'un après l'autre : déplacements, forage, tirs,
 * embarquements, marée. Pour les actions, la caméra quitte la vue de haut,
 * plonge vers la scène, puis revient.
 *
 * Chaque animation est un générateur : un `yield` = une image.
 */

type Script = Generator<void, void, void>;

interface Actor {
  id: number;
  kind: UnitKind;
  owner: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
  hp: number;
  cargo: number;
  /** Barge porteuse et emplacement sur son pont. */
  aboard: number | null;
  slot: number;
  pose: Pose;
  flash: number;
  tired: number;
  tiredGoal: number;
  /** Piloté par une animation : la mise en place automatique ne le touche pas. */
  held: boolean;
}

interface Tile {
  q: number;
  r: number;
  x: number;
  z: number;
  t: Terrain;
  variant: number;
  rot: number;
  squash: number;
  /** Voisins, dans l'ordre de DIRECTIONS. */
  near: (Tile | null)[];
}

/** Inclinaison de la vue de jeu : de haut, juste assez penchée pour lire les volumes. */
const PLAY_PITCH = 0.36;
/** Inclinaison de la caméra d'action. */
const SHOT_PITCH = 0.98;
/** Échelle d'un véhicule à bord, et place des deux emplacements le long du pont. */
const ABOARD_SCALE = 0.56;
const SLOT_X = [-0.14, 0.36];
const TEAM: Vec3[] = [[0.94, 0.27, 0.15], [1, 0.69, 0.13]];
const DUST: Record<Terrain, Vec3> = { mer: [1, 1, 1], recif: [1, 0.9, 0.62], marais: [0.62, 0.72, 0.5], plaine: [0.86, 0.78, 0.55], crete: [0.93, 0.74, 0.5] };
/** Place des cristaux d'un gisement, du premier au dernier extrait. */
const CRYSTALS: [number, number][] = [[-1.2, 0.6], [-1.95, 0.6], [-0.45, 0.62], [-2.7, 0.62], [0.35, 0.6], [2.8, 0.6]];

const ease = (k: number): number => (k < 0.5 ? 4 * k * k * k : 1 - (2 - 2 * k) ** 3 / 2);
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));
const bearing = (a: { x: number; z: number }, b: { x: number; z: number }): number => Math.atan2(b.z - a.z, b.x - a.x);

function place(a: Actor): Mat4 {
  return chain(translate(a.x, a.y, a.z), rotY(a.yaw), scale(a.scale));
}

export class Stage {
  /** Caméra d'action activée ; sinon les animations se jouent en vue de haut, plus vite. */
  cinematic = true;
  /** Appelé quand la file se vide, avant que la caméra ne revienne : l'IA y donne l'ordre suivant. */
  next: (() => void) | null = null;
  /** Prévient l'interface de s'effacer pendant une action. */
  onCine: (on: boolean) => void = () => {};

  private game!: Game;
  private tiles = new Map<string, Tile>();
  private actors = new Map<number, Actor>();
  private deposits = new Map<string, { q: number; r: number; amount: number }>();
  private sea = SEA[0];
  private lift = 0;
  private queue: GameEvent[] = [];
  private idle: (() => void)[] = [];
  private script: Script | null = null;
  private rate = 1;
  private dt = 0;
  private time = 0;
  /** Caméra hors du jeu : non nulle pendant une action. */
  private shot: CameraPose | null = null;
  private away = 0;
  private shake = 0;
  private fx = new Fx();
  private hud: Hud;
  private popups: Popup[] = [];
  private lines: { at: Vec3; age: number; seed: number } | null = null;
  /** Objets volants : pépites, obus. */
  private flying: PropView[] = [];
  private rings: { d: Decal; age: number; life: number; grow: number }[] = [];
  private crystalShake: { key: string; k: number } | null = null;
  /** Unités bousculées par un impact. */
  private jolts: { a: Actor; d: Vec3; t: number }[] = [];

  constructor(private scene: Scene3D, hud: CanvasRenderingContext2D, private cam: Camera) {
    this.hud = new Hud(hud, (p) => this.project(p));
  }

  // -------------------------------------------------------------- Partie

  load(game: Game): void {
    this.game = game;
    game.onEvent = (e) => this.queue.push(e);
    this.queue = [];
    this.idle = [];
    this.next = null;
    this.script = null;
    this.rate = 1;
    this.setShot(null);
    this.fx.clear();
    this.popups = [];
    this.flying = [];
    this.rings = [];
    this.lines = null;
    this.crystalShake = null;
    this.lift = 0;
    this.tiles.clear();
    for (const c of game.state.cells) {
      const p = hexToPixel(c.q, c.r);
      const h = Math.abs(c.q * 7 + c.r * 13);
      // Les crêtes gardent leurs pics au fond ; les autres décors tournent pour varier.
      const rot = c.t === 'crete' ? 0 : ((h % 6) * Math.PI) / 3;
      this.tiles.set(key(c.q, c.r), { q: c.q, r: c.r, x: p.x, z: p.y, t: c.t, variant: this.isBase(c) && c.t === 'plaine' ? BARE : variantOf(c.q, c.r), rot, squash: 1, near: [] });
    }
    for (const t of this.tiles.values()) t.near = DIRECTIONS.map((d) => this.tiles.get(key(t.q + d.q, t.r + d.r)) ?? null);
    this.actors.clear();
    this.sea = SEA[game.level()];
    this.reconcile();
  }

  /** Aligne les acteurs sur l'état réel de la partie (hors animation). */
  private reconcile(): void {
    const s = this.game.state;
    this.sea = SEA[this.game.level()];
    this.deposits = new Map(s.deposits.map((d) => [key(d.q, d.r), { q: d.q, r: d.r, amount: d.amount }]));
    const alive = new Set(s.units.map((u) => u.id));
    for (const id of this.actors.keys()) if (!alive.has(id)) this.actors.delete(id);
    for (const u of s.units) {
      const a = this.actors.get(u.id) ?? this.enter(u.id)!;
      a.hp = u.hp;
      a.cargo = u.cargo;
      a.held = false;
      a.scale = UNIT_SCALE[u.kind];
      if (u.aboard !== null && a.aboard !== u.aboard) a.slot = this.freeSlot(u.aboard);
      a.aboard = u.aboard;
      if (u.aboard === null) Object.assign(a, this.stand({ q: u.q, r: u.r }, u.kind));
      a.tiredGoal = u.owner === s.current && u.acted && u.aboard === null ? 1 : 0;
    }
  }

  private freeSlot(barge: number): number {
    const used = [...this.actors.values()].filter((o) => o.aboard === barge).map((o) => o.slot);
    const cargo = this.actors.get(barge)?.cargo ?? 0;
    return !used.includes(0) && (cargo === 0 || used.includes(1)) ? 0 : 1;
  }

  private enter(id: number): Actor | null {
    const u = this.game.unitById(id);
    if (!u) return null;
    const p = this.stand(u, u.kind);
    const a: Actor = {
      id, kind: u.kind, owner: u.owner, ...p, yaw: u.owner === 0 ? 0 : Math.PI, pitch: 0, roll: 0, scale: UNIT_SCALE[u.kind],
      hp: u.hp, cargo: u.cargo, aboard: null, slot: 0, pose: restPose(u.kind), flash: 0, tired: 0, tiredGoal: 0, held: false,
    };
    this.actors.set(id, a);
    return a;
  }

  /** L'interface a pu changer l'état sans événement (fin d'activation, par exemple). */
  touch(): void {
    if (!this.script && !this.queue.length) this.reconcile();
  }

  get busy(): boolean {
    return this.script !== null || this.queue.length > 0 || this.shot !== null;
  }

  whenIdle(fn: () => void): void {
    this.idle.push(fn);
  }

  /** Un toucher pendant une animation : on accélère l'action, on termine d'un coup un simple trajet. */
  tap(): boolean {
    if (!this.busy) return false;
    if (this.shot || this.next) {
      this.rate = 6;
      return true;
    }
    for (let i = 0; i < 4000 && this.busy; i++) this.step(0.05);
    return false;
  }

  // -------------------------------------------------------------- Déroulement

  private step(dt: number): void {
    this.dt = dt * this.rate * (this.cinematic ? 1 : 1.5);
    this.time += dt;
    if (!this.script && (this.queue.length || this.next || this.idle.length)) this.script = this.run();
    if (this.script?.next().done) {
      this.script = null;
      this.rate = 1;
    }
    this.fx.update(this.dt);
    this.shake *= Math.exp(-this.dt * 7);
    for (const p of this.popups) p.age += this.dt;
    this.popups = this.popups.filter((p) => p.age < 1.25);
    for (const r of this.rings) r.age += this.dt;
    this.rings = this.rings.filter((r) => r.age < r.life);
    if (this.lines && (this.lines.age += this.dt) > 0.22) this.lines = null;
    this.away += ((this.shot ? 1 : 0) - this.away) * Math.min(1, this.dt * 9);
    this.settle();
  }

  private *run(): Script {
    for (;;) {
      while (this.queue.length) {
        const e = this.queue.shift()!;
        yield* this.play(e);
      }
      this.reconcile();
      const order = this.next;
      if (order) {
        order();
        if (this.queue.length) continue;
        if (this.next) {
          yield;
          continue;
        }
      }
      if (this.shot) {
        yield* this.release();
        continue;
      }
      const fns = this.idle;
      this.idle = [];
      for (const f of fns) f();
      if (!this.queue.length && !this.next) return;
    }
  }

  private play(e: GameEvent): Script {
    switch (e.t) {
      case 'move': return this.move(e);
      case 'undo': return this.undo(e.unit);
      case 'extract': return this.extract(e);
      case 'deposit': return this.handOver(e.unit, { ...this.point(e.base), y: this.groundAt(e.base) + 0.2 }, e.amount, null);
      case 'transfer': return this.handOver(e.unit, null, e.amount, e.barge);
      case 'attack': return this.attack(e);
      case 'unload': return this.unload(e);
      case 'produce': return this.produce(e);
      case 'tide': return this.tide(e.from, e.to);
      case 'takeoff': return this.takeoff();
    }
  }

  private *wait(t: number): Script {
    for (let s = 0; s < t; s += this.dt) yield;
  }

  private *tween(d: number, fn: (k: number) => void, curve = ease): Script {
    for (let s = 0; s < d; s += this.dt) {
      fn(curve(s / d));
      yield;
    }
    fn(1);
  }

  private *together(...list: Script[]): Script {
    let left = list;
    while (left.length) {
      left = left.filter((g) => !g.next().done);
      if (left.length) yield;
    }
  }

  // -------------------------------------------------------------- Géographie

  private point(h: Hex): { x: number; z: number } {
    const p = hexToPixel(h.q, h.r);
    return { x: p.x, z: p.y };
  }

  private isBase(h: Hex): boolean {
    return this.game.baseOwner(h.q, h.r) !== undefined;
  }

  /** Hauteur du sol ferme (plateforme de base comprise). */
  private groundAt(h: Hex): number {
    const t = this.tiles.get(key(h.q, h.r));
    if (!t) return 0;
    return TOP[t.t] + (this.isBase(h) ? BASE_H + 0.02 : 0);
  }

  /** Hauteur de ce qu'on voit du dessus : sol ou surface de l'eau. */
  private surfaceAt(h: Hex): number {
    return Math.max(this.groundAt(h), this.sea);
  }

  private heightFor(h: Hex, kind: UnitKind): number {
    return UNITS[kind].medium === 'eau' ? this.surfaceAt(h) : this.groundAt(h);
  }

  /** Où se tient une unité sur sa case : au centre, un peu en avant des pics sur une crête. */
  private stand(h: Hex, kind: UnitKind): { x: number; y: number; z: number } {
    const p = this.point(h);
    const t = this.tiles.get(key(h.q, h.r));
    return { x: p.x, y: this.heightFor(h, kind), z: p.z + (t?.t === 'crete' ? 0.24 : 0) };
  }

  private crystalAt(h: Hex, i: number): Vec3 {
    const p = this.point(h);
    const [a, r] = CRYSTALS[i % CRYSTALS.length];
    return [p.x + Math.cos(a) * r, this.groundAt(h) - 0.02, p.z + Math.sin(a) * r];
  }

  /** Mise en place continue : flottaison, échouage, passagers posés sur leur barge. */
  private settle(): void {
    const t = this.time;
    for (const a of this.actors.values()) {
      a.tired += (a.tiredGoal - a.tired) * Math.min(1, this.dt * 6);
      a.flash = Math.max(0, a.flash - this.dt * 5);
      if (a.held || a.aboard !== null) continue;
      const h = pixelToHex(a.x, a.z);
      a.y = this.heightFor(h, a.kind);
      a.pitch = a.roll = 0;
      if (UNITS[a.kind].medium !== 'eau') continue;
      if (this.sea > this.groundAt(h)) {
        a.y += Math.sin(t * 1.7 + a.id) * 0.012;
        a.roll = Math.sin(t * 1.3 + a.id * 2) * 0.035;
        a.pitch = Math.sin(t * 1.1 + a.id) * 0.018;
      } else {
        // À sec : couché sur le flanc
        a.y += 0.11;
        a.roll = 0.2;
      }
    }
    for (const a of this.actors.values()) {
      if (a.aboard === null || a.held) continue;
      const b = this.actors.get(a.aboard);
      if (b) this.ride(a, b);
    }
  }

  private ride(a: Actor, b: Actor): void {
    const p = apply(place(b), [SLOT_X[a.slot], DECK_Y, 0]);
    Object.assign(a, { x: p[0], y: p[1], z: p[2], yaw: b.yaw, pitch: b.pitch, roll: b.roll, scale: b.scale * ABOARD_SCALE });
  }

  // -------------------------------------------------------------- Caméra

  private playPose(): CameraPose {
    const h = this.scene.canvas.height;
    return { x: this.cam.x, y: 0, z: this.cam.y, dist: h / (2 * Math.tan(FOV / 2) * this.cam.scale), pitch: PLAY_PITCH, yaw: 0 };
  }

  private get pose(): CameraPose {
    return this.shot ?? this.playPose();
  }

  private setShot(p: CameraPose | null): void {
    if ((p !== null) !== (this.shot !== null)) this.onCine(p !== null);
    this.shot = p;
  }

  /** Cadre une ou deux cibles, vues de profil par rapport à la ligne qui les joint. */
  private frameOn(a: { x: number; z: number }, b: { x: number; z: number }, y: number, tight = 1): CameraPose {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const sep = Math.hypot(dx, dz);
    let yaw = 0;
    if (sep > 0.05) {
      yaw = Math.atan2(-dz, dx);
      if (Math.cos(yaw) < 0) yaw = wrap(yaw + Math.PI);
      // Plein profil de face reste rare : on garde un angle modéré pour ne pas désorienter.
      yaw = Math.max(-0.85, Math.min(0.85, yaw * 0.8));
    }
    if (Math.abs(yaw) < 0.12) yaw = 0.22;
    const { width, height } = this.scene.canvas;
    const span = Math.max(2.2 + sep * 0.35, (sep + 2.7) / (width / height)) * tight;
    return { x: (a.x + b.x) / 2, y: y + 0.18, z: (a.z + b.z) / 2, dist: span / (2 * Math.tan(FOV / 2)), pitch: SHOT_PITCH, yaw };
  }

  private *travel(goal: () => CameraPose, d: number): Script {
    const from = { ...this.pose };
    yield* this.tween(d, (k) => {
      const to = goal();
      this.setShot({
        x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k), z: lerp(from.z, to.z, k),
        dist: Math.exp(lerp(Math.log(from.dist), Math.log(to.dist), k)),
        pitch: lerp(from.pitch, to.pitch, k), yaw: lerp(from.yaw, to.yaw, k),
      });
    });
  }

  /** Plonge vers l'action, ou recentre simplement la vue si la caméra d'action est coupée. */
  private *focus(goal: CameraPose, d = 0.75): Script {
    if (this.cinematic) yield* this.travel(() => goal, d);
    else yield* this.reveal(goal);
  }

  /** Retour à la vue de haut ; s'interrompt si une nouvelle action arrive. */
  private *release(): Script {
    const g = this.travel(() => this.playPose(), 0.75);
    while (!g.next().done) {
      if (this.queue.length) return;
      yield;
    }
    this.setShot(null);
  }

  /** En vue de haut : fait glisser la carte si le point est hors de l'écran. */
  private *reveal(p: { x: number; z: number }): Script {
    if (this.shot) return;
    const { width, height } = this.scene.canvas;
    const s = this.project([p.x, 0, p.z]);
    const over = (v: number, lo: number, hi: number) => (v < lo ? v - lo : v > hi ? v - hi : 0);
    const dx = over(s.x, width * 0.06, width * 0.94) / this.cam.scale;
    const dy = over(s.y, height * 0.13, height * 0.92) / this.cam.scale;
    if (!dx && !dy) return;
    const { x, y } = this.cam;
    yield* this.tween(0.45, (k) => {
      this.cam.x = x + dx * k;
      this.cam.y = y + dy * k;
    });
  }

  /** Pendant un plan : très lente rotation, pour que l'image ne soit jamais figée. */
  private *orbit(d: number, turn = 0.1): Script {
    if (!this.shot) return yield* this.wait(d);
    const yaw = this.shot.yaw;
    const dir = yaw > 0 ? -1 : 1;
    yield* this.tween(d, (k) => this.shot && (this.shot.yaw = yaw + dir * turn * k), (k) => k);
  }

  project(p: Vec3): { x: number; y: number } {
    const { width, height } = this.scene.canvas;
    const m = viewMatrix(this.pose, width / height);
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    const q = apply(m, p);
    return { x: (q[0] / w + 1) * 0.5 * width, y: (1 - q[1] / w) * 0.5 * height };
  }

  /** Point du plan y = `level` sous un pixel de l'écran (vue de jeu). */
  pick(sx: number, sy: number, level = 0): { x: number; y: number } {
    const c = this.playPose();
    const { width, height } = this.scene.canvas;
    const t = Math.tan(FOV / 2);
    const u = ((sx / width) * 2 - 1) * t * (width / height);
    const v = (1 - (sy / height) * 2) * t;
    const eye = eyeOf(c);
    const f = norm(sub([c.x, c.y, c.z], eye));
    const up: Vec3 = [0, Math.sin(c.pitch), -Math.cos(c.pitch)];
    const d: Vec3 = [f[0] + u, f[1] + up[1] * v, f[2] + up[2] * v];
    const k = (level - eye[1]) / d[1];
    return { x: eye[0] + d[0] * k, y: eye[2] + d[2] * k };
  }

  /** Case touchée, en tenant compte de la hauteur du terrain. */
  pickHex(sx: number, sy: number): Hex {
    let h = pixelToHex(0, 0);
    let level = 0;
    for (let i = 0; i < 3; i++) {
      const w = this.pick(sx, sy, level);
      h = pixelToHex(w.x, w.y);
      level = this.surfaceAt(h);
    }
    return h;
  }

  /** Caméra qui fait tenir le rectangle donné entre les marges de l'interface. */
  fit(b: { minX: number; maxX: number; minY: number; maxY: number }, top: number, bottom: number): Camera {
    const saved = { ...this.cam };
    const shot = this.shot;
    this.shot = null;
    const { width, height } = this.scene.canvas;
    Object.assign(this.cam, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, scale: width / (b.maxX - b.minX) });
    for (let i = 0; i < 12; i++) {
      const pts = [[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]].map(([x, z]) => this.project([x, 0, z]));
      const x0 = Math.min(...pts.map((p) => p.x));
      const x1 = Math.max(...pts.map((p) => p.x));
      const y0 = Math.min(...pts.map((p) => p.y));
      const y1 = Math.max(...pts.map((p) => p.y));
      this.cam.x += ((x0 + x1) / 2 - width / 2) / this.cam.scale;
      this.cam.y += ((y0 + y1) / 2 - (top + height - bottom) / 2) / this.cam.scale;
      this.cam.scale *= Math.min((width * 0.98) / (x1 - x0), (height - top - bottom) / (y1 - y0));
    }
    const out = { ...this.cam };
    Object.assign(this.cam, saved);
    this.shot = shot;
    return out;
  }

  // -------------------------------------------------------------- Déplacements

  private *turnTo(a: Actor, yaw: number, d = 0.25): Script {
    const from = a.yaw;
    const delta = wrap(yaw - from);
    if (Math.abs(delta) < 0.03) return;
    yield* this.tween(d * (0.5 + Math.abs(delta) / Math.PI), (k) => (a.yaw = from + delta * k));
    a.yaw = wrap(a.yaw);
  }

  /** Suit une ligne brisée en arrondissant les angles, avec poussière ou sillage. */
  private *drive(a: Actor, cells: Hex[]): Script {
    const pts = cells.map((c) => this.stand(c, a.kind));
    if (pts.length < 2) return;
    const line: { x: number; y: number; z: number }[] = [{ x: a.x, y: a.y, z: a.z }];
    const mid = (i: number) => ({ x: (pts[i].x + pts[i + 1].x) / 2, z: (pts[i].z + pts[i + 1].z) / 2 });
    const N = 8;
    for (let i = 0; i < pts.length; i++) {
      const s = i === 0 ? pts[0] : mid(i - 1);
      const e = i === pts.length - 1 ? pts[i] : mid(i);
      const c = pts[i];
      for (let j = 1; j <= N; j++) {
        const k = j / N;
        const x = (1 - k) ** 2 * s.x + 2 * k * (1 - k) * c.x + k * k * e.x;
        const z = (1 - k) ** 2 * s.z + 2 * k * (1 - k) * c.z + k * k * e.z;
        line.push({ x, y: c.y, z });
      }
    }
    // Les marches entre terrains deviennent des pentes.
    const ys = line.map((_, i) => {
      const w = line.slice(Math.max(0, i - 3), i + 4);
      return i === 0 || i === line.length - 1 ? line[i].y : w.reduce((s, p) => s + p.y, 0) / w.length;
    });
    const len = [0];
    for (let i = 1; i < line.length; i++) len.push(len[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z));
    const total = len[len.length - 1];
    a.held = true;
    yield* this.turnTo(a, bearing(pts[0], pts[1]), 0.22);
    const water = UNITS[a.kind].medium === 'eau';
    let puff = 0;
    let i = 1;
    yield* this.tween(0.3 + total / 4.4, (k) => {
      const s = k * total;
      while (i < len.length - 1 && len[i] < s) i++;
      const f = len[i] > len[i - 1] ? (s - len[i - 1]) / (len[i] - len[i - 1]) : 1;
      const p = line[i - 1];
      const q = line[i];
      a.x = lerp(p.x, q.x, f);
      a.z = lerp(p.z, q.z, f);
      a.y = lerp(ys[i - 1], ys[i], f);
      const step = Math.hypot(q.x - p.x, q.z - p.z);
      if (step > 0.001) {
        a.yaw += wrap(bearing(p, q) - a.yaw) * Math.min(1, this.dt * 14);
        const slope = water ? 0.05 : Math.atan2(ys[i] - ys[i - 1], step) * 0.7;
        a.pitch += (slope - a.pitch) * Math.min(1, this.dt * 12);
      }
      a.roll = water ? 0 : Math.sin(s * 14) * 0.012;
      puff += this.dt;
      if (puff > 0.045 && k < 0.97) {
        puff = 0;
        const back = apply(place(a), [-0.55, 0, 0]);
        const tile = this.tiles.get(this.under(a));
        this.fx.trail(back, water, DUST[tile?.t ?? 'plaine']);
      }
    });
    a.held = false;
  }

  private under(a: { x: number; z: number }): string {
    const h = pixelToHex(a.x, a.z);
    return key(h.q, h.r);
  }

  private *move(e: Extract<GameEvent, { t: 'move' }>): Script {
    const a = this.actors.get(e.unit);
    if (!a) return;
    a.tiredGoal = 0;
    // Un trajet se suit en vue de haut ; seul l'embarquement mérite un plan rapproché.
    if (this.shot) yield* this.release();
    const end = e.path[e.path.length - 1];
    yield* this.reveal(this.point(end));
    yield* this.drive(a, e.barge === null ? e.path : e.path.slice(0, -1));
    const b = e.barge === null ? undefined : this.actors.get(e.barge);
    if (b) yield* this.embark(a, b);
  }

  private *undo(id: number): Script {
    const u = this.game.unitById(id);
    const a = this.actors.get(id);
    if (u && a) Object.assign(a, this.stand(u, a.kind));
    yield;
  }

  private *ramp(b: Actor, to: number): Script {
    const from = b.pose.ramp;
    yield* this.tween(0.32, (k) => (b.pose.ramp = lerp(from, to, k)));
  }

  /** Le véhicule grimpe la rampe et se range sur le pont. */
  private *embark(a: Actor, b: Actor): Script {
    a.held = true;
    a.slot = this.freeSlot(b.id);
    yield* this.together(this.focus(this.frameOn(a, b, b.y)), this.turnTo(b, bearing(b, a), 0.7), this.turnTo(a, bearing(a, b), 0.5));
    yield* this.ramp(b, 1);
    const from = { x: a.x, y: a.y, z: a.z, s: a.scale };
    const foot = apply(place(b), [0.98, 0, 0]);
    foot[1] = Math.max(from.y, b.y - 0.02);
    yield* this.tween(0.45, (k) => {
      a.x = lerp(from.x, foot[0], k);
      a.y = lerp(from.y, foot[1], k);
      a.z = lerp(from.z, foot[2], k);
      a.scale = lerp(from.s, b.scale * 0.68, k);
      if (Math.random() < 0.3) this.fx.trail(apply(place(a), [-0.5, 0, 0]), false, DUST.plaine);
    });
    yield* this.tween(0.85, (k) => {
      const p = apply(place(b), [lerp(0.98, SLOT_X[a.slot], k), 0, 0]);
      const up = Math.min(1, k * 2);
      a.x = p[0];
      a.z = p[2];
      a.y = lerp(foot[1], b.y + DECK_Y, up);
      a.pitch = 0.32 * Math.sin(Math.min(1, k * 2) * Math.PI);
      a.scale = b.scale * lerp(0.68, ABOARD_SCALE, k);
      // La barge s'enfonce sous le poids
      b.held = true;
      b.pitch = -0.06 * Math.sin(k * Math.PI);
    });
    a.pitch = 0;
    a.aboard = b.id;
    a.held = b.held = false;
    yield* this.together(this.ramp(b, 0), this.orbit(0.45));
  }

  private *unload(e: Extract<GameEvent, { t: 'unload' }>): Script {
    const a = this.actors.get(e.unit);
    const b = this.actors.get(e.barge);
    if (!a || !b) return;
    const to = this.stand(e.to, a.kind);
    yield* this.together(this.focus(this.frameOn(b, to, b.y)), this.turnTo(b, bearing(b, to), 0.7));
    yield* this.ramp(b, 1);
    a.held = true;
    a.aboard = null;
    const x0 = SLOT_X[a.slot];
    yield* this.tween(0.8, (k) => {
      const p = apply(place(b), [lerp(x0, 1, k), 0, 0]);
      a.x = p[0];
      a.z = p[2];
      a.y = lerp(b.y + DECK_Y, Math.max(b.y, to.y), Math.max(0, k * 2 - 1));
      a.pitch = -0.32 * Math.sin(Math.max(0, k * 2 - 1) * Math.PI);
      a.scale = b.scale * lerp(ABOARD_SCALE, 0.68, k);
    });
    const from = { x: a.x, y: a.y, z: a.z, s: a.scale };
    yield* this.tween(0.45, (k) => {
      a.x = lerp(from.x, to.x, k);
      a.y = lerp(from.y, to.y, k);
      a.z = lerp(from.z, to.z, k);
      a.scale = lerp(from.s, UNIT_SCALE[a.kind], k);
      if (Math.random() < 0.3) this.fx.trail(apply(place(a), [-0.5, 0, 0]), false, DUST.plaine);
    });
    a.held = false;
    yield* this.together(this.ramp(b, 0), this.orbit(0.4));
  }

  // -------------------------------------------------------------- Minerai

  private *extract(e: Extract<GameEvent, { t: 'extract' }>): Script {
    const a = this.actors.get(e.unit);
    if (!a) return;
    const home = this.stand(e.at, a.kind);
    const gem = this.crystalAt(e.at, e.left);
    const dir = bearing(home, { x: gem[0], z: gem[2] });
    a.held = true;
    a.tiredGoal = 0;
    // Recule d'un pas pour amener la pointe du foret sur le cristal.
    const back = { x: gem[0] - Math.cos(dir) * 0.84, z: gem[2] - Math.sin(dir) * 0.84 };
    const slide = (p: { x: number; z: number }, d: number) => {
      const { x, z } = a;
      return this.tween(d, (k) => {
        a.x = lerp(x, p.x, k);
        a.z = lerp(z, p.z, k);
      });
    };
    yield* this.together(this.focus(this.frameOn(home, { x: gem[0], z: gem[2] }, home.y, 0.92), 0.85), this.turnTo(a, dir, 0.8), slide(back, 0.7));
    const spin = (rate: number) => (a.pose.spin += this.dt * rate);
    yield* this.tween(0.35, (k) => {
      a.pose.arm = 0.42 * k;
      spin(26 * k);
    });
    const id = key(e.at.q, e.at.r);
    const ground = DUST[this.tiles.get(id)!.t];
    yield* this.together(
      this.orbit(1.5, 0.22),
      this.tween(1.5, (k) => {
        spin(30);
        a.x = back.x + Math.cos(dir) * 0.05 * k + (Math.random() - 0.5) * 0.014;
        a.z = back.z + Math.sin(dir) * 0.05 * k + (Math.random() - 0.5) * 0.014;
        a.pose.arm = 0.42 + 0.06 * k + (Math.random() - 0.5) * 0.02;
        this.crystalShake = { key: id, k };
        this.shake = Math.max(this.shake, 0.012);
        this.fx.drill([gem[0], gem[1] + 0.12, gem[2]], ground);
        if (Math.random() < 0.25) this.fx.smoke(apply(place(a), [-0.06, 0.68, 0.19]), 1, 0.05);
      }, (k) => k),
    );
    this.crystalShake = null;
    const d = this.deposits.get(id);
    if (d) d.amount = e.left;
    this.fx.crystalBurst(gem);
    this.shake = 0.05;
    this.flash(gem);
    yield* this.together(
      this.toss([gem[0], gem[1] + 0.15, gem[2]], () => apply(place(a), [-0.29, 0.34, 0]), 0.6),
      this.tween(0.5, (k) => {
        a.pose.arm = 0.48 * (1 - k);
        spin(26 * (1 - k));
      }),
    );
    a.cargo = e.cargo;
    yield* this.together(slide(home, 0.45), this.orbit(0.45));
    a.held = false;
  }

  /** Une pépite décrit une cloche jusqu'à sa destination. */
  private *toss(from: Vec3, to: () => Vec3, d: number): Script {
    const v: PropView = { mesh: 'nugget', x: from[0], y: from[1], z: from[2], yaw: 0, tilt: 0, sx: 1.3, sy: 1.3, sz: 1.3, color: [1, 1, 1], glow: 0 };
    this.flying.push(v);
    yield* this.tween(d, (k) => {
      const p = to();
      v.x = lerp(from[0], p[0], k);
      v.y = lerp(from[1], p[1], k) + Math.sin(k * Math.PI) * 0.75;
      v.z = lerp(from[2], p[2], k);
      v.yaw = k * 7;
      v.tilt = k * 5;
    }, (k) => k);
    this.flying = this.flying.filter((o) => o !== v);
  }

  /** Dépôt à la base ou chargement d'une barge. */
  private *handOver(unit: number, target: { x: number; y: number; z: number } | null, n: number, barge: number | null): Script {
    const a = this.actors.get(unit);
    const b = barge === null ? undefined : this.actors.get(barge);
    if (!a) return;
    const goal = b ?? target;
    if (!goal) return;
    a.tiredGoal = 0;
    const apart = Math.hypot(goal.x - a.x, goal.z - a.z) > 0.3;
    const turn = apart ? this.turnTo(a, wrap(bearing(a, goal) + (UNITS[a.kind].medium === 'terre' ? Math.PI : 0)), 0.6) : this.wait(0);
    yield* this.together(this.focus(this.frameOn(a, goal, goal.y)), turn);
    for (let i = 0; i < n; i++) {
      const from = a.kind === 'foreuse' ? apply(place(a), [-0.29, 0.4, 0]) : apply(place(a), [0.1, 0.25, 0]);
      a.cargo = Math.max(0, a.cargo - 1);
      const slot = b ? b.cargo : 0;
      yield* this.toss(from, () => (b ? this.cargoSpot(b, slot) : [goal.x, goal.y, goal.z]), 0.5);
      if (b) b.cargo++;
      else {
        this.ring(goal.x, goal.y + 0.03, goal.z, TEAM[a.owner], 0.9);
        this.popups.push({ at: [goal.x, goal.y + 0.5, goal.z], text: `+${i + 1}`, age: 0 });
      }
      this.shake = 0.015;
    }
    yield* this.orbit(0.55);
  }

  /** Place d'une pépite sur le pont d'une barge, en laissant libres les véhicules. */
  private cargoSpot(b: Actor, i: number): Vec3 {
    const taken = [...this.actors.values()].filter((o) => o.aboard === b.id).map((o) => o.slot);
    const slots = [0, 1].filter((s) => !taken.includes(s));
    const s = slots[Math.floor(i / 2) % Math.max(1, slots.length)] ?? 0;
    return apply(place(b), [SLOT_X[s], DECK_Y, i % 2 ? 0.15 : -0.15]);
  }

  private ring(x: number, y: number, z: number, color: Vec3, size: number, life = 0.5): void {
    this.rings.push({ d: { x, y, z, r: 0.1, width: 0.09, dash: false, fill: 0, circle: true, color, alpha: 1 }, age: 0, life, grow: size });
  }

  // -------------------------------------------------------------- Combat

  private flash(at: Vec3): void {
    if (this.shot) this.lines = { at, age: 0, seed: Math.random() * 100 };
  }

  private body(a: Actor): Vec3 {
    return [a.x, a.y + 0.28 * a.scale, a.z];
  }

  private *aimAt(a: Actor, b: Actor): Script {
    const from = a.pose.turret;
    const delta = wrap(bearing(a, b) - a.yaw - from);
    yield* this.tween(0.2 + Math.abs(delta) * 0.16, (k) => (a.pose.turret = from + delta * k));
  }

  private *kick(a: Actor): Script {
    yield* this.tween(0.06, (k) => (a.pose.recoil = k));
    yield* this.tween(0.3, (k) => (a.pose.recoil = 1 - k));
  }

  /** Tir tendu : éclair, traceur, impact. */
  private *shoot(a: Actor, b: Actor, damage: number, dies: boolean): Script {
    yield* this.aimAt(a, b);
    yield* this.wait(0.12);
    const shots = a.kind === 'vedette' ? 5 : 1;
    const salvo = Array.from({ length: shots }, (_, i) => this.round(a, b, i, shots, damage, dies));
    yield* this.together(...salvo);
    yield* this.orbit(dies ? 1 : 0.75, 0.07);
  }

  /** Un coup d'une salve ; seul le dernier porte les dégâts. */
  private *round(a: Actor, b: Actor, i: number, shots: number, damage: number, dies: boolean): Script {
    yield* this.wait(i * 0.1);
    const m = chain(place(a), muzzle(a.kind, a.pose));
    const p = apply(m, [0, 0, 0]);
    const to = this.body(b);
    const d = norm(sub(to, p));
    this.fx.muzzle(p, d, shots > 1 ? 0.6 : 1.15);
    this.shake = shots > 1 ? 0.02 : 0.05;
    const last = i === shots - 1;
    yield* this.together(this.kick(a), this.bullet(p, to, shots > 1 ? 0.7 : 1.2, last ? () => this.hit(b, damage, d, dies) : () => this.fx.impact(to, 0.4)));
  }

  private *bullet(from: Vec3, to: Vec3, size: number, then: () => void): Script {
    const yaw = Math.atan2(to[2] - from[2], to[0] - from[0]);
    const v: PropView = { mesh: 'puff', x: 0, y: 0, z: 0, yaw, tilt: 0, sx: 0.2 * size, sy: 0.04 * size, sz: 0.04 * size, color: [1, 0.93, 0.5], glow: 1 };
    this.flying.push(v);
    yield* this.tween(0.13, (k) => {
      v.x = lerp(from[0], to[0], k);
      v.y = lerp(from[1], to[1], k);
      v.z = lerp(from[2], to[2], k);
    }, (k) => k);
    this.flying = this.flying.filter((o) => o !== v);
    then();
  }

  private hit(b: Actor, damage: number, d: Vec3, dies: boolean): void {
    const at = this.body(b);
    b.hp -= damage;
    b.flash = 1;
    this.fx.impact(at, 1);
    this.shake = dies ? 0.16 : 0.09;
    this.flash(at);
    this.popups.push({ at: [b.x, b.y + 0.75, b.z], text: `−${damage}`, age: 0 });
    if (dies) {
      this.fx.explosion([b.x, b.y, b.z], TEAM[b.owner]);
      this.ring(b.x, b.y + 0.06, b.z, [1, 0.95, 0.8], 1.5, 0.4);
      this.actors.delete(b.id);
      for (const o of [...this.actors.values()]) if (o.aboard === b.id) this.actors.delete(o.id);
      return;
    }
    // Le choc repousse la cible un instant
    this.jolts.push({ a: b, d, t: 0 });
  }

  private *attack(e: Extract<GameEvent, { t: 'attack' }>): Script {
    const a = this.actors.get(e.att);
    const b = this.actors.get(e.def);
    if (!a || !b) return;
    a.tiredGoal = 0;
    const y = (a.y + b.y) / 2;
    if (a.kind === 'mortier') yield* this.lob(a, b, e.damage, e.lost.includes(b.id));
    else {
      yield* this.together(this.focus(this.frameOn(a, b, y)), this.aimAt(a, b));
      yield* this.shoot(a, b, e.damage, e.lost.includes(b.id));
    }
    if (e.counter > 0) yield* this.shoot(b, a, e.counter, e.lost.includes(a.id));
    yield* this.wait(0.25);
    yield* this.together(...[a, b].filter((o) => this.actors.has(o.id)).map((o) => this.rest(o)));
  }

  private *rest(a: Actor): Script {
    const t = a.pose.turret;
    const arm = a.pose.arm;
    const back = restPose(a.kind);
    yield* this.tween(0.25, (k) => {
      a.pose.turret = lerp(t, back.turret, k);
      a.pose.arm = lerp(arm, back.arm, k);
    });
  }

  /** Tir en cloche : la caméra suit l'obus du mortier jusqu'à sa cible. */
  private *lob(a: Actor, b: Actor, damage: number, dies: boolean): Script {
    const near = this.frameOn(a, b, a.y);
    const close: CameraPose = { ...near, x: a.x, z: a.z, y: a.y + 0.35, dist: near.dist * 0.62 };
    yield* this.together(this.focus(close), this.aimAt(a, b));
    yield* this.tween(0.35, (k) => (a.pose.arm = lerp(MORTAR_REST, 0.95, k)));
    yield* this.wait(0.15);
    const p = apply(chain(place(a), muzzle(a.kind, a.pose)), [0, 0, 0]);
    const to = this.body(b);
    const d = norm(sub(to, p));
    this.fx.muzzle(p, norm([d[0], 1.2, d[2]]), 1.5);
    this.fx.smoke([a.x, a.y + 0.05, a.z], 8, 0.09, 0.2);
    this.shake = 0.1;
    this.flash(p);
    const v: PropView = { mesh: 'puff', x: 0, y: 0, z: 0, yaw: Math.atan2(d[2], d[0]), tilt: 0, sx: 0.13, sy: 0.085, sz: 0.085, color: [0.3, 0.31, 0.38], glow: 0 };
    this.flying.push(v);
    const span = Math.hypot(to[0] - p[0], to[2] - p[2]);
    const high = 1 + span * 0.3;
    const land: CameraPose = { ...near, x: b.x, z: b.z, y: b.y + 0.2, dist: near.dist * 0.72 };
    yield* this.together(
      this.kick(a),
      this.cinematic ? this.travel(() => land, 0.95) : this.wait(0),
      this.tween(1, (k) => {
        v.x = lerp(p[0], to[0], k);
        v.z = lerp(p[2], to[2], k);
        v.y = lerp(p[1], to[1], k) + 4 * high * k * (1 - k);
        v.tilt = Math.atan2(to[1] - p[1] + 4 * high * (1 - 2 * k), span);
        if (Math.random() < 0.6) this.fx.trail([v.x, v.y - 0.05, v.z], true, [1, 1, 1]);
      }, (k) => k),
    );
    this.flying = this.flying.filter((o) => o !== v);
    this.ring(b.x, b.y + 0.05, b.z, [1, 0.95, 0.8], 1.3, 0.4);
    this.fx.impact(to, 1.5);
    this.hit(b, damage, [d[0] * 0.6, 0, d[2] * 0.6], dies);
    yield* this.orbit(1, 0.08);
  }

  // -------------------------------------------------------------- Base et marée

  private *produce(e: Extract<GameEvent, { t: 'produce' }>): Script {
    const a = this.actors.get(e.unit) ?? this.enter(e.unit);
    if (!a) return;
    a.held = true;
    a.tiredGoal = 0;
    const goal = this.stand(e.at, a.kind);
    const size = UNIT_SCALE[a.kind];
    const sea = UNITS[a.kind].medium === 'eau';
    a.scale = 0.001;
    yield* this.focus(this.frameOn(goal, goal, goal.y));
    if (sea) {
      // Le navire tombe à l'eau
      a.scale = size;
      yield* this.tween(0.45, (k) => (a.y = goal.y + 2.4 * (1 - k)), (k) => k * k);
      this.fx.splash([goal.x, goal.y, goal.z]);
      this.shake = 0.06;
      this.ring(goal.x, goal.y + 0.02, goal.z, [1, 1, 1], 1.2, 0.6);
      yield* this.tween(0.5, (k) => (a.y = goal.y - 0.14 * Math.sin(k * Math.PI) * (1 - k)), (k) => k);
    } else {
      // Le véhicule sort de la plateforme
      this.ring(goal.x, goal.y + 0.03, goal.z, TEAM[a.owner], 1, 0.6);
      yield* this.tween(0.7, (k) => {
        a.scale = size * (0.2 + 0.8 * k);
        a.y = goal.y - 0.35 * (1 - k);
        a.yaw = (a.owner === 0 ? 0 : Math.PI) + (1 - k) * 2.6;
      });
      this.fx.smoke([goal.x, goal.y, goal.z], 9, 0.08, 0.25);
      this.shake = 0.03;
    }
    a.held = false;
    yield* this.orbit(0.5);
  }

  private *tide(from: TideLevel, to: TideLevel): Script {
    if (this.shot) yield* this.release();
    yield* this.tween(1.5, (k) => (this.sea = lerp(SEA[from], SEA[to], k)));
  }

  /** Fin de partie au score : les deux bases quittent la planète. */
  private *takeoff(): Script {
    if (this.shot) yield* this.release();
    yield* this.tween(2.4, (k) => {
      this.lift = k * 16;
      if (k > 0.55) return;
      this.shake = 0.05;
      for (const b of this.game.state.bases) {
        const p = this.point(b);
        this.fx.thrust([p.x, this.groundAt(b) - BASE_H + this.lift, p.z]);
      }
    }, (k) => k * k * k);
  }

  // -------------------------------------------------------------- Image

  /** Avance l'animation et dessine. `ov` décrit la sélection en cours. */
  frame(dt: number, ov: Overlay, dpr: number): void {
    this.step(Math.min(dt, 0.06));
    this.jolts = this.jolts.filter((j) => (j.t += this.dt) < 0.3);
    const canvas = this.scene.canvas;
    const pose = { ...this.pose };
    const s = this.shake * Math.min(1, pose.dist / 6);
    pose.x += Math.sin(this.time * 71) * s;
    pose.y += Math.sin(this.time * 83 + 1) * s;
    pose.z += Math.sin(this.time * 67 + 2) * s;
    const units = [...this.actors.values()].map((a) => this.unitView(a));
    this.scene.render({
      time: this.time,
      camera: pose,
      tiles: this.tileViews(pose),
      units,
      bases: this.game.state.bases.map((b, i) => ({ ...this.point(b), y: this.groundAt(b) - BASE_H - 0.02 + this.lift, owner: i })),
      props: this.props(),
      decals: this.decals(ov),
      ocean: true,
      shadowRadius: Math.min(21, Math.max(3.5, pose.dist * 0.62)),
    }, canvas.width, canvas.height, dpr);
    this.drawHud(ov, dpr);
  }

  private unitView(a: Actor): UnitView {
    const j = this.jolts.find((o) => o.a === a);
    const k = j ? Math.sin((j.t / 0.3) * Math.PI) * 0.13 : 0;
    return {
      kind: a.kind, owner: a.owner, x: a.x + (j ? j.d[0] * k : 0), y: a.y, z: a.z + (j ? j.d[2] * k : 0), yaw: a.yaw, pitch: a.pitch, roll: a.roll,
      scale: a.scale, pose: a.pose, flash: a.flash * 0.8, tired: this.shot ? 0 : a.tired * 0.75,
    };
  }

  private tileViews(c: CameraPose): TileView[] {
    const sin = Math.sin(c.yaw);
    const cos = Math.cos(c.yaw);
    const k = Math.min(1, this.dt * 8);
    return [...this.tiles.values()].map((t) => {
      // Un pic entre la caméra et l'action s'efface vers le sol.
      const x = t.x - c.x;
      const z = t.z - c.z;
      const ahead = x * sin + z * cos;
      const hides = this.shot && ahead > 0.7 && Math.abs(x * cos - z * sin) < 2.4 && (t.t === 'crete' || t.t === 'plaine');
      t.squash += ((hides ? 0.12 : 1) - t.squash) * k;
      let foam = 0;
      t.near.forEach((n, i) => {
        if (n && TOP[n.t] >= this.sea) foam |= 1 << i;
      });
      return { x: t.x, z: t.z, t: t.t, variant: t.variant, rot: t.rot, squash: t.squash, foam, sea: this.sea };
    });
  }

  private props(): PropView[] {
    const out: PropView[] = [...this.fx.views(), ...this.flying];
    const nugget = (p: Vec3, s: number, yaw: number) => out.push({ mesh: 'nugget', x: p[0], y: p[1], z: p[2], yaw, tilt: 0, sx: s, sy: s, sz: s, color: [1, 1, 1], glow: 0 });
    for (const [id, d] of this.deposits) {
      const wobble = this.crystalShake?.key === id ? this.crystalShake.k : 0;
      for (let i = 0; i < d.amount; i++) {
        const p = this.crystalAt(d, i);
        const shake = i === d.amount - 1 ? wobble : 0;
        const s = 1.15 * (1 - shake * 0.3);
        out.push({
          mesh: 'crystal', x: p[0] + (shake ? (Math.random() - 0.5) * 0.03 : 0), y: p[1], z: p[2], yaw: i * 2.1 + d.q, tilt: shake ? (Math.random() - 0.5) * 0.16 : 0,
          sx: s, sy: s * (0.9 + 0.2 * ((i * 0.37) % 1)), sz: s, color: [1, 1, 1], glow: 0,
        });
      }
    }
    for (const a of this.actors.values()) {
      if (a.scale < 0.05) continue;
      if (a.kind === 'foreuse') for (let i = 0; i < a.cargo; i++) nugget(apply(place(a), [-0.29, 0.31, i ? 0.1 : -0.1]), a.scale * 1.25, i * 2 + a.yaw);
      else if (a.kind === 'barge') for (let i = 0; i < a.cargo; i++) nugget(this.cargoSpot(a, i), a.scale * 1.5, i * 2 + a.yaw);
    }
    return out;
  }

  private decals(ov: Overlay): Decal[] {
    const out: Decal[] = this.rings.map((r) => {
      const k = r.age / r.life;
      return { ...r.d, r: 0.1 + r.grow * (1 - (1 - k) ** 3), alpha: 1 - k * k };
    });
    const on = 1 - this.away;
    if (on < 0.02) return out;
    const g = this.game;
    const s = g.state;
    const mark = (h: Hex, r: number, width: number, color: Vec3, o: Partial<Decal> = {}) => {
      const p = this.point(h);
      out.push({ x: p.x, y: this.surfaceAt(h) + 0.022, z: p.z, r, width, dash: false, fill: 0, circle: false, color, ...o, alpha: (o.alpha ?? 1) * on });
    };
    const WHITE: Vec3 = [1, 1, 1];
    const INK: Vec3 = [0.11, 0.12, 0.17];
    // Annonce de la marée : cases qui changent au prochain tour
    if (s.round < s.lastRound) {
      for (const c of s.cells) {
        const later = g.waterAt(c.q, c.r, s.round + 1);
        if (g.waterAt(c.q, c.r) !== later) mark(c, 0.8, 0.06, later ? [0.04, 0.33, 0.72] : WHITE, { dash: true });
      }
    }
    for (const k of ov.reachable.keys()) {
      const [q, r] = k.split(',').map(Number);
      mark({ q, r }, 0.88, 0.065, WHITE, { fill: 0.4 });
    }
    for (const h of ov.unload) {
      mark(h, 0.88, 0.02, WHITE, { fill: 0.5 });
      mark(h, 0.88, 0.1, INK, { dash: true });
    }
    for (const h of ov.marks) {
      mark(h, 0.98, 0.2, WHITE);
      mark(h, 0.94, 0.09, INK, { dash: true });
    }
    if (ov.selected && ov.selected.aboard === null) {
      const beat = 0.02 * Math.sin(this.time * 5);
      mark(ov.selected, 0.95 + beat, 0.16, INK);
      mark(ov.selected, 0.92 + beat, 0.09, WHITE);
    }
    return out;
  }

  private drawHud(ov: Overlay, dpr: number): void {
    const hud = this.hud;
    hud.clear();
    const h = this.scene.canvas.height;
    const u = h / (2 * Math.tan(FOV / 2) * this.pose.dist);
    const on = 1 - this.away;
    if (on > 0.05) {
      hud.alpha = on;
      for (const d of this.deposits.values()) {
        if (d.amount <= 0) continue;
        const p = this.point(d);
        hud.amount([p.x + 0.5, this.surfaceAt(d), p.z + 0.5], d.amount, u);
      }
      for (const a of this.actors.values()) {
        if (a.aboard !== null || a.scale < 0.3) continue;
        const unit = this.game.unitById(a.id);
        hud.unit({
          at: [a.x, a.y, a.z], kind: a.kind, owner: a.owner, hp: a.hp, cargo: a.cargo,
          passengers: [...this.actors.values()].filter((o) => o.aboard === a.id).length,
          stranded: !this.script && unit !== undefined && this.game.isStranded(unit),
        }, Math.max(u, 16 * dpr));
      }
      for (const t of ov.targets) hud.reticle(this.at(t, 0.15), u, t === ov.aimed);
      for (const m of ov.marks) hud.arrow(this.at(m, 0), u, this.time);
    }
    hud.alpha = 1;
    if (this.lines) hud.lines(this.lines.at, this.lines.age, this.lines.seed);
    for (const p of this.popups) hud.popup(p, this.shot ? h : h * 0.55);
  }

  private at(h: Hex, up: number): Vec3 {
    const p = this.point(h);
    return [p.x, this.surfaceAt(h) + up, p.z];
  }
}
