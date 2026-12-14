import { describe, it, expect } from 'vitest';
import { DEG, G, H, R_TIE, A2 } from './constants.js';
import { pullDist, ropeLength, pullCalc, pullMargin, stopAngle, maxBackLean, pullPreview, backTorque, startPull } from './pull.js';

// Corda ideal (inextensível): os valores conferidos antes da elasticidade
const RIGID = Infinity;

// Árvore de referência (tronco 650 kg, copa 280 kg a 9,5 m): K = g·Σ m·h
const K = G * (650 * H / 2 + 280 * 9.5);
const base = { alphaDeg: 6, F: 300, K, EA: RIGID };

describe('geometria da corda de tração', () => {
  it('D = |P_tronco − A2|', () => {
    expect(pullDist(0)).toBeCloseTo(Math.hypot(R_TIE, A2.z), 10);
    expect(pullDist(-2 * DEG)).toBeCloseTo(18.137, 3);
  });
  it('no início da puxada α é o do controle', () => {
    const Lr = ropeLength(-2 * DEG, 6);
    expect(pullCalc(-2 * DEG, Lr, 300, null, RIGID).alpha / DEG).toBeCloseTo(6, 6);
  });
});

describe('corda ideal: tração T = F / (2·sen α)', () => {
  it('equilíbrio do ponto puxado: 2·T·sen α = F', () => {
    const c = pullCalc(-2 * DEG, ropeLength(-2 * DEG, 6), 300, null, RIGID);
    expect(2 * c.T * Math.sin(c.alpha)).toBeCloseTo(300, 6);
    expect(c.T).toBeCloseTo(1435, 0);
  });
  it('com a corda de comprimento fixo, α cresce e T cai conforme a árvore avança', () => {
    const Lr = ropeLength(-2 * DEG, 6);
    const pts = [-2, -1, 0, 4, 8].map(d => pullCalc(d * DEG, Lr, 300, null, RIGID));
    expect(pts.map(p => +(p.alpha / DEG).toFixed(1))).toEqual([6.0, 9.0, 11.2, 17.6, 22.4]);
    for (let i = 1; i < pts.length; i++) expect(pts[i].T).toBeLessThan(pts[i - 1].T);
  });
  it('corda de puxar inclinada (β) reduz o ganho por cos β', () => {
    const Lr = ropeLength(-2 * DEG, 6);
    const flat = pullCalc(-2 * DEG, Lr, 300, null, RIGID), tilt = pullCalc(-2 * DEG, Lr, 300, { y: 0.85, dx: 10 }, RIGID);
    expect(tilt.beta).toBeGreaterThan(0);
    expect(tilt.T / flat.T).toBeCloseTo(Math.cos(tilt.beta), 10);
  });
});

describe('vence a inclinação para trás?', () => {
  it('θ₀ = 2°, F = 300 N, α = 6°: tomba', () => {
    expect(pullMargin({ theta0: -2 * DEG, ...base })).toBeGreaterThan(0);
    expect(stopAngle({ theta0: -2 * DEG, ...base })).toBeNull();
  });
  it('θ₀ = 15°, F = 200 N: nem sai do lugar', () => {
    expect(stopAngle({ theta0: -15 * DEG, ...base, F: 200 }) / DEG).toBeCloseTo(-15, 6);
  });
  it('θ₀ = 15°, F = 600 N, α = 2°: arranca, mas α cresce e trava no caminho', () => {
    const p = { theta0: -15 * DEG, alphaDeg: 2, F: 600, K, EA: RIGID };
    const c = pullCalc(p.theta0, ropeLength(p.theta0, 2), 600, null, RIGID);
    expect(c.tau).toBeGreaterThan(backTorque(K, p.theta0));      // vence no início...
    expect(pullMargin(p)).toBeLessThan(0);                       // ...mas não até a vertical
    expect(stopAngle(p) / DEG).toBeCloseTo(-13.72, 1);
  });
  it('sem inclinação para trás nunca trava', () => {
    expect(stopAngle({ theta0: 0, ...base })).toBeNull();
  });
  it('θ₀ máximo vencido com F = 300 N e α = 6°', () => {
    expect(maxBackLean(base)).toBeCloseTo(6.7, 1);
  });
});

describe('resumo do painel', () => {
  it('modo didático (β = 0)', () => {
    const pv = pullPreview({ theta0: -2 * DEG, ...base });
    expect(pv.ok).toBe(true);
    expect(pv.gain).toBeCloseTo(4.78, 2);
    expect(pv.alphaV / DEG).toBeCloseTo(11.2, 1);
    expect(pv.tau / 1000).toBeCloseTo(10.1, 1);
    expect(pv.tauBack / 1000).toBeCloseTo(2.2, 1);
  });
  it('modo realista (mãos a 0,85 m, pessoa a 10 m)', () => {
    const pv = pullPreview({ theta0: -2 * DEG, ...base, hands: { y: 0.85, dx: 10 } });
    expect(pv.T / 1000).toBeCloseTo(1.37, 2);
    expect(pv.maxLean).toBeCloseTo(6.5, 1);
  });
});

describe('corda elástica (EA padrão)', () => {
  const el = { alphaDeg: 6, F: 300, K };
  it('com EA → ∞ recupera a corda ideal', () => {
    const Lr = ropeLength(-2 * DEG, 6);
    expect(pullCalc(-2 * DEG, Lr, 300, null, 1e12).T).toBeCloseTo(pullCalc(-2 * DEG, Lr, 300, null, RIGID).T, 3);
  });
  it('ao puxar, α passa de α₀ e o ganho cai bem abaixo de 1/(2·sen α₀)', () => {
    const c = pullCalc(-2 * DEG, ropeLength(-2 * DEG, 6), 300);
    expect(c.alpha / DEG).toBeCloseTo(8.85, 1);
    expect(c.T).toBeCloseTo(975, -1);
    // a geometria fecha: corda esticada × cos α = D
    expect(c.Lr * (1 + c.stretch) * Math.cos(c.alpha)).toBeCloseTo(c.D, 9);
  });
  it('α₀ = 2° não dá ganho ×14: a elasticidade limita a tração', () => {
    const c = pullCalc(-2 * DEG, ropeLength(-2 * DEG, 2), 300);
    expect(c.gain).toBeLessThan(5);
    expect(c.alpha / DEG).toBeGreaterThan(5);
  });
  it('sem força, sem tração', () => {
    expect(pullCalc(-2 * DEG, ropeLength(-2 * DEG, 6), 0).T).toBe(0);
  });
  it('é mais conservadora: θ₀ máximo menor que com a corda ideal', () => {
    expect(maxBackLean(el)).toBeLessThan(maxBackLean({ ...el, EA: RIGID }));
  });
});

describe('arranque (pico de T puxando aos poucos)', () => {
  it('força e tração em que o torque iguala o do peso', () => {
    const s = startPull({ theta0: -2 * DEG, alphaDeg: 6, K });
    const Lr = ropeLength(-2 * DEG, 6);
    expect(pullCalc(-2 * DEG, Lr, s.F).tau).toBeCloseTo(backTorque(K, -2 * DEG), 0);
    expect(s.F).toBeLessThan(300);
    expect(s.T).toBeLessThan(pullCalc(-2 * DEG, Lr, 300).T);   // pico real abaixo do T com a força toda
  });
  it('sem inclinação para trás não há limiar', () => {
    expect(startPull({ theta0: 0, alphaDeg: 6, K })).toBeNull();
  });
});
