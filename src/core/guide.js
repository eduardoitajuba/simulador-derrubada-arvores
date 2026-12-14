/* =========================================================================
   CARGA NA CORDA GUIA (P_tronco -> P_solo)
   -------------------------------------------------------------------------
   A queda não carrega a corda guia: P_tronco anda no círculo x = 0, compatível
   com a dobradiça E com a corda ao mesmo tempo, então a corda não estica e não
   faz torque em torno do eixo da dobradiça (X). Ela só segura cargas LATERAIS,
   que tentam girar a árvore em torno do eixo n = X × e (e = eixo do tronco).
   Braço da corda em torno de n: R_TIE · (componente x da direção da corda)
       ρ = R_TIE · ANCHOR.x / L  ≈ 5,66 m   (a componente x é constante na queda)
   Torques laterais (positivo = para −X, rumo ao lado oposto à estaca):
     - peso com inclinação lateral φ:      K·I·sen φ·cos θ  (some com a árvore deitada)
     - efeito centrífugo da rotação ω:   − ω²·I·sen φ·cos φ  (tende a endireitar a árvore)
     - puxada lateral na amarração:        R_TIE · F_lado    (F_lado = F·cos β / 2)
   Equilíbrio:  T_guia·ρ = soma  ->  T_guia = max(0, soma / ρ)  (corda só puxa).
   ========================================================================= */
import { R_TIE, ANCHOR, L_ROPE } from './constants.js';

export const GUIDE_ARM = R_TIE * ANCHOR.x / L_ROPE;

/**
 * Tração na corda guia [N].
 * K [1/s²] e I [kg·m²]: K·I = g·Σ m·h. phi: inclinação lateral (> 0 = para −X). theta, omega: queda.
 * Fside: força lateral para −X aplicada na amarração pela corda de tração [N].
 */
export function guideTension({ K, I, phi = 0, theta = 0, omega = 0, Fside = 0 }) {
  const side = K * I * Math.sin(phi) * Math.cos(theta);
  const centrifugal = -omega * omega * I * Math.sin(phi) * Math.cos(phi);
  const pull = R_TIE * Fside;
  const total = side + centrifugal + pull;
  return { T: Math.max(0, total / GUIDE_ARM), side: side / GUIDE_ARM, centrifugal: centrifugal / GUIDE_ARM, pull: pull / GUIDE_ARM };
}
