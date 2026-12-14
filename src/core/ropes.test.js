import { describe, it, expect } from 'vitest';
import { ROPES, safety, FS_GOOD, FS_MIN } from './ropes.js';
import { DEG, G, H } from './constants.js';
import { pullCurve } from './pull.js';

describe('cordas', () => {
  it('rigidez e ruptura crescem com o diâmetro', () => {
    expect(ROPES[10].EA).toBeLessThan(ROPES[12].EA); expect(ROPES[12].MBS).toBeLessThan(ROPES[16].MBS);
  });
  it('fator de segurança e faixas', () => {
    const r = ROPES[12];
    expect(safety(1000, r)).toEqual({ fs: 30, status: 'ok' });
    expect(safety(r.MBS / 7, r).status).toBe('atencao');
    expect(safety(r.MBS / 3, r).status).toBe('perigo');
    expect(safety(0, r).status).toBe('sem-carga');
    expect(FS_GOOD).toBeGreaterThan(FS_MIN);
  });
});

describe('curva da tração', () => {
  it('vai de θ₀ a θ final; peso contra a queda zera na vertical', () => {
    const K = G * (650 * H / 2 + 280 * 9.5);
    const rows = pullCurve({ theta0: -2 * DEG, alphaDeg: 6, F: 300, K, n: 22 });
    expect(rows[0].theta).toBeCloseTo(-2 * DEG, 12); expect(rows.at(-1).theta).toBeCloseTo(20 * DEG, 12);
    expect(rows[0].tauBack).toBeGreaterThan(0); expect(rows.at(-1).tauBack).toBe(0);
    for (let i = 1; i < rows.length; i++) expect(rows[i].T).toBeLessThan(rows[i - 1].T);
  });
});
