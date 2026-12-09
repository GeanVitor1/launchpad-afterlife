import { validateSnapshot, type Snapshot } from './schema';
import type { DataMode } from './source';
import {
  classify, displayedLiquidity, graduatedWithoutDestination, summarize, trades24h, verifiedLiquidity,
  type Category, type CohortSummary, type Thresholds, type Token, PRIMARY,
} from './metrics';
import { quoteSellShare, simEligibility } from './curve';

// Dados carregados em tempo de execução (modo ao vivo ou snapshot privado local) ANTES do primeiro render; ligações vivas de ESM.
export let snapshot: Snapshot;
export let cohorts: Snapshot['cohorts'];
export let allTokens: Token[];
export let dataMode: DataMode;
export const isLive = () => dataMode?.kind === 'live';
export function setData(s: Snapshot, mode: DataMode) {
  snapshot = validateSnapshot(s);
  cohorts = snapshot.cohorts;
  allTokens = cohorts.flatMap((c) => c.tokens);
  dataMode = mode;
}

export function summaries(th: Thresholds = PRIMARY): CohortSummary[] {
  return cohorts.map((c) => summarize(c.meta, c.tokens, th));
}

export interface AuditRow {
  token: Token;
  key: string;
  category: Category;
  displayed: number | null;
  verified: number | null;
  gap: number | null;          // exibida − verificada (US$); null se alguma faltar
  trades: number | null;
  destMissing: boolean;
}

export function auditRows(th: Thresholds = PRIMARY): AuditRow[] {
  return allTokens.map((t) => {
    const displayed = displayedLiquidity(t), verified = verifiedLiquidity(t);
    return {
      token: t, key: `${t.cohort}-${t.signature}`, category: classify(t, th), displayed, verified,
      gap: displayed != null && verified != null ? displayed - verified : null,
      trades: trades24h(t), destMissing: graduatedWithoutDestination(t),
    };
  });
}

export const CATEGORY_LABEL: Record<Category, string> = {
  alive: 'Alive', zombie: 'Zombie', no_liquidity: 'Below liquidity threshold', not_indexed: 'No token→pool link', invalid: 'Invalid observation',
};
export const CATEGORY_HINT: Record<Category, string> = {
  alive: 'Liquidity measure Lr ≥ L and ≥ T trades in 24 h',
  zombie: 'Liquidity measure Lr ≥ L but < T trades in 24 h',
  no_liquidity: 'Indexed, but liquidity measure Lr < L',
  not_indexed: 'The token lookup returns no pool; the pool may still exist by address (kept in the denominator, never counted as zero)',
  invalid: 'Excluded by the pre-registered rules (e.g. mint could not be identified)',
};
export const INDEX_STATUS_LABEL: Record<Token['indexStatus'], string> = {
  indexed: 'Indexed', known_no_pools: 'Token known · token→pool link unavailable', not_found: 'Unknown to index (404)',
  query_failed: 'Query failed', mint_unidentified: 'Mint not identified',
};

export const short = (s: string | null | undefined, n = 4) => (s ? `${s.slice(0, n)}…${s.slice(-n)}` : '—');
export const solscan = {
  token: (m: string) => `https://solscan.io/token/${m}`,
  tx: (s: string) => `https://solscan.io/tx/${s}`,
  account: (a: string) => `https://solscan.io/account/${a}`,
};
export const geckoPool = (a: string) => `https://www.geckoterminal.com/solana/pools/${a}`;
export const fmtDate = (iso: string) => new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

/**
 * Agregado do simulador (curvas SOL padrão, não concluídas, indexadas). Cenário matemático: TODO token que já saiu da curva
 * (comprado dela) é vendido de volta. Numa curva de produto constante o total independe de quantas vendas/ordem (só muda a
 * divisão entre vendedores); as taxas são proporcionais ao bruto. É um teto: tokens queimados ou travados não seriam vendidos.
 * O índice é comparado no MESMO instante da leitura on-chain (reconciliação), não no census.
 */
export function sellAggregate() {
  let curves = 0, indexUsdAtRead = 0, netSol = 0, grossSol = 0, realQuoteSol = 0, netUsdPoolPrice = 0, readFrom = '', readTo = '';
  const solPrices: number[] = [];
  for (const c of cohorts) for (const t of c.tokens) {
    const e = simEligibility(t.curve);
    if (!e.ok || !t.curve || t.indexStatus !== 'indexed' || t.curve.indexReserveUsdAtRead == null) continue;
    const q = quoteSellShare(e.state, 10_000n), d = 10 ** t.curve.quoteDecimals;
    curves++; indexUsdAtRead += t.curve.indexReserveUsdAtRead;
    netSol += Number(q.net) / d; grossSol += Number(q.gross) / d; realQuoteSol += Number(e.state.realQuote) / d;
    netUsdPoolPrice += (Number(q.net) / d) * t.curve.quoteUsd; solPrices.push(t.curve.quoteUsd);
    if (!readFrom || t.curve.readAt < readFrom) readFrom = t.curve.readAt;
    if (t.curve.readAt > readTo) readTo = t.curve.readAt;
  }
  solPrices.sort((a, b) => a - b);
  const solMedian = solPrices.length ? solPrices[solPrices.length >> 1] : null;
  return { curves, indexUsdAtRead, netSol, grossSol, realQuoteSol, netUsdPoolPrice, solMedian, solMin: solPrices[0] ?? null, solMax: solPrices[solPrices.length - 1] ?? null, readFrom, readTo };
}

/**
 * Comparação no MESMO subconjunto e no MESMO instante (census): curvas não concluídas que o índice retorna.
 * Índice = reserve_in_usd do pool da própria curva; cadeia = quote real depositado (on-chain × preço do quote).
 */
export function curveVsIndex(L: number = PRIMARY.minLiquidityUsd) {
  const per = cohorts.map((c) => {
    const act = c.tokens.filter((t) => classify(t) !== 'invalid' && t.indexStatus === 'indexed' && t.graduated === false && t.pools.some((p) => p.isOwnCurve) && t.curveRealQuoteUsd != null);
    const own = (t: Token) => t.pools.find((p) => p.isOwnCurve)!.reserveUsd;
    return { ageDays: c.meta.ageDays, n: act.length, indexAtLeast: act.filter((t) => own(t) >= L).length,
      chainAtLeast: act.filter((t) => (t.curveRealQuoteUsd as number) >= L).length, chainMax: Math.max(0, ...act.map((t) => t.curveRealQuoteUsd as number)),
      indexUsd: act.reduce((x, t) => x + own(t), 0), quoteUsd: act.reduce((x, t) => x + (t.curveRealQuoteUsd as number), 0) };
  });
  const grad = allTokens.filter((t) => classify(t) !== 'invalid' && t.indexStatus === 'indexed' && t.graduated === true);
  const ammAtLeast = grad.filter((t) => t.pools.filter((p) => !p.isOwnCurve).reduce((a, p) => a + p.reserveUsd, 0) >= L).length;
  const sum = (k: 'n' | 'indexAtLeast' | 'chainAtLeast' | 'indexUsd' | 'quoteUsd') => per.reduce((a, x) => a + x[k], 0);
  return { per, n: sum('n'), indexAtLeast: sum('indexAtLeast'), chainAtLeast: sum('chainAtLeast'), chainMax: Math.max(0, ...per.map((x) => x.chainMax)),
    indexUsd: sum('indexUsd'), quoteUsd: sum('quoteUsd'),
    graduated: grad.length, graduatedAmmAtLeast: ammAtLeast };
}

// ---- V116: retenção do índice (Analyst) ----
import { binSummary, sampleRetention, recentTradeAssociation, reserveState, driftComparison, type ReserveState } from './retention';
export function retentionView() {
  const valid = (t: Token) => classify(t) !== 'invalid';
  const per = cohorts.map((c) => {
    const toks = c.tokens.filter(valid);
    return { ageDays: c.meta.ageDays, tokens: toks, sample: sampleRetention(c.meta.ageDays, toks.map((t) => t.pro)),
      ageAtQueryDays: snapshot.pro ? (Date.parse(snapshot.pro.at) - Date.parse(c.meta.windowEnd)) / 86400_000 : null };
  });
  const unlinked = allTokens.filter((t) => valid(t) && t.indexStatus === 'known_no_pools');
  const unlinkedStates = unlinked.reduce((m, t) => { const k = reserveState(t.pro); m[k] = (m[k] ?? 0) + 1; return m; }, {} as Partial<Record<ReserveState, number>>);
  return {
    pro: snapshot.pro ?? null, run: snapshot.retention ?? null, bins: snapshot.retention ? binSummary(snapshot.retention.bins) : [],
    per, unlinked, unlinkedStates,
    unlinkedByAddress: unlinked.filter((t) => t.pro?.poolByAddress).length,
    unlinkedSameMint: unlinked.filter((t) => t.pro?.baseTokenMatches).length,
    unlinkedPumpFun: unlinked.filter((t) => t.pro?.dex === 'pump-fun').length,
    association: recentTradeAssociation(allTokens.filter(valid).map((t) => ({ cohort: t.cohort, createdAt: t.createdAt, obs: t.pro }))),
    unlinkedLookup: unlinked.reduce((m, t) => { const k = t.pro?.tokenLookup?.classification ?? 'not_rechecked'; m[k] = (m[k] ?? 0) + 1; return m; }, {} as Record<string, number>),
    lookupAt: unlinked.map((t) => t.pro?.tokenLookup?.at).filter((x): x is string => !!x).sort(),
    drift: snapshot.retention ? driftComparison(snapshot.retention.bins) : [],
    lowerBoundTrades: allTokens.filter((t) => valid(t) && t.pro?.lastTrade.atIsLowerBound).length,
    linkedTotal: allTokens.filter((t) => valid(t) && t.indexStatus === 'indexed' && t.pro?.inMegafilter != null).length,
    linkedOutOfMegafilter: allTokens.filter((t) => valid(t) && t.indexStatus === 'indexed' && t.pro?.inMegafilter === false).length,
    launchpads: snapshot.launchpads ?? null,
  };
}
