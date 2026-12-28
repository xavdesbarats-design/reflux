/**
 * Programmes GPU. Rendu « anime » : lumière en deux tons, ombres franches,
 * contour encré obtenu en dessinant l'envers du modèle légèrement gonflé.
 */

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
`;

/** Position d'un sommet : véhicule (matrices de pièces) ou série d'instances. */
const PLACE = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=2) in vec3 aSmooth;
layout(location=3) in vec4 aCol;
layout(location=4) in float aPart;
#ifdef INSTANCED
layout(location=5) in vec4 iA; // x, y, z, lacet
layout(location=6) in vec4 iB; // échelle x, y, z, tangage
layout(location=7) in vec4 iC; // teinte, incandescence
vec3 turn(vec3 v) {
  float c = cos(iB.w), s = sin(iB.w);
  v = vec3(c * v.x - s * v.y, s * v.x + c * v.y, v.z);
  c = cos(iA.w); s = sin(iA.w);
  return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
}
vec3 worldPos() { return turn(aPos * iB.xyz) + iA.xyz; }
vec3 worldDir(vec3 n) { return normalize(turn(n / max(iB.xyz, vec3(.001)))); }
#else
uniform mat4 uParts[3];
vec3 worldPos() { return (uParts[int(aPart + .5)] * vec4(aPos, 1.)).xyz; }
vec3 worldDir(vec3 n) { return normalize(mat3(uParts[int(aPart + .5)]) * n); }
#endif
`;

const LIGHT = `
uniform vec3 uSun;
uniform highp sampler2DShadow uShadow;
in vec4 vShade;
float shade(float ndl) {
  vec3 p = vShade.xyz * .5 + .5;
  float s = 0.;
  if (p.x < 0. || p.y < 0. || p.x > 1. || p.y > 1.) return 1.;
  vec2 t = 1. / vec2(textureSize(uShadow, 0));
  for (int i = 0; i < 4; i++) s += texture(uShadow, vec3(p.xy + t * vec2(i & 1, i >> 1) - .5 * t, p.z - .0006 - .0012 * (1. - ndl)));
  return smoothstep(.35, .65, s * .25);
}
`;

export const TOON_VS = (instanced: boolean) => HEAD + (instanced ? '#define INSTANCED\n' : '') + PLACE + `
uniform mat4 uView;
uniform mat4 uLight;
out vec3 vNor;
out vec4 vCol;
out vec4 vShade;
out float vGlow;
void main() {
  vec3 w = worldPos();
  vNor = worldDir(aNor);
  vCol = aCol;
  vGlow = 0.;
#ifdef INSTANCED
  vCol.rgb *= iC.rgb;
  vGlow = iC.a;
#endif
  vShade = uLight * vec4(w + vNor * .015, 1.);
  gl_Position = uView * vec4(w, 1.);
}`;

export const TOON_FS = HEAD + LIGHT + `
uniform vec3 uTeam;
uniform float uFlash;
uniform float uTired;
in vec3 vNor;
in vec4 vCol;
in float vGlow;
out vec4 color;
void main() {
  vec3 base = mix(vCol.rgb, vCol.rgb * uTeam, vCol.a);
  vec3 n = normalize(vNor);
  float ndl = dot(n, uSun);
  float lit = smoothstep(.02, .1, ndl) * shade(max(ndl, 0.));
  vec3 dark = base * vec3(.56, .56, .74);
  vec3 c = mix(dark, base, lit);
  c += base * .16 * smoothstep(.8, .9, ndl) * lit;
  c = mix(c, base, clamp(vGlow, 0., 1.));
  float g = dot(c, vec3(.3, .55, .15));
  c = mix(c, vec3(g) * .72 + vec3(.05, .06, .1), uTired);
  color = vec4(mix(c, vec3(1.), uFlash), 1.);
}`;

/** Contour : l'envers du modèle, poussé vers l'extérieur d'une épaisseur en pixels. */
export const INK_VS = (instanced: boolean) => HEAD + (instanced ? '#define INSTANCED\n' : '') + PLACE + `
uniform mat4 uView;
uniform vec3 uInk; // épaisseur en pixels, taille de la vue
void main() {
  vec4 p = uView * vec4(worldPos(), 1.);
  vec2 n = dot(aSmooth, aSmooth) < .01 ? vec2(0.) : (uView * vec4(worldDir(aSmooth), 0.)).xy * uInk.yz;
  float ink = uInk.x;
#ifdef INSTANCED
  ink *= step(iC.a, .5);
#endif
  p.xy += n / max(length(n), .0001) * ink * 2. / uInk.yz * p.w;
  gl_Position = p;
}`;

export const INK_FS = HEAD + `
out vec4 color;
void main() { color = vec4(.085, .09, .15, 1.); }`;

export const SHADOW_VS = (instanced: boolean) => HEAD + (instanced ? '#define INSTANCED\n' : '') + PLACE + `
uniform mat4 uLight;
void main() { gl_Position = uLight * vec4(worldPos(), 1.); }`;

export const SHADOW_FS = HEAD + 'void main() {}';

// ---------------------------------------------------------------- Eau

export const WATER_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNor;
layout(location=5) in vec4 iA; // x, z, fond, surface
layout(location=6) in vec4 iB; // côtés bordés d'écume, haut-fond (0..1), large (0/1), graine
uniform mat4 uView;
uniform mat4 uLight;
out vec3 vWorld;
out vec2 vLocal;
out vec4 vShade;
out float vTop;
flat out vec4 vInfo;
void main() {
  vec3 w = iB.z > .5
    ? vec3(iA.x + aPos.x * 90., iA.w, iA.y + aPos.z * 90.)
    : vec3(iA.x + aPos.x, mix(iA.z, iA.w, aPos.y), iA.y + aPos.z);
  vWorld = w;
  vLocal = aPos.xz;
  vTop = aNor.y;
  vInfo = iB;
  vShade = uLight * vec4(w, 1.);
  gl_Position = uView * vec4(w, 1.);
}`;

export const WATER_FS = HEAD + LIGHT + `
uniform float uTime;
uniform vec3 uFocus;
uniform vec3 uBack;
in vec3 vWorld;
in vec2 vLocal;
in float vTop;
flat in vec4 vInfo;
out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Vagues dessinées : traits effilés, portés par une ondulation lente.
float strokes(vec2 p, float k, float limit) {
  float y = (p.y + .13 * sin(p.x * 1.7 + uTime * .5) + .05 * sin(p.x * 4.1 - uTime * .7)) * k;
  float row = floor(y);
  float n = noise(vec2(p.x * 1.1 + row * 17.3 - uTime * .22, row * 3.7));
  float w = (n - limit) * .55;
  float d = abs(fract(y) - .5);
  float a = fwidth(y) + .0001;
  return smoothstep(w + a, w - a, d) * step(0., w);
}
// Reflets de fond : mailles claires façon caustiques.
float web(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float a = 8., b = 8.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(x, y);
    float h = hash(i + g);
    vec2 o = g + .5 + .36 * vec2(sin(uTime * .8 + h * 6.3), cos(uTime * .7 + h * 11.)) - f;
    float d = dot(o, o);
    if (d < a) { b = a; a = d; } else if (d < b) b = d;
  }
  return 1. - smoothstep(.03, .1, sqrt(b) - sqrt(a));
}
void main() {
  if (vInfo.z > .5) {
    float s = strokes(vWorld.xz * .8, 1.3, .62);
    float far = smoothstep(14., 46., distance(vWorld.xz, uFocus.xz));
    color = vec4(mix(mix(vec3(.075, .235, .45), vec3(.13, .35, .6), s), uBack, far), 1.);
    return;
  }
  float shallow = vInfo.y;
  vec3 deep = vec3(.10, .46, .87);
  vec3 lagoon = vec3(.16, .77, .92);
  vec3 c = mix(deep, lagoon, shallow);
  float alpha = mix(.86, .7, shallow);
  if (vTop > .5) {
    float under = strokes(vWorld.xz + vec2(3.1, .37), 1.9, .5);
    c = mix(c, c * vec3(.62, .8, .92), under * (1. - shallow) * .8);
    if (shallow > .02) c = mix(c, vec3(.72, .97, 1.), web(vWorld.xz * 2.2) * .5 * shallow);
    float crest = strokes(vWorld.xz, 1.55, .6);
    c = mix(c, vec3(.93, .99, 1.), crest * .95);
    alpha = mix(alpha, 1., crest);
    // Écume contre les rives, et liseré clair au bord de la tuile
    int bits = int(vInfo.x + .5);
    float edge = 9., foam = 0.;
    for (int i = 0; i < 6; i++) {
      float a = float(i) * 1.0471976;
      vec2 n = vec2(cos(a), -sin(a));
      float d = .827 - dot(vLocal, n);
      edge = min(edge, d);
      if ((bits >> i & 1) == 1) {
        float along = dot(vWorld.xz, vec2(-n.y, n.x));
        float reach = .085 + .035 * sin(along * 9. + uTime * 1.6) + .03 * sin(along * 5. - uTime * 1.1);
        float line = reach + .07 + .02 * sin(uTime * 1.3 + along * 3.);
        foam = max(foam, smoothstep(reach + .012, reach - .012, d));
        foam = max(foam, .75 * smoothstep(.022, .008, abs(d - line)));
      }
    }
    c = mix(c, c + .16, smoothstep(.05, .03, edge));
    c = mix(c, vec3(1.), foam);
    alpha = mix(alpha, 1., foam);
  } else {
    c *= .72;
    alpha = .95;
  }
  c = mix(c * vec3(.62, .64, .8), c, shade(1.));
  color = vec4(c, alpha);
}`;

// ---------------------------------------------------------------- Marquages au sol

export const DECAL_VS = HEAD + `
layout(location=0) in vec3 aPos;
layout(location=5) in vec4 iA; // x, y, z, rayon
layout(location=6) in vec4 iB; // épaisseur du trait, tirets (0/1), remplissage, cercle (0/1)
layout(location=7) in vec4 iC; // couleur, opacité
uniform mat4 uView;
out vec2 vP;
flat out vec4 vB;
flat out vec4 vC;
flat out float vR;
void main() {
  vP = aPos.xz * (iA.w + .1);
  vB = iB; vC = iC; vR = iA.w;
  gl_Position = uView * vec4(iA.x + vP.x, iA.y, iA.z + vP.y, 1.);
}`;

export const DECAL_FS = HEAD + `
uniform float uTime;
in vec2 vP;
flat in vec4 vB;
flat in vec4 vC;
flat in float vR;
out vec4 color;
float hex(vec2 p, float r) {
  const vec3 k = vec3(-.8660254, .5, .5773503);
  p = abs(p.yx);
  p -= 2. * min(dot(k.xy, p), 0.) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}
void main() {
  float d = vB.w > .5 ? length(vP) - vR : hex(vP, vR * .866 - .13) - .13;
  float aa = fwidth(d) + .0001;
  float inside = smoothstep(aa, -aa, d);
  float line = inside * smoothstep(-vB.x - aa, -vB.x + aa, d);
  if (vB.y > .5) line *= smoothstep(.32, .26, abs(fract(atan(vP.y, vP.x) / 6.2831853 * 24. + uTime * .25) - .5));
  float a = max(line, inside * vB.z) * vC.a;
  if (a < .004) discard;
  color = vec4(vC.rgb, a);
}`;
