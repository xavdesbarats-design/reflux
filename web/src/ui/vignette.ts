import { UNITS } from '../engine/rules.js';
import { BASE_H, SEA, TOP, UNIT_SCALE, restPose } from '../gl/models.js';
import { PropView, Scene3D, UnitView } from '../gl/scene3d.js';
import type { VignetteTile } from './intro.js';

/** Longue focale : les cases des bords restent droites. */
const LENS = 0.1;

/**
 * Vignettes des écrans d'explication : quelques cases rendues par la scène 3D
 * (dont le canvas est alors caché par l'écran), puis recopiées dans `ctx`.
 */
export function drawVignette(scene: Scene3D, ctx: CanvasRenderingContext2D, tiles: VignetteTile[], h: number): void {
  const out = ctx.canvas;
  const { canvas } = scene;
  // La vignette doit tenir dans le canvas de jeu ; sinon on la rend plus petite et on l'agrandit.
  const k = Math.min(1, canvas.width / out.width, canvas.height / out.height);
  const w = Math.floor(out.width * k);
  const height = Math.floor(out.height * k);
  const units: UnitView[] = [];
  const props: PropView[] = [];
  const bases: { x: number; y: number; z: number; owner: number }[] = [];
  for (const c of tiles) {
    const sea = c.water ? SEA[2] : SEA[0];
    const top = TOP[c.t];
    if (c.base !== undefined) bases.push({ x: c.x, y: top, z: 0, owner: c.base });
    if (c.unit) {
      const [kind, owner] = c.unit;
      const ship = UNITS[kind].medium === 'eau';
      const beached = ship && !c.water;
      units.push({
        kind, owner, x: c.x, y: (ship ? Math.max(sea, top) : top) + (beached ? 0.11 : 0) + (c.base !== undefined ? BASE_H : 0), z: 0,
        yaw: owner === 0 ? 0.35 : Math.PI - 0.35, pitch: 0, roll: beached ? 0.2 : 0, scale: UNIT_SCALE[kind], pose: restPose(kind), flash: 0, tired: 0,
      });
    }
    for (let i = 0; i < (c.deposit ?? 0); i++) {
      const a = i * 2.4;
      const r = i ? 0.3 : 0;
      props.push({ mesh: 'crystal', x: c.x + Math.cos(a) * r, y: top, z: Math.sin(a) * r, yaw: a, tilt: 0, sx: 1.3, sy: 1.5 - i * 0.12, sz: 1.3, color: [1, 1, 1], glow: 0 });
    }
  }
  scene.render({
    time: 3,
    camera: { x: 0, y: 0, z: 0.12, dist: h / (2 * Math.tan(LENS / 2)), pitch: 0.55, yaw: 0, fov: LENS },
    tiles: tiles.map((c) => ({ x: c.x, z: 0, t: c.t, variant: c.seed % 3, rot: 0, squash: 1, foam: 0, sea: c.water ? SEA[2] : SEA[0] })),
    units, bases, props, decals: [], ocean: false, shadowRadius: 7,
  }, w, height, 1.5);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(canvas, 0, canvas.height - height, w, height, 0, 0, out.width, out.height);
  ctx.restore();
}
