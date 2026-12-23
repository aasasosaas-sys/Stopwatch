/* 勉強クエスト: high-quality mode (water, light, the 3D landscape engine and the 3D models).
   index.html downloads this file only when a high quality level is switched on, and evaluates it inside its own scope,
   so everything here can use the game's variables and functions directly.
   After changing this file, set HD_VER in index.html to a new value so that phones fetch the new version. */
(() => {
/* ---------- high-quality mode ----------
   The scene is drawn on three layers (A backdrop, B terrain, C characters) that go to the GPU. Shaders then work out the
   sky, clouds, open sea, shadows, rounded lighting, reflections, light shafts, bloom and tone mapping.
   Water, grass and droplets are simulated here (wave equation, springs, ballistics). If WebGL2 is missing or fails, the normal picture is used. */
const HDN = 256, HDC = 3;   // water cells and their width in world units
HD.h = new Float32Array(HDN); HD.v = new Float32Array(HDN); HD.f = new Float32Array(HDN); HD.gb = new Float32Array(HDN); HD.gv = new Float32Array(HDN); HD.sd = new Float32Array(HDN*4); HD.i0 = 0;
const HD_VS = `#version 300 es
in vec2 a; out vec2 v; void main(){ v = a*.5 + .5; gl_Position = vec4(a, 0., 1.); }`;
const HD_COM = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 v; out vec4 o;
uniform vec2 R; uniform float T, cam; uniform sampler2D tN;
vec3 lin(vec3 c){ return c*c; }
vec2 toP(vec2 u){ return vec2(u.x*R.x, (1. - u.y)*R.y); }
vec2 toU(vec2 p){ return vec2(p.x/R.x, 1. - p.y/R.y); }
float lum(vec3 c){ return dot(c, vec3(.3, .59, .11)); }
float caustic(vec2 q, float t){ float a = texture(tN, q + vec2(t*.021, t*.013)).b, b = texture(tN, q*1.27 + vec2(.37 - t*.017, .11 + t*.019)).b; return pow(min(a, b), 2.2)*2.6; }
`;
const HD_SOIL = `vec3 soil(vec2 w, float d, out vec3 nn, out float ao){ // earth cut open: layers, grit and stones, with the turf hanging over the edge
  float w1 = texture(tN, w*.0045).r, f1 = texture(tN, w*.031).g, f2 = texture(tN, w*.13).r, f3 = texture(tN, w*.47).a, ly = texture(tN, vec2(w.x*.0016, w.y*.021 + w1*.55)).r; vec3 g = mix(vec3(lum(gDirt)), gDirt, .80);
  vec3 c = g*(.30 + .50*smoothstep(.25, .75, ly) + .34*(f1 - .5) + .30*(f2 - .5) + .12*(f3 - .5)); c = mix(c, c*vec3(.62, .58, .60), smoothstep(.56, .60, ly)*smoothstep(.68, .62, ly)); float e = .35; nn = normalize(vec3((f2 - texture(tN, (w + vec2(e, 0.))*.13).r)*1.5 + (f1 - texture(tN, (w + vec2(1.5, 0.))*.031).g)*1.5, (f2 - texture(tN, (w + vec2(0., e))*.13).r)*1.5 + (f1 - texture(tN, (w + vec2(0., 1.5))*.031).g)*1.5, 1.)); ao = .72 + .28*f1;
  if (gs < .5 || gs > 1.5) for (int k = 0; k < 3; k++) { float S = k == 0 ? 23. : k == 1 ? 11. : 5.; vec2 ce = floor(w/S + float(k)*.37); vec3 h = fract(sin(vec3(dot(ce, vec2(127.1, 311.7)), dot(ce, vec2(269.5, 183.3)), dot(ce, vec2(419.2, 371.9))) + float(k)*17.)*43758.5453); if (h.z < (k == 0 ? .62 : .5)) continue; vec2 u = w - (ce - float(k)*.37 + .5 + (h.xy - .5)*.42)*S; float an = h.x*6.28, cs = cos(an), sn = sin(an); u = mat2(cs, sn, -sn, cs)*u; float R1 = S*(.13 + .15*h.y); u /= vec2(R1, R1*(.62 + .3*h.x)); float a = atan(u.y, u.x), l = length(u)*(1. + .10*sin(a*3. + h.y*9.) + .06*sin(a*5. + h.x*20.));
    if (l < 1.) { float z = sqrt(1. - l*l*.92); vec2 q = mat2(cs, -sn, sn, cs)*(u*.85); nn = normalize(vec3(q + (nn.xy)*.35, z + .12)); c = mix(vec3(.20, .19, .18), vec3(.42, .39, .35), h.x)*mix(.28, 1., smoothstep(.01, .14, lum(gDirt)))*(.62 + .5*f1 + .35*f2)*mix(vec3(1.), g*2.2, .25); ao = mix(.45, 1., smoothstep(1., .72, l)); } else ao *= mix(.45, 1., smoothstep(1., 1.45, l)); }
  if (gs < .5) { float b = texture(tN, vec2(w.x*.115, .37)).a*.6 + texture(tN, vec2(w.x*.031, .7)).r*.9, t = 1.3 + b*3.6; if (d < t) { c = mix(vec3(lum(gTop)), gTop, .75)*vec3(1., .92, .66)*mix(.55, .20, d/t)*(.75 + .5*b); nn = normalize(vec3(b - .7, -.35, 1.)); ao = 1.; } else ao *= mix(.40, 1., smoothstep(t, t + 5., d)); }
  else { float t = 2.4 + texture(tN, vec2(w.x*.02, .3)).r*3.4; if (d < t) { c = gTop*(.62 + .25*f1); nn = normalize(vec3(nn.xy, 1.)); ao = 1.; } else ao *= mix(.55, 1., smoothstep(t, t + 4., d)); }
  c *= mix(1., .55, smoothstep(10., 70., d)); return c; }`;
/* sunlight reaching a point (view space: x right, y down, z away). Levels 2 and 3 look it up in a shadow map; level 4 traces rays
   through a tree of all the models on the screen (see g3Tree4). */
const HD_SHD = `
uniform highp sampler2DShadow tS; uniform vec3 sL, sU, sV; uniform vec4 sb; uniform float shOn, smN;
float smap(vec3 v, float nl, float j){ if (shOn < .5) return 1.; vec3 w = v - vec3(sb.xy, 200.), s = vec3(dot(w, sU)/sb.z*.5 + .5, dot(w, sV)/sb.z*.5 + .5, .5 - dot(w, sL)/sb.w*.5); vec2 e = abs(s.xy - .5); if (max(e.x, e.y) > .49 || s.z > .999) return 1.;
  float b = .0014 + .0034*(1. - clamp(nl, 0., 1.)), r0 = 0., a0 = j*6.283; mat2 rm = mat2(cos(a0), sin(a0), -sin(a0), cos(a0)); for (int i = 0; i < 7; i++) { float a = float(i)*2.4, r = sqrt(float(i) + .5)*1.5/smN; r0 += textureLod(tS, vec3(s.xy + rm*vec2(cos(a), sin(a))*r, s.z - b), 0.); } return mix(r0/7., 1., smoothstep(.42, .49, max(e.x, e.y))); }
#ifdef RT
uniform sampler2D tP; uniform float nN;
vec4 bv(int i){ return texelFetch(tP, ivec2(i & 1023, i >> 10), 0); }
float rtp(int i, vec3 o, vec3 d, float tm, out vec3 nr){ // one model part: ball, limb, box or cone, in its own space
  int k = i*5; vec4 a = bv(k), b = bv(k + 1), c = bv(k + 2), h = bv(k + 3); vec3 p = vec3(dot(a.xyz, o) + a.w, dot(b.xyz, o) + b.w, dot(c.xyz, o) + c.w), r = vec3(dot(a.xyz, d), dot(b.xyz, d), dot(c.xyz, d)); float t = -1.; vec3 n = vec3(0.);
  if (h.w < .5) { float A = dot(r, r), B = dot(p, r), C = dot(p, p) - 1., D = B*B - A*C; if (D > 0.) { t = (-B - sqrt(D))/A; n = p + r*t; } }
  else if (h.w < 1.5) { float A = dot(r.xz, r.xz), B = dot(p.xz, r.xz), C = dot(p.xz, p.xz) - 1., D = B*B - A*C, y = 9e9; if (D > 0. && A > 1e-7) { t = (-B - sqrt(D))/A; y = p.y + r.y*t; n = vec3(p.x + r.x*t, 0., p.z + r.z*t); } if (abs(y) > h.y) { t = -1.; vec3 q = p - vec3(0., p.y + r.y*max(0., -dot(p, r)/dot(r, r)) > 0. ? h.y : -h.y, 0.); A = dot(r, r); B = dot(q, r); C = dot(q, q) - 1.; D = B*B - A*C; if (D > 0.) { t = (-B - sqrt(D))/A; n = q + r*t; } } }
  else if (h.w < 2.5) { vec3 m = 1./(r + step(abs(r), vec3(1e-6))*1e-6), q = m*p, e = abs(m)*(h.xyz + .96), t1 = -q - e, t2 = -q + e; float tn = max(max(t1.x, t1.y), t1.z), tf = min(min(t2.x, t2.y), t2.z); if (tn < tf) { t = tn; n = -sign(r)*step(t1.yzx, t1.xyz)*step(t1.zxy, t1.xyz); } }
  else { float R0 = h.x, g = h.z, Q = R0 + g*p.y, G = g*r.y, A = dot(r.xz, r.xz) - G*G, B = dot(p.xz, r.xz) - Q*G, C = dot(p.xz, p.xz) - Q*Q, D = B*B - A*C; if (D > 0.) { float s = sqrt(D), x = (-B - s)/A, x2 = (-B + s)/A; if (A < 0.) { float z = x; x = x2; x2 = z; } if (abs(p.y + r.y*x) < h.y && x > 0.) { t = x; n = vec3(p.x + r.x*x, -g*(Q + G*x), p.z + r.z*x); } } float yc = r.y > 0. ? -h.y : h.y, u = (yc - p.y)/r.y; vec2 w = p.xz + r.xz*u; float Rc = R0 + g*yc; if (u > 0. && dot(w, w) < Rc*Rc && (t < 0. || u < t)) { t = u; n = vec3(0., sign(yc), 0.); } }
  if (t <= 0. || t > tm) return -1.; nr = normalize(a.xyz*n.x + b.xyz*n.y + c.xyz*n.z); return t; }
bool slab(vec3 o, vec3 iv, vec3 a, vec3 b, float tm){ vec3 x = (a - o)*iv, y = (b - o)*iv, m = min(x, y), M = max(x, y); float n = max(max(m.x, m.y), max(m.z, 0.)), f = min(min(M.x, M.y), min(M.z, tm)); return n <= f; }
bool rtAny(vec3 o, vec3 d, float tm){ if (nN < .5) return false; vec3 iv = 1./(d + step(abs(d), vec3(1e-6))*1e-6), n; int i = 0, N = int(nN); for (int g = 0; g < 220; g++) { if (i >= N) break; vec4 a = bv(RTO + i*2), b = bv(RTO + i*2 + 1); if (slab(o, iv, a.xyz, b.xyz, tm)) { if (b.w > .5 && rtp(int(b.w) - 1, o, d, tm, n) > 0.) return true; i++; } else i = int(a.w); } return false; }
float rtHit(vec3 o, vec3 d, float tm, out vec3 n, out vec4 col){ n = vec3(0.); col = vec4(0.); if (nN < .5) return -1.; vec3 iv = 1./(d + step(abs(d), vec3(1e-6))*1e-6), m; float best = tm; int id = -1, i = 0, N = int(nN); for (int g = 0; g < 260; g++) { if (i >= N) break; vec4 a = bv(RTO + i*2), b = bv(RTO + i*2 + 1); if (slab(o, iv, a.xyz, b.xyz, best)) { if (b.w > .5) { float t = rtp(int(b.w) - 1, o, d, best, m); if (t > 0.) { best = t; id = int(b.w) - 1; n = m; } } i++; } else i = int(a.w); } if (id < 0) return -1.; col = bv(id*5 + 4); return best; }
bool near1(vec3 v, float r){ if (nN < .5) return false; int i = 0, N = int(nN); for (int g = 0; g < 220; g++) { if (i >= N) break; vec4 a = bv(RTO + i*2), b = bv(RTO + i*2 + 1); if (all(greaterThan(v, a.xyz - r)) && all(lessThan(v, b.xyz + r))) { if (b.w > .5) return true; i++; } else i = int(a.w); } return false; }   // is anything within r?
bool wide(vec3 o, vec3 d){ if (nN < .5) return false; vec3 iv = 1./(d + step(abs(d), vec3(1e-6))*1e-6); int i = 0, N = int(nN); for (int g = 0; g < 220; g++) { if (i >= N) break; vec4 a = bv(RTO + i*2), b = bv(RTO + i*2 + 1); if (slab(o, iv, a.xyz - 5., b.xyz + 5., 420.)) { if (b.w > .5) return true; i++; } else i = int(a.w); } return false; }   // does anything come near this ray?
float sunVis(vec3 v, vec3 n, float j){ float s = 0.; vec3 o = v + n*.35; if (!wide(o, sL)) return 1.; for (int i = 0; i < SUNR; i++) { float a = (float(i) + j)*2.399963, r = sqrt((float(i) + fract(j*7.31 + float(i)*.618))/float(SUNR))*.055; s += rtAny(o, normalize(sL + sU*cos(a)*r + sV*sin(a)*r), 420.) ? 0. : 1.; } return s/float(SUNR); }   // the sun is a small disc, so shadows get softer with distance
float rtAO(vec3 v, vec3 n, float j, float R1){ float s = 0.; if (!near1(v, R1)) return 1.; vec3 t = normalize(abs(n.y) < .9 ? cross(n, vec3(0., 1., 0.)) : cross(n, vec3(1., 0., 0.))), b = cross(n, t); for (int i = 0; i < AOR; i++) { float a = (float(i) + j)*2.399963, z = (float(i) + fract(j*3.7 + .5))/float(AOR), r = sqrt(z); s += rtAny(v + n*.3, t*cos(a)*r + b*sin(a)*r + n*sqrt(1. - z), R1) ? 0. : 1.; } return s/float(AOR); }
#else
float sunVis(vec3 v, vec3 n, float j){ return smap(v + n*.3, dot(n, sL), j); }
#endif
`;
const HD_RT = '#define RT 1\n#define RTO 5120\n#define SUNR 5\n#define AOR 4\n';   // switched on by level 4
const rtSrc = s => HD.el > 3 ? s.replace('#version 300 es\n', '#version 300 es\n' + HD_RT) : s;
const HD_SCENE = HD_COM + `precision highp sampler2DShadow;
` + HD_SHD + `
uniform vec3 vp3; uniform float crs, H0;
uniform sampler2D tA, tB, tC, tG, tM; uniform float m3;
float gmix(float a, float b, float t){ return abs(a - b) > 40. ? (t < .5 ? a : b) : mix(a, b, t); }
vec4 tc(vec2 u, float l){ vec4 q = textureLod(tC, u, l); if (m3 > .5 && shOn < .5) q.a = max(q.a, textureLod(tM, u, l).a); return q; }
vec4 model(vec2 u){ vec4 m = texture(tM, u); if (m.a < .004) return vec4(0.); vec3 e = min(m.rgb/m.a, vec3(.985)); e *= e; return vec4(e/(1. - e)*m.a, m.a); }   // the 3D models, already lit
uniform vec3 k0, k1, sunC, wTop, wBot; uniform vec2 sunP, hero; uniform vec4 fp; uniform float fpx, gz;
uniform sampler2D tK, tT; uniform vec3 gTop, gHi, gDirt; uniform vec2 gx; uniform float w3, ext, blades, stony; uniform float sunOn, sunR, cloud, starry, hz, liq, dark, sea, snow, detail, flatM, px, wave, cave;
float cl(vec2 q){ return texture(tN, q).r*.62 + texture(tN, q*2.9 + vec2(T*.002, .3)).g*.27 + texture(tN, q*7.3 - vec2(T*.003, 0.)).r*.11; }
vec3 stars(vec2 p, float t){ vec3 c = vec3(0.); if (starry <= 0.) return c; // stars and a faint nebula
    vec2 g = floor(p*1.1), f = fract(p*1.1) - .5; float h = fract(sin(dot(g, vec2(127.1, 311.7)))*43758.5453), s = step(.985, h);
    c += starry*s*smoothstep(.45, .0, length(f))*(.5 + .7*sin(T*2. + h*900.))*vec3(.9, .95, 1.1)*1.6;
    float n = texture(tN, p*.0021 + vec2(T*.0006, 0.)).r*texture(tN, p*.005 + .4).g; c += starry*smoothstep(.2, .55, n)*mix(vec3(.10, .05, .22), vec3(.03, .13, .2), texture(tN, p*.0013).g)*(1. - t);
  
  return c; }
vec3 sky(vec2 p){
  float t = clamp(p.y/R.y, 0., 1.); vec3 c = mix(k0, k1, smoothstep(0., .78, t));
  vec2 d = p - sunP; float r = length(d);
  c += stars(p, t);
  if (sunOn > 0.) { c += sunC*(exp(-r*.06)*.38 + exp(-r*.016)*.10)*sunOn; c = mix(c, sunC*(sunOn > .9 ? 3.2 : 1.3), smoothstep(sunR + .7, sunR - .7, r)); }
  if (cloud > 0. && p.y < 122.) { // a sheet of cloud seen in perspective, lit from the sun
    float h = (122. - p.y)/122., z = 1./(h + .3); vec2 q = vec2((p.x - R.x*.5)*z*.0019 + cam*.00009 + T*.0035, z*.30);
    float n = cl(q); vec2 l = normalize(vec2((sunP.x - p.x), 40.))*vec2(.018, -.018); float n2 = cl(q + l), n3 = cl(q + l*2.4);
    float a = smoothstep(.465, .60, n)*smoothstep(0., .22, h)*cloud, lit = exp(-max(0., n2 - .44)*3.4 - max(0., n3 - .46)*2.6);
    vec3 cc = mix(mix(k0, vec3(.52, .58, .72), .55), vec3(1., .98, .95), lit); cc += sunC*exp(-r*.03)*(1. - a)*.6;   // silver lining
    c = mix(c, cc, a*.93);
  }
  return c;
}
vec3 lavaCol(vec2 q, float hot){ vec2 w = q + .35*vec2(texture(tN, q*.7 + T*.006).r, texture(tN, q*.7 - T*.005).g); float n = texture(tN, w).r*.6 + texture(tN, w*2.7).g*.4, k = smoothstep(.62, .36, n + (1. - hot)*.12);
  return mix(vec3(.10, .015, .01), vec3(1.7, .42, .05), k) + vec3(1.6, 1., .25)*pow(k, 6.)*1.3; }
vec3 ocean(vec2 p){ // open water to the horizon
  float dy = max(p.y - hz, .02), z = 1./(dy*.016 + .012); vec2 w = vec2((p.x - R.x*.5)*z*.011 + cam*.0016, z*.35 + (fp.w > .5 ? cam*.004 : 0.));
  vec2 g = texture(tN, w*.45 + vec2(T*.010, T*.022)).rg + texture(tN, w*1.6 + vec2(-T*.017, T*.03)).gr*.6 + texture(tN, w*4.3 + vec2(T*.03, T*.05)).rg*.35 - .975;
  if (liq > 1.5) return lavaCol(w*.5, 1.);
  float far = exp(-dy*.03), F = mix(.10, .85, far); vec2 rp = vec2(p.x + g.x*46.*(1. - far*.5), hz - 2. - abs(dy*.8 + g.y*34.*(1. - far*.6)));
  vec3 c = mix(mix(wTop, wBot, smoothstep(0., 70., dy)), sky(rp), F); c += wTop*max(0., g.y)*.5*(1. - far);   // light through the wave tops
  float gl = exp(-pow((p.x - sunP.x + g.x*70.)/(9. + dy*.55), 2.)), sp = pow(max(0., texture(tN, w*vec2(5., 3.) + vec2(T*.05, T*.09)).r*1.55 + g.y*.5 - .35), 7.);
  c += sunC*sunOn*gl*sp*4.; float fm = smoothstep(.74, .9, texture(tN, w*1.1 + vec2(T*.012, T*.03)).r + g.y*.35); return c + fm*.35*(1. - far);
}
float H(sampler2D t, vec2 u, float l){ vec4 x = textureLod(t, u, l); return x.a + dot(x.rgb, vec3(.22)); }
vec3 nrm(sampler2D t, vec2 u, float rad, float k){ vec2 e = rad/R; float l = max(0., log2(rad*px)); return normalize(vec3((H(t, u - vec2(e.x, 0.), l) - H(t, u + vec2(e.x, 0.), l))*k, (H(t, u + vec2(0., e.y), l) - H(t, u - vec2(0., e.y), l))*k, 1.)); }
vec3 emis(vec3 a){ float M = max(a.r, max(a.g, a.b)), m = min(a.r, min(a.g, a.b)); return a*smoothstep(.45, .9, M - m)*smoothstep(.62, 1., M); }
uniform float gs;
` + HD_SOIL + `
void main(){
  vec2 p = toP(v), pl = p;
  if (fp.w > .5) { vec2 q = p - vec2(fp.z, 0.), pv = vec2(R.x*.5, R.y*.55); if (fp.y != 0.) { q -= pv; float s = sin(-fp.y), k = cos(-fp.y); q = mat2(k, s, -s, k)*q/1.25 + pv; } pl = q; }
  vec3 gi = min(textureLod(tG, v, 0.).rgb*.5, vec3(.55));
  if (flatM > .5) { vec3 a = lin(texture(tA, v).rgb); vec3 n = nrm(tA, v, 1.6, .9); a *= 1. - n.y*.22 - n.x*.1; o = vec4(a + emis(a)*.45 + a*gi*.9, 0.); return; }
  vec2 L2 = normalize(sunP - p + vec2(0., -30.)); vec3 l3 = normalize(vec3(L2*.95, .8));
  vec2 ua = v; if (sea > .5) ua += vec2(sin(p.y*.11 + T*1.7), cos(p.x*.07 + T*1.3))*vec2(.9, .6)/R;
  vec4 a = texture(tA, ua), b = texture(tB, v), k = texture(tC, v);
  float below = fp.w > .5 ? step(hz, pl.y) : step(hz, p.y)*step(.5, liq + 0.);
  vec3 col = vec3(0.); float fog = 1.;
  vec4 wk = w3 > .5 ? texture(tK, v) : vec4(0.); if (w3 > .5) { col = wk.rgb; { float w = min(col.r, min(col.g, col.b)), w0 = fp.w > .5 ? .6 : .82; col -= max(0., w - w0)*.8*(1. - smoothstep(0., .5, wk.a)); } if (wk.a > .3) col += stars(pl, clamp(pl.y/R.y, 0., 1.))*wk.a; }
  else if (a.a < .995) col = (hz > 0. && pl.y > hz && liq > .5) ? ocean(pl) : sky(pl);
  float r = length(p - sunP), cs = 1.; vec2 wA = vec2(p.x + cam*.45, p.y), wB = vec2(p.x + cam, p.y);
  if (cloud > 0.) cs = mix(1., .74, smoothstep(.50, .66, texture(tN, vec2(p.x + cam*.8, p.y*2.6)*.0013 + vec2(T*.006, 0.)).g)*cloud);
  float bd = (1. - b.a)*(1. - k.a); vec2 gp = vec2(0.); float gf = 0.;
  if (fp.w > .5) { float dz = pl.y - hz; if (dz > 1.) { float z = 130.*gz/dz; gp = vec2((pl.x - R.x*.5)*z/130., cam + z); gf = smoothstep(420., 60., z); } }   // where this pixel lies on the ground ahead
  if (a.a > .004) { // backdrop: soft texture, distance haze, and the shadows that fall on it
    vec3 c = lin(a.rgb/a.a); vec3 n = nrm(tA, v, 4., 1.5);
    float t = texture(tN, wA*.0075).r*.6 + texture(tN, wA*.031).g*.4; if (gf > 0.) c *= mix(1., .55 + .9*(texture(tN, gp*.009).r*.5 + texture(tN, gp*.05).g*.5), gf); c *= mix(1., .62 + .76*t, (.75*detail + .15)*(1. - .7*smoothstep(.6, .95, lum(a.rgb/a.a))));
    float d = max(0., dot(n, l3))/l3.z; c *= (.5 + .42*d)*cs;
    vec2 so = -L2*vec2(15., 15.); float sh = tc(toU(p - so), 2.5 + log2(px)).a*.9 + textureLod(tB, toU(p - so*1.4), 3. + log2(px)).a*.7; c *= mix(vec3(1.), vec3(.55, .6, .74), min(1., sh)*.6);
    float hzf = sea > .5 ? 0. : smoothstep(175., 70., p.y)*(dark > .5 ? .12 : .3); c = mix(c, mix(k1, k0, .25) + sunC*sunOn*exp(-r*.012)*.12, hzf);
    if (sea > .5) c += c*caustic(wA*.0052, T)*(.10 + .34*smoothstep(120., 180., p.y));
    c += emis(c)*(dark > .5 ? 1.4 : .2) + c*gi*(dark > .5 ? 1.1 : .35); col = col*(1. - a.a) + c*a.a;
  }
  float exo = 0.;
  if (ext > .5 && b.a < .995 && p.y > 40.) { // the course is a solid body: look along its top and sides
    const float F = 200., D = 40.; float cx = R.x*.5, py = 0., jt = .5; vec2 pq = p; bool found = false; float z = 0., gy = 999.; int pi = int(floor((p.x - gx.x)/gx.y)); py = texelFetch(tT, ivec2(clamp(pi, 0, 127), 0), 0).r;
    for (int i = 1; i <= 16; i++) { z = float(i)/16.*D; float s = (F + z)/F; vec2 q = vec2(cx + (p.x - cx)*s, H0 + (p.y - H0)*s); int ix = int(floor((q.x - gx.x)/gx.y)); gy = texelFetch(tT, ivec2(clamp(ix, 0, 127), 0), 0).r; if (gx.y < 8.) gy = gmix(gy, texelFetch(tT, ivec2(clamp(ix + 1, 0, 127), 0), 0).r, fract((q.x - gx.x)/gx.y)); if (q.y >= gy && gy < 260.) { found = true; float zl = z - D/16.; for (int k = 0; k < 5; k++) { float zm = (zl + z)*.5, s2 = (F + zm)/F; vec2 q2 = vec2(cx + (p.x - cx)*s2, H0 + (p.y - H0)*s2); int i2 = int(floor((q2.x - gx.x)/gx.y)); float g2 = texelFetch(tT, ivec2(clamp(i2, 0, 127), 0), 0).r; if (gx.y < 8.) g2 = gmix(g2, texelFetch(tT, ivec2(clamp(i2 + 1, 0, 127), 0), 0).r, fract((q2.x - gx.x)/gx.y)); if (q2.y >= g2 && g2 < 260.) { z = zm; q = q2; gy = g2; } else { zl = zm; py = g2; } } pq = q; break; } py = gy; pq = q; }
    if (found) { bool top = abs(gy - py) < 6. && p.y > H0 + 1.; if (top) { float s = (gy - H0)/(p.y - H0); z = clamp((s - 1.)*F, 0., D); pq = vec2(cx + (p.x - cx)*s, gy); } vec2 g = vec2(pq.x + cam, z); vec3 c; float ed = 1.; vec3 key = mix(vec3(1.05, 1., .92), vec3(.8, .85, 1.), dark);
      float n1 = texture(tN, g*.021).g, n2 = texture(tN, g*vec2(.09, .06)).r;
      if (top) { c = mix(gTop, gHi, n2*.8)*(.5 + .7*n1); if (blades > .5) { float bl = texture(tN, vec2(g.x*.32, g.y*.10)).a*.5 + texture(tN, vec2(g.x*.17 + g.y*.02, g.y*.045)).r*.5; c *= .5 + .95*bl; } ed = smoothstep(D, D - 3., z)*.25 + .75; }
      else { c = gDirt*(.44 + .5*texture(tN, vec2(z*.03, pq.y*.02)).g)*mix(1., .5, smoothstep(gy, gy + 60., pq.y)); if (pq.y < gy + 5.) c = gTop*.5; }
      vec2 q2 = vec2(pq.x + z*1.05, pq.y - z*1.2 - 1.), uq = toU(q2); float lo = log2(px) + z*.035, sh = max(tc(uq, lo).a, textureLod(tB, uq, lo).a)*step(q2.x, R.x); sh = smoothstep(.15, .8, sh); sh = max(sh, 1. - sunVis(vec3(pq.x - vp3.x, pq.y - vp3.y, F + z), top ? vec3(0., -1., 0.) : vec3(sign(R.x*.5 - pq.x), 0., 0.), texture(tN, gl_FragCoord.xy/256.).a)); float ct = .25*tc(toU(vec2(pq.x, pq.y - 3.)), log2(px) + 2.).a*exp(-z*.12);
      vec3 li = mix(vec3(.40, .45, .54), vec3(.55, .55, .66), dark) + key*(top ? .74 : .22)*(1. - sh*.92)*cs*mix(1., .7, dark); c *= li*ed*(1. - ct); c += emis(gTop)*dark*.5; col = crs > .5 ? mix(c, col, top ? smoothstep(.0, .35, z/D) : 1.) : c; exo = 1.; bd = 0.; } }
  vec4 md = m3 > .5 ? model(v) : vec4(0.); if (fp.w > .5) col = col*(1. - md.a) + md.rgb;
  vec2 dh = hero - p; float hl = exp(-dot(dh, dh)/5200.)*dark;
  if (b.a > .004) { // terrain
    vec3 c = lin(b.rgb/b.a), n = nrm(tB, v, 1.5, 1.5); float wet = 0.;
    if (wave > .5) { vec3 ab = sqrt(wBot) - sqrt(wTop), q = b.rgb/b.a - sqrt(wTop); float t = clamp(dot(q, ab)/dot(ab, ab), 0., 1.); wet = 1. - smoothstep(.05, .15, length(q - ab*t)); }
    float t1 = texture(tN, wB*.011).r, t2 = texture(tN, wB*.047).g, t3 = texture(tN, wB.yx*.071 + .3).r, tx = t1*.4 + t2*.35 + t3*.25, det = detail*(1. - wet)*(1. - .62*smoothstep(.55, .9, lum(b.rgb/b.a)));
    c *= mix(1., .55 + .9*tx, det); n = normalize(n + vec3((texture(tN, wB*.047 + vec2(.006, 0.)).g - t2), (texture(tN, wB*.047 + vec2(0., .006)).g - t2), 0.)*3.2*det);
    if (w3 > .5 && gf <= 0. && det > .3) { // stones set in the earth, layers of soil
      float gd = ext > .5 ? texelFetch(tT, ivec2(clamp(int(floor((p.x - gx.x)/gx.y)), 0, 127), 0), 0).r : 999.; vec2 sq = wB*.031; float s0 = texture(tN, sq).b, m = smoothstep(.62, .30, s0)*smoothstep(.50, .60, texture(tN, wB*.0061 + .2).g)*smoothstep(.12, .3, 1. - lum(sqrt(c)))*det*stony*smoothstep(gd + 6., gd + 12., p.y); vec2 sg = vec2(texture(tN, sq + vec2(.006, 0.)).b - s0, s0 - texture(tN, sq + vec2(0., .006)).b); c = mix(c, vec3(lum(c))*vec3(1.05, 1., .95)*(1.0 + .7*t2), m*.36); n = normalize(n + vec3(sg*1.5, 0.)*m); c *= 1. - .16*smoothstep(.5, .7, texture(tN, vec2(wB.x*.0023, wB.y*.028)).r)*det; }
    bool cut = false; float cao = 1.; if (crs > .5 && fp.w < .5 && gs < 3.5) { float g9; if (gx.y < 8.) { float u9 = (p.x - gx.x)/gx.y; int i9 = int(floor(u9)); g9 = gmix(texelFetch(tT, ivec2(clamp(i9, 0, 127), 0), 0).r, texelFetch(tT, ivec2(clamp(i9 + 1, 0, 127), 0), 0).r, fract(u9)); } else g9 = texelFetch(tT, ivec2(clamp(int(floor((p.x - gx.x)/gx.y)), 0, 127), 0), 0).r; if (p.y > g9 - .6 && g9 < 260.) { cut = true; c = soil(wB, max(0., p.y - g9), n, cao); } }
    if (gf > 0.) { float q = texture(tN, gp*.013).r*.35 + texture(tN, gp*vec2(.11, .045)).g*.4 + texture(tN, gp.yx*vec2(.12, .31)).r*.25; c *= mix(1., .45 + 1.08*q, gf*(1. - wet)*(1. - .6*smoothstep(.6, .95, lum(b.rgb/b.a)))); }
    float ao = 1.; if (fp.w < .5) ao = 1. - .42*textureLod(tB, toU(p - vec2(0., 11.)), 2.2 + log2(px)).a*(1. - wet*.8);
    float sh = 0.; if (fp.w < .5) { vec2 Ls = normalize(vec2(L2.x*.62, min(L2.y, 0.) - .45)); float jt = texture(tN, v*R*.41).a; for (int i = 0; i < 13; i++) { float d = (float(i) + jt)*3.8 + 1.; sh = max(sh, smoothstep(.34, .85, tc(toU(p + Ls*d), log2(px) + 1. + d*.02).a)*(1. - d/54.)); } }
    if (w3 > .5) sh *= .45; if (m3 > .5 && fp.w < .5) sh = max(sh, (1. - sunVis(vec3(p - vp3.xy, 200.), vec3(0., 0., -1.), texture(tN, gl_FragCoord.xy/256.).a))*.9);
    float d = max(0., dot(n, l3))/l3.z; vec3 key = mix(vec3(1.05, 1., .92), vec3(.8, .85, 1.), dark);
    vec3 li = mix(vec3(.42, .46, .53), vec3(.6, .6, .68), dark)*(1. - n.y*.3)*ao + key*mix(.52, .42, dark)*d*cs*(1. - sh*.95)*(.45 + .55*ao); li *= 1. - sh*.22; if (cut) li *= cao;
    li += vec3(1., .76, .46)*hl*(.75 + .8*max(0., dot(n.xy, normalize(dh + .01))));
    vec3 h3 = normalize(l3 + vec3(0., 0., 1.)); float sp = pow(max(0., dot(n, h3)), 30.)*step(.02, 1. - n.z);
    vec3 e = emis(c); c = c*li + key*sp*(.10 + wet*.5 + snow*.25)*(1. - sh); c += key*pow(1. - n.z, 1.5)*max(0., dot(n.xy, L2))*.55*cs*(1. - sh)*(1. - md.a);
    if (wet > 0.) { vec2 q = gf > 0. ? gp*.011 : wB*.008; if (fp.w > .5) c = mix(c, col, .28); float cc = caustic(q + vec2(T*.02, 0.), T*1.6); c += wet*(mix(wTop, vec3(1.), .35)*cc*(fp.w > .5 ? .16*gf : w3 > .5 ? .07 : .22) + (fp.w > .5 ? vec3(0.) : col*.15 + wTop*.12*smoothstep(170., 80., p.y))); }
    if (snow > .5) { float q = texture(tN, wB*.33).a; c += step(.975, q)*pow(.5 + .5*sin(T*3. + q*700. + p.x*.2), 8.)*2.2*step(.6, lum(b.rgb)); }
    if (sea > .5) c += c*caustic(wB*.0068, T)*.4;
    c += e*(dark > .5 ? 1.7 : .35) + c*gi*(dark > .5 ? 1.5 : .5); float ba = cut && b.a > .5 ? 1. : b.a; col = col*(1. - ba) + c*ba;
  }
  if (fp.w < .5) col = col*(1. - md.a) + md.rgb;
  if (k.a > .004) { // characters
    vec3 c = lin(k.rgb/k.a), n = nrm(tC, v, 1.15, 1.35); n = normalize(n + (nrm(tC, v, 3., 1.) - vec3(0., 0., 1.))*.8);
    float d = max(0., dot(n, l3))/l3.z, cover = fp.w < .5 ? textureLod(tB, toU(p + L2*26.), 3. + log2(px)).a*.4 : 0.; vec3 key = mix(vec3(1.08, 1.02, .93), vec3(.85, .9, 1.), dark);
    vec3 li = mix(vec3(.44, .47, .53), vec3(.62, .62, .7), dark)*(1. - n.y*.35) + key*mix(.52, .45, dark)*d*mix(1., cs, .5)*(1. - cover);
    float rim = pow(1. - n.z, 1.3)*max(0., dot(n.xy, L2)); vec3 h3 = normalize(l3 + vec3(0., 0., 1.)); float sp = pow(max(0., dot(n, h3)), 34.)*smoothstep(.01, .08, 1. - n.z);
    vec3 e = emis(c); c = c*li + key*(rim*.75 + sp*.32)*(1. - cover)*(1. - md.a*.8); if (w3 > .5) { vec2 ru = clamp(v + n.xy*vec2(.22, .30), .01, .99); vec3 rf = min(textureLod(tK, ru, 0.).rgb, vec3(1.6)); float fr = .05 + .55*pow(1. - n.z, 2.); c = mix(c, rf, fr*.55); }   // a coat of lacquer that mirrors the landscape
 if (sea > .5) c += c*caustic(wB*.0075, T)*.3;
    c += e*(dark > .5 ? .7 : .22) + c*gi*(dark > .5 ? 1.1 : .4); col = col*(1. - k.a) + c*k.a;
  }
  float vis = bd*(1. - md.a)*(sea > .5 ? 0. : 1. - a.a)*(w3 > .5 ? wk.a : 1.);
  if (sea > .5) { // sunlight reaching down through the water, blocked by whatever swims in it
    float x = p.x + cam*.35 + p.y*.42, s = texture(tN, vec2(x*.0042 + T*.006, T*.011)).r*texture(tN, vec2(x*.0105 - T*.008, .5 + T*.009)).g, sh = 0.;
    for (int i = 1; i <= 5; i++) sh += tc(toU(p + vec2(float(i)*7.5, -float(i)*17.)), 3. + log2(px)).a; float ray = smoothstep(.17, .42, s)*exp(-p.y*.0062)*(1. - min(1., sh*.5));
    vec3 tint = mix(wTop, vec3(.9, 1., 1.), .45); col = mix(col, mix(wTop, wBot, p.y/R.y)*.8, .10); col += tint*ray*.24; col += tint*exp(-p.y*.05)*.10;
    float ms = texture(tN, (p + vec2(cam*.6, -T*3.))*.02).a*texture(tN, (p + vec2(cam*.6 + T, T*2.))*.031).a; col += smoothstep(.93, .99, ms)*.35*tint;
  }
  if (cave > .5) { float x = p.x + cam*.2 - p.y*.35, s = texture(tN, vec2(x*.0033, T*.003)).r; col += vec3(.32, .3, .62)*smoothstep(.55, .75, s)*exp(-p.y*.011)*.35; }
  o = vec4(col, vis);
}`;
const HD_WATER = HD_COM + `
uniform sampler2D tS, tW, tB, tC, tM; uniform float m3; uniform vec3 wTop, wBot, wFoam, sunC; uniform vec2 sunP; uniform float sunOn, liq, x0, dx, px, big;
vec4 sf(float x){ float f = clamp((x - x0)/dx, 0., 254.); int i = int(f); return mix(texelFetch(tW, ivec2(i, 0), 0), texelFetch(tW, ivec2(i + 1, 0), 0), f - float(i)); }
void main(){
  vec4 sc = texture(tS, v); vec2 p = toP(v); vec4 w = sf(p.x); float d = p.y - w.x;
  if (d < -1. || w.x > 190.) { o = sc; return; }
  float fg = 1. - (1. - texture(tB, v).a)*(1. - texture(tC, v).a)*(1. - texture(tM, v).a*m3); fg = smoothstep(.0, 1., fg); if (fg > .995) { o = sc; return; }
  float sl = (sf(p.x + 5.).x - sf(p.x - 5.).x)*.1, sm = (w.x*2. + sf(p.x + 9.).x + sf(p.x - 9.).x + sf(p.x + 18.).x + sf(p.x - 18.).x)/6.; vec2 q = vec2(p.x + cam, d*2.2 + 40.); d = max(d, 0.);
  vec2 g = texture(tN, q*.0062 + vec2(T*.021, T*.034)).rg + texture(tN, q*.021 + vec2(-T*.03, T*.05)).gr*.55 - .775; g.x += sl*.9;
  vec3 c;
  if (liq > 1.5) { // molten rock
    vec2 u = vec2(p.x + cam, d*1.7)*.0085 + vec2(T*.008, 0.), m = u + .3*vec2(texture(tN, u*.8 + T*.006).r, texture(tN, u*.8 - T*.005).g); float n = texture(tN, m).r*.6 + texture(tN, m*2.6).g*.4, k = smoothstep(.64, .36, n - .16*exp(-d*.16));
    c = mix(vec3(.13, .02, .01), vec3(1.8, .42, .05), k) + vec3(1.9, 1.1, .28)*pow(k, 5.)*1.1; c += vec3(2.4, 1.2, .3)*exp(-d*.55)*(.8 + w.z);
  } else {
    float D = big > .5 ? 85. : 26.; vec3 body = mix(wTop*1.02, wBot, smoothstep(0., D, d)); vec2 rp = vec2(p.x + g.x*(9. + d*.35), min(w.x, sm) - 1. - d*1.12 - abs(g.y)*13.); vec3 rf = texture(tS, toU(rp)).rgb;
    vec3 rr = texture(tS, toU(p + g*vec2(9., 5.))).rgb*exp(-d*vec3(.075, .026, .016)); float F = mix(.62, .10, smoothstep(0., D*.85, d)) + .15*abs(sl);
    c = mix(mix(body, rr, .34*exp(-d*.045)), min(rf, vec3(3.)), clamp(F, 0., .8)); c += mix(wTop, vec3(1.), .3)*caustic(q*.0072 + g*.02, T*1.5)*exp(-d*.022)*.17;
    c += mix(wTop, vec3(.75, 1., .92), .45)*clamp(w.w*.055, 0., .9)*exp(-d*.045)*.55;   // sunlight glowing through a tall crest
    float gl = exp(-pow((p.x - sunP.x + g.x*60.)/(13. + d*.8), 2.)), sp = pow(max(0., texture(tN, q*vec2(.022, .036) + vec2(T*.03, T*.05)).r*1.6 + g.y*.5 - .38), 7.); c += sunC*sunOn*gl*min(sp*4., .85)*exp(-d*.012);
    float fn = texture(tN, q*.03 + vec2(T*.02, 0.)).g, line = smoothstep(2.1, .5, d + (fn - .5)*1.6), fo = smoothstep(.0, .5, w.z*1.25 - d*.055 - fn*.62 + .05)*.85; c = mix(c, wFoam*1.12, clamp(max(line*.92, fo), 0., 1.));
  }
  float cov = smoothstep(-.9, .5, p.y - w.x)*(1. - fg); o = vec4(mix(sc.rgb, c, cov), sc.a*(1. - cov));
}`;
const HD_RAY = HD_COM + `
uniform sampler2D tS; uniform vec2 sunP; uniform vec3 sunC;
void main(){ vec2 d = toU(sunP) - v, s = d/30.*.95, u = v + s*texture(tN, v*R*.37 + T).a; vec3 a = vec3(0.); float k = 1.;
  for (int i = 0; i < 30; i++) { vec4 c = texture(tS, u); float r = length(toP(u) - sunP); a += min(c.rgb, vec3(2.))*c.a*exp(-r*.017)*k; u += s; k *= .972; } o = vec4(a/30.*sunC, 1.); }`;
const HD_DOWN = HD_COM + `uniform sampler2D tS; uniform vec2 e; uniform float first;
void main(){ vec3 c = texture(tS, v + e*vec2(-1., -1.)).rgb + texture(tS, v + e*vec2(1., -1.)).rgb + texture(tS, v + e*vec2(-1., 1.)).rgb + texture(tS, v + e).rgb; c *= .25; if (first > .5) { c = min(c, vec3(9.)); float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.02, 1.9, l)*.6; } o = vec4(c, 1.); }`;
const HD_UP = HD_COM + `uniform sampler2D tS; uniform vec2 e; uniform float g;
void main(){ vec3 c = texture(tS, v).rgb*4.; c += (texture(tS, v + e*vec2(1., 0.)).rgb + texture(tS, v - e*vec2(1., 0.)).rgb + texture(tS, v + e*vec2(0., 1.)).rgb + texture(tS, v - e*vec2(0., 1.)).rgb)*2.;
  c += texture(tS, v + e).rgb + texture(tS, v - e).rgb + texture(tS, v + e*vec2(1., -1.)).rgb + texture(tS, v + e*vec2(-1., 1.)).rgb; o = vec4(c/16.*g, 1.); }`;
const HD_FIN = HD_COM + `uniform sampler2D tS, tG, tR; uniform float rayK, heat, sea, dark, lv, flare; uniform vec2 sunP;
void main(){
  vec2 u = v, q = v - .5; if (sea > .5) u += vec2(sin(v.y*26. + T*1.6), cos(v.x*22. + T*1.3))*.0011;
  if (heat > .5) { float k = smoothstep(.75, .0, v.y); u += (texture(tN, vec2(v.x*1.5, v.y*2.2 - T*.10)).rg - .5)*.011*k*k; }
  vec2 ca = q*dot(q, q)*.0065; vec3 c = vec3(texture(tS, u + ca).r, texture(tS, u).g, texture(tS, u - ca).b);
  if (lv > 1.5) { vec2 e = 1./vec2(textureSize(tS, 0)); vec3 m = (texture(tS, u + vec2(e.x, 0.)).rgb + texture(tS, u - vec2(e.x, 0.)).rgb + texture(tS, u + vec2(0., e.y)).rgb + texture(tS, u - vec2(0., e.y)).rgb)*.25; c += clamp(c - m, -.12, .12)*.45; }
  if (flare > 0.) { vec2 s = toU(sunP), d = vec2(.5) - s; float as = R.x/R.y, k = flare*min(1., lum(texture(tG, s).rgb)); vec3 f = vec3(0.); for (int i = 0; i < 5; i++) { float fi = float(i); vec2 g = s + d*(.55 + fi*.42 + fi*fi*.03); float r = length((v - g)*vec2(as, 1.)), z = .018 + .022*mod(fi*1.7, 2.3); f += mix(vec3(.5, .8, 1.), vec3(1., .7, .4), fract(fi*.37))*(smoothstep(z, z*.82, r)*.35 + smoothstep(z*.12, 0., abs(r - z))*.4); } c += f*k*.055; }
  c += texture(tG, v).rgb*.55 + texture(tR, v).rgb*rayK; c *= 1.06;
  if (lv > 3.5) { c = max(c*.96 - .012, 0.); c = pow(c, vec3(1.13)); float l0 = lum(c); c = mix(vec3(l0), c, 1.08); vec3 hi = max(c - .55, 0.); c = min(c, .55) + .45*(1. - exp(-hi/.45*.72)); c = mix(c, c*vec3(1.03, 1.0, .95), smoothstep(.2, .9, l0)); c = mix(c, c*vec3(.93, .99, 1.08), smoothstep(.22, .0, l0)); }
  vec3 h = max(c - .72, 0.); c = min(c, .72) + .28*(1. - exp(-h/.28*.8));   // only the highlights are compressed, so the colours stay lively
  float l = lum(c); c = mix(vec3(l), c, 1.09); c = max(c, 0.); c *= 1. - dot(q, q)*mix(.34, .62, dark);
  c = sqrt(c); c = mix(c, c*c*(3. - 2.*c), .22); o = vec4(c + (texture(tN, v*R*vec2(.61, .59) + fract(T*7.)).a - .5)/170., 1.); }`;

/* ---------- the 3D engine: a real landscape behind the course ----------
   Every world is a height field (or a grid of buildings) that rays are marched through: hills, woods, lakes with
   true reflections, dunes, caves, volcanoes, cities, the seabed. Clouds are a lit volume. Levels 2 and 3 use it. */
const E3_KIND = {mount: 1, trees: 2, dunes: 3, sea: 4, cave: 5, volcano: 6, cloudsea: 7, factory: 8, ruins: 9, space: 10, castle: 11};
const E3_SKYUV = `vec2 skU(vec2 p){ return vec2((p.x + R.x*.2)/(R.x*1.4), 1. - (p.y + R.y*.5)/(R.y*1.2)); }
`;
const HD_SKY3 = HD_COM + `
uniform highp sampler3D tV; uniform vec3 k0, k1, sunC, cL, cD; uniform vec2 sunP; uniform float sunOn, sunR, cov, steps, F3, hz3;
float den(vec3 p, float fine){ vec4 a = texture(tV, p*vec3(.00016, .00034, .00016)); float d = a.r*.72 + a.g*.28; vec4 w = texture(tV, p.zyx*vec3(.000043, .0002, .000043) + .37); d += (w.r - .5)*.55; d -= 1. - cov;
  float h = (p.y - 900.)/750.; d -= .55*h*h + .12*smoothstep(.12, 0., h); if (fine > .5 && d > 0.) { vec4 b = texture(tV, p*vec3(.0007, .0009, .0007) + vec3(T*.002, -T*.004, 0.)); d -= (b.g*.6 + b.b*.4)*.22*(1. - min(d*2., .7)); } return clamp(d*2.6, 0., 1.); }
void main(){
  vec2 p = vec2(v.x*R.x*1.4 - R.x*.2, (1. - v.y)*R.y*1.2 - R.y*.5); float t = clamp(p.y/hz3, -.6, 1.); vec3 c = mix(k0*mix(1., .72, clamp(-t, 0., 1.)), k1, pow(clamp(t, 0., 1.), 1.35)*.92);
  float r = length(p - sunP); if (sunOn > 0.) { c += sunC*(exp(-r*.055)*.42 + exp(-r*.014)*.13)*sunOn; c = mix(c, sunC*(sunOn > .9 ? 5. : 1.4), smoothstep(sunR + .9, sunR - .9, r)); }
  float up = (hz3 - p.y)/F3; float al = 1.;
  if (cov > 0. && up > .035) {
    vec3 rd = vec3((p.x - R.x*.5)/F3, up, 1.); float t0 = 900./up, t1 = min(1650./up, t0 + 5200.); float n = steps, dt = (t1 - t0)/n, j = texture(tN, v*vec2(211., 97.)).a; vec3 acc = vec3(0.); float tr = 1.; vec3 o3 = vec3(cam*.35 + T*22., 0., T*9.);
    vec3 L = normalize(vec3((sunP.x - R.x*.5)/F3, .75, .35)); float ph = .75 + 1.5*exp(-r*.022)*sunOn;
    for (float i = 0.; i < n; i++) { vec3 q = o3 + rd*(t0 + (i + j)*dt); float d = den(q, 1.); if (d > .01) { float s = den(q + L*90., 0.)*1.1 + den(q + L*230., 0.)*1.2 + den(q + L*480., 0.); float h = clamp((q.y - 900.)/750., 0., 1.); vec3 lt = mix(cD*(.62 + .55*h), cL*ph, exp(-s*1.25)*(.55 + .45*(1. - exp(-d*4.)))); float a = 1. - exp(-d*dt*length(rd)*.0062); acc += tr*a*lt; tr *= 1. - a; if (tr < .02) break; } }
    float fade = smoothstep(.035, .19, up); c = mix(c, c*tr + acc, fade); al = mix(1., tr, fade);
  }
  o = vec4(c, al);
}`;
/* the ground of the course and the land around it are one height field: crs 0 = landscape only, 1 = seen from the side, 2 = first person */
const E3_BASE = `
uniform sampler2D tT; uniform vec2 gxw; uniform float crs, crw, stp, lift, voidY;
vec4 tx(vec2 q){ return textureLod(tH, q, 0.); }
vec2 h2(vec2 c){ vec3 a = fract(vec3(c.xyx)*vec3(.1031, .1030, .0973)); a += dot(a, a.yzx + 33.33); return fract((a.xx + a.yz)*a.zy); }
float pf1(float u){ float f = floor(u); float a = texelFetch(tT, ivec2(clamp(int(f), 0, 127), 0), 0).r, b = texelFetch(tT, ivec2(clamp(int(f) + 1, 0, 127), 0), 0).r; return 192. - (abs(a - b) > 40. ? (u - f < .5 ? a : b) : mix(a, b, u - f)); }   // the edge of a gap is a clean cut
float pf(float x, float b){ float u = (x - gxw.x)/gxw.y; if (stp > .5) { if (b < .06) return max(192. - texelFetch(tT, ivec2(clamp(int(floor(u)), 0, 127), 0), 0).r, voidY); u -= .5; return max((max(pf1(u - b), voidY) + 2.*max(pf1(u), voidY) + max(pf1(u + b), voidY))*.25, voidY); } return max(pf1(u), voidY); }
float cd(vec2 p){ return crs < 1.5 ? p.y - 200. : abs(p.y) - crw; }   // distance from the strip you run on
float cw(vec2 p){ if (crs < .5) return 1.; float n = tx(p/310. + .2).g*46.; return smoothstep(40. + n, 118. + n*1.6, cd(p)); }
float raw(vec2 p){
  float Z = abs(p.y), near = smoothstep(120., 760., Z);
  if (kind < 2.5 || kind > 8.5 && kind < 9.5) { // hills, woods and mountains
    float h = (tx(p/1700.).r - .40)*230.*near + (tx(p/330.).g - .5)*22.*(.35 + near), k = kind > 1.5 ? .45 : 1.; float far = smoothstep(1300., 3300., Z);
    if (far > 0.) { float a = tx(p/8200. + .13).b, b = tx(p/2300. + .4).b; h += far*k*(a*(.25 + .75*a)*1500. + a*b*420. - 90. + tx(p/620.).b*70.*a); } return h - 5.; }
  if (kind < 3.5) { vec2 w = p + (tx(p/2600.).rg - .5)*520.; float a = 1. - abs(sin(w.x*.0042 + w.y*.0031)), b = 1. - abs(sin(w.x*.0098 - w.y*.0057 + 1.)); float h = (a*a*105. + b*b*24.*(.5 + near))*(.16 + .84*smoothstep(100., 900., Z)) + (tx(p/2100.).r - .4)*170.*near;
    vec2 pc = vec2(floor(p.x/1900.)*1900. + 950., 1750.), d = abs(p - pc); return max(h, 430. - max(d.x, d.y)*1.15); }
  if (kind < 4.5) { float a = tx(p/3600.).r, s = smoothstep(500., 1500., Z); float h = (a - .57)*900.*s - 14.; return h + (h > -10. ? tx(p/420.).b*46.*s : 0.); }
  if (kind < 5.5) { float b = tx(p/760.).b, c2 = tx(p/240.).a; return (tx(p/1300.).r - .44)*150. + b*b*150.*near + c2*c2*70.*near - 12.; }
  if (kind < 6.5) { float h = (tx(p/1500.).r - .42)*190.*near + tx(p/520.).b*46.*near - 12.; vec2 c = vec2(floor(p.x/2700.)*2700. + 1500., 1900.), d = p - c; float r = length(d)*(1. + (tx(p/1500. + .2).g - .5)*.35); float v1 = 930.*exp(-r/470.); v1 = min(v1, 760. + r*.35); if (r < 60.) v1 -= (60. - r)*1.6; return h + v1 + tx(p/420.).b*60.*smoothstep(1500., 300., r); }
  if (kind < 7.5) { float a = tx(p/1500. + T*.0006).a, b = tx(p/520. - T*.0011).a, c2 = tx(p/190. + T*.002).a; return a*150.*(.35 + near) + b*62. + c2*20. - 60. + smoothstep(1500., 4000., Z)*tx(p/5200.).a*430.; }
  if (kind < 10.5) { float h = (tx(p/1900.).r - .42)*170.*near + tx(p/240.).g*7. + smoothstep(1300., 3000., Z)*tx(p/5200.).b*420.;   // the moon
    for (float i = 0.; i < 3.; i++) { float S = i < 1. ? 620. : i < 2. ? 230. : 84.; vec2 c = floor(p/S), q = h2(c + i*17.); if (q.x < .3) continue; float r = length(fract(p/S) - .5 - (q - .5)*.3)/(.13 + .16*q.y); h += S*.085*(r < 1. ? r*r*1.55 - .9 : .65*exp(-(r - 1.)*4.5))*smoothstep(3.2, 2., r); } return h; }
  if (kind < 11.5) { float a = tx(p/5200. + .2).b, b = tx(p/1400.).b; return (tx(p/1600.).r - .42)*170.*near + b*30.*near - 10. + smoothstep(1300., 2900., Z)*(a*a*1150. + a*b*380.); }
  float h = (tx(p/900.).r - .4)*70. + tx(p/210.).g*8. + (1. - abs(sin(p.x*.05 + tx(p/300.).r*7.)))*1.6; float rk = smoothstep(.45, .8, tx(p/1150. + .3).b); return h + rk*rk*250.*near; }   // the seabed
float base(vec2 p){ if (crs < .5) return raw(p); float w = cw(p); if (w > .999) return raw(p) + lift; float b = smoothstep(26., 110., cd(p)); float h = pf(p.x, b*2.4); if (h > 21.) h += (tx(p/61.).g - .5)*3.4*smoothstep(12., 60., cd(p)); return w > 0. ? mix(h, raw(p) + lift, w) : h; }
`;
const HD_LAND = HD_COM.replace('out vec4 o;', 'layout(location = 0) out vec4 o; layout(location = 1) out vec4 o1;') + E3_SKYUV + `
uniform sampler2D tH, tY; uniform vec3 k0, k1, sunC, wTop, wBot, gA, gB, gR, kC, aC, cP, fogC; uniform vec2 sunP; uniform vec4 fp;
//KIND
` + E3_BASE + HD_SHD + `
uniform float F3, hz3, steps, hq, flood, liq, night, snowy, fogK, wl, castle, warm;
uniform vec3 LD, gTop, gHi, gDirt; uniform float gs, ice;
vec3 w2v(vec3 q){ return fp.w > .5 ? vec3(-q.z, cP.y - q.y, q.x - cP.x) : vec3(q.x - cP.x, cP.y - q.y, q.z); }
vec3 skyD(vec3 d){ float z = max(d.z, .12); vec2 p = vec2(R.x*.5 + d.x/z*F3, hz3 - abs(d.y)/z*F3); return texture(tY, clamp(skU(p), .004, .996)).rgb; }
float gT, gE; vec2 gC;   // what the last ht() hit: plants, glow, cell
float plant(vec2 p, float S, float H, float dens, float pine){
  vec2 c = floor(p/S), f = fract(p/S) - .5, h = h2(c); if (h.y > dens) return 0.; f -= (h - .5)*.4; float r = length(f); gC = c; if (r > .5) return 0.; if (hq > .5) r *= 1. + (tx(p/7.3).g - .5)*.62 + (tx(p/2.9).r - .5)*.34; H *= .6 + .7*h.x;
  return pine > .5 ? H*max(0., 1. - r*3.2)*(.86 + .14*cos(max(0., 1. - r*3.2)*22.)) : H*sqrt(max(0., 1. - r*r*9.5)); }
float tower(vec2 d, float r, float H){ float q = length(d); return q < r ? H + (hq > .5 ? 5.*step(.5, fract(atan(d.y, d.x)*2.6)) : 0.) : q < r*1.25 && q >= r ? H - 14. : -99.; }
float ht(vec2 p, float ry){ // the ground plus what stands on it (only looked up when the ray is low enough)
  gT = 0.; gE = 0.; float h = base(p), Z = abs(p.y); float top = kind > 10.5 && kind < 11.5 ? 330. : kind > 8.5 && kind < 9.5 ? 120. : 60.; if (ry - h > top) return h;
  float q = 0.; float hh = h; if (crs > .5) { if (cw(p) < .93) return h; h -= lift; }
  if (kind < 1.5) { float d = smoothstep(.47, .62, tx(p/900. + .6).g)*smoothstep(520., 60., h)*step(3., h); if (d > 0. && Z > 190.) q = plant(p, 21., snowy > .5 ? 30. : 22., d*.95, snowy > .5 ? 1. : step(.55, tx(p/1900.).r)); }
  else if (kind < 2.5) { float d = smoothstep(150., 270., Z)*smoothstep(.22, .42, tx(p/700. + .6).g); if (h > 1. && d > 0.) q = max(plant(p, 24., 46., d, 1.), plant(p + 11.3, 17., 27., d*.8, 1.)); }
  else if (kind < 3.5) { }
  else if (kind < 4.5) { if (h > 9.) q = plant(p, 24., 24., .85, 0.); }
  else if (kind < 5.5) { vec2 c = floor(p/64.), k = h2(c); if (k.x > .72 && Z > 170.) { vec2 f = p - (c + .5 + (k - .5)*.3)*64.; float r = abs(f.x*.86 + f.y*.5) + abs(f.y*.86 - f.x*.5); q = max(0., 1. - r/11.)*(24. + 34.*k.y); gC = c; gE = step(.01, q); q = max(q, 0.); } }
  else if (kind < 9.5 && kind > 8.5) { float d = smoothstep(.5, .66, tx(p/800. + .6).g)*step(3., h)*step(190., Z); if (d > 0.) q = plant(p, 24., 24., d, 0.); vec2 c = floor(p/150.), k = h2(c + 5.); if (k.x > .62 && Z > 200. && Z < 1700.) { vec2 f = p - (c + .5 + (k - .5)*.4)*150.; float r = length(f); float H = 46. + k.y*62.; float w = r < 7.5 ? H : max(abs(f.x), abs(f.y)) < 11. ? 5. : 0.; if (k.y > .6 && abs(f.y) < 5. && f.x > 0. && f.x < 52.) w = 0.; if (w > q) { q = w; gE = 2.; } } }
  else if (kind > 10.5 && kind < 11.5) { vec2 c = vec2(floor(p.x/2300.)*2300. + 1250., 900.), d = p - c; if (abs(d.x) < 260. && abs(d.y) < 160.) { float g = 34., w = -99.; w = max(w, abs(d.x) < 170. && abs(d.y) < 70. ? 120. + 6.*step(.5, fract(d.x*.05)) : -99.); w = max(w, tower(d - vec2(-170., -60.), 34., 190.)); w = max(w, tower(d - vec2(170., -60.), 34., 175.)); w = max(w, tower(d - vec2(-62., 0.), 30., 250.)); w = max(w, tower(d - vec2(58., 14.), 42., 300.)); w = max(w, tower(d - vec2(110., -64.), 20., 150.)); if (w > 0.) { q = max(0., g + w - h); gE = 3.; } } }
  else if (kind > 11.5) { vec2 c = floor(p/34.), k = h2(c); if (k.x > .55 && Z > 150.) { vec2 f = p - (c + .5 + (k - .5)*.4)*34.; float a = atan(f.y, f.x), r = length(f)/(8. + 5.*k.y); r *= 1. + .28*sin(a*5. + k.x*20.); q = (k.y > .5 ? 26. : 12.)*sqrt(max(0., 1. - r*r)); gC = c; gE = step(.01, q)*4.; } }
  if (gE < .5) gT = q; return hh + q; }
float ceilH(vec2 p){ float b = tx(p/420.).b, a = tx(p/150. + .3).a; return 265. - (tx(p/1300. + .5).r - .4)*110. - b*b*120. - a*a*a*95.; }
float march(vec3 ro, vec3 rd, float t, float tm, float n){ // distance to the ground, or -1
  float pt = t, k = 1. + 26./n, a = 0., b = 0., fine = 0.; for (float i = 0.; i < n + 10.; i++) { float m = fine > 0. ? (a + b)*.5 : t; vec3 q = ro + rd*m; float d = q.y - ht(q.xz, q.y); if (kind > 4.5 && kind < 5.5) d = min(d, ceilH(q.xz) - q.y);
    if (fine > 0.) { if (d < 0.) b = m; else a = m; if (++fine > (crs > .5 && t < 700. ? 9. : 6.)) return b; continue; }   // crossed: halve the step until it is exact
    if (d < .0008*t) { a = pt; b = t; fine = 1.; continue; }
    if (i > n) return d < t*.06 && rd.y < .12 ? t : -1.; pt = t; bool cliff = t > 1100. && (kind < 2.5 || kind > 8.5 && kind < 9.5 || kind > 10.5 && kind < 11.5); float s9 = max(d*(cliff ? .13 : kind > 11.5 ? .11 : kind < 1.5 ? .36 : .42), t*mix(.0016, cliff || t < 900. ? .0060 : .0086, smoothstep(.008, .050, d/t))*k)*(1. + 4.*smoothstep(.4, 1., i/n)); if (crs > .5 && t < 480.) s9 = min(s9, 9.); t += s9; if (t > tm || rd.y > 0. && q.y > 1900.) break; } return fine > 0. ? b : -1.; }
float shadow(vec3 p, vec3 l, float t){ float s = 1., d = 3. + t*.006; for (int i = 0; i < (hq > .5 ? 16 : 9); i++) { vec3 q = p + l*d; float h = q.y - ht(q.xz, q.y); s = min(s, .5 + .5*h/(d*.09 + 1.)); if (s < 0.) break; d *= hq > .5 ? 1.42 : 1.75; } return smoothstep(0., 1., s); }
vec3 lavaC(vec2 q){ vec2 w = q + .35*vec2(texture(tN, q*.7 + T*.006).r, texture(tN, q*.7 - T*.005).g); float n = texture(tN, w).r*.6 + texture(tN, w*2.7).g*.4, k = smoothstep(.62, .36, n); return mix(vec3(.10, .015, .01), vec3(1.7, .42, .05), k) + vec3(1.6, 1., .25)*pow(k, 6.)*1.3; }
vec3 grad(vec3 q, float e){ vec3 n = vec3(0., 2.*e, 0.); for (int i = 0; i < 4; i++) { float s = i % 2 == 0 ? 1. : -1.; vec2 d = i < 2 ? vec2(s, 0.) : vec2(0., s); n.xz -= d*ht(q.xz + d*e, q.y); } return normalize(n); }
` + HD_SOIL + `
vec3 land(vec3 ro, vec3 rd, float t, float full){ // colour of the ground at distance t
  vec3 q = ro + rd*t; ht(q.xz, q.y); float tr = gT, em = gE; vec2 cell = gC, e = vec2(max(.35, t*(hq > .5 ? .0016 : .0024)), 0.); bool roof = kind > 4.5 && kind < 5.5 && ceilH(q.xz) - q.y < q.y - base(q.xz) - tr && ceilH(q.xz) - q.y < 4. + t*.01;
  vec3 n = roof ? normalize(vec3(ceilH(q.xz + e.xy) - ceilH(q.xz - e.xy), -2.*e.x, ceilH(q.xz + e.yx) - ceilH(q.xz - e.yx))) : grad(q, e.x);
  float d1 = tx(q.xz/97.).g, d2 = tx(q.xz/31.).r, d3 = tx(vec2(q.x + q.z, q.y*2.2)/170.).b, wrap = 0.; vec3 c, glow = vec3(0.); n = normalize(n + vec3(d2 - .5, 0., d1 - .5)*.5*(1. - smoothstep(300., 2200., t))); float sp = 0.;
  if (kind > 6.5 && kind < 7.5) { c = mix(vec3(.93, .94, .98), gA, .45); wrap = .55; }
  else if (kind < 2.5 || kind > 8.5 && kind < 9.5) {
    float al = q.y - lift + (d1 - .5)*90.; vec3 gr = mix(gA, gB, d1); gr = mix(vec3(lum(gr)), gr, snowy > .5 ? 1. : .78)*(.40 + .5*d2)*vec3(.98, .92, .72); vec3 rock = mix(vec3(.17, .165, .17), vec3(.33, .31, .29), d3)*mix(vec3(1.), gR*1.6, .35); float st = 1. - n.y;
    c = mix(gr, rock, clamp(smoothstep(.22, .42, st) + smoothstep(300., 620., al)*.85, 0., 1.)); c = mix(c, vec3(.30, .25, .15)*(.6 + d2), smoothstep(8., 2., q.y - wl)*(kind < 1.5 ? 1. : .5)*(1. - snowy));
    float sn = smoothstep(420., 640., al)*smoothstep(.62, .4, st); if (snowy > .5) sn = max(sn, smoothstep(.55, .3, st)); c = mix(c, vec3(.86, .9, .97), sn*(kind > 8.5 ? 0. : 1.)); sp = sn*.2;
    if (em > 1.5) { c = vec3(.50, .43, .32)*(.55 + .6*d2)*(1. - .3*step(.8, fract(q.y*.11))); }
    if (tr > .3) { vec2 k = h2(cell + 3.); c = mix(vec3(.035, .10, .03), vec3(.13, .24, .05), k.x)*(.55 + .75*d2)*(.45 + .55*smoothstep(0., 20., tr)); c = mix(c, gA*.42, .30); if (kind > 1.5) c *= vec3(.8, .95, .85); if (snowy > .5) c = mix(vec3(.05, .13, .10), vec3(.85, .9, .97), smoothstep(.35, .75, n.y + d2*.35)); wrap = .25; float t9 = 1. - smoothstep(500., 1700., t), z1 = texture(tN, vec2(q.x + q.z*.7, q.y*1.3 + q.z*.4)*.047).g, z2 = texture(tN, vec2(q.x - q.z*.6, q.y*1.6)*.15).r; c *= mix(1., .28 + .85*z1 + .75*z2*z2, t9); n = normalize(n + vec3(z2 - .5, (z1 - .5)*.8, z1 - .5)*1.5*t9); } }
  else if (kind < 3.5) { c = gA*mix(vec3(.72, .60, .46), vec3(.98, .88, .72), d1*.6 + .4*d2); float rp = sin(q.x*.55 + tx(q.xz/140.).r*16. + q.z*.18); n = normalize(n + vec3(rp*.16*smoothstep(900., 150., t), 0., 0.)); if (q.y > base(q.xz) - .5 && 430. - max(abs(q.x - floor(q.x/1900.)*1900. - 950.), abs(q.z - 1750.))*1.15 > q.y - 3.) c *= .72 + .2*step(.5, fract(q.y*.06)); }
  else if (kind < 4.5) { c = mix(vec3(.80, .68, .44), mix(gA, vec3(.16, .3, .08), .85)*(.5 + .7*d2), smoothstep(5., 14., q.y - lift)); if (tr > .3) { c = mix(vec3(.04, .14, .04), vec3(.13, .30, .06), h2(cell).x)*(.6 + .7*d2); wrap = .25; } }
  else if (kind < 5.5) { c = mix(vec3(.10, .09, .17), vec3(.25, .22, .36), d3)*(.6 + .7*d2); sp = .35; if (em > .5) { vec3 g = mix(vec3(.55, .25, 1.6), vec3(.15, 1.1, 1.5), h2(cell).y); c = g*.5; glow = g*(.55 + .35*sin(T*1.3 + h2(cell).x*20.))*(.5 + .8*n.y + .4*abs(n.x)); } else { vec2 cc = floor(q.xz/64.); for (int i = -1; i < 2; i++) for (int j = -1; j < 2; j++) { vec2 o1 = cc + vec2(i, j), k = h2(o1); if (k.x > .72) { vec2 f = q.xz - (o1 + .5 + (k - .5)*.3)*64.; glow += c*mix(vec3(.55, .25, 1.6), vec3(.15, 1.1, 1.5), k.y)*5.*exp(-dot(f, f)/900. - max(0., q.y - base(q.xz))*.02)*(roof ? 0. : 1.); } } } }
  else if (kind < 6.5) { c = mix(vec3(.055, .045, .05), vec3(.17, .12, .11), d3)*(.6 + .7*d2); vec2 vc = vec2(floor(q.x/2700.)*2700. + 1500., 1900.), d = q.xz - vc; float r = length(d), a = atan(d.y, d.x) + (tx(q.xz/900.).r - .5)*1.6; float fl = smoothstep(.93, .985, abs(sin(a*3.5 + 1.2)))*smoothstep(1050., 250., r)*(.5 + .5*tx(vec2(a*2., r/420. - T*.03)).g); fl = max(fl, smoothstep(75., 40., r)); float cr = smoothstep(.90, .97, tx(q.xz/560.).b)*smoothstep(90., 0., q.y); glow = vec3(2.6, .62, .10)*fl*1.5 + vec3(2., .45, .06)*cr; }
  else if (kind < 10.5) { c = vec3(.36, .36, .39)*(.5 + .45*d1 + .25*d2); }
  else if (kind < 11.5) { c = mix(vec3(.07, .055, .10), vec3(.18, .14, .22), d3)*(.6 + .7*d2)*mix(vec3(1.), gA*3., .3); if (em > 2.5) { c = mix(vec3(.13, .11, .17), vec3(.22, .19, .27), d2)*mix(vec3(1.), gA*3., .3)*(.85 + .15*step(.12, fract(q.y*.09))); vec2 w = vec2(q.x + q.z, q.y)/vec2(17., 27.); vec2 f = abs(fract(w) - .5); float on = step(.55, h2(floor(w)).x)*step(f.x, .13)*step(f.y, .22)*step(.2, 1. - n.y)*smoothstep(330., 300., q.y); glow = vec3(2.2, 1.15, .32)*on; } }
  else { c = mix(gA, vec3(.72, .62, .42), .7)*(.6 + .5*d2); float rk = smoothstep(24., 70., q.y); c = mix(c, vec3(.13, .17, .17)*(.5 + d2), rk); if (em > 3.5) { float k = h2(cell).y; c = k < .2 ? vec3(.75, .16, .26) : k < .4 ? vec3(.85, .40, .10) : k < .6 ? vec3(.45, .16, .60) : k < .8 ? vec3(.12, .42, .30) : vec3(.80, .62, .18); c *= .55 + .7*d2; wrap = .3; } }
  float kw = roof || tr > .3 || crs < .5 ? 0. : 1. - cw(q.xz), ro2 = 0.;
  if (kw > 0.) { float f1 = texture(tN, q.xz*.043).r, f2 = texture(tN, mat2(.8, .6, -.6, .8)*q.xz*.171).g*.5 + texture(tN, mat2(.45, -.89, .89, .45)*q.xz*.263).r*.5, f3 = texture(tN, q.xz*.61).a, st = smoothstep(.30, .55, 1. - n.y), fa = 1. - smoothstep(90., 420., t); vec3 g = mix(gTop, gHi, clamp(f1*.7 + f2*.5 - .1, 0., 1.)); float lm = lum(g);
    vec3 dirt = gDirt*(.42 + .55*f1 + .45*f2 + .18*(f3 - .5)*fa); float bmp = f2;
    if (gs < .5) { g = mix(vec3(lm), g, .72)*vec3(1.0, .90, .62)*(.10 + .30*f1 + .22*f2 + .14*f3*fa); if (fp.w > .5) { float tr1 = smoothstep(21., 9., abs(q.z) + (f1 - .5)*20. + (f2 - .5)*9.); g = mix(g, mix(vec3(lum(dirt)), dirt, .62)*(.50 + .25*f2 + .3*step(.80, f3)*fa), tr1*.92); } }
    else if (gs < 1.5) { float rp = sin(q.x*.42 + f1*7. + q.z*.13)*.5 + .5; g *= .46 + .22*f1 + .14*rp + .12*f3*fa; bmp = rp*.5 + f2*.5; }
    else if (gs < 2.5) { g *= .56 + .12*f1 + .10*f2; g += step(.982, f3)*fa*.5; }
    else if (gs < 3.5) g *= .42 + .5*f1 + .34*f2 + .14*f3*fa;
    else { vec2 u = vec2(q.x/16., q.z/16. + .5*mod(floor(q.x/16.), 2.)), e2 = abs(fract(u) - .5); float jn = smoothstep(.5, .5 - .03 - t*.00012, max(e2.x, e2.y)); g *= (.55 + .35*f1 + .2*f2)*(.86 + .22*fract(sin(dot(floor(u), vec2(12.98, 78.2)))*437.5))*mix(.4, 1., jn); sp = max(sp, .12); }
    vec3 sn9 = vec3(0., 0., 1.); if (st > .02) { vec2 fw = normalize(n.xz + 1e-5); float tp = base(q.xz - fw*(stp > .5 ? 1.4 : gxw.y*1.35)), a9 = 1.; bool sx = abs(fw.x) > abs(fw.y); vec3 cs9 = soil(vec2(sx ? q.z : q.x, -q.y), max(0., tp - q.y), sn9, a9)*mix(.55, 1., a9); g = mix(g, cs9, st); } vec2 dn = (vec2(texture(tN, mat2(.45, -.89, .89, .45)*(q.xz + vec2(.6, 0.))*.263).r, texture(tN, mat2(.45, -.89, .89, .45)*(q.xz + vec2(0., .6))*.263).r) - texture(tN, mat2(.45, -.89, .89, .45)*q.xz*.263).r); n = normalize(n - vec3(dn.x, 0., dn.y)*1.5*fa*(1. - st)); if (st > .3) { bool sx = abs(n.x) > abs(n.z); n = normalize(n + (sx ? vec3(0., -sn9.y, sn9.x) : vec3(sn9.x, -sn9.y, 0.))*.8*fa); } c = mix(c, g, kw); wrap = mix(wrap, gs < .5 ? .25 : .08, kw); }
  float nl = dot(n, LD), dif = clamp((nl + wrap)/(1. + wrap), 0., 1.), sh = full > .5 && dif > 0. && kind != 5. ? shadow(q + n*(.5 + t*.001), LD, t) : 1.; vec3 vq = w2v(q), vn = fp.w > .5 ? vec3(-n.z, -n.y, n.x) : vec3(n.x, -n.y, n.z); float jt = texture(tN, gl_FragCoord.xy/256.).a, ra = 1.; if (full > .5 && crs > .5 && t < 620. && sh*dif > 0.) sh *= sunVis(vq, vn, jt);
#ifdef RT
  if (full > .5 && crs > .5 && t < 420.) ra = rtAO(vq, vn, jt, 20.);
#endif
  float ao = clamp(.55 + .5*n.y, 0., 1.); if (tr > .3 && kind < 9.6) ao *= .6 + .4*smoothstep(2., 18., tr);
  ao *= mix(.35, 1., ra); vec3 li = kC*dif*sh + aC*ao + kC*.12*max(0., dot(n, normalize(vec3(-LD.x, .2, -LD.z)))); vec3 r = c*li + glow; if (wrap > .4) r += kC*pow(1. - max(0., n.y), 2.)*.10; if (sp > 0.) r += kC*sp*pow(max(0., dot(reflect(normalize(rd), n), LD)), 18.)*sh;
  if (kind > 11.5) { float ca = texture(tN, q.xz*.006 + vec2(T*.02, T*.013)).b*texture(tN, q.xz*.0077 + vec2(-T*.016, .3 + T*.018)).b; r += c*kC*ca*ca*3.4*max(0., n.y); }
  return r; }
vec3 haze(vec3 c, vec3 rd, float t, float y){ // air: far things fade into the sky, more so near the ground
  if (kind > 9.5 && kind < 10.5) return c; float f = 1. - exp(-t*fogK*mix(1., .45, smoothstep(0., 500., y))); if (kind > 1.5 && kind < 2.5) { float m = tx(vec2(rd.x*.35 + cP.x*.00004 + T*.001, t*.00025)).r; f = max(f, smoothstep(95., 5., y)*smoothstep(260., 900., t)*(.35 + .5*m)); }
  vec3 h = kind > 11.5 ? mix(wTop, wBot, clamp(.45 - rd.y*1.1, 0., 1.))*.8 : fogC*.999 + sunC*.22*pow(max(0., dot(normalize(rd), normalize(vec3((sunP.x - R.x*.5)/F3, (hz3 - sunP.y)/F3, 1.)))), 24.)*(1. - night); return mix(c, h, f); }
/* city: walk the grid of blocks, test one building in each */
vec3 city(vec3 ro, vec3 rd, inout float hit, float n){
  const float S = 78.; hit = -1.; vec3 q = ro + rd*max(0., (190. - ro.z)/max(rd.z, .01))*(fp.w > .5 ? 0. : 1.); vec2 c = floor(q.xz/S), st = sign(rd.xz), dt = abs(S/rd.xz), sd = ((c + .5 + st*.5)*S - q.xz)/rd.xz; float t = 0., neon = night;
  for (float i = 0.; i < n; i++) { vec2 h = h2(c + 9.); float Z = abs((c.y + .5)*S); float park = step(h.x, .16) + step(Z, 130.)*fp.w;
    if (park < .5) { float w = S*(.30 + .12*h.y), H = (28. + 150.*h.x*h.x + 210.*pow(h.y, 6.))*mix(.55, 1.25, smoothstep(200., 1000., Z)); vec3 b0 = vec3((c.x + .5)*S - w, -1., (c.y + .5)*S - w), b1 = vec3((c.x + .5)*S + w, H, (c.y + .5)*S + w), a = (b0 - q)/rd, b = (b1 - q)/rd, m = min(a, b), M = max(a, b); float tn = max(m.x, max(m.y, m.z)), tf = min(M.x, min(M.y, M.z));
      if (tn < tf && tn > 0.) { vec3 e = q + rd*tn, nn = tn == m.x ? vec3(-st.x, 0., 0.) : tn == m.z ? vec3(0., 0., -st.y) : vec3(0., 1., 0.); hit = tn + length(q - ro)/length(rd); vec2 u = abs(nn.x) > .5 ? e.zy : e.xy; float tt = hit; vec3 al = mix(vec3(.10, .11, .14), vec3(.24, .23, .24), h.x)*mix(1., .55, neon)*(.75 + .4*tx(u/160.).g), glow = vec3(0.);
        if (nn.y < .5) { vec2 g = vec2(7.8, 9.5), id = floor(u/g), f = abs(fract(u/g) - .5); float win = step(f.x, .30)*step(f.y, .28)*step(6., e.y)*step(e.y, H - 6.), on = step(mix(.80, .52, neon), h2(id + c*7.).x); float far = smoothstep(2600., 900., tt); vec3 wc = mix(vec3(1., .72, .36), vec3(.45, .75, 1.), step(.72, h2(id*1.7 + c).y)); al = mix(al, mix(vec3(.05, .07, .1), skyD(reflect(rd, nn))*.55, .6), win*far); glow += wc*win*on*mix(.5, 1.5, neon)*mix(.55, 1., far);
          if (neon > .5) { vec3 nc = h.x < .33 ? vec3(1.8, .15, 1.1) : h.x < .66 ? vec3(.10, 1.3, 1.9) : vec3(1.3, .35, 2.); nc = warm > .5 ? vec3(2., 1.1, .25) : nc; float ed = smoothstep(.9 + tt*.0011, .0, abs(e.y - H + 2.)) + step(.62, h.y)*smoothstep(1.2 + tt*.0014, 0., abs(abs(u.x - (abs(nn.x) > .5 ? (c.y + .5) : (c.x + .5))*S) - w*.72)); glow += nc*ed*1.4; if (h.y > .55 && e.y > H*.35 && e.y < H*.35 + 26.) { float s = step(.35, h2(floor(u/vec2(3.4, 4.6)) + floor(T*1.4)).x); glow = nc*(.35 + .9*s); } } }
        else if (h.x > .5) glow += neon*vec3(1.6, .1, .08)*step(.5, fract(T*.6 + h.y))*smoothstep(5., 0., length(e.xz - (c + .5)*S));
        float dif = max(0., dot(nn, LD)); vec3 r = al*(kC*dif + aC*(.55 + .45*clamp(e.y/90., 0., 1.))) + glow; return r; } }
    if (sd.x < sd.y) { t = sd.x; sd.x += dt.x; c.x += st.x; } else { t = sd.y; sd.y += dt.y; c.y += st.y; } if (rd.y > 0. && q.y + rd.y*t > 420.) break; }
  return vec3(0.); }
vec3 wnorm(vec2 p, float t){ float k = 1./(1. + t*.0011); vec2 g = (texture(tN, p*.0034 + vec2(T*.012, T*.02)).rg - .5)*1.0 + (texture(tN, p*.0115 + vec2(-T*.03, T*.022)).gr - .5)*.75 + (texture(tN, p*.041 + vec2(T*.06, T*.05)).rg - .5)*.4*k; return normalize(vec3(g.x*.20*k + g.x*.04, 1., g.y*.20*k + g.y*.05)); }
void main(){
  vec2 p = toP(v), pl = p; if (fp.w > .5) { vec2 q = p - vec2(fp.z, 0.), pv = vec2(R.x*.5, R.y*.55); if (fp.y != 0.) { q -= pv; float s = sin(-fp.y), k = cos(-fp.y); q = mat2(k, s, -s, k)*q/1.25 + pv; } pl = q; }
  float F = fp.w > .5 ? 130. : F3, hz = fp.w > .5 ? fp.x : hz3; vec3 d0 = vec3((pl.x - R.x*.5)/F, (hz - pl.y)/F, 1.), rd = fp.w > .5 ? vec3(1., d0.y, -d0.x) : d0, ro = cP;
  vec2 sp = vec2(pl.x, pl.y + (hz3 - hz)); vec4 sk = texture(tY, clamp(skU(sp), .002, .998)); vec3 col = sk.rgb; float vis = sk.a, tm = kind > 11.5 ? 1500. : kind > 4.5 && kind < 5.5 ? 2600. : 6500.;
  if (kind > 11.5) { float yy = clamp((pl.y - hz)/90.*.5 + .5, 0., 1.); col = mix(wTop*1.25, wBot, yy)*.8; vis = 0.; }
  if (kind > 5.5 && kind < 6.5 && fp.w < .5) { // smoke and glow above the volcano
    float vx = floor(ro.x/2700.)*2700. + 1500.; for (int i = 0; i < 2; i++) { float sx = R.x*.5 + (vx + float(i)*2700. - ro.x)*F/1900., sy = hz - 800.*F/1900., h = sy - pl.y; if (h > -6.) { float w = 9. + h*.42; vec2 u = vec2((pl.x - sx - h*h*.004)/w, h); float nz = texture(tN, vec2(u.x*.16, h*.010 - T*.022)).r*.6 + texture(tN, vec2(u.x*.4, h*.026 - T*.04)).g*.4; float a = smoothstep(1.1, .2, abs(u.x) + (nz - .5)*1.5)*exp(-max(h, 0.)*.012); col = mix(col, mix(vec3(.05, .035, .04), vec3(1.5, .38, .08), exp(-max(h, 0.)*.055)*nz*1.5) + sk.rgb*.25, a*.85); vis *= 1. - a; } col += vec3(1.5, .32, .05)*exp(-length(vec2(pl.x - sx, (pl.y - sy)))*.05)*.7; } }
  float t0 = fp.w > .5 ? 14. : crs > .5 ? 200.02 : 110., hit = -1., dpt = 9e3; vec3 lc = vec3(0.);
  if (kind > 7.5 && kind < 8.5) { lc = city(ro, rd, hit, hq > .5 ? 80. : 46.); float tg = rd.y < 0. ? -ro.y/rd.y : 1e9; if (tg < 7000. && (hit < 0. || tg < hit)) { vec3 g = ro + rd*tg, n = wnorm(g.xz*2., tg); n = normalize(mix(vec3(0., 1., 0.), n, .35)); vec3 r = reflect(rd, n); r.z = max(r.z, .02); float h3 = -1.; vec3 rc = city(g + vec3(0., .2, 0.), r, h3, hq > .5 ? 40. : 22.); if (h3 < 0.) rc = skyD(r); float F1 = mix(.25, .8, pow(1. - abs(normalize(rd).y), 4.))*mix(.5, 1., night); lc = mix(vec3(.05, .055, .065)*(aC + kC*.5)*(.6 + .8*tx(g.xz/200.).g), rc, F1); hit = tg; } }
  bool town = kind > 7.5 && kind < 8.5, wet = false; float W = wl, tw = 0., Fr = 0., fo = 0., gli = 0.; vec3 body = vec3(0.), rw = rd, o2 = ro, d2 = rd;
  for (int b = 0; b < (town ? 1 : 2); b++) { // the view ray, then what the water mirrors
    if (!town) hit = march(o2, d2, b == 0 ? t0 : 6., b == 0 ? tm : 5200., b == 0 ? steps : hq > .5 ? 44. : 24.);
    float tq = b == 0 && d2.y < 0. && W > -900. && !town ? (W - o2.y)/d2.y : 1e9;
    if (tq < tm*1.6 && tq > 0. && (hit < 0. || tq < hit)) { vec3 g = o2 + d2*tq; float dep = crs > .5 && crs < 1.5 && g.z < 201. ? 60. : clamp(W - base(g.xz), 0., 60.); wet = true; tw = tq; dpt = tq; vis = 0.; if (liq > 1.5) { col = haze(lavaC(g.xz*.0016), rd, tw*.6, 0.); wet = false; break; }
      vec3 n = wnorm(g.xz, tw), rn = normalize(rd), r = reflect(rn, n); r.y = abs(r.y) + .002; Fr = clamp(.03 + .97*pow(1. - max(0., dot(-rn, n)), 5.), .08, .92); body = mix(mix(wTop, vec3(.55, .75, .6), .15)*.75, wBot*.8, smoothstep(0., 34., dep))*(aC*.5 + kC*.55);
      vec3 sd = normalize(vec3((sunP.x - R.x*.5)/F3, (hz3 - sunP.y)/F3*.8, 1.)); if (fp.w < .5) { float gk = max(0., dot(r, sd)), sk1 = texture(tN, g.xz*vec2(.013, .031) + vec2(T*.03, T*.05)).r*texture(tN, g.xz*vec2(.051, .083) - vec2(T*.05, T*.02)).g; gli = (pow(gk, 90.)*smoothstep(.30, .50, sk1)*3.2 + pow(gk, 1200.)*1.2)*(1. - night*.6); } fo = smoothstep(2.4, .4, dep + (texture(tN, g.xz*.02 + T*.02).r - .35)*5. + sin(T*.9 + dep*1.6)*.7)*smoothstep(3500., 600., tw);
      o2 = g + vec3(0., .5, 0.); d2 = r; col = min(skyD(r), vec3(1.05));
#ifdef RT
      if (tq < 700.) { vec3 vr = fp.w > .5 ? vec3(-r.z, -r.y, r.x) : vec3(r.x, -r.y, r.z), hn; vec4 hc; float ht1 = rtHit(w2v(g), vr, 600., hn, hc); if (ht1 > 0.) { col = hc.rgb*(kC*(max(0., dot(hn, sL))*.9 + .1) + aC*(.7 - .3*hn.y)) + hc.rgb*hc.a; break; } }
#endif
      continue; }
    if (hit > 0.) { vec3 g = o2 + d2*hit; vec3 c = town ? lc : land(o2, d2, hit, b == 0 ? 1. : 0.); float e = b == 0 ? smoothstep(tm, tm*.75, hit) : 1.; col = mix(col, haze(c, d2, hit + tw, g.y), e); if (b == 0) { vis *= 1. - e; dpt = hit; } }
    break; }
  if (wet) { col = mix(body, col, Fr) + sunC*gli; col = mix(col, vec3(.9, .95, 1.)*(kC*.6 + aC*.5), fo*.75); col = haze(col, rw, tw*.8, 0.); }
  o = vec4(max(col, 0.), vis); o1 = vec4(dpt, 0., 0., 1.);
}`;

function e3Maps(){ // heights as half floats (8 bits would show as terraces), and a small block of cloud noise
  const N = 256, rnd = rng(77120), F = new Float32Array(N*N*4), mk = (oct, fn) => { const out = new Float32Array(N*N); let amp = 1; for (let P = 4, o1 = 0; o1 < oct; o1++, P *= 2) { const g = Float32Array.from({length: P*P}, rnd), q = P/N; for (let y = 0; y < N; y++) { const fy = y*q, iy = fy | 0, ty = fy - iy, uy = ty*ty*ty*(ty*(ty*6 - 15) + 10), r0 = iy*P, r1 = ((iy + 1) % P)*P; for (let x = 0; x < N; x++) { const fx = x*q, ix = fx | 0, tx = fx - ix, ux = tx*tx*tx*(tx*(tx*6 - 15) + 10), X = (ix + 1) % P; out[y*N + x] += amp*fn(lerp(lerp(g[r0 + ix], g[r0 + X], ux), lerp(g[r1 + ix], g[r1 + X], ux), uy)); } } amp *= .5; } let lo = 1e9, hi = -1e9; for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; } for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo)/(hi - lo); return out; };
  const id = q => q, ch = [mk(5, id), mk(6, id), mk(6, q => { const r = 1 - Math.abs(q*2 - 1); return r*r; })];
  const M = 7, pt = Array.from({length: M*M}, () => [rnd(), rnd()]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y*N + x, fx = x/N*M, fy = y/N*M, ix = fx | 0, iy = fy | 0; let d = 9; for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const p = pt[((iy + b + M) % M)*M + (ix + a + M) % M], q = (ix + a + p[0] - fx)**2 + (iy + b + p[1] - fy)**2; if (q < d) d = q; } F[i*4] = ch[0][i]; F[i*4 + 1] = ch[1][i]; F[i*4 + 2] = ch[2][i]; F[i*4 + 3] = Math.sqrt(Math.max(0, 1 - d)); }
  const V = 32, D = new Uint8Array(V*V*V*4), wor = (K, off) => { const q = Array.from({length: K*K*K}, () => [rnd(), rnd(), rnd()]), s = K/V; for (let z = 0; z < V; z++) for (let y = 0; y < V; y++) for (let x = 0; x < V; x++) { const fx = x*s, fy = y*s, fz = z*s, ix = fx | 0, iy = fy | 0, iz = fz | 0; let d = 9; for (let c1 = -1; c1 < 2; c1++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) { const p = q[((iz + c1 + K) % K)*K*K + ((iy + b + K) % K)*K + (ix + a + K) % K], e = (ix + a + p[0] - fx)**2 + (iy + b + p[1] - fy)**2 + (iz + c1 + p[2] - fz)**2; if (e < d) d = e; } D[(z*V*V + y*V + x)*4 + off] = 255*Math.max(0, 1 - Math.sqrt(d)); } };
  wor(4, 0); wor(8, 1); wor(14, 2);
  { // soften the big lumps with value noise so clouds are not just balls
    const K = 4, g = Float32Array.from({length: K*K*K}, rnd), at = (x, y, z) => g[(z % K)*K*K + (y % K)*K + x % K], sm = t => t*t*(3 - 2*t); for (let z = 0; z < V; z++) for (let y = 0; y < V; y++) for (let x = 0; x < V; x++) { const fx = x*K/V, fy = y*K/V, fz = z*K/V, ix = fx | 0, iy = fy | 0, iz = fz | 0, u = sm(fx - ix), w = sm(fy - iy), t = sm(fz - iz), a = lerp(lerp(lerp(at(ix, iy, iz), at(ix + 1, iy, iz), u), lerp(at(ix, iy + 1, iz), at(ix + 1, iy + 1, iz), u), w), lerp(lerp(at(ix, iy, iz + 1), at(ix + 1, iy, iz + 1), u), lerp(at(ix, iy + 1, iz + 1), at(ix + 1, iy + 1, iz + 1), u), w), t), i = (z*V*V + y*V + x)*4; D[i] = D[i]*.55 + a*255*.45; D[i + 3] = a*255; } }
  return {F, N, D, V};
}
function e3Init(){ // built the first time level 2 or 3 is used
  const gl = HD.gl; if (HD.tH) return; const m = e3Maps();
  HD.pk = {}; HD.par = gl.getExtension('KHR_parallel_shader_compile');
  HD.tH = HD.tex(gl.LINEAR, gl.LINEAR, gl.REPEAT); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, m.N, m.N, 0, gl.RGBA, gl.FLOAT, m.F);
  HD.tV = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, HD.tV); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_WRAP_R, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_3D, k, v); gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, m.V, m.V, m.V, 0, gl.RGBA, gl.UNSIGNED_BYTE, m.D); gl.bindTexture(gl.TEXTURE_3D, null);
  HD.tT = HD.tex(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, 128, 1, 0, gl.RED, gl.FLOAT, null); HD.td = new Float32Array(128); g3Init();
}
/* one program per kind of world, compiled in the background; until it is ready the picture stays at level 1 */
function e3Prog(key, src){
  const gl = HD.gl; let q = HD.pk[key];
  if (!q) { const p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, HD_VS], [gl.FRAGMENT_SHADER, src]].map(([t, x]) => { const h = gl.createShader(t); gl.shaderSource(h, x); gl.compileShader(h); gl.attachShader(p, h); return h; }); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); HD.pk[key] = {p, sh, n: 0}; return null; }
  if (q.bad) return null; if (q.u) return q;
  if (HD.par ? !gl.getProgramParameter(q.p, HD.par.COMPLETION_STATUS_KHR) : q.n++ < 2) return null;
  if (!gl.getProgramParameter(q.p, gl.LINK_STATUS)) { q.bad = 1; try { localStorage.setItem('quest-hd-err', 'e3 ' + key + ' ' + (gl.getShaderInfoLog(q.sh[1]) || gl.getProgramInfoLog(q.p) || '').slice(0, 300)); } catch (e) {} return null; }
  q.u = {}; for (let i = 0, n = gl.getProgramParameter(q.p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(q.p, i); q.u[a.name] = [gl.getUniformLocation(q.p, a.name), a.type]; } for (const h of q.sh) gl.deleteShader(h); return q;
}
const e3Kind = L => L.skin === 'sea' ? 12 : E3_KIND[L.TH.far] || 1;
function e3Ready(){ // can this course be drawn by the engine right now?
  if (!HD.pk || HD.gl.isContextLost()) return false; const k = e3Kind(L), a = e3Prog('sky3', HD_SKY3), b = e3Prog('land' + k + (HD.el > 3 ? 'r' : ''), rtSrc(HD_LAND.replace('//KIND', `const float kind = ${k}.;`))); if (a) HD.P.sky3 = a; if (b) HD.P.land = b; return !!(a && b);
}
function e3Render(com, TH, k0, k1, sunC, sunP, sunOn, moon, skin, wc, fp, liqF){
  const S0 = HD.S, hq = HD.el > 2, dark = !!TH.dark, sea = skin === 'sea', kind = e3Kind(L), sun = sunOn > .9 || TH.sun === 'sun', lava = TH.pit === 'lava', mix3 = (a, b, t) => a.map((q, i) => q*(1 - t) + b[i]*t), F3 = 200, hz3 = kind === 7 ? 118 : 112, neon = dark && kind === 8;
  const warm = kind === 11 && lava && TH.key === '#ffd23f' || TH.name === 'ゴールデンタワー', snowy = TH.g.style === 'snow' ? 1 : 0;
  // key light and sky light of each world
  let kC = [1.55, 1.42, 1.18], aC = mix3(mix3(k0, k1, .5), [.55, .62, .72], .45).map(q => q*.62); if (sun && S0.late) kC = mix3(kC, [1.7, 1.0, .55], Math.min(1, S0.late*2.4));
  if (kind === 7) { const w = TH.key === '#ffb3d9' ? 1 : 0; kC = w ? [.74, .66, .58] : [.76, .58, .58]; aC = w ? [.24, .33, .50] : [.44, .26, .42]; }
  if (kind === 9) kC = [1.6, 1.22, .82]; if (kind === 3) kC = [1.6, 1.3, .95]; if (kind === 5) { kC = [.16, .15, .3]; aC = [.42, .38, .62]; } if (kind === 6) { kC = [.75, .30, .16]; aC = [.42, .20, .18]; } if (kind === 10) { kC = [1.7, 1.65, 1.55]; aC = [.05, .06, .11]; } if (kind === 11) { kC = warm ? [.75, .58, .30] : [.55, .50, .78]; aC = warm ? [.38, .26, .16] : [.34, .26, .46]; } if (kind === 8) { kC = neon ? [.12, .12, .3] : [.75, .78, .82]; aC = neon ? [.42, .30, .70] : [.55, .6, .66]; } if (kind === 4 && dark) { kC = [.3, .5, .6]; aC = [.2, .35, .5]; } if (L.rk && L.rk.lit) { kC = kC.map(q => q*L.rk.lit); aC = aC.map(q => q*(L.rk.lit + .2)); } if (sea) { kC = dark ? [.35, .6, .7] : [.8, 1.1, 1.1]; aC = dark ? [.12, .3, .4] : [.25, .5, .6]; }
  const cov = sea || kind === 5 || kind === 10 || neon ? 0 : kind === 8 ? .74 : kind === 6 ? .72 : kind === 11 ? .58 : kind === 3 ? .47 : dark ? .5 : .60, cL = sun ? mix3([1.5, 1.44, 1.34], sunC.map(q => q*1.6), Math.min(1, S0.late*2 + (kind === 9 || kind === 3 ? .55 : 0))) : kind === 8 ? [.62, .66, .72] : kind === 6 ? [.62, .20, .12] : [.42, .38, .56], cD = sun ? mix3(k0, [.50, .56, .70], .62) : kind === 8 ? [.22, .26, .32] : kind === 6 ? [.13, .045, .05] : [.07, .06, .13];
  const n = HD.skN = (HD.skN || 0) + 1, key = TH.name + skin; if (!sea && (HD.skK !== key || n % (hq ? 3 : 4) === 0)) { HD.skK = key; hdUse('sky3', {...com, cam: S0.cam*.4, tV: HD.tV, k0, k1, sunC, sunP, sunOn, sunR: moon ? 17 : 9.5, cov, cL, cD, steps: HD.el > 3 ? 60 : hq ? 34 : 16, F3, hz3}); hdPass(HD.sky); }   // clouds drift slowly, so a few pictures a second are enough
  const crs = HD.crs, pq = TH.pit === 'water' || lava, flood = fp && liqF ? 1 : 0, wl = crs ? (kind === 3 || kind === 10) && !pq ? -999 : 20 : sea || kind === 3 || kind === 7 || kind === 10 || kind === 8 ? -999 : flood ? 0 : kind === 5 ? -4 : 0;
  const cy = crs ? (fp ? Math.max(wl + 5, fp.eye) : VH - hz3) : fp ? Math.max(18, fp.eye - 10) : skin === 'sky' ? 250 : L.rk && L.hov ? 170 : L.cart && skin !== 'wave' && !sea ? 92 : sea ? 64 : kind === 7 ? 150 : kind === 5 ? 74 : 66;
  const lq = (kind === 6 || kind === 11) && lava || liqF === 2 ? 2 : 1; const fogC = kind === 5 ? [.055, .045, .12] : neon ? [.10, .035, .22] : mix3(k1, k0, .12).map(q => q*.92);
  HD.cP = [fp ? fp.hx : S0.cam + VW/2, cy, 0]; HD.wl = wl; HD.vY = pq ? 4 : -46;
  hdUse('land', {...com, tH: HD.tH, tY: HD.sky.t, k0, k1, sunC, sunP, wTop: kind < 3 || kind === 9 ? [.05, .26, .32] : wc[0], wBot: kind < 3 || kind === 9 ? [.012, .075, .14] : wc[1], gA: hdRgb(TH.hill), gB: hdRgb(TH.hill2), gR: hdRgb(TH.farCol), kC, aC, cP: [fp ? fp.hx : S0.cam + VW/2, cy, 0], ...HD.sh, LD: fp ? [HD.sh.sL[2], -HD.sh.sL[1], -HD.sh.sL[0]] : [HD.sh.sL[0], -HD.sh.sL[1], HD.sh.sL[2]], tT: HD.tT, gxw: [HD.gx[0] + S0.cam, HD.gx[1]], crs: crs ? fp ? 2 : 1 : 0, crw: L.rk ? 66 : 24, stp: HD.stp, lift: 20, voidY: pq ? 4 : -46, gTop: hdRgb(skin === 'snow' ? '#ffffff' : TH.g.top), gHi: hdRgb(skin === 'snow' ? '#eaf4ff' : TH.g.hi), gDirt: hdRgb(skin === 'snow' ? '#a9c6e6' : TH.g.dirt), gs: HD.gs, fogC, fp: fp ? [fp.hz, fp.spin, fp.ox, 1] : [0, 0, 0, 0], F3, hz3, steps: HD.el > 3 ? 320 : hq ? 230 : 140, hq: hq ? 1 : 0, flood, liq: lq, night: dark ? 1 : 0, snowy, fogK: sea ? .0021 : kind === 5 ? .0013 : kind === 2 ? .00042 : kind === 6 ? .00030 : kind === 8 ? (neon ? .0005 : .0007) : kind === 11 ? .00032 : kind === 3 ? .00026 : .00019, wl, warm: warm ? 1 : 0});
  hdPass(HD.land);
}
/* profile of the ground, for giving the course real depth */
function e3Ground(cam){ if (HD.S.fp) cam = HD.S.fp.hx;
  const D = HD.td, gl = HD.gl, sl = L.skin === 'snow' || L.rk && L.rk.ground, st0 = sl ? HD.crs && HD.S.fp ? 12 : 4 : T, x0 = Math.floor((cam - 64)/st0)*st0; for (let i = 0; i < 128; i++) { const x = x0 + i*st0; let y; if (sl) { y = x < 2*T ? railAt(2*T) : railAt(x); y = y == null ? -99 : y; } else y = (L.G[Math.round(x/T)] || 0)*T || -99; D[i] = VH - y; } HD.stp = sl ? 0 : 1;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, HD.tT); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 1, gl.RED, gl.FLOAT, D); return [x0 - HD.S.cam, st0];
}

/* ---------- 3D models in the foreground (levels 2 and 3) ----------
   Drawing code asks g3() for the model builder; it returns null at the lower levels, and the 2D drawing is used instead.
   Shapes are given in the same local coordinates as the 2D code (x right, y down, z away from you) and follow the canvas transform,
   so every pose, flip and squash works for both. Balls, capsules and rounded boxes are one mesh: normal*r + corner*h. */
const G3_VAR = `uniform float leaf;
vec3 q3(float t){ vec3 r = vec3(X.w, Y.w, Z.w); int m = int(K.x + .5); if (leaf > .5) { if (m != 2) return vec3(0.); float k = fract(sin(dot(aN, vec3(12.9, 78.2, 37.7)) + K.y*31.)*4375.5); return aN*r*(.84 + .42*k) + aS*(.8 + .5*k)*min(5.5, r.x)/max(length(X.xyz), .01)*.24*length(X.xyz); } vec3 q = aN*r*t + aS*H.xyz*vec3(t, 1., t);
  if (m == 2 || m == 9 || m == 16) { vec3 w = q*(m == 2 ? .85 : m == 16 ? .5 : .62) + K.y*17.; q += aN*(sin(w.x + 1.7*sin(w.y)) + sin(w.y*1.3 + 2.*sin(w.z + 1.)) + sin(w.z*1.1 + 1.4*sin(w.x)))*min(r.x, r.y)*(m == 9 ? .085 : m == 2 ? .085 : .05); }
  return q; }
`;
const G3_VS = `#version 300 es
precision highp float;
in vec3 aN, aS; in vec4 X, Y, Z, P, H, C, K; uniform vec2 R; uniform vec3 vp; uniform float T;
out vec3 n0, l0, sp, vv; out vec2 lu; flat out vec4 fC, fK; flat out mat3 fM; flat out vec3 fR;
` + G3_VAR + `
void main(){ float t = aS.y < 0. ? H.w : 1.; vec3 q = q3(t); vec3 w = P.xyz + X.xyz*q.x + Y.xyz*q.y + Z.xyz*q.z; if (leaf > .5) w.xy += vec2(sin(T*1.7 + w.x*.13 + w.z*.2), cos(T*2.3 + w.y*.2))*.28*length(X.xyz);
  vec3 nn = aN; if (H.w < .999 && H.x > 0. && abs(aN.y) < .9) nn.y -= (1. - H.w)*H.x/(2.*max(H.y, .1));
  n0 = nn/vec3(X.w, Y.w, Z.w)*min(X.w, min(Y.w, Z.w)); l0 = q; fC = C; fK = K; fR = H.xyz;
  fM = mat3(X.xyz/max(dot(X.xyz, X.xyz), 1e-6), Y.xyz/max(dot(Y.xyz, Y.xyz), 1e-6), Z.xyz/max(dot(Z.xyz, Z.xyz), 1e-6));
  float zw = w.z*P.w/vp.z, f = P.w/max(P.w + zw, 1.); vec2 s = vp.xy + (w.xy - vp.xy)*f; sp = vec3(s, P.w + zw);
  float k9 = P.w/vp.z; vv = vec3((w.xy - vp.xy)*k9, P.w + w.z*k9); int ci = gl_VertexID & 3; lu = vec2(ci == 1 || ci == 2 ? 1. : 0., ci > 1 ? 1. : 0.);
  gl_Position = vec4(s.x/R.x*2. - 1., 1. - s.y/R.y*2., (P.w + zw)/750. - 1., 1.); if (leaf > .5 && int(K.x + .5) != 2) gl_Position = vec4(9., 9., 9., 1.); }`;
const G3_VSH = `#version 300 es
precision highp float;
in vec3 aN, aS; in vec4 X, Y, Z, P, H, C, K; uniform vec3 sL, sU, sV, vp; uniform vec4 sb;
` + G3_VAR + `
void main(){ vec3 q = q3(aS.y < 0. ? H.w : 1.); vec3 p = P.xyz + X.xyz*q.x + Y.xyz*q.y + Z.xyz*q.z; float k = P.w/vp.z; vec3 w = vec3((p.xy - vp.xy)*k, P.w + p.z*k) - vec3(sb.xy, 200.);
  gl_Position = vec4(dot(w, sU)/sb.z, dot(w, sV)/sb.z, -dot(w, sL)/sb.w, 1.); int m = int(K.x + .5); if (m == 7 || C.a > .5 || leaf > .5 && m != 2) gl_Position = vec4(9., 9., 9., 1.); }`;
const G3_FS = `#version 300 es
precision highp float; precision highp sampler2D; precision highp sampler2DShadow;
` + HD_SHD + `
in vec3 n0, l0, sp, vv; in vec2 lu; flat in vec4 fC, fK; flat in mat3 fM; flat in vec3 fR; out vec4 o;
uniform vec2 R, hero, gx; uniform vec3 vp, L, k0, k1, key, amb, gnd, fogC; uniform float T, cam, dark, sea, fpm, ext, leaf, crs; uniform sampler2D tN, tK, tG, tT, tD;
vec3 tri(vec3 p, vec3 n){ vec3 a = abs(n); a /= a.x + a.y + a.z; return texture(tN, p.zy).rgb*a.x + texture(tN, p.xz).rgb*a.y + texture(tN, p.xy).rgb*a.z; }
float caustic(vec2 q, float t){ float a = texture(tN, q + vec2(t*.021, t*.013)).b, b = texture(tN, q*1.27 + vec2(.37 - t*.017, .11 + t*.019)).b; return pow(min(a, b), 2.2)*2.6; }
vec3 env(vec3 r, float ro, vec2 u){ float h = -r.y; vec3 s = mix(k1*1.05, k0, smoothstep(0., .9, h)), g = gnd*(.5 + .3*h); vec3 e = mix(g, s, smoothstep(-.25 - ro*.4, .12 + ro*.4, h));
  vec2 q = clamp(u + r.xy*vec2(.24, -.26), .02, .98); vec3 k = min(textureLod(tK, q, 0.).rgb, vec3(1.8)); return mix(e, k, (1. - ro)*.55*step(-.3, h)); }
void main(){
  int m = int(fK.x + .5); vec3 n = normalize(n0), l = l0 + fK.y*31., alb = fC.rgb; vec2 u = vec2(sp.x/R.x, 1. - sp.y/R.y);
  if (crs > .5 && sp.z > texture(tD, u).r + 1.6 + sp.z*.006) discard;
  if (ext > .5 && sp.z > 201.5) { float gy = texelFetch(tT, ivec2(clamp(int(floor((sp.x - gx.x)/gx.y)), 0, 127), 0), 0).r; if (sp.y > gy + .3) discard; }   // standing behind the front edge of the ground
  float ro = fK.z, me = 0., wrap = 0., tr = 0., ao = 1., sheen = 0., em = fC.a; vec3 bump = vec3(0.);
  if (m == 2) alb = mix(vec3(dot(alb, vec3(.3, .59, .11))), alb, .66)*vec3(1.05, .88, .70);
  if (m == 1) { me = 1.; float g = tri(l*.11, n).g; ro = clamp(ro + (g - .5)*.12, .05, 1.); }
  else if (m == 2 && leaf > .5) { vec2 q = lu*2. - 1.; float w9 = 1. - abs(q.x), e9 = w9*w9*.0 + .52*(1. - q.x*q.x)*(1. + .35*q.x); if (abs(q.y) > e9*1.35) discard; float id = fract(sin(dot(floor(l0*2.7), vec3(12.9, 78.2, 37.7)))*4375.5); alb *= mix(vec3(.42, .56, .36), vec3(1.42, 1.26, .74), id*.75 + .25*lu.x)*(1. - .28*smoothstep(.10, .0, abs(q.y))); wrap = .3; tr = 1.; ro = .42; ao = .62 + .38*smoothstep(-1., .6, -n0.y); }
  else if (m == 2) { const mat3 r1 = mat3(.80, .52, -.30, -.60, .69, -.41, 0., .51, .86); vec3 n1 = r1*n, l1 = r1*l, a = tri(l*.035, n), b = tri(l1*.105, n1), b2 = tri(l1.zxy*.21 + .3, n1.zxy), e = tri((l1 + vec3(.13, .10, .12))*.105, n1), e2 = tri((l1.zxy + vec3(.08, .06, .07))*.21 + .3, n1.zxy); // overlapping clumps of leaves
    float h1 = 1. - b.b, h2 = 1. - b2.b, lf = h1*.45 + h2*.4 + b.r*.15, k = smoothstep(.18, .80, lf); bump = (vec3(e.b, e.b*.6, e.b*.8) - vec3(b.b, b.b*.6, b.b*.8))*1.5 + (vec3(e2.b) - vec3(b2.b))*1.; alb *= mix(vec3(.34, .46, .38), vec3(1.26, 1.18, .92), k)*mix(vec3(.84, .92, .84), vec3(1.16, 1.08, .84), smoothstep(.35, .65, a.g)); ao = .4 + .6*k; wrap = .35; tr = .6; ro = .6;
    vec3 N1 = normalize(fM*n); if (abs(N1.z) < .55 && lf < .62*(1. - abs(N1.z)*1.2)) discard; }
  else if (m == 3) { float a = atan(l0.z, l0.x)*.32, g = texture(tN, vec2(a*2.2 + fK.y, l0.y*.012)).r, h = texture(tN, vec2(a*5. + fK.y, l0.y*.035)).g; alb *= .45 + 1.05*(g*.5 + h*.5); bump = vec3(g - .5, 0., h - .5)*1.6; ao = .6 + .4*h; ro = .85; }
  else if (m == 4) { vec3 a = abs(n); vec2 q = a.z > .6 ? l0.xy : a.x > .6 ? l0.zy : l0.xz; q += fR.xy + 1.; vec2 b = vec2(q.x/8., q.y/4.25); b.x += .5*mod(floor(b.y), 2.); vec2 f = fract(b), w = vec2(.065, .12); vec2 d = min(f, 1. - f)/w; float br = smoothstep(.7, 1.3, min(d.x, d.y)), id = fract(sin(dot(floor(b), vec2(12.98, 78.2)))*437.5); vec3 t = tri(l*.05, n); alb = mix(vec3(.38, .30, .25), alb*(.72 + .5*id)*(.65 + .7*t.g), br); ao = mix(.55, 1., br); bump.xy = (step(f, vec2(.5))*2. - 1.)*(1. - br)*vec2(.4, .5); ro = .8; }
  else if (m == 5) { bool lx = fR.x > fR.y && fR.x > fR.z, lz = fR.z > fR.y && fR.z >= fR.x; vec3 p = lx ? l0.xyz : lz ? l0.zyx : l0.yxz; float g = texture(tN, vec2(p.x*.008 + fK.y, (p.y + p.z*.7)*.09)).r, h = texture(tN, vec2(p.x*.02, (p.y + p.z)*.21 + fK.y)).g; alb *= .5 + .55*g + .4*h; bump = vec3(0., g - .5, h - .5)*.7; ro = .62; }
  else if (m == 6) { float a = atan(n.z, n.x), q = 1.0472; if (fK.w > .5) { a = floor(a/q + .5)*q; float ny = clamp(n.y, -1., 1.); n = normalize(vec3(cos(a)*sqrt(1. - ny*ny), ny, sin(a)*sqrt(1. - ny*ny))); } ro = .08; tr = .9; wrap = .4; }
  else if (m == 8) { sheen = .5; wrap = .3; ro = .95; vec3 t = tri(l*.24, n); alb *= .8 + .4*t.g; }
  else if (m == 9) { vec3 a = tri(l*.03, n), b = tri(l*.10, n), e = tri(l*.10 + vec3(.01, .008, .012), n); vec3 b9 = tri(l*.27, n); alb *= (.34 + .62*a.r + .45*b.g + .25*b9.r)*(1. - .4*smoothstep(.70, .92, a.b)); bump = vec3(b.g - e.g, b.r - e.r, b.g - e.r)*6. + (b9 - .5)*.5; ao = .65 + .35*b.r; ro = .88; }
  else if (m == 10) { wrap = .45; tr = .25; ro = .75; vec3 b = tri(l*.09, n), e = tri(l*.09 + .012, n); bump = (b - e)*1.4; alb *= .93 + .1*b.g; }
  else if (m == 11) { vec3 b = tri(l*.035 + vec3(0., T*.004, 0.), n), g = tri(l*.09, n); float ck = smoothstep(.70, .92, b.b*.75 + g.b*.35); alb *= .5 + .8*g.g; bump = (g - .5)*.9; alb = mix(alb, vec3(1., .3, .04), ck); em = max(em, ck*(1.6 + .6*sin(T*3. + l.x))); ro = .8; }
  else if (m == 12) { wrap = .5; tr = .7; ro = .16; }
  else if (m == 13) { float s = texture(tN, vec2(l0.x*.004 + fK.y, l0.y*.055)).r, g = tri(l*.2, n).g; alb *= .62 + .5*s + .28*g; bump = vec3(0., s - .5, 0.)*.9; ro = .9; }
  else if (m == 14) { float g = texture(tN, l.xz*vec2(.16, .05)).a*.4 + tri(l*.07, n).r*.6; alb *= .45 + 1.05*g; bump = vec3(g - .5, 0., g - .5)*.9; wrap = .2; tr = .2; ro = .85; }
  else if (m == 15) { float s = texture(tN, l.xy*.016 + tri(l*.02, n).r*.2).b, g = tri(l*.05, n).g; float a = atan(l0.z, l0.x); if (fK.w > .5) { float fl = cos(a*10.); alb *= .80 + .2*smoothstep(-.9, .2, fl); bump = vec3(-sin(a), 0., cos(a))*sin(a*10.)*.35; ao = .75 + .25*smoothstep(-1., 0., fl); } alb *= (.78 + .4*g)*(1. - .22*smoothstep(.75, .95, s)); ro = .5; }
  else if (m == 16) { wrap = .6; tr = .35; ro = .9; }
  vec3 N = normalize(fM*normalize(n + bump*.5)), E = normalize(vec3(vp.x - sp.x, (vp.y - sp.y), -200.)); if (dot(N, E) < 0.) N = normalize(N - 1.02*dot(N, E)*E);
  float nl0 = dot(N, L), nl = clamp((nl0 + wrap)/(1. + wrap), 0., 1.), nv = max(dot(N, E), .02), sh = 1.;
  float jt = texture(tN, gl_FragCoord.xy/256.).a; { vec3 ng = normalize(fM*normalize(n0)); if (dot(ng, E) < 0.) ng = -ng; sh = nl0 > -wrap ? (leaf > .5 || m == 2 ? sunVis(vv + ng*(m == 2 ? 2.6 : 0.), ng, jt) : sunVis(vv, ng, jt)) : 0.;
#ifdef RT
    if (m != 7) ao *= mix(.30, 1., rtAO(vv + ng*(m == 2 ? 2.2 : .2), ng, jt, m == 2 ? 22. : 15.));
#endif
  }
  vec3 up = amb*mix(1.25, .55, clamp(N.y*.5 + .5, 0., 1.)) + gnd*.30*clamp(N.y*.5 + .5, 0., 1.);
  vec2 dh = hero - sp.xy; float hl = exp(-dot(dh, dh)/5200.)*dark;
  vec3 gi = min(textureLod(tG, u, 0.).rgb, vec3(.9)); vec3 li = up*ao + key*nl*sh*mix(1., ao, .4) + gi*.35 + vec3(1., .76, .46)*hl*.45;
  li += key*tr*pow(max(0., dot(-E, normalize(L*.6 + N*.35))*.5 + .5), 3.)*mix(.35, 1., sh)*.55;
  vec3 c = alb*(1. - me)*li;
  vec3 F0 = mix(vec3(.04), alb, me), hv = normalize(L + E); float nh = max(dot(N, hv), 0.), vh = max(dot(E, hv), 0.), a2 = ro*ro; a2 *= a2; float D = a2/(3.1416*pow(nh*nh*(a2 - 1.) + 1., 2.)), G = 1./(mix(max(nl0, 0.), 1., ro*.5)*mix(nv, 1., ro*.5)*4. + .1); vec3 F = F0 + (1. - F0)*pow(1. - vh, 5.);
  c += key*sh*max(nl0, 0.)*min(D*G, 14.)*F*(m == 2 || m == 14 ? .35 : 1.);
  vec3 Fe = F0 + (max(vec3(1. - ro), F0) - F0)*pow(1. - nv, 5.); vec3 r = reflect(-E, N), ev = env(r, ro, u);
#ifdef RT
  if (ro < .34 && m != 2) { vec3 hn; vec4 hc; float t9 = rtHit(vv + N*.5, r, 380., hn, hc); if (t9 > 0.) ev = hc.rgb*(key*max(0., dot(hn, L))*(rtAny(vv + r*t9 + hn*.5, L, 300.) ? .1 : 1.) + amb*(1. - .4*hn.y)) + hc.rgb*hc.a; }
#endif
  c += ev*Fe*mix(1., ao, .6)*(me > .5 ? 1.25 : 1. - ro*.5);
  c += key*pow(1. - nv, 3.)*clamp(dot(N.xy, L.xy) + .25, 0., 1.)*(.30 + sheen)*mix(alb, vec3(1.), .35)*mix(.4, 1., sh);   // rim light, so the outline stays easy to read
  if (m == 6) { vec2 rq = clamp(u + N.xy*vec2(-.10, .10), .01, .99); vec3 bk = min(textureLod(tK, rq, 0.).rgb, vec3(1.5)); c = mix(c, bk*mix(alb, vec3(1.), .25)*1.05 + alb*.12, .42*nv); c += alb*pow(1. - nv, 2.)*.35 + alb*dark*.25; }
  if (m == 12) c += alb*(1. - nv)*.22;
  if (m == 10) { float q = texture(tN, l.xy*.33 + l.z*.1).a; c += step(.975, q)*pow(.5 + .5*sin(T*3. + q*700.), 8.)*1.6*sh; }
  if (sea > .5) c += alb*caustic(vec2(sp.x + cam, sp.y)*.0075, T)*.55*clamp(.4 - N.y, 0., 1.);
  if (me > .5) c += alb*(amb*.30 + vec3(.05)); c += alb*em; if (fpm > .5) c = mix(c, fogC, 1. - exp(-max(0., sp.z - 60.)*.0011));
  c = max(c, vec3(0.)); o = vec4(sqrt(c/(1. + c)), 1.); }`;
const G3_STR = 28, G3_PST = 18;
function g3Mesh(m){ // cube-shaped grid pulled onto a ball; the middle row is doubled so it can be stretched into boxes and capsules
  const g = []; for (let i = 0; i <= m; i++) g.push([-1 + i/m, -1]); for (let i = 0; i <= m; i++) g.push([i/m, 1]); const n = g.length, V = [], I = [];
  for (let ax = 0; ax < 3; ax++) for (const sd of [-1, 1]) { const o = V.length/6; for (const [u, su] of g) for (const [w, sw] of g) { const p = [0, 0, 0], q = [0, 0, 0], tu = Math.tan(u*Math.PI/4), tw = Math.tan(w*Math.PI/4); p[ax] = sd; p[(ax + 1) % 3] = tu; p[(ax + 2) % 3] = tw; q[ax] = sd; q[(ax + 1) % 3] = su; q[(ax + 2) % 3] = sw; const l = Math.hypot(...p); V.push(p[0]/l, p[1]/l, p[2]/l, ...q); }
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < n - 1; k++) { const a = o + i*n + k; I.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); } }
  return [V, I];
}
function g3Cyl(N){ const V = [], I = [], ring = (ny, sy, rad) => { const o = V.length/6, k = Math.sqrt(1 - ny*ny); for (let i = 0; i <= N; i++) { const a = i/N*Math.PI*2; V.push(Math.cos(a)*k, ny, Math.sin(a)*k, Math.cos(a)*rad, sy, Math.sin(a)*rad); } return o; };
  const rs = [ring(-1, -1, 0), ring(-1, -1, 1), ring(-.71, -1, 1), ring(0, -1, 1), ring(0, 1, 1), ring(.71, 1, 1), ring(1, 1, 1), ring(1, 1, 0)];
  for (let r = 0; r < rs.length - 1; r++) for (let i = 0; i < N; i++) { const a = rs[r] + i, b = rs[r + 1] + i; I.push(a, b, a + 1, a + 1, b, b + 1); } return [V, I]; }
function g3Init(){
  const gl = HD.gl; G3.ok = false; G3.mesh = [];
  const prog = (vs, fs) => { const p = gl.createProgram(), sh = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([t, x]) => { const h = gl.createShader(t); gl.shaderSource(h, x); gl.compileShader(h); gl.attachShader(p, h); return h; }); ['aN', 'aS', 'X', 'Y', 'Z', 'P', 'H', 'C', 'K'].forEach((k, i) => gl.bindAttribLocation(p, i, k)); gl.linkProgram(p); return {p, sh, n: 0}; };
  for (const r of ['', 'r']) HD.pk['g3' + r] = null; HD.pk.g3 = prog(G3_VS, rtSrc(G3_FS)); HD.pk.g3s = prog(G3_VSH, '#version 300 es\nprecision mediump float; void main(){}');   // same background compiling as the landscape
  for (const [V, I] of [g3Mesh(2), g3Mesh(5), g3Cyl(26)]) {
    const va = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer(), nb = gl.createBuffer(), k = G3.mesh.length; gl.bindVertexArray(va);
    gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW); for (const [l, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o); }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW);
    if (!G3.buf[k]) G3.buf[k] = new Float32Array(G3_STR*3000); gl.bindBuffer(gl.ARRAY_BUFFER, nb); gl.bufferData(gl.ARRAY_BUFFER, G3.buf[k].byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 7; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, G3_STR*4, i*16); gl.vertexAttribDivisor(2 + i, 1); }
    G3.mesh.push({va, nb, n: I.length}); }
  { // a cloud of small leaves around a unit ball; drawn for every clump of foliage
    const V = [], I = [], n = HD.el > 3 ? 420 : 130, sz = HD.el > 3 ? .80 : 1; for (let i = 0; i < n; i++) { const y = 1 - (i + .5)/n*2, r = Math.sqrt(1 - y*y), a = i*2.39996, N = [Math.cos(a)*r, y, Math.sin(a)*r], q = hash(i*1.7)*6.28, tl = hash(i*3.1)*1.1 - .2; let t = [-N[2], 0, N[0]]; const l = Math.hypot(...t) || 1; t = t.map(v => v/l); const b = [N[1]*t[2] - N[2]*t[1], N[2]*t[0] - N[0]*t[2], N[0]*t[1] - N[1]*t[0]], u = t.map((v, k) => v*Math.cos(q) + b[k]*Math.sin(q)), w = t.map((v, k) => (b[k]*Math.cos(q) - v*Math.sin(q))*Math.cos(tl) + N[k]*Math.sin(tl)), o = V.length/6; for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) V.push(...N, ...u.map((v, k) => (v*x + w[k]*z*.8)*sz)); I.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    const vb = gl.createBuffer(), ib = gl.createBuffer(); G3.leaf = [0, 1].map(k => { const va = gl.createVertexArray(); gl.bindVertexArray(va); gl.bindBuffer(gl.ARRAY_BUFFER, vb); if (!k) gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW); for (const [l, o] of [[0, 0], [1, 12]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 3, gl.FLOAT, false, 24, o); } gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); if (!k) gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, G3.mesh[k].nb); for (let i = 0; i < 7; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, G3_STR*4, i*16); gl.vertexAttribDivisor(2 + i, 1); } return {va, n: I.length}; }); G3.ev = gl.createVertexArray(); }
  { const va = gl.createVertexArray(), nb = gl.createBuffer(); gl.bindVertexArray(va); if (!G3.pb) G3.pb = new Float32Array(G3_PST*24000); gl.bindBuffer(gl.ARRAY_BUFFER, nb); gl.bufferData(gl.ARRAY_BUFFER, G3.pb.byteLength, gl.DYNAMIC_DRAW); let o = 0; for (const [l, s] of [[0, 3], [1, 3], [5, 4], [7, 4], [8, 4]]) { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, s, gl.FLOAT, false, G3_PST*4, o); o += s*4; } G3.pva = {va, nb}; }
  gl.bindVertexArray(null);
  G3.st = HD.tex(gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL); gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, G3.sm = HD.el > 3 ? 4096 : HD.el > 2 ? 2048 : 1024, G3.sm, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  G3.sf = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, G3.sf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, G3.st, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); G3.w = 0; G3.ok = true;
}
function g3Size(w, h){ // multisampled target for smooth edges
  const gl = HD.gl; if (G3.w === w && G3.h === h) return; for (const r of G3.rb || []) gl.deleteRenderbuffer(r); for (const f of [G3.mf, G3.rf]) if (f) gl.deleteFramebuffer(f); if (G3.t) gl.deleteTexture(G3.t);
  G3.w = w; G3.h = h; const s = Math.min(HD.el > 3 ? 8 : 4, gl.getParameter(gl.MAX_SAMPLES)), rb = [gl.createRenderbuffer(), gl.createRenderbuffer()]; G3.rb = rb; G3.mf = gl.createFramebuffer(); G3.rf = gl.createFramebuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb[0]); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, gl.RGBA8, w, h); gl.bindRenderbuffer(gl.RENDERBUFFER, rb[1]); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, gl.DEPTH_COMPONENT24, w, h);
  gl.bindFramebuffer(gl.FRAMEBUFFER, G3.mf); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb[0]); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb[1]);
  G3.t = HD.tex(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, G3.rf); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, G3.t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}
function g3Begin(fp){ G3.n[0] = G3.n[1] = G3.n[2] = 0; G3.pn = 0; G3.px4 = [];  G3.on = false; if (!HD.w3 || !G3.ok) return; const a = g3Prog('g3'), b = g3Prog('g3s'); G3.on = !!(a && b); G3.F = fp ? 130 : 200; G3.d = 200; G3.vp = [VW/2, 104]; G3.cutAll = !!fp; G3.fp = !!fp; }
function g3Prog(k){ const gl = HD.gl, q = HD.pk && HD.pk[k]; if (!q || q.bad) return null; if (q.u) return q; if (HD.par ? !gl.getProgramParameter(q.p, HD.par.COMPLETION_STATUS_KHR) : q.n++ < 2) return null;
  if (!gl.getProgramParameter(q.p, gl.LINK_STATUS)) { q.bad = 1; try { localStorage.setItem('quest-hd-err', k + ' ' + (gl.getShaderInfoLog(q.sh[0]) || gl.getShaderInfoLog(q.sh[1]) || gl.getProgramInfoLog(q.p) || '').slice(0, 300)); } catch (e) {} return null; }
  q.u = {}; for (let i = 0, n = gl.getProgramParameter(q.p, gl.ACTIVE_UNIFORMS); i < n; i++) { const a = gl.getActiveUniform(q.p, i); q.u[a.name] = [gl.getUniformLocation(q.p, a.name), a.type]; } for (const h of q.sh) gl.deleteShader(h); HD.P[k] = q; return q; }
const g3Col = h => { let q = G3.cols.get(h); if (!q) { if (G3.cols.size > 900) G3.cols.clear(); if (h[0] === '#') { if (h.length === 4) h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]; q = hdRgb(h.slice(0, 7)); } else { const m = h.match(/[\d.]+/g) || [128, 128, 128]; q = m.slice(0, 3).map(v => (v/255)**2); } G3.cols.set(h, q); } return q; };
const G3B = {
  /* one instance: centre, three axes (columns), radii, half sizes */
  put(mesh, x, y, z, ax, ay, az, r, h, tp, col, mat, o){
    const G = G3, cs = G.rc, sn = G.rs, px = G.px, sc = G.sc, big = mesh ? 2 : Math.max(r[0], r[1])*sc*SC > 13 ? 1 : 0; let i = G.n[big]; if (i >= 3000) return; G.n[big]++; i *= G3_STR; const B = G.buf[big];
    const V = (vx, vy, vz, w, j) => { const X = vx*cs + vz*sn, Z = -vx*sn + vz*cs; B[i + j] = G.a*X + G.c*vy; B[i + j + 1] = G.b*X + G.e*vy; B[i + j + 2] = Z*sc; B[i + j + 3] = w; };
    V(ax[0], ax[1], ax[2], Math.max(r[0], .02), 0); V(ay[0], ay[1], ay[2], Math.max(r[1], .02), 4); V(az[0], az[1], az[2], Math.max(r[2], .02), 8);
    const X = px + (x - px)*cs + z*sn, Z = -(x - px)*sn + z*cs; B[i + 12] = G.a*X + G.c*y + G.tx; B[i + 13] = G.b*X + G.e*y + G.ty; B[i + 14] = Z*sc; B[i + 15] = G.d;
    B[i + 16] = h[0]; B[i + 17] = h[1]; B[i + 18] = h[2]; B[i + 19] = tp; const q = g3Col(col); B[i + 20] = q[0]; B[i + 21] = q[1]; B[i + 22] = q[2]; B[i + 23] = o && o.em || 0; B[i + 24] = mat || 0; B[i + 25] = o && o.s != null ? o.s : .37; B[i + 26] = o && o.ro || .45; B[i + 27] = o && o.k || 0; },
  yaw(a, px = 0){ G3.ry = a; G3.rc = Math.cos(a); G3.rs = Math.sin(a); G3.px = px; return G3B; },
  X(x, z){ return G3.px + (x - G3.px)*G3.rc + z*G3.rs; },
  hole(fn, z){ if (G3.fp && c === HD.C && !G3.in2) { G3.in2 = 1; const k = c, m = c.getTransform(); c = HD.B; c.save(); c.setTransform(m); G3B.hole(fn, z); c.restore(); c = k; G3.in2 = 0; } const p = c.globalCompositeOperation, a = c.globalAlpha, b = c.shadowBlur; c.globalCompositeOperation = 'destination-out'; c.globalAlpha = 1; c.shadowBlur = 0; c.fillStyle = c.strokeStyle = '#000'; if (z && G3.fp) { const m = c.getTransform(), s = 1/Math.max(.4, 1 + z*G3.sc/G3.F), vx = G3.vp[0]*SC*(1 - s), vy = G3.vp[1]*SC*(1 - s); c.save(); c.setTransform(m.a*s, m.b*s, m.c*s, m.d*s, m.e*s + vx, m.f*s + vy); fn(); c.restore(); } else fn(); c.globalCompositeOperation = p; c.globalAlpha = a; c.shadowBlur = b; },
  ball(x, y, z, r, col, mat, o){ return G3B.ell(x, y, z, r, r, r, 0, col, mat, o); },
  ell(x, y, z, rx, ry, rz, rot, col, mat, o){ const k = Math.cos(rot || 0), s = Math.sin(rot || 0); G3B.put(0, x, y, z, [k, s, 0], [-s, k, 0], [0, 0, 1], [rx, ry, rz], [0, 0, 0], 1, col, mat, o);
    if (G3.cut || G3.cutAll) G3B.hole(() => { c.beginPath(); c.ellipse(G3B.X(x, z), y, Math.max(.1, Math.hypot(rx*G3.rc, rz*G3.rs)*.95 - .1), Math.max(.1, ry*.95 - .1), G3.ry ? 0 : rot || 0, 0, 7); c.fill(); }, z); return G3B; },
  cap(x0, y0, z0, x1, y1, z1, r0, r1, col, mat, o){ // a limb: from (x0..) with radius r0 to (x1..) with radius r1
    let dx = x0 - x1, dy = y0 - y1, dz = z0 - z1; const l = Math.hypot(dx, dy, dz) || .001; dx /= l; dy /= l; dz /= l; let ux = dy, uy = -dx, uz = 0; const q = Math.hypot(ux, uy); if (q < .05) { ux = 1; uy = 0; } else { ux /= q; uy /= q; }
    const wx = uy*dz - uz*dy, wy = uz*dx - ux*dz, wz = ux*dy - uy*dx; G3B.put(0, (x0 + x1)/2, (y0 + y1)/2, (z0 + z1)/2, [ux, uy, uz], [dx, dy, dz], [wx, wy, wz], [r0, r0, r0], [0, l/2, 0], r1/r0, col, mat, o);
    if (G3.cut || G3.cutAll) G3B.hole(() => { c.lineCap = 'round'; c.lineWidth = Math.max(.1, Math.min(r0, r1) + Math.max(r0, r1) - .3); c.beginPath(); c.moveTo(G3B.X(x0, z0), y0); c.lineTo(G3B.X(x1, z1), y1); c.stroke(); }, (z0 + z1)/2); return G3B; },
  box(x, y, z, hx, hy, hz, b, rot, col, mat, o){ const k = Math.cos(rot || 0), s = Math.sin(rot || 0), q = Math.min(b, hx, hy, hz); G3B.put(0, x, y, z, [k, s, 0], [-s, k, 0], [0, 0, 1], [q, q, q], [hx - q, hy - q, hz - q], 1, col, mat, o);
    if (G3.cut || G3.cutAll) G3B.hole(() => { c.save(); c.translate(G3B.X(x, z), y); c.rotate(rot || 0); c.fillRect(-hx + .2, -hy + .2, hx*2 - .4, hy*2 - .4); c.restore(); }, z); return G3B; },
  cyl(x, y, z, r, hh, tp, col, mat, o){ // standing cylinder or cone; tp: radius at the top / at the bottom
    const b = o && o.b || Math.min(.35, r*.3, hh*.5), k = Math.cos(o && o.rot || 0), s = Math.sin(o && o.rot || 0); G3B.put(1, x, y, z, [k, s, 0], [-s, k, 0], [0, 0, 1], [b, b, b], [r - b, hh - b, r - b], tp, col, mat, o);
    if (G3.cut || G3.cutAll) G3B.hole(() => { c.save(); c.translate(G3B.X(x, z), y); c.rotate(o && o.rot || 0); const e = r - .25, t = Math.max(.1, r*tp - .25); c.beginPath(); c.moveTo(-e, hh); c.lineTo(e, hh); c.lineTo(t, -hh); c.lineTo(-t, -hh); c.fill(); c.restore(); }, z); return G3B; },
  disc(x, y, z, r, hz, col, mat, o){ // a coin or a wheel facing you
    const b = o && o.b || Math.min(.5, hz*.6), q = o && o.rot || 0, k = Math.cos(q), s = Math.sin(q); G3B.put(1, x, y, z, [k, s, 0], [0, 0, 1], [-s, k, 0], [b, b, b], [r - b, hz - b, r - b], 1, col, mat, o);
    if (G3.cut || G3.cutAll) G3B.hole(() => { c.beginPath(); c.ellipse(G3B.X(x, z), y, Math.max(.1, r*Math.abs(G3.rc) + hz*Math.abs(G3.rs) - .25), Math.max(.1, r - .25), 0, 0, 7); c.fill(); }, z); return G3B; },
  /* a flat outline with thickness: car bodies, wings, stars. f: optional frame {o, u, v, n} placing the outline in space */
  poly(pts, z0, z1, b, col, mat, o){
    const G = G3, B = G.pb, f = o && o.f, n = pts.length, q = g3Col(col), S = o && o.s != null ? o.s : .37, ro = o && o.ro || .45, em = o && o.em || 0; let ar = 0; for (let i = 0; i < n; i++) { const p = pts[i], r = pts[(i + 1) % n]; ar += p[0]*r[1] - r[0]*p[1]; } if (ar < 0) pts = pts.slice().reverse();
    const en = pts.map((p, i) => { const r = pts[(i + 1) % n], x = r[1] - p[1], y = p[0] - r[0], l = Math.hypot(x, y) || 1; return [x/l, y/l]; }), vn = pts.map((p, i) => { const a = en[(i + n - 1) % n], e = en[i], x = a[0] + e[0], y = a[1] + e[1], l = Math.hypot(x, y) || 1, k = 1/Math.max(.45, (x*e[0] + y*e[1])/l); return [x/l, y/l, k]; }), ins = pts.map((p, i) => [p[0] - vn[i][0]*b*vn[i][2], p[1] - vn[i][1]*b*vn[i][2]]);
    const T3 = (x, y, z) => { if (f) { const a = f.o, u = f.u, v = f.v, w = f.n; [x, y, z] = [a[0] + u[0]*x + v[0]*y + w[0]*z, a[1] + u[1]*x + v[1]*y + w[1]*z, a[2] + u[2]*x + v[2]*y + w[2]*z]; } const X = G.px + (x - G.px)*G.rc + z*G.rs, Z = -(x - G.px)*G.rs + z*G.rc; return [G.a*X + G.c*y + G.tx, G.b*X + G.e*y + G.ty, Z*G.sc]; };
    const N3 = (x, y, z) => { if (f) { const u = f.u, v = f.v, w = f.n; [x, y, z] = [u[0]*x + v[0]*y + w[0]*z, u[1]*x + v[1]*y + w[1]*z, u[2]*x + v[2]*y + w[2]*z]; } const X = x*G.rc + z*G.rs, Z = -x*G.rs + z*G.rc, a = G.a*X + G.c*y, e = G.b*X + G.e*y, g = Z*G.sc, l = Math.hypot(a, e, g) || 1; return [a/l, e/l, g/l]; };
    const vt = (p, m) => { if (G.pn >= 24000) return; const i = G.pn++*G3_PST; B[i] = m[0]; B[i + 1] = m[1]; B[i + 2] = m[2]; B[i + 3] = p[0] - m[0]; B[i + 4] = p[1] - m[1]; B[i + 5] = p[2] - m[2]; B[i + 6] = 0; B[i + 7] = 0; B[i + 8] = 0; B[i + 9] = G.d; B[i + 10] = q[0]; B[i + 11] = q[1]; B[i + 12] = q[2]; B[i + 13] = em; B[i + 14] = mat || 0; B[i + 15] = S; B[i + 16] = ro; B[i + 17] = 0; };
    const F0 = ins.map(p => T3(p[0], p[1], z0)), F1 = pts.map(p => T3(p[0], p[1], z0 + b)), K1 = pts.map(p => T3(p[0], p[1], z1 - b)), K0 = ins.map(p => T3(p[0], p[1], z1)), nf = N3(0, 0, -1), nk = N3(0, 0, 1), nv = vn.map(p => N3(p[0], p[1], 0)), ne = en.map(p => N3(p[0], p[1], 0));
    if (HD.el > 3) { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } const mz = (z0 + z1)/2, o9 = T3(0, 0, 0), ax = [T3(1, 0, 0), T3(0, 1, 0), T3(0, 0, 1)].map(p => p.map((v, i) => v - o9[i])), k = Math.min(1, Math.sqrt(Math.abs(ar)/2/Math.max(.01, (x1 - x0)*(y1 - y0)))); G.px4.push({c: T3((x0 + x1)/2, (y0 + y1)/2, mz), ax, e: [(x1 - x0)/2*k, (y1 - y0)/2*k, Math.max(.2, (z1 - z0)/2)], d: G.d, q, em, m: mat || 0}); }
    for (const [i, j, k] of g3Ears(pts)) { vt(F0[i], nf); vt(F0[j], nf); vt(F0[k], nf); vt(K0[i], nk); vt(K0[j], nk); vt(K0[k], nk); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; for (const [A, n0, n1, D, m0, m1] of [[F0, nf, nf, F1, nv[i], nv[j]], [F1, ne[i], ne[i], K1, ne[i], ne[i]], [K0, nk, nk, K1, nv[i], nv[j]]]) { vt(A[i], n0); vt(A[j], n1); vt(D[i], m0); vt(A[j], n1); vt(D[j], m1); vt(D[i], m0); } }
    if (!f && (G.cut || G.cutAll)) G3B.hole(() => { c.beginPath(); ins.forEach((p, i) => i ? c.lineTo(G3B.X(p[0], z0), p[1]) : c.moveTo(G3B.X(p[0], z0), p[1])); c.closePath(); c.fill(); }, z0); return G3B; },
  star(x, y, z0, z1, r, col, mat, o){ const p = []; for (let i = 0; i < 10; i++) { const a = -Math.PI/2 + i*Math.PI/5, q = i % 2 ? r*.46 : r; p.push([x + Math.cos(a)*q, y + Math.sin(a)*q]); } return G3B.poly(p, z0, z1, Math.min(.25, (z1 - z0)/3), col, mat, o); },
  /* an eye that looks out of the head */
  eye(x, y, z, r, shut, col){ if (shut) G3B.ell(x, y, z, r*.95, r*.28, r*.5, 0, col || '#2b2340', 0, {ro: .4}); else { G3B.ball(x, y, z, r, col || '#17121f', 0, {ro: .12}); G3B.ball(x - r*.3, y - r*.36, z - r*.78, r*.34, '#ffffff', 7, {em: 1.2}); } return G3B; }
};
function g3Ears(p){ const n = p.length, I = p.map((q, i) => i), out = []; let g = 0; const cr = (a, b, d) => (b[0] - a[0])*(d[1] - a[1]) - (b[1] - a[1])*(d[0] - a[0]);
  while (I.length > 3 && g++ < 200) { let ok = false; for (let i = 0; i < I.length; i++) { const a = I[(i + I.length - 1) % I.length], b = I[i], d = I[(i + 1) % I.length]; if (cr(p[a], p[b], p[d]) <= 1e-9) continue; let in1 = false; for (const k of I) if (k !== a && k !== b && k !== d && cr(p[a], p[b], p[k]) > 0 && cr(p[b], p[d], p[k]) > 0 && cr(p[d], p[a], p[k]) > 0) { in1 = true; break; } if (in1) continue; out.push([a, b, d]); I.splice(i, 1); ok = true; break; } if (!ok) break; }
  if (I.length === 3) out.push(I); else for (let i = 1; i < I.length - 1; i++) out.push([I[0], I[i], I[i + 1]]); return out; }
/* the builder for the current canvas transform, or null when this should be drawn in 2D */
function g3Get(cut){ if (!G3.on || !HD.lay || c !== HD.B && c !== HD.C || c.globalAlpha < .93) return null; const m = c.getTransform(), k = 1/SC, G = G3; G.a = m.a*k; G.b = m.b*k; G.c = m.c*k; G.e = m.d*k; G.tx = m.e*k; G.ty = m.f*k; G.sc = Math.sqrt(Math.abs(G.a*G.e - G.b*G.c)) || .01; G.cut = !!cut; return G3B.yaw(0); }
/* light: direction, shadow map and (level 4) the tree of models for ray tracing. Everything is in view space, shared by land, course and models */
function g3Shadow(sunP, fp){
  const gl = HD.gl, G = G3, nm = v => { const l = Math.hypot(...v); return v.map(q => q/l); }, side = Math.max(-.7, Math.min(.7, (sunP[0] - VW/2)/VW*1.9));
  const sL = nm(fp ? [side || .5, -.80, .30] : [side || .3, -.80, -.62]), sU = nm([sL[2], 0, -sL[0]]), sV = [sU[1]*sL[2] - sU[2]*sL[1], sU[2]*sL[0] - sU[0]*sL[2], sU[0]*sL[1] - sU[1]*sL[0]];
  const on = G.on && !(fp && fp.spin), sb = fp ? [0, 10, 250, 330] : [0, VH/2 - G.vp[1], Math.max(VW, VH)*.70, 300]; if (!G.st) return HD.sh = {sL, sU, sV, sb, shOn: 0, smN: 1024, nN: 0, tS: HD.t0, tP: HD.tN};
  HD.sh = {sL, sU, sV, sb, shOn: on ? 1 : 0, smN: G.sm, tS: G.st, nN: 0, tP: HD.tP || HD.tN};
  if (G.on) { G.mesh.forEach((m, i) => { if (G.n[i]) { gl.bindBuffer(gl.ARRAY_BUFFER, m.nb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, G.buf[i], 0, G.n[i]*G3_STR); } }); if (G.pn) { gl.bindBuffer(gl.ARRAY_BUFFER, G.pva.nb); gl.bufferSubData(gl.ARRAY_BUFFER, 0, G.pb, 0, G.pn*G3_PST); } }
  if (!on) return; if (HD.el > 3) g3Tree4();
  gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clearDepth(1); gl.bindFramebuffer(gl.FRAMEBUFFER, G.sf); gl.viewport(0, 0, G.sm, G.sm); gl.clear(gl.DEPTH_BUFFER_BIT);
  hdUse('g3s', {sL, sU, sV, sb, vp: [G.vp[0], G.vp[1], G.F], leaf: 0}); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.2, 2); g3All(); gl.disable(gl.POLYGON_OFFSET_FILL); gl.disable(gl.DEPTH_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
}
function g3All(){ const gl = HD.gl, G = G3; G.mesh.forEach((m, i) => { if (G.n[i]) { gl.bindVertexArray(m.va); gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, G.n[i]); } }); if (G.pn) { gl.bindVertexArray(G.pva.va); gl.vertexAttrib4f(2, 1, 0, 0, 1); gl.vertexAttrib4f(3, 0, 1, 0, 1); gl.vertexAttrib4f(4, 0, 0, 1, 1); gl.vertexAttrib4f(6, 1, 1, 1, 1); gl.drawArrays(gl.TRIANGLES, 0, G.pn); } gl.bindVertexArray(null); }
/* ray tracing: every model part becomes a ball, limb, box or cone (5 texels), sorted into a box tree whose nodes are
   stored in depth-first order with a link to the next branch, so that a shader can walk it without a stack */
const RTM = 1000;
function g3Tree4(){
  const gl = HD.gl, G = G3, s0 = 1/G.F; if (!HD.tP) { HD.tP = HD.tex(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 1024, 10); HD.pd = new Float32Array(1024*10*4); HD.bx = new Float32Array(RTM*9); }
  const D = HD.pd, bx = HD.bx; let n = 0;
  const add = (P, A, d, r, H, type, tp, col, em) => { // P centre, A three axes, r radii, H half sizes: all in the space of the builder
    if (n >= RTM) return; const k = d*s0, c0 = [(P[0] - G.vp[0])*k, (P[1] - G.vp[1])*k, d + P[2]*k], o = n*20, e = [0, 0, 0];
    for (let i = 0; i < 3; i++) { const a = A[i], l2 = (a[0]*a[0] + a[1]*a[1] + a[2]*a[2])*k*k || 1e-9, R1 = Math.max(.02, r[i]), f = k/l2/R1; D[o + i*4] = a[0]*f; D[o + i*4 + 1] = a[1]*f; D[o + i*4 + 2] = a[2]*f; D[o + i*4 + 3] = -(a[0]*c0[0] + a[1]*c0[1] + a[2]*c0[2])*f; const w = (R1 + H[i])*k; for (let j = 0; j < 3; j++) e[j] += Math.abs(a[j])*w; }
    let t = 0, h = [H[0]/r[0], H[1]/r[1], H[2]/r[2]]; if (type === 1) { const y = H[1] + r[1], r0 = H[0] + r[0]; t = 3; for (let i = 0; i < 3; i++) { const a = A[i], l2 = (a[0]*a[0] + a[1]*a[1] + a[2]*a[2])*k*k || 1e-9, f = k/l2; D[o + i*4] = a[0]*f; D[o + i*4 + 1] = a[1]*f; D[o + i*4 + 2] = a[2]*f; D[o + i*4 + 3] = -(a[0]*c0[0] + a[1]*c0[1] + a[2]*c0[2])*f; } h = [r0*(1 + tp)/2, y, r0*(1 - tp)/2/y]; }
    else if (h[0] + h[2] > .05) t = 2; else if (h[1] > .05) t = 1;
    D[o + 12] = h[0]; D[o + 13] = h[1]; D[o + 14] = h[2]; D[o + 15] = t; D[o + 16] = col[0]; D[o + 17] = col[1]; D[o + 18] = col[2]; D[o + 19] = em;
    for (let j = 0; j < 3; j++) { bx[n*9 + j] = c0[j] - e[j]; bx[n*9 + 3 + j] = c0[j] + e[j]; bx[n*9 + 6 + j] = c0[j]; } n++; };
  for (let m = 0; m < 3; m++) { const B = G.buf[m]; for (let i = 0, N = G.n[m]; i < N; i++) { const o = i*G3_STR, mt = B[o + 24]; if (mt === 6 || mt === 7) continue; add([B[o + 12], B[o + 13], B[o + 14]], [[B[o], B[o + 1], B[o + 2]], [B[o + 4], B[o + 5], B[o + 6]], [B[o + 8], B[o + 9], B[o + 10]]], B[o + 15], [B[o + 3], B[o + 7], B[o + 11]], [B[o + 16], B[o + 17], B[o + 18]], m === 2 ? 1 : 0, B[o + 19], [B[o + 20], B[o + 21], B[o + 22]], B[o + 23]); } }
  for (const p of G.px4) if (p.m !== 6 && p.m !== 7) add(p.c, p.ax, p.d, [.05, .05, .05], p.e.map(v => Math.max(0, v - .05)), 0, 1, p.q, p.em);
  if (!n) return; const id = new Uint16Array(n), RTO = 5120*4; for (let i = 0; i < n; i++) id[i] = i; let k = 0;
  const go = (a, b) => { const me = k++, o = RTO + me*8; let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9, cx0 = 1e9, cx1 = -1e9, cy0 = 1e9, cy1 = -1e9, cz0 = 1e9, cz1 = -1e9; for (let i = a; i < b; i++) { const q = id[i]*9; if (bx[q] < x0) x0 = bx[q]; if (bx[q + 1] < y0) y0 = bx[q + 1]; if (bx[q + 2] < z0) z0 = bx[q + 2]; if (bx[q + 3] > x1) x1 = bx[q + 3]; if (bx[q + 4] > y1) y1 = bx[q + 4]; if (bx[q + 5] > z1) z1 = bx[q + 5]; const u = bx[q + 6], v = bx[q + 7], w = bx[q + 8]; if (u < cx0) cx0 = u; if (u > cx1) cx1 = u; if (v < cy0) cy0 = v; if (v > cy1) cy1 = v; if (w < cz0) cz0 = w; if (w > cz1) cz1 = w; }
    D[o] = x0; D[o + 1] = y0; D[o + 2] = z0; D[o + 4] = x1; D[o + 5] = y1; D[o + 6] = z1; D[o + 7] = b - a === 1 ? id[a] + 1 : 0;
    if (b - a > 1) { const dx = cx1 - cx0, dy = cy1 - cy0, dz = cz1 - cz0, ax = dx > dy && dx > dz ? 6 : dy > dz ? 7 : 8, mid = ax === 6 ? (cx0 + cx1)/2 : ax === 7 ? (cy0 + cy1)/2 : (cz0 + cz1)/2; let i = a, j = b - 1; while (i <= j) { if (bx[id[i]*9 + ax] < mid) i++; else { const t = id[i]; id[i] = id[j]; id[j] = t; j--; } } if (i === a || i === b) i = (a + b) >> 1; go(a, i); go(i, b); }
    D[o + 3] = k; };
  go(0, n); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, HD.tP); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, Math.ceil(n*5/1024), gl.RGBA, gl.FLOAT, D, 0); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 5, 1024, Math.ceil(k*2/1024), gl.RGBA, gl.FLOAT, D, RTO); HD.sh.nN = k; HD.sh.tP = HD.tP;
}
/* a meadow: every blade is placed by the graphics chip itself, on the same height field as the land */
const GR_VS = `#version 300 es
precision highp float; precision highp sampler2D; precision highp sampler2DShadow;
uniform sampler2D tN, tH; uniform float T;
//KIND
` + E3_BASE + HD_SHD + `
uniform vec2 R, wx; uniform vec4 gd; uniform vec3 vp, cP, wh; uniform float fpm, wl, seed; out vec3 vc; out float vz, vt;
void main(){
  int nx = int(gd.w), id = gl_InstanceID; vec2 ce = gd.xy + vec2(float(id % nx), float(id/nx)); vec2 h = h2(ce + seed), h3 = h2(ce*1.37 + 7. + seed); vec2 p = (ce + h)*gd.z; float t = float(gl_VertexID >> 1)/3., sd = (gl_VertexID & 1) == 1 ? 1. : -1.; if (gl_VertexID == 6) { t = 1.; sd = 0.; }
  vec3 g = vec3(p.x, base(p), p.y); float w = 1. - cw(p), n1 = textureLod(tN, p*.021, 0.).r, n2 = textureLod(tN, p*.0053 + .3, 0.).g, tall = (.55 + .9*h.x)*mix(.6, 1.35, smoothstep(.3, .7, n1)), kp = 1.;
  if (fpm > .5) { float tr = abs(p.y) + (textureLod(tN, p*.043, 0.).r - .5)*20.; kp = smoothstep(13., 24., tr); tall *= mix(.45, 1., smoothstep(14., 34., tr)); }
  float ht = 4.1*tall*wh.x; float hr = base(p + vec2(2.4, 0.)), hl = base(p - vec2(2.4, 0.)); vec3 v = fpm > .5 ? vec3(-g.z, cP.y - g.y, g.x - cP.x) : vec3(g.x - cP.x, cP.y - g.y, g.z);
  float fd = 1. - smoothstep(wx.x*.72, wx.x, fpm > .5 ? v.z : v.z - 200. + wx.y); if (h3.x > kp*fd || g.y < wl + 3. || abs(hr - g.y) + abs(hl - g.y) > 5. || v.z < 9. || fpm < .5 && v.z < 200.2) { gl_Position = vec4(9., 9., 9., 1.); return; }
  float wind = sin(T*1.5 - p.x*.035 + p.y*.02)*.55 + sin(T*3.3 - p.x*.10 + h.y*2.)*.22 + .35, a = h3.y*6.283, bd = (.25 + .5*h3.x)*ht; vec2 df = vec2(cos(a), sin(a)); vec2 pu = p - vec2(wh.y, wh.z); float pr = exp(-dot(pu, pu)/60.); 
  vec2 bend = df*bd + vec2(1., .25)*wind*ht*.30 + normalize(pu + .01)*pr*4.; float up = ht*(1. - .35*pr)*(1. - .10*dot(bend, bend)/(ht*ht)); vec3 o = vec3(bend.x*t*t, up*t, bend.y*t*t); vec3 cv = fpm > .5 ? vec3(-o.z, -o.y, o.x) : vec3(o.x, -o.y, o.z);
  vec3 q = v + cv; float wd = (.26 + .16*h.y)*wh.x*max(1., v.z/(fpm > .5 ? 95. : 400.))*(1. - t*.82); q.x += sd*wd; vec2 s = q.xy*vp.z/q.z + vp.xy; gl_Position = vec4(s.x/R.x*2. - 1., 1. - s.y/R.y*2., q.z/750. - 1., 1.);
  float sh = smap(v + vec3(0., -2., 0.), .8, h.x); vc = vec3(sh, n1*.55 + h.y*.45, n2); vz = v.z; vt = t; }`;
const GR_FS = `#version 300 es
precision highp float; precision highp sampler2D;
in vec3 vc; in float vz, vt; out vec4 o; uniform vec2 R; uniform sampler2D tD; uniform vec2 px2; uniform vec3 gTop, gHi, key, amb, fogC; uniform float fpm;
void main(){ if (vz > texture(tD, gl_FragCoord.xy*px2).r + 3. + vz*.012) discard; vec3 g = mix(gTop, gHi, vc.y); float l = dot(g, vec3(.3, .59, .11)); g = mix(vec3(l), g, .74)*vec3(1.04, .95, .74); g = mix(g, g*vec3(1.5, 1.18, .62), smoothstep(.55, .8, vc.z)*.5);
  vec3 li = amb*(.30 + .75*vt) + key*vc.x*(.16 + .74*vt)*(.75 + .4*vc.y); vec3 c = g*li*(.34 + .46*vt); c += g*key*vc.x*vt*vt*.20*vec3(1., 1., .42); c += key*vc.x*pow(vt, 4.)*.018; if (fpm > .5) c = mix(c, fogC, 1. - exp(-max(0., vz - 60.)*.0009)); o = vec4(sqrt(c/(1. + c)), 1.); }`;
function g3Grass(com, TH, fp, key, amb, fogC, kd){ // rings of tufts, thinner further away
  if (!HD.crs || HD.gs || HD.el < 2) return; const gl = HD.gl, G = G3, k = 'gr' + kd; let P = HD.P[k]; if (!P) { P = HD.pk[k]; if (!P) { const sh = [[gl.VERTEX_SHADER, GR_VS.replace('//KIND', `const float kind = ${kd}.;`)], [gl.FRAGMENT_SHADER, GR_FS]].map(([t, x]) => { const s = gl.createShader(t); gl.shaderSource(s, x); gl.compileShader(s); return s; }), p = gl.createProgram(); sh.forEach(s => gl.attachShader(p, s)); gl.linkProgram(p); HD.pk[k] = {p, sh, n: 0}; return; } if (!g3Prog(k)) return; }
  const cx = fp ? fp.hx : HD.S.cam + VW/2, q = HD.el > 3 ? 1 : HD.el > 2 ? 1.45 : 2.1, eye = HD.cP[1], hw = VW/2/G.F, hr = HD.S.hero, u = {...com, ...HD.sh, tH: HD.tH, tT: HD.tT, tD: HD.land.d, gxw: [HD.gx[0] + HD.S.cam, HD.gx[1]], crs: fp ? 2 : 1, crw: L.rk ? 66 : 24, stp: HD.stp, lift: 20, voidY: HD.vY, vp: [G.vp[0], G.vp[1], G.F], cP: HD.cP, fpm: fp ? 1 : 0, wl: HD.wl, px2: [1/G.w, 1/G.h], gTop: hdRgb(TH.g.top), gHi: hdRgb(TH.g.hi), key, amb, fogC};
  gl.bindVertexArray(G.ev); const ring = (x0, x1, z0, z1, st, wh, far, sd) => { const a = Math.floor(x0/st), b = Math.ceil(x1/st), c0 = Math.floor(z0/st), d = Math.ceil(z1/st), nx = b - a; hdUse(k, {...u, gd: [a, c0, st, nx], wh: [wh, fp ? -1e4 : hr.x, hr.air ? 1e4 : 206], wx: far, seed: sd}); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 7, Math.min(260000, nx*(d - c0))); };
  if (fp) { ring(cx + 10, cx + 95, -66, 66, .62*q, .80, [95, 0], 0); ring(cx + 60, cx + 230, -150, 150, 1.25*q, .85, [230, 0], 3); ring(cx + 170, cx + 620, -300, 300, 3.1*q, 1.15, [620, 0], 7); }
  else { const w = VW/2*1.03; ring(cx - w, cx + w, 200, 216, .62*q, .60, [1e4, 0], 0); ring(cx - w*1.3, cx + w*1.3, 212, 262, 1.1*q, .66, [1e4, 0], 3); ring(cx - w*2, cx + w*2, 255, 420, 2.4*q, 1.15, [230, 0], 7); }
  gl.bindVertexArray(null);
}
function g3Draw(com, TH, k0, k1, sunC, sunP, sunOn, gx, ext, fp, skin){
  const gl = HD.gl, hq = HD.el > 2, G = G3; if (!G.on) return false; const kS = HD.el > 3 ? 1 : hq ? .9 : .72; g3Size(Math.max(8, HD.w*kS | 0), Math.max(8, HD.hh*kS | 0)); const dark = !!TH.dark, sea = skin === 'sea';
  const mx = (a, b, t) => a.map((q, i) => q*(1 - t) + b[i]*t), kd = e3Kind(L), sun = TH.sun === 'sun', late = HD.S.late || 0; let key = sun ? mx([1.62, 1.5, 1.28], [1.8, 1.15, .7], Math.min(1, late*2.2)) : dark ? [.80, .84, 1.05] : [1.2, 1.2, 1.2], amb = mx(mx(k0, k1, .5), [.55, .6, .7], .45).map(q => q*(dark ? .95 : .80)); if (dark) amb = amb.map((q, i) => Math.max(q, [.24, .23, .33][i])); if (kd === 6) key = [1.15, .72, .52]; if (L.rk && L.rk.lit) { key = key.map(q => q*L.rk.lit); amb = amb.map(q => q*(L.rk.lit + .15)); } if (sea) { key = dark ? [.55, .85, .95] : [.95, 1.25, 1.25]; amb = dark ? [.22, .38, .48] : [.34, .56, .64]; }
  gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clearDepth(1);
  gl.bindFramebuffer(gl.FRAMEBUFFER, G.mf); gl.viewport(0, 0, G.w, G.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  const fogC = mx(k1, k0, .15), u = {R: [VW, VH], T: com.T, cam: com.cam, vp: [G.vp[0], G.vp[1], G.F], L: HD.sh.sL, ...HD.sh, k0, k1, key, amb, gnd: hdRgb(skin === 'snow' ? '#eef4ff' : TH.g.top), fogC, hero: fp ? [VW/2, VH] : [HD.S.hero.x - HD.S.cam, Y(HD.S.hero.y + 16)], gx, dark: dark ? 1 : 0, sea: sea ? 1 : 0, fpm: fp ? 1 : 0, ext, crs: HD.crs && !(fp && fp.spin) ? 1 : 0, leaf: 0, tN: HD.tN, tK: HD.land.t, tD: HD.land.d, tG: HD.gi.t, tT: HD.tT};
  hdUse('g3', u); g3All();
  if (G.leaf && (G.n[0] || G.n[1])) { hdUse('g3', {...u, leaf: 1}); G.leaf.forEach((m, i) => { if (G.n[i]) { gl.bindVertexArray(m.va); gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, G.n[i]); } }); gl.bindVertexArray(null); }
  if (!(fp && fp.spin)) g3Grass(com, TH, fp, key, amb, fogC, kd);
  gl.disable(gl.DEPTH_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, G.mf); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, G.rf); gl.blitFramebuffer(0, 0, G.w, G.h, 0, 0, G.w, G.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(0, 0, 0, 1);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.t); gl.generateMipmap(gl.TEXTURE_2D); return true;
}
/* the models themselves */
function g3Stick(g, P, bs, look, o){ // the hero: round limbs, hands, shoes and a head
  const t = o.t, v = look.colorV || '', col = bs.col, met = v === 'gold' || v === 'silver' || v === 'w_plat' || v === 'a_legend' || v.startsWith('champ:') && v !== 'champ:rainbow', mat = met ? 1 : v === 'ice' || v === 'frost' || v === 'w_diamond' ? 6 : v === 'lava' ? 11 : v === 'neon' ? 7 : 0, op = {ro: met ? .2 : .36, em: v === 'neon' ? .55 : v === 'shadow' ? .5 : bs.glow && !met ? .10 : 0, s: .2};
  const mv = ['run', 'walk', 'hurry'].includes(o.mode), z = [-1.9, 1.9], sh = shade(col), far = sh && sh[0] === '#' ? mix(col, sh, .5) : col, L3 = (a, b, c0, za, r, cl) => { g.cap(a[0], a[1], za*.45, b[0], b[1], za, r, r*.94, cl, mat, op); g.cap(b[0], b[1], za, c0[0], c0[1], za*1.15, r*.94, r*.84, cl, mat, op); };
  const tw = mv ? Math.sin(o.ph || 0)*.5 : 0;
  L3(P.hip, P.legs[1][0], P.legs[1][1], z[1], 1.62, far); L3(P.neck, P.arms[1][0], P.arms[1][1], z[1] + .9 + tw, 1.32, far);
  g.cap(P.hip[0], P.hip[1], 0, P.neck[0], P.neck[1], 0, 1.95, 2.0, col, mat, op);
  g.cap(P.neck[0], P.neck[1] + .6, -2.0, P.neck[0], P.neck[1] + .6, 2.0, 1.4, 1.4, col, mat, op);
  L3(P.hip, P.legs[0][0], P.legs[0][1], z[0], 1.62, col); L3(P.neck, P.arms[0][0], P.arms[0][1], z[0] - .9 + tw, 1.32, col);
  for (const [l, zz, cl] of [[P.legs[0], z[0], col], [P.legs[1], z[1], far]]) { const a = Math.atan2(l[1][1] - l[0][1], l[1][0] - l[0][0]) - Math.PI/2; g.ell(l[1][0] + Math.cos(a)*.8, l[1][1] + Math.sin(a)*.8 - .1, zz*1.15, 2.15, 1.35, 1.5, a, cl, mat, op); }
  for (const [m, zz, cl] of [[P.arms[0], z[0] - .9 + tw, col], [P.arms[1], z[1] + .9 + tw, far]]) g.ball(m[1][0], m[1][1], zz*1.15, 1.5, cl, mat, op);
  const ux = P.head[0] - P.neck[0], uy = P.head[1] - P.neck[1]; g.cap(P.neck[0], P.neck[1], 0, P.neck[0] + ux*.6, P.neck[1] + uy*.6, 0, 1.3, 1.3, col, mat, op); g.ball(P.head[0], P.head[1], 0, 5, col, mat, op);
}
function g3Star4(g, x, y, z, r, col){ g.star(x, y, z - .5, z + .5, r, col, 1, {ro: .22}); }
function g3Coin(g, x, y, sc, a){ g.yaw(a, x); const e = L.TH.dark ? .42 : .14; g.disc(x, y, 0, 5.6*sc, .95*sc, '#ffbe1e', 1, {ro: .2, b: .42*sc, em: e}); g.disc(x, y, 0, 4.3*sc, 1.02*sc, '#f0a010', 1, {ro: .34, b: .1, em: e*.7}); g.star(x, y, -1.45*sc, 1.45*sc, 3.1*sc, '#ffd84a', 1, {ro: .16, em: e*1.5}); g.yaw(0); }
function g3Block(g, b, x, y, used){ // x, y: the block's upper left corner
  const X = x + 8, Y1 = y + 8, zc = 8;
  if (b.fire) { g.box(X, Y1, zc, 7.9, 7.9, 7.9, 1.2, 0, '#8a8fa3', 1, {ro: .42}); g.box(X, Y1, -.1, 5.4, 5.4, .5, .4, 0, '#5a5f72', 1, {ro: .5}); for (const [a, e] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) g.ball(X + a, Y1 + e, .1, 1, '#c9ced8', 1, {ro: .25}); return; }
  if (b.q) { if (used) { g.box(X, Y1, zc, 7.9, 7.9, 7.9, 1.6, 0, '#a87448', 5, {s: hash(b.x)}); for (const [a, e] of [[-5.6, -5.6], [5.6, -5.6], [-5.6, 5.6], [5.6, 5.6]]) g.ball(X + a, Y1 + e, .2, 1, '#6b4526', 1, {ro: .5}); }
    else { g.box(X, Y1, zc, 7.9, 7.9, 7.9, 1.5, 0, '#ffb41e', 1, {ro: .28}); g.box(X, Y1, .1, 6.2, 6.2, .5, .4, 0, '#ffc93c', 0, {ro: .25, em: .12}); g.star(X, Y1 + .3, -1.3, .4, 5, '#fff6d0', 0, {ro: .2, em: .35 + .2*Math.sin(now*.005 + b.x)}); for (const [a, e] of [[-6.9, -6.9], [6.9, -6.9], [-6.9, 6.9], [6.9, 6.9]]) g.ball(X + a, Y1 + e, .5, .8, '#fff0b0', 1, {ro: .2}); }
    return; }
  g.box(X, Y1, zc, 7.95, 7.95, 7.95, .5, 0, '#d8683a', 4, {s: hash(b.x*3.1)});
}
const g3Eyes = (g, x, y, z, gap, r, shut, col) => { g.eye(x - gap/2, y, z, r, shut, col); g.eye(x + gap/2, y, z, r, shut, col); };
function g3Feet(g, col, ph, walk, w = 3.5){ const f = walk ? Math.sin(ph)*1.6 : 0, u = walk ? Math.max(0, Math.cos(ph))*1.2 : 0, u2 = walk ? Math.max(0, -Math.cos(ph))*1.2 : 0; g.ell(-w + f, -.8 - u, -2.2, 2.4, 1.4, 2.9, 0, col, 0, {ro: .4}); g.ell(w - f, -.8 - u2, .8, 2.4, 1.4, 2.9, 0, col, 0, {ro: .4}); }
function g3Foe(g, type, mode, ph, pal, t){ // feet at y = 0 (fliers hover around 0); looks towards you and a little to the left
  const shut = mode === 'sleep' || mode === 'flat', walk = mode === 'walk', W = mode !== 'flat' && !shut ? Math.sin(t*.03 + ph) : -.4; g.yaw(G3.fp ? 0 : .5);
  switch (type) {
    case 'blob': { g3Feet(g, pal[2], ph, walk, 4); g.ell(0, -5, 0, 8, 5.4, 6.8, 0, pal[0], 12, {ro: .16}); g.ell(0, -3, -.9, 5.4, 3, 6.4, 0, pal[1], 12, {ro: .3}); g3Eyes(g, -.4, -5.6, -6.2, 5, 1.15, shut); g.ell(0, -3.4, -6.7, 1.1, shut ? .3 : .6, .5, 0, '#7a1f2e', 0);
      const sw = Math.sin(ph*.5)*1.2; g.cap(-5.4, -9, 0, 5.4, -9, 0, 1.5, 1.5, '#fbfbff', 10); g.cap(-4.6, -9, -3.4, 4.6, -9, -3.4, 1.5, 1.5, '#fbfbff', 10); g.cyl(0, -12, 0, 5.6, 3.2, .52, pal[3], 8); g.cap(.4, -14.6, 0, 6.6, -15.6 + sw*.3, 0, 2.7, 1.5, pal[3], 8); g.cap(6.6, -15.6 + sw*.3, 0, 9.6 + sw, -12.6, 0, 1.5, 1.1, pal[3], 8); g.ball(10 + sw, -11.6, 0, 1.9, '#ffffff', 10); break; }
    case 'shroom': g3Feet(g, '#6e452d', ph, walk); g.cap(0, -2.6, 0, 0, -6, 0, 3.9, 3.3, '#f6e7c8', 8); g3Eyes(g, 0, -4.9, -3.6, 3.2, .85, shut); g.ell(0, -8.4, 0, 8.4, 5, 8.4, 0, '#e23a3a', 0, {ro: .22}); g.ell(0, -7.1, 0, 7.4, 1.5, 7.4, 0, '#fff0d4', 8); for (const [a, e, q] of [[0, .15, 1.9], [-.9, .5, 1.5], [.95, .45, 1.6], [2.4, .5, 1.5], [-2.3, .45, 1.4], [0, 1.25, 1.7]]) { const k = Math.cos(e); g.ell(-Math.sin(a)*k*7.6, -8.4 - Math.sin(e)*4.4, -Math.cos(a)*k*7.6, q, q*.8, q, 0, '#ffffff', 0, {ro: .3}); } break;
    case 'beetle': for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const q = walk ? Math.sin(ph*1.4 + i*2 + s)*1.1 : 0; g.cap(-3.6 + i*3.4, -2.6, s*3.4, -4.4 + i*4 + q, -.4, s*6.6, .62, .45, '#22222b', 0, {ro: .3}); } g.ell(0, -4.6, 0, 7.8, 5.6, 6.6, 0, '#2f9a70', 1, {ro: .22}); g.box(1.2, -8.4, 0, 6.2, 1.9, .16, .15, -.02, '#123f2d', 0); g.ell(-7.2, -3.4, 0, 3, 2.7, 3.3, 0, '#25252f', 0, {ro: .25}); g.eye(-9.2, -4.2, -1.7, .8, shut, '#fff27a'); g.eye(-9.2, -4.2, 1.7, .8, shut, '#fff27a'); g.cap(-8.6, -5.6, -1, -11, -8.6, -2, .3, .2, '#25252f', 0).cap(-8.6, -5.6, 1, -11, -8.6, 2, .3, .2, '#25252f', 0); break;
    case 'crab': { const cl = walk ? Math.sin(ph*1.4)*.4 : 0; for (const s of [-1, 1]) for (let i = 0; i < 3; i++) { const q = walk ? Math.sin(ph*1.6 + i*2.1)*.8 : 0; g.cap(s*4, -3.4, -1.5 + i*2, s*(7.4 + i*.5), -4.4 + q*.4, -2 + i*2.6, .7, .6, '#d8432e', 0, {ro: .3}); g.cap(s*(7.4 + i*.5), -4.4 + q*.4, -2 + i*2.6, s*(8.6 + i*.6) + q, -.3, -2.4 + i*3, .6, .3, '#d8432e', 0, {ro: .3}); }
      g.ell(0, -4.8, 0, 6.6, 3.9, 4.8, 0, '#ff5f48', 0, {ro: .2}); g.ell(0, -3.2, -1, 5, 2.2, 4.2, 0, '#ffc0a8', 0); for (const s of [-1, 1]) { g.cap(s*5, -6, -2.5, s*7.4, -8, -3.6, 1, .9, '#ff5f48', 0); g.ell(s*8, -10.4, -4, 2.3, 3, 1.6, s*(.35 + cl), '#ff5f48', 0, {ro: .2}); g.ell(s*8.9, -11.9, -4.4, .8, 1.7, 1, s*(.9 + cl*2), '#ffd0c0', 0); g.cap(s*1.7, -8, -2, s*1.9, -10.6, -2.4, .42, .42, '#ff5f48', 0); g.ball(s*1.9, -11.2, -2.6, 1.25, '#ffffff', 0, {ro: .15}); if (!shut) g.ball(s*1.9 - .1, -11.3, -3.5, .62, '#15121c', 0, {ro: .1}); } break; }
    case 'snowball': g.ball(0, -4.7, 0, 5, '#fbfdff', 10).ball(0, -11.6, 0, 3.8, '#fbfdff', 10); g3Eyes(g, -.3, -12.4, -3.6, 2.6, .6, shut); g.cap(-.2, -11.3, -3.4, -.9, -11, -7.2, .75, .15, '#ff7a1a', 0); for (let i = 0; i < 3; i++) g.ball(0, -3.2 - i*2, -4.95 + Math.abs(i - 1)*.4, .55, '#22202c', 0); g.cyl(0, -8.4, 0, 3.6, .9, 1, '#e8202a', 8, {b: .7}); g.cap(-1.4, -8, -3.2, -2, -4.6, -4.6, .8, .7, '#e8202a', 8); g.cyl(0, -14.6, 0, 4.2, .35, 1, '#24222e', 8); g.cyl(0, -16.6, 0, 2.9, 1.9, 1.05, '#24222e', 8); g.cyl(0, -15.3, 0, 3, .5, 1, '#e8202a', 8); g.cap(-4.4, -6, 0, -8.4, -8.6 + W*.6, -1, .35, .25, '#6b4526', 3).cap(4.4, -6, 0, 8.4, -8.6 - W*.6, -1, .35, .25, '#6b4526', 3); break;
    case 'bat': for (const s of [-1, 1]) { const a = W*.75; g.poly([[1.5, -2.4], [6, -4.6], [12, -3.6], [10.4, .4], [8.4, -.8], [6.6, 1.8], [4.6, .4], [2, 2]], -.25, .25, .15, '#5a3f86', 8, {f: {o: [0, -.6, .8], u: [s*Math.cos(a), -Math.sin(a), 0], v: [0, 1, 0], n: [0, 0, 1]}}); g.cap(s*1.4, -2.2, .8, s*Math.cos(a)*11.6, -4.2 - Math.sin(a)*11.6, .8, .5, .25, '#3a2560', 0); } g.ell(0, -.6, 0, 4.2, 4.3, 3.8, 0, '#5e4484', 8); for (const s of [-1, 1]) g.cap(s*2, -4, 0, s*2.9, -7.6, -.2, 1.25, .2, '#5e4484', 8); g3Eyes(g, 0, -1.3, -3.4, 3.2, .95, shut, '#ffcf2e'); if (!shut) { g.ball(-1.6, -1.3, -4.2, .42, '#1a1024', 0).ball(1.6, -1.3, -4.2, .42, '#1a1024', 0); } for (const s of [-1, 1]) g.cap(s*.7, 1, -3.3, s*.7, 2.2, -3.4, .34, .1, '#ffffff', 0); break;
    case 'magma': g3Feet(g, '#241a1a', ph, walk); g.ell(0, -4.8, 0, 7.6, 5.4, 6.6, 0, '#4a3632', 11); for (let i = 0; i < 5; i++) { const a = i*1.257, h = 3 + Math.sin(t*.02 + i*2 + ph)*1.2; g.cap(Math.sin(a)*2, -9.2, Math.cos(a)*2, Math.sin(a)*1, -10.4 - h, Math.cos(a), 1.7, .2, i % 2 ? '#ff7a1a' : '#ffb020', 7, {em: 1.8}); } g3Eyes(g, 0, -5.2, -6.1, 4, 1.05, shut, '#ffe14a'); break;
    case 'cloudy': for (const [a, b, z, r] of [[-4, 0, 0, 3.6], [4, 0, 0, 3.6], [0, -2.8, .4, 4.8], [-2, 1.2, -1.6, 3], [2.4, 1.1, -1.4, 3], [0, .4, 2.4, 3.6]]) g.ball(a, b, z, r, '#ffffff', 10); g3Eyes(g, 0, -2, -4.5, 3.4, .75, shut); g.ell(-3.4, -.3, -4.2, 1, .6, .4, 0, '#ff9ab8', 0).ell(3.4, -.3, -4.2, 1, .6, .4, 0, '#ff9ab8', 0); if (!shut) { const d = (t*.002 + ph) % 1; g.ell(1, 4 + d*6, 0, .8, 1.3, .8, 0, '#6fc0ff', 6); } break;
    case 'robot': { const wr = walk ? ph : 0; for (const z of [-3.6, 3.6]) { g.cap(-3.4, -1.9, z, 3.4, -1.9, z, 1.9, 1.9, '#2e323f', 0, {ro: .6}); for (const x of [-3.4, 0, 3.4]) g.disc(x, -1.9, z*1.32, 1.2, .5, '#aab2c4', 1, {rot: wr}); } g.box(0, -7, 0, 5.6, 4.6, 4.4, 1.3, 0, '#c3cedb', 1, {ro: .3}); g.box(0, -7.9, -4.4, 4.4, 1.9, .6, .5, 0, '#14141c', 0, {ro: .1}); const e = shut ? 0 : Math.sin(t*.004)*1.3; for (const s of [-1.7, 1.7]) g.box(s + e*.6, -7.9, -5, 1.1, .8, .25, .2, 0, shut ? '#553333' : '#ff4444', 7, {em: shut ? 0 : 1.6}); g.box(0, -4.4, -4.4, 2.6, .5, .3, .2, 0, '#6e7a8c', 1); g.cyl(0, -12.8, 0, .4, 1.6, 1, '#6e7a8c', 1).ball(0, -14.8, 0, 1.15, '#ffd23f', 7, {em: 1 + Math.sin(t*.01)*.6}); for (const s of [-1, 1]) g.cap(s*5.8, -8, 0, s*7.6, -5, -1 + Math.sin(ph)*s, .8, 1, '#8b96a8', 1); break; }
    case 'mummy': g3Feet(g, '#cdbb96', ph, walk); g.cap(0, -4.6, 0, 0, -7, 0, 5.2, 4.8, '#efe3c8', 8); for (let i = 0; i < 4; i++) { const yy = -2.6 - i*2.4, br = yy < -7 ? Math.sqrt(23 - (yy + 7)**2) + .3 : yy > -4.6 ? Math.sqrt(27 - (yy + 4.6)**2) + .3 : 5.3; g.put(1, 0, yy, 0, [.99, .12*(i % 2 ? 1 : -1), 0], [-.12*(i % 2 ? 1 : -1), .99, 0], [0, 0, 1], [.35, .35, .35], [br - .35, .4, br - .35], 1, i % 2 ? '#d8c8a2' : '#fff6e0', 8, {s: i*.2}); } g.box(0, -8, -4.5, 3.4, 1.2, .7, .6, 0, '#1a1620', 0); g3Eyes(g, 0, -8, -5.2, 3.2, .7, shut, '#ffd23f'); g.cap(-5, -5, -1, -9.6, -5.6 + W*.5, -3, 1.2, 1.1, '#efe3c8', 8).cap(5, -5, -1, 3.6, -5.4, -8, 1.2, 1.1, '#efe3c8', 8); g.cap(-9.6, -5.4, -3, -11, -1.6 + W, -3, .5, .35, '#fff6e0', 8); break;
    case 'alien': g3Feet(g, '#2fa83f', ph, walk, 3); g.ell(0, -3.4, 0, 3.8, 3.2, 3.4, 0, '#62e070', 12); g.ell(0, -7.2, 0, 6, 4.7, 5, 0, '#7dff8a', 12); for (const s of [-1, 1]) { g.ell(s*2.4, -7, -4.4, 1.5, shut ? .35 : 2.2, .8, s*.4, '#0d0d14', 0, {ro: .06}); if (!shut) g.ball(s*2.4 - .5, -8, -5, .4, '#ffffff', 7, {em: 1.3}); g.cap(s*2, -11.2, 0, s*3.6, -14.4 + W*.3, 0, .35, .3, '#3fbf4f', 0).ball(s*3.6, -15 + W*.3, 0, 1.15, '#c56bff', 7, {em: 1.1}); } break;
    case 'ufo': g.ell(0, -5, 0, 2.9, 3, 2.7, 0, '#7dff8a', 12); g3Eyes(g, 0, -5.7, -2.5, 2.1, .7, shut); g.ell(0, -2.4, 0, 4.4, 2.2, 4.4, 0, '#c8f4ff', 6, {ro: .06}); g.ell(0, -1.2, 0, 8.2, 2, 8.2, 0, '#b4bccf', 1, {ro: .2}); g.ell(0, .2, 0, 4.4, 1.5, 4.4, 0, '#7f88a0', 1, {ro: .35}); for (let i = 0; i < 8; i++) { const a = i*.785 + t*.001; g.ball(Math.sin(a)*7, -1, Math.cos(a)*7, .75, shut ? '#777777' : (Math.floor(t/200) + i) % 2 ? '#ffd23f' : '#ff5252', 7, {em: shut ? 0 : 1.6}); } break;
    case 'knight': g3Feet(g, '#5a6076', ph, walk, 2.8); g.cap(0, -3.6, 0, 0, -5, 0, 4.4, 4.2, '#8f98ae', 1, {ro: .28}); g.cyl(0, -9.6, 0, 4.7, 3, .86, '#aeb7cb', 1, {ro: .24, b: 1.2}); g.box(0, -9.6, -4, 3.6, .8, 1, .3, 0, '#101018', 0); g3Eyes(g, 0, -9.6, -4.9, 3.2, .6, shut, '#ff4a4a'); g.box(0, -7.8, -4.4, .4, 1.6, .5, .2, 0, '#d9dfec', 1); g.ell(0, -12.6, 0, 4, 1.6, 4, 0, '#aeb7cb', 1, {ro: .24}); for (let i = 0; i < 4; i++) g.ell(1.6 + i*1.7, -14.8 + i*i*.45 + W*.3*i*.4, 0, 2.2 - i*.3, 1.7 - i*.2, 1.3, .4 + i*.25, '#d42a42', 8); g.cap(-4.6, -5.6, -1.5, -8, -4.4, -3, 1.2, 1.1, '#8f98ae', 1); g.poly([[-9, -3.4], [-9, -13], [-8.3, -14.6], [-7.6, -13], [-7.6, -3.4]], -3.4, -2.8, .2, '#eef3fb', 1, {ro: .12}); g.box(-8.3, -3.4, -3.1, 2.2, .5, .7, .3, 0, '#d8a92a', 1); g.cyl(5, -5.4, -2.6, 3.4, .5, 1, '#c0263a', 0); break;
    case 'ghost': g.ell(0, -2, 0, 5.1, 5, 4.8, 0, '#f4f7ff', 12, {em: .22}); g.cyl(0, .8, 0, 5.1, 2.6, .98, '#f4f7ff', 12, {em: .22}); for (let i = 0; i < 7; i++) { const a = i*.8976; g.ell(Math.sin(a)*3.7, 3.4 + Math.sin(t*.01 + i*2)*.7, Math.cos(a)*3.5, 1.7, 2, 1.7, 0, '#e4ebff', 12, {em: .22}); } g3Eyes(g, 0, -2.6, -4.7, 3.4, 1.05, shut); if (!shut) g.ell(0, .5, -4.9, .95, 1.4, .5, 0, '#2b2340', 0); for (const s of [-1, 1]) g.cap(s*4.6, -.6, -1, s*7.4, -2.4 + W*s*.6, -2.6, 1.3, .8, '#f4f7ff', 12, {em: .22}); break;
    case 'bird': g.ell(0, -1, 0, 4.3, 4.1, 4, 0, '#ff9fc8', 8); g.ell(-.4, .5, -1, 3.4, 2.6, 3.3, 0, '#fff0f5', 8); for (const s of [-1, 1]) g.poly([[0, 0], [2.5, -1.6], [6.4, -1.8], [7.4, .4], [4, 1.8], [.5, 1.6]], -.35, .35, .25, '#ff7fb0', 8, {f: {o: [1.2, -1.6, s*3], u: [.35, -Math.sin(W*.9), s*Math.cos(W*.9)], v: [1, 0, 0], n: [0, 1, 0]}}); g.cap(-2.8, -1, -2.6, -4.6, -.6, -4.6, 1.1, .15, '#ff9f1a', 0); g3Eyes(g, -.7, -2.2, -3.6, 3.4, .75, shut); g.cap(0, -4.8, 0, 1.4, -7, .4, .7, .2, '#ff5fa2', 8).cap(0, -4.8, 0, -.6, -6.6, .2, .6, .2, '#ff5fa2', 8); for (const s of [-1, 1]) g.cap(s*1.2, 2.6, 0, s*1.4, 4.4, -.6, .35, .3, '#ff9f1a', 0); break;
    default: return false;
  }
  g.yaw(0); return true;
}
/* trees, rocks and the other things standing around */
function g3Tree(g, x, y, z, h, w, cols, n, sway, sd){ const tk = Math.max(1.1, w*.13); g.cyl(x, y - h*.36, z, tk*1.35, h*.4, .62, '#7a5130', 3, {s: sd}); for (let i = 0; i < 4; i++) { const a = i*1.57 + sd*6; g.cap(x + Math.cos(a)*tk*.6, y - tk, z + Math.sin(a)*tk*.6, x + Math.cos(a)*tk*2.1, y + .2, z + Math.sin(a)*tk*2.1, tk*.6, tk*.2, '#6e472a', 3, {s: sd + i*.1}); }
  for (const s of [-1, 1]) g.cap(x, y - h*.55, z, x + s*w*.36, y - h*.76, z + s*w*.12, tk*.62, tk*.36, '#7a5130', 3, {s: sd});
  for (let i = 0; i < n; i++) { const q = i/(n - 1), a = i*2.4 + sd*6.28, rr1 = i === 0 ? 0 : w*(.30 + .26*Math.sin(q*3.14)), yy = y - h*(.70 + .32*q), r = w*(.50 - .20*q)*(.85 + .3*hash(sd*97 + i)), sx = sway*(.4 + q); g.ell(x + Math.cos(a)*rr1 + sx, yy, z + Math.sin(a)*rr1*.8, r*1.05, r*.86, r, 0, cols[i % cols.length], 2, {s: sd + i*.13}); } }
function g3Deco(g, d, x, y){ // returns false when there is no model for it
  const h = hash(d.x*1.7), h2 = hash(d.x*.77 + 3), z = G3.fp ? 0 : d.k === 'T' ? 29 + h*9 : d.k === 't' || d.k === 'p' || d.k === 'st' ? 19 + h*14 : 9 + h*20, sway = Math.sin(now*.0011 + d.x)*.5, big = .88 + h2*.45, dirt = L.TH.g.dirt;
  switch (d.k) {
    case 't': g3Tree(g, x, y, z, 27*big, 17*big, h > .75 ? ['#3f9a3a', '#57b545', '#6cc24e'] : h > .5 ? ['#4aa83a', '#7cc244', '#94cf52'] : ['#2f9147', '#3fae4f', '#5fcf63'], 8, sway, h); break;
    case 'T': g3Tree(g, x, y, z, 44*big, 27*big, h > .6 ? ['#236e34', '#2f8a3f', '#4cb84a'] : ['#1f6a42', '#2a8250', '#46a65a'], 12, sway*1.4, h); break;
    case 'b': for (const [a, b, q, r] of [[-5, -3, 0, 4.6], [5, -3, 1, 4.6], [0, -5.6, 1, 5.6], [-1.5, -2.6, -3.4, 3.8], [3, -2.4, -2.8, 3.2]]) g.ell(x + a, y + b, z + q, r, r*.85, r, 0, h > .5 ? '#3fae4f' : '#4fae3a', 2, {s: h + a*.07}); if (h2 > .5) for (let i = 0; i < 5; i++) g.ball(x - 6 + i*3, y - 5 - Math.sin(i*2.2)*2.6, z - 4.6, .75, h > .5 ? '#ff5a6e' : '#ffd23f', 0, {ro: .15}); break;
    case 'f': { const col = ['#ff5a80', '#ffc928', '#ffffff', '#ff8f3a'][Math.floor(hash(d.x)*4)], zz = G3.fp ? 0 : -1 + h*3; g.cap(x, y, zz, x + sway*.6, y - 5.6, zz, .38, .3, '#3f9e3c', 0); g.ell(x + 1.5, y - 2, zz, 1.6, .4, .8, -.5, '#4cb648', 0).ell(x - 1.4, y - 2.8, zz, 1.4, .4, .8, .5, '#4cb648', 0); const X = x + sway*.6; for (let i = 0; i < 6; i++) { const a = i*1.047; g.ell(X + Math.cos(a)*1.75, y - 6.6 + Math.sin(a)*1.75, zz - .3, 1.35, .95, .5, a, col, 8); } g.ell(X, y - 6.6, zz - .8, 1.15, 1.15, .7, 0, '#ffae14', 8); break; }
    case 'g': { const zz = G3.fp ? 0 : -1 + h*2; for (let i = 0; i < 8; i++) { const q = i/7 - .5, b = q*5 + sway*1.6; g.cap(x + q*4.6, y + .3, zz + (i % 3 - 1), x + q*4.6 + b*.7, y - 4.4 - hash(d.x + i)*2.6, zz + (i % 3 - 1), .46, .1, i % 2 ? L.TH.g.lip : L.TH.g.top, 14, {s: i*.1}); } break; }
    case 'm': { const s = .9 + h*.5; g.cap(x, y - .5, z*.5, x, y - 5*s, z*.5, 1.7*s, 1.35*s, '#f6ead0', 8); g.ell(x, y - 5.6*s, z*.5, 5.4*s, 3.6*s, 5.4*s, 0, h2 > .5 ? '#e23a3a' : '#9a5ad8', 0, {ro: .25}); g.ell(x, y - 4.7*s, z*.5, 4.6*s, 1, 4.6*s, 0, '#ffeed0', 8); for (let i = 0; i < 6; i++) { const a = i*1.05 + h*6, e = .35 + (i % 2)*.45; g.ball(x - Math.sin(a)*Math.cos(e)*5.2*s, y - 5.6*s - Math.sin(e)*3.4*s, z*.5 - Math.cos(a)*Math.cos(e)*5.2*s, .95*s, '#ffffff', 0); } break; }
    case 'fe': for (let i = 0; i < 3; i++) g.box(x - 8.5 + i*8, y - 5.2, z*.4, 1.5, 5.4, .8, .4, 0, '#f0dcb8', 5, {s: h + i*.2}); g.box(x, y - 7.2, z*.4 - 1.1, 10.5, .95, .5, .3, 0, '#f0dcb8', 5, {s: h}); g.box(x, y - 3.2, z*.4 - 1.1, 10.5, .95, .5, .3, 0, '#e4cda2', 5, {s: h2}); break;
    case 'r': { const cl = mix(dirt, '#6a6f7c', .55); g.ell(x, y - 2.2, z*.6, 5.4*big, 3.9*big, 4.6*big, .12, cl, 9, {s: h}); g.ell(x + 5*big, y - 1.2, z*.6 - 2, 2.6, 2, 2.4, -.2, cl, 9, {s: h2}); g.ell(x - 5, y - .7, z*.6 - 1, 1.6, 1.3, 1.6, 0, cl, 9, {s: h + .4}); break; }
    case 'k': { const cl = '#3f9444'; g.cap(x, y, z*.6, x, y - 17*big, z*.6, 2.9, 2.6, cl, 13, {s: h}); g.cap(x, y - 7.5, z*.6, x - 6.6, y - 8, z*.6, 1.7, 1.7, cl, 13).cap(x - 6.6, y - 8, z*.6, x - 6.8, y - 13.6, z*.6, 1.7, 1.5, cl, 13); g.cap(x, y - 9.6, z*.6, x + 6.2, y - 10, z*.6, 1.6, 1.6, cl, 13).cap(x + 6.2, y - 10, z*.6, x + 6.4, y - 15.6, z*.6, 1.6, 1.4, cl, 13); for (let i = 0; i < 5; i++) { const a = i*1.257; g.ell(x + Math.cos(a)*1.2, y - 17*big - 2.8, z*.6 + Math.sin(a)*1.2, 1, .8, 1, 0, '#ff5a86', 8); } break; }
    case 'bone': g.cap(x - 4, y - 1.4, 3, x + 4, y - 1.4, 5, .8, .8, '#fff6e6', 0); for (const [a, q] of [[-4.4, 3], [4.4, 5]]) g.ball(x + a, y - 2.1, q - .7, 1.15, '#fff6e6', 0).ball(x + a, y - 1.1, q + .9, 1.15, '#fff6e6', 0); break;
    case 'p': { const s = big, lx = 5 + h*4; let px0 = x, py0 = y; for (let i = 1; i <= 7; i++) { const u = i/7, X = x + lx*Math.sin(u*1.9)*.8 + sway*u*1.5, Y1 = y - 32*s*u; g.cap(px0, py0, z, X, Y1, z, 2.1 - u*.85, 2.25 - u*.85, i % 2 ? '#9a7044' : '#83592f', 3, {s: h + i*.1}); px0 = X; py0 = Y1; } for (let i = 0; i < 9; i++) { const a = i*.698 + h*6, k = Math.cos(a), q = Math.sin(a), dr = Math.sin(now*.0013 + i + d.x)*.8; let ax = px0, ay = py0 - 1, az = z; for (let j = 1; j <= 4; j++) { const u = j/4, r = 15.5*s*u, bx = px0 + k*r, by = py0 - 1 - Math.sin(u*2.1)*5.4 + u*u*8.6 + dr*u, bz = z + q*r*.85; const mx = (ax + bx)/2, my = (ay + by)/2, mz = (az + bz)/2, l = Math.hypot(bx - ax, by - ay, bz - az) || 1, D = [(bx - ax)/l, (by - ay)/l, (bz - az)/l], W1 = [-q, 0, k]; const N1 = [D[1]*W1[2] - D[2]*W1[1], D[2]*W1[0] - D[0]*W1[2], D[0]*W1[1] - D[1]*W1[0]]; g.put(0, mx, my, mz, D, N1, W1, [l*.72, .34, 2.7*(1 - u*.55)], [0, 0, 0], 1, i % 2 ? '#2f9a48' : '#48b552', 13, {s: h + i*.1}); ax = bx; ay = by; az = bz; } } for (let i = 0; i < 3; i++) g.ball(px0 + Math.cos(i*2.1)*2.1, py0 + 1.6, z + Math.sin(i*2.1)*2 - 1, 1.75, '#6e4524', 3); break; }
    case 'sh': { const cl = h > .5 ? '#ffb3a8' : '#ffe0c0'; for (let i = -3; i <= 3; i++) g.cap(x, y - .4, 2 + h*4, x + i*1.15, y - 3.9 + Math.abs(i)*.35, 3 + h*4, .4, .72, cl, 0, {ro: .3}); break; }
    case 'st': { const s = big; g.cyl(x, y - 4, z, 1.9, 4, .8, '#6e452d', 3, {s: h}); for (let i = 0; i < 4; i++) { const r = (11.5 - i*2.5)*s, yy = y - (8.5 + i*6)*s; g.cyl(x + sway*i*.25, yy, z, r, 4.7*s, .16, '#2f6f56', 16, {s: h + i*.2, b: .5}); g.cyl(x + sway*i*.25, yy - 2*s, z, r*.72, 3*s, .12, '#f8fbff', 10, {s: h + i*.3, b: .7}); } g.ball(x + sway, y - 31.5*s, z, 1.2, '#ffffff', 10); break; }
    case 'sm': g.ball(x, y - 5, z*.6, 5.3, '#fbfdff', 10).ball(x, y - 12.6, z*.6, 3.9, '#fbfdff', 10); g3Eyes(g, x, y - 13.4, z*.6 - 3.7, 2.5, .55, false); g.cap(x, y - 12.4, z*.6 - 3.4, x - .6, y - 12, z*.6 - 7.4, .7, .15, '#ff7a1a', 0); g.cyl(x, y - 9.4, z*.6, 3.7, .8, 1, h > .5 ? '#e8202a' : '#2f7dff', 8, {b: .7}); g.cap(x - 4.6, y - 6.4, z*.6, x - 9.4, y - 10.4, z*.6 - 1, .4, .25, '#6b4526', 3).cap(x + 4.6, y - 6.4, z*.6, x + 9.4, y - 9.6, z*.6 - 1, .4, .25, '#6b4526', 3); g.cyl(x, y - 16, z*.6, 3.3, 1.9, .85, '#3a4a7a', 8); break;
    case 'cr2': case 'cr': { const cl = d.k === 'cr' ? ['#a48cff', '#c9b4ff', '#7ad8ff'] : ['#9fdcff', '#d6f2ff', '#8ec8ff'], o1 = {k: 1, em: .28, b: .1}; for (const [a, q, hh, r, rot] of [[-1, 0, 9.5, 2.9, -.08], [4.4, -2, 5.6, 2.1, .34], [-5.6, 1, 5.4, 2, -.42], [1.8, 4, 7.4, 2.3, .2], [-2.8, -3, 3.4, 1.5, -.3]]) g.cyl(x + a*big, y - hh*.86*big, z*.7 + q, r*big, hh*big, .12, cl[Math.abs(Math.round(a)) % 3], 6, {...o1, rot, s: h + a*.1}); g.ell(x, y + .4, z*.7, 7, 1.8, 5, 0, mix(dirt, '#4a4666', .5), 9, {s: h}); break; }
    case 'sg': g.cyl(x, y - 7*big, z*.7, 5.2, 7.4*big, .1, mix(dirt, '#5a5478', .5), 16, {s: h}); g.cyl(x + 5.6, y - 3.4, z*.7 - 2, 3, 3.8, .12, mix(dirt, '#5a5478', .5), 16, {s: h2}); break;
    case 'dt': g.cap(x, y, z, x + .8, y - 12, z, 1.7, 1.2, '#33211f', 3).cap(x + .8, y - 12, z, x - .6, y - 21, z, 1.2, .4, '#33211f', 3).cap(x + .4, y - 9, z, x - 6.4, y - 16, z + 2, .9, .3, '#33211f', 3).cap(x + .7, y - 12, z, x + 6.6, y - 20.6, z - 2, .9, .3, '#33211f', 3).cap(x - 4, y - 13.6, z + 1, x - 4.4, y - 19, z + 1, .5, .2, '#33211f', 3); break;
    case 'vent': for (let i = 0; i < 9; i++) { const a = i*.698; g.ell(x + Math.cos(a)*5.2, y - .6, z*.6 + Math.sin(a)*4, 2.1, 1.7, 2, 0, '#3a2a2a', 9, {s: i*.11}); } g.ell(x, y - .2, z*.6, 4.2, .6, 3.2, 0, '#ff6a1a', 7, {em: 1.6}); return 0;
    case 'cf': for (const [a, b, q, r] of [[-5, -3, 0, 4.4], [3, -4.6, 1, 5.6], [9, -2.4, 0, 3.6], [-.6, -2.4, -3, 3.8], [5.4, -2, -3.4, 3.2]]) g.ball(x + a, y + b, z*.5 + q, r, '#ffffff', 10, {s: h}); break;
    case 'crate': g.box(x, y - 6, z*.7, 6, 6, 6, .3, 0, '#c58b4a', 5, {s: h}); for (const s of [-1, 1]) { g.box(x, y - 6 + s*5.2, z*.7 - 6, 6.2, .95, .5, .2, 0, '#9a6a34', 5, {s: h2}); g.box(x + s*5.2, y - 6, z*.7 - 6, .95, 6.2, .55, .2, 0, '#9a6a34', 5, {s: h2}); } g.box(x, y - 6, z*.7 - 6, 6.6, .85, .4, .2, .785, '#9a6a34', 5, {s: h}); if (h > .55) g.box(x + 2, y - 15.6, z*.7 + 1, 3.8, 3.7, 3.8, .3, 0, '#d09a58', 5, {s: h2}); break;
    case 'pipe': g.cyl(x, y - 11, z*.7, 2.6, 11.4, 1, '#8b98a8', 1, {ro: .35}); g.cap(x, y - 22, z*.7, x + 10, y - 22, z*.7, 2.6, 2.6, '#8b98a8', 1, {ro: .35}); for (const yy of [-5, -17]) g.cyl(x, y + yy, z*.7, 3.6, .9, 1, '#66717f', 1, {ro: .4}); g.disc(x, y - 11.5, z*.7 - 3.2, 2, .5, '#d8463a', 1, {ro: .3}); break;
    case 'gear': { const a = now*.001; g.disc(x, y - 9, z*.7, 7, 1.6, '#97a3b3', 1, {ro: .38, rot: a}); for (let i = 0; i < 9; i++) { const q = a + i*.698; g.box(x + Math.cos(q)*7.5, y - 9 + Math.sin(q)*7.5, z*.7, 1.6, 1.25, 1.5, .3, q, '#97a3b3', 1, {ro: .38}); } g.disc(x, y - 9, z*.7 - .8, 4.4, 1.2, '#66717f', 1, {ro: .45}); g.disc(x, y - 9, z*.7 - 1.6, 1.8, 1.4, '#e0a93a', 1, {ro: .25}); break; }
    case 'pl': { const hh = 9 + hash(d.x)*5; g.cyl(x, y - hh - 1.6, z, 3.4, hh, .9, '#eadcbf', 15, {k: 1, s: h}); g.box(x, y - 1, z, 5, 1.4, 5, .4, 0, '#d9c8a4', 15, {s: h}); if (h > .4) { g.box(x, y - hh*2 - 2.4, z, 4.8, 1.2, 4.8, .4, 0, '#eadcbf', 15, {s: h2}); g.cyl(x, y - hh*2 - .9, z, 4, .7, 1.1, '#d9c8a4', 15); } else g.ell(x + 7, y - 1.6, z - 3, 3.6, 2.2, 2.6, .3, '#eadcbf', 9, {s: h}); break; }
    case 'vase': g.ell(x, y - 4.2, z*.5, 3.9, 4.3, 3.9, 0, '#c96b3a', 0, {ro: .3}); g.cyl(x, y - 8.8, z*.5, 1.7, 1.3, 1.25, '#c96b3a', 0, {ro: .3}); g.cyl(x, y - 4.2, z*.5, 4, .55, 1, '#f3d28a', 0, {b: .3}); g.cap(x - 1.9, y - 9, z*.5, x - 4.4, y - 6.4, z*.5, .55, .55, '#a8542c', 0).cap(x + 1.9, y - 9, z*.5, x + 4.4, y - 6.4, z*.5, .55, .55, '#a8542c', 0); break;
    case 'ant': g.cyl(x, y - 9, z*.6, .6, 9, .7, '#c9cbd6', 1); for (const s of [-1, 1]) g.cap(x, y - 6, z*.6, x + s*3.6, y, z*.6 + s*2, .4, .4, '#8a90a4', 1); g.put(0, x + 1.6, y - 12.6, z*.6 - 1, [.86, -.5, 0], [.5, .86, 0], [0, 0, 1], [1.1, 4.8, 4.8], [0, 0, 0], 1, '#dfe4ee', 1, {ro: .25}); g.ball(x, y - 18.8, z*.6, 1.5, '#ff5050', 7, {em: 1 + Math.sin(now*.006)}); break;
    case 'crater': for (let i = 0; i < 12; i++) { const a = i*.5236; g.ell(x + Math.cos(a)*7, y - .3, z*.7 + Math.sin(a)*5, 2.2, 1.3 + hash(d.x + i)*.7, 1.8, 0, mix(L.TH.g.top, '#8a8a99', .4), 9, {s: i*.09}); } break;
    case 'tc': { const f = Math.sin(now*.02 + d.x); g.cyl(x, y - 8, z*.6, .9, 8.4, 1, '#5a4646', 1, {ro: .5}); g.cyl(x, y - 16.6, z*.6, 2, 1.5, 1.6, '#4a3838', 1, {ro: .4}); for (const [a, b, r, cl, em] of [[0, 0, 2.5, '#ff6a14', 1.7], [f*.4, -2.4, 1.9, '#ff8a1e', 2], [f*.7, -4.6 - f*.4, 1.1, '#ffb63a', 2.2], [0, .3, 1.5, '#ffe58a', 2.6]]) g.ell(x + a, y - 19.6 + b, z*.6 - (r === 1.5 ? 1.6 : 0), r, r*1.35, r, 0, cl, 7, {em}); return 0; }
    default: return false;
  }
  return true;
}
/* solid parts of the course */
function g3Obst(g, TH, s, x, top, bot){ // two blocks wide
  const w = 2*T, h = (bot - top)/2, X = x + T, m = (top + bot)/2, z = G3.fp ? 0 : 15, sd = hash(s.col); if (h < 1) return;
  switch (TH.obst) {
    case 'stump': g.cyl(X, m + .4, z, 14.6, h, .95, '#8a5a34', 3, {s: sd, b: .8}); g.cyl(X, top + .9, z, 13.6, 1, 1, '#f0c890', 13, {s: sd, b: .4}); for (const [r, cl] of [[9.6, '#c99a60'], [5.4, '#d8ac72']]) g.cyl(X, top + .75, z, r, 1, 1, cl, 13, {s: sd + r}); for (let i = 0; i < 6; i++) { const a = i*1.047 + sd; g.cap(X + Math.cos(a)*12.6, bot - 4, z + Math.sin(a)*12.6, X + Math.cos(a)*17, bot + .3, z + Math.sin(a)*15.4, 2.6, .9, '#7d5030', 3, {s: sd + i*.1}); } g.ell(X - 9, top + 2.4, z - 10.4, 3.4, 1.6, 2.4, 0, '#6cbf4a', 14); break;
    case 'column': { const cloud = TH.g.style === 'cloud', cl = cloud ? '#fff3cc' : mix(TH.g.dirt, '#ffffff', .4), cp = cloud ? '#ffd66a' : mix(TH.g.dirt, '#ffffff', .6); g.cyl(X, m + 1.4, z, 12.6, h - 2.4, .96, cl, 15, {k: 1, s: sd, b: .4}); g.box(X, top + 2, z, 15.6, 2.1, 14.6, .7, 0, cp, cloud ? 1 : 15, {s: sd, ro: .3}); g.cyl(X, top + 5, z, 13.4, 1.2, 1.1, cp, cloud ? 1 : 15, {ro: .3}); g.cyl(X, bot - 1.4, z, 14.8, 1.6, .95, cp, cloud ? 1 : 15, {ro: .3}); break; }
    default: { const M = {sand: ['#e8c27a', 13], ice: ['#a8dcf8', 6], crystal: ['#9a86f0', 6], rock: ['#6a5450', 9], crate: ['#c58b4a', 5], metal: ['#a6adc2', 1]}[TH.obst] || ['#999999', 9]; const n = Math.max(1, s.k || 1), hh = h/n;
      for (let i = 0; i < n; i++) { const yy = bot - hh*(i*2 + 1), q = {s: sd + i*.3, ro: .32, em: M[1] === 6 ? .06 : 0}; g.box(X, yy, z, w/2 - .15, hh - .1, 14.4, M[1] === 9 ? 3 : 1, 0, M[0], M[1], q);
        if (TH.obst === 'crate') { for (const sg of [-1, 1]) { g.box(X, yy + sg*(hh - 1.4), z - 14.4, 15.8, 1.3, .7, .3, 0, '#94632e', 5, q); g.box(X + sg*14.4, yy, z - 14.4, 1.4, hh, .75, .3, 0, '#94632e', 5, q); } g.box(X, yy, z - 14.4, 16.2, 1.1, .5, .3, .44, '#94632e', 5, q); }
        else if (TH.obst === 'metal') { g.box(X, yy, z - 14.3, 12.6, hh - 2.6, .6, .4, 0, '#7f879e', 1, {ro: .45}); for (const a of [-14, 14]) for (const e of [-1, 1]) g.ball(X + a, yy + e*(hh - 2), z - 14.3, .85, '#dfe4ee', 1, {ro: .2}); }
        else if (TH.obst === 'sand') g.box(X, yy, z - 14.2, 15.2, .35, .5, .2, 0, '#b98a48', 13, q); } } }
}
function g3Plat(g, TH, x, y, w){ // a floating island
  const st = TH.g.style, X = x + w/2, z = 10, sd = hash(Math.round(w) + 7); if (st === 'cloud') { for (let k = 0; k <= w; k += 7) { g.ball(x + k, y + 4.6, 4 + (k % 3)*3, 5.2, '#ffffff', 10, {s: k*.03}); g.ball(x + k + 3, y + 5.2, 13, 4.8, '#f2f6ff', 10); } g.box(X, y + 2.6, z, w/2, 2.2, 10, 2, 0, '#ffffff', 10); return; }
  const met = st === 'metal' || st === 'moon', br = st === 'brick'; g.box(X, y + 2.4, z, w/2 + 1.2, 2.9, 11.4, 1.8, 0, TH.g.top, met ? 1 : st === 'snow' ? 10 : br || st === 'rock' ? 9 : st === 'sand' ? 13 : 14, {s: sd, ro: .4}); g.box(X, y + 6.6, z, w/2 - 1, 3.2, 10, 2, 0, TH.g.dirt, met ? 1 : 9, {s: sd, ro: .5});
  if (met) { g.cyl(X, y + 13, z, 6, 4, .8, '#6e7488', 1); g.ell(X, y + 17.6, z, 3.6, 1.4, 3.6, 0, '#7fe0ff', 7, {em: 1.4}); return; }
  const n = Math.max(3, Math.round(w/11)); for (let i = 0; i < n; i++) { const u = (i + .5)/n, k = Math.sin(u*Math.PI); g.ell(x + w*u, y + 8.6 + k*2, z + (i % 2 ? 3 : -2), w/n*.8, 4 + k*7.5*(.8 + .4*hash(i + sd*9)), 7.5, 0, TH.g.dirt, 9, {s: sd + i*.17}); }
  if (st === 'grass') for (let i = 0; i < w/5; i++) g.cap(x + i*5 + 1, y + 2, -1, x + i*5 + 1 + Math.sin(now*.0015 + i)*.6, y - 1.6 - hash(i*3.3 + sd)*1.8, -1.4, .55, .12, i % 2 ? TH.g.lip : TH.g.hi, 14);
}
function g3Mover(g, x, y, w){ g.box(x + w/2, y + 3, 9, w/2, 3, 9, 1.2, 0, '#ffb020', 1, {ro: .3}); g.box(x + w/2, y + 3, 0, w/2 - 2, 1.7, .5, .3, 0, '#6b4a10', 0); for (let k = 0; k < 3; k++) g.poly([[x + w/2 - 15 + k*14 - 2, y + 1.6], [x + w/2 - 15 + k*14 + 2.4, y + 3], [x + w/2 - 15 + k*14 - 2, y + 4.4]], -1, 0, .2, '#ffe27a', 7, {em: .8}); for (const s of [-1, 1]) g.cyl(x + w/2 + s*w*.3, y + 7, 9, 2.6, 1.6, .7, '#6e7488', 1).ell(x + w/2 + s*w*.3, y + 9, 9, 2, .9, 2, 0, '#8fe6ff', 7, {em: 1.6}); }
function g3Wall(g, TH, x, w, top, bot){ const st = TH.g.style, z = G3.fp ? 0 : 10, br = st === 'brick', met = st === 'metal' || st === 'moon'; g.box(x + w/2, (top + bot)/2 + 1, z, w/2, (bot - top)/2, G3.fp ? 8 : 10, .8, 0, mix(TH.g.dirt, '#ffffff', .06), met ? 1 : br ? 4 : st === 'snow' ? 10 : 9, {s: hash(Math.round(bot)), ro: .45}); g.box(x + w/2, top + .4, z, w/2 + 1.2, 2.3, G3.fp ? 9 : 11.2, 1.4, 0, TH.g.top, met ? 1 : st === 'snow' ? 10 : st === 'grass' ? 14 : 9, {ro: .4}); }
function g3Spike(g, x, y, i){ for (const [z, k] of [[4, 0], [12, 4]]) g.cyl(x + 4 + k, y - 5, z, 3.9, 5.4, .03, '#dbe2f0', 1, {ro: .3, b: .1}); }
function g3Spring(g, x, y, h){ const n = 22; let p = null; for (let i = 0; i <= n; i++) { const a = i/n*Math.PI*6, q = [x + 8 + Math.cos(a)*4.6, y - 2.6 - (h - 3)*i/n, 7 + Math.sin(a)*4.6]; if (p) g.cap(p[0], p[1], p[2], q[0], q[1], q[2], .6, .6, '#aab2c4', 1, {ro: .22}); p = q; } g.cyl(x + 8, y - 1.3, 7, 7, 1.3, .92, '#6e7488', 1); g.cyl(x + 8, y - h - .4, 7, 7.4, 1.6, .94, '#e8202a', 0, {ro: .22, b: .7}); g.star(x + 8, y - h - .4, -.9, .2, 1.3, '#ffe27a', 0, {em: .3}); }
/* track */
function g3Track(g, pts, o){ const steel = '#b8c0d0', tie = '#6b4526'; for (const z of [-4.6, 4.6]) for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; g.cap(a[0], a[1] - .1, z, b[0], b[1] - .1, z, .82, .82, o && o.col || steel, 1, {ro: .24}); } for (let i = 0; i < pts.length - 1; i += o && o.st || 1) { const a = pts[i], b = pts[i + 1], r = Math.atan2(b[1] - a[1], b[0] - a[0]); g.box(a[0] - Math.sin(r)*2, a[1] + Math.cos(r)*2, 0, 1.5, .85, 7, .25, r, tie, 5, {s: i*.13}); if (o && o.beam) g.cap(a[0] - Math.sin(r)*3.6, a[1] + Math.cos(r)*3.6, 0, b[0] - Math.sin(r)*3.6, b[1] + Math.cos(r)*3.6, 0, 1.3, 1.3, o.beam, 1, {ro: .4}); } }
function g3Post(g, x, yt, yb){ if (yb - yt < 3) return; for (const z of [-4.4, 4.4]) g.box(x, (yt + yb)/2 + 1.6, z, 1.15, (yb - yt)/2 - 1, 1.1, .2, 0, '#7a5230', 5, {s: hash(Math.round(yt))}); for (let y = yt + 8; y < yb; y += 26) g.cap(x, y, -4.4, x, y + 14, 4.4, .6, .6, '#6b4526', 5); g.box(x, yt + 3, 0, 1.4, 1, 6.4, .2, 0, '#6b4526', 5); }
/* vehicles */
function g3Wheel(g, x, r, wx, col = '#22222b', z = 6.4){ const a = wx/r; for (const s of [-1, 1]) { g.disc(x, -r, s*z, r, 1.3, col, 0, {ro: .7, b: .7}); g.disc(x, -r, s*(z + .6), r*.62, 1, '#cfd6e4', 1, {ro: .22}); for (let i = 0; i < 3; i++) g.box(x, -r, s*(z + 1.5), r*.55, .28, .25, .1, a + i*1.047, '#6e7488', 1); } g.cap(x, -r, -z, x, -r, z, .6, .6, '#4a4f62', 1); }
function g3Ride(g, k, t, wx){ // returns true when the whole vehicle is a model (2D lettering is still drawn on top)
  const P = (p, z, b, col, m, o) => g.poly(p, -z, z, b, col, m, o);
  switch (k) {
    case 'none': case 'wood': case 'red': case 'gold': { const [f, r, m] = {none: ['#8a90a4', '#5a6076', 1], wood: ['#b07a44', '#7a5230', 5], red: ['#e8202a', '#8e1f1f', 0], gold: ['#f5b81c', '#b8860b', 1]}[k], o = {ro: k === 'none' ? .4 : .24, s: .3}; g3Wheel(g, -8, 3, wx); g3Wheel(g, 8, 3, wx); const q = [[-13, -14], [13, -14], [10.5, -4], [-10.5, -4]]; g.poly(q, -7.4, -6, .4, f, m, o); g.poly(q, 6, 7.4, .4, f, m, o); g.box(0, -4.6, 0, 10.4, .8, 6.6, .3, 0, f, m, o); g.box(-11.7, -9, 0, .8, 5.2, 6.8, .4, -.24, f, m, o); g.box(11.7, -9, 0, .8, 5.2, 6.8, .4, .24, f, m, o); for (const z of [-7, 7]) g.cap(-13.4, -14.4, z, 13.4, -14.4, z, 1.2, 1.2, r, m, o); for (const s of [-1, 1]) g.cap(s*13.4, -14.4, -7, s*13.4, -14.4, 7, 1.2, 1.2, r, m, o); if (k === 'red') g.star(0, -9, -8.4, -7, 3, '#ffd23f', 1, {ro: .2}); else for (const s of [-1, 1]) for (const y of [-11.4, -6.6]) g.ball(s*(8 + (y < -9 ? 1.6 : 0)), y, -7.5, .75, k === 'gold' ? '#fff1a8' : '#c9ced8', 1, {ro: .2}); g.ball(12.8, -9.4, -4, 1.5, '#fff3b0', 7, {em: 1.6}); return true; }
    case 'kart': g3Wheel(g, -9, 3.4, wx, '#22222b', 7); g3Wheel(g, 9, 3.4, wx, '#22222b', 7); P([[-13, -9], [9, -9], [14, -6.4], [14, -4.4], [-13, -4.4]], 5.4, 1, '#ff7a00', 0, {ro: .2}); P([[-8, -15], [-4.6, -14.4], [-4, -8], [-8, -8]], 3.6, .8, '#22222b', 8); g.cap(6, -9, 0, 7.6, -13.4, 0, .5, .5, '#22222b', 1); g.disc(7.8, -14, 0, .8, 3, '#22222b', 0); return true;
    case 'taxi': case 'police': g3Wheel(g, -9, 3.2, wx); g3Wheel(g, 9, 3.2, wx); P([[-14, -5], [-14, -10.6], [-6, -12], [8, -12], [14, -9], [14, -5], [13, -4], [-13, -4]], 7, 1.2, k === 'taxi' ? '#ffc814' : '#f6f8ff', 0, {ro: .16}); g.ball(13.6, -7.4, -4.6, 1.2, '#fff6a8', 7, {em: 1.6}).ball(13.6, -7.4, 4.6, 1.2, '#fff6a8', 7, {em: 1.6}); g.box(-14, -7, 0, .5, 1, 6, .3, 0, '#c9ced8', 1); return 2;
    case 'sports': g3Wheel(g, -9, 3.3, wx); g3Wheel(g, 10, 3.3, wx); P([[-15, -4.4], [-15, -9.5], [-11, -10.5], [-4, -11], [6, -10], [12, -8.4], [16, -5.6], [15.6, -4.2]], 7, 1.3, '#e8141f', 0, {ro: .1}); g.box(-13.6, -13.6, 0, 2.6, .5, 7.2, .3, -.1, '#22222b', 0, {ro: .25}); for (const z of [-5, 5]) g.box(-13.6, -12, z, .5, 1.6, .5, .2, 0, '#22222b', 0); g.ball(14.6, -6.8, -4.8, 1.1, '#fff6a8', 7, {em: 1.7}).ball(14.6, -6.8, 4.8, 1.1, '#fff6a8', 7, {em: 1.7}); return 2;
    case 'f1': g3Wheel(g, -9, 4, wx, '#22222b', 7.6); g3Wheel(g, 11, 3, wx, '#22222b', 7.6); P([[-14, -5], [-12, -10], [4, -10], [17, -6.5], [17, -4.6], [-14, -4.6]], 3.8, 1.1, '#2266f0', 0, {ro: .12}); g.box(-13.6, -14.4, 0, 2.6, .6, 7.4, .3, -.12, '#22222b', 0, {ro: .3}); g.box(-13.6, -11, 0, .7, 3, .5, .2, 0, '#22222b', 0); g.box(16.4, -4.6, 0, 2.6, .5, 8, .3, 0, '#22222b', 0); return 2;
    case 'rocket': { const fl = 4 + Math.sin(t*.05)*1.5; for (const [r, l, cl] of [[3, fl*2, '#ff6a1a'], [2, fl*1.3, '#ffe07a']]) g.cap(-14, -7.5, 0, -14 - l, -7.5, 0, r, .3, cl, 7, {em: 2}); g.cap(-11, -7.5, 0, 9, -7.5, 0, 4.4, 4.4, '#e2e7f0', 1, {ro: .18}); g.cap(9, -7.5, 0, 16, -7.5, 0, 4.4, 1, '#e8202a', 0, {ro: .2}); for (let i = 0; i < 4; i++) { const a = i*1.571 + .78, cy = Math.cos(a), sz = Math.sin(a); g.poly([[-9, 3.6], [-14, 3.6], [-18, 8.4], [-14, 8]], -.45, .45, .2, '#e8202a', 0, {f: {o: [0, -7.5, 0], u: [1, 0, 0], v: [0, cy, sz], n: [0, -sz, cy]}}); } g.disc(7, -8, -4, 1.9, .7, '#6fc4ff', 6).disc(7, -8, -3.8, 2.5, .6, '#c9a227', 1); return true; }
    case 'tub': for (const x of [-9, 9]) for (const z of [-4, 4]) g.ball(x, -1.6, z, 1.7, '#d8a92a', 1, {ro: .2}); { const q = [[-14, -13], [14, -13], [12.6, -6], [7, -3], [-7, -3], [-12.6, -6]]; g.poly(q, -7.4, -6.2, .5, '#ffffff', 0, {ro: .08}); g.poly(q, 6.2, 7.4, .5, '#ffffff', 0, {ro: .08}); } g.box(-13, -9, 0, .8, 4.6, 7, .5, -.16, '#ffffff', 0, {ro: .08}).box(13, -9, 0, .8, 4.6, 7, .5, .16, '#ffffff', 0, {ro: .08}); for (const z of [-6.8, 6.8]) g.cap(-14, -13.4, z, 14, -13.4, z, 1.1, 1.1, '#ffffff', 0, {ro: .08}); for (let i = 0; i < 9; i++) g.ball(-11 + i*2.8, -13.6 - Math.abs(Math.sin(t*.002 + i))*.8, -3 + (i % 3)*2.4, 1.5 + (i % 3)*.4, '#f4fbff', 6); return 2;
  }
  return false;
}
function g3Dragon(g, id, t){ const P = DRAGONS[id] || DRAGONS.none, fl = Math.sin(t*.012), B = skinCol(P[0], t), m = id === 'gold' ? 1 : id === 'skull' ? 0 : 0, o = {ro: id === 'gold' ? .22 : .32, em: P[5] ? .10 : 0}, bel = P[2], rb = i => id === 'rainbow' ? hsl2hex(i*42 + t*.07, 85, 60) : B;
  // wings: a skin stretched between bones, flapping around the back
  for (const s of [1, -1]) { const a = .35 + fl*.75, u = [1, 0, 0], v = [0, -Math.sin(a), s*Math.cos(a)], n = [0, s*Math.cos(a), Math.sin(a)], wc = id === 'rainbow' ? skinCol('rainbow', t, 140) : id === 'none' ? '#58d488' : id === 'gold' ? '#ffd860' : P[2], f = {o: [0, -11.6, s*2.6], u, v, n}; g.poly([[4, 0], [3, 8], [-4, 19], [-9, 13.6], [-13, 14.6], [-11.4, 8], [-13.4, 5], [-6, 0]], -.3, .3, .18, wc, 8, {f, em: P[5] ? .15 : 0}); const w3 = (p, q) => [p, -11.6 + v[1]*q, s*2.6 + v[2]*q]; for (const [p, q] of [[-4, 19], [-13, 14.6], [-13.4, 5]]) { const A = w3(3, 1), E = w3(p, q); g.cap(A[0], A[1], A[2], E[0], E[1], E[2], .9, .35, P[1], m, o); } }
  let q = null; for (let i = 0; i <= 6; i++) { const u = i/6, p = [-9 - u*19, -8.6 + u*5 - Math.sin(u*3)*2 + fl*u*1.8, Math.sin(t*.004 + u*3)*2.4*u, 4.2*(1 - u*.82)]; if (q) g.cap(q[0], q[1], q[2], p[0], p[1], p[2], q[3], p[3], rb(i), m, o); q = p; } g.poly([[0, 0], [-5, -4], [-7.6, 0], [-5, 4]], -.4, .4, .2, P[id === 'none' ? 1 : 3], m, {f: {o: [q[0] + 1, q[1], q[2]], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1]}});
  for (const x of [-6, 6]) for (const s of [-1, 1]) { const w = Math.sin(t*.01 + x + s)*.8; g.cap(x, -6, s*3.4, x + 1 + w, -2.6, s*4.6, 2.2, 1.4, P[1], m, o); g.ell(x + 1.8 + w, -1.3, s*4.6, 2.1, 1.1, 1.6, 0, P[1], m, o); }
  g.cap(-7, -8.4, 0, 6, -8.6, 0, 4.9, 5.1, B, m, o); g.cap(-5, -6.6, 0, 7, -6.8, 0, 4.2, 4.4, bel, 0, {ro: .5}); if (id === 'rainbow') for (let i = 0; i < 5; i++) g.ell(-8 + i*4, -9.4, 0, 2.2, 4.6, 5.3, 0, hsl2hex(i*50 + t*.07, 88, 60), 0, o); if (id === 'skull') for (let i = 0; i < 5; i++) g.ell(-7 + i*3.4, -8, 0, .7, 5, 5.6, 0, '#fffbe8', 0);
  const nk = [[8, -10], [11.4, -13.6], [13.6, -16.4], [16.4, -17]]; for (let i = 0; i < 3; i++) g.cap(nk[i][0], nk[i][1], 0, nk[i + 1][0], nk[i + 1][1], 0, 4 - i*.55, 3.5 - i*.4, rb(i + 2), m, o);
  g.ell(17.4, -17, 0, 3.6, 3.1, 3.2, .1, B, m, o); g.cap(19, -16.2, 0, 23.4, -15.2, 0, 2.3, 1.7, B, m, o); g.cap(19, -14.2, 0, 22.6, -13.8, 0, 1.4, 1, bel, 0); for (const s of [-1, 1]) { g.cap(15.8, -19, s*1.7, 12.6, -23.8, s*3.2, .95, .15, P[3], 0, {ro: .25}); g.ball(19.2, -18.2, s*2.4, 1.15, id === 'skull' || id === 'dark' ? P[4] : '#ffffff', id === 'skull' || id === 'dark' ? 7 : 0, {ro: .1, em: 1.6}); if (id !== 'skull' && id !== 'dark') g.ball(19.8, -18.2, s*2.95, .7, P[4], 0, {ro: .08}); g.ball(24.4, -15.9, s*.8, .35, '#201828', 0); }
  for (let i = 0; i < 6; i++) g.poly([[-12 + i*4, -12.6 - Math.sin(i*.6)*.6], [-10.4 + i*4, -16 - Math.sin(i*.6)], [-8.6 + i*4, -12.6 - Math.sin(i*.6)*.6]], -.5, .5, .25, P[3], 0, {ro: .3}); }
function g3Board(g, kind, id, P, L2){ const w = kind === 'wave', m = id === 'gold' ? 1 : id === 'icy' ? 6 : 0, o = {ro: .14, em: id === 'galaxy' ? .2 : 0}; g.poly([[-L2, w ? -2.4 : -3.8], [-L2 + 3, -2.5], [L2 - 7, -2.5], [L2 - 2, -3.4], [L2 + 1.4, -5], [L2 + .4, -2.9], [L2 - 5, -.2], [-L2 + 5, 0], [-L2 + 1, -1]], -4.4, 4.4, .7, P[0], m, o); if (w) for (const z of [-2.6, 0, 2.6]) g.poly([[-L2 + 4, -.4], [-L2 + 2.4, 3.6], [-L2 + 8, -.4]], z - .3, z + .3, .15, id === 'shark' ? '#4a5a70' : P[1], 0); else for (const x of [-5, 5]) g.box(x, -3.2, 0, 1.6, .8, 3, .4, 0, '#2a2a33', 0); }
function g3FP(g, kind, look, t){ // what you ride, seen from above in first person: the nose of the board, the dragon's neck and head, the front of the cart
  const X0 = VW/2;
  if (kind === 'cart') { g.box(X0, VH + 1, 3, VW*.4, 15, 3, 2.4, 0, '#5d6170', 1, {ro: .4}); g.cap(X0 - VW*.4, VH - 17, 1, X0 + VW*.4, VH - 17, 1, 3.6, 3.6, '#a4aabb', 1, {ro: .22}); for (let i = -3; i <= 3; i++) g.ball(X0 + i*VW*.12, VH - 6, 0, 1.7, '#c9ced8', 1, {ro: .2}); return; }
  if (kind === 'sky') { const P = DRAGONS[look.sky] || DRAGONS.none, B = skinCol(P[0], t), none = look.sky === 'none' || !look.sky, W = none ? '#35a864' : P[2], fl = Math.sin(t*.012)*10, m = look.sky === 'gold' ? 1 : look.sky === 'icy' ? 6 : 0, o = {ro: .3};
    for (const s of [-1, 1]) { const q = [[X0 + s*24, VH + 6], [X0 + s*VW*.42, VH - 40 - fl], [X0 + s*VW*.36, VH - 14], [X0 + s*VW*.46, VH + 8]]; g.poly(s > 0 ? q : q.reverse(), 3, 4.5, .4, W, 12, {ro: .5}); g.cap(X0 + s*24, VH + 6, 3, X0 + s*VW*.42, VH - 40 - fl, 3, 3, 1.4, B, m, o); }
    g.cap(X0, VH + 14, 4, X0, VH - 34, 1, 21, 12.5, B, m, o); g.ell(X0, VH - 46, 0, 14, 12.5, 10, 0, B, m, o); for (let i = 0; i < 4; i++) g.ell(X0, VH - 2 - i*11, -12 + i*1.6, 2.2, 4.4, 2.6, 0, W, 0, o);
    for (const s of [-1, 1]) { g.cap(X0 + s*7, VH - 52, 0, X0 + s*14, VH - 70, 2, 3, .7, P[3], 0, {ro: .25}); g.ell(X0 + s*12, VH - 45, -3, 2.6, 2.8, 2.4, 0, '#ffffff', 0, {ro: .15}); } return; }
  const w = kind === 'wave', S = BOARDS[w ? 'wave' : 'snow'], id = w ? look.surf : look.snow, P = S[id] || S.none, m = id === 'gold' ? 1 : id === 'icy' ? 6 : 0, side = [];
  for (let i = 0; i <= 12; i++) { const u = i/12; side.push([24*(1 - u*u*.12)*Math.sqrt(1 - u*u), VH + 8 - 50*u]); }
  g.poly([...side.map(q => [X0 - q[0], q[1]]), ...side.slice(0, -1).reverse().map(q => [X0 + q[0], q[1]])], 0, 5, 1.6, P[0], m, {ro: .14});
  g.poly([[X0 - 3, VH + 8], [X0 - 3, VH - 35], [X0, VH - 38], [X0 + 3, VH - 35], [X0 + 3, VH + 8]], -.5, .4, .3, w && id === 'rainbow' ? skinCol('rainbow', t) : P[1], 0, {ro: .14});
}
function g3Sub(g, id, t){ const P = SUBS[id] || SUBS.none, pr = t*.05, m = id === 'gold' ? 1 : 0, o = {ro: id === 'gold' ? .2 : .2}; if (id === 'ufo') { g.ell(0, -8.5, 0, 23, 5.4, 15, 0, P[0], 1, {ro: .18}); g.ell(0, -5, 0, 14, 4, 9.6, 0, P[2], 1, {ro: .3}); g.ell(0, -1.6, 0, 7, 1.6, 6, 0, '#7dff8a', 7, {em: 1.6}); for (let i = 0; i < 10; i++) { const a = i*.628; g.ball(Math.sin(a)*20, -8.6, Math.cos(a)*13, 1.5, (Math.floor(t/180) + i) % 2 ? '#7dff8a' : '#ff6bcb', 7, {em: 1.6}); } return; }
  g.ell(0, -9, 0, 19, 9, 8.6, 0, P[0], m, o); const an = id === 'whale' || id === 'shark'; if (an) g.ell(2.4, -6.4, -.6, 17.2, 6.8, 8.6, 0, '#eef5fb', 0, {ro: .3});
  if (an) { const q = Math.sin(t*.05*.2)*2; g.cap(-15, -9, 0, -22, -9 + q*.4, 0, 3.6, 1.4, P[0], 0, o); if (id === 'whale') for (const s of [-1, 1]) g.ell(-25, -9 + q, s*4, 3, .9, 4.4, 0, P[2], 0, o); else g.poly([[-20, -9], [-28, -19 + q], [-24, -9 + q], [-27, -1 + q]], -.7, .7, .4, P[2], 0, o); if (id === 'shark') g.poly([[-9, -15.4], [-13, -23], [-3, -17]], -.7, .7, .4, P[2], 0, o); for (const s of [-1, 1]) g.poly([[0, 0], [-4, 7], [-9, 8], [-6, 0]], -.5, .5, .3, P[2], 0, {f: {o: [0, -5, s*7], u: [1, 0, 0], v: [0, .5, s*.86], n: [0, .86, -s*.5]}}); }
  else { if (id !== 'duck') { for (let i = 0; i < 3; i++) { const a = pr + i*2.094; g.ell(-21.6, -9 + Math.sin(a)*3.6, Math.cos(a)*3.6, .7, 1 + Math.abs(Math.sin(a))*2.6, 1 + Math.abs(Math.cos(a))*2.6, 0, '#c9a227', 1, {ro: .25}); } g.cap(-17, -9, 0, -22.4, -9, 0, 1.5, 1.1, '#8a90a4', 1); g.poly([[-13, -14.6], [-20, -20.6], [-17.4, -9]], -.8, .8, .4, P[2], m, o); } else g.cap(-14, -11, 0, -20, -17, 0, 4, 1, P[0], 8);
    for (const x of [-9, 0, 9]) if (id !== 'duck') { const z = -8.5*Math.sqrt(Math.max(.1, 1 - (x/19)**2)); g.disc(x, -8.4, z, 3.1, .8, '#8a90a4', 1, {ro: .25}); g.disc(x, -8.4, z - .4, 2.2, .7, '#a8e8ff', 6, {em: .3}); } g.ball(18, -8, -1, 1.8, '#fff6c8', 7, {em: 1.7}); } }

function hdNoise(){ // one tiling texture: R, G clouds of noise, B net of cell borders (light under water), A white noise
  const N = 256, rnd = rng(20261223), d = new Uint8Array(N*N*4);
  const field = () => { const out = new Float32Array(N*N); let amp = 1, sum = 0; for (let P = 4; P <= 64; P *= 2) { const g = Float32Array.from({length: P*P}, rnd), st0 = N/P; for (let y = 0; y < N; y++) { const fy = y/st0, iy = fy | 0, ty = fy - iy, uy = ty*ty*(3 - 2*ty); for (let x = 0; x < N; x++) { const fx = x/st0, ix = fx | 0, tx = fx - ix, ux = tx*tx*(3 - 2*tx), X = (ix + 1) % P, Y1 = (iy + 1) % P; out[y*N + x] += amp*lerp(lerp(g[iy*P + ix], g[iy*P + X], ux), lerp(g[Y1*P + ix], g[Y1*P + X], ux), uy); } } sum += amp; amp *= .55; } let lo = 9, hi = -9; for (const q of out) { lo = Math.min(lo, q); hi = Math.max(hi, q); } return out.map(q => (q - lo)/(hi - lo)); };
  const a = field(), b = field(), M = 9, pt = Array.from({length: M*M}, () => [rnd(), rnd()]);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y*N + x, fx = x/N*M, fy = y/N*M, ix = fx | 0, iy = fy | 0; let f1 = 9, f2 = 9;
    for (let v1 = -1; v1 <= 1; v1++) for (let u1 = -1; u1 <= 1; u1++) { const p = pt[((iy + v1 + M) % M)*M + (ix + u1 + M) % M], q = Math.hypot(ix + u1 + p[0] - fx, iy + v1 + p[1] - fy); if (q < f1) { f2 = f1; f1 = q; } else if (q < f2) f2 = q; }
    d[i*4] = a[i]*255; d[i*4 + 1] = b[i]*255; d[i*4 + 2] = 255*Math.max(0, 1 - (f2 - f1)*1.9); d[i*4 + 3] = rnd()*255; }
  return d;
}
function hdInit(){
  if (HD.gl) { if (!!HD.rt !== HD.el > 3) { const gl = HD.gl; HD.rt = HD.el > 3; gl.deleteProgram(HD.P.scene.p); const q = HD.prog(rtSrc(HD_SCENE)); HD.P = {water: HD.P.water, ray: HD.P.ray, down: HD.P.down, up: HD.P.up, fin: HD.P.fin, scene: q}; for (const k in HD.pk || {}) if (HD.pk[k]) gl.deleteProgram(HD.pk[k].p); for (const t of [HD.tH, HD.tV, HD.tT, G3.st]) if (t) gl.deleteTexture(t); if (G3.sf) gl.deleteFramebuffer(G3.sf); G3.st = G3.sf = null; HD.pk = HD.tH = null; G3.ok = G3.on = false; } return true; }
  HD.rt = HD.el > 3; HD.tP = null;
  const mk = id => { const n = document.createElement('canvas'); n.id = id; n.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none'; cv.after(n); return n; };
  if (HD.cv) HD.cv.remove(); if (!HD.ucv) { HD.ucv = mk('hdu'); HD.U = HD.ucv.getContext('2d'); } HD.cv = mk('hd');
  const gl = HD.cv.getContext('webgl2', {alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance'});
  if (!gl) return false;
  HD.cv.addEventListener('webglcontextlost', e => { e.preventDefault(); HD.lostAt = Date.now(); hdFail('lost'); setTimeout(() => { if (hdOn) hdSet(hdLv, 1); }, 1500); });
  gl.getExtension('EXT_color_buffer_float'); gl.getExtension('EXT_color_buffer_half_float'); gl.getExtension('OES_texture_float_linear');
  const prog = fs => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, HD_VS], [gl.FRAGMENT_SHADER, fs]]) { const h = gl.createShader(t); gl.shaderSource(h, s); gl.compileShader(h); if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(h)); gl.attachShader(p, h); } gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
    const u = {}; for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) { const q = gl.getActiveUniform(p, i); u[q.name] = [gl.getUniformLocation(p, q.name), q.type]; } return {p, u}; };
  HD.prog = prog; HD.tH = null; HD.gl = gl; HD.P = {scene: prog(rtSrc(HD_SCENE)), water: prog(HD_WATER), ray: prog(HD_RAY), down: prog(HD_DOWN), up: prog(HD_UP), fin: prog(HD_FIN)};
  const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = (min, mag, wrap) => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap); return t; };
  HD.tex = tex; HD.tN = tex(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.REPEAT); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, hdNoise()); gl.generateMipmap(gl.TEXTURE_2D);
  HD.tW = tex(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, HDN, 1, 0, gl.RGBA, gl.FLOAT, null);
  for (const k of ['A', 'B', 'C']) HD['t' + k] = tex(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
  for (const k of ['B', 'C']) { const n = HD['c' + k] || document.createElement('canvas'); HD['c' + k] = n; HD[k] = n.getContext('2d'); }
  HD.t0 = tex(gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, 1, 1, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, new Uint32Array([4294967295]));   // an empty shadow map
  // half-float targets keep highlights above white; plain 8-bit ones are the fallback
  HD.fmt = null; for (const f of [[gl.RGBA16F, gl.HALF_FLOAT], [gl.RGBA8, gl.UNSIGNED_BYTE]]) { const t = tex(gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), fb = gl.createFramebuffer(); gl.texImage2D(gl.TEXTURE_2D, 0, f[0], 4, 4, 0, gl.RGBA, f[1], null); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE; gl.deleteFramebuffer(fb); gl.deleteTexture(t); if (ok) { HD.fmt = f; break; } }
  if (!HD.fmt) throw new Error('no render target');
  HD.w = 0; HD.pk = null; return true;
}
function hdSize(){ // called when the canvas size changes
  const gl = HD.gl, w = cv.width, h = cv.height; if (HD.w === w && HD.hh === h) return; HD.w = w; HD.hh = h;
  for (const n of [HD.cv, HD.ucv, HD.cB, HD.cC]) { n.width = w; n.height = h; }
  for (const t of HD.fbs || []) { gl.deleteTexture(t.t); gl.deleteFramebuffer(t.f); }
  HD.fbs = []; const mk = (a, b) => { const q = {w: Math.max(2, a | 0), h: Math.max(2, b | 0), t: HD.tex(gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE), f: gl.createFramebuffer()}; gl.texImage2D(gl.TEXTURE_2D, 0, HD.fmt[0], q.w, q.h, 0, gl.RGBA, HD.fmt[1], null); gl.bindFramebuffer(gl.FRAMEBUFFER, q.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, q.t, 0); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); HD.fbs.push(q); return q; };
  HD.f1 = mk(w, h); HD.f2 = mk(w, h); HD.fr = mk(w/3, h/3); HD.bl = []; for (let i = 0, a = w/2, b = h/2; i < 6 && b > 6; i++, a /= 2, b /= 2) HD.bl.push(mk(a, b)); HD.gi = mk(w/8, h/8); if (HD.el > 1) { const k = HD.el > 3 ? 1 : HD.el > 2 ? .8 : .55; HD.land = mk(w*k, h*k); { const n = HD.land; n.d = HD.tex(gl.NEAREST, gl.NEAREST, gl.CLAMP_TO_EDGE); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, n.w, n.h, 0, gl.RGBA, gl.HALF_FLOAT, null); gl.bindFramebuffer(gl.FRAMEBUFFER, n.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, n.d, 0); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]); HD.fbs.push({t: n.d, f: null}); } HD.sky = mk(w*k*.9, h*k*.75); HD.skK = null; }
}
/* layers */
function hdStart(TH, cam, s){
  HD.flat = false; HD.w3 = HD.el > 1 && e3Ready(); HD.lay = 1; HD.A = mainCtx; const late = TH.dark ? 0 : Math.max(0, (s/STAGE - .7)/.3)*.35;
  for (const k of ['A', 'B', 'C']) { const x = HD[k]; if (x.reset && k !== 'A') x.reset(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.clearRect(0, 0, cv.width, cv.height); x.setTransform(SC, 0, 0, SC, 0, 0); }
  HD.S = {TH, cam, late, fp: null, hz: TH.far === 'sea' ? 118 : 0, water: 0, hero: heroAtIn(L, s), s};
  const kd = e3Kind(L), sk = L.skin; HD.crs = HD.w3 && kd !== 7 && kd !== 8 && kd !== 12 && TH.g.style !== 'cloud' && (!L.cart || sk === 'snow' || L.rk && L.rk.ground) && !['wave', 'sky', 'sea'].includes(sk);   // the course and the land are one
  HD.gs = sk === 'snow' ? 2 : {grass: 0, sand: 1, snow: 2, brick: 4, metal: 4}[TH.g.style] ?? 3; g3Begin(fpOn); G3.vp = [VW/2, kd === 7 ? 118 : 112];
}
const hdRgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255].map(q => (q/255)**2); };
/* physics: a row of water cells joined by springs (the 1D wave equation), bending grass, and flying drops */
const hdIx = i => ((i % HDN) + HDN) % HDN;
function hdPush(wx, amt, w = 3){ const m = Math.floor(wx/HDC); for (let k = -w; k <= w; k++) if (m + k >= HD.i0 && m + k < HD.i0 + HDN) HD.v[hdIx(m + k)] += amt*(1 - Math.abs(k)/(w + 1)); }
function hdSpray(x, y, n, o){ for (let i = 0; i < n && HD.parts.length < 170; i++) { const a = o.a0 + Math.random()*(o.a1 - o.a0), v = o.v*(.35 + Math.random()*.75); HD.parts.push({x: x + (Math.random() - .5)*(o.w || 6), y, vx: Math.cos(a)*v + (o.vx || 0), vy: Math.sin(a)*v, r: o.r*(.5 + Math.random()*.8), t: 0, life: o.life*(.7 + Math.random()*.6), col: o.cols[Math.floor(Math.random()*o.cols.length)], g: o.g == null ? 330 : o.g, b: o.b || 0, k: o.k || 0}); } }
const hdFloor = x => { if (L.cart) { const y = railAt(x); return y == null ? -99 : y; } return (L.G[Math.floor(x/T)] || 0)*T || -99; };
function hdBase(x){ // resting height of the water at world x (null = none)
  if (L.skin === 'wave') return HD.wy ? HD.wy(x) : null;
  if (L.hov || L.rk) return null;
  const p = L.TH.pit; return p === 'water' || p === 'lava' ? 20 : null;
}
function hdPhysics(){
  const S0 = HD.S, s = S0.s, cam = S0.cam, dt = Math.min(.05, Math.max(.001, (now - (HD.pt || now - 16))/1000)); HD.pt = now;
  const i0 = Math.floor(cam/HDC) - Math.floor((HDN - VW/HDC)/2); if (HD.pL !== L || Math.abs(i0 - HD.i0) >= HDN) { for (const k of ['h', 'v', 'f', 'gb', 'gv']) HD[k].fill(0); HD.parts.length = 0; } else for (let i = Math.min(i0, HD.i0); i < Math.max(i0, HD.i0); i++) { const q = hdIx(i); HD.h[q] = HD.v[q] = HD.f[q] = 0; }
  HD.i0 = i0; const ps = HD.pL === L && HD.ps != null && s > HD.ps && s - HD.ps < .4 ? HD.ps : s; HD.pL = L; HD.ps = s;
  const hero = S0.hero, TH = L.TH, W = liquid(TH), lava = TH.pit === 'lava', wv = L.skin === 'wave', live = s > ps, g = hero.g, st1 = TH.g.style;
  if (!S0.fp) {
    const vx = live ? (hero.x - heroAtIn(L, ps).x)/(s - ps) : 0;
    if (wv && live && !hero.air && g.j !== 8) { hdPush(hero.x - 6, -vx*.16*dt*60*.35, 4); HD.f[hdIx(Math.floor((hero.x - 10)/HDC))] = 1; if (Math.random() < dt*46) hdSpray(hero.x - 9, hero.y + 1, 1, {a0: 1.7, a1: 2.7, v: 105, r: 1.1, life: .9, cols: [W.foam, W.top], vx: vx*.35}); }
    for (const l of L.landings) { if (l.t > s) break; if (l.t <= ps) continue;
      if (wv) { hdPush(l.x, -150, 5); hdSpray(l.x, l.y + 2, 30, {a0: .35, a1: 2.8, v: 190, r: 1.5, life: 1.3, cols: [W.foam, W.foam, W.top], w: 18, vx: vx*.3}); }
      else hdSpray(l.x, l.y + 1, 9, {a0: .2, a1: 2.94, v: 62, r: 1, life: .6, cols: st1 === 'snow' || L.skin === 'snow' ? ['#ffffff', '#dcebfa'] : st1 === 'grass' ? [TH.g.top, TH.g.hi, TH.g.dirt] : [TH.g.top, TH.g.dirt], w: 9, g: 260}); }
    for (let i = lowerX(L.coins, hero.x - 90); i < L.coins.length && L.coins[i].x < hero.x + 90; i++) { const q = L.coins[i]; if (q.t > ps && q.t <= s) hdSpray(q.x, q.y, 5, {a0: .3, a1: 2.8, v: 95, r: .8, life: .8, cols: ['#ffe27a', '#ffd23f', '#fff6c8'], b: .5, k: 1}); }
    for (const e of L.enemies) if (e.t > ps && e.t <= s) hdSpray(e.xm, e.y + 5, 9, {a0: .1, a1: 3, v: 110, r: 1.2, life: .7, cols: [TH.enemy[0], TH.enemy[1], '#ffffff'], b: .4});
    if (!wv && hdBase(cam) != null && Math.random() < dt*1.6) { const x = cam + Math.random()*VW, k = Math.floor(x/T); if (!L.G[k] && !L.G[k + 1] && !L.G[k - 1]) { hdPush(x, lava ? 60 : 46, 2); hdSpray(x, 21, lava ? 7 : 3, {a0: 1.1, a1: 2, v: lava ? 105 : 70, r: lava ? 1.3 : .8, life: 1.2, cols: lava ? ['#ffb020', '#ff7a1a', '#ffe07a'] : ['#d8f3ff', W.top], w: 4, k: lava ? 1 : 0}); } }
    if (wv) for (const p of L.props) if (p.k === 'fall' && p.x > cam - 40 && p.x < cam + VW + 20) { hdPush(p.x + 12, (Math.random() - .7)*900*dt, 3); for (let k = 0; k < 8; k++) HD.f[hdIx(Math.floor((p.x - 4)/HDC) + k)] = 1; if (Math.random() < dt*30) hdSpray(p.x + 12, 14, 1, {a0: .5, a1: 2.6, v: 80, r: 1.2, life: .8, cols: [W.foam], w: 18}); }
  }
  const n = Math.max(1, Math.ceil(dt*120)), h = HD.h, v = HD.v, f = HD.f, d1 = dt/n;
  for (let k = 0; k < n; k++) { for (let i = 1; i < HDN - 1; i++) { const q = hdIx(i0 + i), l = hdIx(i0 + i - 1), r = hdIx(i0 + i + 1); v[q] += (1100*(h[l] + h[r] - 2*h[q]) + 9*(v[l] + v[r] - 2*v[q]) - 14*h[q] - 1.5*v[q])*d1; } for (let i = 0; i < HDN; i++) h[i] = Math.max(-13, Math.min(13, h[i] + v[i]*d1)); }
  for (let i = 0; i < HDN; i++) f[i] = Math.max(0, Math.min(1, f[i] + Math.min(.6, Math.max(0, Math.abs(v[i]) - 34)*.02)*dt*8 - dt*.55));
  { const gx = hero.x, near = !hero.air && !S0.fp, vx = live ? Math.sign(hero.x - heroAtIn(L, ps).x) : 0, gb = HD.gb, gv = HD.gv; for (let i = 0; i < HDN; i++) { const q = hdIx(i0 + i), dx = (i0 + i)*HDC - gx; if (near && Math.abs(dx) < 11) gv[q] += (vx || Math.sign(dx))*(11 - Math.abs(dx))*(live ? 26 : 5)*dt*8; gv[q] += (-95*gb[q] - 5.5*gv[q])*dt; gb[q] = Math.max(-5, Math.min(5, gb[q] + gv[q]*dt)); } }
  const P = HD.parts; for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; p.t += dt; p.vy -= p.g*dt; p.vx *= 1 - .7*dt; p.x += p.vx*dt; p.y += p.vy*dt; let dead = p.t > p.life || p.x < cam - 60 || p.y < -20;
    if (p.vy < 0) { const b = wv || !L.cart && !(L.G[Math.floor(p.x/T)] || 0) ? hdBase(p.x) : null, fl = wv ? -99 : hdFloor(p.x); if (b != null && p.y < b + h[hdIx(Math.floor(p.x/HDC))]) { hdPush(p.x, -p.r*9, 1); dead = true; } else if (p.y < fl && p.y > fl - 12) { if (p.b && p.vy < -30) { p.y = fl; p.vy *= -p.b; p.vx *= .7; } else if (p.b) { p.y = fl; p.vy = 0; p.vx *= .8; } else dead = true; } }
    if (dead) P.splice(i, 1); }
}
function hdParticles(cam){ if (!HD.lay || HD.S.fp) return; for (const p of HD.parts) { const a = Math.min(1, (p.life - p.t)*4); c.globalAlpha = a; c.fillStyle = p.col; const sp = Math.min(2.2, Math.hypot(p.vx, p.vy)/110); if (sp > .5 && !p.k) { c.save(); c.translate(p.x - cam, Y(p.y)); c.rotate(-Math.atan2(p.vy, p.vx)); c.beginPath(); c.ellipse(0, 0, p.r*(1 + sp*.5), p.r*.85, 0, 0, 7); c.fill(); c.restore(); } else circ(p.x - cam, Y(p.y), p.r); } c.globalAlpha = 1; }
/* real blades of grass, bent by the wind and by feet */
const hdShades = new Map();
function hdGrass(TH, cam, i0, i1){
  const S = TH.g; if (S.style !== 'grass' || HD.crs && G3.on) return; let sh = hdShades.get(S); if (!sh) hdShades.set(S, sh = [mix(S.lip, '#103018', .15), S.lip, S.top, S.hi]);
  const G = L.G, tt = now*.001; c.lineCap = 'round';
  for (let k = 0; k < 4; k++) { c.strokeStyle = sh[k]; c.lineWidth = k ? .85 : 1; c.beginPath();
    for (let i = i0; i <= i1; i++) { const g = G[i] || 0; if (!g || L.ICE[i] || (G[i - 1] || 0) > g && 0) continue; for (let q = k; q < 12; q += 4) { const wx = i*T + q*T/12 + hash(i*13 + q)*1.2, x = wx - cam, y = Y(g*T) + 1.6 - k*.15, ht = 2.6 + hash(i*5 + q*3.1)*3.6 + k*.25, wind = Math.sin(tt*1.6 - wx*.035)*.9 + Math.sin(tt*3.7 - wx*.11)*.35 + .5, bend = wind + HD.gb[hdIx(Math.floor(wx/HDC))]*1.5, low = Math.max(.45, 1 - Math.abs(bend)*.09); c.moveTo(x, y); c.quadraticCurveTo(x + bend*.25, y - ht*.6*low, x + bend, y - ht*low); } }
    c.stroke(); }
}
/* GPU side */
function hdUse(pr, u){ const gl = HD.gl, P = HD.P[pr]; gl.useProgram(P.p); let t = 0;
  for (const k in u) { const q = P.u[k]; if (!q) continue; const x = u[k], [loc, ty] = q; if (ty === gl.SAMPLER_2D) { gl.activeTexture(gl.TEXTURE0 + t); gl.bindTexture(gl.TEXTURE_2D, x); gl.uniform1i(loc, t++); } else if (ty === gl.SAMPLER_3D) { gl.activeTexture(gl.TEXTURE0 + t); gl.bindTexture(gl.TEXTURE_3D, x); gl.uniform1i(loc, t++); } else if (ty === gl.SAMPLER_2D_SHADOW) { gl.activeTexture(gl.TEXTURE0 + t); gl.bindTexture(gl.TEXTURE_2D, x); gl.uniform1i(loc, t++); } else if (ty === gl.FLOAT) gl.uniform1f(loc, +x || 0); else if (ty === gl.FLOAT_VEC2) gl.uniform2f(loc, x[0], x[1]); else if (ty === gl.FLOAT_VEC3) gl.uniform3f(loc, x[0], x[1], x[2]); else if (ty === gl.FLOAT_VEC4) gl.uniform4f(loc, x[0], x[1], x[2], x[3]); } }
function hdPass(f, add){ const gl = HD.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, f ? f.f : null); gl.viewport(0, 0, f ? f.w : HD.w, f ? f.h : HD.hh); if (add) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND); gl.drawArrays(gl.TRIANGLES, 0, 3); }
function hdPresent(){
  const gl = HD.gl; if (!gl || gl.isContextLost()) return; const tr = HD.trial && !HD.flat && HD.el > 3 && G3.on && Object.values(HD.pk).every(q => !q || q.u || q.bad), t0 = tr ? (hdSync(), performance.now()) : 0; hdSize(); if (HD.trial && HD.el > 3 && HD.pk && Object.values(HD.pk).some(q => q && q.bad)) { HD.trial = null; HD.onTrial(999); return; }   // the ray tracing shaders do not work on this machine
  const S0 = HD.S, flat = HD.flat, TH = flat ? THEMES[0] : S0.TH, up = (t, src) => { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src); gl.generateMipmap(gl.TEXTURE_2D); };
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  up(HD.tA, cv); if (!flat) { up(HD.tB, HD.cB); up(HD.tC, HD.cC); }
  const T0 = now*.001 % 3600, skin = flat ? null : L.skin, W = liquid(TH), lava = TH.pit === 'lava', late = S0.late || 0, sun = TH.sun === 'sun', moon = TH.sun === 'moon', fp = !flat && S0.fp;
  const com = {R: [VW, VH], T: T0, tN: HD.tN, cam: flat ? 0 : S0.cam}, k0 = hdRgb(late ? mix(TH.sky[0], '#ff9b6a', late) : TH.sky[0]), k1 = hdRgb(late ? mix(TH.sky[1], '#ffe0a3', late) : TH.sky[1]);
  const sunP = sun ? [VW*.8, 34] : moon ? [VW*.78, 40] : TH.sun === 'earth' ? [VW*.76, 44] : [VW*.62, -40], sunC = sun ? [1, .93 - late*.6, .74 - late*1.1] : moon ? [.95, .86, .66] : [.6, .7, 1], sunOn = skin === 'sea' ? 0 : sun ? 1 : moon ? .45 : 0;
  const liq = fp ? (S0.liq || 0) : TH.far === 'sea' ? 1 : 0, wt = hdRgb(W.top), wb = hdRgb(W.bot), oc = TH.dark && TH.pit === 'water' ? [hdRgb('#1f8a9a'), hdRgb('#06283f')] : [wt, wb], cave = TH.far === 'cave' && skin !== 'sea';
  if (HD.last && !flat && st.run) { const d = now - HD.last; if (d < 250 && !HD.trial) hdAdapt(d); } HD.last = now;
  const w3 = !flat && HD.w3; let gx = [0, T]; if (w3) { gx = HD.gx = e3Ground(S0.cam); g3Shadow(sunP, fp); e3Render(com, TH, k0, k1, sunC, sunP, sunOn, moon, skin, oc, fp, fp ? S0.liq || 0 : 0); }
  const ext = w3 && !fp && (!L.cart || skin === 'snow' || L.rk && L.rk.ground) && skin !== 'wave' && skin !== 'sky' && skin !== 'sea' ? 1 : 0, tg = TH.g;
  const m3 = w3 && g3Draw(com, TH, k0, k1, sunC, sunP, sunOn, gx, ext, fp, skin) ? 1 : 0;
  hdUse('scene', {...com, tS: HD.t0, shOn: 0, smN: 1, ...(w3 && HD.sh || {}), vp3: [G3.vp[0], G3.vp[1], 200], gs: HD.gs ?? 3, crs: HD.crs && w3 ? 1 : 0, H0: G3.vp[1], w3, m3, tM: m3 ? G3.t : HD.gi.t, stony: skin === 'snow' ? .4 : tg.style === 'grass' && TH.far !== 'ruins' || tg.style === 'rock' ? 1 : tg.style === 'sand' || tg.style === 'snow' ? .45 : 0, tK: w3 ? HD.land.t : HD.gi.t, tT: w3 ? HD.tT : HD.tN, ext, gx, gTop: hdRgb(skin === 'snow' ? '#ffffff' : tg.top), gHi: hdRgb(skin === 'snow' ? '#ffffff' : tg.hi), gDirt: hdRgb(skin === 'snow' ? '#a9c6e6' : tg.dirt), blades: tg.style === 'grass' && skin !== 'snow', tA: HD.tA, tB: HD.tB, tC: HD.tC, tG: HD.gi.t, k0, k1, sunC, sunP, wTop: oc[0], wBot: oc[1], hero: flat ? [0, 0] : fp ? [VW/2, VH] : [S0.hero.x - S0.cam, Y(S0.hero.y + 16)], gz: fp ? fp.gz : 28, fp: fp ? [fp.hz, fp.spin, fp.ox, 1] : [0, 0, 0, 0], sunOn, sunR: moon ? 17 : 10.5, cloud: skin === 'sea' || cave || !sun ? 0 : TH.weather === 'sand' ? .55 : 1, starry: skin === 'sea' || cave ? 0 : TH.weather === 'star' || moon || TH.far === 'castle' ? 1 : 0,
    hz: fp ? fp.hz : S0.hz, liq, dark: TH.dark ? 1 : 0, sea: skin === 'sea', snow: skin === 'snow' || TH.g.style === 'snow', detail: fp ? 0 : TH.g.style === 'cloud' ? .35 : skin === 'wave' ? .5 : 1, flatM: flat, px: SC, wave: skin === 'wave', cave});
  hdPass(HD.f1); let src = HD.f1;
  if (!flat && !fp && S0.water) { // the simulated surface
    const x0 = -8, dx = (VW + 16)/(HDN - 2), D = HD.sd; for (let i = 0; i < HDN; i++) { const wx = x0 + i*dx + S0.cam, b = hdBase(wx), f = wx/HDC - .5, j = Math.floor(f), u = f - j, a = hdIx(j), e = hdIx(j + 1), am = skin === 'wave' ? .7 : 1.1, sw = lava ? .35 : 1;
      const y = b == null ? -50 : b + lerp(HD.h[a], HD.h[e], u) + (Math.sin(wx*.075 + now*.0021*sw) + Math.sin(wx*.041 - now*.0016*sw + 1.7)*.8 + Math.sin(wx*.19 + now*.0043*sw)*.25)*am; D[i*4] = VH - y; D[i*4 + 1] = 0; D[i*4 + 2] = lerp(HD.f[a], HD.f[e], u); D[i*4 + 3] = Math.max(0, y - 2*T - 4); }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, HD.tW); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HDN, 1, gl.RGBA, gl.FLOAT, D);
    hdUse('water', {...com, tS: HD.f1.t, tW: HD.tW, tB: HD.tB, tC: HD.tC, tM: m3 ? G3.t : HD.gi.t, m3, wTop: oc[0], wBot: oc[1], wFoam: hdRgb(W.foam), sunC, sunP, sunOn, liq: lava ? 2 : 1, x0, dx, px: SC, big: skin === 'wave'}); hdPass(HD.f2); src = HD.f2;
  }
  const rays = sunOn > 0 && !flat && !(fp && fp.spin); if (rays) { hdUse('ray', {...com, tS: src.t, sunP, sunC}); hdPass(HD.fr); }
  let pr = src; HD.bl.forEach((b, i) => { hdUse('down', {...com, tS: pr.t, e: [.5/b.w, .5/b.h], first: i === 0}); hdPass(b); pr = b; });
  for (let i = HD.bl.length - 2; i >= 0; i--) { const a = HD.bl[i + 1]; hdUse('up', {...com, tS: a.t, e: [1/a.w, 1/a.h], g: .62}); hdPass(HD.bl[i], 1); }
  const w1 = HD.bl[Math.min(2, HD.bl.length - 1)]; hdUse('up', {...com, tS: w1.t, e: [2/w1.w, 2/w1.h], g: 1}); hdPass(HD.gi);   // used next frame as light bouncing off the scenery
  hdUse('fin', {...com, tS: src.t, tG: HD.bl[0].t, tR: HD.fr.t, rayK: rays ? (sun ? .17 : .3) : 0, heat: lava && !flat, sea: skin === 'sea', dark: TH.dark ? 1 : 0, lv: flat ? 1 : HD.el, flare: w3 && HD.el > 2 && sun && sunOn > .9 && !fp ? 1 : 0, sunP}); hdPass(null);
  if (tr) { hdSync(); HD.trial.push(performance.now() - t0); if (HD.trial.length >= 14) { const a = HD.trial.slice(4).sort((x, y) => x - y); HD.trial = null; HD.onTrial(a[5]); } }
}
function hdSync(){ const gl = HD.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); }   // waits until the graphics chip has really finished
function hdAdapt(d){ // keep it smooth: lower the inner resolution when frames take too long
  HD.ema = HD.ema ? HD.ema*.95 + d*.05 : d; HD.slow = HD.ema > 25 ? HD.slow + 1 : 0;
  if (!HD.fix && HD.slow > 50 && HD.q > .5) { HD.q = Math.max(.5, HD.q - .17); HD.slow = 0; HD.ema = 0; resize(); }
  else if (!HD.fix && HD.slow > 90 && HD.el > 1) { HD.el--; if (HD.rt) { hdInit(); e3Init(); } HD.q = .84; HD.slow = 0; HD.ema = 0; HD.w = 0; resize(); toast(`重いので、いまは「${HD_LV[HD.el]}」の画質で動かしています`, 4000); }   // still slow at the lowest resolution: one level down (until the next start)
}
return {g3Stick, g3Coin, g3Block, g3Foe, g3Tree, g3Deco, g3Obst, g3Plat, g3Mover, g3Wall, g3Spike, g3Spring, g3Track, g3Post, g3Ride, g3Dragon, g3Board, g3Sub, hdPhysics, hdParticles, hdGrass, hdPresent, g3Get, hdStart, hdInit, hdSize, e3Init, g3FP, hdAdapt};
})()
