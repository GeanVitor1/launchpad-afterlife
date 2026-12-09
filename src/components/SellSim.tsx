import { useState } from 'react';
import { quoteSellShare, simEligibility, circulatingFromCurve, INITIAL_REAL_TOKEN, OBSERVED_FEES, type SnapshotCurve } from '../lib/curve';
import { fmtUsd } from '../lib/metrics';
import { fmtDate } from '../lib/data';

const SHARES: [bigint, string][] = [[100n, '1%'], [1_000n, '10%'], [5_000n, '50%'], [10_000n, '100%']];

function fmtQuote(raw: bigint, decimals: number): string {
  const v = Number(raw) / 10 ** decimals;
  if (v === 0) return '0';
  if (v < 0.0001) return v.toExponential(2);
  return v.toLocaleString('en-US', { maximumFractionDigits: 4 });
}
function fmtTokens(raw: bigint, decimals: number): string {
  const v = Number(raw) / 10 ** decimals;
  return v >= 1e6 ? `${(v / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 })} M` : v.toLocaleString('en-US', { maximumFractionDigits: 0 });
}
const pct = (x: number) => `${(x * 100).toLocaleString('en-US', { maximumFractionDigits: x < 0.01 ? 2 : 1 })}%`;

/** Simulação de venda com a matemática do protocolo. Sem transação, sem carteira, não é recomendação. */
export function SellSim({ curve }: { curve: SnapshotCurve | null | undefined }) {
  const [share, setShare] = useState<bigint>(1_000n);
  const e = simEligibility(curve);
  if (!e.ok || !curve) {
    return (
      <section className="sellsim off" aria-label="Sell simulation">
        <div className="sim-head"><b>Sell simulation</b><span className="tag">not available</span></div>
        <p className="dim small">{e.ok ? '' : e.reason}</p>
      </section>
    );
  }
  const s = e.state;
  const circ = circulatingFromCurve(s, INITIAL_REAL_TOKEN);
  const q = quoteSellShare(s, share);
  const usd = (raw: bigint) => (Number(raw) / 10 ** curve.quoteDecimals) * curve.quoteUsd;
  const sym = curve.quoteSymbol ?? 'SOL';
  return (
    <section className="sellsim" aria-label="Sell simulation">
      <div className="sim-head"><b>Sell simulation</b><span className="tag">protocol math · no transaction</span></div>
      {circ === 0n ? (
        <p className="dim small">No tokens have been bought from this curve yet, so there is nothing to sell back. Verified quote reserves: {fmtQuote(s.realQuote, curve.quoteDecimals)} {sym}.</p>
      ) : (
        <>
          <div className="seg-group" role="group" aria-label="Share of circulating supply to sell">
            <span className="dim small">Sell</span>
            {SHARES.map(([v, l]) => <button key={l} className={share === v ? 'on' : ''} aria-pressed={share === v} onClick={() => setShare(v)}>{l}</button>)}
          </div>
          <p className="dim small sim-cap">of the {fmtTokens(circ, curve.baseDecimals)} tokens bought from the curve so far</p>
          <dl className="sim-grid mono">
            <dt>Gross from the curve</dt><dd>{fmtQuote(q.gross, curve.quoteDecimals)} {sym}</dd>
            <dt>Protocol fee ({Number(OBSERVED_FEES.protocolBps) / 100}%)</dt><dd>−{fmtQuote(q.protocolFee, curve.quoteDecimals)} {sym}</dd>
            <dt>Creator fee ({Number(OBSERVED_FEES.creatorBps) / 100}%)</dt><dd>−{fmtQuote(q.creatorFee, curve.quoteDecimals)} {sym}</dd>
            <dt className="strong">Net to seller</dt><dd className="strong chain-t">{fmtQuote(q.net, curve.quoteDecimals)} {sym} · {fmtUsd(usd(q.net))}</dd>
            <dt title="1 − average execution price ÷ starting marginal price, before fees. For the constant-product curve this equals tokens sold ÷ (virtual token reserve + tokens sold). The price after the sale is lower still.">Price impact (avg. vs. starting price, before fees)</dt><dd>{pct(q.priceImpact)}</dd>
            <dt>Verified quote reserves</dt><dd>{fmtQuote(s.realQuote, curve.quoteDecimals)} {sym}</dd>
            <dt className="index-t">Index · total reserve, same moment</dt><dd className="index-t">{fmtUsd(curve.indexReserveUsdAtRead ?? null)}</dd>
          </dl>
          <p className="dim small">
            Each option is one sale of that share of all tokens bought from the curve so far (the sum of every holder's balance,
            including any burned or locked). Selling 100% returns the curve to its starting point, so all holders together, in one
            sale or many, receive at most the verified quote reserve minus fees. A single holder's sale is smaller. Trading bots and
            aggregators often charge their own fee on top, which is not included.
          </p>
        </>
      )}
      <p className="dim small sim-limits">
        Curve state read {fmtDate(curve.readAt)} via Solana RPC. USD uses {sym} at {fmtUsd(curve.quoteUsd)}, the quote price the index reports for this
        pool (it varies between pools). The formula matched every standard-curve sell in a random 7-day sample; the fees assume a 0.30% creator fee, which most but not all
        of those curves charged (see Methodology). Fees can change. Standard SOL curves only. Simulation, not a quote, not a transaction, not advice.
      </p>
    </section>
  );
}
