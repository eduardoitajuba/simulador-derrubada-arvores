/* =========================================================================
   CORDA DE TRAÇÃO COM PUXADA LATERAL (alavanca de arranque)
   -------------------------------------------------------------------------
   Corda 2: de P_tronco (a R_TIE da dobradiça) até a estaca A2, na direção da
   queda. Uma pessoa puxa o meio dela de lado, a 90°, com força F.
   Equilíbrio do ponto puxado (dois ramos com a mesma tração T):
        F·cos β = 2·T·sen α    =>    T = F·cos β / (2·sen α)
   (β: inclinação da corda de puxar em relação ao solo; 0 no modo didático.)
   Torque na dobradiça: τ = T·cos α · (A2z · Py) / D.
   Corda inextensível: o comprimento Lr = D(θ₀) / cos α₀ fica fixo desde o
   início da puxada. A árvore avança -> D diminui -> cos α = D / Lr cai ->
   α aumenta e T cai: a corda só dá o arranque; depois a gravidade assume.
   O peso, com a árvore inclinada para trás (θ < 0), dá o torque contrário
   K·sen(−θ), onde K = g·(Σ m·h) [N·m].
   ========================================================================= */
import { DEG, R_TIE, A2 } from './constants.js';

const ALPHA_MIN = 0.5 * DEG;                        // evita T infinito com a corda reta

/** Distância D = |P_tronco − A2| para o ângulo de queda θ. */
export const pullDist = theta => Math.hypot(R_TIE * Math.cos(theta), A2.z - R_TIE * Math.sin(theta));

/** Comprimento fixo da corda de tração: α₀ no início da puxada (θ₀). */
export const ropeLength = (theta0, alphaDeg) => pullDist(theta0) / Math.cos(alphaDeg * DEG);

/**
 * Tração e torque para a força F no ângulo θ, com a corda de comprimento Lr.
 * hands (opcional): { y, dx } altura das mãos e distância lateral da pessoa, para a inclinação β.
 */
export function pullCalc(theta, Lr, F, hands = null) {
  const Py = R_TIE * Math.cos(theta), D = pullDist(theta);
  const alpha = D < Lr ? Math.acos(D / Lr) : 0, a = Math.max(alpha, ALPHA_MIN);
  const beta = hands ? Math.atan2(Py / 2 - hands.y, hands.dx) : 0;   // corda de puxar sobe até o ponto puxado
  const gain = Math.cos(beta) / (2 * Math.sin(a));
  const T = F * gain;
  return { D, Lr, alpha, beta, T, gain, tau: T * Math.cos(a) * A2.z * Py / D };
}

/** Torque do peso contra a queda (positivo enquanto a árvore está atrás da vertical). */
export const backTorque = (K, theta) => K * Math.sin(-theta);

/**
 * Menor sobra de torque (tração − peso) de θ₀ até a vertical. Como α cresce no
 * caminho, não basta vencer no início: > 0 significa que a árvore passa da vertical.
 */
export function pullMargin({ theta0, alphaDeg, F, K, hands = null, steps = 24 }) {
  const Lr = ropeLength(theta0, alphaDeg);
  let m = Infinity;
  for (let i = 0; i <= steps; i++) {
    const th = theta0 * (1 - i / steps);
    m = Math.min(m, pullCalc(th, Lr, F, hands).tau - backTorque(K, th));
  }
  return m;
}

/** Ângulo em que a árvore para (tração = peso); null se ela passa da vertical. */
export function stopAngle({ theta0, alphaDeg, F, K, hands = null, steps = 400 }) {
  if (theta0 >= 0) return null;
  const Lr = ropeLength(theta0, alphaDeg);
  for (let i = 0; i <= steps; i++) {
    const th = theta0 * (1 - i / steps);
    if (pullCalc(th, Lr, F, hands).tau <= backTorque(K, th)) return th;
  }
  return null;
}

/** Maior inclinação para trás θ₀ [graus] que essa tração leva até a vertical (passo de 0,1°). */
export function maxBackLean({ alphaDeg, F, K, hands = null, limitDeg = 30 }) {
  let lean = 0;
  while (lean < limitDeg && pullMargin({ theta0: -(lean + 0.1) * DEG, alphaDeg, F, K, hands }) > 0) lean += 0.1;
  return lean;
}

/** Resumo para o painel antes do Play: tração no início, α na vertical e se a árvore tomba. */
export function pullPreview({ theta0, alphaDeg, F, K, hands = null }) {
  const Lr = ropeLength(theta0, alphaDeg);
  const c = pullCalc(theta0, Lr, F, hands);
  return {
    ...c,
    tauBack: backTorque(K, theta0),
    ok: pullMargin({ theta0, alphaDeg, F, K, hands }) > 0,
    maxLean: maxBackLean({ alphaDeg, F, K, hands }),
    alphaV: pullCalc(0, Lr, F, hands).alpha
  };
}
