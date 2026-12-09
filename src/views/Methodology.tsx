import { cohorts, snapshot, fmtDate, isLive } from '../lib/data';
import { fmtPct } from '../lib/metrics';
import { sellValidation } from '../lib/validation';

export function Methodology() {
  const rec = snapshot.reconcile;
  const v = sellValidation();
  return (
    <div className="page method">
      <div className="page-head">
        <div>
          <div className="eyebrow mono">05 · Methodology</div>
          <h1>How the sample is built, <em>and how to check it</em></h1>
        </div>
      </div>
      <ol className="pipeline">
        <li><b>Frame from the chain.</b> Every successful pump.fun launch is signed by the mint authority{' '}
          <code>TSLvdd1p…eokM</code>. We list all of its signatures inside a 24 h window through Solana RPC (<code>getSignaturesForAddress</code>).
          That gives the exact population N, without going through any index.</li>
        <li><b>Simple random sample.</b> We draw without replacement from that list, using a seeded generator. The seed and the full frame are saved.</li>
        <li><b>Identify the launch.</b> <code>getTransaction</code> checks the <code>Create</code> log. The minted token is the new mint whose bonding-curve PDA appears in the transaction.</li>
        <li><b>Read the chain.</b> From the bonding-curve account: the graduation flag (<code>complete</code>) and the real quote reserves.</li>
        <li><b>Ask the index.</b> From CoinGecko on-chain data: <code>/networks/solana/tokens/{'{mint}'}/pools</code>, which follows the token into its post-graduation pools, plus <code>reserve_in_usd</code>, 24 h transactions and the quote price.</li>
        <li><b>Classify</b> with rules fixed before collection, and report Wilson 95% intervals. Every drawn observation stays in the denominator, including ones the index cannot find.</li>
      </ol>
      <div className="two">
        <section>
          <h2>Definitions</h2>
          <dl className="defs">
            <dt>Liquidity measure Lr (pre-registered)</dt><dd>Unfinished curve: verified quote reserves, read on-chain (quote deposited × the quote price the index reports). Graduated token: the destination AMM pool's <code>reserve_in_usd</code> as reported by the index. That counts both sides of the pool and is <b>not</b> independently verified on-chain. If Lr cannot be measured, it is shown as unavailable, never as zero.</dd>
            <dt>Total reserve (index)</dt><dd>CoinGecko's <code>reserve_in_usd</code>, documented as "Total reserve in USD", summed over the token's own pools.</dd>
            <dt>Alive / Zombie / Below threshold / No token→pool link</dt><dd>Mutually exclusive. Primary thresholds: Lr ≥ $1,000 and ≥ 10 trades in 24 h. Sensitivity: L ∈ {'{100, 10,000}'}, T ∈ {'{1, 50}'}.</dd>
            <dt>No token→pool link (was "not indexed")</dt><dd>The token lookup <code>tokens/{'{mint}'}/pools</code> returned no pool{isLive() ? <>, on the Analyst API in this live re-check, in the same batch as the by-address fetch (the 8 Dec 2026 census first measured it on the public keyless API).</> : <>: first in the census (public keyless API), then again on the Analyst API for every such token, in the same minute as the by-address fetch.</>} The pool can still exist in the index and be fetched by address (<code>pools/multi</code>). The category and its place in the denominator are unchanged from the pre-registration; only the label is more precise.</dd>
            <dt>Retention (Index Retention view)</dt><dd>Pools the megafilter returns for one clock hour ÷ launches the chain recorded in that same hour. The denominator is a full count; the numerator is a measurement that changes between queries and with the counting method, so the figures are approximate and shown with the range across hours, not a confidence interval. One afternoon of queries, so no trend.</dd>
            <dt>Last trade observed</dt><dd>Latest trade in <code>trades/range</code> within the windows queried (≤ 30 days each). "None in window" is not "dead".</dd>
            <dt>Graduated</dt><dd>An independent attribute: the curve's on-chain <code>complete</code> flag. It is not a survival category.</dd>
            <dt>Excluded</dt><dd>Failed transactions; transactions with no creation log; a mint that cannot be identified unambiguously; failed queries. Each exclusion is listed with its reason.</dd>
          </dl>
        </section>
        <section>
          <h2>Reconciliation of <code>reserve_in_usd</code></h2>
          {rec ? (
            <table className="sens-table">
              <thead><tr><th>Hypothesis for reserve_in_usd</th><th>Median error</th><th>Within 5%</th></tr></thead>
              <tbody>
                <tr><td>H1 · real token + real quote, at marginal price</td><td className="mono">{fmtPct(rec.median_rel_error.H1)}</td><td className="mono">{rec.within_5pct.H1}/{rec.comparable}</td></tr>
                <tr><td>H2 · virtual reserves on both sides</td><td className="mono">{fmtPct(rec.median_rel_error.H2)}</td><td className="mono">{rec.within_5pct.H2}/{rec.comparable}</td></tr>
                <tr><td>H3 · real quote only</td><td className="mono">{fmtPct(rec.median_rel_error.H3)}</td><td className="mono">{rec.within_5pct.H3}/{rec.comparable}</td></tr>
              </tbody>
            </table>
          ) : <p className="dim">No reconciliation in this snapshot.</p>}
          <p className="small dim">{rec ? `${rec.comparable} curves, ${fmtDate(rec.at)}.` : ''} The index's figure is consistent with total value held in the pool. It is not an error; it measures something different from verified quote reserves.</p>
          <h2>Sell simulation: how it was checked</h2>
          <table className="sens-table">
            <thead><tr><th>Check</th><th>Result</th></tr></thead>
            <tbody>
              <tr><td>Sample 1 · {v.first.events} consecutive sells in {v.first.slots} slots ({fmtDate(v.first.collectedAt)}), convenience sample</td><td className="mono">{v.first.withFees} with fees, {v.first.standardWithFees} on standard curves · gross and fees exact on all {v.first.withFees}</td></tr>
              <tr><td>Sample 2 · {v.random.sells} sells from {v.random.blocks} random slots over 7 days · standard curves</td><td className="mono">{v.random.standard} sells, {v.random.standardMints} curves</td></tr>
              <tr><td>Gross from the pre-trade state (constant product)</td><td className="mono">{v.random.grossOk}/{v.random.standard} exact</td></tr>
              <tr><td>Fees with 0.95% + 0.30%</td><td className="mono">{v.random.feesOk}/{v.random.standard} exact · creator fee seen: {v.random.creatorBps.map(([b, n]) => `${Number(b) / 100}% ×${n}`).join(', ')}</td></tr>
              <tr><td>Lamports leaving the curve account (transaction metadata, independent of the event)</td><td className="mono">{v.random.outflowOk}/{v.random.standard} explained</td></tr>
              <tr><td>Seller's lamport change = net (only when the seller pays nothing else in the transaction)</td><td className="mono">{v.random.sellerOk}/{v.random.sellerCmp} exact</td></tr>
            </tbody>
          </table>
          <p className="small dim">
            The pre-trade state is reconstructed from the post-trade state the event reports, so the gross check tests the formula against the
            program's own accounting. The lamport check is independent. Most sellers also pay a trading bot or a tip in the same transaction, so
            they receive less than the simulated net. That is not modelled. {v.random.nonStandard} sells on other curve variants (non-standard
            virtual reserves, other quote tokens or other fee settings) are not covered, and the simulator does not run on them.
          </p>
          <h2>{isLive() ? 'Sample (drawn on-chain, re-observed live)' : 'Private snapshot'}</h2>
          <div className="sens-wrap"><table className="sens-table">
            <thead><tr><th>Cohort</th><th>Window (UTC)</th><th>N</th><th>Seed</th></tr></thead>
            <tbody>{cohorts.map((c) => <tr key={c.meta.ageDays}><td className="mono">{c.meta.ageDays}d</td><td className="mono small">{fmtDate(c.meta.windowStart)} →<br />{fmtDate(c.meta.windowEnd)}</td><td className="mono">{c.meta.populationN.toLocaleString('en-US')}</td><td className="mono">{c.meta.seed}</td></tr>)}</tbody>
          </table></div>
          <p className="small dim">Source: {cohorts[0].meta.source}. The pre-registration is commit 813715b, timestamped before any data was read.{isLive() && ' The sample file (data/chain-sample.json) holds only chain data: signatures, mints and curve addresses.'}</p>
        </section>
      </div>
    </div>
  );
}
