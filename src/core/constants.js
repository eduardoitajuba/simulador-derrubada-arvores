/* Geometria-base comum aos dois modos (metros, Y para cima, dobradiça na origem, giro em X). */
import { Vector3 } from 'three';

export const DEG = Math.PI / 180;
export const G = 9.81;                              // [m/s²]
export const H = 12;                                // altura da árvore [m]
export const R_TIE = (2 / 3) * H;                   // amarração: 8 m acima da dobradiça
export const ANCHOR = new Vector3(8, 0, 0);         // P_solo: estaca da corda guia
export const L_ROPE = Math.hypot(ANCHOR.x, R_TIE);  // corda guia inextensível ≈ 11,314 m
export const A2 = new Vector3(0, 0, 16);            // estaca da corda de tração, na direção da queda
