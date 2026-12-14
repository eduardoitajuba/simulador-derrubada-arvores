import { describe, it, expect } from 'vitest';
import { DEG, G, H, L_ROPE } from './constants.js';
import { guideTension, GUIDE_ARM } from './guide.js';

const I = 650 * H * H / 3 + 280 * 9.5 ** 2, K = G * (650 * H / 2 + 280 * 9.5) / I;

describe('carga na corda guia', () => {
  it('braço ≈ 5,66 m', () => { expect(GUIDE_ARM).toBeCloseTo(8 / Math.SQRT2, 9); });
  it('sem inclinação lateral nem puxada, a queda não carrega a guia (em qualquer θ e ω)', () => {
    for (const [th, w] of [[0, 0], [30, 0.5], [70, 1.2]])
      expect(guideTension({ K, I, theta: th * DEG, omega: w }).T).toBe(0);
  });
  it('a puxada lateral dá T = F_lado·L/8, constante na queda', () => {
    const a = guideTension({ K, I, theta: 0, Fside: 150 }).T, b = guideTension({ K, I, theta: 10 * DEG, omega: 0.3, Fside: 150 }).T;
    expect(a).toBeCloseTo(150 * L_ROPE / 8, 6);
    expect(b).toBeCloseTo(a, 6);
  });
  it('inclinação lateral para −X: carga cai com cos θ e o efeito centrífugo alivia', () => {
    const phi = 3 * DEG;
    const t0 = guideTension({ K, I, phi, theta: 0 }).T;
    const t60 = guideTension({ K, I, phi, theta: 60 * DEG }).T;
    const t60w = guideTension({ K, I, phi, theta: 60 * DEG, omega: 1 }).T;
    expect(t0).toBeCloseTo(K * I * Math.sin(phi) / GUIDE_ARM, 6);
    expect(t60).toBeCloseTo(t0 / 2, 6);
    expect(t60w).toBeLessThan(t60);
    expect(guideTension({ K, I, phi, theta: 89 * DEG, omega: 2 }).T).toBe(0);   // corda só puxa
  });
  it('inclinação para +X (rumo à estaca): sem puxada a guia fica frouxa', () => {
    expect(guideTension({ K, I, phi: -3 * DEG }).T).toBe(0);
  });
});
