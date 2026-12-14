import { describe, it, expect } from 'vitest';
import { DEG, H } from './constants.js';
import { wedgeArm, wedgeLift, wedgeRamp, wedgeForce, WEDGE_TIME } from './wedge.js';
import { treeMass, simulateFall } from './hinge.js';

const TREE = treeMass({ H, mTrunk: 650, mCrown: 280, hCrown: 9.5 }), KI = TREE.K * TREE.I;
const d = wedgeArm(0.38);
const withWedge = (lean, e) => {
  const th0 = -lean * DEG, lift = wedgeLift(e, d);
  return simulateFall({ K: TREE.K, I: TREE.I, theta0: th0, thetaMinAt: t => th0 + lift * wedgeRamp(t, 0) });
};

describe('cunha', () => {
  it('Δθ = atan(e/d): 3 cm a 0,27 m dão ≈ 6,4°', () => {
    expect(d).toBeCloseTo(0.266, 3);
    expect(wedgeLift(0.03, d) / DEG).toBeCloseTo(6.4, 1);
  });
  it('força para segurar a árvore cai com a ajuda da tração e zera na vertical', () => {
    const f = wedgeForce(KI, -2 * DEG, d);
    expect(f / 1000).toBeCloseTo(KI * Math.sin(2 * DEG) / d / 1000, 6);
    expect(wedgeForce(KI, -2 * DEG, d, KI * Math.sin(2 * DEG))).toBe(0);
    expect(wedgeForce(KI, 1 * DEG, d)).toBe(0);
  });
  it('rampa das marretadas', () => { expect(wedgeRamp(0, 0)).toBe(0); expect(wedgeRamp(WEDGE_TIME, 0)).toBe(1); });
  it('θ₀ = 2° e cunha de 3 cm: passa da vertical e tomba, sem tração', () => {
    expect(withWedge(2, 0.03).stuck).toBe(false);
  });
  it('θ₀ = 10° e cunha de 3 cm: levanta só até ≈ −3,6° e fica apoiada', () => {
    const sim = withWedge(10, 0.03);
    expect(sim.stuck).toBe(true);
    expect(sim.theta.at(-1) / DEG).toBeCloseTo(-10 + wedgeLift(0.03, d) / DEG, 1);
  });
});
