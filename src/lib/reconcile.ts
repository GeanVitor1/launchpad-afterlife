// Reconciliação ao vivo (compartilhada por servidor e cliente). Mesmas hipóteses de poc/reconcile.mjs, comparadas com
// reserve_in_usd lido nos MESMOS segundos da leitura on-chain:
//   H1 = estoque real dos dois lados a preço marginal; H2 = reservas virtuais dos dois lados; H3 = só o quote real.
import type { Token } from './metrics';

type H = { H1: number; H2: number; H3: number };
export interface ReconcileSummary { comparable: number; medianRelError: H; within5pct: H }
const median = (a: number[]) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

export function reconcileTokens(tokens: Token[]): ReconcileSummary {
  const e: { H1: number[]; H2: number[]; H3: number[] } = { H1: [], H2: [], H3: [] };
  for (const t of tokens) {
    const c = t.curve;
    if (!c || c.complete || !c.indexReserveUsdAtRead || t.baseInventoryUsd == null) continue;
    const tok = (x: string) => Number(x) / 10 ** c.baseDecimals, q = (x: string) => (Number(x) / 10 ** c.quoteDecimals) * c.quoteUsd;
    if (!(tok(c.rTok) > 0)) continue;
    const pBase = t.baseInventoryUsd / tok(c.rTok), ref = c.indexReserveUsdAtRead;
    e.H1.push(Math.abs(t.baseInventoryUsd + q(c.rQuote) - ref) / ref);
    e.H2.push(Math.abs(tok(c.vTok) * pBase + q(c.vQuote) - ref) / ref);
    e.H3.push(Math.abs(q(c.rQuote) - ref) / ref);
  }
  const w = (a: number[]) => a.filter((x) => x <= 0.05).length;
  return { comparable: e.H1.length, medianRelError: { H1: median(e.H1), H2: median(e.H2), H3: median(e.H3) }, within5pct: { H1: w(e.H1), H2: w(e.H2), H3: w(e.H3) } };
}
