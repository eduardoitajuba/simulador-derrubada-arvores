/* =========================================================================
   DINÂMICA DA QUEDA: corpo rígido girando na dobradiça (eixo X)
   -------------------------------------------------------------------------
       I·θ'' = g·(Σ m·h)·cos φ·sen θ − c·θ' + τ_ext
   Tronco = haste uniforme (m_t, H); copa = massa concentrada m_c a h_c:
       I = m_t·H²/3 + m_c·h_c²        K = g·(m_t·H/2 + m_c·h_c) / I   [1/s²]
   Integração semi-implícita de Euler com subpassos. θ < 0 = inclinada para
   trás: o corte de abate apoiado não deixa a árvore recuar além de θ₀.
   ========================================================================= */
import { DEG, G } from './constants.js';
import { smooth, sstep } from './math.js';

export const HINGE_DAMP = 0.05;                     // amortecimento (ar + fibras) [1/s]
export const PULL_RAMP = 1.5;                       // a força da pessoa sobe em 1,5 s
export const SUBSTEP = 1 / 480;                     // passo de integração [s]

/** Inércia e constante gravitacional da árvore. */
export function treeMass({ H, mTrunk, mCrown, hCrown }) {
  const I = mTrunk * H * H / 3 + mCrown * hCrown * hCrown;
  return { I, K: G * (mTrunk * H / 2 + mCrown * hCrown) / I };
}

/** Fração da força da pessoa: sobe em PULL_RAMP a partir de tPull e ela solta entre 8° e 15°. */
export const pullRamp = (t, tPull, theta) => smooth((t - tPull) / PULL_RAMP) * (1 - sstep(8 * DEG, 15 * DEG, theta));

/** Um subpasso de integração. s = { theta, omega } é alterado. extAcc = τ_ext / I. */
export function hingeSubstep(s, h, { K, damp = HINGE_DAMP, cosPhi = 1, extAcc = 0, thetaMin = -Infinity }) {
  s.omega += (K * cosPhi * Math.sin(s.theta) - damp * s.omega + extAcc) * h;
  s.theta += s.omega * h;
  if (s.theta < thetaMin) { s.theta = thetaMin; if (s.omega < 0) s.omega = 0; }   // corte de abate apoiado: não recua
}

/**
 * Simula a queda a partir de θ₀ parada, até o contato com o solo (thetaEnd) ou tMax.
 * tauExt(θ, t): torque externo [N·m] (tração). cosPhi(θ): inclinação lateral.
 * kick: { theta, omega } perturbação inicial (estalo da dobradiça sem tração).
 * thetaMinAt(t): apoio por baixo (corte de abate; sobe se houver cunha). Padrão: min(θ₀, 0).
 * Devolve amostras a cada SUBSTEP, o instante do impacto (ou null) e se a árvore travou.
 */
export function simulateFall({ K, I, theta0, thetaEnd = Math.PI / 2, tauExt = () => 0, cosPhi = () => 1,
                               kick = null, tMax = 12, damp = HINGE_DAMP, thetaMinAt = null }) {
  const s = { theta: kick ? kick.theta : theta0, omega: kick ? kick.omega : 0 };
  const thetaMin = Math.min(theta0, 0), h = SUBSTEP;
  const t = [0], theta = [s.theta], omega = [s.omega];
  let tImpact = null;
  for (let i = 1; i * h <= tMax; i++) {
    const ti = i * h;
    hingeSubstep(s, h, { K, damp, cosPhi: cosPhi(s.theta), extAcc: tauExt(s.theta, ti - h) / I,
      thetaMin: thetaMinAt ? thetaMinAt(ti) : thetaMin });
    if (s.theta >= thetaEnd) { s.theta = thetaEnd; t.push(ti); theta.push(s.theta); omega.push(s.omega); tImpact = ti; break; }
    t.push(ti); theta.push(s.theta); omega.push(s.omega);
  }
  return { t, theta, omega, tImpact, stuck: tImpact === null, thetaMax: Math.max(...theta) };
}

/** θ e ω no instante t (interpolação linear das amostras). */
export function sampleFall(sim, tRel) {
  const n = sim.t.length;
  if (tRel <= 0) return { theta: sim.theta[0], omega: sim.omega[0] };
  const x = tRel / SUBSTEP, i = Math.floor(x);
  if (i >= n - 1) return { theta: sim.theta[n - 1], omega: sim.omega[n - 1] };
  const u = x - i;
  return { theta: sim.theta[i] + (sim.theta[i + 1] - sim.theta[i]) * u, omega: sim.omega[i] + (sim.omega[i + 1] - sim.omega[i]) * u };
}

/** Primeiro instante em que θ atinge o valor pedido (para o slider de ângulo). */
export function timeForTheta(sim, target) {
  for (let i = 0; i < sim.theta.length; i++) if (sim.theta[i] >= target) return sim.t[i];
  return sim.t[sim.t.length - 1];
}
