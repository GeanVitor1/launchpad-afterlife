import { dataMode, fmtDate } from '../lib/data';

const SECTION: Record<string, string> = { 'cohort-1': '1 d cohort', 'cohort-7': '7 d cohort', 'cohort-30': '30 d cohort', retention: 'index retention' };

/** Faixa de proveniência: quando foi a consulta, cache, próxima atualização e seções indisponíveis ou parciais. */
export function LiveBar() {
  if (dataMode.kind !== 'live') return (
    <div className="livebar warn mono small" role="note">Private local snapshot for development. Not live data; not part of the public build.</div>
  );
  const m = dataMode, failed = m.sections.filter((s) => !s.ok), partial = m.sections.filter((s) => s.ok && s.meta?.errors.length);
  return (
    <div className={`livebar mono small${m.stale || failed.length ? ' warn' : ''}`} role="note">
      <span><b>LIVE</b> re-observation of the sample drawn on-chain on 8 Dec 2026 · queried {fmtDate(m.fetchedFrom)} → {fmtDate(m.fetchedTo)}</span>
      <span>{m.fromCache ? 'served from the server cache' : 'fresh query'} · next refresh after {fmtDate(m.nextRefreshAfter)} (at most every {Math.round(m.ttlMinutes / 60)} h)</span>
      <span>{m.callsCoingecko} CoinGecko API calls · {m.callsSolana} Solana RPC calls</span>
      {m.stale && <span className="bad">The last refresh failed: showing the previous good result (under 24 h old).</span>}
      {failed.map((s) => <span key={s.section} className="bad">{SECTION[s.section] ?? s.section}: unavailable ({s.message})</span>)}
      {partial.map((s) => <span key={s.section} className="bad">{SECTION[s.section] ?? s.section}: partial ({s.meta!.errors.join('; ')})</span>)}
    </div>
  );
}
