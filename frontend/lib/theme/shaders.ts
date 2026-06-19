/** GLSL sources for the interactive shader wallpapers (rendered by components/theme/ShaderFX).
 *  Each fragment shader reacts to the cursor (u_mouse) and the most recent click (u_click/u_clickT),
 *  and pulls its palette from the active theme (u_c1 = accent, u_c2 = accent-2, u_c3 = base). */

export type ShaderName =
  | "aurora"
  | "plasma"
  | "liquid"
  | "grid"
  | "warp"
  | "cosmos"
  | "rain"
  | "snow"
  | "metal"
  | "hex"
  | "lava";

export const VERT = `
attribute vec2 a_pos;
void main(){ gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

/** Shared helpers + uniform declarations prepended to every fragment shader.
 *  Conventions: u_mouse / u_click are 0..1 with origin at the BOTTOM-LEFT (matching gl_FragCoord).
 *  u_clickT is seconds since the last click (starts large, so no ripple until the user clicks). */
const PRELUDE = `
precision highp float;
uniform vec2  u_res;
uniform float u_time;
uniform vec2  u_mouse;
uniform vec2  u_click;
uniform float u_clickT;
uniform float u_density;
uniform float u_speed;
uniform vec3  u_c1;
uniform vec3  u_c2;
uniform vec3  u_c3;

float hash21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm(vec2 p){
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++){ v += a * vnoise(p); p = rot(0.6) * p * 2.0; a *= 0.5; }
  return v;
}
float segDist(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
// One depth layer of twinkling, size-varied stars. g = grid-space coords (the scale you pass sets
// both density and apparent size, so different scales read as different distances).
float starLayer(vec2 g, float t, float seed){
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  float h = hash21(id + seed);
  float present = step(0.86, h);
  vec2 off = (vec2(hash21(id + seed + 1.3), hash21(id + seed + 2.7)) - 0.5) * 0.85;
  float d = length(f - off);
  float size = mix(0.012, 0.05, hash21(id + seed + 3.9));
  float core = smoothstep(size, size * 0.25, d);       // crisp point (tight AA edge, no fuzz)
  float glow = smoothstep(size * 3.5, size, d) * 0.28;  // small halo only
  float tw = 0.55 + 0.45 * sin(t * (0.8 + hash21(id + seed + 5.1) * 2.2) + h * 6.2831);
  return present * (core + glow) * tw;
}
`;

/** Aurora curtains — flowing noise bands that brighten toward the cursor; clicks send a shimmer ring. */
const AURORA = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  float t = u_time * (0.10 + u_speed * 0.22);

  vec3 col = mix(u_c3, u_c3 * 0.3, uv.y);

  float a = 0.0;
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float n = fbm(vec2(uv.x * 2.4 + t + fi * 5.0, t * 0.5 + fi * 3.0));
    float y = 0.34 + fi * 0.17 + (n - 0.5) * 0.5;
    float w = 0.045 + 0.06 * (0.4 + u_density);
    float band = smoothstep(w, 0.0, abs(uv.y - y)) * (0.65 - fi * 0.14);
    a += band;
  }

  // cursor draws light into the curtain
  float md = distance(vec2(uv.x * aspect, uv.y), vec2(u_mouse.x * aspect, u_mouse.y));
  a *= 1.0 + smoothstep(0.45, 0.0, md) * 1.8;

  // click shimmer
  float cd = distance(vec2(uv.x * aspect, uv.y), vec2(u_click.x * aspect, u_click.y));
  a += max(0.0, sin(cd * 34.0 - u_clickT * 7.0)) * exp(-u_clickT * 2.2) * smoothstep(0.5, 0.0, cd) * 0.8;

  vec3 ac = mix(u_c1, u_c2, uv.y * 1.1 + 0.1);
  col += ac * a;

  // faint star field up high
  // crisp, depth-layered twinkling stars (three distances) that parallax with the cursor
  float tt = u_time * (0.7 + u_speed);
  vec2 sky = vec2(uv.x * aspect, uv.y);
  vec2 par = (u_mouse - 0.5) * 0.12;
  float sf = 0.0;
  sf += starLayer((sky + par * 0.3) * 7.0, tt * 1.2, 0.0) * 0.9;
  sf += starLayer((sky + par * 0.6) * 11.0, tt * 1.0, 11.0) * 0.6;
  sf += starLayer((sky + par * 1.0) * 16.0, tt * 0.7, 23.0) * 0.4;
  col += sf * (1.0 - uv.y * 0.4) * mix(vec3(1.0), u_c2, 0.3);

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Domain-warped plasma — a lava-lamp field that warps and heats toward the cursor; clicks ripple out. */
const PLASMA = `
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res.xy) / u_res.y;
  vec2 m  = (u_mouse - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float t = u_time * (0.12 + u_speed * 0.22);

  vec2 p = uv * 2.2;
  vec2 warp = vec2(fbm(p + t), fbm(p.yx - t + 5.0));
  p += (warp - 0.5) * 1.6;

  // the cursor bends the field toward itself
  float pull = smoothstep(0.9, 0.0, length(m - uv));
  p += (m - uv) * pull * 0.7;

  float n  = fbm(p * 1.5 + warp + t);
  float n2 = fbm(p * 2.6 - t * 0.6);

  vec3 col = mix(u_c3, u_c1, smoothstep(0.15, 0.85, n));
  col = mix(col, u_c2, smoothstep(0.45, 0.95, n2));
  col += u_c2 * pull * 0.4;

  // click ripple
  vec2 cp = (u_click - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float cd = length(cp - uv);
  col += u_c1 * max(0.0, sin(cd * 28.0 - u_clickT * 9.0)) * exp(-u_clickT * 2.4) * smoothstep(0.7, 0.0, cd) * 0.8;

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Caustic water — layered flowing light. The cursor leaves a live ripple; clicks drop a ring. */
const LIQUID = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  vec2 p = uv * vec2(aspect, 1.0) * 5.0;
  float t = u_time * (0.18 + u_speed * 0.3);

  vec2 mp = u_mouse * vec2(aspect, 1.0) * 5.0;
  float mr = sin(length(p - mp) * 4.0 - u_time * 3.0) * exp(-length(p - mp) * 0.8) * 0.6;

  vec2 cp = u_click * vec2(aspect, 1.0) * 5.0;
  float cr = sin(length(p - cp) * 6.0 - u_clickT * 10.0) * exp(-u_clickT * 2.0) * exp(-length(p - cp) * 0.5);

  vec2 q = p;
  float c = 0.0;
  for (int i = 0; i < 4; i++){
    q += vec2(fbm(q + t), fbm(q.yx - t)) * 0.7;
    c += abs(sin(q.x + t) + sin(q.y + t));
  }
  c = c * 0.25 + mr + cr;
  float caustic = pow(abs(sin(c * 3.14159)), 2.2);

  vec3 col = mix(u_c3, u_c1, uv.y * 0.5 + 0.25);
  col += u_c2 * caustic;
  col += u_c2 * max(0.0, mr) * 1.2;
  col += vec3(1.0) * pow(caustic, 4.0) * 0.25;

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Synthwave grid — a neon perspective floor + scan-banded sun. The cursor steers the sun and the
 *  horizon parallax; a click sends a glowing pulse rolling down the grid. */
const GRID = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  float horizon = 0.46;

  vec3 col = mix(mix(u_c3, u_c1 * 0.5, 0.45), u_c3 * 0.25, smoothstep(horizon, 1.0, uv.y));

  // sun (follows cursor x), with horizontal scan bands
  vec2 sp = vec2(0.5 + (u_mouse.x - 0.5) * 0.5, 0.74);
  float sun = smoothstep(0.185, 0.17, length((uv - sp) * vec2(aspect, 1.0)));
  float bands = step(0.4, fract((sp.y - uv.y) * 22.0));
  bands = mix(1.0, bands, step(uv.y, sp.y));
  vec3 sunCol = mix(u_c2, u_c1, smoothstep(sp.y - 0.18, sp.y + 0.18, uv.y));
  col = mix(col, sunCol, sun * bands);

  // floor grid
  if (uv.y < horizon){
    float d = horizon - uv.y + 0.001;
    float z = 0.2 / d;
    float pulse = max(0.0, sin(z * 2.0 - u_clickT * 9.0)) * exp(-u_clickT * 1.6);
    float roll = u_time * (0.5 + u_speed) + pulse * 1.5;

    float gy = abs(fract(z - roll) - 0.5) * 2.0;
    float lineY = smoothstep(0.14, 0.0, gy);
    float xw = (uv.x - 0.5) * aspect * z * 1.6 + (u_mouse.x - 0.5) * z * 0.5;
    float gx = abs(fract(xw) - 0.5) * 2.0;
    float lineX = smoothstep(0.14, 0.0, gx);

    float grid = max(lineX, lineY);
    float fade = smoothstep(0.0, 0.12, d) * smoothstep(0.55, 0.05, d);
    col = mix(col, u_c1, grid * fade);
    col += u_c2 * grid * fade * 0.5 + pulse * u_c1 * fade * 0.35;
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Hyperspace — a radial star tunnel you steer with the cursor; a click triggers a warp-speed burst. */
const WARP = `
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res.xy) / u_res.y;
  vec2 dir = (u_mouse - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  uv -= dir * 0.45;

  float r = length(uv) + 0.0008;
  float ang = atan(uv.y, uv.x) / 6.2831853 + 0.5;
  float burst = exp(-u_clickT * 1.8);
  float speed = u_time * (0.35 + u_speed * 0.8) + burst * 3.0;
  float z = 0.25 / r + speed;

  vec3 col = mix(u_c3, vec3(0.0), smoothstep(0.0, 0.7, r));

  float bright = 0.0;
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float n = 60.0 + fi * 45.0 + u_density * 40.0;
    vec2 cell = vec2(floor(ang * n), floor(z * (1.0 + fi * 0.5)));
    float on = step(0.84, hash21(cell + fi * 13.0));
    float fa = fract(ang * n) - 0.5;
    float fz = fract(z * (1.0 + fi * 0.5));
    bright += on * smoothstep(0.5, 0.0, abs(fa)) * smoothstep(1.0, 0.0, fz) * (1.0 - fi * 0.22);
  }
  bright *= smoothstep(0.04, 0.18, r);

  vec3 starCol = mix(u_c1, u_c2, hash21(vec2(floor(ang * 60.0), 1.0)));
  col += starCol * bright * (1.0 + burst * 2.5);
  col += u_c1 * smoothstep(0.28, 0.0, r) * (0.25 + burst * 0.6);

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Deep space — depth-layered twinkling stars, a drifting galaxy band/nebula, a faint constellation,
 *  and shooting stars (periodic + spawned from clicks). Cursor parallaxes the star layers. */
const COSMOS = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  vec2 p = vec2(uv.x * aspect, uv.y);
  float t = u_time * (0.03 + u_speed * 0.06);
  float tt = u_time * (0.6 + u_speed * 0.8);
  vec2 par = (u_mouse - 0.5) * 0.16;

  vec3 col = u_c3 * 0.55; // deep, dark base so stars pop

  // galaxy: a tight milky-way band with fine star-dust (not a soft blob)
  vec2 gp = (uv - 0.5) * vec2(aspect, 1.0) * 2.2;
  gp = rot(0.5) * gp;
  float band = exp(-abs(gp.y + 0.18 * sin(gp.x * 1.3 + t)) * 2.4);
  float dust = fbm(gp * 3.0 + vec2(t, -t * 0.6));
  float dust2 = fbm(gp * 6.5 - vec2(t * 0.4, t));
  vec3 gcol = mix(u_c1, u_c2, dust2);
  col += gcol * band * (0.25 + dust * 0.9) * (0.5 + dust2 * 0.7) * 0.7;
  col += u_c1 * pow(band, 2.5) * 0.22;

  // crisp depth-layered stars (near -> far) with parallax, plus dense dust along the band
  float sf = 0.0;
  sf += starLayer((p + par * 0.3) * 6.0, tt * 1.2, 0.0) * 1.0;
  sf += starLayer((p + par * 0.6) * 10.0, tt * 1.0, 12.0) * 0.7;
  sf += starLayer((p + par * 1.0) * 16.0, tt * 0.7, 24.0) * 0.45;
  sf += starLayer((p + par * 0.5) * 13.0, tt * 1.1, 40.0) * band * 0.9;
  col += sf * mix(vec3(1.0), u_c1, 0.1);

  // periodic shooting star (appears ~60% of cycles)
  float seed = floor(u_time * 0.3);
  float ph = fract(u_time * 0.3);
  vec2 sdir = normalize(vec2(0.8, -0.5));
  vec2 sstart = vec2(hash21(vec2(seed, 1.7)) * aspect, 0.65 + 0.3 * hash21(vec2(seed, 3.1)));
  vec2 spos = sstart + sdir * ph * (aspect + 0.5);
  float sd = segDist(p, spos, spos - sdir * 0.16);
  float shoot = smoothstep(0.006, 0.0, sd) * smoothstep(1.0, 0.6, ph) * smoothstep(0.0, 0.06, ph);
  col += shoot * vec3(1.0) * step(0.4, hash21(vec2(seed, 9.0)));

  // a click sends a shooting star streaking from the cursor
  vec2 cdir = normalize(vec2(0.7, -0.55));
  vec2 cstart = vec2(u_click.x * aspect, u_click.y);
  vec2 cpos = cstart + cdir * u_clickT * (aspect + 0.5) * 0.5;
  float csd = segDist(p, cpos, cpos - cdir * 0.18);
  col += smoothstep(0.008, 0.0, csd) * exp(-u_clickT * 1.2) * vec3(1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

/** Rain — slanted falling streaks in depth layers; the cursor adds wind; a click splashes a ripple. */
const RAIN = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  vec3 col = mix(u_c3, u_c3 * 0.55, uv.y);
  float t = u_time * (1.2 + u_speed * 1.8);
  float wind = (u_mouse.x - 0.5) * 1.5;
  float rain = 0.0;
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float scale = 22.0 + fi * 16.0;
    vec2 g = vec2(uv.x * aspect * scale + fi * 3.0, uv.y * scale * 0.6);
    g.x += g.y * (0.28 + wind * 0.15) + wind;
    g.y -= t * (1.0 + fi * 0.5);
    vec2 id = floor(g);
    float drop = step(0.9, hash21(id + fi * 7.0));
    float fy = fract(g.y);
    float line = smoothstep(0.14, 0.0, abs(fract(g.x) - 0.5));
    float seg = smoothstep(0.0, 0.1, fy) * smoothstep(1.0, 0.4, fy);
    rain += drop * line * seg * (0.4 + fi * 0.25);
  }
  col += rain * mix(u_c1, u_c2, 0.4) * 0.85;
  vec2 cpt = vec2(u_click.x * aspect, u_click.y);
  float cd = distance(vec2(uv.x * aspect, uv.y), cpt);
  col += u_c2 * max(0.0, sin(cd * 32.0 - u_clickT * 12.0)) * exp(-u_clickT * 3.0) * smoothstep(0.3, 0.0, cd) * 0.6;
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Snow — drifting flakes in depth layers that sway; the cursor blows them sideways; click flashes. */
const SNOW = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  vec3 col = mix(u_c3, u_c3 * 0.7, uv.y);
  float t = u_time * (0.25 + u_speed * 0.5);
  float wind = (u_mouse.x - 0.5) * 1.2;
  float snow = 0.0;
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float scale = 7.0 + fi * 6.0;
    vec2 g = vec2(uv.x * aspect, uv.y) * scale;
    g.y += t * (1.0 + fi * 0.6);
    g.x += sin(g.y * 0.6 + fi * 2.0) * 0.35 + wind * (1.0 + fi);
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float present = step(0.82, hash21(id + fi * 11.0));
    vec2 off = (vec2(hash21(id + 1.7), hash21(id + 3.3)) - 0.5) * 0.6;
    float d = length(f - off);
    float size = mix(0.06, 0.16, hash21(id + 4.5));
    snow += present * smoothstep(size, size * 0.3, d) * (0.5 + fi * 0.3);
  }
  col += snow * mix(vec3(1.0), u_c1, 0.15);
  float cd = distance(vec2(uv.x * aspect, uv.y), vec2(u_click.x * aspect, u_click.y));
  col += u_c1 * exp(-u_clickT * 3.0) * smoothstep(0.4, 0.0, cd) * 0.3;
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Liquid metal — chrome metaballs with metallic banding + speculars; a blob tracks the cursor. */
const METAL = `
void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * u_res.xy) / u_res.y;
  vec2 m = (u_mouse - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float t = u_time * (0.18 + u_speed * 0.3);
  float v = 0.0;
  for (int i = 0; i < 4; i++){
    float fi = float(i);
    vec2 c = 0.55 * vec2(sin(t + fi * 1.7), cos(t * 0.8 + fi * 2.3));
    v += 0.10 / (length(uv - c) + 0.05);
  }
  v += 0.16 / (length(uv - m) + 0.05);
  v += fbm(uv * 2.5 + t) * 0.6;
  float band = sin(v * 3.0);
  float spec = pow(0.5 + 0.5 * band, 8.0);
  vec3 col = mix(u_c3, u_c1, 0.5 + 0.5 * band);
  col = mix(col, u_c2, smoothstep(0.55, 1.0, abs(band)));
  col += vec3(1.0) * spec * 0.55;
  vec2 cp = (u_click - 0.5) * vec2(u_res.x / u_res.y, 1.0);
  float cd = length(cp - uv);
  col += vec3(1.0) * max(0.0, sin(cd * 24.0 - u_clickT * 10.0)) * exp(-u_clickT * 2.5) * smoothstep(0.6, 0.0, cd) * 0.4;
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Honeycomb — a hex grid that breathes; cells light up near the cursor; a click pulses outward. */
const HEX = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * 8.0;
  vec2 m = (u_mouse - 0.5) * vec2(aspect, 1.0) * 8.0;
  vec2 cl = (u_click - 0.5) * vec2(aspect, 1.0) * 8.0;
  float t = u_time * (0.4 + u_speed * 0.6);
  vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - s * 0.5;
  vec2 b = mod(p - s * 0.5, s) - s * 0.5;
  float useA = step(dot(a, a), dot(b, b));
  vec2 gv = mix(b, a, useA);
  vec2 id = p - gv;
  vec2 ap = abs(gv);
  float edge = max(dot(ap, vec2(0.5, 0.8660254)), ap.x);
  float outline = smoothstep(0.5, 0.46, edge) - smoothstep(0.46, 0.42, edge);
  float h = hash21(id);
  float pulse = 0.5 + 0.5 * sin(t * 2.0 + h * 6.2831);
  float mglow = smoothstep(3.5, 0.0, length(id - m));
  float cwave = exp(-u_clickT * 1.4) * max(0.0, sin(length(id - cl) * 0.7 - u_clickT * 6.0));
  float glow = pulse * 0.25 + mglow * 0.9 + cwave * 0.8;
  vec3 col = u_c3;
  col += u_c1 * outline * (0.5 + glow);
  col += u_c2 * smoothstep(0.46, 0.0, edge) * glow * 0.5;
  gl_FragColor = vec4(col, 1.0);
}
`;

/** Lava — molten rock with glowing cracks and pools; the cursor heats it; a click erupts a ring. */
const LAVA = `
void main(){
  vec2 uv = gl_FragCoord.xy / u_res.xy;
  float aspect = u_res.x / u_res.y;
  vec2 p = uv * vec2(aspect, 1.0) * 3.0;
  vec2 m = u_mouse * vec2(aspect, 1.0) * 3.0;
  float t = u_time * (0.08 + u_speed * 0.16);
  vec2 q = p + vec2(fbm(p + t), fbm(p.yx - t)) * 0.9;
  float f = fbm(q * 1.6 + t * 0.5);
  float heat = smoothstep(0.42, 0.78, f);
  float crack = 1.0 - smoothstep(0.0, 0.07, abs(f - 0.42));
  float glow = heat + crack * 0.8;
  glow += smoothstep(1.0, 0.0, length(p - m)) * 0.5;
  glow = clamp(glow, 0.0, 1.0);
  vec3 rock = u_c3 * 0.5;
  vec3 lava = mix(u_c1, u_c2, heat);
  vec3 col = mix(rock, lava, glow);
  col += u_c2 * pow(glow, 3.0) * 0.5;
  vec2 cp = u_click * vec2(aspect, 1.0) * 3.0;
  float cd = length(cp - p);
  col += u_c2 * max(0.0, sin(cd * 8.0 - u_clickT * 8.0)) * exp(-u_clickT * 2.0) * smoothstep(1.5, 0.0, cd) * 0.6;
  gl_FragColor = vec4(col, 1.0);
}
`;

const MAIN: Record<ShaderName, string> = {
  aurora: AURORA,
  plasma: PLASMA,
  liquid: LIQUID,
  grid: GRID,
  warp: WARP,
  cosmos: COSMOS,
  rain: RAIN,
  snow: SNOW,
  metal: METAL,
  hex: HEX,
  lava: LAVA,
};

export function fragSource(name: ShaderName): string {
  return PRELUDE + MAIN[name];
}
