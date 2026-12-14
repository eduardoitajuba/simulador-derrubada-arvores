/* =========================================================================
   CORDA DE TRAÇÃO COM PUXADA LATERAL (alavanca de arranque)
   -------------------------------------------------------------------------
   Corda 2: de P_tronco (a R_TIE da dobradiça) até a estaca A2, na direção da
   queda. Uma pessoa puxa o meio dela de lado, a 90°, com força F.
   Equilíbrio do ponto puxado (dois ramos com a mesma tração T):
        F·cos β = 2·T·sen α    =>    T = F·cos β / (2·sen α)
   (β: inclinação da corda de puxar em relação ao solo; 0 no modo didático.)
   Torque na dobradiça: τ = T·cos α · (A2z · Py) / D.

   Comprimento: a corda é montada com o desvio α₀ do controle, ainda sem carga,
   na inclinação inicial θ₀  ->  comprimento natural Lr = D(θ₀) / cos α₀.
   Elasticidade: sob a tração T ela estica para Lr·(1 + T / EA). A geometria
   exige  Lr·(1 + T/EA)·cos α = D,  com T = F·cos β / (2·sen α): α é a raiz dessa
   equação (bissecção). Por isso, ao puxar, α já cresce além de α₀ e o ganho
   real fica bem abaixo de 1 / (2·sen α₀).
   Conforme a árvore avança, D diminui -> α aumenta e T cai: a corda só dá o
   arranque; depois a gravidade assume.
   O peso, com a árvore inclinada para trás (θ < 0), dá o torque contrário
   K·sen(−θ), onde K = g·(Σ m·h) [N·m].
   ========================================================================= */
import { DEG, R_TIE, A2 } from './constants.js';

/**
 * Rigidez axial EA da corda de tração [N]: corda de poliéster trançada de 12 mm,
 * ≈ 2 % de alongamento com 3 kN. Use Infinity para a corda ideal (inextensível).
 */
export const ROPE_EA = 150e3;

const ALPHA_MIN = 0.5 * DEG;                        // corda ideal reta: evita T infinito

/** Distância D = |P_tronco − A2| para o ângulo de queda θ. */
export const pullDist = theta => Math.hypot(R_TIE * Math.cos(theta), A2.z - R_TIE * Math.sin(theta));

/** Comprimento natural (sem carga) da corda de tração: desvio α₀ na inclinação inicial θ₀. */
export const ropeLength = (theta0, alphaDeg) => pullDist(theta0) / Math.cos(alphaDeg * DEG);

/** Desvio α de equilíbrio: Lr·(1 + Fn / (2·sen α·EA))·cos α = D, com Fn = F·cos β. */
function solveAlpha(D, Lr, Fn, EA) {
  if (!(EA < Infinity) || Fn <= 0) return D < Lr ? Math.acos(D / Lr) : 0;
  const g = a => Lr * (1 + Fn / (2 * Math.sin(a) * EA)) * Math.cos(a) - D;   // decrescente em α
  let lo = 1e-7, hi = Math.PI / 2 - 1e-9;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (g(m) > 0) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/**
 * Tração e torque para a força F no ângulo θ, com a corda de comprimento natural Lr.
 * hands (opcional): { y, dx } altura das mãos e distância lateral da pessoa, para a inclinação β.
 * EA: rigidez axial da corda (Infinity = inextensível).
 */
export function pullCalc(theta, Lr, F, hands = null, EA = ROPE_EA) {
  const Py = R_TIE * Math.cos(theta), D = pullDist(theta);
  const beta = hands ? Math.atan2(Py / 2 - hands.y, hands.dx) : 0;   // corda de puxar sobe até o ponto puxado
  const alpha = solveAlpha(D, Lr, F * Math.cos(beta), EA), a = Math.max(alpha, ALPHA_MIN);
  const gain = Math.cos(beta) / (2 * Math.sin(a));
  const T = F * gain;
  return { D, Lr, alpha, beta, T, gain, tau: T * Math.cos(a) * A2.z * Py / D, stretch: T / EA };
}

/** Torque do peso contra a queda (positivo enquanto a árvore está atrás da vertical). */
export const backTorque = (K, theta) => K * Math.sin(-theta);

/**
 * Menor sobra de torque (tração − peso) de θ₀ até a vertical. Como α cresce no
 * caminho, não basta vencer no início: > 0 significa que a árvore passa da vertical.
 */
export function pullMargin({ theta0, alphaDeg, F, K, hands = null, EA = ROPE_EA, steps = 24 }) {
  const Lr = ropeLength(theta0, alphaDeg);
  let m = Infinity;
  for (let i = 0; i <= steps; i++) {
    const th = theta0 * (1 - i / steps);
    m = Math.min(m, pullCalc(th, Lr, F, hands, EA).tau - backTorque(K, th));
  }
  return m;
}

/** Ângulo em que a árvore para (tração = peso); null se ela passa da vertical. */
export function stopAngle({ theta0, alphaDeg, F, K, hands = null, EA = ROPE_EA, steps = 400 }) {
  if (theta0 >= 0) return null;
  const Lr = ropeLength(theta0, alphaDeg);
  for (let i = 0; i <= steps; i++) {
    const th = theta0 * (1 - i / steps);
    if (pullCalc(th, Lr, F, hands, EA).tau <= backTorque(K, th)) return th;
  }
  return null;
}

/** Maior inclinação para trás θ₀ [graus] que essa tração leva até a vertical (passo de 0,1°). */
export function maxBackLean({ alphaDeg, F, K, hands = null, EA = ROPE_EA, limitDeg = 30 }) {
  let lean = 0;
  while (lean < limitDeg && pullMargin({ theta0: -(lean + 0.1) * DEG, alphaDeg, F, K, hands, EA }) > 0) lean += 0.1;
  return lean;
}

/**
 * Força da pessoa com que a árvore começa a sair da inclinação para trás (τ da tração = τ do peso
 * em θ₀) e a tração nesse instante. Puxando aos poucos, esse é o pico de T: daí em diante a árvore
 * anda, α cresce e T cai. null se não há inclinação para trás.
 */
export function startPull({ theta0, alphaDeg, K, hands = null, EA = ROPE_EA }) {
  const tb = backTorque(K, theta0);
  if (!(tb > 0)) return null;
  const Lr = ropeLength(theta0, alphaDeg), tau = F => pullCalc(theta0, Lr, F, hands, EA).tau;
  let lo = 0, hi = 1e5;
  if (tau(hi) < tb) return { F: Infinity, T: Infinity };
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (tau(m) < tb) lo = m; else hi = m; }
  return { F: hi, T: pullCalc(theta0, Lr, hi, hands, EA).T };
}

/**
 * Resumo para o painel antes do Play: tração com a força toda e a árvore ainda parada (limite
 * superior de T), α sob carga, α na vertical, se a árvore tomba e com que força ela arranca.
 */
export function pullPreview({ theta0, alphaDeg, F, K, hands = null, EA = ROPE_EA }) {
  const Lr = ropeLength(theta0, alphaDeg);
  const c = pullCalc(theta0, Lr, F, hands, EA);
  return {
    ...c,
    tauBack: backTorque(K, theta0),
    ok: pullMargin({ theta0, alphaDeg, F, K, hands, EA }) > 0,
    maxLean: maxBackLean({ alphaDeg, F, K, hands, EA }),
    alphaV: pullCalc(0, Lr, F, hands, EA).alpha,
    start: startPull({ theta0, alphaDeg, K, hands, EA })
  };
}

/**
 * Curvas para o gráfico: tração, α e torques de θ₀ até thetaEnd, com a força toda e a corda
 * montada em θ₀. tauBack é o torque do peso contra a queda (0 depois da vertical).
 */
export function pullCurve({ theta0, alphaDeg, F, K, hands = null, EA = ROPE_EA, thetaEnd = 20 * DEG, n = 120 }) {
  const Lr = ropeLength(theta0, alphaDeg), rows = [];
  for (let i = 0; i <= n; i++) {
    const theta = theta0 + (thetaEnd - theta0) * i / n;
    const c = pullCalc(theta, Lr, F, hands, EA);
    rows.push({ theta, T: c.T, alpha: c.alpha, tau: c.tau, tauBack: Math.max(0, backTorque(K, theta)) });
  }
  return rows;
}
