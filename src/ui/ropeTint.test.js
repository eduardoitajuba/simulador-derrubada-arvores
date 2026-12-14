import { describe, it, expect } from 'vitest';
import { ropeLoadTint, LOAD_COLORS } from './ropeTint.js';
import { ROPES, FS_GOOD, FS_MIN } from '../core/ropes.js';

describe('cor da carga nas cordas', () => {
  const r = ROPES[12];
  it('sem carga: sem cor', () => {
    expect(ropeLoadTint(0, r)).toEqual({ status: 'sem-carga', color: null, k: 0 });
  });
  it('mesmas faixas do painel de segurança', () => {
    expect(ropeLoadTint(r.MBS / 20, r).color).toBe(LOAD_COLORS.ok);
    expect(ropeLoadTint(r.MBS / ((FS_GOOD + FS_MIN) / 2), r).color).toBe(LOAD_COLORS.atencao);
    expect(ropeLoadTint(r.MBS / 3, r).color).toBe(LOAD_COLORS.perigo);
  });
  it('intensidade cresce com a carga e satura em ruptura ÷ FS_GOOD', () => {
    expect(ropeLoadTint(r.MBS / 40, r).k).toBeCloseTo(0.25, 12);
    expect(ropeLoadTint(r.MBS / 20, r).k).toBeCloseTo(0.5, 12);
    expect(ropeLoadTint(r.MBS / FS_GOOD, r).k).toBe(1);
    expect(ropeLoadTint(r.MBS, r).k).toBe(1);
  });
});
