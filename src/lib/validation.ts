// Resumo da validação da fórmula de venda, calculado dos fixtures on-chain (nada fixo no código da interface).
import first from '../../data/fixtures/pumpfun-sell-events.json';
import random from '../../data/fixtures/pumpfun-sells-random-v115.json';
import { sellFees, sellGross, OBSERVED_FEES } from './curve';

const STD_Q = 30_000_000_000n, STD_T = 279_900_000_000_000n;

export function sellValidation() {
  // Amostra 1 (08/12): eventos consecutivos em 3 slots — amostra de conveniência.
  const ev = (first as any).events as any[];
  const fee1 = ev.filter((e) => e.feeBps !== '0');
  const std1 = fee1.filter((e) => BigInt(e.vSolPost) - BigInt(e.rSolPost) === STD_Q && BigInt(e.vTokPost) - BigInt(e.rTokPost) === STD_T);
  const slots1 = new Set(ev.map((e) => e.slot));
  // Amostra 2 (V115): slots aleatórios em 7 dias.
  const rows = (random as any).rows as any[];
  const std = rows.filter((r) => r.standard);
  let grossOk = 0, feesOk = 0, outflowOk = 0, sellerCmp = 0, sellerOk = 0;
  const creatorBps = new Map<string, number>();
  for (const r of std) {
    const tok = BigInt(r.tok), g = BigInt(r.eventGross);
    const pre = { virtualToken: BigInt(r.vTokPost) - tok, virtualQuote: BigInt(r.vSolPost) + g, realToken: BigInt(r.rTokPost) - tok, realQuote: BigInt(r.rSolPost) + g };
    if (sellGross(pre, tok) === g) grossOk++;
    const f = sellFees(g, OBSERVED_FEES);
    if (f.protocol === BigInt(r.eventFee) && f.creator === BigInt(r.eventCreatorFee)) feesOk++;
    creatorBps.set(r.creatorFeeBps, (creatorBps.get(r.creatorFeeBps) ?? 0) + 1);
    const net = g - BigInt(r.eventFee) - BigInt(r.eventCreatorFee), fee = BigInt(r.eventFee);
    if (r.curveDelta != null) { const out = -BigInt(r.curveDelta); if (out === g || out === net + fee / 2n || out === net + (fee + 1n) / 2n) outflowOk++; }
    if (r.sellerIsFeePayer && r.sellsBySellerInTx === 1 && r.sellerDelta != null) { sellerCmp++; if (BigInt(r.sellerDelta) + BigInt(r.txFee) === net) sellerOk++; }
  }
  return {
    first: { events: ev.length, slots: slots1.size, mints: new Set(ev.map((e) => e.mintHex)).size, withFees: fee1.length, standardWithFees: std1.length, collectedAt: (first as any).collected_at },
    random: { sells: rows.length, blocks: new Set(rows.map((r) => r.slot)).size, standard: std.length, standardMints: new Set(std.map((r) => r.mint)).size,
      grossOk, feesOk, outflowOk, sellerCmp, sellerOk, creatorBps: [...creatorBps].sort((a, b) => b[1] - a[1]),
      nonStandard: rows.length - std.length, sampling: (random as any).sampling as string, collectedAt: (random as any).collectedAt as string },
  };
}
