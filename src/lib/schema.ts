// Validação de esquema do snapshot (sem dependências): falha alto se um campo vier faltando ou com tipo errado.
import type { CohortMeta, Token } from './metrics';
import type { RetentionRun } from './retention';

export interface Snapshot {
  generatedAt: string;
  methodology: { preRegisteredCommit: string; primary: { minLiquidityUsd: number; minTrades24h: number } };
  reconcile: null | {
    file: string; at: string; curves: number; comparable: number;
    median_rel_error: { H1: number; H2: number; H3: number };
    within_5pct: { H1: number; H2: number; H3: number };
  };
  cohorts: { meta: CohortMeta; tokens: Token[] }[];
  /** Recoleta CoinGecko Analyst dos tokens do census (V116). */
  pro?: null | { file: string; at: string; finishedAt: string; calls: number | null };
  recheck?: null | { file: string; at: string; finishedAt: string; calls: number | null };
  /** Retenção do megafilter por hora absoluta alinhada à moldura on-chain (V116). */
  retention?: null | RetentionRun;
  /** Contagem do megafilter em uma janela de 1 h (~1 dia de idade) por launchpad: moldura = índice, sem comparação on-chain. */
  launchpads?: null | { at: string; ageHours: [number, number]; rows: { dex: string; pools: number; pages: number; capped: boolean; error: string | number | null }[] };
}

const STATUSES = ['indexed', 'known_no_pools', 'not_found', 'query_failed', 'mint_unidentified'];
function req(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(`snapshot inválido: ${msg}`); }

export function validateSnapshot(s: Snapshot): Snapshot {
  req(typeof s.generatedAt === 'string', 'generatedAt');
  req(Array.isArray(s.cohorts) && s.cohorts.length > 0, 'cohorts');
  for (const c of s.cohorts) {
    const m = c.meta;
    req(Number.isInteger(m.ageDays) && m.populationN > 0 && m.drawn > 0, `meta ${m.ageDays}`);
    req(c.tokens.length <= m.drawn, `cohort ${m.ageDays}: mais tokens que sorteados`);
    for (const t of c.tokens) {
      req(STATUSES.includes(t.indexStatus), `status ${t.indexStatus}`);
      req(t.indexStatus === 'mint_unidentified' || typeof t.mint === 'string', 'mint');
      req(Array.isArray(t.pools), 'pools');
      for (const p of t.pools) req(Number.isFinite(p.reserveUsd) && Number.isFinite(p.tx24), `pool ${p.address}`);
      req(t.indexStatus !== 'indexed' || t.pools.length > 0, 'indexed sem pools');
      req(t.curveRealQuoteUsd == null || Number.isFinite(t.curveRealQuoteUsd), 'curveRealQuoteUsd');
      if (t.pro) {
        req(typeof t.pro.observedAt === 'string' && typeof t.pro.poolByAddress === 'boolean', `pro ${t.mint}`);
        for (const f of [t.pro.reserveUsd, t.pro.tx24, t.pro.launchpadCompleted]) req(['value', 'null', 'absent'].includes(f.kind), 'pro field kind');
        req(t.pro.inMegafilter === null || typeof t.pro.inMegafilter === 'boolean', 'pro inMegafilter');
        req(typeof t.pro.lastTrade.atIsLowerBound === 'boolean', 'pro lastTrade.atIsLowerBound');
        req(t.pro.tokenLookup === null || typeof t.pro.tokenLookup.classification === 'string', 'pro tokenLookup');
      }
    }
  }
  if (s.retention) for (const b of s.retention.bins) req(b.onchainCreations >= 0 && b.megafilterPoolsInExactHour >= 0 && b.megafilterPoolsInExactHour <= b.megafilterPools
    && ['legacy', 'fixed-ref', 'sliced'].includes(b.method), `bin ${b.hourStart}`);
  return s;
}
