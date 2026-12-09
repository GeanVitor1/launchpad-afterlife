import { useMemo, useState } from 'react';
import { go } from '../App';
import { CIBar, CAT_COLORS } from '../components/charts';
import { cohorts, summaries, isLive, CATEGORY_LABEL, CATEGORY_HINT, fmtDate } from '../lib/data';
import { CATEGORY_ORDER, PRIMARY, SENSITIVITY_LIQUIDITY, SENSITIVITY_TRADES, classify, fmtPct } from '../lib/metrics';

export function Explorer({ params }: { params: URLSearchParams }) {
  const [L, setL] = useState<number>(PRIMARY.minLiquidityUsd);
  const [T, setT] = useState<number>(PRIMARY.minTrades24h);
  const [focus, setFocus] = useState(params.get('cohort') ?? 'all');
  const th = { minLiquidityUsd: L, minTrades24h: T };
  const sums = useMemo(() => summaries(th), [L, T]);
  const base = useMemo(() => summaries(), []);
  const isPrimary = L === PRIMARY.minLiquidityUsd && T === PRIMARY.minTrades24h;
  const shown = focus === 'all' ? sums : sums.filter((s) => String(s.meta.ageDays) === focus);

  // matriz de sensibilidade completa (todas as combinações pré-registradas)
  const grid = useMemo(() => SENSITIVITY_LIQUIDITY.flatMap((l) => SENSITIVITY_TRADES.map((t) => {
    const r = summaries({ minLiquidityUsd: l, minTrades24h: t });
    return { l, t, alive: r.reduce((a, s) => a + s.categories.alive.k, 0), zombie: r.reduce((a, s) => a + s.categories.zombie.k, 0), n: r.reduce((a, s) => a + s.valid, 0) };
  })), []);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow mono">03 · Cohort & Methodology Explorer</div>
          <h1>Test the hypothesis, <em>not just our conclusion</em></h1>
          <p className="lede small">
            Change the definitions and every category is recomputed from the raw observations. Only the thresholds fixed before
            data collection (commit <span className="mono">813715b</span>) can be selected, so no one can tune a cutoff to make the
            result look better.
          </p>
        </div>
      </div>
      <div className="controls">
        <Picker label="Minimum liquidity Lr (L)" value={L} set={setL} opts={SENSITIVITY_LIQUIDITY.map((v) => [v, `$${v.toLocaleString('en-US')}`])} primary={PRIMARY.minLiquidityUsd} />
        <Picker label="Minimum trades in 24 h (T)" value={T} set={setT} opts={SENSITIVITY_TRADES.map((v) => [v, String(v)])} primary={PRIMARY.minTrades24h} />
        <Picker label="Cohort" value={focus} set={setFocus} opts={[['all', 'All'], ...cohorts.map((c) => [String(c.meta.ageDays), `${c.meta.ageDays}d`] as [string, string])]} />
        <div className={`badge ${isPrimary ? 'ok' : 'warn'}`}>{isPrimary ? 'Primary definition (pre-registered)' : 'Sensitivity variant, not the headline'}</div>
      </div>

      <div className="cohort-cards">
        {shown.map((s, i) => {
          const b = base.find((x) => x.meta.ageDays === s.meta.ageDays)!;
          const c = cohorts.find((x) => x.meta.ageDays === s.meta.ageDays)!;
          const invalid = c.tokens.filter((t) => classify(t, th) === 'invalid');
          return (
            <article key={s.meta.ageDays} className="card" style={{ animationDelay: `${i * 60}ms` }}>
              <header>
                <h3><span className="mono">{s.meta.ageDays}d</span> cohort</h3>
                <div className="dim small mono">window {fmtDate(s.meta.windowStart)} → {fmtDate(s.meta.windowEnd)}</div>
              </header>
              <div className="meta-row mono small">
                <span>N on-chain <b>{s.meta.populationN.toLocaleString('en-US')}</b></span>
                <span>drawn <b>{s.meta.drawn}</b></span>
                <span>valid n <b>{s.valid}</b></span>
                <span>seed <b>{s.meta.seed}</b></span>
              </div>
              {CATEGORY_ORDER.map((k) => {
                const p = s.categories[k], d = p.k - b.categories[k].k;
                return <CIBar key={k} p={p} color={CAT_COLORS[k]} label={CATEGORY_LABEL[k]}
                  sub={`${CATEGORY_HINT[k].replace('≥ L', `≥ $${L.toLocaleString('en-US')}`).replace('< L', `< $${L.toLocaleString('en-US')}`).replace('≥ T', `≥ ${T}`).replace('< T', `< ${T}`)}${!isPrimary && d ? ` · ${d > 0 ? '+' : ''}${d} vs primary` : ''}`} />;
              })}
              <div className="estimate small">
                Population estimate for <b>alive</b>: {Math.round(s.categories.alive.lo * s.meta.populationN).toLocaleString('en-US')}–{Math.round(s.categories.alive.hi * s.meta.populationN).toLocaleString('en-US')} tokens
                of {s.meta.populationN.toLocaleString('en-US')} (95% CI × N).
              </div>
              {invalid.length > 0 && (
                <div className="note small">
                  {invalid.length} excluded observation{invalid.length > 1 ? 's' : ''}: {invalid.map((t) => t.indexStatus === 'mint_unidentified'
                    ? 'a valid creation transaction whose minted token could not be identified unambiguously, so it is excluded by rule, not counted as dead' : t.indexStatus).join('; ')}.
                </div>
              )}
              <button className="btn ghost" onClick={() => go('auditor', { cohort: String(s.meta.ageDays) })}>Open these tokens →</button>
            </article>
          );
        })}
      </div>

      <section className="sens">
        <h2>Sensitivity: all pre-registered combinations</h2>
        <p className="dim small">Alive and zombie counts across all three cohorts (n = {grid[0]?.n}). Unfavourable cells are shown too.</p>
        <div className="sens-wrap" role="region" aria-label="Sensitivity table" tabIndex={0}><table className="sens-table">
          <thead><tr><th>L \ T</th>{SENSITIVITY_TRADES.map((t) => <th key={t} className="mono">≥ {t}</th>)}</tr></thead>
          <tbody>
            {SENSITIVITY_LIQUIDITY.map((l) => (
              <tr key={l}>
                <th className="mono">≥ ${l.toLocaleString('en-US')}</th>
                {SENSITIVITY_TRADES.map((t) => {
                  const g = grid.find((x) => x.l === l && x.t === t)!;
                  const on = l === L && t === T;
                  const share = (g.alive + g.zombie) / g.n;
                  return <td key={t} className={`mono ${on ? 'on' : ''}`} onClick={() => { setL(l); setT(t); }}
                    style={{ background: `rgba(183, 154, 242, ${Math.min(0.08 + share * 6, 0.45)})` }}>
                    <span style={{ color: 'var(--c-alive)' }}>{g.alive} alive</span> · <span style={{ color: 'var(--c-zombie)' }}>{g.zombie} zombie</span>
                    <span className="dim"> · {fmtPct((g.alive + g.zombie) / g.n)} with liquidity ≥ L</span>
                  </td>;
                })}
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>

      <section className="limits">
        <h2>What these data cannot tell you</h2>
        <ul>
          <li><b>Cross-sectional, not longitudinal.</b> Each cohort is a different group of tokens observed once. The cohorts are not the same tokens followed for 30 days, and nothing here shows that age causes anything.</li>
          <li><b>n = 100 per cohort.</b> That is enough to show the coverage and measurement gaps. It is too small for rare outcomes: an upper bound of ~3.7% is still compatible with "0 alive".</li>
          <li><b>pump.fun only.</b> Its on-chain frame is exact because a single mint authority signs every launch. Other launchpads are not mixed in until a comparable frame exists.</li>
          {isLive()
            ? <li><b>Live re-observation of a fixed sample.</b> The tokens were drawn on-chain on 8 Dec 2026 (pre-registered seeds). The server re-reads their curves on Solana and the same CoinGecko endpoints now, so every cohort is older than its label (shown as age at the draw), and counts change between refreshes.</li>
            : <li><b>Private snapshot, not live.</b> Development view of the 8 Dec 2026 collection; it is not part of the public build.</li>}
          <li><b>Verified quote reserves are not a sale price.</b> The quote deposited in a curve is an upper bound on what all holders together could take out. A single sale receives less, because of price impact and fees; the sell simulator in the Liquidity Auditor computes this with the protocol's own math. For graduated tokens the pre-registered measure is the AMM's total <code>reserve_in_usd</code> as reported by the index. It counts both sides of the pool and is not verified on-chain.</li>
          <li><b>"No token→pool link" is not "no liquidity" and not "not in the index".</b> The token lookup returned no pool, but the pool itself can still be fetched by address (see Index Retention). These tokens stay in the denominator as their own category.</li>
          <li><b>Activity counts trades, not people.</b> Bots and wash trading can inflate trade counts.</li>
        </ul>
        <button className="btn ghost" onClick={() => go('method')}>Full methodology →</button>
      </section>
    </div>
  );
}

function Picker<V extends string | number>({ label, value, set, opts, primary }: { label: string; value: V; set: (v: V) => void; opts: [V, string][]; primary?: V }) {
  return (
    <div className="picker" role="radiogroup" aria-label={label}>
      <span className="small dim">{label}</span>
      <div>
        {opts.map(([v, l]) => (
          <button key={String(v)} role="radio" aria-checked={value === v} className={value === v ? 'on' : ''} onClick={() => set(v)}>
            {l}{primary === v && <sup title="pre-registered primary">●</sup>}
          </button>
        ))}
      </div>
    </div>
  );
}
