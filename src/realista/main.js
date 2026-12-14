import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { DEG, H, R_TIE, ANCHOR, L_ROPE, A2, SITE, H_SCALE } from '../core/constants.js';
import { tieText } from '../core/site.js';
import { treeFromField, SPECIES as TREE_SPECIES } from '../core/tree.js';
import { buildSitePanel } from '../ui/sitePanel.js';
import { fmt, clamp01, smooth, sstep } from '../core/math.js';
import { pullCalc, ropeLength, pullCurve, stopAngle, pullPreview as corePullPreview } from '../core/pull.js';
import { ROPES, DEFAULT_ROPE } from '../core/ropes.js';
import { initLayout, buildSidebar, renderStartPanel, renderRopePanel } from '../ui/panels.js';
import { ropeLoadTint, makeLoadHalo, setLoadHalo } from '../ui/ropeTint.js';
import { guideTension } from '../core/guide.js';
import { treeMass, HINGE_DAMP, pullRamp, hingeSubstep, simulateFall } from '../core/hinge.js';
// random.js precisa ser o primeiro consumidor do RNG: a ordem das chamadas define o cenário
import { rand, rr, vnoise, fbm } from './random.js';
import { canvasTex, drawBark, drawEndGrain, drawFreshWood, drawGrass, drawLeaves, drawPalmEnd, drawRope, drawSoftDot, drawSoil, drawStipe } from './textures.js';
import { soundOn, ac, sndCrack, sndThud, sawStart, sawStop } from './audio.js';

/* =========================================================================
   1. CONSTANTES GEOMÉTRICAS E FÍSICAS
   ========================================================================= */
// H, R_TIE, ANCHOR (P_solo), L_ROPE, A2 e DEG vêm de src/core/constants.js
const GROUND = -0.30;                           // cota do terreno na área de trabalho

/* ---- Espécie (seletor na interface, troca SEM recarregar a página) ----
   As duas espécies são montadas ao abrir; o seletor só alterna a visível e
   atualiza as constantes abaixo. A geometria-base (dobradiça, amarração, estaca,
   L, 90°) é idêntica; mudam o visual, os raios (que dimensionam a boca de
   corte) e a distribuição de massa — calculados do DAP e da altura (core/tree.js).
   Medidas abaixo para a árvore de 12 m; copa e câmeras escalam com H_SCALE. */
const SPECIES_DEF = {
  // Gerivá (Syagrus romanzoffiana): estipe fino e quase cilíndrico, copa pesada no topo
  geriva: {
    thetaImpact: 91.0, crownFrom: 9.5, crownReach: 15.5, crownWide: 3.2,
    baseCam: { pos: [1.3, 0.42, 1.5], tgt: [0, 0.1, 0] },
    geralCam: { pos: [18, 8.5, 21], tgt: [2.5, 4.5, 5] } },
  // Árvore folhosa genérica: tronco cônico, copa distribuída
  arvore: {
    thetaImpact: 89.2, crownFrom: 5, crownReach: 13, crownWide: 2.4,
    baseCam: { pos: [1.9, 0.5, 2.1], tgt: [0, 0.12, 0] },
    geralCam: { pos: [17, 7, 20], tgt: [2.5, 3, 5] } }
};
const DAMP = HINGE_DAMP;                         // amortecimento (ar + fibras)
const BACK_Y = 0.03;                            // corte de abate ligeiramente acima do piso
const SPECIES_R0 = { geriva: 0.21, arvore: 0.38 };           // raio da base da árvore de referência (12 m)
let FIELD, SC;                                              // medidas de campo e enquadramentos escalados
let IS_PALM, SP, R_BASE, R_TOP, NOTCH_TOP, NOTCH_OUT, NOTCH_APEX, HINGE_BACK,
    M_TRUNK, M_CROWN, H_CROWN, I_HINGE, K_GRAV, THETA_IMPACT, KERF_MAX;
function setSpeciesConsts(key) {
  IS_PALM = key === 'geriva'; SP = SPECIES_DEF[key];
  FIELD = treeFromField(key, SITE);                         // massas e raios pelo DAP e pela altura
  R_BASE = FIELD.rBase; R_TOP = FIELD.rTop;                 // raios do tronco/estipe (padrão 0,38/0,11 e 0,21/0,17)
  const rs = R_BASE / SPECIES_R0[key];                      // escala do close da base
  SC = { crownFrom: SP.crownFrom * H_SCALE, crownReach: SP.crownReach * H_SCALE, crownWide: SP.crownWide * H_SCALE,
         baseCam: { pos: SP.baseCam.pos.map(v => v * rs), tgt: SP.baseCam.tgt.map(v => v * rs) },
         geralCam: { pos: SP.geralCam.pos.map(v => v * H_SCALE), tgt: SP.geralCam.tgt.map(v => v * H_SCALE) } };
  // Parâmetros do corte (proporcionais ao raio; dobradiça ≈ origem)
  NOTCH_TOP = R_BASE * 1.45;                                // altura do corte superior na face
  NOTCH_OUT = R_BASE + 0.08;                                // além da casca
  NOTCH_APEX = R_BASE * 0.4;                                // vértice: profundidade ≈ 30% do diâmetro
  HINGE_BACK = R_BASE * 0.16;                               // fim do corte de abate -> dobradiça ≈ 12% do diâmetro
  KERF_MAX = Math.PI - Math.acos(HINGE_BACK / R_BASE);      // fenda do corte de abate até a dobradiça
  // Massa/inércia (tronco = haste uniforme; copa = massa concentrada em h_c)
  M_TRUNK = FIELD.mTrunk; M_CROWN = FIELD.mCrown; H_CROWN = FIELD.hCrown;
  ({ I: I_HINGE, K: K_GRAV } = treeMass({ H, mTrunk: M_TRUNK, mCrown: M_CROWN, hCrown: H_CROWN }));   // [kg·m²], [1/s²]
  THETA_IMPACT = SP.thetaImpact * DEG;                      // contato com o solo (estipe fino desce um pouco além de 90°)
}
const START_SPECIES = new URLSearchParams(location.search).get('especie') === 'geriva' ? 'geriva' : 'arvore';
setSpeciesConsts(START_SPECIES);

// Linha do tempo (segundos de simulação)
const TL = { notchStart: 3.5, notchEnd: 7.5, backStart: 8.0, backEnd: 11.5, fallStart: 11.7 };

const IS_MOBILE = matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 600;

/* =========================================================================
   2. UTILITÁRIOS (rótulos e afins)
   RNG com semente + ruído: ./random.js · texturas Canvas: ./textures.js · áudio: ./audio.js
   ========================================================================= */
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

// Árvores mais altas que 12 m: sombra, neblina e mata ao fundo crescem junto (SS = 1 no padrão)
const SS = Math.max(1, H_SCALE);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb9c9d6, 0.0085 / SS);   // a câmera se afasta SS vezes: mesma neblina sobre a árvore

const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 4000);
camera.position.set(17 * H_SCALE, 7 * H_SCALE, 20 * H_SCALE);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(2.5, 3, 5);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 0.6;
controls.maxDistance = 120 * Math.max(1, H_SCALE);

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
sun.target.position.set(3, 0, 5 * SS);                 // centro da área de sombra: acompanha a faixa de queda
sun.position.copy(SUN_DIR).multiplyScalar(40 * SS).add(sun.target.position);
sun.castShadow = true;
sun.shadow.mapSize.setScalar((IS_MOBILE ? 1024 : 2048) * (SS > 1.5 && !IS_MOBILE ? 2 : 1));   // área maior: mais texels
const SH = 17 * SS;                                     // meia-largura da área com sombra (padrão 17 m)
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 100 * SS });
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
  const dx = Math.max(-5 - x, 0, x - (ANCHOR.x + 3)), dz = Math.max(-12 - z, 0, z - A2.z);   // padrão: x até 11, z até 16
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
    const near = Math.max(1 - sstep(0.6, 2.8, Math.hypot(x, z)), 1 - sstep(0.4, 1.8, Math.hypot(x - ANCHOR.x, z)));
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
    if (Math.hypot(x, z) < 0.9 || Math.hypot(x - ANCHOR.x, z) < 0.6) continue;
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
    const h = rr(6, 14) * SS;                                   // mata do mesmo porte da árvore cortada
    trunks.setMatrixAt(i, m.compose(new THREE.Vector3(x, y - 0.2, z), q, new THREE.Vector3(Math.sqrt(SS), h * 0.7, Math.sqrt(SS))));
    for (let k = 0; k < 2; k++) {
      const s = rr(2.2, 4) * (1 - k * 0.3) * SS;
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

  /* ---- Fibras da dobradiça rompida (só aparecem depois do impacto) ----
     Lascas em pé no topo do toco, na faixa da dobradiça (entre o fim do corte de abate e o
     vértice do entalhe), puxadas para +Z pelo tronco que se soltou. Posições por um hash
     fixo, sem rand(): a ordem dos sorteios define o cenário e não pode mudar. */
  const fiberHash = i => { const s = Math.sin(i * 127.1 + (IS_PALM ? 311.7 : 74.7)) * 43758.5453; return s - Math.floor(s); };
  const fibers = new THREE.Group();
  fibers.visible = false;
  stumpGroup.add(fibers);
  const fiberMat = new THREE.MeshStandardMaterial({ map: freshTex, roughness: 0.9 });
  const nFib = IS_PALM ? 30 : 18;
  for (let i = 0; i < nFib; i++) {
    const h = k => fiberHash(i * 5 + k);
    const w = IS_PALM ? 0.005 + 0.004 * h(0) : 0.012 + 0.016 * h(0);       // palmeira: fibras finas e longas
    const l = IS_PALM ? 0.1 + 0.16 * h(1) : 0.04 + 0.11 * h(1);
    const g = new THREE.BoxGeometry(w, l, w * 0.6); g.translate(0, l / 2, 0);
    const f = new THREE.Mesh(g, fiberMat);
    const z = HINGE_BACK + (NOTCH_APEX - HINGE_BACK) * h(2);
    const xMax = Math.sqrt(Math.max(0, R_BASE * R_BASE - z * z)) * 0.92;
    f.position.set((h(3) * 2 - 1) * xMax, 0, z);
    f.rotation.set(0.35 + 0.6 * h(4), 0, (h(1) - 0.5) * 0.5);               // inclinadas para +Z (sentido da queda)
    f.castShadow = true;
    fibers.add(f);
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
    let y = (4.6 + (i / 12) * 6.6 + rr(-0.3, 0.3)) * H_SCALE;   // galhos entre 38 % e 93 % de H
    if (Math.abs(y - R_TIE) < 0.45) y += 0.9;                  // libera a região da amarração
    let az = i * 2.399 + rr(-0.3, 0.3);
    // evita galhos na direção da corda (+X) perto da amarração
    if (Math.abs(y - R_TIE) < 1.6 && Math.cos(az) > 0.75) az += 1.2;
    const yr = y / H_SCALE;                                   // altura equivalente na árvore de 12 m
    const el = rr(48, 72) * DEG * (1 - (yr - 4.6) / 14);
    const dir = new THREE.Vector3(Math.sin(az) * Math.sin(el), Math.cos(el), Math.cos(az) * Math.sin(el)).normalize();
    const rTrunk = R_BASE + (R_TOP - R_BASE) * (y / H);
    const start = new THREE.Vector3(Math.sin(az) * rTrunk * 0.6, y, Math.cos(az) * rTrunk * 0.6);
    addBranch(start, dir, rr(2.0, 3.3) * (1 - (yr - 4.6) / 16) * H_SCALE, rr(0.08, 0.12) * (1 - (yr - 4.6) / 14) * Math.sqrt(H_SCALE), 0);
  }
  leafSpots.push({ p: new THREE.Vector3(0, 11.9 * H_SCALE, 0), r: 1.2 }, { p: new THREE.Vector3(0, 10.8 * H_SCALE, 0), r: 1.3 });
  if (H_SCALE !== 1) leafSpots.forEach(s => { s.r *= H_SCALE; });   // cachos de folhas acompanham a copa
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

  return { key, stumpGroup, pivotGroup, crown, crownMats, knot, fibers };
}
const SPECIES = { arvore: buildSpecies('arvore'), geriva: buildSpecies('geriva') };
let crown, crownMats, knot, fibers, curSpecies;
/** Torna visível a espécie escolhida e aplica suas constantes. */
function activateSpecies(key) {
  setSpeciesConsts(key);
  curSpecies = key;
  Object.values(SPECIES).forEach(sp => { sp.stumpGroup.visible = sp.pivotGroup.visible = sp.key === key; });
  ({ crown, crownMats, knot, fibers } = SPECIES[key]);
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
    const z = rr(0.6, SC.crownReach), wide = z > SC.crownFrom ? SC.crownWide : 0.8;
    const x = rr(-wide, wide);
    emit({ pos: V(x, GROUND + rr(0, 0.3), z), vel: V(x * rr(0.3, 1.2) + rr(-0.8, 0.8), rr(0.4, 2.6) * strength, rr(-0.8, 1.4)),
      max: rr(2.2, 4.5), size: rr(0.6, 1.6), grow: 1.8, color: [0.66 + rr(-0.05, 0.05), 0.58, 0.47], a0: rr(0.25, 0.5),
      g: -0.15, drag: 1.4 });
  }
  for (let i = 0; i < (IS_MOBILE ? 140 : 260) * strength; i++) {                 // folhas e gravetos
    emit({ pos: V(rr(-1, 1) * SC.crownWide, GROUND + rr(0.2, 2), rr(SC.crownFrom, SC.crownReach)), vel: V(rr(-2, 2), rr(1.5, 4.5) * strength, rr(-1.5, 2)),
      max: rr(2.5, 4.5), size: rr(0.06, 0.12), color: rand() < 0.7 ? [0.3, 0.48, 0.18] : [0.55, 0.42, 0.2], g: 2.2, drag: 1.6, flutter: 6 });
  }
}
/** Ruptura da dobradiça: lascas e fibras saltam do toco quando o tronco se solta. */
function hingeBurst() {
  const n = IS_MOBILE ? 50 : 90;
  for (let i = 0; i < n; i++)
    emit({ pos: V(rr(-0.85, 0.85) * R_BASE, rr(0, 0.08), rr(HINGE_BACK, NOTCH_APEX)), vel: V(rr(-2, 2), rr(1, 3.4), rr(0.2, 2.6)),
      max: rr(0.7, 1.5), size: rr(0.03, 0.08), color: rand() < 0.6 ? [0.86, 0.72, 0.5] : [0.62, 0.47, 0.3], g: 9.8, drag: 0.5 });
}

/* Galhos quebrados no impacto: pedaços que saltam da copa, giram, quicam e assentam deitados.
   Só visual (não entram na dinâmica da queda). Na palmeira, pedaços de ráquis e folhas secas. */
const DEB_N = IS_MOBILE ? 8 : 14;
const debGeo = new THREE.CylinderGeometry(0.65, 1, 1, 6);              // unitário: escala (r, l, r) por pedaço
const debMat = { arvore: new THREE.MeshStandardMaterial({ color: 0x5c4634, roughness: 1 }),
                 geriva: new THREE.MeshStandardMaterial({ color: 0x8f7d4c, roughness: 1 }) };
const debris = Array.from({ length: DEB_N }, () => {
  const m = new THREE.Mesh(debGeo, debMat.arvore);
  m.visible = false; m.castShadow = true; scene.add(m);
  return { m, vel: V(0, 0, 0), w: V(0, 0, 0), r: 0, rest: false, restQ: new THREE.Quaternion() };
});
const eTmp = new THREE.Euler(), qTmp = new THREE.Quaternion();
function breakBranches(strength) {
  const sw = Math.sqrt(H_SCALE);
  debris.forEach(d => {
    d.r = (IS_PALM ? rr(0.012, 0.022) : rr(0.02, 0.05)) * sw;
    d.m.material = debMat[curSpecies];
    d.m.scale.set(d.r, rr(0.35, 1.1) * sw, d.r);
    // nasce na copa já deitada (coordenadas locais da árvore -> mundo), logo acima do solo
    d.m.position.set(rr(-0.8, 0.8) * SC.crownWide, rr(SC.crownFrom, SC.crownReach), rr(-0.2, 0.6)).applyMatrix4(treePivot.matrixWorld);
    d.m.position.y = Math.max(d.m.position.y, terrainH(d.m.position.x, d.m.position.z) + 0.2);
    d.m.quaternion.setFromEuler(eTmp.set(rr(0, 6.28), rr(0, 6.28), rr(0, 6.28)));
    d.vel.set(rr(-2.2, 2.2), rr(2, 4.5) * strength, rr(-1.2, 2));
    d.w.set(rr(-9, 9), rr(-9, 9), rr(-9, 9));
    d.rest = false; d.m.visible = true;
  });
}
function updateDebris(dt) {
  if (dt <= 0) return;
  for (const d of debris) {
    if (!d.m.visible) continue;
    if (d.rest) { d.m.quaternion.slerp(d.restQ, Math.min(1, 8 * dt)); continue; }   // termina de deitar
    d.vel.y -= 9.8 * dt;
    d.vel.multiplyScalar(Math.max(0, 1 - 0.4 * dt));
    d.m.position.addScaledVector(d.vel, dt);
    d.m.quaternion.multiply(qTmp.setFromEuler(eTmp.set(d.w.x * dt, d.w.y * dt, d.w.z * dt)));
    const gy = terrainH(d.m.position.x, d.m.position.z) + d.r;
    if (d.m.position.y < gy) {
      d.m.position.y = gy;
      if (d.vel.y < -1.5) {                                    // quica e perde energia
        d.vel.set(d.vel.x * 0.45, -d.vel.y * 0.3, d.vel.z * 0.45); d.w.multiplyScalar(0.5);
      } else {                                                 // assenta com o eixo na horizontal
        d.rest = true;
        d.restQ.setFromEuler(eTmp.set(Math.PI / 2, Math.atan2(d.vel.x, d.vel.z) + rr(-0.6, 0.6), 0, 'YXZ'));
      }
    }
  }
}
function clearDebris() { debris.forEach(d => { d.m.visible = false; d.rest = false; }); }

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
// Halos coloridos pela carga do instante (só com o Raio-X ligado): verde, âmbar ou vermelho
const guideHalo = makeLoadHalo(0.075); scene.add(guideHalo);
const pullHalo = new THREE.Mesh(new THREE.BufferGeometry(),
  new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
pullHalo.renderOrder = 5; pullHalo.visible = false; scene.add(pullHalo);
const tieMark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), glow(0x46d39a)); tieMark.renderOrder = 22; xray.add(tieMark);
const ancMark = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), glow(0xff4d3d)); ancMark.position.copy(ANCHOR); ancMark.renderOrder = 22; xray.add(ancMark);
const lblTie = xLabel(`Amarração (${tieText(SITE)})`, 'lbl3d green big', xray, V());
xLabel('Ponto Fixo no Solo', 'lbl3d red big', xray, ANCHOR.clone().add(V(0.3, 0.8, -0.4)));
xLabel('Base / Entalhe de Corte', 'lbl3d amber big', xray, V(-0.9, 0.9, 0.9));
xLabel('Direção da Queda (90°)', 'lbl3d amber big', xray, V(0, GY + 0.1, 13.5));
xLabel(`Linha de base = ${fmt(ANCHOR.x)} m`, 'dim', xray, V(ANCHOR.x / 2, GY + 0.05, -0.6));
const lblRope = xLabel(`L = ${fmt(L_ROPE, 3)} m`, 'dim', xray, V());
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
   Física em src/core/pull.js: T = F·cos β / (2·sen α), com a corda de
   comprimento fixo desde o início da puxada (α cresce conforme a árvore
   avança). A árvore tem inclinação contrária (backlean) de 2°, que sem a
   tração a manteria em pé.
   ========================================================================= */
let BACKLEAN = -2 * DEG;                    // inclinação contrária inicial (controle θ₀)
// Inclinação lateral φ₀ (rotação em Z; φ > 0 = para −X, longe da estaca da corda guia).
// Para −X a corda guia fica esticada e segura o tronco: P_tronco mantém x constante e a queda
// continua paralela a +Z. Para +X (rumo à estaca) a corda não empurra: fica frouxa e a
// inclinação cresce durante a queda — a árvore desvia do alvo.
let SIDE0 = 0;
const sideDir = () => SIDE0 > 0.01 * DEG ? '−X' : SIDE0 < -0.01 * DEG ? '+X' : '';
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
  const w = SC.crownWide, z1 = SC.crownReach, mat = glow(0xff4d3d, 0.75);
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
const lblA2 = xLabel(`Ancoragem de tração (${fmt(A2.z, 1)} m)`, 'lbl3d amber', pullX, A2.clone().add(V(0.4, 0.8, 0.3)));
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
const HANDS = { y: HAND_Y, dx: PERSON_DX };        // corda 3: das mãos até o ponto puxado
function pullState(theta, t) {
  // O comprimento da corda de tração é fixado quando a pessoa começa a puxar (α do controle em θ₀).
  if (!S.lenFixed) { S.L2 = ropeLength(theta, pullAlphaDeg); S.lenFixed = true; }
  // força: sobe em 1,5 s; a pessoa solta entre 8° e 15° de inclinação
  const k = pullRamp(t, S.tPull, theta);
  const c = pullCalc(theta, S.L2, pullF * k, HANDS, ropeSpec.EA);
  S.k = k; S.D2 = c.D; S.Fapp = pullF * k; S.alpha2 = c.alpha;
  S.T = c.T; S.gain = c.gain; S.tau = c.tau;
  S.beta = c.beta; S.stretch = c.stretch;
  if (k > 0.02) S.Tpeak = Math.max(S.Tpeak, c.T);              // pico real (a árvore anda antes de F chegar ao máximo)
  return S.tau;
}
/** Previsão (antes do Play) com os valores dos controles, na inclinação inicial. */
let ropeSpec = ROPES[DEFAULT_ROPE];                      // diâmetro escolhido no painel de cordas (rigidez EA e ruptura)
let UI = null;                                        // coluna lateral (montada antes do primeiro updatePullUI)
const pullArgs = () => ({ theta0: BACKLEAN, alphaDeg: pullAlphaDeg, F: pullF, K: K_GRAV * I_HINGE, hands: HANDS, EA: ropeSpec.EA });
const pullPreview = () => corePullPreview(pullArgs());
/** Previsão: a mesma queda simulada, sem efeitos visuais. */
function predictFall() {
  const on = pullEnabled(), Lr = ropeLength(BACKLEAN, pullAlphaDeg);
  return simulateFall({
    K: K_GRAV, I: I_HINGE, theta0: BACKLEAN, thetaEnd: THETA_IMPACT, damp: DAMP,
    tauExt: on ? (th, t) => pullCalc(th, Lr, pullF * pullRamp(t, 0, th), HANDS, ropeSpec.EA).tau : () => 0,
    cosPhi: th => Math.cos(SIDE0 < 0 ? SIDE0 * (1 + 2.2 * sstep(0, 55 * DEG, th)) : SIDE0),
    kick: !on && BACKLEAN === 0 ? { theta: 0.25 * DEG, omega: 0.9 * DEG } : null
  });
}
function updatePullUI() {
  document.getElementById('vF').textContent = `${pullF} N`;
  document.getElementById('vA').textContent = `${fmt(pullAlphaDeg, 1)}°`;
  const pv = pullPreview(), pill = document.getElementById('pullPill');
  document.getElementById('vLean').textContent = `${fmt(-BACKLEAN / DEG, 1)}°`;
  document.getElementById('vSide').textContent = sideDir() ? `${fmt(Math.abs(SIDE0) / DEG, 1)}° ${sideDir()}` : '0°';
  const on = pullEnabled(), fall = predictFall(), stop = fall.stuck ? fall.theta[fall.theta.length - 1] : null;
  // previsão detalhada na coluna lateral; na barra fica só o veredito
  const v = renderStartPanel(UI.pull, { pv: on ? pv : null, F: pullF, alphaDeg: pullAlphaDeg, fall, theta0: BACKLEAN });
  UI.chart.setData(pullCurve(pullArgs()), on ? stop : null);
  document.getElementById('chartPanel').style.display = on ? '' : 'none';
  if (v) {
    pill.textContent = v.short + (on ? ` · T ≤ ${fmt(pv.T / 1000, 2)} kN` : '');
    pill.className = 'pill ' + (v.cls === 'st-ok' ? 'ok' : 'bad');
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
const CAMS = {                                       // pensados para 12 m; escalados com H abaixo
  copa:      { pos: V(4.5, 13.5, 5), tgt: V(0, 11.8, 0) },
  superior:  { pos: V(4, 34, 5.7),    tgt: V(4, 0, 5.5) },
  amarracao: { follow: true, off: V(3.2, 0.9, 2.6) },
  queda:     { pos: V(-14, 4.2, 0.5), tgt: V(0, 2.8, 4.8) },
  tracao:    { pos: V(-22, 5.2, 15.5), tgt: V(-2.5, 3.4, 5.5) }
};
for (const c of Object.values(CAMS)) if (c.pos) { c.pos.multiplyScalar(H_SCALE); c.tgt.multiplyScalar(H_SCALE); }
/** Presets que dependem da espécie (enquadramento geral e close da base). */
function updateSpeciesCams() {
  CAMS.geral = { pos: V(...SC.geralCam.pos), tgt: V(...SC.geralCam.tgt) };
  CAMS.base = { pos: V(...SC.baseCam.pos), tgt: V(...SC.baseCam.tgt) };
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
    tFallStart: 0, tImpact: 0, impactV: 0, squash: 1, squashV: 0, cracked: false, sawLast: 0, endT: 0, rupOff: V(0, 0, 0),
    dyn: false, tPull: 0, lenFixed: false, L2: 0, alpha2: 0, k: 0, T: 0, gain: 0, tau: 0, Tpeak: 0, T1peak: 0, beta: 0, stretch: 0, Fapp: 0, stuck: false });
  setNotch(NOTCH_OUT + 0.01); setKerf(0);
  parts.forEach(p => p.alive = false);
  crown.scale.set(1, 1, 1);
  treePivot.position.set(0, 0, 0);
  clearDebris();
  sawStop();
}
resetSim();
let playing = false, speed = 1, elapsed = 0;

const buildStages = () => ({
  prep:  ['Preparação', (BACKLEAN < -0.01 * DEG ? `Árvore inclinada ${fmt(-BACKLEAN / DEG, 1)}° para trás, na direção do galpão: a queda natural seria sobre o obstáculo. As cordas vão guiá-la para o lado oposto. ` : '')
    + (SIDE0 > 0.01 * DEG ? `Inclinação lateral de ${fmt(SIDE0 / DEG, 1)}° para −X: a corda guia trabalha esticada e segura o tronco de lado. ` : '')
    + (SIDE0 < -0.01 * DEG ? `Inclinação lateral de ${fmt(-SIDE0 / DEG, 1)}° para +X, rumo à estaca: a corda guia NÃO segura esse lado (corda só puxa). Deixe a dobradiça mais grossa do lado da inclinação ou mude a ancoragem. ` : '')
    + (IS_PALM
    ? `Gerivá com estipe de ${fmt(H, 1)} m. Corda trançada amarrada a ${tieText(SITE)} (${fmt(R_TIE, 1)} m), abaixo da copa, e esticada até a estaca fixa a ${fmt(ANCHOR.x, 1)} m. As folhas balançam ao vento.`
    : `Corda trançada amarrada a ${tieText(SITE)} (${fmt(R_TIE, 1)} m) e esticada até a estaca fixa a ${fmt(ANCHOR.x, 1)} m da base. A copa balança ao vento.`)],
  notch: ['Entalhe direcional (boca de corte)', 'Cunha aberta na face +Z, exatamente a 90° da linha tronco–estaca, com ≈ 30% do diâmetro de profundidade.'],
  back:  ['Corte de abate (back cut)', 'Corte pelo lado oposto, ligeiramente acima do piso da boca, parando antes de atingir a dobradiça de madeira.'
    + (IS_PALM ? ' Atenção: o estipe da palmeira é fibroso (sem anéis) e forma uma dobradiça pouco resistente — a corda guia é essencial.' : '')],
  fall:  ['Tombamento', 'A dobradiça estala e guia o giro. Início lento, aceleração gravitacional crescente; a corda segue esticada com L constante.'
    + (IS_PALM ? ' Com a massa concentrada no topo, a inércia é maior e a queda começa ainda mais lenta.' : '')
    + (pullEnabled() ? ' A corda de tração afrouxa sozinha logo no início: a pessoa solta e a gravidade assume.' : '')
    + (SIDE0 > 0.01 * DEG ? ' Com a inclinação para −X, P_tronco anda num plano x = constante: a queda segue paralela a +Z.' : '')
    + (SIDE0 < -0.01 * DEG ? ' Inclinação para +X: a corda guia afrouxa e a árvore desvia do alvo — veja a direção da queda.' : '')],
  pull:  ['Tração lateral — alavanca de arranque', `Uma pessoa puxa pelo meio a corda de tração, a 90° dela. Com desvio α pequeno, T = F / (2·sen α) fica muitas vezes maior que a força da pessoa e vence a inclinação contrária de ${fmt(-BACKLEAN / DEG, 1)}°. A corda estica sob carga, então α já cresce ao puxar e o ganho real fica abaixo de 1/(2·sen α₀). A corda guia absorve só a componente lateral.`
    + ' Como a corda tem comprimento fixo, à medida que a árvore avança α aumenta e o ganho T/F cai.'],
  stuck: pullEnabled()
    ? ['Força insuficiente', `O torque da tração não vence o peso da inclinação contrária (θ₀ = ${fmt(-BACKLEAN / DEG, 1)}°): conforme a árvore avança, α aumenta e a tração cai até equilibrar o peso. Aumente F ou diminua α — e use Replay. Não termine o corte: a árvore cairia para trás, sobre o galpão.`]
    : ['Sem tração: árvore apoiada para trás', `Com θ₀ = ${fmt(-BACKLEAN / DEG, 1)}° para trás, a gravidade puxa a árvore contra as cordas, na direção do galpão. A corda guia sozinha não a faz cair para a frente: ative a corda de tração.`],
  rest:  ['Impacto e acomodação', SIDE0 < -0.01 * DEG
    ? 'Contato com o solo. Sem a corda guia para segurar a inclinação para +X, a árvore desviou do alvo: a guia só controla o lado oposto à sua estaca.'
    : 'Contato com o solo: a dobradiça rompe e o pé do tronco escorrega do toco, galhos quebram e a copa se acomoda. Até o impacto, P_tronco permaneceu num plano x = constante: queda paralela à direção de 90° da linha de base.']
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

/**
 * Deslocamento do tronco quando a dobradiça rompe no impacto (só visual, não muda a queda).
 * O pé avança ≈ 1,1 raio em +Z para sair de cima do toco e desce até a casca tocar o chão.
 * Se a corda guia estiver esticada, o ponto de amarração continua sobre a esfera de raio L1
 * em torno da estaca: a corda puxa o tronco de lado, rumo à estaca (deslocamento em x).
 */
function ruptureOffset() {
  const off = V(0, GROUND + R_BASE * Math.sin(S.theta) + 0.01, R_BASE * 1.1);
  treePivot.position.set(0, 0, 0); treePivot.rotation.set(S.theta, 0, S.phi); treePivot.updateMatrixWorld(true);
  const p0 = V(0, R_TIE, 0).applyMatrix4(treePivot.matrixWorld);
  if (L1 - p0.distanceTo(ANCHOR) < 0.02) {                     // corda guia esticada
    const d = p0.clone().add(off).sub(ANCHOR), rem = L1 * L1 - d.y * d.y - d.z * d.z;
    if (rem > 0) off.x = Math.max(-0.8, Math.min(0.8, -Math.sqrt(rem) - d.x));
  }
  return off;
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
    // sem corda de tração: pequena perturbação (estalo da dobradiça/peso da copa) rompe o equilíbrio
    if (!pullEnabled() && BACKLEAN === 0) { S.theta = 0.25 * DEG; S.omega = 0.9 * DEG; }
  }
  if (S.dyn && !S.falling && S.theta > 0.3 * DEG) { S.falling = true; S.tFallStart = S.t; }
  if (S.falling && !S.cracked && S.theta > 1.2 * DEG) { S.cracked = true; sndCrack(); splinters(); shake = Math.max(shake, 0.04); }

  // --- Dinâmica de corpo rígido em torno da dobradiça ---
  if (S.dyn && !S.settled) {
    const n = 8, h = dt / n, thMin = Math.min(BACKLEAN, 0);
    for (let i = 0; i < n; i++) {
      const tauPull = pullEnabled() ? pullState(S.theta, S.t) : 0;
      hingeSubstep(S, h, { K: K_GRAV, damp: DAMP, cosPhi: Math.cos(S.phi), extAcc: tauPull / I_HINGE, thetaMin: thMin });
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
          S.rupOff = ruptureOffset();                     // dobradiça rompe: o pé do tronco sai do toco
          hingeBurst(); breakBranches(0.6 + 0.4 * k); sndCrack();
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
  // depois do impacto a copa ainda "vibra" um pouco (oscilação amortecida dos galhos de cima)
  const wobble = S.impacted ? 0.01 * Math.exp(-3.2 * S.settleT) * Math.sin(15 * S.settleT) : 0;
  crown.rotation.x = Math.sin(elapsed * 0.7 + 1) * 0.004 * windAmt + wobble;
  // ruptura da dobradiça (só visual): o pé do tronco escorrega do toco e assenta no chão em ≈ 0,5 s
  const kRup = S.impacted ? 1 - Math.pow(1 - Math.min(1, S.settleT / 0.5), 3) : 0;
  treePivot.position.copy(S.rupOff).multiplyScalar(kRup);
  fibers.visible = kRup > 0;
  fibers.scale.set(1, Math.max(0.01, kRup), 1);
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
  $('rT').textContent = pOn ? `${fmt(S.T / 1000, 2)} kN (pico ${fmt(S.Tpeak / 1000, 2)} · corda +${fmt(S.stretch * 100, 1)}%)` : (pullEnabled() ? (S.falling ? 'frouxa' : 'esticada (sem carga)') : '—');
  $('rGain').textContent = pOn ? `×${fmt(S.gain, 1)} (α = ${fmt(S.alpha2 / DEG, 1)}°)` : '—';
  $('rTau').textContent = pOn ? `${fmt(S.tau / 1000, 1)} / ${fmt(Math.max(0, -K_GRAV * I_HINGE * Math.sin(S.theta)) / 1000, 1)} kN·m` : '—';
  $('rLean').textContent = BACKLEAN < -0.01 * DEG ? `${fmt(-BACKLEAN / DEG, 1)}° (τ = ${fmt(K_GRAV * I_HINGE * Math.sin(-BACKLEAN) / 1000, 1)} kN·m)` : '0°';
  // corda guia (src/core/guide.js): a queda em si não a carrega; só cargas laterais —
  // inclinação lateral (cai com cos θ), efeito centrífugo (alivia) e a puxada lateral na amarração
  const g1 = S.impacted ? { T: 0, side: 0 } : guideTension({ K: K_GRAV, I: I_HINGE, phi: S.phi, theta: S.theta, omega: S.omega,
    Fside: pOn ? S.Fapp * Math.cos(S.beta) / 2 : 0 });
  S.T1peak = Math.max(S.T1peak, g1.T);
  setLoadHalo(guideHalo, rope, g1.T, ropeSpec, xray.visible);
  const t2 = ropeLoadTint(pOn ? S.T : 0, ropeSpec);
  pullHalo.visible = xray.visible && pullEnabled() && t2.k > 0.02;
  if (pullHalo.visible) {
    setTube(pullHalo, _pts, 0.07);
    pullHalo.material.color.setHex(t2.color); pullHalo.material.opacity = 0.12 + 0.43 * t2.k;
  }
  UI.chart.setCursor(S.theta);
  renderRopePanel(UI.rope, ropeSpec, {
    pull: pullEnabled() ? { now: pOn ? S.T : 0, peak: S.Tpeak } : null,
    guide: { now: g1.T, peak: S.T1peak }
  }, { guideSlack: SIDE0 < -0.01 * DEG });
  $('rT1').textContent = g1.T > 1 ? `${fmt(g1.T / 1000, 2)} kN` + (Math.abs(g1.side) > 1 && SIDE0 > 0 ? ' (lado)' : '')
    : (SIDE0 < -0.01 * DEG ? 'frouxa' : '0 (a queda não estica a guia)');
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
  updateDebris(playing ? dt : 0);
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
UI = buildSidebar({ readout: document.getElementById('readout'),
  onRope: r => { ropeSpec = r; setPlaying(false); resetSim(); updatePullUI(); },
  site: buildSitePanel({ site: SITE, L: L_ROPE, pullStake: A2.z, extra: () => ({ especie: curSpecies }) }) });
initLayout();
// O botão de trocar de modo leva junto a locação (e o resto do endereço)
document.querySelectorAll('a.btnLink').forEach(a => { a.search = location.search; });
updatePullUI();

// Seletor de espécie: troca na hora, sem recarregar (funciona com o arquivo aberto localmente)
function updateTitle() {
  document.querySelector('#title h1').textContent = IS_PALM
    ? 'Derrubada direcionada — gerivá (Syagrus romanzoffiana)' : 'Derrubada direcionada — simulação de campo';
  document.querySelector('#title p').textContent = `${IS_PALM ? 'Estipe H' : 'H'} = ${fmt(H, 1)} m · DAP ${fmt(FIELD.dap * 100, 0)} cm`
    + ` · amarração a ${tieText(SITE)} · estaca fixa a ${fmt(ANCHOR.x, 1)} m · corda inextensível L ≈ ${fmt(L_ROPE)} m · queda a 90°`;
  document.getElementById('sitePanel')?.refresh({ tree: FIELD, K_I: K_GRAV * I_HINGE, speciesDap: TREE_SPECIES[curSpecies].dap });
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
