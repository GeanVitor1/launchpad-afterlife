import { describe, expect, it } from 'vitest';
import {
  reserveState, tx24Of, sampleRetention, binSummary, recentTradeAssociation, tradeRecency, latestPerHour, stability, driftComparison,
  type ProObservation, type RetentionBin,
} from './retention';
import { proportion } from './metrics';

const base: ProObservation = {
  observedAt: '2026-12-08T17:00:00Z', poolByAddress: true, baseTokenMatches: true, dex: 'pump-fun', poolCreatedAt: '2026-12-01T00:00:00Z',
  reserveUsd: { kind: 'value', value: '12.5' }, tx24: { kind: 'value', value: { buys: 1, sells: 2 } }, launchpadCompleted: { kind: 'value', value: false },
  inMegafilter: true, lastTrade: { status: 'found', at: '2026-12-08T10:00:00Z', atIsLowerBound: false, windowFrom: '2026-12-01T00:00:00Z', windowTo: '2026-12-08T17:00:00Z' },
  tokenLookup: null,
};
const o = (p: Partial<ProObservation>): ProObservation => ({ ...base, ...p });
const lt = (p: Partial<ProObservation['lastTrade']>): ProObservation['lastTrade'] => ({ ...base.lastTrade, ...p });
const bin = (p: Partial<RetentionBin>): RetentionBin => ({
  cohort: 7, mode: 'spread', method: 'legacy', queriedAt: '2026-12-08T17:00:00Z', hourStart: 'h', ageHoursAtQuery: [175, 176],
  onchainCreations: 100, megafilterPools: 10, megafilterPoolsInExactHour: 10, pages: 1, error: null, duplicatesAcrossPages: null, capped: null, ...p,
});

describe('reserve state never turns missing data into zero', () => {
  it('distinguishes value, explicit zero, null, absent, not returned, not collected', () => {
    expect(reserveState(base)).toBe('value');
    expect(reserveState(o({ reserveUsd: { kind: 'value', value: '0.0' } }))).toBe('zero');
    expect(reserveState(o({ reserveUsd: { kind: 'null' } }))).toBe('null');
    expect(reserveState(o({ reserveUsd: { kind: 'absent' } }))).toBe('absent');
    expect(reserveState(o({ poolByAddress: false }))).toBe('not_returned');
    expect(reserveState(null)).toBe('not_collected');
  });
  it('tx24 is null when the field, or either half of it, is missing — never completed with 0', () => {
    expect(tx24Of(base)).toBe(3);
    expect(tx24Of(o({ tx24: { kind: 'null' } }))).toBeNull();
    expect(tx24Of(o({ tx24: { kind: 'absent' } }))).toBeNull();
    expect(tx24Of(o({ tx24: { kind: 'value', value: {} } }))).toBeNull();
    expect(tx24Of(o({ tx24: { kind: 'value', value: { buys: 4 } } }))).toBeNull();
    expect(tx24Of(o({ poolByAddress: false }))).toBeNull();
  });
});

describe('sample retention', () => {
  it('keeps unqueried draws out of the denominator, reports them, and uses Wilson intervals', () => {
    const r = sampleRetention(7, [base, o({ inMegafilter: false }), o({ inMegafilter: false, poolByAddress: true }), o({ inMegafilter: null }), null]);
    expect(r.n).toBe(3);
    expect(r.megafilter.k).toBe(1);
    expect(r.byAddress.k).toBe(3);
    expect(r.notQueried).toBe(2);
    // valores de referência do intervalo de Wilson (95%): 12/100 → 7,0–19,8%; 0/100 → 0–3,7%; 95/99 → 90,1–98,4%
    const w = proportion(12, 100);
    expect(w.lo).toBeCloseTo(0.0700, 3); expect(w.hi).toBeCloseTo(0.1981, 3);
    expect(proportion(0, 100).hi).toBeCloseTo(0.0370, 3);
    const y = proportion(95, 99);
    expect(y.lo).toBeCloseTo(0.9010, 3); expect(y.hi).toBeCloseTo(0.9842, 3);
  });
});

describe('hour bins', () => {
  it('aggregates hour-aligned counts using only pools created in the exact hour, skipping failed bins', () => {
    const s = binSummary([
      bin({ hourStart: 'a', megafilterPools: 11, megafilterPoolsInExactHour: 10 }),
      bin({ hourStart: 'b', onchainCreations: 300, megafilterPools: 30, megafilterPoolsInExactHour: 30, ageHoursAtQuery: [180, 181] }),
      bin({ hourStart: 'c', onchainCreations: 300, megafilterPools: 0, megafilterPoolsInExactHour: 0, error: 500 }),
    ]);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ onchain: 400, megafilter: 40, ageRange: [175, 181], methods: ['legacy'] });
    expect(s[0].ratio).toBeCloseTo(0.1);
  });
  it('filters by mode and keeps one measurement per absolute hour', () => {
    const s = binSummary([bin({ hourStart: 'a', mode: 'edge', megafilterPoolsInExactHour: 99 }), bin({ hourStart: 'a' }), bin({ hourStart: 'a', queriedAt: '2026-12-08T18:00:00Z', megafilterPoolsInExactHour: 8 })]);
    expect(s[0]).toMatchObject({ bins: 1, megafilter: 8 });
  });
  it('prefers the fixed-reference method over a later legacy query of the same hour', () => {
    const l = latestPerHour([bin({ method: 'fixed-ref', megafilterPoolsInExactHour: 12 }), bin({ queriedAt: '2026-12-08T19:00:00Z', megafilterPoolsInExactHour: 9 })]);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ method: 'fixed-ref', megafilterPoolsInExactHour: 12 });
  });
  it('compares repeated queries only within the same method', () => {
    const bins = [bin({ megafilterPoolsInExactHour: 10 }), bin({ queriedAt: '2026-12-08T19:00:00Z', megafilterPoolsInExactHour: 8 }), bin({ method: 'fixed-ref', megafilterPoolsInExactHour: 30 })];
    expect(stability(bins)).toHaveLength(1);
    expect(stability(bins)[0]).toMatchObject({ first: { pools: 10 }, last: { pools: 8 }, minutesApart: 120 });
    expect(stability(bins, 'fixed-ref')).toHaveLength(0);
  });
  it('pairs legacy and fixed-reference counts of the same hour taken minutes apart', () => {
    const d = driftComparison([
      bin({ megafilterPools: 1507, megafilterPoolsInExactHour: 1499, duplicatesAcrossPages: 6 }),
      bin({ method: 'fixed-ref', queriedAt: '2026-12-08T17:02:00Z', megafilterPools: 1593, megafilterPoolsInExactHour: 1508, duplicatesAcrossPages: 0 }),
      bin({ method: 'fixed-ref', hourStart: 'other', queriedAt: '2026-12-08T17:03:00Z' }),
    ]);
    expect(d).toEqual([{ cohort: 7, hourStart: 'h', onchain: 100, legacy: 1499, fixed: 1508, legacyOutsideHour: 8, legacyDupes: 6, fixedDupes: 0 }]);
  });
});

describe('trade recency and association', () => {
  const created = '2026-11-25T00:00:00Z';
  it('a trade inside the window is recent; an exact older last trade over a covering window is not', () => {
    expect(tradeRecency(base, created)).toBe('recent');
    expect(tradeRecency(o({ lastTrade: lt({ at: '2026-11-28T00:00:00Z', windowFrom: '2026-11-25T00:00:00Z' }) }), created)).toBe('not_recent');
  });
  it('a lower-bound last trade older than the window is unknown, not "no recent trade"', () => {
    expect(tradeRecency(o({ lastTrade: lt({ at: '2026-11-28T00:00:00Z', atIsLowerBound: true, windowFrom: '2026-11-25T00:00:00Z' }) }), created)).toBe('unknown');
    // um limite inferior já dentro da janela basta para "recente"
    expect(tradeRecency(o({ lastTrade: lt({ at: '2026-12-08T09:00:00Z', atIsLowerBound: true }) }), created)).toBe('recent');
  });
  it('"no trade" needs a window that starts before the 7 days (or the launch) and reaches the present', () => {
    const none = (from: string, to = '2026-12-08T17:00:00Z') => o({ lastTrade: lt({ status: 'none_in_window', at: null, windowFrom: from, windowTo: to }) });
    expect(tradeRecency(none('2026-11-08T17:00:00Z'), '2026-11-07T00:00:00Z')).toBe('not_recent');
    expect(tradeRecency(none('2026-12-05T00:00:00Z'), '2026-11-07T00:00:00Z')).toBe('unknown'); // janela curta demais
    expect(tradeRecency(none('2026-12-07T10:00:00Z'), '2026-12-07T10:00:00Z')).toBe('not_recent'); // janela desde o lançamento
    expect(tradeRecency(none('2026-11-08T17:00:00Z', '2026-12-06T00:00:00Z'), '2026-11-07T00:00:00Z')).toBe('unknown'); // não chega ao presente
    expect(tradeRecency(o({ lastTrade: lt({ status: 'error', at: null, windowFrom: null, windowTo: null }) }), created)).toBe('unknown');
  });
  it('reports the 2×2 per cohort with the age-only baseline', () => {
    const a = recentTradeAssociation([
      { cohort: 1, createdAt: '2026-12-07T00:00:00Z', obs: base },                                                    // jovem, no índice, trade recente
      { cohort: 1, createdAt: '2026-12-07T00:00:00Z', obs: o({ inMegafilter: false }) },                              // jovem, fora, trade recente
      { cohort: 7, createdAt: '2026-11-30T00:00:00Z', obs: o({ inMegafilter: false, lastTrade: lt({ status: 'none_in_window', at: null, windowFrom: '2026-11-30T00:00:00Z' }) }) },
      { cohort: 7, createdAt: '2026-11-30T00:00:00Z', obs: o({ inMegafilter: null }) },                               // não consultado
      { cohort: 7, createdAt: '2026-11-30T00:00:00Z', obs: null },
    ]);
    expect(a).toMatchObject({ both: 1, tradeOnly: 1, neither: 1, mfOnly: 0, unknown: 2, n: 3, ageRuleAgree: 2 });
    expect(a.agreement).toBeCloseTo(2 / 3);
    expect(a.byCohort).toEqual([
      expect.objectContaining({ cohort: 1, both: 1, tradeOnly: 1, n: 2, ageRuleAgree: 1 }),
      expect.objectContaining({ cohort: 7, neither: 1, unknown: 2, n: 1, ageRuleAgree: 1 }),
    ]);
  });
});
