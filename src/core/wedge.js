/* =========================================================================
   CUNHA DE ABATE (alternativa ou complemento à corda de tração)
   -------------------------------------------------------------------------
   A cunha é cravada no corte de abate, a uma distância d atrás do eixo da
   dobradiça. Cada marretada a faz entrar mais; com espessura e, ela levanta
   a parte de trás do tronco e a árvore gira
        Δθ = atan(e / d)
   Para segurar a árvore inclinada para trás em θ, a cunha precisa empurrar
        F = K·sen(−θ) / d      (K = g·Σ m·h)  — menos o que a tração ajudar.
   Na simulação a cunha é um apoio que sobe: o ângulo mínimo vai de θ₀ a
   θ₀ + Δθ durante as marretadas. Se passar da vertical, a gravidade assume.
   ========================================================================= */
import { smooth } from './math.js';

export const WEDGE_TIME = 3;                        // duração das marretadas [s]
/** Distância da cunha ao eixo da dobradiça: entra ≈ 30 % do raio a partir da casca. */
export const wedgeArm = rBase => 0.7 * rBase;
/** Giro máximo que a cunha dá à árvore [rad]. */
export const wedgeLift = (e, d) => Math.atan2(e, d);
/** Fração cravada no instante t (marretadas a partir de t0). */
export const wedgeRamp = (t, t0) => smooth((t - t0) / WEDGE_TIME);
/** Força na cunha para segurar a árvore em θ [N]; tauHelp: torque a favor (tração). */
export const wedgeForce = (K, theta, d, tauHelp = 0) => Math.max(0, K * Math.sin(-theta) - tauHelp) / d;
