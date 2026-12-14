import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { DEG, H, R_TIE, ANCHOR, L_ROPE, A2, SITE, H_SCALE } from '../core/constants.js';
import { tieText } from '../core/site.js';
import { treeFromField, SPECIES } from '../core/tree.js';
import { buildSitePanel } from '../ui/sitePanel.js';
import { fmt, clamp01, smooth, sstep } from '../core/math.js';
import { pullCalc, ropeLength, pullCurve, pullPreview as corePullPreview } from '../core/pull.js';
import { guideTension } from '../core/guide.js';
import { ROPES, DEFAULT_ROPE } from '../core/ropes.js';
import { initLayout, buildSidebar, renderStartPanel, renderRopePanel } from '../ui/panels.js';
import { makeLoadHalo, setLoadHalo } from '../ui/ropeTint.js';
import { treeMass, pullRamp, simulateFall, sampleFall, timeForTheta } from '../core/hinge.js';

/* =========================================================================
   1. PARÂMETROS GEOMÉTRICOS (fonte única da verdade)
   ========================================================================= */
// H, R_TIE, ANCHOR, L_ROPE, A2 e DEG vêm de src/core/constants.js (locação no endereço da página)
const FIELD = treeFromField('arvore', SITE);       // massas e raios a partir do DAP (src/core/tree.js)
const R_BASE   = FIELD.rBase;                       // raio do tronco na base [m] (padrão 0,38)
const R_TOP    = FIELD.rTop;                        // raio do tronco no topo [m]
const TIE_TXT  = tieText(SITE);                     // "2/3 H" ou a fração em %

/* Linha do tempo da animação automática [s] */
const T = {
  prepEnd:  5.0,   // fim da Etapa 1
  notchEnd: 8.0,   // entalhe direcional completo
  cutEnd:  11.0,   // corte de abate completo (fim da Etapa 2)
  fallStart:12.0,  // início do tombamento
  fallEnd: 18.0,   // contato com o solo (θ = 90°): recalculado pela simulação (computeFall)
  total:   19.5    // fallEnd + 1,5 s
};

/* =========================================================================
   2. RENDERIZADORES, CENA, CÂMERA E CONTROLES
   ========================================================================= */
const container = document.getElementById('app');

const renderer = new THREE.WebGLRenderer({ antialias: true });
const IS_MOBILE = matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
// Celular: limita a resolução interna e a sombra para manter a fluidez
renderer.setPixelRatio(Math.min(window.devicePixelRatio, IS_MOBILE ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Renderizador de rótulos HTML posicionados no espaço 3D
const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.style.position = 'absolute';
labelRenderer.domElement.style.top = '0';
labelRenderer.domElement.style.pointerEvents = 'none';
container.appendChild(labelRenderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0e1116);
scene.fog = new THREE.Fog(0x0e1116, 45 * Math.max(1, H_SCALE), 90 * Math.max(1, H_SCALE));

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 300);
camera.position.set(17 * H_SCALE, 13 * H_SCALE, 20 * H_SCALE);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(2, 4, 4);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.495;  // não deixa a câmera passar abaixo do solo
controls.update();

/* Iluminação */
scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x1a1f28, 0.75));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
// Árvores mais altas que 12 m: a área com sombra cresce junto (padrão ±18 m em volta da base)
const SS = Math.max(1, H_SCALE), SH = 18 * SS;
sun.position.set(-10, 22, 12).multiplyScalar(SS);
sun.castShadow = true;
sun.shadow.mapSize.setScalar((IS_MOBILE ? 1024 : 2048) * (SS > 1.5 && !IS_MOBILE ? 2 : 1));
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 60 * SS });
scene.add(sun);

/* =========================================================================
   3. FUNÇÕES AUXILIARES
   ========================================================================= */
// fmt, clamp01 e smooth vêm de src/core/math.js

/** Cria um rótulo CSS2D. */
function makeLabel(text, cls = '', parent = scene, pos = new THREE.Vector3()) {
  const div = document.createElement('div');
  div.className = cls;
  div.innerHTML = text;
  const obj = new CSS2DObject(div);
  obj.position.copy(pos);
  parent.add(obj);
  return obj;
}

/** Linha tracejada a partir de uma lista de pontos. */
function dashedLine(points, color, dash = 0.35, gap = 0.2, opacity = 1) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  const m = new THREE.LineDashedMaterial({ color, dashSize: dash, gapSize: gap, transparent: true, opacity });
  const line = new THREE.Line(g, m);
  line.computeLineDistances();
  return line;
}

/** Linha contínua simples. */
function solidLine(points, color, opacity = 1) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
}

/** Posiciona/orienta um cilindro de altura 1 (eixo Y) entre os pontos a e b. */
const _up = new THREE.Vector3(0, 1, 0), _dir = new THREE.Vector3();
function placeCylinderBetween(mesh, a, b) {
  _dir.subVectors(b, a);
  const len = _dir.length();
  mesh.position.copy(a).addScaledVector(_dir, 0.5);
  mesh.scale.set(1, len, 1);
  mesh.quaternion.setFromUnitVectors(_up, _dir.normalize());
}

/* Grupos que podem ser exibidos/ocultados pelos toggles */
const dimGroup  = new THREE.Group(); scene.add(dimGroup);   // cotas
const vecGroup  = new THREE.Group(); scene.add(vecGroup);   // vetores
const trajGroup = new THREE.Group(); scene.add(trajGroup);  // trajetória
const dimLabels = [], vecLabels = [];                       // rótulos de cada grupo

/* =========================================================================
   4. SOLO: GRID TÉCNICO, EIXOS E MARCAÇÕES MÉTRICAS
   ========================================================================= */
const WS = Math.ceil(Math.max(1, H_SCALE));        // árvores altas: solo e grid maiores (múltiplo inteiro, mantém o passo)
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(60 * WS, 60 * WS),
  new THREE.MeshStandardMaterial({ color: 0x151a22, roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const gridMinor = new THREE.GridHelper(40 * WS, 80 * WS, 0x1f2633, 0x1f2633); // 0,5 m
gridMinor.position.y = 0.002;
scene.add(gridMinor);
const gridMajor = new THREE.GridHelper(40 * WS, 20 * WS, 0x34405a, 0x2b3446); // 2 m
gridMajor.position.y = 0.004;
scene.add(gridMajor);

// Eixos principais (X vermelho claro, Z azul, Y verde)
scene.add(solidLine([new THREE.Vector3(-20, 0.01, 0), new THREE.Vector3(20, 0.01, 0)], 0x8a4b4b, 0.9));
scene.add(solidLine([new THREE.Vector3(0, 0.01, -20), new THREE.Vector3(0, 0.01, 20)], 0x3f5f8f, 0.9));
scene.add(solidLine([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 14, 0)], 0x3f7f5f, 0.35));
makeLabel('+X', 'tick', scene, new THREE.Vector3(14.5, 0.05, 0));
makeLabel('+Z', 'tick', scene, new THREE.Vector3(0, 0.05, 15));
makeLabel('−X', 'tick', scene, new THREE.Vector3(-6, 0.05, 0));

// Marcações métricas a cada 2 m nos eixos X e Z
for (let i = 2; i <= 14; i += 2) {
  makeLabel(`${i} m`, 'tick', scene, new THREE.Vector3(i, 0.02, -0.55));
  makeLabel(`${i} m`, 'tick', scene, new THREE.Vector3(-0.7, 0.02, i));
  // pequenos traços de régua
  scene.add(solidLine([new THREE.Vector3(i, 0.012, -0.2), new THREE.Vector3(i, 0.012, 0.2)], 0x8a4b4b));
  scene.add(solidLine([new THREE.Vector3(-0.2, 0.012, i), new THREE.Vector3(0.2, 0.012, i)], 0x3f5f8f));
}

/* =========================================================================
   5. OVERLAYS NO SOLO: LINHA DE BASE, SETA DE QUEDA, ÂNGULO DE 90°
   ========================================================================= */
// Linha de base (tronco -> ancoragem), tracejada vermelha
const baseLine = dashedLine([new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(ANCHOR.x, 0.03, 0)], 0xff4d4d, 0.4, 0.25);
scene.add(baseLine);

// Seta grande de direção de queda (+Z), desenhada como Shape plana no solo
const arrowShape = new THREE.Shape();
const w = 0.32, headW = 0.95, z0 = 1.2, zHead = 10.6, zTip = 12.6;
arrowShape.moveTo(-w, z0);
arrowShape.lineTo(w, z0);
arrowShape.lineTo(w, zHead);
arrowShape.lineTo(headW, zHead);
arrowShape.lineTo(0, zTip);
arrowShape.lineTo(-headW, zHead);
arrowShape.lineTo(-w, zHead);
arrowShape.closePath();
const fallArrowMat = new THREE.MeshBasicMaterial({ color: 0xffb238, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
const fallArrow = new THREE.Mesh(new THREE.ShapeGeometry(arrowShape), fallArrowMat);
fallArrow.rotation.x = Math.PI / 2;   // shape (x, y) -> mundo (x, 0, z)
fallArrow.position.y = 0.02;
scene.add(fallArrow);

// Indicador do ângulo reto: arco de raio 2,4 m de +X até +Z + "quadradinho" de 90°
const RA = 2.4;
const arcPts = [];
for (let i = 0; i <= 48; i++) {
  const t = (i / 48) * Math.PI / 2;
  arcPts.push(new THREE.Vector3(RA * Math.cos(t), 0.035, RA * Math.sin(t)));
}
const rightArc = solidLine(arcPts, 0xffe14d);
scene.add(rightArc);
const sq = 0.7;
const rightSquare = solidLine([
  new THREE.Vector3(sq, 0.036, 0), new THREE.Vector3(sq, 0.036, sq), new THREE.Vector3(0, 0.036, sq)
], 0xffe14d);
scene.add(rightSquare);
// Setor preenchido semitransparente (destaca o ângulo)
const sectorMat = new THREE.MeshBasicMaterial({ color: 0xffe14d, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false });
const sector = new THREE.Mesh(new THREE.CircleGeometry(RA, 48, 0, Math.PI / 2), sectorMat);
sector.rotation.x = Math.PI / 2;  // círculo no plano XZ, de +X para +Z
sector.position.y = 0.03;
scene.add(sector);
makeLabel('90°', 'lbl3d amber big', scene, new THREE.Vector3(1.75, 0.05, 1.75));

/* =========================================================================
   6. ÁRVORE (grupo pivotado na dobradiça O = origem, gira em torno do eixo X)
   ========================================================================= */
const treePivot = new THREE.Group();
scene.add(treePivot);

// Tronco levemente cônico
const barkMat = new THREE.MeshStandardMaterial({ color: 0x7a5434, roughness: 0.9 });
const trunk = new THREE.Mesh(new THREE.CylinderGeometry(R_TOP, R_BASE, H, 32, 24), barkMat);
trunk.position.y = H / 2;
trunk.castShadow = true;
treePivot.add(trunk);

// Copa estilizada semitransparente (não obstrui a amarração)
const crownMat = new THREE.MeshStandardMaterial({
  color: 0x3fae5c, transparent: true, opacity: 0.22, roughness: 0.8, depthWrite: false
});
const crownWireMat = new THREE.MeshBasicMaterial({ color: 0x6fe08c, wireframe: true, transparent: true, opacity: 0.18 });
const crown = new THREE.Group();
[[0, 7.6, 0, 2.6], [0, 9.6, 0, 2.2], [0, 11.2, 0, 1.4]].forEach(([x, y, z, r]) => {
  y *= H_SCALE; r *= H_SCALE;                        // copa acompanha a altura da árvore
  const geo = new THREE.IcosahedronGeometry(r, 1);
  const m = new THREE.Mesh(geo, crownMat);
  m.position.set(x, y, z);
  m.renderOrder = 2;
  crown.add(m);
  const wf = new THREE.Mesh(geo, crownWireMat);
  wf.position.copy(m.position);
  crown.add(wf);
});
treePivot.add(crown);

// Anel/cinta de amarração em P_tronco (y = 8 m)
const tieRadius = R_BASE + (R_TOP - R_BASE) * (R_TIE / H);
const tieRing = new THREE.Mesh(
  new THREE.TorusGeometry(tieRadius + 0.03, 0.05, 12, 40),
  new THREE.MeshStandardMaterial({ color: 0x46d39a, emissive: 0x0c3a28 })
);
tieRing.rotation.x = Math.PI / 2;
tieRing.position.y = R_TIE;
treePivot.add(tieRing);

// Marcador esférico do ponto de amarração (pulsa na Etapa 1)
const tieMarker = new THREE.Mesh(
  new THREE.SphereGeometry(0.2, 20, 14),
  new THREE.MeshStandardMaterial({ color: 0x46d39a, emissive: 0x1b8a5c })
);
tieMarker.position.set(0, R_TIE, 0);
treePivot.add(tieMarker);
makeLabel(`Amarração (${TIE_TXT})`, 'lbl3d green big', treePivot, new THREE.Vector3(-0.4, R_TIE + 0.55, 0));

/* --- Entalhe direcional (notch) voltado para +Z ---
   Perfil em cunha no plano (z, y): corte inferior horizontal em y = 0,30 e
   corte superior inclinado até y = 0,95 na face +Z. Profundidade final ≈ 1/3
   do diâmetro (vértice em z ≈ 0,13). O entalhe é REALMENTE recortado do tronco
   com 3 planos de recorte em modo interseção (clipIntersection): só é descartado
   o que está simultaneamente acima do piso, abaixo do teto inclinado e à frente
   do vértice -> uma cunha. Os planos são definidos no referencial da árvore e
   transformados para o mundo a cada quadro (acompanham o tombamento). */
const NOTCH_FLOOR = 0.30, NOTCH_TOP = 0.95, NOTCH_OUT = R_BASE + 0.05;
const notchDepthZ = R_BASE - 0.25;                 // vértice final do entalhe (≈ 0,13)
const notchLocalPlanes = [new THREE.Plane(), new THREE.Plane(), new THREE.Plane()];
const notchWorldPlanes = notchLocalPlanes.map(p => p.clone());
renderer.localClippingEnabled = true;

/** Atualiza a geometria da cunha para um vértice em z = d (d = NOTCH_OUT -> fechado). */
function setNotchDepth(d) {
  const slope = (NOTCH_TOP - NOTCH_FLOOR) / Math.max(1e-4, NOTCH_OUT - d);
  // lado negativo de cada plano = região removida
  notchLocalPlanes[0].set(new THREE.Vector3(0, -1, 0), NOTCH_FLOOR);           // y > piso
  notchLocalPlanes[1].set(new THREE.Vector3(0, 0, -1), d);                     // z > d
  notchLocalPlanes[2].set(new THREE.Vector3(0, 1, -slope), -NOTCH_FLOOR + slope * d); // abaixo do teto
  notchLocalPlanes[2].normalize();
}
setNotchDepth(NOTCH_OUT + 0.01);

// Casca (faces externas) e interior do tronco (faces internas, cor de madeira recém-cortada)
barkMat.clippingPlanes = notchWorldPlanes;
barkMat.clipIntersection = true;
barkMat.clipShadows = true;
const innerMat = new THREE.MeshStandardMaterial({
  color: 0xe9c48a, emissive: 0xc2410c, emissiveIntensity: 0, side: THREE.BackSide,
  clippingPlanes: notchWorldPlanes, clipIntersection: true
});
const trunkInner = new THREE.Mesh(trunk.geometry, innerMat);
trunkInner.position.copy(trunk.position);
treePivot.add(trunkInner);

// Linha do vértice do entalhe (onde os dois cortes se encontram) — atualizada com a profundidade
const notchOutline = new THREE.LineSegments(new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ color: 0xffa040 }));
treePivot.add(notchOutline);
function updateNotchOutline(d) {
  const hw = Math.sqrt(Math.max(0, R_BASE * R_BASE - d * d)); // meia-largura (corda) no vértice
  notchOutline.geometry.setFromPoints([
    new THREE.Vector3(-hw, NOTCH_FLOOR, d), new THREE.Vector3(hw, NOTCH_FLOOR, d)]);
}

/* --- Corte de abate (back cut): plano fino vindo de −Z, ligeiramente acima
   do corte inferior do entalhe, deixando a dobradiça (faixa entre z = 0 e z ≈ 0,13). */
const BACK_Y = 0.42, BACK_FROM = -R_BASE - 0.06, BACK_TO = 0.0;
const backCutMat = new THREE.MeshStandardMaterial({ color: 0xff4d4d, emissive: 0x801010, transparent: true, opacity: 0 });
const backCut = new THREE.Mesh(new THREE.BoxGeometry(2 * R_BASE * 0.92, 0.025, 1), backCutMat);
backCut.position.y = BACK_Y;
treePivot.add(backCut);

// Eixo da dobradiça (linha amarela ao longo de X, fixo no mundo)
const hingeAxis = new THREE.Mesh(
  new THREE.CylinderGeometry(0.025, 0.025, 1.3, 10),
  new THREE.MeshBasicMaterial({ color: 0xffe14d })
);
hingeAxis.rotation.z = Math.PI / 2;
hingeAxis.position.set(0, 0.05, notchDepthZ * 0.5);
scene.add(hingeAxis);
makeLabel('Base / Entalhe de Corte', 'lbl3d amber big', scene, new THREE.Vector3(-0.9, 0.9, 0.9));

/* =========================================================================
   7. ANCORAGEM NO SOLO E CORDA GUIA
   ========================================================================= */
const anchorGroup = new THREE.Group();
anchorGroup.position.copy(ANCHOR);
scene.add(anchorGroup);
const stake = new THREE.Mesh(
  new THREE.CylinderGeometry(0.08, 0.04, 0.9, 12),
  new THREE.MeshStandardMaterial({ color: 0xb0b8c6, metalness: 0.7, roughness: 0.35 })
);
stake.position.y = 0.2;
stake.castShadow = true;
anchorGroup.add(stake);
const anchorPad = new THREE.Mesh(
  new THREE.CylinderGeometry(0.45, 0.45, 0.04, 32),
  new THREE.MeshStandardMaterial({ color: 0xff4d4d, emissive: 0x4a0b0b })
);
anchorGroup.add(anchorPad);
const anchorMarker = new THREE.Mesh(
  new THREE.SphereGeometry(0.18, 20, 14),
  new THREE.MeshStandardMaterial({ color: 0xff4d4d, emissive: 0x8a1a1a })
);
anchorMarker.position.y = 0.0;
anchorGroup.add(anchorMarker);
makeLabel('Ponto Fixo no Solo', 'lbl3d red big', anchorGroup, new THREE.Vector3(0.4, 0.9, -0.4));

// Corda (cilindro fino atualizado a cada quadro)
const rope = new THREE.Mesh(
  new THREE.CylinderGeometry(0.035, 0.035, 1, 10),
  new THREE.MeshStandardMaterial({ color: 0xf2e6c2, roughness: 0.6 })
);
rope.castShadow = true;
scene.add(rope);
// Halo colorido pela carga do instante (com "Vetores" ligado): verde, âmbar ou vermelho, como no painel
const guideHalo = makeLoadHalo(0.11); scene.add(guideHalo);

/* =========================================================================
   8. TRAJETÓRIA DO PONTO DE AMARRAÇÃO (arco de raio 8 no plano x = 0)
      Todos os pontos deste arco estão a distância L de P_solo.
   ========================================================================= */
const trajPts = [];
for (let i = 0; i <= 90; i++) {
  const th = i * DEG;
  trajPts.push(new THREE.Vector3(0, R_TIE * Math.cos(th), R_TIE * Math.sin(th)));
}
trajGroup.add(dashedLine(trajPts, 0x46d39a, 0.3, 0.18));

// "Leque" de raios L de P_solo até pontos do arco (evidencia o raio constante)
for (let i = 0; i <= 90; i += 15) {
  const th = i * DEG;
  const p = new THREE.Vector3(0, R_TIE * Math.cos(th), R_TIE * Math.sin(th));
  trajGroup.add(dashedLine([ANCHOR.clone(), p], 0x46d39a, 0.12, 0.22, 0.28));
}
// Rastro já percorrido (linha sólida que cresce)
const trailGeo = new THREE.BufferGeometry().setFromPoints(trajPts);
const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0x9dffd0 }));
trail.geometry.setDrawRange(0, 1);
trajGroup.add(trail);
makeLabel('Trajetória de P<sub>tronco</sub> · raio L constante', 'lbl3d green', trajGroup,
  new THREE.Vector3(0, R_TIE * Math.cos(55 * DEG) + 0.6, R_TIE * Math.sin(55 * DEG) + 0.6));

/* =========================================================================
   8b. SILHUETAS DA QUEDA (controle "Silhuetas", desligado ao abrir)
   Cópias claras da árvore a 0°, 30°, 60° e 90°, cada uma com o instante em que a
   queda simulada passa por ali, e o arco do topo com um ponto a cada 0,5 s.
   Numa imagem parada se vê que a árvore começa devagar e acelera: os pontos se
   afastam e o intervalo entre as silhuetas encurta. Atualizadas a cada nova
   simulação (updateGhosts, chamada por computeFall).
   ========================================================================= */
const ghostGroup = new THREE.Group(); ghostGroup.visible = false; scene.add(ghostGroup);
const GHOST_ANGLES = [0, 30, 60, 90];
const GHOST_DT = 0.5;                                         // espaçamento dos pontos no arco [s]
const ghostMat = new THREE.MeshBasicMaterial({ color: 0xcfe3ff, transparent: true, opacity: 0.09, depthWrite: false });
const ghostWireMat = new THREE.MeshBasicMaterial({ color: 0xcfe3ff, wireframe: true, transparent: true, opacity: 0.16, depthWrite: false });
const ghostTrunkGeo = new THREE.CylinderGeometry(R_TOP, R_BASE, H, 16, 1); ghostTrunkGeo.translate(0, H / 2, 0);
const ghostCrownGeos = [[7.6, 2.6], [9.6, 2.2], [11.2, 1.4]].map(([y, r]) => {
  const g = new THREE.IcosahedronGeometry(r * H_SCALE, 1); g.translate(0, y * H_SCALE, 0); return g;
});
const ghosts = GHOST_ANGLES.map(a => {
  const g = new THREE.Group();
  const trunkG = new THREE.Mesh(ghostTrunkGeo, ghostMat); trunkG.renderOrder = 3; g.add(trunkG);
  ghostCrownGeos.forEach(geo => { const m = new THREE.Mesh(geo, ghostWireMat); m.renderOrder = 3; g.add(m); });
  const lbl = makeLabel(`${a}°`, 'lbl3d', g, new THREE.Vector3(0, H + 0.9 * H_SCALE, 0));
  ghostGroup.add(g);
  return { a: a * DEG, g, lbl };
});
const topArc = new THREE.Line(new THREE.BufferGeometry(),
  new THREE.LineDashedMaterial({ color: 0xcfe3ff, dashSize: 0.3, gapSize: 0.2, transparent: true, opacity: 0.55 }));
ghostGroup.add(topArc);
const topDots = new THREE.Points(new THREE.BufferGeometry(),
  new THREE.PointsMaterial({ color: 0xffe14d, size: 0.32 * H_SCALE, transparent: true, opacity: 0.95, depthWrite: false }));
ghostGroup.add(topDots);
const ghostNote = makeLabel(`Topo: um ponto a cada ${fmt(GHOST_DT, 1)} s`, 'lbl3d amber', ghostGroup, new THREE.Vector3());
/** Posição do topo da árvore para o ângulo θ (mesma rotação da árvore: Rx(θ)·Rz(φ)). */
const topAt = theta => new THREE.Vector3(0, H, 0).applyEuler(new THREE.Euler(theta, 0, phiAt(theta)));
function updateGhosts() {
  const on = ghostGroup.visible;
  ghosts.forEach(({ a, g, lbl }) => {
    const reached = SIM.thetaMax >= a - 1e-6 && SIM.theta[0] <= a + 1e-6;
    g.visible = reached;
    lbl.visible = on && reached; lbl.element.style.display = lbl.visible ? '' : 'none';
    if (!reached) return;
    g.rotation.set(a, 0, phiAt(a));
    const t = timeForTheta(SIM, a);
    lbl.element.textContent = `${Math.round(a / DEG)}° · ${fmt(t, 1)} s`;
  });
  // arco do topo, do início ao fim da queda simulada
  const arc = [], n = 60, th0 = SIM.theta[0], th1 = SIM.thetaMax;
  for (let i = 0; i <= n; i++) arc.push(topAt(th0 + (th1 - th0) * i / n));
  topArc.geometry.setFromPoints(arc); topArc.computeLineDistances();
  // um ponto a cada GHOST_DT segundos: espaçados no fim, juntos no começo
  const dots = [], tEnd = SIM.t[SIM.t.length - 1];
  for (let t = 0; t <= tEnd + 1e-9; t += GHOST_DT) dots.push(topAt(sampleFall(SIM, t).theta));
  topDots.geometry.setFromPoints(dots);
  ghostNote.position.copy(topAt(Math.min(th1, 45 * DEG))).add(new THREE.Vector3(0, 1.2 * H_SCALE, 1.2 * H_SCALE));
  ghostNote.visible = on; ghostNote.element.style.display = on ? '' : 'none';
}

// Rótulo da direção de queda
makeLabel('Direção da Queda (90°)', 'lbl3d amber big', scene, new THREE.Vector3(0, 0.1, 13.4));

/* =========================================================================
   9. COTAS (dimensões)
   ========================================================================= */
function addDimLabel(text, parent, pos) {
  const l = makeLabel(text, 'dim', parent, pos);
  dimLabels.push(l);
  return l;
}
// Cota da linha de base (base -> estaca guia)
dimGroup.add(solidLine([new THREE.Vector3(0, 0.03, -1.3), new THREE.Vector3(ANCHOR.x, 0.03, -1.3)], 0xffe2b0, 0.8));
dimGroup.add(solidLine([new THREE.Vector3(0, 0.03, -1.0), new THREE.Vector3(0, 0.03, -1.6)], 0xffe2b0, 0.8));
dimGroup.add(solidLine([new THREE.Vector3(ANCHOR.x, 0.03, -1.0), new THREE.Vector3(ANCHOR.x, 0.03, -1.6)], 0xffe2b0, 0.8));
addDimLabel(`Linha de base = ${fmt(ANCHOR.x)} m`, dimGroup, new THREE.Vector3(ANCHOR.x / 2, 0.05, -1.3));

// Cotas que acompanham a árvore (amarração e altura H) — filhas de um grupo pivotado
const treeDims = new THREE.Group();
treePivot.add(treeDims);
const dx = -1.0;
treeDims.add(solidLine([new THREE.Vector3(dx, 0, 0), new THREE.Vector3(dx, R_TIE, 0)], 0xffe2b0, 0.8));
treeDims.add(solidLine([new THREE.Vector3(dx - 0.25, R_TIE, 0), new THREE.Vector3(dx + 0.25, R_TIE, 0)], 0xffe2b0, 0.8));
treeDims.add(solidLine([new THREE.Vector3(dx - 0.25, 0, 0), new THREE.Vector3(dx + 0.25, 0, 0)], 0xffe2b0, 0.8));
addDimLabel(`${fmt(R_TIE)} m (${TIE_TXT})`, treeDims, new THREE.Vector3(dx - 0.2, R_TIE / 2, 0));
const dx2 = -1.9;
treeDims.add(solidLine([new THREE.Vector3(dx2, 0, 0), new THREE.Vector3(dx2, H, 0)], 0xffe2b0, 0.5));
treeDims.add(solidLine([new THREE.Vector3(dx2 - 0.25, H, 0), new THREE.Vector3(dx2 + 0.25, H, 0)], 0xffe2b0, 0.5));
addDimLabel(`H = ${fmt(H)} m`, treeDims, new THREE.Vector3(dx2 - 0.2, H * 0.78, 0));
// Comprimento da corda (posição atualizada a cada quadro)
const ropeDimLabel = addDimLabel(`L = ${fmt(L_ROPE)} m`, dimGroup, new THREE.Vector3());
// Ângulo de queda θ (arco no plano YZ junto à base)
const thetaArcGeo = new THREE.BufferGeometry();
const thetaArc = new THREE.Line(thetaArcGeo, new THREE.LineBasicMaterial({ color: 0x38c6ff }));
dimGroup.add(thetaArc);
const thetaLabel = addDimLabel('θ = 0°', dimGroup, new THREE.Vector3());

/* =========================================================================
   10. VETORES (tensão na corda, velocidade tangencial, peso)
   ========================================================================= */
const arrowT = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 2.2, 0xffb238, 0.45, 0.25);
const arrowV = new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), new THREE.Vector3(), 2.2, 0x38c6ff, 0.45, 0.25);
const arrowG = new THREE.ArrowHelper(new THREE.Vector3(0, -1, 0), new THREE.Vector3(), 2.0, 0xd58cff, 0.45, 0.25);
vecGroup.add(arrowT, arrowV, arrowG);
const lblT = makeLabel('<b>T</b> tensão na corda', 'lbl3d amber', vecGroup);
const lblV = makeLabel('<b>v</b> tangente (⊥ raio)', 'lbl3d cyan', vecGroup);
const lblG = makeLabel('<b>P</b> peso (CG)', 'lbl3d', vecGroup);
vecLabels.push(lblT, lblV, lblG);

/* =========================================================================
   10b. CORDA DE TRAÇÃO COM PUXADA LATERAL (alavanca de arranque)
   -------------------------------------------------------------------------
   Física em src/core/pull.js: T = F / (2·sen α), com a corda de comprimento
   fixo desde o início da puxada (α cresce conforme a árvore avança).
   Aqui: cena, pessoa, vetores e a ligação com os controles.
   ========================================================================= */
const PERSON_DX = 10;
const HAND_Y = 1.15;
// Inclinação inicial para trás (−Z), contra as duas cordas — controle θ₀.
// Mesma árvore do modo realista (massas pelo DAP; padrão ≈ tronco 650 kg, copa 280 kg a 9,5 m): I e K = g·Σ m·h / I
let LEAN = 2 * DEG;
const TREE = treeMass({ H, mTrunk: FIELD.mTrunk, mCrown: FIELD.mCrown, hCrown: FIELD.hCrown });
const K_I = TREE.K * TREE.I;                // g·Σ m·h [N·m]: torque do peso = K_I·sen θ
const tauBack = () => K_I * Math.sin(LEAN);
// Inclinação lateral φ₀: orientação da árvore = Rx(θ)·Rz(φ) (φ > 0 = para −X).
// Para −X a corda guia fica esticada e segura: P_tronco anda no plano x = −R_TIE·sen φ₀ (queda paralela a +Z).
// Para +X (rumo à estaca) a corda só puxa, não empurra: fica frouxa e φ cresce — a queda desvia.
let SIDE0 = 0;
const sideDir = () => SIDE0 > 0.01 * DEG ? '−X' : SIDE0 < -0.01 * DEG ? '+X' : '';
const phiAt = theta => SIDE0 < 0 ? SIDE0 * (1 + 2.2 * sstep(0, 55 * DEG, theta)) : SIDE0;
const guideLen = () => new THREE.Vector3(0, R_TIE, 0).applyEuler(new THREE.Euler(-LEAN, 0, SIDE0)).distanceTo(ANCHOR);
const PULL_T0 = T.fallStart;                // a pessoa começa a puxar quando o corte libera a árvore
let pullF = 300, pullAlphaDeg = 6;
const pullOn = () => document.getElementById('tgPull').checked;
const PULL_DESC = [
  ` Corda de tração (laranja) amarrada também a ${fmt(R_TIE, 1)} m e ancorada a ${fmt(A2.z, 1)} m na direção da queda, fora do alcance da copa.`,
  ' Ao final do corte, a pessoa puxa o meio da corda de tração de lado (−X): com α pequeno a tração é multiplicada. A corda estica sob carga, então α já aumenta ao puxar e o ganho real fica abaixo de 1/(2·sen α₀).',
  ' Arranque: T = F / (2·sen α) puxa P_tronco para +Z. A árvore começa a andar assim que o torque da tração vence o do peso — antes de a pessoa chegar à força toda. Com a inclinação, D diminui, α cresce, a corda afrouxa e a gravidade assume.'
];

const pullGroup = new THREE.Group(); scene.add(pullGroup);
const pullLabels = [], forceLabels = [];
const pullMat = new THREE.MeshStandardMaterial({ color: 0xffa24a, roughness: 0.6, emissive: 0x3a1c00 });
const pull3Mat = new THREE.MeshStandardMaterial({ color: 0x38c6ff, roughness: 0.6, emissive: 0x06303f });
// estaca de tração
const a2Stake = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 12),
  new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.7, roughness: 0.4 }));
placeCylinderBetween(a2Stake, new THREE.Vector3(0, -0.6, A2.z - 0.4), A2.clone().add(new THREE.Vector3(0, 0.25, 0)));
pullGroup.add(a2Stake);
const a2Pad = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.04, 32),
  new THREE.MeshStandardMaterial({ color: 0xffb238, emissive: 0x4a3000 }));
a2Pad.position.copy(A2); pullGroup.add(a2Pad);
pullLabels.push(makeLabel(`Estaca de tração (${fmt(A2.z, 1)} m)`, 'lbl3d amber', pullGroup, A2.clone().add(new THREE.Vector3(0.5, 0.9, 0.4))));
// cordas: 2 segmentos da corda de tração (P–M e M–A2) e a corda de puxar (M–mãos)
const seg = (mat, r) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 8), mat); pullGroup.add(m); return m; };
const rope2a = seg(pullMat, 0.03), rope2b = seg(pullMat, 0.03);
const halo2a = makeLoadHalo(0.1), halo2b = makeLoadHalo(0.1); pullGroup.add(halo2a, halo2b);
const sag2 = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffa24a }));
pullGroup.add(sag2);
const rope3 = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x38c6ff }));
pullGroup.add(rope3);
const mMarker = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 12), new THREE.MeshStandardMaterial({ color: 0x38c6ff, emissive: 0x0b4a66 }));
pullGroup.add(mMarker);
// pessoa esquemática
const person = new THREE.Group(); pullGroup.add(person);
{
  const mat = new THREE.MeshStandardMaterial({ color: 0xff7a1a, emissive: 0x401800 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.15, 1.5, 12), mat); body.position.y = 0.75; person.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10), new THREE.MeshStandardMaterial({ color: 0xffd21a })); head.position.y = 1.68; person.add(head);
}
const PERSON_Z = A2.z / 2;
person.position.set(-PERSON_DX - 0.4, 0, PERSON_Z);
pullLabels.push(makeLabel('Pessoa (fora da zona de queda)', 'lbl3d', pullGroup, new THREE.Vector3(-PERSON_DX - 0.4, 2.4, PERSON_Z)));
// ângulo de 90° entre a corda de puxar e a corda de tração (no ponto M)
const sq90 = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }));
pullGroup.add(sq90);
// vetores do triângulo de forças
const arF  = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x38c6ff, 0.35, 0.2);
const arTa = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0xffb238, 0.4, 0.22);
const arTb = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0xffb238, 0.4, 0.22);
const arTP = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0xff7a4a, 0.45, 0.25);
pullGroup.add(arF, arTa, arTb, arTP);
const plF  = makeLabel('', 'lbl3d cyan', pullGroup), plT = makeLabel('', 'lbl3d amber', pullGroup);
const plAl = makeLabel('', 'dim', pullGroup),       plTP = makeLabel('', 'lbl3d red', pullGroup);
forceLabels.push(plF, plT, plAl, plTP);
// triângulo de forças fechado (F + T_a + T_b = 0), desenhado ao lado da pessoa
const triGroup = new THREE.Group(); pullGroup.add(triGroup);
const tri = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffe2b0 }));
triGroup.add(tri);
const plTri = makeLabel('', 'lbl3d', triGroup); forceLabels.push(plTri);

// Obstáculo atrás da árvore: galpão (caixa com arestas) e seta da tendência natural de queda
const SHED = { x: -0.5, z: -9.6, w: 5.6, d: 3.8, h: 2.6 };
{
  const box = new THREE.Mesh(new THREE.BoxGeometry(SHED.w, SHED.h, SHED.d),
    new THREE.MeshStandardMaterial({ color: 0x6b4a33, transparent: true, opacity: 0.55, roughness: 0.9 }));
  box.position.set(SHED.x, SHED.h / 2, SHED.z); box.castShadow = true; scene.add(box);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0xff6a5a }));
  edges.position.copy(box.position); scene.add(edges);
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(SHED.d * 0.62, SHED.d * 0.62, SHED.w + 0.4, 3, 1, false),
    new THREE.MeshStandardMaterial({ color: 0x8892a0, transparent: true, opacity: 0.55 }));
  roof.rotation.z = Math.PI / 2; roof.rotation.x = Math.PI / 2; roof.scale.set(1, 1, 0.45);
  roof.position.set(SHED.x, SHED.h + 0.45, SHED.z); scene.add(roof);
  makeLabel('Obstáculo: galpão', 'lbl3d red big', scene, new THREE.Vector3(SHED.x, SHED.h + 1.8, SHED.z));
}
// corda guia frouxa (inclinação para +X)
const rope1Slack = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xf2e6c2 }));
rope1Slack.visible = false; scene.add(rope1Slack);
const leanArrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0.06, -0.7), 5.2, 0xff4d4d, 0.9, 0.55);
scene.add(leanArrow);
const lblLean = makeLabel('', 'lbl3d red', scene, new THREE.Vector3(0.5, 0.5, -4.4));

/** Tração no ângulo θ com a corda fixada em θ₀ (por padrão, a inclinação inicial). */
let ropeSpec = ROPES[DEFAULT_ROPE];                      // diâmetro escolhido no painel de cordas (rigidez EA e ruptura)
const pullForces = (theta, alphaDeg, F, theta0 = -LEAN) => pullCalc(theta, ropeLength(theta0, alphaDeg), F, null, ropeSpec.EA);
/* Queda simulada (src/core/hinge.js), a mesma dinâmica do modo realista. É recalculada quando um
   controle muda e guardada como θ(t): a animação, o slider e as etapas leem essa tabela. */
let SIM = null;
let STOP = null;                                      // ângulo em que a árvore parou; null se tombou
function computeFall() {
  const on = pullOn(), theta0 = -LEAN, Lr = ropeLength(theta0, pullAlphaDeg);
  SIM = simulateFall({
    K: TREE.K, I: TREE.I, theta0,
    tauExt: on ? (th, t) => pullCalc(th, Lr, pullF * pullRamp(t, 0, th), null, ropeSpec.EA).tau : () => 0,
    cosPhi: th => Math.cos(phiAt(th)),
    // sem tração e sem inclinação: o estalo da dobradiça rompe o equilíbrio instável
    kick: !on && LEAN === 0 ? { theta: 0.25 * DEG, omega: 0.9 * DEG } : null
  });
  STOP = SIM.stuck ? SIM.theta[SIM.theta.length - 1] : null;
  // picos de carga nas cordas ao longo de toda a queda simulada (painel de segurança)
  SIM.peakPull = 0; SIM.peakGuide = guideLoad(-LEAN, 0, 0);
  SIM.t.forEach((t, i) => {
    const th = SIM.theta[i], k = on ? pullRamp(t, 0, th) : 0;
    if (k > 0) SIM.peakPull = Math.max(SIM.peakPull, pullCalc(th, Lr, pullF * k, null, ropeSpec.EA).T);
    SIM.peakGuide = Math.max(SIM.peakGuide, guideLoad(th, SIM.omega[i], k));
  });
  T.fallEnd = T.fallStart + (SIM.stuck ? 6 : SIM.tImpact);
  updateGhosts();
  T.total = T.fallEnd + 1.5;
}
/** Carga na corda guia: inclinação lateral, efeito centrífugo e a puxada lateral (src/core/guide.js). */
const guideLoad = (theta, omega, k) => guideTension({ K: TREE.K, I: TREE.I, phi: phiAt(theta), theta, omega,
  Fside: pullOn() ? pullF * k / 2 : 0 }).T;
const pullPreview = () => corePullPreview({ theta0: -LEAN, alphaDeg: pullAlphaDeg, F: pullF, K: K_I, EA: ropeSpec.EA });
let UI = null;                                        // coluna lateral (montada antes do primeiro updatePullUI)
function updatePullUI() {
  document.getElementById('vF').textContent = `${pullF} N`;
  document.getElementById('vA').textContent = `${fmt(pullAlphaDeg, 1)}°`;
  const pv = pullPreview(), pill = document.getElementById('pullPill'), on = pullOn();
  document.getElementById('vLean').textContent = `${fmt(LEAN / DEG, 1)}°`;
  document.getElementById('rLean').textContent = LEAN > 0 ? `${fmt(LEAN / DEG, 1)}° (τ = ${fmt(tauBack() / 1000, 1)} kN·m)` : '0°';
  slider.min = (-LEAN / DEG).toFixed(1);
  computeFall();
  slider.max = STOP === null ? '90' : (SIM.thetaMax / DEG).toFixed(1);
  lastStage = -1;                                     // atualiza o texto da etapa
  // previsão detalhada na coluna lateral; na barra fica só o veredito
  const v = renderStartPanel(UI.pull, { pv: on ? pv : null, F: pullF, alphaDeg: pullAlphaDeg, fall: SIM, theta0: -LEAN });
  UI.chart.setData(pullCurve({ theta0: -LEAN, alphaDeg: pullAlphaDeg, F: pullF, K: K_I, EA: ropeSpec.EA }), on ? STOP : null);
  document.getElementById('chartPanel').style.display = on ? '' : 'none';
  if (v) { pill.textContent = v.short + (on ? ` · T ≤ ${fmt(pv.T / 1000)} kN` : ''); pill.className = 'pill ' + (v.cls === 'st-ok' ? 'ok' : 'bad'); }
  document.getElementById('vSide').textContent = sideDir() ? `${fmt(Math.abs(SIDE0) / DEG, 1)}° ${sideDir()}` : '0°';
  document.getElementById('rSide').textContent = sideDir() ? `${fmt(Math.abs(SIDE0) / DEG, 1)}° para ${sideDir()}` : '0°';
  pill.style.display = v ? '' : 'none';
  document.querySelectorAll('.pullRow').forEach(r => r.style.display = on ? '' : 'none');
}
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
function showL(l, v) { l.visible = v; l.element.style.display = v ? '' : 'none'; }
function updatePull(t, theta) {
  const on = pullOn();
  pullGroup.visible = on;
  pullLabels.forEach(l => showL(l, on));
  if (!on) { forceLabels.forEach(l => showL(l, false)); return; }
  const k = pullRamp(t, PULL_T0, theta);                 // mesma rampa usada na simulação
  // corda elástica: T não é proporcional a F, então calcula com a força aplicada no instante (F·k)
  const f = pullForces(theta, pullAlphaDeg, pullF * k);
  const fFull = pullForces(theta, pullAlphaDeg, pullF);                 // escala dos vetores
  UI.chart.setCursor(theta);
  const Pf = V3(0, R_TIE * Math.cos(theta), R_TIE * Math.sin(theta));
  const D = f.D;
  // ponto puxado M: no meio, deslocado para −X de (D/2)·tan α (só enquanto a pessoa puxa)
  const mid = Pf.clone().lerp(A2, 0.5);
  const dLat = (D / 2) * Math.tan(f.alpha) * k;
  const M = mid.clone().add(V3(-dLat, 0, 0));
  // folga -> barriga (parábola) quando a pessoa solta
  const slack = Math.max(0, f.Lr - D);
  const sag = Math.sqrt(0.375 * D * slack) * (1 - k);
  const tensioned = sag < 0.05;
  rope2a.visible = rope2b.visible = tensioned; sag2.visible = !tensioned;
  if (tensioned) { placeCylinderBetween(rope2a, Pf, M); placeCylinderBetween(rope2b, M, A2); }
  else {
    const pts = [];
    for (let i = 0; i <= 24; i++) { const u = i / 24, q = Pf.clone().lerp(A2, u);
      q.x -= dLat * (1 - Math.abs(2 * u - 1)); q.y = Math.max(0.03, q.y - sag * 4 * u * (1 - u)); pts.push(q); }
    sag2.geometry.setFromPoints(pts);
  }
  M.y = Math.max(0.03, M.y - sag);                     // com folga, o ponto puxado desce junto com a barriga
  mMarker.position.copy(M);
  const hands = V3(-PERSON_DX - 0.4 + 0.2, HAND_Y, PERSON_Z);
  person.rotation.z = 0.28 * k;
  const p3 = [];
  for (let i = 0; i <= 12; i++) { const u = i / 12, q = M.clone().lerp(hands, u); q.y = Math.max(0.03, q.y - (1.4 * (1 - k) + 0.05) * 4 * u * (1 - u)); p3.push(q); }
  rope3.geometry.setFromPoints(p3);
  // marca de 90°
  const dPull = V3(-1, 0, 0), dRope = A2.clone().sub(Pf).normalize(), s = 0.6;
  sq90.geometry.setFromPoints([M.clone().addScaledVector(dPull, s), M.clone().addScaledVector(dPull, s).addScaledVector(dRope, s), M.clone().addScaledVector(dRope, s)]);
  sq90.visible = k > 0.5;

  const act = k > 0.02;
  document.getElementById('rT').textContent = act ? `${fmt(f.T / 1000)} kN (corda +${fmt(f.stretch * 100, 1)}%)` : (t < PULL_T0 ? 'aguardando' : 'frouxa');
  document.getElementById('rGain').textContent = act ? `×${fmt(f.gain, 1)} · α = ${fmt(f.alpha / DEG, 1)}°` : '—';
  document.getElementById('rTau').textContent = act ? `${fmt(f.tau / 1000, 1)} / ${fmt(Math.max(0, -K_I * Math.sin(theta)) / 1000, 1)} kN·m` : '—';
  const show = vecGroup.visible && act;
  [arF, arTa, arTb, arTP, triGroup].forEach(o => o.visible = show);
  forceLabels.forEach(l => showL(l, show));
  if (!show) return;
  const Fk = pullF * k, Tk = f.T;
  const sc = 2.4 / Math.max(fFull.T, 1);                        // escala comum: T ↦ 2,4 m
  const lenF = Math.max(0.3, Fk * sc), lenT = Math.max(0.4, Tk * sc);
  const dirF = hands.clone().sub(M).normalize();
  arF.position.copy(M); arF.setDirection(dirF); arF.setLength(lenF, Math.min(0.35, lenF * 0.5), 0.2);
  const da = Pf.clone().sub(M).normalize(), db = A2.clone().sub(M).normalize();
  arTa.position.copy(M); arTa.setDirection(da); arTa.setLength(lenT, 0.4, 0.22);
  arTb.position.copy(M); arTb.setDirection(db); arTb.setLength(lenT, 0.4, 0.22);
  const dP = M.clone().sub(Pf).normalize();
  arTP.position.copy(Pf); arTP.setDirection(dP); arTP.setLength(lenT, 0.45, 0.25);
  plF.position.copy(M).addScaledVector(dirF, lenF + 0.8).add(V3(0, 0.4, 0));
  plF.element.innerHTML = `<b>F</b> = ${Math.round(Fk)} N`;
  plT.position.copy(M).add(V3(0, 1.4, 0));
  plT.element.innerHTML = `<b>T</b> = F/(2·sen α) = ${fmt(Tk / 1000)} kN`;
  plAl.position.copy(M).add(V3(0.5, -0.5, 0.6));
  plAl.element.textContent = `α = ${fmt(f.alpha / DEG, 1)}°`;
  plTP.position.copy(Pf).addScaledVector(dP, lenT + 0.6).add(V3(0, 0.6, 0));
  plTP.element.innerHTML = `τ = ${fmt(f.tau / 1000, 1)} kN·m`;
  // triângulo de forças (polígono fechado) junto ao solo, ao lado da pessoa
  const o = V3(-PERSON_DX - 0.4, 0.05, PERSON_Z + 3.2);
  const q1 = o.clone().addScaledVector(dirF.clone().setY(0).normalize(), lenF);
  const q2 = q1.clone().addScaledVector(da.clone(), lenT);
  tri.geometry.setFromPoints([o, q1, q2, o]);
  plTri.position.copy(o).add(V3(-0.3, 0.9, 0.6));
  plTri.element.innerHTML = 'Triângulo de forças: <b>F</b> + <b>T</b> + <b>T</b> = 0';
}

/* =========================================================================
   11. CÂMERA: PRESETS E TRANSIÇÕES SUAVES
   ========================================================================= */
const CAMS_12 = {
  iso:    { pos: new THREE.Vector3(17, 13, 20),     tgt: new THREE.Vector3(2.5, 3.5, 4.5) },
  pull:   { pos: new THREE.Vector3(-21, 14, 25),    tgt: new THREE.Vector3(-3.5, 0.6, 8) },
  top:    { pos: new THREE.Vector3(1, 36, 7.6),     tgt: new THREE.Vector3(1, 0, 7.5) },
  side:   { pos: new THREE.Vector3(-30, 6, 6),      tgt: new THREE.Vector3(0, 4, 6) },
  detail: { pos: new THREE.Vector3(2.4, 1.7, 2.9),  tgt: new THREE.Vector3(0, 0.5, 0) }
};
// Enquadramentos pensados para a árvore de 12 m: escalam com H (o close do corte, com o raio do tronco)
const CAMS = Object.fromEntries(Object.entries(CAMS_12).map(([k, c]) => {
  const f = k === 'detail' ? R_BASE / 0.38 : H_SCALE;
  return [k, { pos: c.pos.clone().multiplyScalar(f), tgt: c.tgt.clone().multiplyScalar(f) }];
}));
let camTween = null;  // { fromPos, fromTgt, toPos, toTgt, t, dur }
let currentCam = 'iso';

/** Fator de afastamento: 1 em paisagem; cresce em retrato (aspecto < 1). */
function framingFactor() {
  const a = camera.aspect;
  return a >= 1.2 ? 1 : Math.min(1.9, Math.pow(1.2 / a, 0.7));
}
function goToCam(name, dur = 1.4) {
  const c = CAMS[name];
  if (!c || currentCam === name && camTween) return;
  currentCam = name;
  // Afasta a câmera em telas retrato (celular) para o enquadramento caber na largura
  const toPos = c.tgt.clone().add(c.pos.clone().sub(c.tgt).multiplyScalar(framingFactor()));
  camTween = { fromPos: camera.position.clone(), fromTgt: controls.target.clone(),
               toPos, toTgt: c.tgt.clone(), t: 0, dur };
  document.querySelectorAll('.camBtn').forEach(b => b.classList.toggle('active', b.dataset.cam === name));
}
function updateCamTween(dt) {
  if (!camTween) return;
  camTween.t += dt / camTween.dur;
  const k = smooth(camTween.t);
  camera.position.lerpVectors(camTween.fromPos, camTween.toPos, k);
  controls.target.lerpVectors(camTween.fromTgt, camTween.toTgt, k);
  if (camTween.t >= 1) camTween = null;
}

/* =========================================================================
   12. ESTADO DA ANIMAÇÃO E MAPEAMENTO TEMPO -> ESTADO
   ========================================================================= */
let time = 0;          // tempo da linha do tempo [s]
let playing = false;
let autoCam = true;    // câmera cinematográfica automática

const STAGES = [
  { name: 'Etapa 1 — Preparação',
    desc: `Amarração fixada a ${TIE_TXT} (${fmt(R_TIE, 1)} m). A corda vai até o ponto fixo no solo em (${fmt(ANCHOR.x, 1)}; 0; 0). A direção de queda (+Z) forma 90° com a linha de base vermelha.` },
  { name: 'Etapa 2 — Corte na base',
    desc: 'Entalhe direcional (notch) aberto na face +Z, profundidade ≈ 1/3 do diâmetro. Em seguida, o corte de abate (back cut) entra por −Z, levemente acima do entalhe, preservando a dobradiça.' },
  { name: 'Etapa 3 — Tombamento',
    desc: 'A árvore gira em torno da dobradiça (eixo X). A corda permanece tensionada com comprimento L constante: P_tronco percorre o arco no plano x = 0, a 90° da linha de base, até o contato com o solo.' }
];
const stageOf = t => (t < T.prepEnd ? 0 : t < T.fallStart ? 1 : 2);

/** Ângulo de queda [rad] em função do tempo: lido da queda simulada. */
function fallAngle(t) {
  if (t <= T.fallStart) return -LEAN;
  return sampleFall(SIM, t - T.fallStart).theta;
}
/** Inversa: tempo correspondente a um ângulo (usado pelo slider). */
function timeForAngle(theta) {
  return T.fallStart + timeForTheta(SIM, theta);
}

/* =========================================================================
   13. ATUALIZAÇÃO DA CENA PARA UM DADO TEMPO
   ========================================================================= */
const P = new THREE.Vector3();       // P_tronco no mundo
const tmp = new THREE.Vector3();
let lastStage = -1;
const chipEl = document.getElementById('chip');
const chipStage = chipEl.firstChild, chipAngle = chipEl.querySelector('span');
let elapsed = 0;                     // relógio global (pulsos)

function applyState(t) {
  const stage = stageOf(t);
  const theta = fallAngle(t);

  // ---- Rotação da árvore em torno do eixo X (dobradiça) ----
  // R_x(θ): (0, y, 0) -> (0, y·cosθ, y·sinθ)  => topo vai de +Y para +Z
  const phi = phiAt(theta);
  treePivot.rotation.set(theta, 0, phi);              // R = Rx(θ)·Rz(φ)
  treePivot.updateMatrixWorld(true);
  // (planos do entalhe: atualizados logo abaixo e convertidos para o mundo no fim)

  // ---- Entalhe e corte de abate ----
  const notchK = smooth((t - T.prepEnd) / (T.notchEnd - T.prepEnd));
  const d = NOTCH_OUT - (NOTCH_OUT - notchDepthZ) * notchK;   // vértice avança para dentro
  setNotchDepth(notchK > 0.001 ? d : NOTCH_OUT + 0.01);
  notchOutline.visible = notchK > 0.001;
  if (notchOutline.visible) updateNotchOutline(d);
  innerMat.emissiveIntensity = stage === 1 ? 0.35 + 0.25 * Math.sin(elapsed * 5) : 0.08;

  const backK = smooth((t - T.notchEnd) / (T.cutEnd - T.notchEnd));
  const len = Math.max(0.0001, (BACK_TO - BACK_FROM) * backK);
  backCut.scale.z = len;
  backCut.position.z = BACK_FROM + len / 2;
  backCutMat.opacity = backK > 0 ? 0.95 : 0;
  backCut.visible = backK > 0.001;

  notchLocalPlanes.forEach((p, i) => notchWorldPlanes[i].copy(p).applyMatrix4(treePivot.matrixWorld));
  // Etapa 2: tronco semitransparente para revelar o corte de abate e a dobradiça
  const see = stage === 1 ? 0.55 : 1;
  barkMat.transparent = see < 1; barkMat.opacity = see;

  // ---- P_tronco (mundo) e corda ----
  P.set(0, R_TIE, 0).applyMatrix4(treePivot.matrixWorld);
  const Lnow = P.distanceTo(ANCHOR), L1 = guideLen(), slack1 = Math.max(0, L1 - Lnow);
  rope.visible = slack1 < 0.02; rope1Slack.visible = !rope.visible;
  if (rope.visible) placeCylinderBetween(rope, ANCHOR, P);
  else {
    const sg = Math.min(3, Math.sqrt(0.375 * Lnow * slack1)), pts = [];
    for (let i = 0; i <= 16; i++) { const u = i / 16, q = P.clone().lerp(ANCHOR, u); q.y = Math.max(0.03, q.y - sg * 4 * u * (1 - u)); pts.push(q); }
    rope1Slack.geometry.setFromPoints(pts);
  }

  // ---- Rastro da trajetória ----
  trail.geometry.setDrawRange(0, Math.max(1, Math.round(theta / DEG) + 1));

  // ---- Cotas dinâmicas ----
  tmp.addVectors(P, ANCHOR).multiplyScalar(0.5);
  ropeDimLabel.position.set(tmp.x + 0.3, tmp.y + 0.4, tmp.z);
  ropeDimLabel.element.textContent = slack1 < 0.02 ? `L = ${fmt(L1, 3)} m (fixo)` : `corda guia frouxa (folga ${fmt(slack1, 2)} m)`;
  const arcR = 3.2, n = Math.max(2, Math.round(theta / DEG / 3) + 2), pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / (n - 1)) * theta;
    pts.push(new THREE.Vector3(0.02, arcR * Math.cos(a), arcR * Math.sin(a)));
  }
  thetaArcGeo.setFromPoints(pts);
  const am = theta / 2;
  thetaLabel.position.set(0, (arcR + 0.6) * Math.cos(am), (arcR + 0.6) * Math.sin(am));
  thetaLabel.element.textContent = `θ = ${fmt(theta / DEG, 1)}°`;

  // ---- Vetores ----
  const toAnchor = tmp.subVectors(ANCHOR, P).normalize();
  arrowT.position.copy(P);
  arrowT.setDirection(toAnchor);
  lblT.position.copy(P).addScaledVector(toAnchor, 2.5);
  const vDir = new THREE.Vector3(0, -Math.sin(theta), Math.cos(theta)); // tangente ao arco
  arrowV.position.copy(P);
  arrowV.setDirection(vDir);
  lblV.position.copy(P).addScaledVector(vDir, 2.6);
  const cg = new THREE.Vector3(0, 5 * Math.cos(theta), 5 * Math.sin(theta)); // CG aprox. a 5 m
  arrowG.position.copy(cg);
  lblG.position.copy(cg).add(new THREE.Vector3(0, -2.3, 0));
  arrowV.visible = lblV.visible = (stage === 2 && theta < 89.5 * DEG) && vecGroup.visible;

  updatePull(t, theta);
  // segurança das cordas: carga agora × pico ao longo de toda a queda simulada
  const kNow = pullOn() ? pullRamp(t, PULL_T0, theta) : 0;
  const omegaNow = t > T.fallStart ? sampleFall(SIM, t - T.fallStart).omega : 0;
  const pullNow = pullOn() && kNow > 0.02 ? pullForces(theta, pullAlphaDeg, pullF * kNow).T : 0;
  const guideNow = guideLoad(theta, omegaNow, kNow);
  renderRopePanel(UI.rope, ropeSpec, {
    pull: pullOn() ? { now: pullNow, peak: SIM.peakPull } : null,
    guide: { now: guideNow, peak: SIM.peakGuide }
  }, { guideSlack: SIDE0 < 0 });
  // halos das cordas: cor da carga do instante, com os vetores
  setLoadHalo(guideHalo, rope, guideNow, ropeSpec, vecGroup.visible);
  setLoadHalo(halo2a, rope2a, pullNow, ropeSpec, vecGroup.visible);
  setLoadHalo(halo2b, rope2b, pullNow, ropeSpec, vecGroup.visible);
  const ld = new THREE.Vector3(-Math.sin(SIDE0), 0, -Math.sin(LEAN));
  const lv = ld.length() > 0.0005 && theta < 1 * DEG;
  leanArrow.visible = lv; showL(lblLean, lv);
  if (lv) {
    ld.normalize(); leanArrow.setDirection(ld);
    lblLean.position.set(ld.x * 4.4 + 0.5, 0.5, ld.z * 4.4);
    const parts = [];
    if (LEAN > 0) parts.push(`${fmt(LEAN / DEG, 1)}° para trás`);
    if (sideDir()) parts.push(`${fmt(Math.abs(SIDE0) / DEG, 1)}° para ${sideDir()}`);
    lblLean.element.textContent = `Queda natural: ${parts.join(' + ')}` + (LEAN > 0 ? ' → galpão' : '');
  }

  // ---- Destaques (Etapa 1: pulsos) ----
  const pulse = stage === 0 ? 1 + 0.35 * Math.sin(elapsed * 6) : 1;
  tieMarker.scale.setScalar(pulse);
  anchorMarker.scale.setScalar(pulse);
  sectorMat.opacity = stage === 0 ? 0.14 + 0.12 * Math.sin(elapsed * 4) : 0.12;
  fallArrowMat.opacity = stage === 0 ? 0.45 + 0.2 * Math.sin(elapsed * 4) : 0.55;

  // ---- UI ----
  const deg = theta / DEG;
  document.getElementById('rTheta').textContent = `${fmt(deg, 1)}°`;
  document.getElementById('rP').textContent = `${fmt(P.x)} · ${fmt(P.y)} · ${fmt(P.z)}`;
  const rL = document.getElementById('rL'), rX = document.getElementById('rX'), rDir = document.getElementById('rDir');
  rL.textContent = slack1 < 0.02 ? `${fmt(L1, 3)} m` : `frouxa (−${fmt(slack1, 2)} m)`;
  rL.className = slack1 < 0.02 ? 'ok' : 'bad';
  const x0 = -R_TIE * Math.sin(SIDE0), xOk = Math.abs(P.x - x0) < 0.01;
  rX.textContent = `${fmt(P.x, 3)} m` + (xOk ? (sideDir() ? ' (constante)' : '') : ' (desviando!)');
  rX.className = xOk ? 'ok' : 'bad';
  if (theta > 15 * DEG) {
    const top = new THREE.Vector3(0, H, 0).applyMatrix4(treePivot.matrixWorld);
    const dev = Math.atan2(top.x - x0 * H / R_TIE, top.z) / DEG;
    rDir.textContent = Math.abs(dev) < 0.5 ? '90° da linha de base ✓' : `${fmt(90 - dev, 1)}° (desvio ${fmt(Math.abs(dev), 1)}° p/ ${dev > 0 ? '+X' : '−X'})`;
    rDir.className = Math.abs(dev) < 0.5 ? 'ok' : 'bad';
  } else { rDir.textContent = '—'; rDir.className = ''; }
  document.getElementById('rTop').textContent = `${fmt(Math.max(0, H * Math.cos(theta)))} m`;
  document.getElementById('angleVal').textContent = `${fmt(deg, 1)}°`;
  chipAngle.textContent = `θ = ${fmt(deg, 1)}°`;
  if (!sliderDragging) document.getElementById('slider').value = deg.toFixed(1);

  if (stage !== lastStage) {
    lastStage = stage;
    document.getElementById('stageName').textContent = STAGES[stage].name;
    chipStage.textContent = STAGES[stage].name.split(' — ')[1];
    document.getElementById('stageDesc').textContent = (stage === 0 && LEAN > 0 ? `Árvore inclinada ${fmt(LEAN / DEG, 1)}° para trás (−Z): a queda natural seria sobre o galpão. ` : '')
      + (stage === 0 && SIDE0 > 0 ? `Inclinação lateral de ${fmt(SIDE0 / DEG, 1)}° para −X: a corda guia trabalha esticada e segura o tronco de lado. ` : '')
      + (stage === 0 && SIDE0 < 0 ? `Inclinação lateral de ${fmt(-SIDE0 / DEG, 1)}° para +X (rumo à estaca): a corda guia só puxa, não segura esse lado. ` : '')
      + (stage === 2 && SIDE0 > 0 ? 'Com a inclinação para −X, P_tronco anda no plano x = constante: a queda continua paralela a +Z. ' : '')
      + (stage === 2 && SIDE0 < 0 ? 'Inclinação para +X: a corda guia afrouxa e a árvore desvia do alvo (veja a direção da queda). ' : '')
      + STAGES[stage].desc + (pullOn() ? PULL_DESC[stage] : '')
      + (stage === 2 && LEAN > 0 && pullOn() ? ' A corda de tração tem comprimento fixo: conforme a árvore avança, α aumenta e o ganho T/F diminui.' : '')
      + (stage === 2 && STOP !== null ? (pullOn()
        ? ` FORÇA INSUFICIENTE: a árvore para em θ = ${fmt(STOP / DEG, 1)}°, onde o torque da tração (que cai com o aumento de α) se iguala ao do peso. Ela não tomba para a frente — se o corte for concluído, cairia para trás, sobre o galpão. Aumente F ou diminua α.`
        : ' Sem a corda de tração, a inclinação para trás vence: a árvore não tomba para a frente — cairia sobre o galpão.') : '');
    document.querySelectorAll('.stageBtn').forEach(b => b.classList.toggle('active', +b.dataset.stage === stage));
  }

  // ---- Câmera automática (roteiro cinematográfico) ----
  if (autoCam && playing) {
    if (t < T.prepEnd) goToCam('iso');
    else if (pullOn() && t >= PULL_T0 - 0.5 && t < T.fallStart + 2.5) goToCam('pull', 1.6);
    else if (t < T.fallStart - 0.6) goToCam('detail', 1.8);
    else goToCam('iso', 1.6);
  }
}

/* =========================================================================
   14. INTERFACE (botões, slider, toggles)
   ========================================================================= */
const btnPlay = document.getElementById('btnPlay');
const slider = document.getElementById('slider');
let sliderDragging = false;

function setPlaying(p) {
  playing = p;
  if (playing && time >= T.total) time = 0;
  btnPlay.textContent = playing ? '❚❚ Pause' : '▶ Play';
  document.getElementById('fabPlay').textContent = playing ? '❚❚' : '▶';
  // Modo foco: oculta os painéis ao iniciar (se a opção estiver marcada)
  if (playing && document.getElementById('tgAutoHide').checked) setUiHidden(true);
}

/* ---- Mostrar / ocultar painéis (modo foco) ---- */
function setUiHidden(h) {
  document.body.classList.toggle('ui-hidden', h);
}
document.getElementById('btnHide').addEventListener('click', () => setUiHidden(true));
document.getElementById('fabShow').addEventListener('click', () => setUiHidden(false));
document.getElementById('fabPlay').addEventListener('click', () => setPlaying(!playing));
document.getElementById('btnTheory').addEventListener('click', () => {
  document.body.classList.toggle('show-theory');
});
// Tela cheia (onde o navegador permitir)
const btnFull = document.getElementById('btnFull');
if (!document.documentElement.requestFullscreen) btnFull.style.display = 'none';
btnFull.addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
});
btnPlay.addEventListener('click', () => setPlaying(!playing));
document.getElementById('btnReset').addEventListener('click', () => {
  time = 0; setPlaying(false); autoCam = document.getElementById('tgAuto').checked; goToCam('iso');
});

// Etapas: saltam para o início de cada fase e iniciam a reprodução
const stageStart = [0, T.prepEnd, T.fallStart];
document.querySelectorAll('.stageBtn').forEach(b => b.addEventListener('click', () => {
  time = stageStart[+b.dataset.stage];
  if (autoCam) goToCam(+b.dataset.stage === 1 ? 'detail' : 'iso');
  setPlaying(true);
}));

// Slider de progresso da queda: controla diretamente θ (cortes ficam completos)
slider.addEventListener('pointerdown', () => { sliderDragging = true; });
window.addEventListener('pointerup', () => { sliderDragging = false; });
slider.addEventListener('input', () => {
  setPlaying(false);
  const deg = parseFloat(slider.value);
  time = deg <= -LEAN / DEG ? T.fallStart - 0.0001 : timeForAngle(deg * DEG);
});

// Câmeras
document.querySelectorAll('.camBtn').forEach(b => b.addEventListener('click', () => {
  autoCam = false;
  document.getElementById('tgAuto').checked = false;
  goToCam(b.dataset.cam);
}));
document.getElementById('tgAuto').addEventListener('change', e => { autoCam = e.target.checked; });
// Interação manual com o mouse desliga a câmera automática
controls.addEventListener('start', () => {
  camTween = null;
  if (autoCam) { autoCam = false; document.getElementById('tgAuto').checked = false; }
  document.querySelectorAll('.camBtn').forEach(b => b.classList.remove('active'));
  currentCam = null;
});

// Toggles de visibilidade (os rótulos CSS2D são ocultados explicitamente)
function setGroupVisible(group, labels, v) {
  group.visible = v;
  labels.forEach(l => { l.visible = v; l.element.style.display = v ? '' : 'none'; });
}
const trajLabels = trajGroup.children.filter(o => o.isCSS2DObject);
document.getElementById('tgDims').addEventListener('change', e => setGroupVisible(dimGroup, dimLabels, e.target.checked) || (treeDims.visible = e.target.checked));
document.getElementById('tgVecs').addEventListener('change', e => setGroupVisible(vecGroup, vecLabels, e.target.checked));
document.getElementById('tgTraj').addEventListener('change', e => setGroupVisible(trajGroup, trajLabels, e.target.checked));
document.getElementById('tgGhost').addEventListener('change', e => { setGroupVisible(ghostGroup, [ghostNote], e.target.checked); updateGhosts(); });
document.getElementById('slF').addEventListener('input', e => { pullF = +e.target.value; updatePullUI(); });
document.getElementById('slA').addEventListener('input', e => { pullAlphaDeg = +e.target.value; updatePullUI(); });
document.getElementById('slSide').addEventListener('input', e => { SIDE0 = -(+e.target.value) * DEG; lastStage = -1; updatePullUI(); });
document.getElementById('slLean').addEventListener('input', e => { LEAN = +e.target.value * DEG; lastStage = -1; updatePullUI(); });
document.getElementById('tgPull').addEventListener('change', () => { lastStage = -1; updatePullUI(); });
// Textos da locação (o HTML traz os valores padrão)
document.getElementById('siteLine').textContent = `H = ${fmt(H, 1)} m · amarração a ${TIE_TXT} (${fmt(R_TIE, 1)} m) · `
  + `ancoragem fixa em (${fmt(ANCHOR.x, 1)}; 0; 0) · corda inextensível L ≈ ${fmt(L_ROPE)} m`;
document.getElementById('rAnchor').textContent = `${fmt(ANCHOR.x)} · 0,00 · 0,00`;
document.getElementById('rLtheoK').textContent = `L teórico √(${fmt(R_TIE, 1)}² + ${fmt(ANCHOR.x, 1)}²)`;
document.getElementById('rLtheo').textContent = `${fmt(L_ROPE, 3)} m`;
UI = buildSidebar({ readout: document.getElementById('readout'), theory: document.getElementById('theory'),
  onRope: r => { ropeSpec = r; updatePullUI(); },
  site: buildSitePanel({ site: SITE, L: L_ROPE, pullStake: A2.z }) });
document.getElementById('sitePanel').refresh({ tree: FIELD, K_I, speciesDap: SPECIES.arvore.dap });
initLayout();
// O botão de trocar de modo leva junto a locação (e o resto do endereço)
document.querySelectorAll('a.btnLink').forEach(a => { a.search = location.search; });
updatePullUI();
document.getElementById('tgCrown').addEventListener('change', e => { crown.visible = e.target.checked; });

// Atalhos de teclado: espaço = play/pause, 1-4 = câmeras
window.addEventListener('keydown', e => {
  if (e.code === 'KeyH') setUiHidden(!document.body.classList.contains('ui-hidden'));
  if (e.code === 'Space') { e.preventDefault(); setPlaying(!playing); }
  const map = { Digit1: 'iso', Digit2: 'top', Digit3: 'side', Digit4: 'detail', Digit5: 'pull' };
  if (map[e.code]) document.querySelector(`.camBtn[data-cam="${map[e.code]}"]`).click();
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
  // Reenquadra o preset atual (ex.: celular girado entre retrato e paisagem)
  if (currentCam) { const c = currentCam; currentCam = null; goToCam(c, 0.6); }
});

/* =========================================================================
   15. LOOP DE RENDERIZAÇÃO
   ========================================================================= */
const clock = new THREE.Clock();
function loop() {
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;
  if (playing) {
    time += dt;
    if (time >= T.total) { time = T.total; setPlaying(false); setUiHidden(false); } // fim: painéis voltam
  }
  applyState(time);
  updateCamTween(dt);
  controls.update();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
  requestAnimationFrame(loop);
}
// Celular: começa sem cotas e vetores (menos rótulos na tela pequena); o usuário pode religar
if (IS_MOBILE) {
  ['tgDims', 'tgVecs'].forEach(id => {
    const el = document.getElementById(id);
    el.checked = false;
    el.dispatchEvent(new Event('change'));
  });
}
goToCam('iso', 0.01);
applyState(0);
loop();

// Exposto para depuração no console
window.__felling = { setTime: v => { time = v; }, goToCam, pullPreview, get time() { return time; } };
