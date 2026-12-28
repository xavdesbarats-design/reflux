import { Terrain, UnitKind } from '../engine/rules.js';
import { STRIDE } from './builder.js';
import { Mat4, Vec3, chain, identity, lookAt, mul, norm, ortho, perspective, rotX, rotY, rotZ, scale, translate } from './mat.js';
import {
  FLOOR, Pose, TOP, baseModel, crystalModel, nuggetModel, pieces, planeModel, puffModel, shardModel, tileModel, unitModel, variants, waterModel,
} from './models.js';
import {
  DECAL_FS, DECAL_VS, INK_FS, INK_VS, SHADOW_FS, SHADOW_VS, TOON_FS, TOON_VS, WATER_FS, WATER_VS,
} from './shaders.js';

/**
 * Rendu WebGL 2 d'une image du jeu. Ce module ne connaît ni les règles ni les
 * animations : il dessine une `Frame`, décrite par `ui/stage.ts`.
 */

export interface CameraPose {
  /** Point visé. */
  x: number;
  y: number;
  z: number;
  dist: number;
  /** Écart à la verticale (0 = plein dessus). */
  pitch: number;
  /** 0 = caméra au sud, l'est à droite. */
  yaw: number;
  /** Ouverture verticale ; `FOV` par défaut. */
  fov?: number;
}

export interface TileView {
  x: number;
  z: number;
  t: Terrain;
  variant: number;
  rot: number;
  /** Hauteur du décor : 1 normal, réduit quand il masquerait l'action. */
  squash: number;
  /** Un bit par voisin à sec (ordre de `DIRECTIONS`) : bord ourlé d'écume. */
  foam: number;
  /** Niveau de la mer sur cette tuile. */
  sea: number;
}

export interface UnitView {
  kind: UnitKind;
  owner: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  scale: number;
  pose: Pose;
  flash: number;
  tired: number;
}

export type PropMesh = 'crystal' | 'nugget' | 'puff' | 'shard';

export interface PropView {
  mesh: PropMesh;
  x: number;
  y: number;
  z: number;
  yaw: number;
  tilt: number;
  sx: number;
  sy: number;
  sz: number;
  color: Vec3;
  /** Au-delà de 0,5 : incandescent, sans contour encré. */
  glow: number;
}

export interface Decal {
  x: number;
  y: number;
  z: number;
  r: number;
  width: number;
  dash: boolean;
  fill: number;
  circle: boolean;
  color: Vec3;
  alpha: number;
}

export interface Frame {
  time: number;
  camera: CameraPose;
  tiles: TileView[];
  units: UnitView[];
  bases: { x: number; y: number; z: number; owner: number }[];
  props: PropView[];
  decals: Decal[];
  /** Mer du large autour du plateau ; sans elle, fond noir (vignettes). */
  ocean: boolean;
  /** Rayon à couvrir par les ombres autour du point visé. */
  shadowRadius: number;
}

export const FOV = 0.42;
const BACK: Vec3 = [0.06, 0.19, 0.37];
const SUN = norm([-0.55, 1, 0.42]);
const SHADOW_SIZE = 2048;
const TEAM: Vec3[] = [[0.94, 0.27, 0.15], [1, 0.69, 0.13]];
const TERRAINS: Terrain[] = ['mer', 'recif', 'marais', 'plaine', 'crete'];
const KINDS: UnitKind[] = ['foreuse', 'rodeur', 'mortier', 'barge', 'vedette'];

interface Mesh {
  vao: WebGLVertexArrayObject;
  count: number;
  /** Tampon d'instances (12 nombres chacune), absent pour les véhicules. */
  inst: WebGLBuffer | null;
  n: number;
}

interface Program {
  p: WebGLProgram;
  u: (name: string) => WebGLUniformLocation | null;
}

/** Position de la caméra dans le monde. */
export function eyeOf(c: CameraPose): Vec3 {
  const s = Math.sin(c.pitch) * c.dist;
  return [c.x + s * Math.sin(c.yaw), c.y + Math.cos(c.pitch) * c.dist, c.z + s * Math.cos(c.yaw)];
}

export function viewMatrix(c: CameraPose, aspect: number): Mat4 {
  // Le « haut » de l'écran est la direction horizontale qui s'éloigne de la caméra : stable même à la verticale.
  const up: Vec3 = [-Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), -Math.cos(c.yaw) * Math.cos(c.pitch)];
  return mul(perspective(c.fov ?? FOV, aspect, Math.max(0.3, c.dist * 0.15), c.dist * 3 + 60), lookAt(eyeOf(c), [c.x, c.y, c.z], up));
}

export class Scene3D {
  private gl: WebGL2RenderingContext;
  private meshes = new Map<string, Mesh>();
  private prog!: Record<'toon' | 'toonI' | 'ink' | 'inkI' | 'shadow' | 'shadowI' | 'water' | 'decal', Program>;
  private shadowTex!: WebGLTexture;
  private shadowFbo!: WebGLFramebuffer;
  private lost = false;

  /** Rend null si WebGL 2 n'est pas disponible : l'appelant garde alors le rendu 2D. */
  static create(canvas: HTMLCanvasElement): Scene3D | null {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    try {
      return new Scene3D(gl);
    } catch (e) {
      console.error(e);
      return null;
    }
  }

  private constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.init();
    // Android peut reprendre le contexte graphique en arrière-plan : on recharge tout au retour.
    gl.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    gl.canvas.addEventListener('webglcontextrestored', () => {
      this.init();
      this.lost = false;
    });
  }

  get canvas(): HTMLCanvasElement {
    return this.gl.canvas as HTMLCanvasElement;
  }

  private init(): void {
    const gl = this.gl;
    this.meshes.clear();
    const prog = (vs: string, fs: string) => this.program(vs, fs);
    this.prog = {
      toon: prog(TOON_VS(false), TOON_FS),
      toonI: prog(TOON_VS(true), TOON_FS),
      ink: prog(INK_VS(false), INK_FS),
      inkI: prog(INK_VS(true), INK_FS),
      shadow: prog(SHADOW_VS(false), SHADOW_FS),
      shadowI: prog(SHADOW_VS(true), SHADOW_FS),
      water: prog(WATER_VS, WATER_FS),
      decal: prog(DECAL_VS, DECAL_FS),
    };
    for (const t of TERRAINS) for (let v = 0; v < variants(t); v++) this.mesh(`${t}${v}`, tileModel(t, v), true);
    for (const k of KINDS) this.mesh(k, unitModel(k), false);
    this.mesh('base', baseModel(), false);
    this.mesh('crystal', crystalModel(), true);
    this.mesh('nugget', nuggetModel(), true);
    this.mesh('puff', puffModel(), true);
    this.mesh('shard', shardModel(), true);
    this.mesh('water', waterModel(), true);
    this.mesh('ocean', planeModel(), true);
    this.mesh('decal', planeModel(), true);

    this.shadowTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.shadowFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private program(vs: string, fs: string): Program {
    const gl = this.gl;
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as [number, string][]) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('Shader : ' + gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Programme : ' + gl.getProgramInfoLog(p));
    const cache = new Map<string, WebGLUniformLocation | null>();
    return {
      p,
      u: (name) => {
        if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p, name));
        return cache.get(name)!;
      },
    };
  }

  private mesh(name: string, data: Float32Array, instanced: boolean): void {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    [3, 3, 3, 4, 1].reduce((off, size, loc) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, STRIDE * 4, off * 4);
      return off + size;
    }, 0);
    let inst: WebGLBuffer | null = null;
    if (instanced) {
      inst = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, inst);
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(5 + i);
        gl.vertexAttribPointer(5 + i, 4, gl.FLOAT, false, 48, i * 16);
        gl.vertexAttribDivisor(5 + i, 1);
      }
    }
    gl.bindVertexArray(null);
    this.meshes.set(name, { vao, count: data.length / STRIDE, inst, n: 0 });
  }

  private fill(name: string, data: number[]): void {
    const gl = this.gl;
    const m = this.meshes.get(name)!;
    m.n = data.length / 12;
    if (!m.n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.inst);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
  }

  private drawInstances(name: string): void {
    const m = this.meshes.get(name)!;
    if (!m.n) return;
    this.gl.bindVertexArray(m.vao);
    this.gl.drawArraysInstanced(this.gl.TRIANGLES, 0, m.count, m.n);
  }

  /** Dessine l'image dans la zone (0, 0, w, h) du canvas, en bas à gauche. */
  render(f: Frame, w: number, h: number, dpr: number): void {
    if (this.lost) return;
    const gl = this.gl;

    // Séries d'instances
    const solid: string[] = [];
    const groups = new Map<string, number[]>();
    const add = (k: string, ...v: number[]) => {
      const g = groups.get(k);
      if (g) g.push(...v);
      else groups.set(k, [...v]);
    };
    const water: number[] = [];
    for (const t of f.tiles) {
      const tone = 0.975 + 0.05 * ((((t.x * 7.3 + t.z * 3.1) % 1) + 1) % 1);
      add(`${t.t}${t.variant}`, t.x, TOP[t.t], t.z, t.rot, 1, t.squash, 1, 0, tone, tone, tone, 0);
      const depth = t.sea - TOP[t.t];
      if (depth > 0.004) water.push(t.x, t.z, TOP[t.t], t.sea, t.foam, t.t === 'mer' ? 0 : 1, 0, 0, 0, 0, 0, 0);
    }
    for (const p of f.props) add(p.mesh, p.x, p.y, p.z, p.yaw, p.sx, p.sy, p.sz, p.tilt, ...p.color, p.glow);
    for (const name of this.meshes.keys()) {
      const m = this.meshes.get(name)!;
      if (!m.inst || name === 'water' || name === 'ocean' || name === 'decal') continue;
      this.fill(name, groups.get(name) ?? []);
      if (m.n) solid.push(name);
    }
    this.fill('water', water);
    this.fill('ocean', f.ocean ? [f.camera.x, f.camera.z, 0, FLOOR + 0.12, 0, 0, 1, 0, 0, 0, 0, 0] : []);
    this.fill('decal', f.decals.flatMap((d) => [d.x, d.y, d.z, d.r, d.width, d.dash ? 1 : 0, d.fill, d.circle ? 1 : 0, ...d.color, d.alpha]));

    // Pièces des véhicules et des bases
    const I = identity();
    const singles = f.units.map((u) => {
      const m = chain(translate(u.x, u.y, u.z), rotY(u.yaw), rotZ(u.pitch), rotX(u.roll), scale(u.scale));
      const parts = new Float32Array(48);
      pieces(u.kind, u.pose).forEach((p, i) => parts.set(mul(m, p), i * 16));
      return { mesh: u.kind as string, parts, owner: u.owner, flash: u.flash, tired: u.tired };
    });
    for (const b of f.bases) {
      const parts = new Float32Array(48);
      parts.set(translate(b.x, b.y, b.z), 0);
      parts.set(I, 16);
      parts.set(I, 32);
      singles.push({ mesh: 'base', parts, owner: b.owner, flash: 0, tired: 0 });
    }

    const pass = (one: Program, many: Program, setup: (p: Program) => void, tint: boolean) => {
      gl.useProgram(many.p);
      setup(many);
      if (tint) {
        gl.uniform1f(many.u('uFlash'), 0);
        gl.uniform1f(many.u('uTired'), 0);
        gl.uniform3f(many.u('uTeam'), 1, 1, 1);
      }
      for (const n of solid) this.drawInstances(n);
      gl.useProgram(one.p);
      setup(one);
      for (const s of singles) {
        const m = this.meshes.get(s.mesh)!;
        gl.uniformMatrix4fv(one.u('uParts'), false, s.parts);
        if (tint) {
          gl.uniform3fv(one.u('uTeam'), TEAM[s.owner]);
          gl.uniform1f(one.u('uFlash'), s.flash);
          gl.uniform1f(one.u('uTired'), s.tired);
        }
        gl.bindVertexArray(m.vao);
        gl.drawArrays(gl.TRIANGLES, 0, m.count);
      }
    };

    // 1. Ombres portées
    const light = this.lightMatrix(f.camera, f.shadowRadius);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.cullFace(gl.BACK);
    pass(this.prog.shadow, this.prog.shadowI, (p) => gl.uniformMatrix4fv(p.u('uLight'), false, light), false);

    // 2. Volumes en deux tons
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, w, h);
    const back = f.ocean ? BACK : [0, 0, 0];
    gl.clearColor(back[0], back[1], back[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const view = viewMatrix(f.camera, w / h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    const lit = (p: Program) => {
      gl.uniformMatrix4fv(p.u('uView'), false, view);
      gl.uniformMatrix4fv(p.u('uLight'), false, light);
      gl.uniform3fv(p.u('uSun'), SUN);
      gl.uniform1i(p.u('uShadow'), 0);
    };
    pass(this.prog.toon, this.prog.toonI, lit, true);

    // 3. Contour encré, plus épais quand la caméra s'approche
    const perUnit = h / (2 * Math.tan((f.camera.fov ?? FOV) / 2) * f.camera.dist);
    const ink = Math.max(0.8 * dpr, Math.min(3.4 * dpr, perUnit * 0.016));
    gl.cullFace(gl.FRONT);
    pass(this.prog.ink, this.prog.inkI, (p) => {
      gl.uniformMatrix4fv(p.u('uView'), false, view);
      gl.uniform3f(p.u('uInk'), ink, w, h);
    }, false);
    gl.cullFace(gl.BACK);

    // 4. Eau, translucide
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const wp = this.prog.water;
    gl.useProgram(wp.p);
    lit(wp);
    gl.uniform1f(wp.u('uTime'), f.time);
    gl.uniform3f(wp.u('uFocus'), f.camera.x, f.camera.y, f.camera.z);
    gl.uniform3fv(wp.u('uBack'), BACK);
    this.drawInstances('ocean');
    this.drawInstances('water');

    // 5. Marquages au sol
    const dp = this.prog.decal;
    gl.useProgram(dp.p);
    gl.depthMask(false);
    gl.uniformMatrix4fv(dp.u('uView'), false, view);
    gl.uniform1f(dp.u('uTime'), f.time);
    this.drawInstances('decal');
    gl.depthMask(true);
    gl.bindVertexArray(null);
    gl.disable(gl.SCISSOR_TEST);
  }

  /** Projection du soleil centrée sur la zone vue, calée au texel pour que les ombres ne tremblent pas. */
  private lightMatrix(c: CameraPose, radius: number): Mat4 {
    const v = lookAt([SUN[0] * 40, SUN[1] * 40, SUN[2] * 40], [0, 0, 0], [0, 0, -1]);
    const step = (2 * radius) / SHADOW_SIZE;
    const x = v[0] * c.x + v[8] * c.z;
    const y = v[1] * c.x + v[9] * c.z;
    v[12] = -Math.round(x / step) * step;
    v[13] = -Math.round(y / step) * step;
    // Profondeur : le centre de la zone reste à 40 unités du soleil.
    v[14] = -40 - (v[2] * c.x + v[10] * c.z);
    return mul(ortho(radius, 1, 80), v);
  }
}
