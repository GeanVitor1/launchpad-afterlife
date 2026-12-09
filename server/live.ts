// V118 — Modo ao vivo. Handler Web padrão (Request → Response): roda no Vercel (api/live/[section].ts) e no Node local
// (server/node-server.ts). Re-observa AGORA os tokens da amostra pública (data/chain-sample.json, só dados on-chain):
//   Solana: getMultipleAccounts nas curvas (estado real/virtual, flag complete)
//   CoinGecko Analyst: tokens/{mint}/pools (vínculo token→pool, mesmo endpoint do census), pools/multi pela curva
//   (reserve_in_usd, preço do quote, launchpad_details) e megafilter paginado para as horas da moldura on-chain.
// Não é proxy: só 5 rotas fixas, nenhum parâmetro do visitante chega à API; respostas derivadas; cache ≤ 24 h (termos 6.1);
// orçamento diário de chamadas; chave só no servidor.
import type { Pool, Token } from '../src/lib/metrics';
import { reconcileTokens } from '../src/lib/reconcile';
import type { Field, LookupClass, ProObservation, RetentionBin, TokenLookup } from '../src/lib/retention';
import { Budget, CoinGecko, SolanaRpc, cgKey, decodeCurve, mapLimit, type CurveAccount, type Fetcher } from './sources';
import type { ChainSample, LiveCohort, LiveMeta, LiveRetention, LiveStatus } from './types';

export interface LiveConfig {
  key: string | null;
  rpcUrl: string;
  ttlMinutes: number;          // limitado a 1440 (atualização a cada 24 h no máximo)
  dailyBudget: number;
  /** Teto MENSAL global: comparado com o contador da própria CoinGecko (/key), comum a todas as instâncias e reinícios. */
  monthlyCap: number;
  /** Folga do ritmo mensal (chamadas além da cota proporcional ao dia do mês). */
  paceSlack: number;
  retentionHoursPerCohort: number;
  fetcher?: Fetcher;
  retryMs?: number;
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): LiveConfig {
  const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    key: cgKey(env),
    rpcUrl: env.SOLANA_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com',
    ttlMinutes: Math.min(1440, Math.max(5, num(env.LIVE_TTL_MINUTES, 360))),
    dailyBudget: Math.max(0, num(env.LIVE_DAILY_CALL_BUDGET, 3000)),
    monthlyCap: Math.max(0, num(env.LIVE_MONTHLY_CALL_CAP, 60000)),
    paceSlack: Math.max(0, num(env.LIVE_PACE_SLACK, 1500)),
    retentionHoursPerCohort: Math.min(4, Math.max(1, num(env.LIVE_RETENTION_HOURS_PER_COHORT, 1))),
  };
}

const S = <T>(v: T | null | undefined): Field<T> => (v === undefined ? { kind: 'absent' } : v === null ? { kind: 'null' } : { kind: 'value', value: v });
const num = (v: unknown): number | null => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const MULTI_BATCH = 30, CHAIN_SECTION_COST = 110, RETENTION_PAGE_CAP = 120, PAD = 120, MAX_STALE_MS = 24 * 3.6e6;

/** Re-observa uma coorte da amostra: cadeia e índice lidos nos mesmos segundos por lote. */
export async function buildCohort(sample: ChainSample, ageDays: number, cg: CoinGecko, rpc: SolanaRpc) {
  const c = sample.cohorts.find((x) => x.meta.ageDays === ageDays);
  if (!c) throw new Error(`cohort ${ageDays} not in sample`);
  const errors: string[] = [];
  const fetchedAt = new Date().toISOString();
  const curves = c.rows.filter((r) => r.bondingCurve).map((r) => r.bondingCurve as string);
  const chain = new Map<string, CurveAccount | null>();   // null = conta inexistente; ausente do mapa = não lida
  const multi = new Map<string, { a: any; base: any; quote: any; dex: string | null; baseId: string | null; readAt: string }>();
  for (let i = 0; i < curves.length; i += MULTI_BATCH) {
    const batch = curves.slice(i, i + MULTI_BATCH);
    const [q, acc] = await Promise.all([
      cg.get(`/onchain/networks/solana/pools/multi/${batch.join(',')}?include=base_token,quote_token`),
      rpc.call<{ value: ({ data: [string, string] } | null)[] }>('getMultipleAccounts', [batch, { encoding: 'base64' }]).catch((e) => { errors.push(`Solana getMultipleAccounts: ${e.message}`); return null; }),
    ]);
    const readAt = new Date().toISOString();
    if (acc) batch.forEach((addr, k) => { const v = acc.value[k]; chain.set(addr, v ? decodeCurve(v.data[0]) : null); });
    if (!q.ok) { errors.push(`CoinGecko pools/multi: ${q.status}`); continue; }
    const inc = new Map<string, any>((q.json.included ?? []).map((t: any) => [t.id, t.attributes]));
    for (const p of q.json.data ?? []) {
      const r = p.relationships ?? {};
      multi.set(p.attributes.address, { a: p.attributes, base: inc.get(r.base_token?.data?.id), quote: inc.get(r.quote_token?.data?.id),
        dex: r.dex?.data?.id ?? null, baseId: r.base_token?.data?.id?.replace(/^solana_/, '') ?? null, readAt });
    }
  }
  // vínculo token→pool: o mesmo endpoint do census (pools próprios; curvas de outros tokens que usam este mint como quote são excluídas)
  const lookups = await mapLimit(c.rows, 4, async (r) => (r.mint ? await cg.get(`/onchain/networks/solana/tokens/${r.mint}/pools`) : null));
  const tokens: Token[] = c.rows.map((r, i) => {
    const lk = lookups[i], curve = r.bondingCurve, m = curve ? multi.get(curve) : undefined;
    const acc = curve && chain.has(curve) ? chain.get(curve)! : undefined;
    const base: Token = { mint: r.mint, cohort: ageDays, createdAt: r.createdAt, signature: r.signature, bondingCurve: curve,
      curveExists: acc === undefined ? null : acc !== null, graduated: acc ? acc.complete : null, indexStatus: 'mint_unidentified',
      pools: [], curveRealQuoteUsd: null, observedAt: fetchedAt, quoteSymbol: null, baseInventoryUsd: null, reconciledAt: null, curve: null, pro: null };
    if (!r.mint || !lk) return base;
    let pools: Pool[] = [], unavailable = 0, kind: TokenLookup['responseKind'] = 'http_error';
    if (lk.ok) {
      const data = lk.json?.data;
      kind = data === undefined ? 'data_absent' : data === null ? 'data_null' : !Array.isArray(data) ? 'data_not_array' : data.length ? 'pools' : 'empty_array';
      for (const p of Array.isArray(data) ? data : []) {
        const dex = p.relationships?.dex?.data?.id ?? '', addr = p.attributes?.address;
        if (dex === 'pump-fun' && addr !== curve) continue;
        const reserve = num(p.attributes?.reserve_in_usd), h = p.attributes?.transactions?.h24;
        // reserva null/ausente ou metade das transações ausente: o pool fica fora e o token não é tratado como zero
        if (reserve == null || h?.buys == null || h?.sells == null) { unavailable++; continue; }
        pools.push({ address: addr, dex, reserveUsd: reserve, tx24: h.buys + h.sells, isOwnCurve: addr === curve });
      }
    }
    base.indexStatus = !lk.ok ? (lk.status === 404 ? 'not_found' : 'query_failed') : pools.length ? 'indexed' : unavailable ? 'query_failed' : 'known_no_pools';
    if (!lk.ok && lk.status !== 404) errors.push(`CoinGecko tokens/{mint}/pools: ${lk.status}`);
    base.pools = pools;
    // estado da curva × preço do quote informado pelo índice, lidos no mesmo lote
    const qd = num(m?.quote?.decimals), bd = num(m?.base?.decimals), pq = num(m?.a?.quote_token_price_usd), pb = num(m?.a?.base_token_price_usd);
    if (acc && m && qd != null && bd != null && pq != null) {
      base.curve = { vTok: acc.vTok, vQuote: acc.vQuote, rTok: acc.rTok, rQuote: acc.rQuote, baseDecimals: bd, quoteDecimals: qd, quoteUsd: pq,
        quoteSymbol: m.quote?.symbol ?? null, quoteAddress: m.quote?.address ?? null, complete: acc.complete, readAt: m.readAt,
        indexReserveUsdAtRead: num(m.a.reserve_in_usd) };
      base.quoteSymbol = m.quote?.symbol ?? null; base.reconciledAt = m.readAt;
      if (!acc.complete) base.curveRealQuoteUsd = (Number(acc.rQuote) / 10 ** qd) * pq;
      if (pb != null) base.baseInventoryUsd = (Number(acc.rTok) / 10 ** bd) * pb;
    }
    const cls: LookupClass = !lk.ok ? 'lookup_http_error' : kind === 'pools' ? (lk.json.data.some((p: any) => p.attributes?.address === curve) ? 'link_present_analyst' : 'other_pools_only')
      : kind === 'empty_array' ? 'link_absent_analyst' : 'lookup_no_data';
    const pro: ProObservation = {
      observedAt: fetchedAt, poolByAddress: !!m, baseTokenMatches: m ? m.baseId === r.mint : null, dex: m?.dex ?? null,
      poolCreatedAt: m?.a?.pool_created_at ?? null, reserveUsd: m ? S(m.a.reserve_in_usd) : { kind: 'absent' },
      tx24: m ? S(m.a.transactions?.h24) : { kind: 'absent' }, launchpadCompleted: m ? S(m.a.launchpad_details?.completed) : { kind: 'absent' },
      inMegafilter: null,
      lastTrade: { status: 'not_queried', at: null, atIsLowerBound: false, windowFrom: null, windowTo: null },
      tokenLookup: { at: lk.fetchedAt, serverDate: lk.serverDate, httpStatus: lk.status, responseKind: kind, classification: cls,
        byAddressAt: m?.readAt ?? null, byAddressReturned: curve ? !!m : null },
    };
    base.pro = pro;
    return base;
  });
  const recon = reconcileTokens(tokens);
  return { cohort: { meta: c.meta, tokens }, reconcile: recon, errors: [...new Set(errors)], fetchedAt };
}

/** Megafilter paginado para horas absolutas da moldura on-chain (método fixed-ref: "horas atrás" recalculadas por página). */
export async function buildRetention(sample: ChainSample, perCohort: number, cg: CoinGecko) {
  const bins: RetentionBin[] = [], errors: string[] = [];
  const fetchedAt = new Date().toISOString();
  let offsetMs = 0;
  for (const d of [...new Set(sample.retentionHours.map((h) => h.cohort))]) {
    for (const h of sample.retentionHours.filter((x) => x.cohort === d).slice(0, perCohort)) {
      const t0 = Date.parse(h.hourStart) / 1000, t1 = t0 + 3600, q0 = Date.now() / 1000, queriedAt = new Date().toISOString();
      const seen = new Map<string, string>(); let pages = 0, dupes = 0, err: string | number | null = null, capped = false;
      for (let page = 1; ; page++) {
        if (page > RETENTION_PAGE_CAP) { capped = true; break; }
        const nowS = (Date.now() + offsetMs) / 1000;
        const hmin = +((nowS - (t1 + PAD)) / 3600).toFixed(5), hmax = +((nowS - (t0 - PAD)) / 3600).toFixed(5);
        const r = await cg.get(`/onchain/pools/megafilter?networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=${hmin}&pool_created_hour_max=${hmax}&page=${page}`);
        pages++;
        if (r.serverDate) offsetMs = 0.8 * offsetMs + 0.2 * (Date.parse(r.serverDate) + 500 - Date.parse(r.fetchedAt));
        if (!r.ok) { err = r.status; errors.push(`CoinGecko megafilter: ${r.status}`); break; }
        const data: any[] = r.json?.data ?? [];
        for (const p of data) { if (seen.has(p.attributes.address)) dupes++; seen.set(p.attributes.address, p.attributes.pool_created_at); }
        if (data.length < 20) break;
      }
      const exact = [...seen.values()].filter((c) => { const t = Date.parse(c) / 1000; return t >= t0 && t < t1; }).length;
      bins.push({ cohort: d, mode: 'spread', method: 'fixed-ref', queriedAt, hourStart: h.hourStart,
        ageHoursAtQuery: [+((q0 - t1) / 3600).toFixed(4), +((q0 - t0) / 3600).toFixed(4)], onchainCreations: h.onchainCreations,
        megafilterPools: seen.size, megafilterPoolsInExactHour: exact, pages, error: err, duplicatesAcrossPages: dupes, capped });
    }
  }
  return { bins, errors: [...new Set(errors)], fetchedAt };
}

type SectionResult = { body: LiveCohort | LiveRetention; ok: boolean };
interface CacheEntry { at: number; result: SectionResult; ttlMs: number }

export class QuotaRefused extends Error {}

/** Cota permitida até agora no mês: proporcional ao tempo decorrido + folga, nunca acima do teto. */
export function allowedSoFar(now: number, cap: number, slack: number): number {
  const d = new Date(now), start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return Math.min(cap, Math.floor((cap * (now - start)) / (end - start)) + slack);
}

/**
 * Guarda GLOBAL: antes de qualquer atualização, lê o uso mensal da chave em GET /key (contador mantido pela CoinGecko, o mesmo
 * para todas as instâncias, reinícios e hosts). Recusa se o uso + o custo estimado passar do ritmo mensal. Falha fechada: se /key
 * não responder, não atualiza. Instâncias simultâneas só podem ultrapassar o ritmo pelo custo de UMA atualização cada (no host
 * escolhido, Render Free, há uma única instância).
 */
async function globalGuard(cg: CoinGecko, cfg: LiveConfig, cost: number) {
  const r = await cg.get('/key');
  if (!r.ok) throw new QuotaRefused(`usage check failed (${r.status})`);
  const used = Number(r.json?.api_key_current_total_monthly_calls ?? r.json?.current_total_monthly_calls);
  if (!Number.isFinite(used)) throw new QuotaRefused('usage check returned no counter');
  const allowed = allowedSoFar(Date.now(), cfg.monthlyCap, cfg.paceSlack);
  if (used + cost > allowed) throw new QuotaRefused(`monthly pace reached (${used} used, ${allowed} allowed so far)`);
}

/** Estado por instância: cache, chamadas em andamento (uma só construção por seção) e orçamento local; teto global via /key. */
export function createLive(sample: ChainSample, cfg: LiveConfig) {
  const budget = new Budget(cfg.dailyBudget);
  const cache = new Map<string, CacheEntry>(), lastGood = new Map<string, CacheEntry>(), inflight = new Map<string, Promise<SectionResult>>();
  const sections = [...sample.cohorts.map((c) => `cohort-${c.meta.ageDays}`), 'retention'];
  const estimate = (s: string) => (s === 'retention' ? Math.min(400, 100 * cfg.retentionHoursPerCohort) : CHAIN_SECTION_COST);
  // Reserva local do custo das atualizações em andamento: seções pedidas ao mesmo tempo (o primeiro visitante depois que o
  // Render acorda pede as 4) somam o que as anteriores ainda vão gastar e que o contador /key ainda não mostra.
  let reserved = 0;

  async function build(section: string): Promise<SectionResult> {
    const cg = new CoinGecko(cfg.key!, budget, cfg.fetcher, cfg.retryMs), rpc = new SolanaRpc(cfg.rpcUrl, cfg.fetcher, cfg.retryMs);
    const cost = estimate(section), ahead = reserved;
    reserved += cost;
    try { await globalGuard(cg, cfg, ahead + cost); } catch (e) { reserved -= cost; throw e; }
    try { return await buildSection(section, cg, rpc); } finally { reserved -= cost; }
  }

  async function buildSection(section: string, cg: CoinGecko, rpc: SolanaRpc): Promise<SectionResult> {
    const meta = (fetchedAt: string, errors: string[]): LiveMeta => ({ section, fetchedAt, finishedAt: new Date().toISOString(), servedAt: '', fromCache: false,
      stale: false, ttlMinutes: cfg.ttlMinutes, nextRefreshAfter: '', calls: { coingecko: cg.calls, solana: rpc.calls }, errors });
    if (section === 'retention') {
      const r = await buildRetention(sample, cfg.retentionHoursPerCohort, cg);
      return { ok: r.bins.some((b) => b.error == null), body: { meta: meta(r.fetchedAt, r.errors), bins: r.bins } };
    }
    const r = await buildCohort(sample, Number(section.slice('cohort-'.length)), cg, rpc);
    const failed = r.cohort.tokens.filter((t) => t.indexStatus === 'query_failed').length;
    return { ok: failed < r.cohort.tokens.length / 2 && r.reconcile.comparable > 0, body: { meta: meta(r.fetchedAt, r.errors), cohort: r.cohort, reconcile: r.reconcile } };
  }

  function serve(entry: CacheEntry, fromCache: boolean, stale: boolean): Response {
    const now = Date.now(), body = entry.result.body;
    const out = { ...body, meta: { ...body.meta, servedAt: new Date(now).toISOString(), fromCache, stale, nextRefreshAfter: new Date(entry.at + entry.ttlMs).toISOString() } };
    const left = Math.max(0, Math.floor((entry.at + entry.ttlMs - now) / 1000));
    const cacheable = entry.result.ok && !stale && left > 0;
    return json(out, 200, cacheable ? `public, max-age=60, s-maxage=${left}, stale-while-revalidate=300` : 'no-store');
  }

  async function handle(req: Request): Promise<Response> {
    if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method_not_allowed' }, 405, 'no-store', { allow: 'GET, HEAD' });
    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    const m = path.match(/^\/api\/live\/([a-z0-9-]+)$/);
    if (!m) return json({ error: 'not_found' }, 404, 'no-store');
    const section = m[1];
    if (section === 'status') {
      const st: LiveStatus = { liveEnabled: !!cfg.key, plan: cfg.key ? 'analyst' : 'none', ttlMinutes: cfg.ttlMinutes,
        budget: { day: new Date().toISOString().slice(0, 10), used: cfg.dailyBudget - budget.remaining(), limit: cfg.dailyBudget }, sections,
        sample: { drawnAt: sample.drawnAt, cohorts: sample.cohorts.map((c) => c.meta.ageDays), tokens: sample.cohorts.reduce((a, c) => a + c.rows.length, 0) } };
      return json(st, 200, 'public, max-age=30, s-maxage=30');
    }
    if (!sections.includes(section)) return json({ error: 'not_found' }, 404, 'no-store');
    if (!cfg.key) return json({ error: 'live_disabled', message: 'The server has no CoinGecko API key configured, so live data is unavailable.' }, 503, 'no-store');
    const hit = cache.get(section);
    if (hit && Date.now() - hit.at < hit.ttlMs) return serve(hit, true, false);
    const fallback = () => { const g = lastGood.get(section); return g && Date.now() - g.at < MAX_STALE_MS ? serve(g, true, true) : null; };
    if (!inflight.has(section)) {
      if (budget.remaining() < estimate(section))
        return fallback() ?? json({ error: 'quota_guard', message: 'Daily API call budget for live data is used up; try again after 00:00 UTC.' }, 503, 'no-store');
      inflight.set(section, build(section).finally(() => inflight.delete(section)));
    }
    let result: SectionResult;
    try { result = await inflight.get(section)!; } catch (e) {
      if (e instanceof QuotaRefused) return fallback() ?? json({ error: 'quota_guard', message: `Live refresh paused to protect the API quota: ${e.message}.` }, 503, 'no-store');
      return fallback() ?? json({ error: 'upstream_unavailable', message: e instanceof Error ? e.message : 'Live sources unavailable' }, 503, 'no-store');
    }
    // resultado parcial: cache curto (5 min) para não fixar uma falha por horas; resultado ruim não substitui o último bom
    const entry: CacheEntry = { at: Date.now(), result, ttlMs: result.ok && !result.body.meta.errors.length ? cfg.ttlMinutes * 60_000 : 5 * 60_000 };
    cache.set(section, entry);
    if (result.ok) lastGood.set(section, entry);
    else {
      const f = fallback(); if (f) return f;
      return json({ error: 'upstream_unavailable', message: `Live sources failed: ${result.body.meta.errors.join('; ') || 'too many unavailable fields'}.` }, 503, 'no-store');
    }
    return serve(entry, false, false);
  }
  return { handle, budget, sections };
}

function json(body: unknown, status: number, cacheControl: string, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': cacheControl,
    'x-content-type-options': 'nosniff', ...extra } });
}
