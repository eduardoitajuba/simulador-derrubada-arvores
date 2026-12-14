/* Cunha de abate (malha): prisma triangular que entra no corte de abate pelo lado −Z. */
import * as THREE from 'three';

export function makeWedge({ length = 0.22, width = 0.11, color = 0xff7a1a } = {}) {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color, roughness: 0.55 }));
  mesh.userData = { length, width, e: -1 };
  mesh.castShadow = true;
  return mesh;
}

/** Espessura e [m]: ponta fina em z = 0, costas (grossas) em z = −length; largura em X. */
export function setWedgeThickness(mesh, e) {
  if (Math.abs(mesh.userData.e - e) < 1e-4) return;
  const { length: L, width: w } = mesh.userData;
  const s = new THREE.Shape();
  s.moveTo(0, 0); s.lineTo(-L, 0); s.lineTo(-L, e); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
  g.translate(0, 0, -w / 2);
  g.rotateY(-Math.PI / 2);                            // x da forma -> +Z do mundo; extrusão -> X
  mesh.geometry.dispose(); mesh.geometry = g; mesh.userData.e = e;
}

/** Posiciona a cunha no corte: insert 0 = encostada na casca, 1 = cravada. */
export function placeWedge(mesh, { rBase, cutY, insert }) {
  const L = mesh.userData.length;
  mesh.position.set(0, cutY, -rBase - 0.01 + insert * 0.6 * L);
}
