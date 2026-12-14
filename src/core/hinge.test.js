import { describe, it, expect } from 'vitest';
import { DEG, H } from './constants.js';
import { treeMass, simulateFall, sampleFall, timeForTheta, pullRamp, hingeSubstep } from './hinge.js';
import { pullCalc, ropeLength, startPull } from './pull.js';

const TREE = treeMass({ H, mTrunk: 650, mCrown: 280, hCrown: 9.5 });
const fall = ({ lean, F = 300, alphaDeg = 6, on = true }) => {
  const theta0 = -lean * DEG, Lr = ropeLength(theta0, alphaDeg);
  return simulateFall({ K: TREE.K, I: TREE.I, theta0,
    tauExt: on ? (th, t) => pullCalc(th, Lr, F * pullRamp(t, 0, th)).tau : () => 0,
    kick: !on && lean === 0 ? { theta: 0.25 * DEG, omega: 0.9 * DEG } : null });
};

describe('massa da árvore', () => {
  it('I e K da árvore de referência', () => {
    expect(TREE.I).toBeCloseTo(650 * 144 / 3 + 280 * 9.5 ** 2, 6);
    expect(TREE.K * TREE.I).toBeCloseTo(9.81 * (650 * 6 + 280 * 9.5), 6);
  });
});

describe('subpasso', () => {
  it('não recua além de θ₀ (corte de abate apoiado)', () => {
    const s = { theta: -2 * DEG, omega: 0 };
    hingeSubstep(s, 0.01, { K: TREE.K, thetaMin: -2 * DEG });
    expect(s.theta).toBe(-2 * DEG); expect(s.omega).toBe(0);
  });
});

describe('queda simulada', () => {
  it('sem tração nem inclinação: o estalo inicia a queda e ela chega ao solo', () => {
    const sim = fall({ lean: 0, on: false });
    expect(sim.stuck).toBe(false);
    expect(sim.tImpact).toBeGreaterThan(2); expect(sim.tImpact).toBeLessThan(8);
  });
  it('θ₀ = 2° sem tração: fica apoiada para trás', () => {
    const sim = fall({ lean: 2, on: false });
    expect(sim.stuck).toBe(true); expect(sim.thetaMax).toBeCloseTo(-2 * DEG, 9);
  });
  it('θ₀ = 2°, F = 300 N: tomba, e T máximo fica perto do de arranque, não do de força toda', () => {
    const sim = fall({ lean: 2 });
    expect(sim.stuck).toBe(false);
    const Lr = ropeLength(-2 * DEG, 6);
    let Tmax = 0;
    sim.t.forEach((t, i) => { const k = pullRamp(t, 0, sim.theta[i]); if (k > 0.02) Tmax = Math.max(Tmax, pullCalc(sim.theta[i], Lr, 300 * k).T); });
    const full = pullCalc(-2 * DEG, Lr, 300).T, start = startPull({ theta0: -2 * DEG, alphaDeg: 6, K: TREE.K * TREE.I }).T;
    expect(Tmax).toBeLessThan(full);
    expect(Tmax).toBeGreaterThan(start);
  });
  it('θ₀ = 15°, F = 200 N: trava em −15°', () => {
    const sim = fall({ lean: 15, F: 200 });
    expect(sim.stuck).toBe(true);
    expect(sim.thetaMax / DEG).toBeLessThan(-14.5);
  });
  it('amostragem e inversa', () => {
    const sim = fall({ lean: 2 });
    const t30 = timeForTheta(sim, 30 * DEG);
    expect(sampleFall(sim, t30).theta / DEG).toBeCloseTo(30, 0);
    expect(sampleFall(sim, 1e3).theta).toBeCloseTo(Math.PI / 2, 9);
  });
});
