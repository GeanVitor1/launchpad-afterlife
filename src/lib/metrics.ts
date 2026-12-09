// Núcleo de cálculo do Launchpad Afterlife — implementa a METODOLOGIA v2 pré-registrada (commit 813715b).
// Puro (sem I/O): usado pelo pipeline, pela interface e pelos testes. Nenhum número da interface é fixo no código.

export type IndexStatus =
  | 'indexed'          // CoinGecko devolve ≥1 pool próprio do token
  | 'known_no_pools'   // token existe no índice, mas a lista de pools vem vazia
  | 'not_found'        // índice responde 404 para o mint
  | 'query_failed'     // consulta falhou (429, 5xx…) — dado indisponível, NÃO é zero
  | 'mint_unidentified'; // transação de criação válida, mas o mint não foi identificado com segurança

export interface Pool {
  address: string;
  dex: string;
  reserveUsd: number;   // reserve_in_usd (CoinGecko: "Total reserve in USD")
  tx24: number;         // buys + sells em 24 h
  isOwnCurve: boolean;  // é a bonding curve deste token
}

export interface Token {
  mint: string | null;
  cohort: number;            // idade em dias na observação (1, 7, 30)
  createdAt: string;
  signature: string;
  bondingCurve: string | null;
  curveExists: boolean | null;
  graduated: boolean | null; // flag `complete` on-chain (null = não lida)
  indexStatus: IndexStatus;
  pools: Pool[];             // apenas pools PRÓPRIOS do token
  curveRealQuoteUsd: number | null; // reserva de quote depositada na curva × preço (on-chain × CoinGecko)
  observedAt: string;
  quoteSymbol?: string | null;
  baseInventoryUsd?: number | null; // estoque não vendido do token na curva × preço marginal (reconciliação)
  reconciledAt?: string | null;
  /** Estado on-chain da curva lido na reconciliação (unidades brutas como string), só quando legível. */
  curve?: { vTok: string; vQuote: string; rTok: string; rQuote: string; baseDecimals: number; quoteDecimals: number;
    quoteUsd: number; quoteSymbol: string | null; quoteAddress: string | null; complete: boolean; readAt: string;
    /** reserve_in_usd do pool da curva lido no índice nos MESMOS segundos da leitura on-chain (reconciliação). */
    indexReserveUsdAtRead?: number | null } | null;
  /** Recoleta CoinGecko Analyst (V116): estado do pool por endereço, megafilter, última negociação. */
  pro?: import('./retention').ProObservation | null;
}

export interface Thresholds { minLiquidityUsd: number; minTrades24h: number }
export const PRIMARY: Thresholds = { minLiquidityUsd: 1000, minTrades24h: 10 };
export const SENSITIVITY_LIQUIDITY = [100, 1000, 10000] as const;
export const SENSITIVITY_TRADES = [1, 10, 50] as const;

export type Category = 'alive' | 'zombie' | 'no_liquidity' | 'not_indexed' | 'invalid';
export const CATEGORY_ORDER: Exclude<Category, 'invalid'>[] = ['alive', 'zombie', 'no_liquidity', 'not_indexed'];

/** Liquidez reportada pelo indexador: soma de reserve_in_usd dos pools próprios. null se não indexado. */
export function displayedLiquidity(t: Token): number | null {
  if (t.indexStatus !== 'indexed') return null;
  return t.pools.reduce((a, p) => a + p.reserveUsd, 0);
}

/**
 * Liquidez verificada (Lr): pools AMM → reserve_in_usd; bonding curve não concluída → quote real depositado.
 * null quando não é possível verificar (não indexado, ou curva ativa sem leitura de quote) — nunca vira zero por omissão.
 */
export function verifiedLiquidity(t: Token): number | null {
  if (t.indexStatus !== 'indexed') return null;
  const amm = t.pools.filter((p) => !p.isOwnCurve).reduce((a, p) => a + p.reserveUsd, 0);
  const hasCurve = t.pools.some((p) => p.isOwnCurve);
  if (hasCurve && t.graduated === false) {
    if (t.curveRealQuoteUsd == null) return null;
    return amm + t.curveRealQuoteUsd;
  }
  return amm;
}

export function trades24h(t: Token): number | null {
  return t.indexStatus === 'indexed' ? t.pools.reduce((a, p) => a + p.tx24, 0) : null;
}

export function classify(t: Token, th: Thresholds = PRIMARY): Category {
  if (t.indexStatus === 'mint_unidentified' || t.indexStatus === 'query_failed') return 'invalid';
  if (t.indexStatus !== 'indexed') return 'not_indexed';
  const lr = verifiedLiquidity(t);
  if (lr == null) return 'invalid';
  if (lr < th.minLiquidityUsd) return 'no_liquidity';
  const tx = trades24h(t) ?? 0;
  return tx < th.minTrades24h ? 'zombie' : 'alive';
}

/** Graduado sem pool de destino no índice: curva concluída on-chain e nenhum pool próprio além da curva. */
export function graduatedWithoutDestination(t: Token): boolean {
  return t.graduated === true && !t.pools.some((p) => !p.isOwnCurve);
}

/** Intervalo de Wilson (95% por padrão). Para k = 0, n = 100 → [0, ~0,037]. */
export function wilson(k: number, n: number, z = 1.959964): [number, number] {
  if (n <= 0) return [NaN, NaN];
  const p = k / n, z2 = z * z, d = 1 + z2 / n;
  const c = (p + z2 / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

export interface Proportion { k: number; n: number; p: number; lo: number; hi: number }
export function proportion(k: number, n: number): Proportion {
  const [lo, hi] = wilson(k, n);
  return { k, n, p: n ? k / n : NaN, lo, hi };
}

export interface CohortMeta {
  ageDays: number; windowStart: string; windowEnd: string; populationN: number; failedTx: number;
  drawn: number; seed: number; observedAt: string; source: string;
}

export interface CohortSummary {
  meta: CohortMeta;
  valid: number;
  invalid: number;
  categories: Record<Exclude<Category, 'invalid'>, Proportion>;
  graduated: Proportion;
  graduatedWithoutDestination: number;
  indexed: Proportion;                  // cobertura: indexados ÷ válidos
  displayedAtLeast: Proportion;         // entre indexados: reserve_in_usd ≥ limiar
  verifiedAtLeast: Proportion;          // entre indexados: Lr ≥ limiar
  zeroTrades: Proportion;               // entre indexados
}

export function summarize(meta: CohortMeta, tokens: Token[], th: Thresholds = PRIMARY): CohortSummary {
  const valid = tokens.filter((t) => classify(t, th) !== 'invalid');
  const n = valid.length;
  const count = (c: Category) => valid.filter((t) => classify(t, th) === c).length;
  const idx = valid.filter((t) => t.indexStatus === 'indexed');
  return {
    meta, valid: n, invalid: tokens.length - n,
    categories: {
      alive: proportion(count('alive'), n), zombie: proportion(count('zombie'), n),
      no_liquidity: proportion(count('no_liquidity'), n), not_indexed: proportion(count('not_indexed'), n),
    },
    graduated: proportion(valid.filter((t) => t.graduated === true).length, n),
    graduatedWithoutDestination: valid.filter(graduatedWithoutDestination).length,
    indexed: proportion(idx.length, n),
    displayedAtLeast: proportion(idx.filter((t) => (displayedLiquidity(t) ?? 0) >= th.minLiquidityUsd).length, idx.length),
    verifiedAtLeast: proportion(idx.filter((t) => (verifiedLiquidity(t) ?? -1) >= th.minLiquidityUsd).length, idx.length),
    zeroTrades: proportion(idx.filter((t) => trades24h(t) === 0).length, idx.length),
  };
}

export const fmtPct = (x: number, digits = 1) => (Number.isFinite(x) ? `${(x * 100).toFixed(digits)}%` : '—');
export const fmtUsd = (x: number | null | undefined) =>
  x == null || !Number.isFinite(x) ? '—' : x >= 1000 ? `$${Math.round(x).toLocaleString('en-US')}` : x >= 1 ? `$${x.toFixed(2)}` : x > 0 ? `<$1` : '$0';
