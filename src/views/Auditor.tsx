import { useMemo, useState } from 'react';
import { auditRows, CATEGORY_LABEL, INDEX_STATUS_LABEL, short, solscan, geckoPool, fmtDate, isLive, type AuditRow } from '../lib/data';
import { fmtUsd, PRIMARY, type Category } from '../lib/metrics';
import { CAT_COLORS } from '../components/charts';
import { SellSim } from '../components/SellSim';
import { reserveState, RESERVE_STATE_LABEL, LOOKUP_LABEL } from '../lib/retention';

type SortKey = 'gap' | 'displayed' | 'verified' | 'trades' | 'created';

export function Auditor({ params }: { params: URLSearchParams }) {
  const rows = useMemo(() => auditRows(), []);
  const [q, setQ] = useState('');
  const [cohort, setCohort] = useState(params.get('cohort') ?? 'all');
  const [status, setStatus] = useState(params.get('status') ?? 'all');
  const [sort, setSort] = useState<SortKey>((params.get('sort') as SortKey) ?? 'gap');
  const [selKey, setSelKey] = useState<string | null>(() => {
    const m = params.get('mint'); return m ? rows.find((r) => r.token.mint === m)?.key ?? null : null;
  });

  const shown = useMemo(() => {
    const qq = q.trim().toLowerCase();
    const val = (r: AuditRow): number => {
      const v = sort === 'gap' ? r.gap : sort === 'displayed' ? r.displayed : sort === 'verified' ? r.verified : sort === 'trades' ? r.trades : Date.parse(r.token.createdAt);
      return v == null ? -Infinity : v; // dado ausente vai para o fim, nunca vira zero
    };
    return rows
      .filter((r) => cohort === 'all' || String(r.token.cohort) === cohort)
      .filter((r) => status === 'all' || r.category === status || (status === 'graduated' && r.token.graduated))
      .filter((r) => !qq || [r.token.mint, r.token.bondingCurve, r.token.signature, ...r.token.pools.map((p) => p.address)].some((s) => s?.toLowerCase().includes(qq)))
      .sort((a, b) => val(b) - val(a));
  }, [rows, q, cohort, status, sort]);
  // sem seleção explícita, o painel mostra a primeira linha visível (a maior divergência por padrão)
  const sel = shown.find((r) => r.key === selKey) ?? shown[0] ?? null;
  const setSel = (r: AuditRow | null) => setSelKey(r?.key ?? null);
  const maxD = Math.max(1, ...shown.map((r) => r.displayed ?? 0));

  return (
    <div className="page auditor">
      <div className="page-head">
        <div>
          <div className="eyebrow mono">02 · Liquidity Auditor</div>
          <h1>Every sampled token, <em>index and chain side by side</em></h1>
          <p className="lede small">
            <span className="index-t">Index</span> = the pool's <code>reserve_in_usd</code> from CoinGecko on-chain data.{' '}
            <span className="chain-t">Chain</span> = verified quote reserves: the quote asset (e.g. SOL) actually deposited in the bonding curve, read on
            Solana. For graduated tokens the column shows the destination AMM pool's reserve as reported by the index (pre-registered rule, not verified on-chain). A gap is a difference in what each measures. It is
            not evidence of fraud or manipulation.
          </p>
        </div>
      </div>
      <div className="toolbar">
        <input aria-label="Search by mint, curve, pool or signature" placeholder="Search mint, curve, pool or tx…" value={q} onChange={(e) => setQ(e.target.value)} />
        <Seg label="Cohort" value={cohort} set={setCohort} opts={[['all', 'All'], ['1', '1d'], ['7', '7d'], ['30', '30d']]} />
        <Seg label="Category" value={status} set={setStatus} opts={[['all', 'All'], ['alive', 'Alive'], ['zombie', 'Zombie'], ['no_liquidity', 'No liq.'], ['not_indexed', 'No link'], ['graduated', 'Graduated'], ['invalid', 'Invalid']]} />
        <Seg label="Sort" value={sort} set={(v) => setSort(v as SortKey)} opts={[['gap', 'Largest gap'], ['displayed', 'Index $'], ['verified', 'Chain $'], ['trades', 'Trades'], ['created', 'Newest']]} />
      </div>
      <div className="audit-grid">
        <div className="table-wrap" role="region" aria-label="Token table">
          <table>
            <thead>
              <tr><th>Age</th><th>Token</th><th className="hide-sm">Category</th><th className="r index-t">Index reserve</th><th className="r chain-t">Verified quote res.</th><th className="r">Gap</th><th className="hide-sm">Index vs chain</th><th className="r hide-sm">Trades 24h</th><th className="hide-sm">Curve</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} className={sel?.key === r.key ? 'sel' : ''} onClick={() => setSel(r)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSel(r)}>
                  <td className="mono dim">{r.token.cohort}d</td>
                  <td className="mono">{short(r.token.mint ?? r.token.signature, 5)}</td>
                  <td className="hide-sm"><CatChip c={r.category} /></td>
                  <td className="r mono">{fmtUsd(r.displayed)}</td>
                  <td className="r mono">{fmtUsd(r.verified)}</td>
                  <td className="r mono">{r.gap == null ? '—' : fmtUsd(r.gap)}</td>
                  <td className="hide-sm"><Pair a={r.displayed} b={r.verified} max={maxD} /></td>
                  <td className="r mono hide-sm">{r.trades ?? '—'}</td>
                  <td className="mono small hide-sm">{r.token.graduated ? <span className="chain-t">complete</span> : r.token.graduated === false ? 'active' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && (
            <div className="empty-state pad">
              <p>No sampled token matches these filters. An empty category is a result, not an error.</p>
              <button onClick={() => { setQ(''); setCohort('all'); setStatus('all'); }}>Clear filters</button>
            </div>
          )}
          <div className="dim small pad">{shown.length} of {rows.length} observations · "—" means not available, never zero</div>
        </div>
        <Detail row={sel} onClose={() => setSel(null)} />
      </div>
    </div>
  );
}

/** Mini-barra pareada (escala linear comum por tabela): âmbar = índice, verde-água = cadeia. Ausente = traço, não zero. */
function Pair({ a, b, max }: { a: number | null; b: number | null; max: number }) {
  if (a == null || b == null) return <span className="dim mono small">not comparable</span>;
  const w = (v: number) => `${Math.max((v / max) * 100, v > 0 ? 1.5 : 0)}%`;
  return (
    <span className="pair" aria-label={`index ${fmtUsd(a)}, chain ${fmtUsd(b)}`}>
      <i style={{ width: w(a), background: 'var(--index)' }} /><i style={{ width: w(b), background: 'var(--chain)' }} />
    </span>
  );
}

function Seg({ label, value, set, opts }: { label: string; value: string; set: (v: string) => void; opts: [string, string][] }) {
  return (
    <div className="seg-group" role="group" aria-label={label}>
      <span className="dim small">{label}</span>
      {opts.map(([v, l]) => <button key={v} className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => set(v)}>{l}</button>)}
    </div>
  );
}

export function CatChip({ c }: { c: Category }) {
  const color = c === 'invalid' ? 'var(--muted)' : CAT_COLORS[c];
  return <span className={`chip chip-${c}`} style={{ ['--chip' as string]: color }}>{CATEGORY_LABEL[c]}</span>;
}

function Detail({ row, onClose }: { row: AuditRow | null; onClose: () => void }) {
  if (!row) return (
    <aside className="detail empty">
      <p className="dim">Select a token to see its journey and where each number comes from.</p>
      <p className="dim small">Tip: sort by <b>Largest gap</b> to start with the biggest differences between the two measures.</p>
    </aside>
  );
  const t = row.token, curvePool = t.pools.find((p) => p.isOwnCurve), dest = t.pools.filter((p) => !p.isOwnCurve);
  const steps: { k: string; title: string; body: React.ReactNode; state: 'ok' | 'na' | 'warn' }[] = [
    { k: 'c', title: 'Created on pump.fun', state: 'ok', body: <>{fmtDate(t.createdAt)} · <a href={solscan.tx(t.signature)} target="_blank" rel="noreferrer">tx {short(t.signature, 6)}</a><br /><span className="dim small">Source: Solana RPC, signed by the pump.fun mint authority</span></> },
    { k: 'b', title: 'Bonding curve', state: t.bondingCurve ? 'ok' : 'na', body: t.bondingCurve ? <><a href={solscan.account(t.bondingCurve)} target="_blank" rel="noreferrer" className="mono">{short(t.bondingCurve, 6)}</a> · {t.graduated ? 'complete' : 'not complete'} at observation<br /><span className="dim small">Source: on-chain account (PDA ["bonding-curve", mint]), flag at byte 48</span></> : 'Not available' },
    { k: 'g', title: t.graduated ? 'Graduated → destination pool' : 'Not graduated', state: t.graduated ? (dest.length ? 'ok' : 'warn') : 'na',
      body: t.graduated ? (dest.length ? dest.map((p) => <div key={p.address}><a href={geckoPool(p.address)} target="_blank" rel="noreferrer">{p.dex} {short(p.address, 5)}</a> · {fmtUsd(p.reserveUsd)} · {p.tx24} trades</div>) : <span>Curve is complete on-chain, but the index lists no destination pool. Shown as missing, not as zero.</span>) : <span className="dim">No migration event observed for this token.</span> },
    { k: 'i', title: 'Presence in the index', state: t.indexStatus === 'indexed' ? 'ok' : 'warn', body: <>{INDEX_STATUS_LABEL[t.indexStatus]}<br /><span className="dim small">Source: CoinGecko on-chain data, <code>/networks/solana/tokens/{'{mint}'}/pools</code></span></> },
    { k: 's', title: 'State at observation', state: 'ok', body: <><CatChip c={row.category} /> <span className="dim small">observed {fmtDate(t.observedAt)}</span></> },
    ...(t.pro ? [{ k: 'p', title: isLive() ? 'Analyst API, live' : 'Analyst re-check', state: (t.pro.poolByAddress ? 'ok' : 'warn') as 'ok' | 'warn',
      body: <>{t.pro.poolByAddress ? 'Pool returned by address' : 'Pool not returned by address'} · {RESERVE_STATE_LABEL[reserveState(t.pro)]}{reserveState(t.pro) === 'value' || reserveState(t.pro) === 'zero' ? ` (${fmtUsd(Number((t.pro.reserveUsd as { value: string }).value))})` : ''}
        <br />Megafilter: {t.pro.inMegafilter == null ? 'not queried' : t.pro.inMegafilter ? 'returned' : 'not returned'} · Last trade observed: {t.pro.lastTrade.status === 'found'
          ? (t.pro.lastTrade.atIsLowerBound ? <>at least as late as {fmtDate(t.pro.lastTrade.at!)} <span className="dim small">(lower bound: the trade search stopped before the end of its window)</span></> : fmtDate(t.pro.lastTrade.at!))
          : t.pro.lastTrade.status === 'none_in_window' ? `none since ${fmtDate(t.pro.lastTrade.windowFrom!)}` : t.pro.lastTrade.status === 'not_queried' ? 'not queried in the live re-check' : 'unavailable'}
        {t.pro.tokenLookup && <><br />Token lookup re-checked on Analyst ({fmtDate(t.pro.tokenLookup.at)}): {LOOKUP_LABEL[t.pro.tokenLookup.classification]}
          {' '}<span className="dim small">(HTTP {String(t.pro.tokenLookup.httpStatus)}, {t.pro.tokenLookup.responseKind.replace('_', ' ')})</span></>}
        <br /><span className="dim small">Source: CoinGecko API (Analyst), {fmtDate(t.pro.observedAt)}: <code>pools/multi</code>{t.pro.inMegafilter != null && <>, <code>megafilter</code></>}{t.pro.lastTrade.status !== 'not_queried' && <>, <code>trades/range</code></>}{t.pro.tokenLookup ? <>, <code>tokens/{'{mint}'}/pools</code></> : null}</span></> }] : []),
  ];
  return (
    <aside className="detail" aria-live="polite">
      <div className="detail-head">
        <div>
          <div className="eyebrow mono">{t.cohort}-day cohort · token</div>
          <a className="mono big" href={t.mint ? solscan.token(t.mint) : solscan.tx(t.signature)} target="_blank" rel="noreferrer">{short(t.mint ?? t.signature, 8)}</a>
        </div>
        <button className="x" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="src-line small">Sources: index = CoinGecko on-chain API (<code>/networks/solana/tokens/{'{mint}'}/pools</code>, {isLive() ? 'Analyst API, live' : 'private snapshot'}) · chain = Solana RPC (<code>{isLive() ? 'getMultipleAccounts' : 'getAccountInfo'}</code> on the bonding-curve PDA)</div>
      <div className="compare">
        <div className="cmp index"><span className="small">Index · total reserve</span><b className="mono">{fmtUsd(row.displayed)}</b><span className="dim small">reserve_in_usd, own pools</span></div>
        {t.graduated
          ? <div className="cmp chain"><span className="small">Destination pool · total reserve</span><b className="mono">{fmtUsd(row.verified)}</b><span className="dim small">AMM reserve_in_usd as reported by the index (both sides; not verified on-chain)</span></div>
          : <div className="cmp chain"><span className="small">Chain · verified quote reserves</span><b className="mono">{fmtUsd(row.verified)}</b><span className="dim small">quote deposited in the curve, read on Solana</span></div>}
      </div>
      {curvePool && t.graduated === false && t.baseInventoryUsd != null && (
        <div className="decomp">
          <div className="small">What the curve reserve is made of (reconciliation {t.reconciledAt ? fmtDate(t.reconciledAt) : ''})</div>
          <Bar a={t.baseInventoryUsd} b={t.curveRealQuoteUsd ?? 0} />
          <div className="dim small">
            <span className="index-t">■</span> unsold {t.quoteSymbol ? '' : ''}launch-token supply in the curve at marginal price: {fmtUsd(t.baseInventoryUsd)} · <span className="chain-t">■</span> quote deposited ({t.quoteSymbol ?? 'quote'}): {fmtUsd(t.curveRealQuoteUsd)}.
            {isLive() ? 'Curve and index were read in the same batch, seconds apart.' : 'Reconciliation ran later than the census, so the values can differ a little.'}
          </div>
        </div>
      )}
      {t.graduated !== true && <SellSim key={row.key} curve={t.curve} />}
      <ol className="journey">
        {steps.map((s) => <li key={s.k} className={`st-${s.state}`}><div className="j-title">{s.title}</div><div className="j-body">{s.body}</div></li>)}
      </ol>
      <dl className="glossary small">
        <dt>Trades 24h</dt><dd>{row.trades ?? '—'} · sum of buys + sells across the token's own pools (CoinGecko). Wash trading is possible.</dd>
        <dt>Category rule</dt><dd>Liquidity measure Lr ≥ ${PRIMARY.minLiquidityUsd.toLocaleString('en-US')} and ≥ {PRIMARY.minTrades24h} trades → alive. Change the thresholds in the Cohort Explorer.</dd>
      </dl>
    </aside>
  );
}

function Bar({ a, b }: { a: number; b: number }) {
  const tot = a + b || 1;
  return (
    <div className="decomp-bar" aria-hidden="true">
      <span style={{ width: `${(a / tot) * 100}%`, background: 'var(--index)' }} />
      <span style={{ width: `${Math.max((b / tot) * 100, b > 0 ? 0.6 : 0)}%`, background: 'var(--chain)' }} />
    </div>
  );
}
