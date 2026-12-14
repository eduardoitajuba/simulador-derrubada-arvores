/* Geometria-base comum aos dois modos (metros, Y para cima, dobradiça na origem, giro em X).
   A locação (altura, amarração, estaca guia) vem do endereço da página: ver site.js. */
import { Vector3 } from 'three';
import { parseSite, pullStakeDist } from './site.js';

export const SITE = parseSite(globalThis.location?.search ?? '');
export const DEG = Math.PI / 180;
export const G = 9.81;                              // [m/s²]
export const H = SITE.H;                            // altura da árvore [m] (padrão 12)
export const R_TIE = SITE.tie;                      // amarração acima da dobradiça [m] (padrão 2/3 H = 8)
export const ANCHOR = new Vector3(SITE.guide, 0, 0);   // P_solo: estaca da corda guia (padrão 8 m)
export const L_ROPE = Math.hypot(ANCHOR.x, R_TIE);  // corda guia inextensível (padrão ≈ 11,314 m)
export const A2 = new Vector3(0, 0, pullStakeDist(SITE));   // estaca da corda de tração, na direção da queda (padrão 16 m)
export const H_SCALE = H / 12;                      // escala do visual (copa, câmeras) em relação à árvore de 12 m
