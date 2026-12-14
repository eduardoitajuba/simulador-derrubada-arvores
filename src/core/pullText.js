/* Texto do indicador da corda de tração (mesmo formato nos dois modos). */
import { DEG } from './constants.js';
import { fmt } from './math.js';

/**
 * pv: resultado de pullPreview. Mostra a tração com a força toda e a árvore parada (limite
 * superior), como α cresce (sem carga -> puxando -> na vertical) e com que força a árvore arranca.
 */
export function pullPillText(pv, { F, alphaDeg, digits = 2, failMsg = '✗ insuficiente' }) {
  const parts = [
    `T ≤ ${fmt(pv.T / 1000, digits)} kN (×${fmt(pv.gain, 1)})`,
    `α ${fmt(alphaDeg, 1)}° sem carga → ${fmt(pv.alpha / DEG, 1)}° puxando → ${fmt(pv.alphaV / DEG, 1)}° na vertical`
  ];
  if (pv.start) parts.push(pv.start.F <= F
    ? `arranca com F ≈ ${Math.round(pv.start.F)} N (T ≈ ${fmt(pv.start.T / 1000, digits)} kN)`
    : `arrancar exige F ≈ ${pv.start.F < 1e5 ? Math.round(pv.start.F) + ' N' : '—'}`);
  const tauOk = pv.tau > pv.tauBack;
  parts.push(`τ ${fmt(pv.tau / 1000, 1)} ${tauOk ? '>' : '<'} ${fmt(pv.tauBack / 1000, 1)} kN·m `
    + (pv.ok ? '✓' : tauOk ? '✗ trava antes da vertical: α cresce e o ganho cai' : failMsg));
  parts.push(`θ₀ máx ≈ ${fmt(pv.maxLean, 1)}°`);
  return parts.join(' · ');
}
