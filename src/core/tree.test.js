import { describe, it, expect } from 'vitest';
import { SPECIES, treeFromField } from './tree.js';

/** |valor − ref| ≤ tol · ref (tolerância relativa). */
const near = (value, ref, tol = 0.03) => expect(Math.abs(value - ref)).toBeLessThanOrEqual(tol * ref);

describe('massa da árvore pelo DAP', () => {
  it('sem DAP informado: cada espécie fica perto dos valores fixos de antes (12 m)', () => {
    // Antes da árvore paramétrica as massas eram fixas no código; sem parâmetros na URL
    // o resultado tem de continuar o mesmo (até 3 %).
    const a = treeFromField('arvore', { H: 12 });
    expect(a.dap).toBe(SPECIES.arvore.dap);
    near(a.mTrunk, 650);                             // 644,6 kg
    near(a.mCrown, 280);                             // 277,2 kg
    near(a.hCrown, 9.5);                             // 9,48 m
    near(a.rBase, 0.38);
    near(a.rTop, 0.11);

    const g = treeFromField('geriva', { H: 12 });
    near(g.mTrunk, 420);                             // 432,6 kg
    expect(g.mCrown).toBe(230);
    expect(g.hCrown).toBeCloseTo(11.8, 9);
    near(g.rBase, 0.21);
    near(g.rTop, 0.17);
  });

  it('tronco: m = ρ · f · (π/4) · DAP² · H', () => {
    const t = treeFromField('arvore', { H: 15, dap: 0.5 });
    expect(t.mTrunk).toBeCloseTo(950 * 0.45 * Math.PI / 4 * 0.25 * 15, 9);
  });

  it('o tronco cresce com o quadrado do DAP e linearmente com a altura', () => {
    const base = treeFromField('arvore', { H: 12, dap: 0.3 }).mTrunk;
    expect(treeFromField('arvore', { H: 12, dap: 0.6 }).mTrunk).toBeCloseTo(4 * base, 6);
    expect(treeFromField('arvore', { H: 24, dap: 0.3 }).mTrunk).toBeCloseTo(2 * base, 6);
  });

  it('copa: proporcional ao tronco na folhosa, fixa na palmeira', () => {
    const a = treeFromField('arvore', { H: 18, dap: 0.55 });
    expect(a.mCrown / a.mTrunk).toBeCloseTo(0.43, 9);
    expect(a.hCrown).toBeCloseTo(0.79 * 18, 9);
    const g = treeFromField('geriva', { H: 9, dap: 0.25 });
    expect(g.mCrown).toBe(230);
    expect(g.hCrown).toBeCloseTo(8.8, 9);
  });

  it('massa total e CG coerentes com tronco e copa', () => {
    for (const key of Object.keys(SPECIES)) {
      for (const [H, dap] of [[6, 0.15], [12, null], [30, 1]]) {
        const t = treeFromField(key, { H, dap });
        expect(t.mass).toBeCloseTo(t.mTrunk + t.mCrown, 9);
        expect(t.cg * t.mass).toBeCloseTo(t.mTrunk * H / 2 + t.mCrown * t.hCrown, 6);
        // o CG fica entre o meio do tronco e o CG da copa, e abaixo do topo
        expect(t.cg).toBeGreaterThan(H / 2);
        expect(t.cg).toBeLessThan(t.hCrown);
        expect(t.hCrown).toBeLessThan(H);
      }
    }
  });

  it('raios do modelo 3D proporcionais ao DAP, base mais larga que o topo', () => {
    for (const key of Object.keys(SPECIES)) {
      const p = treeFromField(key, { H: 12, dap: 0.2 }), q = treeFromField(key, { H: 12, dap: 0.4 });
      expect(q.rBase).toBeCloseTo(2 * p.rBase, 9);
      expect(q.rTop).toBeCloseTo(2 * p.rTop, 9);
      expect(p.rBase).toBeGreaterThan(p.rTop);
    }
  });
});
