import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Sky } from 'three/addons/objects/Sky.js';

/* =========================================================================
   1. CONSTANTES GEOMÉTRICAS E FÍSICAS
   ========================================================================= */
const H = 12;                                   // altura da árvore [m]
const R_TIE = (2 / 3) * H;                      // amarração: 8 m acima da dobradiça
const ANCHOR = new THREE.Vector3(8, 0, 0);      // P_solo (olhal da estaca)
const L_ROPE = Math.hypot(ANCHOR.x, R_TIE);     // ≈ 11,314 m
const GROUND = -0.30;                           // cota do terreno na área de trabalho
const DEG = Math.PI / 180;

/* ---- Espécie (seletor na interface, troca SEM recarregar a página) ----
   As duas espécies são montadas ao abrir; o seletor só alterna a visível e
   atualiza as constantes abaixo. A geometria-base (dobradiça, 2/3 H, estaca,
   L, 90°) é idêntica; mudam o visual, os raios (que dimensionam a boca de
   corte) e a distribuição de massa. */
const SPECIES_DEF = {
  // Gerivá (Syagrus romanzoffiana): estipe fino e quase cilíndrico, copa pesada no topo
  geriva: { rBase: 0.21, rTop: 0.17, mTrunk: 420, mCrown: 230, hCrown: 11.8,
    thetaImpact: 91.0, crownFrom: 9.5, crownReach: 15.5, crownWide: 3.2,
    baseCam: { pos: [1.3, 0.42, 1.5], tgt: [0, 0.1, 0] },
    geralCam: { pos: [18, 8.5, 21], tgt: [2.5, 4.5, 5] } },
  // Árvore folhosa genérica: tronco cônico, copa distribuída
  arvore: { rBase: 0.38, rTop: 0.11, mTrunk: 650, mCrown: 280, hCrown: 9.5,
    thetaImpact: 89.2, crownFrom: 5, crownReach: 13, crownWide: 2.4,
    baseCam: { pos: [1.9, 0.5, 2.1], tgt: [0, 0.12, 0] },
    geralCam: { pos: [17, 7, 20], tgt: [2.5, 3, 5] } }
};
const G = 9.81;
const DAMP = 0.05;                              // amortecimento (ar + fibras)
const BACK_Y = 0.03;                            // corte de abate ligeiramente acima do piso
let IS_PALM, SP, R_BASE, R_TOP, NOTCH_TOP, NOTCH_OUT, NOTCH_APEX, HINGE_BACK,
    M_TRUNK, M_CROWN, H_CROWN, I_HINGE, K_GRAV, THETA_IMPACT, KERF_MAX;
function setSpeciesConsts(key) {
  IS_PALM = key === 'geriva'; SP = SPECIES_DEF[key];
  R_BASE = SP.rBase; R_TOP = SP.rTop;                       // raios do tronco/estipe
  // Parâmetros do corte (proporcionais ao raio; dobradiça ≈ origem)
  NOTCH_TOP = R_BASE * 1.45;                                // altura do corte superior na face
  NOTCH_OUT = R_BASE + 0.08;                                // além da casca
  NOTCH_APEX = R_BASE * 0.4;                                // vértice: profundidade ≈ 30% do diâmetro
  HINGE_BACK = R_BASE * 0.16;                               // fim do corte de abate -> dobradiça ≈ 12% do diâmetro
  KERF_MAX = Math.PI - Math.acos(HINGE_BACK / R_BASE);      // fenda do corte de abate até a dobradiça
  // Massa/inércia (tronco = haste uniforme; copa = massa concentrada em h_c)
  M_TRUNK = SP.mTrunk; M_CROWN = SP.mCrown; H_CROWN = SP.hCrown;
  I_HINGE = M_TRUNK * H * H / 3 + M_CROWN * H_CROWN * H_CROWN;
  K_GRAV = G * (M_TRUNK * H / 2 + M_CROWN * H_CROWN) / I_HINGE;   // [1/s²]
  THETA_IMPACT = SP.thetaImpact * DEG;                      // contato com o solo (estipe fino desce um pouco além de 90°)
}
const START_SPECIES = new URLSearchParams(location.search).get('especie') === 'geriva' ? 'geriva' : 'arvore';
setSpeciesConsts(START_SPECIES);

// Linha do tempo (segundos de simulação)
const TL = { notchStart: 3.5, notchEnd: 7.5, backStart: 8.0, backEnd: 11.5, fallStart: 11.7 };

const IS_MOBILE = matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 600;

/* =========================================================================
   2. UTILITÁRIOS (RNG com semente, ruído, smoothstep, rótulos)
   ========================================================================= */
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rand = mulberry32(20261212);
const rr = (a, b) => a + (b - a) * rand();
const clamp01 = v => Math.min(1, Math.max(0, v));
const smooth = v => { v = clamp01(v); return v * v * (3 - 2 * v); };
const sstep = (a, b, x) => smooth((x - a) / (b - a));
const fmt = (v, d = 2) => v.toFixed(d).replace('.', ',');

// Ruído de valor 2D + fBm (relevo do terreno)
const PERM = new Uint8Array(512); { const p = [...Array(256).keys()].sort(() => rand() - 0.5); for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const hash = (x, y) => PERM[(PERM[x & 255] + y) & 511] / 255;
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; };

/* =========================================================================
   3. TEXTURAS PROCEDURAIS (Canvas)
   ========================================================================= */
function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
// Casca: sulcos verticais, placas e fissuras
function drawBark(g, w, h) {
  g.fillStyle = '#5a4331'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 2600; i++) {
    const x = rand() * w, y = rand() * h, len = rr(15, 110), lw = rr(1, 5), l = rr(-28, 22);
    g.strokeStyle = `rgba(${90 + l},${68 + l},${48 + l},${rr(0.25, 0.8)})`;
    g.lineWidth = lw; g.beginPath(); g.moveTo(x, y);
    g.bezierCurveTo(x + rr(-4, 4), y + len * 0.3, x + rr(-4, 4), y + len * 0.6, x + rr(-3, 3), y + len); g.stroke();
  }
  for (let i = 0; i < 380; i++) {                      // fissuras escuras profundas
    const x = rand() * w, y = rand() * h, len = rr(30, 160);
    g.strokeStyle = `rgba(20,13,8,${rr(0.5, 0.9)})`; g.lineWidth = rr(1.5, 3.5);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-6, 6), y + len); g.stroke();
  }
  for (let i = 0; i < 120; i++) {                      // líquen/musgo
    g.fillStyle = `rgba(${rr(110, 150)},${rr(130, 160)},${rr(80, 100)},${rr(0.08, 0.25)})`;
    g.beginPath(); g.arc(rand() * w, rand() * h, rr(3, 12), 0, 7); g.fill();
  }
}
// Estipe do gerivá: cinza, fibras finas e anéis (cicatrizes das folhas caídas)
function drawStipe(g, w, h) {
  g.fillStyle = '#8e8c82'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1800; i++) {
    const l = rr(-30, 25);
    g.strokeStyle = `rgba(${142 + l},${140 + l},${130 + l},${rr(0.2, 0.6)})`; g.lineWidth = rr(0.6, 1.8);
    const x = rand() * w, y = rand() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-1, 1), y + rr(6, 26)); g.stroke();
  }
  for (let k = 0; k < 3; k++) {                       // 3 anéis por ladrilho (≈ 12 cm entre anéis)
    const y0 = (k + 0.5) * h / 3 + rr(-5, 5), ph = rand() * 6;
    for (let x = 0; x < w; x += 2) {
      const y = y0 + Math.sin(x / w * Math.PI * 4 + ph) * 3;
      g.fillStyle = 'rgba(52,50,44,.75)'; g.fillRect(x, y, 2, rr(2.5, 5));
      g.fillStyle = 'rgba(196,194,182,.45)'; g.fillRect(x, y - 3, 2, 2.5);
    }
  }
  for (let i = 0; i < 70; i++) {                      // líquens claros
    g.fillStyle = `rgba(${rr(190, 225)},${rr(195, 220)},${rr(170, 190)},${rr(0.1, 0.3)})`;
    g.beginPath(); g.arc(rand() * w, rand() * h, rr(2, 9), 0, 7); g.fill();
  }
}
// Seção do estipe (monocotiledônea): sem anéis, feixes fibrosos espalhados
function drawPalmEnd(g, w, h, rim = true) {
  const cx = w / 2, cy = h / 2, R = w * 0.47;
  g.fillStyle = rim ? '#3a3631' : '#d8c49c'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#d8c49c'; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
  for (let i = 0; i < 2600; i++) {                    // feixes vasculares: mais densos na periferia
    const r = R * Math.pow(rand(), 0.45), a = rand() * 7;
    g.fillStyle = `rgba(${rr(90, 130)},${rr(70, 95)},${rr(45, 60)},${rr(0.5, 0.9)})`;
    g.beginPath(); g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, rr(0.6, 1.6), 0, 7); g.fill();
  }
  if (rim) { g.strokeStyle = '#6f6b62'; g.lineWidth = w * 0.03; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke(); }
}
// Topo do toco / seção do tronco: anéis de crescimento
function drawEndGrain(g, w, h) {
  const cx = w / 2, cy = h / 2;
  g.fillStyle = '#3d2a1c'; g.fillRect(0, 0, w, h);
  for (let r = w * 0.47; r > 1; r -= rr(2.5, 5.5)) {
    const l = rr(-14, 14) + (r / w) * 20;
    g.fillStyle = `rgb(${222 + l},${184 + l},${128 + l})`;
    g.beginPath(); g.ellipse(cx + rr(-1.5, 1.5), cy + rr(-1.5, 1.5), r, r * rr(0.97, 1.0), 0, 0, 7); g.fill();
    g.strokeStyle = 'rgba(150,100,55,.55)'; g.lineWidth = 1; g.stroke();
  }
  g.strokeStyle = '#2b1d12'; g.lineWidth = w * 0.045;             // casca na borda
  g.beginPath(); g.arc(cx, cy, w * 0.48, 0, 7); g.stroke();
  for (let i = 0; i < 40; i++) {                                     // marcas de serra
    g.strokeStyle = 'rgba(120,80,40,.15)'; g.lineWidth = 2;
    const y = rand() * h; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + rr(-8, 8)); g.stroke();
  }
}
// Madeira fresca (faces internas do entalhe)
function drawFreshWood(g, w, h) {
  g.fillStyle = '#e2bd86'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 300; i++) {
    g.strokeStyle = `rgba(170,120,70,${rr(0.08, 0.3)})`; g.lineWidth = rr(0.5, 2);
    const x = rand() * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + rr(-5, 5), h); g.stroke();
  }
}
// Folhas: cacho de folhas com nervura em fundo transparente
function drawLeaves(g, w, h) {
  for (let i = 0; i < 11; i++) {
    const x = rr(0.2, 0.8) * w, y = rr(0.2, 0.8) * h, a = rr(0, Math.PI * 2), s = rr(0.12, 0.2) * w;
    g.save(); g.translate(x, y); g.rotate(a);
    const gr = rr(-20, 20);
    g.fillStyle = `rgb(${52 + gr},${105 + gr * 1.2},${38 + gr * 0.5})`;
    g.beginPath(); g.ellipse(0, 0, s, s * 0.45, 0, 0, 7); g.fill();
    g.strokeStyle = 'rgba(20,50,15,.6)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-s, 0); g.lineTo(s, 0); g.stroke();
    g.restore();
  }
}
// Tufo de capim
function drawGrass(g, w, h) {
  for (let i = 0; i < 46; i++) {
    const x = rr(0.15, 0.85) * w, top = rr(0.05, 0.5) * h, bend = rr(-14, 14), gr = rr(-25, 25);
    g.strokeStyle = `rgb(${92 + gr},${122 + gr},${52 + gr * 0.4})`; g.lineWidth = rr(1.5, 3);
    g.beginPath(); g.moveTo(x, h); g.quadraticCurveTo(x + bend * 0.3, (h + top) / 2, x + bend, top); g.stroke();
  }
}
// Solo neutro (a cor vem das cores de vértice: terra × capim)
function drawSoil(g, w, h) {
  g.fillStyle = '#b8b0a2'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const l = rr(-60, 50);
    g.fillStyle = `rgba(${170 + l},${162 + l},${148 + l},${rr(0.2, 0.7)})`;
    g.fillRect(rand() * w, rand() * h, rr(1, 3.5), rr(1, 3.5));
  }
  for (let i = 0; i < 260; i++) {                                     // pedriscos
    g.fillStyle = `rgba(${rr(200, 240)},${rr(195, 230)},${rr(185, 215)},.55)`;
    g.beginPath(); g.ellipse(rand() * w, rand() * h, rr(1.5, 4), rr(1, 3), rand() * 3, 0, 7); g.fill();
  }
}
// Corda trançada amarela/laranja
function drawRope(g, w, h) {
  g.fillStyle = '#f2b01e'; g.fillRect(0, 0, w, h);
  for (let y = -w; y < h + w; y += 10) {
    g.strokeStyle = '#d0671a'; g.lineWidth = 3.5; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + w * 0.9); g.stroke();
    g.strokeStyle = 'rgba(80,40,0,.45)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y + 5); g.lineTo(w, y + 5 + w * 0.9); g.stroke();
  }
}
// Sprite macio (partículas)
function drawSoftDot(g, w, h) {
  const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}

/* =========================================================================
   4. RENDERIZADOR, CENA, CÉU, LUZ
   ========================================================================= */
const container = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, IS_MOBILE ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.72;
renderer.localClippingEnabled = true;
container.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(innerWidth, innerHeight);
Object.assign(labelRenderer.domElement.style, { position: 'absolute', top: '0', pointerEvents: 'none' });
container.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb9c9d6, 0.0085);

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 4000);
camera.position.set(17, 7, 20);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(2.5, 3, 5);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 0.6;
controls.maxDistance = 120;

// Céu atmosférico (modelo de Preetham) + direção do sol
const SUN_DIR = new THREE.Vector3(-0.55, 0.62, 0.56).normalize();
const sky = new Sky();
sky.scale.setScalar(3000);
sky.material.uniforms.turbidity.value = 6;
sky.material.uniforms.rayleigh.value = 1.6;
sky.material.uniforms.mieCoefficient.value = 0.005;
sky.material.uniforms.mieDirectionalG.value = 0.8;
sky.material.uniforms.sunPosition.value.copy(SUN_DIR);
scene.add(sky);

scene.add(new THREE.HemisphereLight(0xcfe2ff, 0x5c4a30, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 3.2);
sun.position.copy(SUN_DIR).multiplyScalar(40).add(new THREE.Vector3(3, 0, 5));
sun.target.position.set(3, 0, 5);
sun.castShadow = true;
sun.shadow.mapSize.setScalar(IS_MOBILE ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 100 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

/* Vento: uniformes compartilhados injetados nos shaders da vegetação */
const windU = { uTime: { value: 0 }, uWind: { value: 1 } };
function addWind(mat, amp) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = windU.uTime; sh.uniforms.uWind = windU.uWind;
    sh.vertexShader = 'uniform float uTime; uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 ip = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
      #else
        vec3 ip = vec3(0.0);
      #endif
      float w = sin(uTime * 1.7 + ip.x * 0.6 + ip.z * 0.45) * 0.6 + sin(uTime * 3.3 + ip.y * 1.7 + ip.x) * 0.4;
      float k = uWind * ${amp.toFixed(3)} * (position.y + 0.5);
      transformed.x += w * k; transformed.z += w * k * 0.6;`);
  };
}

/* =========================================================================
   5. TERRENO (relevo sutil fora da área de trabalho, que é plana)
   ========================================================================= */
function workDist(x, z) {                 // distância até o retângulo de trabalho
  const dx = Math.max(-5 - x, 0, x - 11), dz = Math.max(-12 - z, 0, z - 16);
  return Math.hypot(dx, dz);
}
function terrainH(x, z) {
  const k = sstep(2, 22, workDist(x, z));
  return GROUND + k * ((fbm(x * 0.035 + 7, z * 0.035 + 3) - 0.45) * 7 + fbm(x * 0.15, z * 0.15) * 0.6);
}
{
  const SIZE = 260, SEG = IS_MOBILE ? 140 : 220;
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const cGrass = new THREE.Color(0x6f8a3d), cGrass2 = new THREE.Color(0x8c9a4a), cDirt = new THREE.Color(0x9a7b58), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + 3, z = pos.getZ(i) + 5;
    pos.setXYZ(i, x, terrainH(x, z), z);
    // área de trabalho pisoteada/terra exposta (toco, estaca e faixa de queda)
    const dirt = 1 - sstep(0.5, 4.5, workDist(x, z) + fbm(x * 0.4, z * 0.4) * 3 - 1.5);
    const near = Math.max(1 - sstep(0.6, 2.8, Math.hypot(x, z)), 1 - sstep(0.4, 1.8, Math.hypot(x - 8, z)));
    c.copy(cGrass).lerp(cGrass2, fbm(x * 0.08, z * 0.08)).lerp(cDirt, Math.max(dirt * 0.4, near));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const soil = canvasTex(512, 512, drawSoil, { repeat: [90, 90] });
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: soil, vertexColors: true, roughness: 1 }));
  ground.receiveShadow = true;
  scene.add(ground);
}

/* Capim instanciado (tufos em cruz) — mais ralo na área de trabalho */
{
  const tex = canvasTex(128, 128, drawGrass, { repeat: [1, 1] });
  const blade = new THREE.PlaneGeometry(0.7, 0.45); blade.translate(0, 0.22, 0);
  const b2 = blade.clone().rotateY(Math.PI / 2);
  const geo = mergeGeos([blade, b2]);
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 1 });
  addWind(mat, 0.09);
  const N = IS_MOBILE ? 2600 : 7000;
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  let n = 0;
  while (n < N) {
    const r = Math.sqrt(rand()) * 75, a = rand() * Math.PI * 2;
    const x = 3 + Math.cos(a) * r, z = 5 + Math.sin(a) * r;
    if (workDist(x, z) < 0.5 && rand() > 0.12) continue;                // pouca vegetação na área limpa
    if (Math.hypot(x, z) < 0.9 || Math.hypot(x - 8, z) < 0.6) continue;
    p.set(x, terrainH(x, z) - 0.02, z);
    q.setFromEuler(new THREE.Euler(0, rand() * Math.PI, 0));
    const sc = rr(0.6, 1.5); s.set(sc, sc * rr(0.7, 1.4), sc);
    mesh.setMatrixAt(n++, m.compose(p, q, s));
  }
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  scene.add(mesh);
}

/* Árvores e arbustos ao fundo (instanciados, baixo custo) */
{
  const N = IS_MOBILE ? 50 : 90;
  const trunkG = new THREE.CylinderGeometry(0.15, 0.28, 1, 7); trunkG.translate(0, 0.5, 0);
  const crownG = new THREE.IcosahedronGeometry(1, 1);
  const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 1 }), N);
  const crowns = new THREE.InstancedMesh(crownG, new THREE.MeshStandardMaterial({ color: 0x3d6130, roughness: 1, flatShading: true }), N * 2);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const a = rand() * Math.PI * 2, r = rr(46, 115), x = 3 + Math.cos(a) * r, z = 5 + Math.sin(a) * r, y = terrainH(x, z);
    const h = rr(6, 14);
    trunks.setMatrixAt(i, m.compose(new THREE.Vector3(x, y - 0.2, z), q, new THREE.Vector3(1, h * 0.7, 1)));
    for (let k = 0; k < 2; k++) {
      const s = rr(2.2, 4) * (1 - k * 0.3);
      q.setFromEuler(new THREE.Euler(0, rand() * 6, 0));
      crowns.setMatrixAt(i * 2 + k, m.compose(new THREE.Vector3(x + rr(-0.8, 0.8), y + h * (0.72 + k * 0.22), z + rr(-0.8, 0.8)), q,
        new THREE.Vector3(s, s * rr(0.8, 1.1), s)));
      crowns.setColorAt(i * 2 + k, c.setHSL(rr(0.22, 0.3), rr(0.3, 0.45), rr(0.3, 0.42)));
      q.identity();
    }
  }
  trunks.castShadow = crowns.castShadow = false;
  trunks.computeBoundingSphere(); crowns.computeBoundingSphere();
  scene.add(trunks, crowns);
  // arbustos médios
  const NB = IS_MOBILE ? 30 : 60;
  const bushes = new THREE.InstancedMesh(crownG, new THREE.MeshStandardMaterial({ color: 0x4d6b34, roughness: 1, flatShading: true }), NB);
  for (let i = 0; i < NB; i++) {
    let x, z; do { const a = rand() * 6.283, r = rr(12, 32); x = 3 + Math.cos(a) * r; z = 5 + Math.sin(a) * r; } while (workDist(x, z) < 3);
    const s = rr(0.5, 1.3);
    bushes.setMatrixAt(i, m.compose(new THREE.Vector3(x, terrainH(x, z) + s * 0.3, z), q, new THREE.Vector3(s * 1.3, s * 0.8, s * 1.2)));
    bushes.setColorAt(i, c.setHSL(rr(0.22, 0.29), 0.38, rr(0.3, 0.4)));
  }
  bushes.castShadow = true; bushes.receiveShadow = true;
  bushes.computeBoundingSphere();
  scene.add(bushes);
}

/** Junta geometrias simples (posição/normal/uv) em uma só. */
function mergeGeos(geos) {
  const out = new THREE.BufferGeometry(), attrs = ['position', 'normal', 'uv'], data = {};
  attrs.forEach(a => data[a] = []);
  const idx = []; let off = 0;
  geos.forEach(g => {
    attrs.forEach(a => data[a].push(...g.attributes[a].array));
    const ix = g.index ? g.index.array : [...Array(g.attributes.position.count).keys()];
    ix.forEach(i => idx.push(i + off));
    off += g.attributes.position.count;
  });
  out.setAttribute('position', new THREE.Float32BufferAttribute(data.position, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(data.normal, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
  out.setIndex(idx);
  return out;
}

/* =========================================================================
   6. ÁRVORE: TOCO + RAÍZES (fixos) e TRONCO + GALHOS + COPA (giram na dobradiça)
   ========================================================================= */
/* ---- Grupo que gira na dobradiça (eixo X na origem) ---- */
const treePivot = new THREE.Group();
scene.add(treePivot);

/* Entalhe direcional via 3 planos de recorte em modo interseção (cunha):
   y > piso, z > vértice e abaixo do teto inclinado.  O piso da boca é o topo do toco. */
const notchLocal = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];
const notchWorld = notchLocal.map(p => p.clone());
function setNotch(apexZ) {
  const slope = NOTCH_TOP / Math.max(1e-4, NOTCH_OUT - apexZ);
  notchLocal[0].set(new THREE.Vector3(0, -1, 0), -0.002);                 // y > −0,002
  notchLocal[1].set(new THREE.Vector3(0, 0, -1), apexZ);                  // z > vértice
  notchLocal[2].set(new THREE.Vector3(0, 1, -slope), slope * apexZ).normalize(); // abaixo do teto
}
setNotch(NOTCH_OUT + 0.01);
const clipOpts = { clippingPlanes: notchWorld, clipIntersection: true, clipShadows: true };

// Fenda do corte de abate (kerf): faixa escura que avança pela casca a partir de −Z
const kerfMat = new THREE.MeshBasicMaterial({ color: 0x120c07, side: THREE.DoubleSide });
const kerf = new THREE.Mesh(new THREE.BufferGeometry(), kerfMat);
treePivot.add(kerf);
function setKerf(k) {
  kerf.visible = k > 0.001;
  if (!kerf.visible) return;
  const half = KERF_MAX * k;
  kerf.geometry.dispose();
  kerf.geometry = new THREE.CylinderGeometry(R_BASE * 1.075, R_BASE * 1.075, 0.016, 32, 1, true, Math.PI - half, half * 2);
  kerf.geometry.translate(0, BACK_Y, 0);
}


/* ---- Montagem de UMA espécie (toco/raízes fixos + tronco/copa/amarração que giram) ----
   Chamada uma vez para cada espécie; as constantes globais (raios etc.) são
   ajustadas por setSpeciesConsts antes da montagem. */
const UP = new THREE.Vector3(0, 1, 0);
const ropeTex = canvasTex(64, 256, drawRope, { repeat: [1, L_ROPE * 5] });
const ropeMat = new THREE.MeshStandardMaterial({ map: ropeTex, roughness: 0.7 });
function buildSpecies(key) {
  setSpeciesConsts(key);
  const stumpGroup = new THREE.Group(); scene.add(stumpGroup);
  const pivotGroup = new THREE.Group(); treePivot.add(pivotGroup);
  const barkTex = IS_PALM ? canvasTex(256, 256, drawStipe, { repeat: [2, 33] }) : canvasTex(256, 512, drawBark, { repeat: [3, 7] });
  const endTex = canvasTex(256, 256, IS_PALM ? drawPalmEnd : drawEndGrain);
  const freshTex = IS_PALM ? canvasTex(128, 128, (g, w, h) => drawPalmEnd(g, w, h, false), { repeat: [2, 2] })
                           : canvasTex(128, 128, drawFreshWood, { repeat: [2, 2] });
  const barkBranchTex = barkTex.clone(); barkBranchTex.repeat.set(1, 2); barkBranchTex.needsUpdate = true;

  // Perturbação radial (tronco "orgânico"); mesma função para toco e tronco => emenda perfeita
  const barkPerturb = IS_PALM
    ? (a, y) => 1 + 0.012 * Math.sin(a * 3 + y * 0.5) + 0.012 * (vnoise(a * 2, y * 0.8) - 0.5)   // estipe liso
    : (a, y) => 1 + 0.035 * Math.sin(a * 5 + y * 0.6) + 0.025 * Math.sin(a * 11 - y * 1.7) + 0.02 * (vnoise(a * 2, y * 0.8) - 0.5);
  function perturbCylinder(geo, extra = () => 1) {
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r = Math.hypot(x, z);
      if (r < 1e-4) continue;
      const a = Math.atan2(x, z), k = barkPerturb(a, y) * extra(a, y);
      p.setX(i, x * k); p.setZ(i, z * k);
    }
    geo.computeVertexNormals();
  }

  /* ---- Toco (do terreno até o plano de corte y = 0) com alargamento das raízes ---- */
  const stumpGeo = new THREE.CylinderGeometry(R_BASE, R_BASE * 1.25, 0.55, 32, 6);
  stumpGeo.translate(0, -0.275, 0);
  perturbCylinder(stumpGeo, IS_PALM
    ? (a, y) => 1 + Math.max(0, -y - 0.04) * 1.5                                   // bulbo da base da palmeira
    : (a, y) => 1 + Math.max(0, -y - 0.1) * 0.9 * (0.5 + 0.5 * Math.max(0, Math.sin(a * 5 + 1))));
  const stumpTex = barkTex.clone(); stumpTex.repeat.set(IS_PALM ? 2 : 3, IS_PALM ? 2 : 0.4); stumpTex.needsUpdate = true;
  const stumpBark = new THREE.MeshStandardMaterial({ map: stumpTex, bumpMap: stumpTex, bumpScale: 1.5, roughness: 0.95 });
  const endMat = new THREE.MeshStandardMaterial({ map: endTex, roughness: 0.85 });
  const stump = new THREE.Mesh(stumpGeo, [stumpBark, endMat, stumpBark]);
  stump.castShadow = stump.receiveShadow = true;
  stumpGroup.add(stump);
  // Raízes superficiais (árvore) ou cabeleira de raízes finas na base (palmeira)
  if (IS_PALM) {
    const rootMat = new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 1 });
    for (let i = 0; i < 48; i++) {
      const a = rand() * Math.PI * 2, l = rr(0.12, 0.26);
      const g = new THREE.CylinderGeometry(0.006, 0.014, l, 5); g.translate(0, l / 2, 0);
      const r = new THREE.Mesh(g, rootMat);
      r.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.sin(a), -rr(0.9, 1.8), Math.cos(a)).normalize());
      r.position.set(Math.sin(a) * R_BASE * 1.35, GROUND + rr(0.0, 0.07), Math.cos(a) * R_BASE * 1.35);
      stumpGroup.add(r);
    }
  }
  for (let i = 0; i < (IS_PALM ? 0 : 6); i++) {
    const a = i / 6 * Math.PI * 2 + rr(-0.25, 0.25), len = rr(0.7, 1.3), r0 = rr(0.1, 0.15);
    // raiz em dois trechos: sai do toco inclinada e mergulha no solo
    const seg = [[0.25, -0.05, len * 0.45, r0, r0 * 0.6], [0, -0.32, len * 0.6, r0 * 0.6, 0.015]];
    let start = new THREE.Vector3(Math.sin(a) * 0.28, GROUND + 0.1, Math.cos(a) * 0.28);
    seg.forEach(([up, down, l, rb, rt]) => {
      const g = new THREE.CylinderGeometry(rt, rb, l, 7, 1); g.translate(0, l / 2, 0);
      const root = new THREE.Mesh(g, stumpBark);
      const dir = new THREE.Vector3(Math.sin(a), down - up * 0.4, Math.cos(a)).normalize();
      root.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      root.position.copy(start);
      root.castShadow = root.receiveShadow = true;
      stumpGroup.add(root);
      start = start.clone().addScaledVector(dir, l * 0.95);
    });
  }


  const logGeo = new THREE.CylinderGeometry(R_TOP, R_BASE, H, IS_PALM ? 24 : 32, 48);
  logGeo.translate(0, H / 2, 0);
  perturbCylinder(logGeo);
  const logBark = new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkTex, bumpScale: 1.5, roughness: 0.95, ...clipOpts });
  const logEnd = new THREE.MeshStandardMaterial({ map: endTex, roughness: 0.85, ...clipOpts });
  const log = new THREE.Mesh(logGeo, [logBark, logEnd, logEnd]);
  log.castShadow = log.receiveShadow = true;
  pivotGroup.add(log);
  // Interior visto pela boca de corte: madeira fresca (faces internas)
  const logInner = new THREE.Mesh(logGeo, new THREE.MeshStandardMaterial({ map: freshTex, side: THREE.BackSide, roughness: 0.8, ...clipOpts }));
  pivotGroup.add(logInner);


  /* ---- Copa: grupo que balança ao vento e "acomoda" no impacto ---- */
  const crown = new THREE.Group();
  pivotGroup.add(crown);
  const crownMats = [];                     // materiais que ficam translúcidos no Raio-X
  if (IS_PALM) buildPalmCrown(); else buildTreeCrown();

  /* ---- Árvore folhosa: galhos + folhagem orgânica instanciada ---- */
  function buildTreeCrown() {
  const branchMat = new THREE.MeshStandardMaterial({ map: barkBranchTex, roughness: 0.95 });
  const leafTex = canvasTex(128, 128, drawLeaves);
  const leafMat = new THREE.MeshStandardMaterial({ map: leafTex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.85 });
  addWind(leafMat, 0.06);
  const leafSpots = [];                     // centros de cachos de folhas
  function addBranch(start, dir, len, r0, depth) {
    const g = new THREE.CylinderGeometry(r0 * 0.35, r0, len, 7, 2); g.translate(0, len / 2, 0);
    const b = new THREE.Mesh(g, branchMat);
    b.position.copy(start); b.quaternion.setFromUnitVectors(UP, dir);
    b.castShadow = true;
    crown.add(b);
    const tip = start.clone().addScaledVector(dir, len);
    leafSpots.push({ p: tip, r: depth === 0 ? 1.0 : 0.8 });
    if (depth === 0) {
      leafSpots.push({ p: start.clone().addScaledVector(dir, len * 0.6), r: 0.75 });
      for (let k = 0; k < 2; k++) {
        const s = start.clone().addScaledVector(dir, len * rr(0.45, 0.75));
        const d2 = dir.clone().add(new THREE.Vector3(rr(-0.8, 0.8), rr(0.1, 0.6), rr(-0.8, 0.8))).normalize();
        addBranch(s, d2, len * rr(0.35, 0.55), r0 * 0.5, 1);
      }
    }
  }
  for (let i = 0; i < 13; i++) {
    let y = 4.6 + (i / 12) * 6.6 + rr(-0.3, 0.3);
    if (Math.abs(y - R_TIE) < 0.45) y += 0.9;                  // libera a região da amarração
    let az = i * 2.399 + rr(-0.3, 0.3);
    // evita galhos na direção da corda (+X) perto da amarração
    if (Math.abs(y - R_TIE) < 1.6 && Math.cos(az) > 0.75) az += 1.2;
    const el = rr(48, 72) * DEG * (1 - (y - 4.6) / 14);
    const dir = new THREE.Vector3(Math.sin(az) * Math.sin(el), Math.cos(el), Math.cos(az) * Math.sin(el)).normalize();
    const rTrunk = R_BASE + (R_TOP - R_BASE) * (y / H);
    const start = new THREE.Vector3(Math.sin(az) * rTrunk * 0.6, y, Math.cos(az) * rTrunk * 0.6);
    addBranch(start, dir, rr(2.0, 3.3) * (1 - (y - 4.6) / 16), rr(0.08, 0.12) * (1 - (y - 4.6) / 14), 0);
  }
  leafSpots.push({ p: new THREE.Vector3(0, 11.9, 0), r: 1.2 }, { p: new THREE.Vector3(0, 10.8, 0), r: 1.3 });
  {
    const per = IS_MOBILE ? 26 : 44;
    const N = leafSpots.length * per;
    const leafGeo = new THREE.PlaneGeometry(0.75, 0.75);
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, N);
    leaves.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.42 });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), c = new THREE.Color();
    let n = 0;
    leafSpots.forEach(s => {
      for (let k = 0; k < per; k++) {
        v.set(rr(-1, 1), rr(-0.6, 1), rr(-1, 1)).normalize().multiplyScalar(s.r * Math.cbrt(rand()) * 1.25).add(s.p);
        q.setFromEuler(new THREE.Euler(rand() * 6.28, rand() * 6.28, rand() * 6.28));
        const sc = rr(0.7, 1.35);
        leaves.setMatrixAt(n, m.compose(v, q, new THREE.Vector3(sc, sc, sc)));
        leaves.setColorAt(n++, c.setHSL(rr(0.22, 0.3), rr(0.35, 0.55), rr(0.42, 0.62)));
      }
    });
    leaves.castShadow = true; leaves.receiveShadow = true;
    leaves.computeBoundingSphere();
    crown.add(leaves);
  }

  crownMats.push({ mat: leafMat, op: 0.3, alpha: 0.42 }, { mat: branchMat, op: 0.45 });
  }

  /* ---- Gerivá: bainhas, folhas pinadas arqueadas (folíolos em vários planos),
          folhas secas pendentes e cachos de coquinhos alaranjados ---- */
  function buildPalmCrown() {
    const TOP = H + 0.55;                                   // inserção das folhas (acima do estipe)
    const sheathTex = barkTex.clone(); sheathTex.repeat.set(2, 3); sheathTex.needsUpdate = true;
    const sheathMat = new THREE.MeshStandardMaterial({ map: sheathTex, color: 0x9a8f70, roughness: 1 });
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(R_TOP * 1.45, R_TOP * 1.08, 1.1, 16), sheathMat);
    shaft.position.y = H + 0.1; shaft.castShadow = true; crown.add(shaft);

    const rachisMat = new THREE.MeshStandardMaterial({ color: 0x9a9a52, roughness: 0.8 });
    const deadMat = new THREE.MeshStandardMaterial({ color: 0x7a5f3c, roughness: 1 });
    const leafletMat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.7 });
    addWind(leafletMat, 0.05);
    crownMats.push({ mat: leafletMat, op: 0.3 }, { mat: rachisMat, op: 0.45 }, { mat: deadMat, op: 0.45 }, { mat: sheathMat, op: 0.5 });

    // folíolo lanceolado (comprimento 1 ao longo de +X; escalado por instância)
    const ls = new THREE.Shape();
    ls.moveTo(0, 0); ls.quadraticCurveTo(0.3, 0.028, 1, 0); ls.quadraticCurveTo(0.3, -0.028, 0, 0);
    const leafletGeo = new THREE.ShapeGeometry(ls, 4);

    const fronds = [];
    const NF = 18;
    for (let i = 0; i < NF; i++)                           // verdes: das centrais (eretas) às externas (arqueadas)
      fronds.push({ az: i * 2.39996 + rr(-0.15, 0.15), e0: (12 + 88 * (i / (NF - 1)) + rr(-5, 5)) * DEG, L: rr(2.7, 3.4), dead: false });
    for (let i = 0; i < 3; i++)                            // secas, pendentes junto ao estipe
      fronds.push({ az: rr(0, 6.28), e0: rr(150, 165) * DEG, L: rr(2.2, 2.8), dead: true });

    const perPos = IS_MOBILE ? 2 : 4;
    const est = fronds.reduce((n, f) => n + Math.ceil(f.L / 0.045) * perPos, 0);
    const leaflets = new THREE.InstancedMesh(leafletGeo, leafletMat, est);
    const m = new THREE.Matrix4(), c = new THREE.Color();
    const T = new THREE.Vector3(), B = new THREE.Vector3(), N = new THREE.Vector3(), d = new THREE.Vector3(),
          xa = new THREE.Vector3(), ya = new THREE.Vector3(), za = new THREE.Vector3();
    let n = 0;
    fronds.forEach(f => {
      const hd = new THREE.Vector3(Math.sin(f.az), 0, Math.cos(f.az));
      const droop = f.dead ? 0.02 : 0.07 + 0.1 * (f.e0 / (100 * DEG));
      const pts = [];
      for (let k = 0; k <= 24; k++) {                      // ráquis: parábola arqueada
        const sLen = (k / 24) * f.L;
        pts.push(new THREE.Vector3(0, TOP, 0).addScaledVector(hd, 0.12 + sLen * Math.sin(f.e0))
          .addScaledVector(UP, sLen * Math.cos(f.e0) - droop * sLen * sLen));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const rach = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, f.dead ? 0.018 : 0.022, 5), f.dead ? deadMat : rachisMat);
      rach.castShadow = true; crown.add(rach);
      for (let t = 0.1; t < 0.985; t += 0.045 / f.L) {
        if (f.dead && rand() < 0.45) continue;
        const p = curve.getPoint(t); curve.getTangent(t, T);
        B.crossVectors(T, UP); if (B.lengthSq() < 1e-4) B.copy(hd).cross(UP); B.normalize();
        N.crossVectors(B, T).normalize();
        const len = (f.dead ? 0.5 : 0.78) * (0.3 + 0.7 * Math.sin(Math.PI * Math.min(1, (t - 0.02) / 1.0)));
        for (let q = 0; q < perPos; q++) {
          const side = q % 2 ? 1 : -1;
          const phi = (perPos === 2 ? 15 : (q < 2 ? 32 : -12)) * DEG + rr(-8, 8) * DEG;   // plumosa: folíolos em planos diferentes
          d.copy(B).multiplyScalar(side * Math.cos(phi)).addScaledVector(N, Math.sin(phi))
            .addScaledVector(T, 0.45).addScaledVector(UP, f.dead ? -0.9 : -0.25 - 0.35 * t).normalize();
          xa.copy(d); za.crossVectors(xa, T); if (za.lengthSq() < 1e-4) za.copy(N); za.normalize(); ya.crossVectors(za, xa);
          m.makeBasis(xa, ya, za).scale(new THREE.Vector3(len * rr(0.85, 1.1), 1, 1)).setPosition(p);
          if (n < est) {
            leaflets.setMatrixAt(n, m);
            leaflets.setColorAt(n++, f.dead ? c.setHSL(rr(0.07, 0.1), 0.45, rr(0.3, 0.42)) : c.setHSL(rr(0.23, 0.27), rr(0.4, 0.55), rr(0.26, 0.4)));
          }
        }
      }
    });
    leaflets.count = n;
    leaflets.castShadow = true; leaflets.receiveShadow = true;
    leaflets.computeBoundingSphere();
    crown.add(leaflets);

    // Cachos de coquinhos (frutos laranja) + espata lenhosa
    const fruitMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
    crownMats.push({ mat: fruitMat, op: 0.6 });
    const fruits = new THREE.InstancedMesh(new THREE.SphereGeometry(0.026, 8, 6), fruitMat, 3 * 90);
    let nf = 0;
    for (let b = 0; b < 3; b++) {
      const az = b * 2.1 + 0.6, hd = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
      const p0 = new THREE.Vector3(0, H + 0.2, 0).addScaledVector(hd, R_TOP * 1.3);
      const p1 = p0.clone().addScaledVector(hd, 0.45).add(new THREE.Vector3(0, 0.15, 0));
      const p2 = p0.clone().addScaledVector(hd, 0.7).add(new THREE.Vector3(0, -0.55, 0));
      const ped = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(p0, p1, p2), 10, 0.025, 5), rachisMat);
      crown.add(ped);
      const spathe = new THREE.Mesh(new THREE.ConeGeometry(0.09, 1.2, 8, 1, true), deadMat);
      spathe.position.copy(p1).add(new THREE.Vector3(0, 0.35, 0)); spathe.lookAt(p1.clone().addScaledVector(hd, 2).add(new THREE.Vector3(0, 3, 0)));
      spathe.rotateX(Math.PI / 2); crown.add(spathe);
      for (let k = 0; k < 90; k++) {
        const v = new THREE.Vector3(rr(-1, 1), rr(-1, 1), rr(-1, 1)).normalize().multiplyScalar(Math.cbrt(rand()));
        const pos = p2.clone().add(new THREE.Vector3(v.x * 0.22, v.y * 0.4 - 0.15, v.z * 0.22));
        fruits.setMatrixAt(nf, m.makeTranslation(pos.x, pos.y, pos.z));
        fruits.setColorAt(nf++, c.setHSL(rr(0.06, 0.1), 0.85, rr(0.45, 0.55)));
      }
    }
    fruits.castShadow = true; fruits.computeBoundingSphere();
    crown.add(fruits);
  }


  // Voltas da amarração no tronco a 8 m (+ nó)
  const tieR = (R_BASE + (R_TOP - R_BASE) * (R_TIE / H)) * 1.06;
  for (const dy of [-0.07, 0, 0.07]) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(tieR, 0.028, 8, 36), ropeMat);
    t.rotation.x = Math.PI / 2; t.position.y = R_TIE + dy; t.castShadow = true;
    pivotGroup.add(t);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), ropeMat);
  knot.position.set(tieR, R_TIE, 0); pivotGroup.add(knot);

  return { key, stumpGroup, pivotGroup, crown, crownMats, knot };
}
const SPECIES = { arvore: buildSpecies('arvore'), geriva: buildSpecies('geriva') };
let crown, crownMats, knot, curSpecies;
/** Torna visível a espécie escolhida e aplica suas constantes. */
function activateSpecies(key) {
  setSpeciesConsts(key);
  curSpecies = key;
  Object.values(SPECIES).forEach(sp => { sp.stumpGroup.visible = sp.pivotGroup.visible = sp.key === key; });
  ({ crown, crownMats, knot } = SPECIES[key]);
}
activateSpecies(START_SPECIES);

/* =========================================================================
   7. CORDA TRANÇADA, AMARRAÇÃO E ESTACA DE ANCORAGEM
   ========================================================================= */
const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 1, 10, 1), ropeMat);
rope.castShadow = true;
scene.add(rope);

// Estaca principal (inclinada contra a carga) com olhal no topo = P_solo
const steel = new THREE.MeshStandardMaterial({ color: 0x8d949e, metalness: 0.8, roughness: 0.38 });
function placeCylinderBetween(mesh, a, b) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  mesh.position.copy(a).addScaledVector(d, 0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
}
const stakeBottom = new THREE.Vector3(7.65, GROUND - 1.1, 0);
const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1, 12), steel);
placeCylinderBetween(stake, stakeBottom, ANCHOR.clone().add(new THREE.Vector3(0.02, 0.06, 0)));
stake.castShadow = true; scene.add(stake);
const eye = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 8, 20), steel);
eye.position.copy(ANCHOR); eye.rotation.y = Math.PI / 2; scene.add(eye);
const ropeWrap = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.026, 8, 20), ropeMat);
ropeWrap.position.copy(ANCHOR).add(new THREE.Vector3(0, -0.06, 0)); ropeWrap.rotation.x = Math.PI / 2; scene.add(ropeWrap);
// Estaca de reforço + estropo (back-tie) — ancoragem dupla
const stake2Top = new THREE.Vector3(9.4, GROUND + 0.22, 0);
const stake2 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 10), steel);
placeCylinderBetween(stake2, new THREE.Vector3(9.15, GROUND - 1.0, 0), stake2Top);
stake2.castShadow = true; scene.add(stake2);
const backTie = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 8), ropeMat);
placeCylinderBetween(backTie, ANCHOR.clone().add(new THREE.Vector3(0, -0.2, 0)), stake2Top);
backTie.castShadow = true; scene.add(backTie);
// Terra revolvida ao redor das estacas
for (const p of [new THREE.Vector3(7.95, GROUND, 0), stake2Top]) {
  const mound = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x5e4630, roughness: 1 }));
  mound.scale.set(1, 0.22, 1); mound.position.set(p.x, GROUND - 0.01, p.z); mound.receiveShadow = true;
  scene.add(mound);
}

/* =========================================================================
   8. PARTÍCULAS (serragem, lascas, poeira e folhas) — shader com alfa por partícula
   ========================================================================= */
const PMAX = IS_MOBILE ? 1400 : 2600;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(PMAX * 3), pCol = new Float32Array(PMAX * 3), pSize = new Float32Array(PMAX), pAlpha = new Float32Array(PMAX);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('aColor', new THREE.BufferAttribute(pCol, 3));
pGeo.setAttribute('aSize', new THREE.BufferAttribute(pSize, 1));
pGeo.setAttribute('aAlpha', new THREE.BufferAttribute(pAlpha, 1));
const pMat = new THREE.ShaderMaterial({
  uniforms: { uTex: { value: canvasTex(64, 64, drawSoftDot, { srgb: false }) }, uScale: { value: innerHeight * 0.5 } },
  vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
    varying float vA; varying vec3 vC; uniform float uScale;
    void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * uScale / -mv.z; gl_Position = projectionMatrix * mv; vA = aAlpha; vC = aColor; }`,
  fragmentShader: `uniform sampler2D uTex; varying float vA; varying vec3 vC;
    void main(){ float a = texture2D(uTex, gl_PointCoord).a * vA; if (a < 0.01) discard; gl_FragColor = vec4(vC, a); }`,
  transparent: true, depthWrite: false
});
const points = new THREE.Points(pGeo, pMat);
points.frustumCulled = false;
scene.add(points);
const parts = Array.from({ length: PMAX }, () => ({ alive: false }));
let pCursor = 0;
function emit(o) {
  const p = parts[pCursor]; pCursor = (pCursor + 1) % PMAX;
  Object.assign(p, { alive: true, life: 0, a0: 1, grow: 0, g: 9.8, drag: 0.6, flutter: 0 }, o);
  p.pos = o.pos.clone(); p.vel = o.vel.clone();
}
function updateParticles(dt) {
  for (let i = 0; i < PMAX; i++) {
    const p = parts[i];
    if (!p.alive) { pAlpha[i] = 0; continue; }
    p.life += dt;
    if (p.life >= p.max) { p.alive = false; pAlpha[i] = 0; continue; }
    p.vel.y -= p.g * dt;
    p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
    if (p.flutter) { p.vel.x += Math.sin(p.life * 7 + i) * p.flutter * dt; p.vel.z += Math.cos(p.life * 5 + i) * p.flutter * dt; }
    p.pos.addScaledVector(p.vel, dt);
    const gy = terrainH(p.pos.x, p.pos.z) + 0.02;
    if (p.pos.y < gy) { p.pos.y = gy; p.vel.set(p.vel.x * 0.3, 0, p.vel.z * 0.3); }
    const u = p.life / p.max;
    pPos.set([p.pos.x, p.pos.y, p.pos.z], i * 3);
    pCol.set(p.color, i * 3);
    pSize[i] = p.size * (1 + p.grow * u);
    pAlpha[i] = p.a0 * Math.min(1, p.life * 8) * (1 - u) * (1 - u * 0.3);
  }
  ['position', 'aColor', 'aSize', 'aAlpha'].forEach(a => pGeo.attributes[a].needsUpdate = true);
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
function sawdust(front) {
  for (let i = 0; i < 4; i++) {
    const pos = front ? V(rr(-0.65, 0.65) * R_BASE, rr(0.1, 1) * NOTCH_TOP * 0.8, R_BASE + 0.06)
                      : V((rand() < 0.5 ? -1 : 1) * R_BASE * 0.95, BACK_Y, rr(-0.8 * R_BASE, HINGE_BACK));
    const vel = front ? V(rr(-1.2, 1.2), rr(0.4, 1.6), rr(1.2, 3)) : V(Math.sign(pos.x) * rr(1.5, 3.2), rr(0.3, 1.2), rr(-0.8, 0.4));
    emit({ pos, vel, max: rr(0.8, 1.5), size: rr(0.035, 0.07), color: [0.93, 0.8, 0.58], g: 6, drag: 1.2 });
  }
}
function splinters() {
  for (let i = 0; i < 40; i++)
    emit({ pos: V(rr(-0.8, 0.8) * R_BASE, rr(0, 0.05), rr(HINGE_BACK, NOTCH_APEX)), vel: V(rr(-1.5, 1.5), rr(0.5, 2.2), rr(-0.5, 1.5)),
      max: rr(0.6, 1.2), size: rr(0.03, 0.06), color: [0.78, 0.6, 0.4], g: 9.8, drag: 0.4 });
}
function impactDust(strength) {
  const n = Math.floor((IS_MOBILE ? 380 : 700) * strength);
  for (let i = 0; i < n; i++) {
    const z = rr(0.6, SP.crownReach), wide = z > SP.crownFrom ? SP.crownWide : 0.8;
    const x = rr(-wide, wide);
    emit({ pos: V(x, GROUND + rr(0, 0.3), z), vel: V(x * rr(0.3, 1.2) + rr(-0.8, 0.8), rr(0.4, 2.6) * strength, rr(-0.8, 1.4)),
      max: rr(2.2, 4.5), size: rr(0.6, 1.6), grow: 1.8, color: [0.66 + rr(-0.05, 0.05), 0.58, 0.47], a0: rr(0.25, 0.5),
      g: -0.15, drag: 1.4 });
  }
  for (let i = 0; i < (IS_MOBILE ? 140 : 260) * strength; i++) {                 // folhas e gravetos
    emit({ pos: V(rr(-1, 1) * SP.crownWide, GROUND + rr(0.2, 2), rr(SP.crownFrom, SP.crownReach)), vel: V(rr(-2, 2), rr(1.5, 4.5) * strength, rr(-1.5, 2)),
      max: rr(2.5, 4.5), size: rr(0.06, 0.12), color: rand() < 0.7 ? [0.3, 0.48, 0.18] : [0.55, 0.42, 0.2], g: 2.2, drag: 1.6, flutter: 6 });
  }
}

/* =========================================================================
   9. ÁUDIO SINTETIZADO (WebAudio): motosserra, estalo, impacto
   ========================================================================= */
let actx = null, noiseBuf = null, saw = null;
const soundOn = () => document.getElementById('tgSound').checked;
function ac() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)();
    noiseBuf = actx.createBuffer(1, actx.sampleRate * 2, actx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function noise(dur, type, freq, gain, q = 0.8) {
  const a = ac(), s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
  s.buffer = noiseBuf; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(gain, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
  s.connect(f).connect(g).connect(a.destination); s.start(); s.stop(a.currentTime + dur);
}
function sndCrack() { if (!soundOn()) return; noise(0.18, 'bandpass', 2600, 0.7); setTimeout(() => noise(0.3, 'bandpass', 1400, 0.45), 90); }
function sndThud(k) {
  if (!soundOn()) return;
  const a = ac(), o = a.createOscillator(), g = a.createGain();
  o.frequency.setValueAtTime(60, a.currentTime); o.frequency.exponentialRampToValueAtTime(28, a.currentTime + 0.7);
  g.gain.setValueAtTime(0.9 * k, a.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + 0.9);
  o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 1);
  noise(1.3, 'lowpass', 380, 0.7 * k); noise(1.8, 'highpass', 3200, 0.12 * k);
}
function sawStart() {
  if (saw || !soundOn()) return;
  const a = ac(), o1 = a.createOscillator(), o2 = a.createOscillator(), f = a.createBiquadFilter(), g = a.createGain(), lfo = a.createOscillator(), lg = a.createGain();
  o1.type = 'sawtooth'; o1.frequency.value = 118; o2.type = 'square'; o2.frequency.value = 59;
  f.type = 'lowpass'; f.frequency.value = 1300; g.gain.value = 0.0001;
  g.gain.exponentialRampToValueAtTime(0.045, a.currentTime + 0.25);
  lfo.frequency.value = 9; lg.gain.value = 0.012; lfo.connect(lg).connect(g.gain);
  o1.connect(f); o2.connect(f); f.connect(g).connect(a.destination);
  [o1, o2, lfo].forEach(o => o.start());
  saw = { stop: () => { g.gain.setTargetAtTime(0.0001, a.currentTime, 0.08); [o1, o2, lfo].forEach(o => o.stop(a.currentTime + 0.5)); } };
}
function sawStop() { if (saw) { saw.stop(); saw = null; } }

/* =========================================================================
   10. CAMADA RAIO-X / GEOMETRIA (linhas luminosas + rótulos)
   ========================================================================= */
const xray = new THREE.Group(); xray.visible = false; scene.add(xray);
const xLabels = [];
const glow = (color, opacity = 0.9) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
const GY = GROUND + 0.03;
function xLabel(html, cls, parent, pos) {
  const d = document.createElement('div'); d.className = cls; d.innerHTML = html;
  const o = new CSS2DObject(d); o.position.copy(pos); parent.add(o); xLabels.push(o);
  return o;
}
function strip(a, b, w, mat) {                       // faixa plana no solo entre a e b
  const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  const dx = b.x - a.x, dz = b.z - a.z;
  m.position.set((a.x + b.x) / 2, GY, (a.z + b.z) / 2);
  m.rotation.y = -Math.atan2(dz, dx);
  m.scale.set(Math.hypot(dx, dz), 1, w);
  m.renderOrder = 20; xray.add(m); return m;
}
// Linha de base tracejada (tronco -> ancoragem)
for (let x = 0; x < 8; x += 0.6) strip(V(x, 0, 0), V(Math.min(x + 0.38, 8), 0, 0), 0.07, glow(0xff4d3d));
// Seta de queda a 90° (+Z)
{
  const s = new THREE.Shape(), w = 0.28, hw = 0.85;
  s.moveTo(-w, 1.2); s.lineTo(w, 1.2); s.lineTo(w, 10.8); s.lineTo(hw, 10.8); s.lineTo(0, 12.8); s.lineTo(-hw, 10.8); s.lineTo(-w, 10.8); s.closePath();
  const g = new THREE.ShapeGeometry(s); g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, glow(0xffb238, 0.55)); m.position.y = GY; m.renderOrder = 20; xray.add(m);
}
// Indicador de ângulo reto: setor + arco + "esquadro"
{
  const sec = new THREE.Mesh(new THREE.CircleGeometry(2.4, 40, 0, Math.PI / 2).rotateX(Math.PI / 2), glow(0xffe14d, 0.16));
  sec.position.y = GY; sec.renderOrder = 19; xray.add(sec);
  const ring = new THREE.Mesh(new THREE.RingGeometry(2.33, 2.45, 48, 1, 0, Math.PI / 2).rotateX(Math.PI / 2), glow(0xffe14d, 0.95));
  ring.position.y = GY; ring.renderOrder = 20; xray.add(ring);
  strip(V(0.7, 0, 0), V(0.7, 0, 0.7), 0.05, glow(0xffe14d)); strip(V(0, 0, 0.7), V(0.7, 0, 0.7), 0.05, glow(0xffe14d));
  xLabel('90°', 'lbl3d amber big', xray, V(1.7, GY + 0.05, 1.7));
}
// Prumos: dobradiça e olhal até o solo; eixo da dobradiça
{
  const lm = new THREE.LineBasicMaterial({ color: 0x9fe8ff, depthTest: false, transparent: true, toneMapped: false });
  for (const p of [V(0, 0, 0), ANCHOR]) { const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints([p, V(p.x, GROUND, p.z)]), lm); l.renderOrder = 20; xray.add(l); }
  const axis = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.4, 8), glow(0xffe14d)); axis.rotation.z = Math.PI / 2; axis.renderOrder = 21; xray.add(axis);
}
// Trajetória do ponto de amarração (arco de raio 8 no plano x = 0) e raios L
const trajPts = [];
for (let i = 0; i <= 90; i++) trajPts.push(V(0, R_TIE * Math.cos(i * DEG), R_TIE * Math.sin(i * DEG)));
{
  const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(trajPts),
    new THREE.LineDashedMaterial({ color: 0x46d39a, dashSize: 0.3, gapSize: 0.18, depthTest: false, transparent: true, toneMapped: false }));
  l.computeLineDistances(); l.renderOrder = 20; xray.add(l);
  for (let i = 0; i <= 90; i += 15) {
    const r = new THREE.Line(new THREE.BufferGeometry().setFromPoints([ANCHOR, trajPts[i]]),
      new THREE.LineDashedMaterial({ color: 0x46d39a, dashSize: 0.12, gapSize: 0.2, depthTest: false, transparent: true, opacity: 0.35, toneMapped: false }));
    r.computeLineDistances(); r.renderOrder = 20; xray.add(r);
  }
  xLabel('Trajetória de P<sub>tronco</sub> · raio L constante', 'lbl3d green', xray, V(0, R_TIE * Math.cos(55 * DEG) + 0.6, R_TIE * Math.sin(55 * DEG) + 0.6));
}
const trail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trajPts), 90, 0.04, 6), glow(0x9dffd0));
trail.renderOrder = 21; xray.add(trail);
// Corda realçada + marcadores
const ropeGlow = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(0, 0, 0), V(1, 0, 0)]),
  new THREE.LineBasicMaterial({ color: 0x38c6ff, depthTest: false, transparent: true, toneMapped: false }));
ropeGlow.renderOrder = 22; xray.add(ropeGlow);
const tieMark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), glow(0x46d39a)); tieMark.renderOrder = 22; xray.add(tieMark);
const ancMark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), glow(0xff4d3d)); ancMark.position.copy(ANCHOR); ancMark.renderOrder = 22; xray.add(ancMark);
const lblTie = xLabel('Amarração (2/3 H)', 'lbl3d green big', xray, V());
xLabel('Ponto Fixo no Solo', 'lbl3d red big', xray, ANCHOR.clone().add(V(0.3, 0.8, -0.4)));
xLabel('Base / Entalhe de Corte', 'lbl3d amber big', xray, V(-0.9, 0.9, 0.9));
xLabel('Direção da Queda (90°)', 'lbl3d amber big', xray, V(0, GY + 0.1, 13.5));
xLabel('Linha de base = 8,00 m', 'dim', xray, V(4, GY + 0.05, -0.6));
const lblRope = xLabel('L = 11,314 m', 'dim', xray, V());
const lblTheta = xLabel('θ = 0°', 'dim', xray, V(0, 3.6, 0.4));

function setXray(on) {
  xray.visible = on;
  xLabels.forEach(l => { l.visible = on; l.element.style.display = on ? '' : 'none'; });
  // copa semitransparente para enxergar a amarração
  Object.values(SPECIES).flatMap(sp => sp.crownMats).forEach(({ mat, op, alpha }) => {
    mat.transparent = on; mat.opacity = on ? op : 1; mat.depthWrite = !on;
    if (alpha) mat.alphaTest = on ? 0.08 : alpha;     // alphaTest menor: senão o recorte apagaria as folhas
    mat.needsUpdate = true;
  });
  ['btnXray', 'fabXray'].forEach(id => document.getElementById(id).classList.toggle('active', on));
}

/* =========================================================================
   10b. CORDA DE TRAÇÃO (alavanca de arranque por puxada lateral)
   -------------------------------------------------------------------------
   Corda 2: da amarração a 8 m (face +Z) até a estaca A2 = (0, 0, 16), na
   direção da queda e fora do alcance da copa. Uma pessoa amarra a corda 3
   perto do meio da corda 2 e puxa de lado (−X), a 90° dela.
     Equilíbrio no ponto puxado:   F = 2·T·sen α   →   T = F / (2·sen α)
   Com α pequeno, T ≫ F. Torque na dobradiça: τ = T·cos α · (A2z · Py) / D.
   A corda tem comprimento fixo Lr = D0 / cos α0: conforme a árvore inclina,
   a distância D diminui, α cresce (cos α = D / Lr) e o ganho cai — a corda
   afrouxa sozinha. A árvore tem inclinação contrária (backlean) de 2°, que
   sem a tração a manteria em pé.
   ========================================================================= */
const A2 = V(0, 0, 16);                     // olhal da estaca de tração
let BACKLEAN = -2 * DEG;                    // inclinação contrária inicial (controle θ₀)
// Inclinação lateral φ₀ (rotação em Z; φ > 0 = para −X, longe da estaca da corda guia).
// Para −X a corda guia fica esticada e segura o tronco: P_tronco mantém x constante e a queda
// continua paralela a +Z. Para +X (rumo à estaca) a corda não empurra: fica frouxa e a
// inclinação cresce durante a queda — a árvore desvia do alvo.
let SIDE0 = 0;
const sideDir = () => SIDE0 > 0.01 * DEG ? '−X' : SIDE0 < -0.01 * DEG ? '+X' : '';
const RHO = 8 * Math.SQRT1_2;               // braço da corda guia em torno do eixo Z (P a 8 m, corda a 45°)
const PERSON_DX = 10;                       // distância lateral da pessoa ao ponto puxado
const HAND_Y = GROUND + 1.15;
let pullF = 300, pullAlphaDeg = 6;
const pullEnabled = () => document.getElementById('tgPull').checked;

const pullGroup = new THREE.Group(); scene.add(pullGroup);
// Estaca de tração (inclinada contra a carga) + olhal + terra revolvida
const stakeT = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 1, 12), steel);
placeCylinderBetween(stakeT, V(0, GROUND - 1.1, A2.z - 0.35), A2.clone().add(V(0, 0.06, 0)));
stakeT.castShadow = true; pullGroup.add(stakeT);
const eyeT = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.018, 8, 20), steel);
eyeT.position.copy(A2).add(V(0, 0.05, 0)); pullGroup.add(eyeT);
{
  const mound = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x5e4630, roughness: 1 }));
  mound.scale.set(1, 0.22, 1); mound.position.set(0, GROUND - 0.01, A2.z - 0.05); mound.receiveShadow = true; pullGroup.add(mound);
}
// Voltas da corda 2 no tronco (ajustadas ao raio da espécie)
const tie2 = new THREE.Group(); treePivot.add(tie2);
let tieR2 = 0;
function updateTie2() {
  tie2.clear();
  tieR2 = (R_BASE + (R_TOP - R_BASE) * (R_TIE / H)) * 1.07;
  for (const dy of [0.17, 0.24]) {
    const t = new THREE.Mesh(new THREE.TorusGeometry(tieR2, 0.026, 8, 36), ropeMat);
    t.rotation.x = Math.PI / 2; t.position.y = R_TIE + dy; t.castShadow = true; tie2.add(t);
  }
}
updateTie2();
// Cordas 2 (tração) e 3 (de puxar) — tubos reconstruídos a cada quadro
const rope2 = new THREE.Mesh(new THREE.BufferGeometry(), ropeMat); rope2.castShadow = true; pullGroup.add(rope2);
const rope3Mat = new THREE.MeshStandardMaterial({ color: 0x2f8fe0, roughness: 0.7 });
const rope3 = new THREE.Mesh(new THREE.BufferGeometry(), rope3Mat); rope3.castShadow = true; pullGroup.add(rope3);
function setTube(mesh, pts, r) {
  mesh.geometry.dispose();
  mesh.geometry = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, r, 6);
}
// Pessoa (capacete, colete de alta visibilidade) — de frente para +X, puxando para −X
const person = new THREE.Group(); pullGroup.add(person);
const handsLocal = V(0.55, 1.15, 0);
{
  const vest = new THREE.MeshStandardMaterial({ color: 0xff7a1a, roughness: 0.7 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x2d3a4f, roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc89a7a, roughness: 0.8 });
  const helm = new THREE.MeshStandardMaterial({ color: 0xffd21a, roughness: 0.4 });
  const limb = (a, b, r, mat) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.9, 1, 10), mat);
    placeCylinderBetween(m, a, b); m.castShadow = true; person.add(m); };
  limb(V(0.02, 0.92, 0.1), V(0.32, 0.04, 0.14), 0.075, pants);      // perna da frente
  limb(V(-0.02, 0.92, -0.1), V(-0.28, 0.04, -0.14), 0.075, pants);  // perna de trás
  limb(V(0, 0.86, 0), V(0, 1.48, 0), 0.17, vest);                    // tronco
  limb(V(0, 1.4, 0.17), V(0.53, 1.17, 0.04), 0.048, vest);           // braços estendidos
  limb(V(0, 1.4, -0.17), V(0.53, 1.13, -0.04), 0.048, vest);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), skin); head.position.set(0.02, 1.62, 0); head.castShadow = true; person.add(head);
  const hat = new THREE.Mesh(new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), helm);
  hat.position.set(0.02, 1.65, 0); hat.castShadow = true; person.add(hat);
  [[0.36, 0.14], [-0.24, -0.14]].forEach(([x, z]) => { const boot = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.09, 0.11), pants);
    boot.position.set(x, 0.045, z); boot.castShadow = true; person.add(boot); });
}
// Posição de referência com a árvore na inclinação inicial
const PERSON_Z = A2.z / 2;
person.position.set(-PERSON_DX - 0.5, terrainH(-PERSON_DX - 0.5, PERSON_Z), PERSON_Z);

// --- Raio-X da tração: zona de queda, ancoragem, triângulo de forças ---
const pullX = new THREE.Group(); xray.add(pullX);
const fallZone = new THREE.Group(); pullX.add(fallZone);
const lblZone = xLabel('', 'lbl3d red', pullX, V());
function updateFallZone() {
  fallZone.clear();
  const w = SP.crownWide, z1 = SP.crownReach, mat = glow(0xff4d3d, 0.75);
  const pts = [V(-w, 0, 0), V(w, 0, 0), V(w, 0, z1), V(-w, 0, z1), V(-w, 0, 0)];
  for (let i = 0; i < 4; i++) {
    const a = pts[i], b = pts[i + 1], len = a.distanceTo(b);
    for (let u = 0; u < len - 0.05; u += 0.7) {
      const s0 = a.clone().lerp(b, u / len), s1 = a.clone().lerp(b, Math.min(1, (u + 0.4) / len));
      const m = strip(s0, s1, 0.06, mat); m.renderOrder = 20; fallZone.add(m);
    }
  }
  lblZone.position.set(-w - 0.3, GY + 0.1, z1 - 1.5);
  lblZone.element.textContent = `Zona de queda (copa até ≈ ${fmt(z1, 1)} m)`;
}
const a2Mark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), glow(0xffb238)); a2Mark.position.copy(A2); a2Mark.renderOrder = 22; pullX.add(a2Mark);
const lblA2 = xLabel('Ancoragem de tração (16 m)', 'lbl3d amber', pullX, A2.clone().add(V(0.4, 0.8, 0.3)));
const lblPerson = xLabel('Pessoa puxa a 90° — fora da zona de queda', 'lbl3d', pullX, person.position.clone().add(V(0, 2.3, 0)));
function xArrow(color) {
  const a = new THREE.ArrowHelper(V(1, 0, 0), V(), 1, color, 0.35, 0.2);
  [a.line.material, a.cone.material].forEach(m => { m.depthTest = false; m.toneMapped = false; m.transparent = true; });
  a.renderOrder = a.line.renderOrder = a.cone.renderOrder = 23; pullX.add(a); return a;
}
const arF = xArrow(0x38c6ff), arT1 = xArrow(0xffb238), arT2 = xArrow(0xffb238), arTP = xArrow(0xff6a3d);
const lblF = xLabel('', 'lbl3d', pullX, V()), lblT = xLabel('', 'lbl3d amber', pullX, V()),
      lblAl = xLabel('', 'dim', pullX, V()), lblTP = xLabel('', 'lbl3d red', pullX, V());
const pullDyn = [arF, arT1, arT2, arTP];
const pullStaticLbl = [lblZone, lblA2, lblPerson], pullDynLbl = [lblF, lblT, lblAl, lblTP];

// Corda guia frouxa (inclinação para +X): tubo com barriga no lugar do cilindro esticado
const rope1Slack = new THREE.Mesh(new THREE.BufferGeometry(), ropeMat); rope1Slack.castShadow = true; rope1Slack.visible = false; scene.add(rope1Slack);
let L1 = L_ROPE;                            // comprimento da corda guia, ajustado na preparação
function setGuideLength() {
  const q = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(BACKLEAN, 0, SIDE0));
  L1 = V(0, R_TIE, 0).applyMatrix4(q).distanceTo(ANCHOR);
}
// Seta da tendência natural de queda (para −Z, contra as duas cordas)
const leanArrow = new THREE.ArrowHelper(V(0, 0, -1), V(0, GY + 0.05, -0.7), 5.2, 0xff4d3d, 0.9, 0.55);
[leanArrow.line.material, leanArrow.cone.material].forEach(m => { m.depthTest = false; m.toneMapped = false; m.transparent = true; });
leanArrow.renderOrder = leanArrow.line.renderOrder = leanArrow.cone.renderOrder = 23; xray.add(leanArrow);
const lblLean = xLabel('', 'lbl3d red', xray, V(0.4, GY + 0.6, -4.2));

/** Forças da tração para um ângulo θ (atualiza S.T, S.tau, ...) e devolve o torque [N·m]. */
const pullDist = th => Math.hypot(R_TIE * Math.cos(th), A2.z - R_TIE * Math.sin(th));   // D = |P_tronco − A2|
/** Tração para a força F no ângulo θ, com a corda de comprimento fixo Lr (sem catraca). */
function pullCalc(theta, Lr, F) {
  const Py = R_TIE * Math.cos(theta), D = pullDist(theta);
  // Corda inextensível: a árvore avança -> D diminui -> cos α = D / Lr cai -> α aumenta e T cai.
  const alpha = D < Lr ? Math.acos(D / Lr) : 0, a = Math.max(alpha, 0.5 * DEG);
  const beta = Math.atan2(Py / 2 - HAND_Y, PERSON_DX);          // corda 3 sobe até o ponto puxado
  const T = F * Math.cos(beta) / (2 * Math.sin(a));
  return { D, alpha, beta, T, gain: Math.cos(beta) / (2 * Math.sin(a)), tau: T * Math.cos(a) * A2.z * Py / D };
}
function pullState(theta, t) {
  // O comprimento da corda de tração é fixado quando a pessoa começa a puxar (α do controle em θ₀).
  if (!S.lenFixed) { S.L2 = pullDist(theta) / Math.cos(pullAlphaDeg * DEG); S.lenFixed = true; }
  // força: sobe em 1,5 s; a pessoa solta entre 8° e 15° de inclinação
  const k = smooth((t - S.tPull) / 1.5) * (1 - sstep(8 * DEG, 15 * DEG, theta));
  const c = pullCalc(theta, S.L2, pullF * k);
  S.k = k; S.D2 = c.D; S.Fapp = pullF * k; S.alpha2 = c.alpha;
  S.T = c.T; S.gain = c.gain; S.tau = c.tau;
  S.T1 = (pullF * k * Math.cos(c.beta) / 2) / (ANCHOR.x / L_ROPE);   // componente lateral levada pela corda guia
  return S.tau;
}
/** Previsão (antes do Play) com os valores dos controles, na inclinação inicial. */
/** Menor sobra de torque (tração − peso) de θ₀ até a vertical: como α cresce no caminho, não basta vencer no início. */
function pullMargin(theta0) {
  const Lr = pullDist(theta0) / Math.cos(pullAlphaDeg * DEG);
  let m = Infinity;
  for (let i = 0; i <= 24; i++) {
    const th = theta0 * (1 - i / 24);
    m = Math.min(m, pullCalc(th, Lr, pullF).tau - K_GRAV * I_HINGE * Math.sin(-th));
  }
  return m;
}
function pullPreview() {
  const Lr = pullDist(BACKLEAN) / Math.cos(pullAlphaDeg * DEG);
  const c = pullCalc(BACKLEAN, Lr, pullF), tauBack = K_GRAV * I_HINGE * Math.sin(-BACKLEAN);
  let maxLean = 0;                                                    // maior θ₀ que essa tração leva até a vertical
  while (maxLean < 30 && pullMargin(-(maxLean + 0.1) * DEG) > 0) maxLean += 0.1;
  return { T: c.T, gain: c.gain, tau: c.tau, tauBack, ok: pullMargin(BACKLEAN) > 0, maxLean, alphaV: pullCalc(0, Lr, pullF).alpha };
}
function updatePullUI() {
  document.getElementById('vF').textContent = `${pullF} N`;
  document.getElementById('vA').textContent = `${fmt(pullAlphaDeg, 1)}°`;
  const pv = pullPreview(), pill = document.getElementById('pullPill');
  document.getElementById('vLean').textContent = `${fmt(-BACKLEAN / DEG, 1)}°`;
  document.getElementById('vSide').textContent = sideDir() ? `${fmt(Math.abs(SIDE0) / DEG, 1)}° ${sideDir()}` : '0°';
  if (pullEnabled()) {
    pill.textContent = `T ≈ ${fmt(pv.T / 1000, 2)} kN (×${fmt(pv.gain, 1)}; α ${fmt(pullAlphaDeg, 1)}° → ${fmt(pv.alphaV / DEG, 1)}° na vertical) · τ ${fmt(pv.tau / 1000, 1)} ${pv.tau > pv.tauBack ? '>' : '<'} ${fmt(pv.tauBack / 1000, 1)} kN·m ${pv.ok ? '✓' : pv.tau > pv.tauBack ? '✗ trava antes da vertical' : '✗ insuficiente'} · θ₀ máx ≈ ${fmt(pv.maxLean, 1)}°`;
    pill.className = 'pill ' + (pv.ok ? 'ok' : 'bad');
  } else {
    const ok = BACKLEAN === 0;
    pill.textContent = ok ? 'sem tração: queda pela gravidade' : `sem tração: θ₀ = ${fmt(-BACKLEAN / DEG, 1)}° leva a árvore para trás ✗`;
    pill.className = 'pill ' + (ok ? 'ok' : 'bad');
  }
}

const _tw = V(), _pts = [];
function showLbl(l, v) { l.visible = v; l.element.style.display = v ? '' : 'none'; }
function updatePullVisuals() {
  const on = pullEnabled();
  pullGroup.visible = tie2.visible = pullX.visible = on;
  const xv = on && xray.visible;
  pullStaticLbl.forEach(l => showLbl(l, xv));
  const ld = V(-Math.sin(SIDE0), 0, Math.sin(BACKLEAN));
  const lv = xray.visible && ld.length() > 0.0005 && !S.falling;
  leanArrow.visible = lv; showLbl(lblLean, lv);
  if (lv) {
    ld.normalize(); leanArrow.setDirection(ld);
    lblLean.position.set(ld.x * 4.4 + 0.4, GY + 0.6, ld.z * 4.4);
    const parts = [];
    if (BACKLEAN < -0.01 * DEG) parts.push(`${fmt(-BACKLEAN / DEG, 1)}° para trás`);
    if (sideDir()) parts.push(`${fmt(Math.abs(SIDE0) / DEG, 1)}° para ${sideDir()}`);
    lblLean.element.innerHTML = `Queda natural: ${parts.join(' + ')}` + (BACKLEAN < -0.01 * DEG ? ' → galpão' : '');
  }
  if (!on) { pullDynLbl.forEach(l => showLbl(l, false)); return; }
  const Pw = treePivot.localToWorld(_tw.set(0, R_TIE + 0.2, tieR2 + 0.02));
  const D = Pw.distanceTo(A2);
  const Lr = S.lenFixed ? S.L2 : D / Math.cos(pullAlphaDeg * DEG);
  const k = S.dyn ? S.k : 0;
  const alpha = S.lenFixed ? S.alpha2 : pullAlphaDeg * DEG;
  const dLat = (D / 2) * Math.tan(alpha) * k;                                     // desvio lateral (puxada)
  const sag = Math.min(4, Math.sqrt(0.375 * D * Math.max(0, Lr - D))) * (1 - k) + 0.06; // barriga quando frouxa
  _pts.length = 0;
  for (let i = 0; i <= 20; i++) {
    const u = i / 20, p = Pw.clone().lerp(A2, u);
    p.x -= dLat * (1 - Math.abs(2 * u - 1));
    p.y -= sag * 4 * u * (1 - u);
    p.y = Math.max(p.y, terrainH(p.x, p.z) + 0.03);
    _pts.push(p);
  }
  setTube(rope2, _pts, 0.022);
  const M = _pts[10];
  // a pessoa inclina o corpo para trás conforme a força
  person.rotation.z = 0.04 + 0.3 * k * Math.min(1, pullF / 450);
  person.updateMatrixWorld(true);
  const hands = person.localToWorld(handsLocal.clone());
  const sag3 = 1.4 * (1 - k) + 0.12;
  const p3 = [];
  for (let i = 0; i <= 12; i++) {
    const u = i / 12, p = M.clone().lerp(hands, u);
    p.y -= sag3 * 4 * u * (1 - u); p.y = Math.max(p.y, terrainH(p.x, p.z) + 0.03); p3.push(p);
  }
  setTube(rope3, p3, 0.016);

  // Raio-X: triângulo de forças no ponto puxado e tração na amarração
  const show = xv && S.dyn && k > 0.02;
  pullDyn.forEach(a => a.visible = show);
  pullDynLbl.forEach(l => showLbl(l, show));
  if (!show) return;
  const dirF = hands.clone().sub(M).normalize();
  const lenT = 1.8, lenF = Math.max(0.35, lenT * S.Fapp / Math.max(S.T, 1));   // mesma escala para F e T
  arF.position.copy(M); arF.setDirection(dirF); arF.setLength(lenF, Math.min(0.3, lenF * 0.5), 0.16);
  const d1 = Pw.clone().sub(M).normalize(), d2 = A2.clone().sub(M).normalize();
  arT1.position.copy(M); arT1.setDirection(d1); arT1.setLength(lenT, 0.35, 0.2);
  arT2.position.copy(M); arT2.setDirection(d2); arT2.setLength(lenT, 0.35, 0.2);
  const dP = M.clone().sub(Pw).normalize();
  arTP.position.copy(Pw); arTP.setDirection(dP); arTP.setLength(lenT, 0.35, 0.2);
  lblF.position.copy(M).addScaledVector(dirF, lenF + 0.9).add(V(0, 0.3, 0));
  lblF.element.innerHTML = `<b>F</b> = ${Math.round(S.Fapp)} N (pessoa)`;
  lblT.position.copy(M).add(V(0, 1.3, 0));
  lblT.element.innerHTML = `<b>T</b> = F / (2·sen α) = ${fmt(S.T / 1000, 2)} kN · ×${fmt(S.gain, 1)}`;
  lblAl.position.copy(M).add(V(0.6, -0.4, 0.6));
  lblAl.element.textContent = `α = ${fmt(S.alpha2 / DEG, 1)}°`;
  lblTP.position.copy(Pw).addScaledVector(dP, 2.2).add(V(0, 0.4, 0));
  lblTP.element.innerHTML = `τ = ${fmt(S.tau / 1000, 1)} kN·m → queda`;
}

/* --- Obstáculo atrás da árvore: galpão de madeira (motiva guiar a queda contra a inclinação) --- */
const SHED = { x: -0.5, z: -9.6, w: 5.6, d: 3.8, h: 2.6 };
{
  const plankTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#8a6a48'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) {
      const l = 40 + rr(-8, 8);
      g.fillStyle = `hsl(28, 30%, ${l}%)`; g.fillRect(x + 1, 0, 30, h);
      for (let i = 0; i < 18; i++) { g.strokeStyle = `rgba(60,40,20,${rr(0.08, 0.25)})`; g.beginPath();
        const yy = rr(0, h); g.moveTo(x + rr(2, 28), yy); g.lineTo(x + rr(2, 28), yy + rr(10, 60)); g.stroke(); }
      g.fillStyle = 'rgba(30,20,10,0.65)'; g.fillRect(x, 0, 2, h);
    }
  }, { repeat: [2.5, 1] });
  const roofTex = canvasTex(128, 128, (g, w, h) => {
    for (let x = 0; x < w; x++) { const v = 150 + 45 * Math.sin(x / w * Math.PI * 16); g.fillStyle = `rgb(${v * 0.75},${v * 0.8},${v * 0.85})`; g.fillRect(x, 0, 1, h); }
    g.fillStyle = 'rgba(120,70,30,0.25)'; for (let i = 0; i < 40; i++) g.fillRect(rr(0, w), rr(0, h), rr(2, 9), rr(2, 14));
  }, { repeat: [3, 1] });
  const wallMat = new THREE.MeshStandardMaterial({ map: plankTex, roughness: 0.95 });
  const roofMat = new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.45, metalness: 0.55, side: THREE.DoubleSide });
  const shed = new THREE.Group(); scene.add(shed);
  const y0 = terrainH(SHED.x, SHED.z);
  shed.position.set(SHED.x, y0, SHED.z);
  const walls = new THREE.Mesh(new THREE.BoxGeometry(SHED.w, SHED.h, SHED.d), wallMat);
  walls.position.y = SHED.h / 2; walls.castShadow = walls.receiveShadow = true; shed.add(walls);
  // empenas (triângulos) e telhado de duas águas ao longo de X
  const rise = 1.1, gable = new THREE.Shape([new THREE.Vector2(-SHED.d / 2, 0), new THREE.Vector2(SHED.d / 2, 0), new THREE.Vector2(0, rise)]);
  [-1, 1].forEach(sx => { const g = new THREE.Mesh(new THREE.ShapeGeometry(gable), wallMat);
    g.rotation.y = Math.PI / 2; g.position.set(sx * SHED.w / 2, SHED.h, 0); if (sx < 0) g.rotation.y = -Math.PI / 2; g.castShadow = true; shed.add(g); });
  const slope = Math.hypot(SHED.d / 2 + 0.35, rise + 0.2);
  [-1, 1].forEach(sz => { const r = new THREE.Mesh(new THREE.PlaneGeometry(SHED.w + 0.6, slope), roofMat);
    r.rotation.x = -Math.PI / 2 + sz * Math.atan2(rise + 0.2, SHED.d / 2 + 0.35) * -1;
    r.position.set(0, SHED.h + rise / 2 - 0.08, sz * (SHED.d / 4 + 0.08));
    r.rotation.x = sz > 0 ? -Math.atan2(SHED.d / 2 + 0.35, rise + 0.2) : Math.atan2(SHED.d / 2 + 0.35, rise + 0.2);
    r.castShadow = r.receiveShadow = true; shed.add(r); });
  // porta e janela voltadas para a árvore (+Z)
  const dark = new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: 0.9 });
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.0, 0.06), dark); door.position.set(-1.2, 1.0, SHED.d / 2 + 0.02); shed.add(door);
  const win = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.7, 0.06), new THREE.MeshStandardMaterial({ color: 0x9fc3d6, roughness: 0.15, metalness: 0.3 }));
  win.position.set(1.3, 1.55, SHED.d / 2 + 0.02); shed.add(win);
  // caixa d'água ao lado (mais um obstáculo)
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 1.3, 24), new THREE.MeshStandardMaterial({ color: 0x2a5aa0, roughness: 0.5 }));
  tank.position.set(SHED.x + SHED.w / 2 + 1.3, terrainH(SHED.x + SHED.w / 2 + 1.3, SHED.z + 0.6) + 0.65, SHED.z + 0.6); tank.castShadow = true; scene.add(tank);
}
xLabel('Obstáculo: galpão (atrás da árvore)', 'lbl3d red big', xray, V(SHED.x, GROUND + SHED.h + 1.8, SHED.z));
{ // contorno do obstáculo no solo (Raio-X)
  const m = glow(0xff4d3d, 0.8), x0 = SHED.x - SHED.w / 2 - 0.3, x1 = SHED.x + SHED.w / 2 + 2.3, z0 = SHED.z - SHED.d / 2 - 0.3, z1 = SHED.z + SHED.d / 2 + 0.3;
  [[V(x0, 0, z0), V(x1, 0, z0)], [V(x1, 0, z0), V(x1, 0, z1)], [V(x1, 0, z1), V(x0, 0, z1)], [V(x0, 0, z1), V(x0, 0, z0)]].forEach(([a, b]) => strip(a, b, 0.09, m));
}

/* =========================================================================
   11. CÂMERAS (presets, transições, seguir a amarração, tremor)
   ========================================================================= */
const CAMS = {
  copa:      { pos: V(4.5, 13.5, 5), tgt: V(0, 11.8, 0) },
  superior:  { pos: V(4, 34, 5.7),    tgt: V(4, 0, 5.5) },
  amarracao: { follow: true, off: V(3.2, 0.9, 2.6) },
  queda:     { pos: V(-14, 4.2, 0.5), tgt: V(0, 2.8, 4.8) },
  tracao:    { pos: V(-22, 5.2, 15.5), tgt: V(-2.5, 3.4, 5.5) }
};
/** Presets que dependem da espécie (enquadramento geral e close da base). */
function updateSpeciesCams() {
  CAMS.geral = { pos: V(...SP.geralCam.pos), tgt: V(...SP.geralCam.tgt) };
  CAMS.base = { pos: V(...SP.baseCam.pos), tgt: V(...SP.baseCam.tgt) };
}
updateSpeciesCams();
let camTween = null, currentCam = 'geral', autoCam = true;
const P = V(0, R_TIE, 0), lastP = P.clone();
function framingFactor() { const a = camera.aspect; return a >= 1.2 ? 1 : Math.min(1.9, Math.pow(1.2 / a, 0.7)); }
function goToCam(name, dur = 1.5) {
  const c = CAMS[name]; if (!c) return;
  if (currentCam === name && camTween) return;
  currentCam = name;
  const tgt = c.follow ? P.clone() : c.tgt.clone();
  const pos = c.follow ? P.clone().add(c.off) : c.pos.clone();
  const toPos = tgt.clone().add(pos.sub(tgt).multiplyScalar(framingFactor()));
  camTween = { fromPos: camera.position.clone(), fromTgt: controls.target.clone(), toPos, toTgt: tgt, t: 0, dur };
  document.querySelectorAll('.camBtn').forEach(b => b.classList.toggle('active', b.dataset.cam === name));
}
function updateCamera(dt) {
  // "Close na Amarração": acompanha o deslocamento do ponto P_tronco
  if (currentCam === 'amarracao') {
    const d = P.clone().sub(lastP);
    camera.position.add(d); controls.target.add(d);
    if (camTween) { camTween.toPos.add(d); camTween.toTgt.add(d); }
  }
  lastP.copy(P);
  if (!camTween) return;
  camTween.t += dt / camTween.dur;
  const k = smooth(camTween.t);
  camera.position.lerpVectors(camTween.fromPos, camTween.toPos, k);
  controls.target.lerpVectors(camTween.fromTgt, camTween.toTgt, k);
  if (camTween.t >= 1) camTween = null;
}
let shake = 0;
const shakeOff = V(0, 0, 0);

/* =========================================================================
   12. ESTADO DA SIMULAÇÃO
   ========================================================================= */
const S = {};
function resetSim() {
  setGuideLength();
  Object.assign(S, { t: 0, theta: BACKLEAN, phi: SIDE0, omega: 0, falling: false, impacted: false, settled: false, settleT: 0,
    tFallStart: 0, tImpact: 0, impactV: 0, squash: 1, squashV: 0, cracked: false, sawLast: 0, endT: 0,
    dyn: false, tPull: 0, lenFixed: false, L2: 0, alpha2: 0, k: 0, T: 0, gain: 0, tau: 0, T1: 0, Fapp: 0, stuck: false });
  setNotch(NOTCH_OUT + 0.01); setKerf(0);
  parts.forEach(p => p.alive = false);
  crown.scale.set(1, 1, 1);
  sawStop();
}
resetSim();
let playing = false, speed = 1, elapsed = 0;

const buildStages = () => ({
  prep:  ['Preparação', (BACKLEAN < -0.01 * DEG ? `Árvore inclinada ${fmt(-BACKLEAN / DEG, 1)}° para trás, na direção do galpão: a queda natural seria sobre o obstáculo. As cordas vão guiá-la para o lado oposto. ` : '')
    + (SIDE0 > 0.01 * DEG ? `Inclinação lateral de ${fmt(SIDE0 / DEG, 1)}° para −X: a corda guia trabalha esticada e segura o tronco de lado. ` : '')
    + (SIDE0 < -0.01 * DEG ? `Inclinação lateral de ${fmt(-SIDE0 / DEG, 1)}° para +X, rumo à estaca: a corda guia NÃO segura esse lado (corda só puxa). Deixe a dobradiça mais grossa do lado da inclinação ou mude a ancoragem. ` : '')
    + (IS_PALM
    ? 'Gerivá com estipe de 12 m. Corda trançada amarrada a 2/3 da altura (8 m), abaixo da copa, e esticada até a estaca fixa a 8 m. As folhas balançam ao vento.'
    : 'Corda trançada amarrada a 2/3 da altura (8 m) e esticada até a estaca fixa a 8 m da base. A copa balança ao vento.')],
  notch: ['Entalhe direcional (boca de corte)', 'Cunha aberta na face +Z, exatamente a 90° da linha tronco–estaca, com ≈ 30% do diâmetro de profundidade.'],
  back:  ['Corte de abate (back cut)', 'Corte pelo lado oposto, ligeiramente acima do piso da boca, parando antes de atingir a dobradiça de madeira.'
    + (IS_PALM ? ' Atenção: o estipe da palmeira é fibroso (sem anéis) e forma uma dobradiça pouco resistente — a corda guia é essencial.' : '')],
  fall:  ['Tombamento', 'A dobradiça estala e guia o giro. Início lento, aceleração gravitacional crescente; a corda segue esticada com L constante.'
    + (IS_PALM ? ' Com a massa concentrada no topo, a inércia é maior e a queda começa ainda mais lenta.' : '')
    + (pullEnabled() ? ' A corda de tração afrouxa sozinha logo no início: a pessoa solta e a gravidade assume.' : '')
    + (SIDE0 > 0.01 * DEG ? ' Com a inclinação para −X, P_tronco anda num plano x = constante: a queda segue paralela a +Z.' : '')
    + (SIDE0 < -0.01 * DEG ? ' Inclinação para +X: a corda guia afrouxa e a árvore desvia do alvo — veja a direção da queda.' : '')],
  pull:  ['Tração lateral — alavanca de arranque', `Uma pessoa puxa pelo meio a corda de tração, a 90° dela. Com desvio α pequeno, T = F / (2·sen α) fica muitas vezes maior que a força da pessoa e vence a inclinação contrária de ${fmt(-BACKLEAN / DEG, 1)}°. A corda guia absorve a componente lateral.`
    + ' Como a corda tem comprimento fixo, à medida que a árvore avança α aumenta e o ganho T/F cai.'],
  stuck: pullEnabled()
    ? ['Força insuficiente', `O torque da tração não vence o peso da inclinação contrária (θ₀ = ${fmt(-BACKLEAN / DEG, 1)}°): conforme a árvore avança, α aumenta e a tração cai até equilibrar o peso. Aumente F, diminua α ou use cunhas no corte de abate — e use Replay. Não termine o corte: a árvore cairia para trás, sobre o galpão.`]
    : ['Sem tração: árvore apoiada para trás', `Com θ₀ = ${fmt(-BACKLEAN / DEG, 1)}° para trás, a gravidade puxa a árvore contra as cordas, na direção do galpão. A corda guia sozinha não a faz cair para a frente: ative a corda de tração.`],
  rest:  ['Impacto e acomodação', SIDE0 < -0.01 * DEG
    ? 'Contato com o solo. Sem a corda guia para segurar a inclinação para +X, a árvore desviou do alvo: a guia só controla o lado oposto à sua estaca.'
    : 'Contato com o solo: poeira, folhas e acomodação da copa. P_tronco permaneceu num plano x = constante: queda paralela à direção de 90° da linha de base.']
});
let STAGES = buildStages();
function stageKey() {
  if (S.impacted) return 'rest';
  if (S.falling) return 'fall';
  if (S.dyn && (pullEnabled() || S.stuck)) return S.stuck ? 'stuck' : 'pull';
  if (S.t >= TL.backStart) return 'back';
  if (S.t >= TL.notchStart) return 'notch';
  return 'prep';
}

/** Passo da simulação (dt já multiplicado pela velocidade). */
function stepSim(dt) {
  S.t += dt;
  // --- Entalhe e corte de abate ---
  const kN = smooth((S.t - TL.notchStart) / (TL.notchEnd - TL.notchStart));
  if (kN > 0.001) setNotch(NOTCH_OUT - (NOTCH_OUT - NOTCH_APEX) * kN);
  const kB = smooth((S.t - TL.backStart) / (TL.backEnd - TL.backStart));
  setKerf(kB);
  const cutting = (S.t > TL.notchStart && S.t < TL.notchEnd) || (S.t > TL.backStart && S.t < TL.backEnd);
  if (cutting) {
    sawStart();
    S.sawLast += dt;
    while (S.sawLast > 0.03) { S.sawLast -= 0.03; sawdust(S.t < TL.notchEnd); }
  } else sawStop();

  // --- Início da queda: estalo da dobradiça (rompe o equilíbrio instável) ---
  if (!S.dyn && S.t >= TL.fallStart) {
    S.dyn = true; S.tPull = S.t;
    // sem corda de tração: pequena perturbação (cunha/peso da copa) rompe o equilíbrio
    if (!pullEnabled() && BACKLEAN === 0) { S.theta = 0.25 * DEG; S.omega = 0.9 * DEG; }
  }
  if (S.dyn && !S.falling && S.theta > 0.3 * DEG) { S.falling = true; S.tFallStart = S.t; }
  if (S.falling && !S.cracked && S.theta > 1.2 * DEG) { S.cracked = true; sndCrack(); splinters(); shake = Math.max(shake, 0.04); }

  // --- Dinâmica de corpo rígido em torno da dobradiça ---
  if (S.dyn && !S.settled) {
    const n = 8, h = dt / n, thMin = Math.min(BACKLEAN, 0);
    for (let i = 0; i < n; i++) {
      const tauPull = pullEnabled() ? pullState(S.theta, S.t) : 0;
      const alpha = K_GRAV * Math.cos(S.phi) * Math.sin(S.theta) - DAMP * S.omega + tauPull / I_HINGE;
      S.omega += alpha * h;
      S.theta += S.omega * h;
      if (S.theta < thMin) { S.theta = thMin; if (S.omega < 0) S.omega = 0; }   // corte de abate apoiado: não recua
      if (S.theta >= THETA_IMPACT) {
        S.theta = THETA_IMPACT;
        if (!S.impacted) {                                // primeiro impacto
          S.impacted = true; S.tImpact = S.t;
          S.impactV = S.omega * H;
          const k = Math.min(1, S.omega / 1.4);
          impactDust(0.6 + 0.4 * k); sndThud(0.6 + 0.4 * k);
          shake = 0.35 * (0.5 + 0.5 * k);
          S.squashV = -2.2;                               // copa comprime contra o solo
          S.omega = -S.omega * 0.12;                      // pequeno quique
        } else if (S.omega > 0.05) S.omega = -S.omega * 0.25;
        else { S.omega = 0; S.settled = true; }
      }
    }
  }
  // inclinação lateral para +X: sem a corda guia para segurar, cresce durante a queda
  S.phi = SIDE0 < 0 ? SIDE0 * (1 + 2.2 * sstep(0, 55 * DEG, S.theta)) : SIDE0;
  S.stuck = S.dyn && !S.falling && S.t - S.tPull > 3.5 && Math.abs(S.omega) < 0.05 * DEG;   // parou antes de tombar
  // --- Acomodação da copa (mola amortecida) ---
  if (S.impacted) {
    const target = 0.62;
    S.squashV += ((target - S.squash) * 38 - S.squashV * 5.5) * dt;
    S.squash += S.squashV * dt;
    crown.scale.set(1 + (1 - S.squash) * 0.3, 1, S.squash);
    S.settleT += dt;
  }
}

/* =========================================================================
   13. APLICAÇÃO DO ESTADO NA CENA + UI
   ========================================================================= */
const $ = id => document.getElementById(id);
const chipStage = $('chip').firstChild, chipAngle = $('chip').querySelector('span');
let lastStageKey = '';
function applyState() {
  treePivot.rotation.set(S.theta, 0, S.phi);          // R = Rx(θ)·Rz(φ): a inclinação lateral acompanha o giro
  // balanço ao vento: forte antes do corte, some quando a árvore começa a tombar
  const windAmt = S.falling ? Math.max(0, 1 - (S.t - S.tFallStart) * 2) : 1;
  windU.uWind.value = 0.35 + 0.65 * windAmt;
  crown.rotation.z = Math.sin(elapsed * 0.9) * 0.006 * windAmt;
  crown.rotation.x = Math.sin(elapsed * 0.7 + 1) * 0.004 * windAmt;
  treePivot.updateMatrixWorld(true);
  notchLocal.forEach((p, i) => notchWorld[i].copy(p).applyMatrix4(treePivot.matrixWorld));

  // P_tronco (mundo) — a corda vai do ponto de amarração (na casca, lado +X) até P_solo
  P.set(0, R_TIE, 0).applyMatrix4(treePivot.matrixWorld);
  const knotW = knot.getWorldPosition(V());
  const Lnow = P.distanceTo(ANCHOR);
  const slack1 = Math.max(0, L1 - Lnow);                // folga da corda guia (só com inclinação para +X)
  rope.visible = slack1 < 0.02; rope1Slack.visible = !rope.visible;
  if (rope.visible) placeCylinderBetween(rope, knotW, ANCHOR);
  else {
    const Dk = knotW.distanceTo(ANCHOR), sag = Math.min(3, Math.sqrt(0.375 * Dk * slack1)), pts = [];
    for (let i = 0; i <= 16; i++) { const u = i / 16, q = knotW.clone().lerp(ANCHOR, u);
      q.y = Math.max(terrainH(q.x, q.z) + 0.03, q.y - sag * 4 * u * (1 - u)); pts.push(q); }
    setTube(rope1Slack, pts, 0.026);
  }

  // Raio-X
  if (xray.visible) {
    tieMark.position.copy(P);
    lblTie.position.copy(P).add(V(-0.3, 0.7, 0));
    ropeGlow.geometry.setFromPoints([P, ANCHOR]);
    lblRope.position.copy(P).add(ANCHOR).multiplyScalar(0.5).add(V(0.3, 0.4, 0));
    lblRope.element.textContent = slack1 < 0.02 ? `L = ${fmt(L1, 3)} m (fixo)` : `corda guia frouxa (folga ${fmt(slack1, 2)} m)`;
    lblTheta.element.textContent = `θ = ${fmt(S.theta / DEG, 1)}°`;
    trail.geometry.setDrawRange(0, Math.round((Math.max(0, S.theta) / (Math.PI / 2)) * 90) * 6 * 6);
  }

  // Telemetria
  const deg = S.theta / DEG;
  $('rTheta').textContent = `${fmt(deg, 1)}°`;
  $('rOmega').textContent = `${fmt(S.omega / DEG, 1)} °/s`;
  $('rTop').textContent = `${fmt(Math.abs(S.omega) * H, 1)} m/s`;
  $('rTime').textContent = S.falling ? `${fmt((S.impacted ? S.tImpact : S.t) - S.tFallStart, 2)} s` : '—';
  $('rL').textContent = slack1 < 0.02 ? `${fmt(L1, 3)} m` : `frouxa (−${fmt(slack1, 2)} m)`;
  $('rL').className = slack1 < 0.02 ? 'ok' : 'bad';
  const x0 = -R_TIE * Math.sin(SIDE0);
  $('rX').textContent = `${fmt(P.x, 3)} m` + (Math.abs(P.x - x0) < 0.01 ? (sideDir() ? ' (constante)' : '') : ' (desviando!)');
  $('rX').className = Math.abs(P.x - x0) < 0.01 ? 'ok' : 'bad';
  if (S.theta > 15 * DEG) {
    const top = V(0, H, 0).applyMatrix4(treePivot.matrixWorld);
    const dev = Math.atan2(top.x - x0 * H / R_TIE, top.z) / DEG;
    $('rDir').textContent = Math.abs(dev) < 0.5 ? '90° da linha de base ✓' : `${fmt(90 - dev, 1)}° (desvio ${fmt(Math.abs(dev), 1)}° para ${dev > 0 ? '+X' : '−X'})`;
    $('rDir').className = Math.abs(dev) < 0.5 ? 'ok' : 'bad';
  } else { $('rDir').textContent = '—'; $('rDir').className = ''; }
  $('rSide').textContent = sideDir() ? `${fmt(Math.abs(SIDE0) / DEG, 1)}° para ${sideDir()}` : '0°';
  updatePullVisuals();
  const pOn = pullEnabled() && S.dyn && S.k > 0.001;
  $('rT').textContent = pOn ? `${fmt(S.T / 1000, 2)} kN` : (pullEnabled() ? (S.falling ? 'frouxa' : 'esticada (sem carga)') : '—');
  $('rGain').textContent = pOn ? `×${fmt(S.gain, 1)} (α = ${fmt(S.alpha2 / DEG, 1)}°)` : '—';
  $('rTau').textContent = pOn ? `${fmt(S.tau / 1000, 1)} / ${fmt(Math.max(0, -K_GRAV * I_HINGE * Math.sin(S.theta)) / 1000, 1)} kN·m` : '—';
  $('rLean').textContent = BACKLEAN < -0.01 * DEG ? `${fmt(-BACKLEAN / DEG, 1)}° (τ = ${fmt(K_GRAV * I_HINGE * Math.sin(-BACKLEAN) / 1000, 1)} kN·m)` : '0°';
  // corda guia: carga da inclinação lateral para −X (τ_lado = K·I·sen φ, braço ≈ 5,66 m) + componente da tração
  const t1Side = SIDE0 > 0 && !S.impacted ? K_GRAV * I_HINGE * Math.sin(SIDE0) / RHO : 0;
  const t1 = t1Side + (pOn ? S.T1 : 0);
  $('rT1').textContent = t1 > 1 ? `${fmt(t1 / 1000, 2)} kN` + (t1Side > 1 ? ' (lado)' : '') : (SIDE0 < 0 ? 'frouxa' : '—');
  $('rImp').textContent = S.impacted ? `${fmt(S.impactV, 1)} m/s (${fmt(S.impactV * 3.6, 0)} km/h)` : '—';
  chipAngle.textContent = `θ = ${fmt(deg, 1)}°`;

  const k = stageKey();
  if (k !== lastStageKey) {
    lastStageKey = k;
    $('stageName').textContent = STAGES[k][0];
    $('stageDesc').textContent = STAGES[k][1];
    chipStage.textContent = STAGES[k][0];
  }

  // Câmera automática (roteiro)
  if (autoCam && playing) {
    if (S.t < TL.notchStart - 0.3) goToCam('geral');
    else if (S.dyn && !S.falling && pullEnabled()) goToCam('tracao', 1.6);
    else if (!S.falling || S.t - S.tFallStart < 0.9) goToCam('base', 1.8);
    else if (!S.impacted || S.settleT < 2.5) goToCam('queda', 1.6);
    else goToCam('geral', 2.2);
  }
}

/* --- Controles --- */
function setPlaying(p) {
  playing = p;
  if (p && S.settled && S.settleT > 3) resetSim();
  $('btnPlay').textContent = p ? '❚❚ Pause' : '▶ Play';
  $('fabPlay').textContent = p ? '❚❚' : '▶';
  if (p) { if (soundOn()) ac(); if ($('tgAutoHide').checked) setUiHidden(true); }
  else sawStop();
}
function setUiHidden(h) { document.body.classList.toggle('ui-hidden', h); }
$('btnPlay').onclick = () => setPlaying(!playing);
$('fabPlay').onclick = () => setPlaying(!playing);
$('btnReplay').onclick = () => { resetSim(); lastStageKey = ''; autoCam = $('tgAuto').checked; setPlaying(true); };
$('btnHide').onclick = () => setUiHidden(true);
$('fabShow').onclick = () => setUiHidden(false);
$('btnXray').onclick = $('fabXray').onclick = () => setXray(!xray.visible);
document.querySelectorAll('.spdBtn').forEach(b => b.onclick = () => {
  speed = parseFloat(b.dataset.spd);
  document.querySelectorAll('.spdBtn').forEach(x => x.classList.toggle('active', x === b));
});
function manualCam() { autoCam = false; $('tgAuto').checked = false; }
document.querySelectorAll('.camBtn').forEach(b => b.onclick = () => { manualCam(); goToCam(b.dataset.cam); });
$('btnFree').onclick = () => {
  manualCam(); camTween = null; currentCam = null;
  document.querySelectorAll('.camBtn').forEach(b => b.classList.remove('active'));
};
$('tgAuto').onchange = e => { autoCam = e.target.checked; };
$('tgSound').onchange = e => { if (!e.target.checked) sawStop(); };
controls.addEventListener('start', () => {
  camTween = null; if (currentCam !== 'amarracao') currentCam = null;
  if (autoCam) manualCam();
  if (!currentCam) document.querySelectorAll('.camBtn').forEach(b => b.classList.remove('active'));
});
addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
  if (e.code === 'KeyG') setXray(!xray.visible);
  if (e.code === 'KeyH') setUiHidden(!document.body.classList.contains('ui-hidden'));
  if (e.code === 'KeyR') $('btnReplay').click();
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); labelRenderer.setSize(innerWidth, innerHeight);
  pMat.uniforms.uScale.value = innerHeight * 0.5;
  if (currentCam) { const c = currentCam; currentCam = null; goToCam(c, 0.6); }
});

/* =========================================================================
   14. LOOP PRINCIPAL
   ========================================================================= */
const clock = new THREE.Clock();
function loop() {
  const rdt = Math.min(clock.getDelta(), 0.05);
  elapsed += rdt;
  windU.uTime.value = elapsed;
  const dt = rdt * speed;
  if (playing) {
    stepSim(dt);
    if (S.settled && S.settleT > 3 && !S.endT) { S.endT = 1; setPlaying(false); setUiHidden(false); }
  }
  applyState();
  updateParticles(playing ? dt : 0);
  updateCamera(rdt);
  controls.update();

  // Tremor de câmera (aplicado só durante o render)
  shake *= Math.exp(-4.5 * rdt);
  shakeOff.set(rr(-1, 1), rr(-1, 1), rr(-1, 1)).multiplyScalar(shake);
  camera.position.add(shakeOff);
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  camera.position.sub(shakeOff);
  requestAnimationFrame(loop);
}
// Controles da tração
$('slF').oninput = e => { pullF = +e.target.value; updatePullUI(); };
$('slA').oninput = e => { pullAlphaDeg = +e.target.value; updatePullUI(); };
$('slSide').oninput = e => {
  SIDE0 = -(+e.target.value) * DEG;            // controle: esquerda = −X, direita = +X
  if (S.dyn) { setPlaying(false); resetSim(); } else { S.phi = SIDE0; setGuideLength(); }
  STAGES = buildStages(); lastStageKey = ''; updatePullUI();
};
$('slLean').oninput = e => {
  BACKLEAN = -(+e.target.value) * DEG;
  if (S.dyn) { setPlaying(false); resetSim(); } else { S.theta = BACKLEAN; setGuideLength(); }
  STAGES = buildStages(); lastStageKey = ''; updatePullUI();
};
$('tgPull').onchange = () => { setPlaying(false); resetSim(); STAGES = buildStages(); lastStageKey = ''; updatePullUI(); };
updatePullUI();

// Seletor de espécie: troca na hora, sem recarregar (funciona com o arquivo aberto localmente)
function updateTitle() {
  document.querySelector('#title h1').textContent = IS_PALM
    ? 'Derrubada direcionada — gerivá (Syagrus romanzoffiana)' : 'Derrubada direcionada — simulação de campo';
  document.querySelector('#title p').textContent = (IS_PALM ? 'Estipe H = 12 m' : 'H = 12 m')
    + ' · amarração a 2/3 H · estaca fixa a 8 m · corda inextensível L ≈ 11,31 m · queda a 90°';
  document.querySelectorAll('.spBtn').forEach(b => b.classList.toggle('active', b.dataset.sp === curSpecies));
}
function switchSpecies(key) {
  if (key === curSpecies) return;
  setPlaying(false);
  activateSpecies(key);
  STAGES = buildStages(); lastStageKey = '';
  updateSpeciesCams();
  updateTie2(); updateFallZone(); updatePullUI();
  resetSim();
  setXray(xray.visible);
  updateTitle();
  if (currentCam) { const c = currentCam; currentCam = null; goToCam(c, 0.8); }
}
document.querySelectorAll('.spBtn').forEach(b => b.onclick = () => switchSpecies(b.dataset.sp));
updateTitle();
updateFallZone();
setXray(false);
goToCam('geral', 0.01);
applyState();
loop();
$('loading').style.opacity = 0; setTimeout(() => $('loading').remove(), 600);

window.__felling = { S, pullPreview, stepSim, setXray, goToCam, resetSim, setPlaying, switchSpecies, get K_GRAV() { return K_GRAV; } };
