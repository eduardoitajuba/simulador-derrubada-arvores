/* Utilitários numéricos e de formatação compartilhados pelos dois modos. */

export const clamp01 = v => Math.min(1, Math.max(0, v));
/** Smoothstep em [0, 1]. */
export const smooth = v => { v = clamp01(v); return v * v * (3 - 2 * v); };
/** Smoothstep de a até b. */
export const sstep = (a, b, x) => smooth((x - a) / (b - a));
/** Número com vírgula decimal (pt-BR). */
export const fmt = (v, d = 2) => v.toFixed(d).replace('.', ',');

/** Gerador pseudoaleatório com semente (mulberry32): mesma semente, mesmo cenário. */
export function mulberry32(a) {
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
