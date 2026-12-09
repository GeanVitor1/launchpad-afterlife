// Testes da arquitetura ao vivo (V118). Toda a rede é SIMULADA: os valores abaixo são SINTÉTICOS, existem só neste arquivo
// e não representam nenhum token real. Nenhuma chamada sai da máquina.
import { describe, expect, it } from 'vitest';
import { createLive, configFromEnv, allowedSoFar, type LiveConfig } from './live';
import { Budget, decodeCurve } from './sources';
import { reconcileTokens } from '../src/lib/reconcile';
import type { ChainSample } from './types';

const KEY = 'SYNTHETIC-TEST-KEY-123';
const SAMPLE: ChainSample = {
  version: 1, description: 'synthetic', drawnAt: '2026-12-08',
  cohorts: [{
    meta: { ageDays: 1, windowStart: '2026-12-06T00:00:00.000Z', windowEnd: '2026-12-07T00:00:00.000Z', populationN: 10, failedTx: 0, drawn: 4, seed: 1,
      observedAt: '2026-12-08T00:00:00.000Z', source: 'synthetic' },
    rows: [
      { signature: 'sigA', createdAt: '2026-12-06T10:00:00.000Z', mint: 'MintA', bondingCurve: 'CurveA' },   // indexado
      { signature: 'sigB', createdAt: '2026-12-06T11:00:00.000Z', mint: 'MintB', bondingCurve: 'CurveB' },   // lista vazia
      { signature: 'sigC', createdAt: '2026-12-06T12:00:00.000Z', mint: 'MintC', bondingCurve: 'CurveC' },   // reserva null
      { signature: 'sigD', createdAt: '2026-12-06T13:00:00.000Z', mint: null, bondingCurve: null },          // mint não identificado
    ],
  }],
  retentionHours: [{ cohort: 1, hourStart: '2026-12-06T10:00:00.000Z', onchainCreations: 50 }],
};

function curveB64(vTok: bigint, vQuote: bigint, rTok: bigint, rQuote: bigint, complete: boolean) {
  const b = new Uint8Array(49), dv = new DataView(b.buffer);
  [vTok, vQuote, rTok, rQuote].forEach((v, i) => dv.setBigUint64(8 + 8 * i, v, true));
  b[48] = complete ? 1 : 0;
  return btoa(String.fromCharCode(...b));
}

type Log = { url: string; headers: Record<string, string> }[];
function mockNet(opts: { failCg?: boolean; nullReserve?: boolean; usedThisMonth?: number; keyFails?: boolean } = {}) {
  const log: Log = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    log.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) });
    const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200, headers: { date: new Date().toUTCString() } });
    if (url.includes('solana.test')) {
      const body = JSON.parse(String(init?.body));
      return ok({ result: { value: body.params[0].map((a: string) => (a === 'CurveA' || a === 'CurveB' || a === 'CurveC'
        ? { data: [curveB64(1_000_000_000_000_000n, 30_000_000_000n, 700_000_000_000_000n, 2_000_000_000n, false), 'base64'] } : null)) } });
    }
    const u = new URL(url);
    if (u.pathname.endsWith('/key')) return opts.keyFails ? new Response('{}', { status: 500 }) : ok({ api_key_monthly_call_credit: 500000, api_key_current_total_monthly_calls: opts.usedThisMonth ?? 0 });
    if (opts.failCg) return new Response('{}', { status: 503 });
    if (u.pathname.includes('/pools/multi/')) {
      const addrs = u.pathname.split('/pools/multi/')[1].split(',');
      return ok({ data: addrs.map((a) => ({ attributes: { address: a, reserve_in_usd: a === 'CurveC' && opts.nullReserve !== false ? null : '7000.0',
        quote_token_price_usd: '100', base_token_price_usd: '0.00001', pool_created_at: '2026-12-06T10:00:00Z', transactions: { h24: { buys: 3, sells: 2 } },
        launchpad_details: { completed: false } }, relationships: { base_token: { data: { id: `solana_Mint${a.slice(-1)}` } }, quote_token: { data: { id: 'solana_SOL' } },
        dex: { data: { id: 'pump-fun' } } } })), included: [{ id: 'solana_SOL', attributes: { decimals: 9, symbol: 'SOL', address: 'So111' } },
        ...addrs.map((a) => ({ id: `solana_Mint${a.slice(-1)}`, attributes: { decimals: 6, symbol: 'X', address: `Mint${a.slice(-1)}` } }))] });
    }
    if (u.pathname.endsWith('/tokens/MintA/pools')) return ok({ data: [
      { attributes: { address: 'CurveA', reserve_in_usd: '7000.0', transactions: { h24: { buys: 3, sells: 2 } } }, relationships: { dex: { data: { id: 'pump-fun' } } } },
      { attributes: { address: 'OtherTokensCurve', reserve_in_usd: '99', transactions: { h24: { buys: 1, sells: 1 } } }, relationships: { dex: { data: { id: 'pump-fun' } } } }] });
    if (u.pathname.endsWith('/tokens/MintB/pools')) return ok({ data: [] });
    if (u.pathname.endsWith('/tokens/MintC/pools')) return ok({ data: [{ attributes: { address: 'CurveC', reserve_in_usd: null, transactions: { h24: { buys: 1, sells: 0 } } }, relationships: { dex: { data: { id: 'pump-fun' } } } }] });
    if (u.pathname.endsWith('/megafilter')) {
      const page = Number(u.searchParams.get('page'));
      const mk = (i: number, created: string) => ({ attributes: { address: `P${page}-${i}`, pool_created_at: created } });
      // página 1 cheia (20): 18 na hora exata + 2 na folga; página 2: 3 na hora exata
      return ok({ data: page === 1 ? Array.from({ length: 20 }, (_, i) => mk(i, i < 18 ? '2026-12-06T10:30:00Z' : '2026-12-06T09:59:00Z'))
        : Array.from({ length: 3 }, (_, i) => mk(i, '2026-12-06T10:45:00Z')) });
    }
    return new Response('{}', { status: 404 });
  };
  return { log, fetcher };
}

const cfg = (over: Partial<LiveConfig> = {}): LiveConfig => ({ key: KEY, rpcUrl: 'https://solana.test', ttlMinutes: 360, dailyBudget: 1000, monthlyCap: 60000, paceSlack: 1500,
  retentionHoursPerCohort: 1, retryMs: 1, ...over });
const req = (path: string, method = 'GET') => new Request(`http://app.test${path}`, { method });

describe('live server: no generic proxy, key stays server-side', () => {
  it('serves only the fixed routes; visitor input never reaches the API', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    expect((await live.handle(req('/api/live/coins/list'))).status).toBe(404);
    expect((await live.handle(req('/api/live/cohort-99'))).status).toBe(404);
    expect((await live.handle(req('/api/live/cohort-1', 'POST'))).status).toBe(405);
    const r = await live.handle(req('/api/live/cohort-1?path=/coins/list&network=eth&mint=Evil'));
    expect(r.status).toBe(200);
    const allowed = [/\/key$/, /\/onchain\/networks\/solana\/pools\/multi\/[A-Za-z,]+\?include=base_token,quote_token$/, /\/onchain\/networks\/solana\/tokens\/Mint[ABC]\/pools$/, /^https:\/\/solana\.test$/];
    for (const c of net.log) expect(allowed.some((re) => re.test(c.url))).toBe(true);
    expect(net.log.some((c) => c.url.includes('Evil') || c.url.includes('coins/list'))).toBe(false);
  });

  it('sends the key only in the request header: never in a URL, a response or the status route', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    const bodies = [await (await live.handle(req('/api/live/cohort-1'))).text(), await (await live.handle(req('/api/live/retention'))).text(),
      await (await live.handle(req('/api/live/status'))).text()];
    for (const b of bodies) expect(b).not.toContain(KEY);
    for (const c of net.log) expect(c.url).not.toContain(KEY);
    expect(net.log.filter((c) => c.url.includes('coingecko')).every((c) => c.headers['x-cg-pro-api-key'] === KEY)).toBe(true);
    expect(net.log.filter((c) => c.url.includes('solana.test')).every((c) => !Object.values(c.headers).includes(KEY))).toBe(true);
    expect(JSON.parse(bodies[2])).toMatchObject({ liveEnabled: true, plan: 'analyst' });
  });

  it('without a key the live routes answer 503 live_disabled and call nothing', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ key: null, fetcher: net.fetcher }));
    const r = await live.handle(req('/api/live/cohort-1'));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('live_disabled');
    expect(JSON.parse(await (await live.handle(req('/api/live/status'))).text()).liveEnabled).toBe(false);
    expect(net.log).toHaveLength(0);
  });

  it('reads the key from CG_PRO_API_KEY only and clamps the cache TTL to 24 h', () => {
    expect(configFromEnv({}).key).toBeNull();
    expect(configFromEnv({ CG_PRO_API_KEY: ' abc ' }).key).toBe('abc');
    expect(configFromEnv({ LIVE_TTL_MINUTES: '5000' }).ttlMinutes).toBe(1440);
    expect(configFromEnv({}).ttlMinutes).toBe(360);
  });
});

describe('live server: cache, quota and failures', () => {
  it('caches a good result: a second visitor causes no upstream call; s-maxage never exceeds the TTL', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    const a = await live.handle(req('/api/live/cohort-1'));
    const n = net.log.length;
    const b = await live.handle(req('/api/live/cohort-1'));
    expect(net.log.length).toBe(n);
    expect((await b.json()).meta.fromCache).toBe(true);
    const sm = Number(/s-maxage=(\d+)/.exec(a.headers.get('cache-control') ?? '')?.[1]);
    expect(sm).toBeGreaterThan(0);
    expect(sm).toBeLessThanOrEqual(360 * 60);
  });

  it('concurrent visitors share one build', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    await Promise.all([live.handle(req('/api/live/cohort-1')), live.handle(req('/api/live/cohort-1')), live.handle(req('/api/live/cohort-1'))]);
    expect(net.log.filter((c) => c.url.includes('/tokens/MintA/pools')).length).toBe(1);
  });

  it('refuses to start a build the daily budget cannot cover (quota guard)', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ dailyBudget: 50, fetcher: net.fetcher }));
    const r = await live.handle(req('/api/live/cohort-1'));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('quota_guard');
    expect(net.log).toHaveLength(0);
  });

  it('the budget counter stops calls and resets on a new UTC day', () => {
    let now = Date.parse('2026-12-08T23:59:00Z');
    const b = new Budget(2, () => now);
    expect(b.take()).toBe(true); expect(b.take()).toBe(true); expect(b.take()).toBe(false);
    now = Date.parse('2026-12-09T00:01:00Z');
    expect(b.remaining()).toBe(2);
  });

  it('upstream outage: 503 with the reason, no-store, nothing invented; a later visitor gets the last good result marked stale', async () => {
    for (const section of ['retention', 'cohort-1']) {
      const net = mockNet({ failCg: true }), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
      const r = await live.handle(req(`/api/live/${section}`));
      expect(r.status).toBe(503);
      expect(r.headers.get('cache-control')).toBe('no-store');
      const body = await r.json();
      expect(body.error).toBe('upstream_unavailable');
      expect(body.message).toContain('503');
      expect(body).not.toHaveProperty('bins');
      expect(body).not.toHaveProperty('cohort');
    }
  });

  it('serves the last good result (under 24 h) marked stale when a refresh fails', async () => {
    let fail = false;
    const good = mockNet(), bad = mockNet({ failCg: true });
    const live = createLive(SAMPLE, cfg({ ttlMinutes: 5, fetcher: (u, i) => (fail ? bad.fetcher(u, i) : good.fetcher(u, i)) }));
    expect((await live.handle(req('/api/live/cohort-1'))).status).toBe(200);
    const realNow = Date.now;
    try {
      Date.now = () => realNow() + 10 * 60_000;   // TTL vencido
      fail = true;
      const r = await live.handle(req('/api/live/cohort-1'));
      const body = await r.json();
      expect(r.status).toBe(200);
      expect(body.meta.stale).toBe(true);
      expect(r.headers.get('cache-control')).toBe('no-store');
    } finally { Date.now = realNow; }
  });
});

describe('global quota guard (CoinGecko usage counter, shared by every instance)', () => {
  it('refuses a refresh when the monthly key usage is above the pace, without calling any data endpoint', async () => {
    const net = mockNet({ usedThisMonth: 59_900 }), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    const r = await live.handle(req('/api/live/cohort-1'));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('quota_guard');
    expect(net.log.every((c) => c.url.endsWith('/key'))).toBe(true);
  });

  it('two separate instances read the same counter: the second is refused once the first pushed usage over the pace', async () => {
    let used = 0;
    const base = mockNet();
    const shared = (u: string, i?: RequestInit) => (u.endsWith('/key') ? Promise.resolve(new Response(JSON.stringify({ api_key_current_total_monthly_calls: used }))) : base.fetcher(u, i).then((res) => { if (u.includes('coingecko')) used += 40; return res; }));  // cada chamada simulada pesa como um lote real
    const A = createLive(SAMPLE, cfg({ fetcher: shared, monthlyCap: 1_000_000, paceSlack: 0 }));
    const B = createLive(SAMPLE, cfg({ fetcher: shared, monthlyCap: 1_000_000, paceSlack: 0 }));
    const realNow = Date.now;
    try {
      // instante em que o ritmo permitido é exatamente o uso atual + 1 atualização
      const d = new Date(realNow()), start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
      Date.now = () => start + Math.ceil(((110 + 5) * (end - start)) / 1_000_000);
      expect((await A.handle(req('/api/live/cohort-1'))).status).toBe(200);
      expect((await B.handle(req('/api/live/cohort-1'))).status).toBe(503);
    } finally { Date.now = realNow; }
  });

  it('concurrent refreshes reserve their cost: two sections requested at once cannot both pass the same usage reading', async () => {
    let used = 0, keyReads = 0, dataCalls = 0;
    const base = mockNet();
    const fetcher = (u: string, i?: RequestInit) => {
      if (u.endsWith('/key')) { keyReads++; return Promise.resolve(new Response(JSON.stringify({ api_key_current_total_monthly_calls: used }))); }
      return base.fetcher(u, i).then((res) => { if (u.includes('coingecko')) { dataCalls++; used += 150; } return res; });
    };
    const realNow = Date.now;
    try {
      // ritmo permitido = uso inicial + espaço para UMA seção de coorte (custo estimado 110 + folga)
      const start = Date.UTC(2026, 11, 1), end = Date.UTC(2027, 0, 1);
      Date.now = () => start + Math.ceil(((200) * (end - start)) / 1_000_000);
      const live = createLive(SAMPLE, cfg({ fetcher, monthlyCap: 1_000_000, paceSlack: 0 }));
      const rs = await Promise.all(['cohort-1', 'retention'].map((s) => live.handle(req(`/api/live/${s}`))));
      const ok = rs.filter((r) => r.status === 200).length;
      expect(ok).toBe(1);                       // só a primeira coube no ritmo
      expect(rs[1].status).toBe(503);              // sem a reserva, as duas leriam uso 0 e passariam
      expect(keyReads).toBe(2);                 // cada seção leu o contador
      expect(used).toBeGreaterThan(0);
    } finally { Date.now = realNow; }
  });

  it('fails closed when the usage check is unavailable', async () => {
    const net = mockNet({ keyFails: true }), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    const r = await live.handle(req('/api/live/retention'));
    expect(r.status).toBe(503);
    expect((await r.json()).error).toBe('quota_guard');
  });

  it('the monthly pace grows with the month and never exceeds the cap', () => {
    const at = (iso: string) => allowedSoFar(Date.parse(iso), 60000, 1500);
    expect(at('2026-12-01T00:00:00Z')).toBe(1500);
    expect(at('2026-12-16T12:00:00Z')).toBe(31500);
    expect(at('2026-12-31T23:59:59Z')).toBe(60000);
  });
});

describe('live re-observation keeps the methodology rules', () => {
  it('builds tokens with the census rules: own pools only, empty lookup kept, null reserve unavailable, unidentified mint invalid', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    const body = await (await live.handle(req('/api/live/cohort-1'))).json();
    const [a, b, c, d] = body.cohort.tokens;
    expect(a.indexStatus).toBe('indexed');
    expect(a.pools.map((p: any) => p.address)).toEqual(['CurveA']);            // curva de outro token excluída
    expect(a.pools[0]).toMatchObject({ reserveUsd: 7000, tx24: 5, isOwnCurve: true });
    expect(a.curveRealQuoteUsd).toBeCloseTo(200);                               // 2 SOL × $100
    expect(a.curve.indexReserveUsdAtRead).toBe(7000);
    expect(b.indexStatus).toBe('known_no_pools');
    expect(b.pro.tokenLookup.classification).toBe('link_absent_analyst');
    expect(b.pro.poolByAddress).toBe(true);
    expect(c.indexStatus).toBe('query_failed');                                 // reserva null → indisponível, não zero
    expect(c.pro.reserveUsd).toEqual({ kind: 'null' });
    expect(d.indexStatus).toBe('mint_unidentified');
    expect(a.pro.inMegafilter).toBeNull();                                      // não consultado ao vivo ≠ ausente
    expect(a.pro.lastTrade.status).toBe('not_queried');
  });

  it('retention counts only pools created inside the exact hour and keeps the on-chain count from the frame', async () => {
    const net = mockNet(), live = createLive(SAMPLE, cfg({ fetcher: net.fetcher }));
    const { bins } = await (await live.handle(req('/api/live/retention'))).json();
    expect(bins).toHaveLength(1);
    expect(bins[0]).toMatchObject({ method: 'fixed-ref', onchainCreations: 50, megafilterPools: 23, megafilterPoolsInExactHour: 21, pages: 2, error: null });
  });

  it('decodes the pump.fun curve layout and rejects short accounts', () => {
    expect(decodeCurve(curveB64(5n, 6n, 7n, 8n, true))).toEqual({ vTok: '5', vQuote: '6', rTok: '7', rQuote: '8', complete: true });
    expect(decodeCurve(btoa('short'))).toBeNull();
  });

  it('reconciliation H1 = both real reserves at the marginal price, against reserve_in_usd read in the same batch', () => {
    const t: any = { baseInventoryUsd: 900, curve: { complete: false, rQuote: '1000000000', quoteDecimals: 9, quoteUsd: 100, rTok: '1000000', vTok: '2000000',
      vQuote: '3000000000', baseDecimals: 6, indexReserveUsdAtRead: 1000 } };
    const r = reconcileTokens([t]);
    expect(r.comparable).toBe(1);
    expect(r.medianRelError.H1).toBeCloseTo(0);       // 900 + 1 × 100 = 1000
    expect(r.medianRelError.H3).toBeCloseTo(0.9);     // só o quote: 100 vs 1000
    expect(r.within5pct.H1).toBe(1);
  });
});
