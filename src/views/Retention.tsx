import { useMemo } from 'react';
import { go } from '../App';
import { retentionView, fmtDate, short, isLive } from '../lib/data';
import { historicalEnabled } from '../components/Historical';
import { fmtPct } from '../lib/metrics';
import { RESERVE_STATE_LABEL, LOOKUP_LABEL, latestPerHour, stability, type LookupClass, type ReserveState, type BinSummary, type RetentionBin } from '../lib/retention';

const fmtH = (h: number) => (h >= 48 ? `${(h / 24).toFixed(1)} d` : `${Math.round(h)} h`);

export function Retention() {
  const v = useMemo(() => retentionView(), []);
  if (!v.pro || !v.run) {
    return (
      <div className="page"><div className="page-head"><div>
        <div className="eyebrow mono">04 · Index Retention</div>
        <h1>What the index still shows</h1>
        <p className="lede">This data set has no CoinGecko Analyst retention query, so there is nothing to show here. Nothing is estimated in its place.</p>
      </div></div></div>
    );
  }
  const bins = latestPerHour(v.run.bins.filter((b) => b.error == null && b.onchainCreations > 0));
  const stab = stability(v.run.bins);
  const [young, week, month] = [v.bins.find((b) => b.cohort === 1), v.bins.find((b) => b.cohort === 7), v.bins.find((b) => b.cohort === 30)];
  const pct = (r: number) => fmtPct(r, r < 0.01 ? 1 : 0);
  const queries = v.run.bins.map((b) => b.queriedAt).sort();
  const assoc = v.association, c7 = assoc.byCohort.find((c) => c.cohort === 7);
  const sampleQueried = v.per.some((p) => p.sample.n > 0), assocQueried = assoc.byCohort.some((c) => c.n > 0);
  const driftMax = v.drift.length ? Math.max(...v.drift.map((d) => (d.fixed - d.legacy) / d.onchain)) : null;
  return (
    <div className="page retention">
      <div className="page-head">
        <div>
          <div className="eyebrow mono">04 · Index Retention · pump.fun</div>
          <h1>What the index <em>still shows</em></h1>
          <p className="lede">
            Every pump.fun launch is on the chain. For the same clock hours, we ask the index for the pools it lists.
            {young && <> Of launches {span(young.ageRange)} old, it returns {pct(young.ratio)}: about 1 in{' '}
              {Math.round(1 / (1 - young.ratio))} is already missing.</>}
            {week && <> A week later, {pct(week.ratio)} are returned</>}{month && <>; after a month, {pct(month.ratio)}</>}.
            The missing pools still exist and can be fetched by address.
          </p>
        </div>
      </div>
      <div className="methods-strip mono small">
        <span><b>Denominator</b> · launches signed by the pump.fun mint authority in that exact hour (Solana RPC)</span>
        <span><b>Index</b> · CoinGecko Analyst <code>/onchain/pools/megafilter?dexes=pump-fun</code>, all pages, window re-anchored to the server clock on every page</span>
        <span><b>{isLive() ? 'Live query' : 'One afternoon'}</b> · {isLive() ? `${v.run.bins.length} clock hours` : `${v.run.files.length} runs over the same hours`}, {fmtDate(queries[0])} to {fmtDate(queries[queries.length - 1])}; not a time series</span>
        <span><b>Why pools drop out</b> · unknown; no documented rule was found</span>
      </div>

      <section className="finding">
        <header>
          <span className="num mono">R1</span>
          <div>
            <h2>The fading frame</h2>
            <p>One point per clock hour: launches the chain recorded in that hour, and the share the megafilter returns for the same hour. Hollow
              points are the youngest hours of each window. Below, the same hours as bars: dashed outline = launches on-chain, fill = pools
              returned. The groups are different hours of different days, so they are not one survival curve. Counts are approximate
              (see "What this cannot tell you").</p>
          </div>
        </header>
        <AgeScatter bins={bins} />
        <div className="fade-row">
          {v.bins.map((b) => <FadePanel key={b.cohort} s={b} bins={bins.filter((x) => x.cohort === b.cohort && x.mode === 'spread')} />)}
        </div>
      </section>

      {sampleQueried ? (<section className="finding">
        <header>
          <span className="num mono">R2</span>
          <div>
            <h2>The same story, token by token</h2>
            <p>The random draws from the census. Each dot is one launch. We looked for it in the megafilter (a ±1 min window around its on-chain
              creation) and fetched its pool directly by address (<code>pools/multi</code>). Click a dot to open it in the Auditor.</p>
          </div>
        </header>
        <div className="legend inline small">
          <span><i className="dotk in" />returned by the megafilter</span>
          <span><i className="dotk out" />missing from the megafilter, pool still returned by address</span>
          <span><i className="dotk gone" />pool not returned at all</span>
          <span><i className="dotk na" />not queried</span>
        </div>
        <div className="dot-row">
          {v.per.map((c) => (
            <article key={c.ageDays} className="dot-card">
              <div className="mono small dim">{c.ageDays}-day census cohort{c.ageAtQueryDays != null && <> · {c.ageAtQueryDays.toFixed(1)}–{(c.ageAtQueryDays + 1).toFixed(1)} d old at query</>}</div>
              <div className="dotgrid" role="img" aria-label={`${c.sample.megafilter.k} of ${c.sample.n} returned by the megafilter`}>
                {c.tokens.map((t) => {
                  const p = t.pro, cls = !p || p.inMegafilter == null ? 'na' : p.inMegafilter ? 'in' : p.poolByAddress ? 'out' : 'gone';
                  return <button key={t.signature} className={`dot ${cls}`} title={`${short(t.mint ?? t.signature, 5)} · ${cls === 'in' ? 'in megafilter' : cls === 'out' ? 'not in megafilter; pool returned by address' : cls === 'gone' ? 'pool not returned' : 'not queried'}`}
                    onClick={() => t.mint && go('auditor', { mint: t.mint })} aria-label={`token ${short(t.mint ?? t.signature, 5)}, ${cls}`} />;
                })}
              </div>
              <dl className="dot-stats mono small">
                <dt>Megafilter</dt><dd className="index-t">{c.sample.megafilter.k}/{c.sample.n} · {fmtPct(c.sample.megafilter.p)} <span className="dim">(95% CI {fmtPct(c.sample.megafilter.lo)}–{fmtPct(c.sample.megafilter.hi)})</span></dd>
                <dt>By address</dt><dd className="chain-t">{c.sample.byAddress.k}/{c.sample.n}</dd>
              </dl>
            </article>
          ))}
        </div>
      </section>) : <NotLive id="R2" title="The same story, token by token" what="a ±1 min megafilter window per draw" />}

      <div className="two-col">
        <section className="finding">
          <header>
            <span className="num mono">R3</span>
            <div>
              <h2>Still there, just not linked</h2>
              <p>{isLive() ? 'In this live re-check (Analyst API)' : 'In the census (public keyless API)'}, the token lookup (<code>tokens/{'{mint}'}/pools</code>) returned no pool for {v.unlinked.length} draws.
                {v.lookupAt.length > 0 && <> {isLive() ? "The lookup ran" : "We repeated that lookup for each of them on the Analyst API"} ({fmtDate(v.lookupAt[0])}), in the same minute
                as fetching their pools by address.</>} By address, {v.unlinkedByAddress}/{v.unlinked.length} pools come back, {v.unlinkedSameMint}/{v.unlinked.length} with
                the same mint and {v.unlinkedPumpFun}/{v.unlinked.length} on pump.fun.</p>
            </div>
          </header>
          <div className="sens-wrap"><table className="sens-table small">
            <thead><tr><th>Token lookup, re-checked on Analyst</th><th className="r">Tokens</th></tr></thead>
            <tbody>{Object.entries(v.unlinkedLookup).map(([k, n]) =>
              <tr key={k}><td>{k === 'not_rechecked' ? 'Not re-checked' : LOOKUP_LABEL[k as LookupClass]}</td><td className="r mono">{n}</td></tr>)}</tbody>
          </table></div>
          <div className="sens-wrap"><table className="sens-table small">
            <thead><tr><th>Reserve field for these pools</th><th className="r">Pools</th></tr></thead>
            <tbody>{(Object.keys(RESERVE_STATE_LABEL) as ReserveState[]).filter((k) => v.unlinkedStates[k]).map((k) =>
              <tr key={k}><td>{RESERVE_STATE_LABEL[k]}</td><td className="r mono">{v.unlinkedStates[k]}</td></tr>)}</tbody>
          </table></div>
          <p className="dim small">A null reserve means no data, not zero liquidity. These pools are counted in their own category ("token→pool link
            unavailable"), not as dead and not as zero.</p>
        </section>

        {assocQueried ? (<section className="finding">
          <header>
            <span className="num mono">R4</span>
            <div>
              <h2>An observed pattern, not a rule</h2>
              <p>For each draw, the last trade the index records (<code>trades/range</code>, up to 30 days back), next to whether the megafilter
                returned it. Agreement does not prove a cause; CoinGecko documents no such rule. Age alone already predicts most of it.</p>
            </div>
          </header>
          <div className="sens-wrap"><table className="sens-table small assoc">
            <thead><tr><th /><th className="r">Trade in last 7 days</th><th className="r">No trade observed in last 7 days</th></tr></thead>
            <tbody>
              <tr><th>In megafilter</th><td className="r mono">{v.association.both}</td><td className="r mono">{v.association.mfOnly}</td></tr>
              <tr><th>Not in megafilter</th><td className="r mono">{v.association.tradeOnly}</td><td className="r mono">{v.association.neither}</td></tr>
            </tbody>
          </table></div>
          <p className="small">Agreement: <b className="mono">{assoc.both + assoc.neither}/{assoc.n}</b> draws{assoc.unknown > 0 && <span className="dim"> · {assoc.unknown} without a usable answer left out</span>}.
            A rule that looks only at age ("in the megafilter if under 7 days old") matches <b className="mono">{assoc.ageRuleAgree}/{assoc.n}</b>.</p>
          <div className="sens-wrap"><table className="sens-table small">
            <thead><tr><th>Cohort</th><th className="r">Last trade agrees</th><th className="r">Age alone agrees</th></tr></thead>
            <tbody>{assoc.byCohort.map((c) => (
              <tr key={c.cohort}><td>{c.cohort}-day</td><td className="r mono">{c.both + c.neither}/{c.n}</td><td className="r mono">{c.ageRuleAgree}/{c.n}</td></tr>))}</tbody>
          </table></div>
          {c7 && <p className="small">The last trade adds information mainly in the 7-day cohort ({c7.both + c7.neither}/{c7.n} against {c7.ageRuleAgree}/{c7.n} by age):
            there, the {c7.both} draws still returned all had a trade in the last 7 days. With {c7.tradeOnly + assoc.byCohort.filter((c) => c.cohort !== 7).reduce((a, c) => a + c.tradeOnly, 0)} counterexamples overall, this is a pattern in one sample, not a rule.</p>}
          <p className="dim small">"No trade observed" means none in the window we queried. It does not mean the token is dead.</p>
        </section>) : <NotLive id="R4" title="An observed pattern, not a rule" what="the last trade per draw (trades/range)" />}
      </div>

      {v.launchpads && (
        <section className="finding">
          <header>
            <span className="num mono">R5</span>
            <div>
              <h2>Other launchpads: index frame only</h2>
              <p>Pools the megafilter returns per launchpad for one clock hour, {v.launchpads.ageHours[0]}–{v.launchpads.ageHours[1]} h old
                ({fmtDate(v.launchpads.at)}). There is no on-chain frame for these yet, so a low count cannot be split into "few launches" and
                "dropped by the index".</p>
            </div>
          </header>
          <LaunchpadBars rows={v.launchpads.rows} />
        </section>
      )}

      <section className="limits">
        <h2>What this cannot tell you</h2>
        <ul>
          <li><b>One afternoon of collection.</b> First query {fmtDate(queries[0])}.{stab.length > 0 ? <> With the same (older) method, {stab.length} clock hours were queried {Math.min(...stab.map((x) => x.queries)) === Math.max(...stab.map((x) => x.queries)) ? Math.min(...stab.map((x) => x.queries)) : `${Math.min(...stab.map((x) => x.queries))}–${Math.max(...stab.map((x) => x.queries))}`} times, first and last query {Math.round(Math.min(...stab.map((x) => x.minutesApart)))}–{Math.round(Math.max(...stab.map((x) => x.minutesApart)))} min apart; the count changed in {stab.filter((x) => x.first.pools !== x.last.pools).length} of them (largest change {Math.max(...stab.map((x) => Math.abs(x.last.pools - x.first.pools)))} pools, {stab.filter((x) => x.last.pools < x.first.pools).length} down, {stab.filter((x) => x.last.pools > x.first.pools).length} up).</> : ' Not yet repeated.'} Another day may differ.</li>
          <li><b>Counts are approximate.</b> Earlier runs paged through each hour with a fixed "hours ago" window while the server clock moved,
            and pages repeated pools.{v.drift.length > 0 && driftMax != null && <> Measured back to back on the same hours, that method missed up to{' '}
            {fmtPct(driftMax, 1)} of the hour's launches.</>} The figures shown use the newer method, which re-anchors the window to the server clock on every page. It still sees a few
            repeated pools per page run (pagination order is not stable), so a small undercount may remain. Splitting the hour into short
            windows to avoid paging is not possible: the API ignores windows shorter than about a minute.</li>
          <li><b>pump.fun only</b> for the chain comparison. Its frame is exact because one mint authority signs every launch.</li>
          <li><b>No cause.</b> Pools that drop out of the megafilter can still be fetched by address. Why they drop out is not documented.</li>
          <li><b>Different measurements.</b> Hour-aligned population counts (R1) and the random-draw lookups (R2) use different denominators and are not merged.</li>
        </ul>
        <p className="dim small">Source: CoinGecko API (Analyst plan) · on-chain data provided by GeckoTerminal · chain frame: Solana RPC. Collected {fmtDate(v.pro.at)}{v.pro.calls != null ? <>, {v.pro.calls.toLocaleString("en-US")} API calls</> : null}.</p>
      </section>
    </div>
  );
}

function FadePanel({ s, bins }: { s: BinSummary; bins: RetentionBin[] }) {
  const W = 260, H = 150, top = 14, bottom = 20, max = Math.max(...bins.map((b) => b.onchainCreations), 1);
  const bw = (W - 20) / bins.length;
  const y = (v: number) => top + (1 - v / max) * (H - top - bottom);
  return (
    <article className="fade-panel">
      <div className="fade-big mono">{fmtPct(s.ratio, s.ratio < 0.01 ? 1 : 0)}</div>
      <div className="small"><b className="index-t mono">{s.megafilter.toLocaleString('en-US')}</b> returned of <b className="chain-t mono">{s.onchain.toLocaleString('en-US')}</b> launches</div>
      <div className="mono small dim">{s.bins} clock {s.bins === 1 ? 'hour' : 'hours'} · {span(s.ageRange)} old at query · range {fmtPct(s.minRatio, s.maxRatio < 0.01 ? 1 : 0)}–{fmtPct(s.maxRatio, s.maxRatio < 0.01 ? 1 : 0)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${s.megafilter} of ${s.onchain} launches returned by the megafilter`}>
        {bins.map((b, i) => {
          const x = 10 + i * bw + 4, w = bw - 8;
          return (
            <g key={b.hourStart}>
              <rect x={x} y={y(b.onchainCreations)} width={w} height={y(0) - y(b.onchainCreations)} className="fade-chain" rx={2} />
              <rect x={x} y={y(b.megafilterPoolsInExactHour)} width={w} height={y(0) - y(b.megafilterPoolsInExactHour)} className="fade-index" rx={2} />
              <text x={x + w / 2} y={H - 6} className="axis mono" textAnchor="middle">{b.hourStart.slice(5, 10)} {b.hourStart.slice(11, 13)}h</text>
            </g>
          );
        })}
      </svg>
    </article>
  );
}

function LaunchpadBars({ rows }: { rows: { dex: string; pools: number; pages: number; capped: boolean; error: string | number | null }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.pools));
  return (
    <div className="lp-bars">
      {[...rows].sort((a, b) => b.pools - a.pools).map((r) => (
        <div key={r.dex} className="lp-row">
          <span className="mono small">{r.dex}</span>
          <span className="lp-track"><i style={{ width: `${Math.max((r.pools / max) * 100, r.pools > 0 ? 1 : 0)}%` }} /></span>
          <span className="mono small r">{r.error != null ? `error ${r.error}` : `${r.capped ? '≥ ' : ''}${r.pools.toLocaleString('en-US')}`}</span>
        </div>
      ))}
    </div>
  );
}

/** Cada ponto = uma hora de relógio alinhada à moldura on-chain. Eixo x em escala log de idade; a linha de 7 d é só referência. */
function AgeScatter({ bins }: { bins: RetentionBin[] }) {
  const W = 760, H = 260, L = 48, R = 16, T = 18, B = 36;
  const ages = bins.map((b) => (b.ageHoursAtQuery[0] + b.ageHoursAtQuery[1]) / 2);
  const lx = (h: number) => Math.log10(h);
  const x0 = lx(12), x1 = lx(1000);
  const x = (h: number) => L + ((lx(h) - x0) / (x1 - x0)) * (W - L - R);
  const y = (p: number) => T + (1 - p) * (H - T - B);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="age-scatter" role="img" aria-label="Share of launches returned by the megafilter, by age at query, one point per clock hour">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 6} y={y(t) + 4} className="axis" textAnchor="end">{t * 100}%</text></g>)}
      {[24, 48, 96, 168, 336, 720].map((h) => <text key={h} x={x(h)} y={H - 14} className="axis mono" textAnchor="middle">{h >= 48 ? `${h / 24} d` : `${h} h`}</text>)}
      <text x={L + 6} y={H - B - 6} className="axis">different hours of different days · not a survival curve</text>
      <line x1={x(168)} x2={x(168)} y1={T} y2={H - B} className="ref-line" />
      <text x={x(168) + 4} y={T + 10} className="axis">7 days (axis reference, not a rule)</text>
      {bins.map((b, i) => {
        const p = b.megafilterPoolsInExactHour / b.onchainCreations;
        return <circle key={`${b.cohort}-${b.hourStart}`} cx={x(ages[i])} cy={y(p)} r={5} className={`sc-pt ${b.mode}`}>
          <title>{`${b.hourStart.slice(0, 13)}h UTC · ${ages[i].toFixed(0)} h old · ${b.megafilterPoolsInExactHour}/${b.onchainCreations}`}</title></circle>;
      })}
      <text x={W - R} y={H - 2} className="axis" textAnchor="end">age at query (log scale) · one point = one clock hour · pools returned ÷ launches on-chain</text>
    </svg>
  );
}

/** Seção que o modo ao vivo não consulta (custo de cota): dito explicitamente, nunca preenchido com zeros. */
function NotLive({ id, title, what }: { id: string; title: string; what: string }) {
  return (
    <section className="finding">
      <header><span className="num mono">{id}</span><div><h2>{title}</h2></div></header>
      <p className="live-note small">Not part of the live re-check: it needs {what}, about 300 extra API calls per refresh, so the server does not run it.
        The dated results of the 8 Dec 2026 collection are described in the README{historicalEnabled ? ' and in the Historical panel of the Observatory' : ''}.</p>
    </section>
  );
}

/** Faixa de idade; com uma só hora, um valor (sem "2.1 d–2.1 d"). */
function span([a, b]: [number, number]) { return fmtH(a) === fmtH(b) ? fmtH(a) : `${fmtH(a)}–${fmtH(b)}`; }
