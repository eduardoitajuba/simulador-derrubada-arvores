/* RNG com semente e ruído de valor 2D + fBm (relevo do terreno).
   O cenário inteiro sai desta sequência: este módulo embaralha PERM ao ser avaliado,
   antes de qualquer outro uso de rand(), exatamente como no arquivo original. */
import { mulberry32 } from '../core/math.js';

export const rand = mulberry32(20261212);
export const rr = (a, b) => a + (b - a) * rand();

// Ruído de valor 2D + fBm (relevo do terreno)
const PERM = new Uint8Array(512); { const p = [...Array(256).keys()].sort(() => rand() - 0.5); for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]; }
const hash = (x, y) => PERM[(PERM[x & 255] + y) & 511] / 255;
export function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
export const fbm = (x, y) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f); f *= 2.03; a *= 0.5; } return s; };
