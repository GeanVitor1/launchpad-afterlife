import { describe, expect, it } from 'vitest';
import { classify, proportion, summarize, verifiedLiquidity, wilson, type Token } from './metrics';
import { validateSnapshot, type Snapshot } from './schema';

// O snapshot da coleta de 08/12 contém valores da API por token: existe só no repositório privado. Na exportação pública
// estes testes são PULADOS (e aparecem como pulados), nunca trocados por dados sintéticos.
const PRIVATE = import.meta.glob<{ default: unknown }>('../data/snapshot.json', { eager: true });
const privateSnapshot = Object.values(PRIVATE)[0]?.default as Snapshot | undefined;
const snap = privateSnapshot ? validateSnapshot(privateSnapshot) : null;
const cohort = (d: number) => snap!.cohorts.find((c) => c.meta.ageDays === d)!;

describe('Wilson', () => {
  it('0 de 100 não é certeza: limite superior ≈ 3,7%', () => {
    const [lo, hi] = wilson(0, 100);
    expect(lo).toBe(0);
    expect(hi).toBeCloseTo(0.037, 3);
  });
  it('valor de referência 15/100', () => {
    const [lo, hi] = wilson(15, 100);
    expect(lo).toBeCloseTo(0.0931, 3);
    expect(hi).toBeCloseTo(0.2328, 3);
  });
  it('n = 0 não vira 0%', () => {
    expect(Number.isNaN(proportion(0, 0).p)).toBe(true);
  });
});

describe('classificação (casos sintéticos de regra, não dados)', () => {
  const base: Token = { mint: 'm', cohort: 1, createdAt: '', signature: 's', bondingCurve: 'c', curveExists: true, graduated: false,
    indexStatus: 'indexed', pools: [{ address: 'c', dex: 'pump-fun', reserveUsd: 2800, tx24: 0, isOwnCurve: true }],
    curveRealQuoteUsd: 0, observedAt: '' };
  it('curva com reserva exibida alta e quote real 0 → sem liquidez', () => expect(classify(base)).toBe('no_liquidity'));
  it('quote real desconhecido → inválido (ausência não vira zero)', () =>
    expect(classify({ ...base, curveRealQuoteUsd: null })).toBe('invalid'));
  it('graduado usa o pool AMM', () => {
    const t = { ...base, graduated: true, pools: [...base.pools, { address: 'a', dex: 'pumpswap', reserveUsd: 1500, tx24: 3, isOwnCurve: false }] };
    expect(verifiedLiquidity(t)).toBe(1500);
    expect(classify(t)).toBe('zombie');
    expect(classify(t, { minLiquidityUsd: 1000, minTrades24h: 1 })).toBe('alive');
  });
  it('consulta falha ≠ não indexado', () => {
    expect(classify({ ...base, indexStatus: 'query_failed', pools: [] })).toBe('invalid');
    expect(classify({ ...base, indexStatus: 'not_found', pools: [] })).toBe('not_indexed');
  });
});

// Reproduz os números publicados em RESULTADOS-CENSUS-20261208.md (gerados por poc/stats.mjs) a partir do snapshot.
describe.skipIf(!snap)('snapshot reproduz o census (só no repositório privado)', () => {
  const expected = {
    1: { n: 99, alive: 0, zombie: 1, none: 96, ni: 2, grad: 1, idx: 97, disp: 57, real: 1, pop: 40582 },
    7: { n: 100, alive: 0, zombie: 3, none: 89, ni: 8, grad: 5, idx: 92, disp: 70, real: 3, pop: 43117 },
    30: { n: 100, alive: 0, zombie: 0, none: 85, ni: 15, grad: 1, idx: 85, disp: 63, real: 0, pop: 39686 },
  } as const;
  for (const [d, e] of Object.entries(expected)) {
    it(`coorte ${d} d`, () => {
      const c = cohort(Number(d));
      const s = summarize(c.meta, c.tokens);
      expect(s.valid).toBe(e.n);
      expect(s.categories.alive.k).toBe(e.alive);
      expect(s.categories.zombie.k).toBe(e.zombie);
      expect(s.categories.no_liquidity.k).toBe(e.none);
      expect(s.categories.not_indexed.k).toBe(e.ni);
      expect(s.graduated.k).toBe(e.grad);
      expect(s.indexed.k).toBe(e.idx);
      expect(s.displayedAtLeast.k).toBe(e.disp);
      expect(s.verifiedAtLeast.k).toBe(e.real);
      expect(c.meta.populationN).toBe(e.pop);
    });
  }
  it('a linha inválida da coorte de 1 d é mint não identificado', () => {
    const bad = cohort(1).tokens.filter((t) => classify(t) === 'invalid');
    expect(bad.map((t) => t.indexStatus)).toEqual(['mint_unidentified']);
  });
  it('6 de 7 graduados com pool de destino', () => {
    const grads = snap!.cohorts.flatMap((c) => c.tokens).filter((t) => t.graduated);
    expect(grads.length).toBe(7);
    expect(grads.filter((t) => t.pools.some((p) => !p.isOwnCurve)).length).toBe(6);
  });
});
