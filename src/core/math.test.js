import { describe, it, expect } from 'vitest';
import { fmt, smooth, sstep, clamp01, mulberry32 } from './math.js';

describe('math', () => {
  it('fmt usa vírgula decimal', () => { expect(fmt(11.3137, 3)).toBe('11,314'); expect(fmt(2)).toBe('2,00'); });
  it('smooth e sstep', () => {
    expect([smooth(-1), smooth(0.5), smooth(2)]).toEqual([0, 0.5, 1]);
    expect(sstep(8, 15, 11.5)).toBeCloseTo(0.5, 10);
    expect(clamp01(1.5)).toBe(1);
  });
  it('mulberry32 é determinístico', () => {
    const a = mulberry32(20261212), b = mulberry32(20261212);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
});
