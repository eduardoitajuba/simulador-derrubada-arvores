/* Texturas procedurais (Canvas): casca, madeira, solo, grama, folhas, corda, partículas. */
import * as THREE from 'three';
import { rand, rr } from './random.js';

export function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
// Casca: sulcos verticais, placas e fissuras
export function drawBark(g, w, h) {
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
export function drawStipe(g, w, h) {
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
export function drawPalmEnd(g, w, h, rim = true) {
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
export function drawEndGrain(g, w, h) {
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
export function drawFreshWood(g, w, h) {
  g.fillStyle = '#e2bd86'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 300; i++) {
    g.strokeStyle = `rgba(170,120,70,${rr(0.08, 0.3)})`; g.lineWidth = rr(0.5, 2);
    const x = rand() * w; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + rr(-5, 5), h); g.stroke();
  }
}
// Folhas: cacho de folhas com nervura em fundo transparente
export function drawLeaves(g, w, h) {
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
export function drawGrass(g, w, h) {
  for (let i = 0; i < 46; i++) {
    const x = rr(0.15, 0.85) * w, top = rr(0.05, 0.5) * h, bend = rr(-14, 14), gr = rr(-25, 25);
    g.strokeStyle = `rgb(${92 + gr},${122 + gr},${52 + gr * 0.4})`; g.lineWidth = rr(1.5, 3);
    g.beginPath(); g.moveTo(x, h); g.quadraticCurveTo(x + bend * 0.3, (h + top) / 2, x + bend, top); g.stroke();
  }
}
// Solo neutro (a cor vem das cores de vértice: terra × capim)
export function drawSoil(g, w, h) {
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
export function drawRope(g, w, h) {
  g.fillStyle = '#f2b01e'; g.fillRect(0, 0, w, h);
  for (let y = -w; y < h + w; y += 10) {
    g.strokeStyle = '#d0671a'; g.lineWidth = 3.5; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y + w * 0.9); g.stroke();
    g.strokeStyle = 'rgba(80,40,0,.45)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y + 5); g.lineTo(w, y + 5 + w * 0.9); g.stroke();
  }
}
// Sprite macio (partículas)
export function drawSoftDot(g, w, h) {
  const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.45, 'rgba(255,255,255,.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
}
