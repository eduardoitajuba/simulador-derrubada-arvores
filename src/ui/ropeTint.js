/* =========================================================================
   COR DA CARGA NAS CORDAS (cena 3D)
   -------------------------------------------------------------------------
   Um "halo" translúcido em volta de cada corda mostra a carga do instante com
   as mesmas faixas do painel "Segurança das cordas" (core/ropes.js):
   verde = folga boa (FS ≥ 10), âmbar = atenção (5 a 10), vermelho = não use (< 5).
   A intensidade cresce com a carga e fica inteira quando a carga chega a
   ruptura ÷ FS_GOOD: corda quase sem carga mal aparece.
   ========================================================================= */
import { Mesh, CylinderGeometry, MeshBasicMaterial, Color } from 'three';
import { safety, FS_GOOD } from '../core/ropes.js';

export const LOAD_COLORS = { ok: 0x3fd16f, atencao: 0xffc21a, perigo: 0xff3b30 };

/** Faixa, cor e intensidade (0 a 1) da carga atual [N] numa corda { MBS }. */
export function ropeLoadTint(load, rope) {
  const s = safety(load, rope);
  if (s.status === 'sem-carga') return { status: s.status, color: null, k: 0 };
  return { status: s.status, color: LOAD_COLORS[s.status], k: Math.min(1, load * FS_GOOD / rope.MBS) };
}

/** Halo de raio r para uma corda feita de cilindro unitário (eixo Y). */
export function makeLoadHalo(r) {
  const m = new Mesh(new CylinderGeometry(r, r, 1, 12, 1, true),
    new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false }));
  m.renderOrder = 5; m.visible = false;
  return m;
}

const _c = new Color();
/** Copia a posição do cilindro da corda e pinta o halo pela carga; some sem carga ou com show = false. */
export function setLoadHalo(halo, ropeMesh, load, rope, show = true) {
  const t = ropeLoadTint(load, rope);
  halo.visible = show && ropeMesh.visible && t.k > 0.02;
  if (!halo.visible) return t;
  halo.position.copy(ropeMesh.position); halo.quaternion.copy(ropeMesh.quaternion);
  halo.scale.set(1, ropeMesh.scale.y, 1);
  halo.material.color.copy(_c.setHex(t.color));
  halo.material.opacity = 0.12 + 0.43 * t.k;
  return t;
}
