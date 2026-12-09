import { useMemo } from 'react';
import { go } from '../App';
import { CoverageDots, Dumbbell, StackedCohorts, CIBar } from '../components/charts';
import { cohorts, snapshot, summaries, isLive, fmtDate, sellAggregate, curveVsIndex, retentionView } from '../lib/data';
import { HistoricalFindings } from '../components/Historical';
import { fmtPct, fmtUsd, proportion, PRIMARY } from '../lib/metrics';

export function Observatory() {
  const s = useMemo(() => summaries(), []);
  const launches = cohorts.reduce((a, c) => a + c.meta.populationN, 0);
  const drawn = cohorts.reduce((a, c) => a + c.meta.drawn, 0);
  const valid = s.reduce((a, c) => a + c.valid, 0);
  const indexed = s.reduce((a, c) => a + c.indexed.k, 0);
  const disp = s.reduce((a, c) => a + c.displayedAtLeast.k, 0);
  const ver = s.reduce((a, c) => a + c.verifiedAtLeast.k, 0);
  const grads = s.reduce((a, c) => a + c.graduated.k, 0);
  const gradNoDest = s.reduce((a, c) => a + c.graduatedWithoutDestination, 0);
  const oldest = s[s.length - 1], youngest = s[0];
  const rec = snapshot.reconcile;
  const agg = useMemo(() => sellAggregate(), []);
  const cv = useMemo(() => curveVsIndex(), []);
  const notIndexed = valid - indexed;
  const rv = useMemo(() => retentionView(), []);
  const L = PRIMARY.minLiquidityUsd;

  return (
    <div className="page">
      <section className="hero">
        <div className="eyebrow mono">Fig. 0 · pump.fun · Solana · {cohorts.length} random cohorts · {isLive() ? 'live re-observation' : 'private snapshot'}</div>
        <h1>Follow the token beyond the launchpad.<br /><em>See what the index misses.</em></h1>
        <p className="thesis">Most launchpad studies start from the index. <b>We start from the chain.</b></p>
        <ol className="pipeline" aria-label="How every number on this page is made">
          <li><span className="step mono">1 · Solana</span><b>{drawn} launches drawn at random</b> from {launches.toLocaleString('en-US')} pump.fun creations signed on-chain</li>
          <li><span className="step mono idx">2 · CoinGecko API</span><b>The same tokens, looked up live</b> in the on-chain index, including the ones it no longer returns</li>
          <li><span className="step mono both">3 · Same moment</span><b>Two readings side by side:</b> the index's total reserve vs the SOL actually in the curve</li>
        </ol>
        <div className="contrast" role="group" aria-label="Headline comparison">
          <div className="side index">
            <div className="big-n mono">{cv.indexAtLeast}<span>/{cv.n}</span></div>
            <div>unfinished bonding curves the <b>index</b> reports with ≥ ${L.toLocaleString('en-US')} of total reserve</div>
          </div>
          <div className="vs mono">vs</div>
          <div className="side chain">
            <div className="big-n mono">{cv.chainAtLeast}<span>/{cv.n}</span></div>
            <div>hold ≥ ${L.toLocaleString('en-US')} of quote reserves on <b>Solana</b> (largest: {fmtUsd(cv.chainMax)})</div>
          </div>
        </div>
        {cv.indexUsd > 0 && (() => {
          const q = Math.min(1, cv.quoteUsd / cv.indexUsd);
          return (
            <figure className="composition" aria-label="What the index's total reserve is made of">
              <figcaption className="mono small">What the index's total reserve is made of · all {cv.n} curves above, summed</figcaption>
              <div className="comp-bar" role="img" aria-label={`${fmtPct(q)} SOL deposited, ${fmtPct(1 - q)} everything else`}>
                <span className="rest" style={{ width: `${(1 - q) * 100}%` }}>{fmtUsd(cv.indexUsd - cv.quoteUsd)} · mostly the launch token's own unsold supply, valued at the marginal price</span>
                <span className="sol" style={{ width: `${Math.max(q * 100, 0.6)}%` }} />
              </div>
              <div className="comp-legend mono small"><span className="i">■ index total reserve {fmtUsd(cv.indexUsd)}</span><span className="c">■ SOL actually deposited (read on Solana) {fmtUsd(cv.quoteUsd)} = {fmtPct(q)}</span></div>
            </figure>
          );
        })()}
        <p className="lede">
          Same curves, same moment, same threshold. The two numbers measure different things, and both are correct. The index's
          total reserve is mostly the launch token's own unsold supply. The quote reserve is the SOL (or other quote asset)
          actually deposited, read from the curve account. Pick any token below and check it yourself.
        </p>
        <div className="naive mono small" role="note">
          <span><b>{drawn}</b> random draws · <b>{valid}</b> valid ({drawn - valid} excluded by rule)</span>
          <span><b>{indexed}</b> found by the token lookup · <b>{notIndexed}</b> without a token→pool link ({fmtPct(notIndexed / valid)}){rv.pro && <>; {rv.unlinkedByAddress}/{notIndexed} of those pools are still returned by address</>}. Not "no liquidity"</span>
          <span><b>{cv.n}</b> unfinished curves (above) · <b>{cv.graduated}</b> graduated, of which {cv.graduatedAmmAtLeast} have an AMM pool ≥ ${L.toLocaleString('en-US')} as reported by the index</span>
        </div>
        <div className="methods-strip mono small">
          <span><b>{launches.toLocaleString('en-US')}</b> launches found on-chain in {cohorts.length} separate 24 h windows ({cohorts.map((c) => c.meta.ageDays + 'd').join(' / ')} before the 8 Dec 2026 draw), not 30 continuous days</span>
          <span><b>{valid}</b> valid random draws ({drawn - valid} excluded by rule)</span>
          <span><b>{fmtPct(indexed / valid)}</b> found by the token lookup</span>
          <span className="src">Index data: CoinGecko on-chain API <code>/tokens/{'{mint}'}/pools</code> · Chain: Solana RPC</span>
        </div>
      </section>
      <HistoricalFindings />

      <section className="finding">
        <header>
          <span className="num mono">F1</span>
          <div>
            <h2>Reported reserve and verified quote reserves measure different things</h2>
            <p>
              For an unfinished bonding curve, the index's <code>reserve_in_usd</code> ("Total reserve in USD") matches the curve's
              real holdings on both sides, valued at the marginal price. That is mostly the launch token's own unsold supply.
              The quote asset deposited in the curve is a separate, much smaller number, and it is an upper bound for all holders together. Here are both measures, cohort by
              cohort, for tokens the index returns.
            </p>
          </div>
        </header>
        <div className="finding-body two">
          <div>
            <div className="legend inline">
              <span><i className="sw" style={{ background: 'var(--index)' }} />Index: total reserve ≥ ${L.toLocaleString('en-US')}</span>
              <span><i className="sw" style={{ background: 'var(--chain)' }} />Lr ≥ ${L.toLocaleString('en-US')} (curve: on-chain quote; graduated: index AMM reserve)</span>
              <span className="dim">bars = 95% Wilson CI</span>
            </div>
            <Dumbbell data={s} threshold={L} />
          </div>
          <aside className="evidence">
            {rec && (
              <>
                <div className="ev-title mono">RECONCILIATION · {fmtDate(rec.at)}</div>
                <p>
                  {rec.comparable} curves read on-chain and from the index within seconds of each other. <b>Real two-sided
                  holdings at marginal price</b> reproduce <code>reserve_in_usd</code> with a median error of{' '}
                  <b className="mono">{fmtPct(rec.median_rel_error.H1)}</b> ({rec.within_5pct.H1}/{rec.comparable} within 5%).
                  The "virtual reserves" hypothesis misses by a median of {fmtPct(rec.median_rel_error.H2, 0)}.
                </p>
                <p className="dim">This is a difference between two concepts, not an index error.</p>
              </>
            )}
            {agg.curves > 0 && (
              <>
                <div className="ev-title mono">SELL-BACK BOUND · {fmtDate(agg.readTo)}</div>
                <p>
                  On <b>{agg.curves}</b> standard SOL curves, read on-chain and from the index in the same seconds, the index reports{' '}
                  <b className="index-t mono">{fmtUsd(agg.indexUsdAtRead)}</b> of total reserve. Selling back every token ever bought
                  from these curves would pay out at most <b className="chain-t mono">{agg.netSol.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} SOL</b>{' '}
                  after fees{agg.solMedian != null && <> (≈ {fmtUsd(agg.netSol * agg.solMedian)} at the median SOL price these pools report)</>}.
                </p>
                <p className="dim small">
                  That is the verified quote reserve minus fees: on a constant-product curve the total is the same in one sale or
                  many. It is an upper bound for all holders together, not what any single holder would receive.
                </p>
              </>
            )}
            <button className="btn" onClick={() => go('auditor', { sort: 'gap' })}>Inspect every token →</button>
          </aside>
        </div>
      </section>

      <section className="finding">
        <header>
          <span className="num mono">F2</span>
          <div>
            <h2>Older launches more often lose their token→pool link</h2>
            <p>
              In the {youngest.meta.ageDays}-day cohort, the token lookup (<code>tokens/{'{mint}'}/pools</code>) returns no pool for{' '}
              {fmtPct(1 - youngest.indexed.p)} of sampled launches; in the {oldest.meta.ageDays}-day cohort, for {fmtPct(1 - oldest.indexed.p)}.
              {rv.pro && <> The pools have not vanished: fetched by curve address, {rv.unlinkedByAddress} of {rv.unlinked.length} come back
              ({fmtDate(rv.pro.at)}).</>} A study that starts from the token lookup never sees them, so we keep them in the denominator.
              Different groups observed once, so this does not show that age causes it.{rv.pro && rv.linkedTotal > 0 && <> This is a narrower gap than the
              megafilter's: of the {rv.linkedTotal} draws that still have a token→pool link, {rv.linkedOutOfMegafilter} are also missing from the
              megafilter (<a href="#/retention">Index Retention</a>). The two are different lookups and are not added together.</>}
            </p>
          </div>
        </header>
        <div className="finding-body two">
          <CoverageDots data={s} />
          <aside className="evidence">
            {s.map((c) => (
              <CIBar key={c.meta.ageDays} p={proportion(c.valid - c.indexed.k, c.valid)} color="var(--c-ni)"
                label={`${c.meta.ageDays}d · no token→pool link`} />
            ))}
            <button className="btn" onClick={() => go('auditor', { status: 'not_indexed' })}>See these tokens →</button>
          </aside>
        </div>
      </section>

      <section className="finding">
        <header>
          <span className="num mono">F3</span>
          <div>
            <h2>Where the sampled launches stand, by cohort</h2>
            <p>
              Each token falls into exactly one category, using thresholds fixed before any data was collected (liquidity measure Lr ≥
              ${L.toLocaleString('en-US')}, ≥ {PRIMARY.minTrades24h} trades in 24 h). "0 alive" is a sample result, not a certainty: with
              n = 100, the 95% upper bound is still {fmtPct(oldest.categories.alive.hi)}.
            </p>
          </div>
        </header>
        <div className="finding-body two">
          <StackedCohorts data={s} onPick={(d) => go('explorer', { cohort: String(d) })} />
          <aside className="evidence">
            <div className="ev-title mono">GRADUATION · INDEPENDENT ATTRIBUTE</div>
            {s.map((c) => <CIBar key={c.meta.ageDays} p={c.graduated} color="var(--chain)" label={`${c.meta.ageDays}d · bonding curve complete`} />)}
            <p className="dim small">
              {grads} graduated in total; the destination pool was found in the index for {grads - gradNoDest}. Graduating
              does not mean surviving, so it is not one of the categories.
            </p>
            <button className="btn" onClick={() => go('explorer')}>Change the definitions →</button>
          </aside>
        </div>
      </section>
    </div>
  );
}
