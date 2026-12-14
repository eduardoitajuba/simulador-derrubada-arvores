import { describe, it, expect } from 'vitest';
import { parseSite, siteQuery, pullStakeDist, tieText, guideLoadFactor, siteWarnings } from './site.js';
import { treeFromField } from './tree.js';

describe('locação', () => {
  it('sem parâmetros: a geometria de sempre (12 m, 8 m, estaca a 8 m e a 16 m)', () => {
    const s = parseSite('');
    expect(s).toEqual({ H: 12, tie: 8, guide: 8, dap: null });
    expect(pullStakeDist(s)).toBe(16);
    expect(tieText(s)).toBe('2/3 H');
  });
  it('só H: amarração a 2/3 H e estaca guia na mesma distância', () => {
    const s = parseSite('?H=18');
    expect(s.tie).toBeCloseTo(12, 9); expect(s.guide).toBeCloseTo(12, 9);
    expect(pullStakeDist(s)).toBeCloseTo(24, 9);
  });
  it('limita valores fora da faixa e aceita vírgula decimal', () => {
    const s = parseSite('?H=50&tie=1&guia=0,5&dap=300');
    expect(s.H).toBe(30); expect(s.tie).toBe(12); expect(s.guide).toBe(3); expect(s.dap).toBe(1);
    expect(parseSite('?H=10,5').H).toBe(10.5);
  });
  it('amarração baixa: a estaca de tração continua além da copa', () => {
    expect(pullStakeDist({ H: 20, tie: 8 })).toBe(24);
  });
  it('ida e volta pela URL, mantendo a espécie', () => {
    const q = siteQuery({ H: 15, tie: 9.5, guide: 10, dap: 0.45 }, '?especie=geriva');
    expect(q).toContain('especie=geriva');
    expect(parseSite(q)).toEqual({ H: 15, tie: 9.5, guide: 10, dap: 0.45 });
  });
});

describe('massa pelo DAP', () => {
  it('folhosa padrão (DAP 40 cm, 12 m) ≈ a árvore de antes: 650 kg de tronco, 280 de copa', () => {
    const t = treeFromField('arvore', { H: 12 });
    expect(t.mTrunk).toBeGreaterThan(620); expect(t.mTrunk).toBeLessThan(680);
    expect(t.mCrown).toBeGreaterThan(260); expect(t.mCrown).toBeLessThan(300);
    expect(t.rBase).toBeCloseTo(0.38, 2); expect(t.rTop).toBeCloseTo(0.11, 2);
  });
  it('gerivá padrão ≈ 420 kg de estipe e 230 de copa, raio 0,21 m', () => {
    const t = treeFromField('geriva', { H: 12 });
    expect(t.mTrunk).toBeGreaterThan(400); expect(t.mTrunk).toBeLessThan(450);
    expect(t.mCrown).toBe(230); expect(t.rBase).toBeCloseTo(0.21, 2);
  });
  it('massa do tronco cresce com DAP² · H', () => {
    const a = treeFromField('arvore', { H: 12, dap: 0.4 }), b = treeFromField('arvore', { H: 24, dap: 0.8 });
    expect(b.mTrunk / a.mTrunk).toBeCloseTo(8, 6);
  });
});

describe('avisos da locação (estaca guia)', () => {
  it('fator de carga: 1 com a estaca a d = r, cresce perto da base e tende a 1/√2 longe', () => {
    expect(guideLoadFactor({ tie: 8, guide: 8 })).toBeCloseTo(1, 9);
    expect(guideLoadFactor({ tie: 8, guide: 2 })).toBeCloseTo(2.92, 2);
    expect(guideLoadFactor({ tie: 8, guide: 16 })).toBeCloseTo(0.79, 2);
    expect(guideLoadFactor({ tie: 8, guide: 1e6 })).toBeCloseTo(Math.SQRT1_2, 6);
  });
  it('locação padrão: nenhum aviso', () => {
    expect(siteWarnings(parseSite(''))).toEqual([]);
    expect(siteWarnings(parseSite('?H=20'))).toEqual([]);
  });
  it('estaca a menos de meia amarração: atenção, com o fator da tração', () => {
    const w = siteWarnings({ tie: 8, guide: 3 });
    expect(w).toHaveLength(1);
    expect(w[0].level).toBe('atencao');
    expect(w[0].text).toContain('2,0×');
    expect(siteWarnings({ tie: 8, guide: 4 })).toEqual([]);      // no limite (d = 0,5 r) não avisa
  });
  it('estaca a mais de 1,5 amarração: só informação, nunca atenção', () => {
    const w = siteWarnings({ tie: 8, guide: 16 });
    expect(w).toHaveLength(1);
    expect(w[0].level).toBe('info');
    expect(w[0].text).toContain('17,9 m');                        // comprimento da corda
    expect(siteWarnings({ tie: 8, guide: 12 })).toEqual([]);
  });
});
