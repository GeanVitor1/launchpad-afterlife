import { describe, expect, it } from 'vitest';
import fixture from '../../data/fixtures/pumpfun-sell-events.json';
import { quoteSell, sellFees, sellGross } from './curve';

// Eventos REAIS de venda (TradeEvent) coletados on-chain. O evento traz o estado DEPOIS da venda;
// reconstruímos o estado ANTES (vToken − tokens vendidos, vQuote + bruto) e verificamos que a fórmula reproduz o bruto e as taxas.
const all = (fixture as any).events as any[];
// Eventos com fee_basis_points = 0 usam outra variante (log "GetFeesWithQuoteMint": taxa cobrada no mint de quote, fora do evento).
// Essa variante NÃO está validada; o simulador só cobre curvas cotadas em SOL do formato validado abaixo.
const events = all.filter((e) => e.feeBps !== '0');
const excluded = all.filter((e) => e.feeBps === '0');

describe('bonding curve do pump.fun reproduz vendas reais on-chain', () => {
  it('há eventos suficientes e a exclusão é declarada', () => { expect(events.length).toBeGreaterThanOrEqual(10); expect(events.length + excluded.length).toBe(all.length); });
  for (const e of events) {
    it(`venda ${e.signature.slice(0, 10)}…`, () => {
      const tok = BigInt(e.tok), gross = BigInt(e.sol);
      const pre = { virtualToken: BigInt(e.vTokPost) - tok, virtualQuote: BigInt(e.vSolPost) + gross,
        realToken: BigInt(e.rTokPost) - tok, realQuote: BigInt(e.rSolPost) + gross };
      // bruto exato (tolerância de 1 lamport por arredondamento)
      const g = sellGross(pre, tok);
      expect(Number(g - gross)).toBeGreaterThanOrEqual(-1);
      expect(Number(g - gross)).toBeLessThanOrEqual(1);
      // taxas: bps do próprio evento
      const f = sellFees(gross, { protocolBps: BigInt(e.feeBps), creatorBps: BigInt(e.creatorFeeBps) });
      expect(Number(f.protocol - BigInt(e.fee))).toBeLessThanOrEqual(1);
      expect(Number(f.protocol - BigInt(e.fee))).toBeGreaterThanOrEqual(-1);
      expect(Number(f.creator - BigInt(e.creatorFee))).toBeLessThanOrEqual(1);
      expect(Number(f.creator - BigInt(e.creatorFee))).toBeGreaterThanOrEqual(-1);
    });
  }
  it('vender todo o circulante devolve exatamente o quote real (curva sem entrada externa)', () => {
    const c = { virtualToken: 1_073_000_000_000_000n - 100_000_000_000_000n, virtualQuote: 0n, realToken: 693_100_000_000_000n, realQuote: 0n };
    // estado consistente: k = 30 SOL × 1,073e15; após vender 100e12 tokens da curva
    const k = 30_000_000_000n * 1_073_000_000_000_000n;
    c.virtualQuote = k / c.virtualToken; c.realQuote = c.virtualQuote - 30_000_000_000n;
    const q = quoteSell(c, 100_000_000_000_000n);
    expect(Number(c.realQuote - q.gross)).toBeLessThanOrEqual(2);
    expect(q.priceImpact).toBeGreaterThan(0);
  });
});

describe('priceImpact definition', () => {
  it('equals 1 - avg/marginal = tokenIn/(vToken+tokenIn) on x*y=k, before fees', () => {
    const c = { virtualToken: 1_000_000_000_000_000n, virtualQuote: 30_000_000_000n, realToken: 793_100_000_000_000n, realQuote: 30_000_000_000n };
    const t = 100_000_000_000_000n;
    const q = quoteSell(c, t);
    expect(q.priceImpact).toBeCloseTo(Number(t) / Number(c.virtualToken + t), 9);
    // preço final vs inicial é maior que o impacto médio: (vT/(vT+t))² = 1 - final/inicial
    const finalOverInitial = (Number(c.virtualToken) / Number(c.virtualToken + t)) ** 2;
    expect(1 - finalOverInitial).toBeGreaterThan(q.priceImpact);
  });
});

const PRIVATE_SNAPSHOT = import.meta.glob<{ default: unknown }>('../data/snapshot.json');
describe.skipIf(Object.keys(PRIVATE_SNAPSHOT).length === 0)('simulator on snapshot curves (private repository only)', () => {
  it('selling 100% of circulating supply returns about the real quote reserve (constant product closes)', async () => {
    const { simEligibility, quoteSellShare } = await import('./curve');
    const snap = (await Object.values(PRIVATE_SNAPSHOT)[0]()).default as any;
    const curves = snap.cohorts.flatMap((c: any) => c.tokens).map((t: any) => t.curve);
    let n = 0;
    for (const c of curves) {
      const e = simEligibility(c);
      if (!e.ok) continue;
      n++;
      const q = quoteSellShare(e.state, 10_000n);
      expect(q.gross <= e.state.realQuote).toBe(true);
      // a curva guarda poeira de arredondamento das compras (dezenas de lamports)
      expect(Number(e.state.realQuote - q.gross)).toBeLessThanOrEqual(1_000); // ≤ 0,000001 SOL de poeira
      const half = quoteSellShare(e.state, 5_000n);
      expect(half.priceImpact).toBeGreaterThanOrEqual(0);
    }
    expect(n).toBeGreaterThan(90);
  });
});

// V115 — amostra ALEATÓRIA independente da primeira: 40 slots sorteados em 7 dias (poc/collect-sells.mjs, seed 115).
import random from '../../data/fixtures/pumpfun-sells-random-v115.json';
describe('random-slot sells (V115)', () => {
  const rows = (random as any).rows as any[];
  const std = rows.filter((r) => r.standard && r.feeBps === '95' && r.creatorFeeBps === '30');
  it('has enough standard-curve sells from distinct curves and slots', () => {
    expect(std.length).toBeGreaterThanOrEqual(40);
    expect(new Set(std.map((r) => r.mint)).size).toBeGreaterThanOrEqual(30);
    expect(new Set(std.map((r) => r.slot)).size).toBeGreaterThanOrEqual(15);
  });
  it('gross recomputed from the pre-trade state matches every standard sell exactly; both fees too', () => {
    for (const r of std) {
      const tok = BigInt(r.tok), gross = BigInt(r.eventGross);
      const pre = { virtualToken: BigInt(r.vTokPost) - tok, virtualQuote: BigInt(r.vSolPost) + gross, realToken: BigInt(r.rTokPost) - tok, realQuote: BigInt(r.rSolPost) + gross };
      expect(sellGross(pre, tok)).toBe(gross);
      const fees = sellFees(gross);
      expect(fees.protocol).toBe(BigInt(r.eventFee));
      expect(fees.creator).toBe(BigInt(r.eventCreatorFee));
    }
  });
  it('lamports leaving the curve account equal gross, or net + half the protocol fee (the rest accrues in the curve)', () => {
    for (const r of std) {
      const g = BigInt(r.eventGross), f = BigInt(r.eventFee), net = g - f - BigInt(r.eventCreatorFee), out = -BigInt(r.curveDelta);
      expect([g, net + f / 2n, net + (f + 1n) / 2n]).toContain(out);
    }
  });
  it('declares the variants the simulator does not cover', () => {
    const nonStd = rows.filter((r) => !(r.standard && r.feeBps === '95' && r.creatorFeeBps === '30'));
    expect(nonStd.length).toBeGreaterThan(0); // fee = 0, creator fee 0/35/100 bps, non-standard virtual reserves
  });
});
