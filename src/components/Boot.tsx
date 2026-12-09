import { useEffect, useState } from 'react';
import { setData } from '../lib/data';
import { loadLive, loadPrivateSnapshot, privateSnapshotAvailable, LiveUnavailable, type Progress } from '../lib/source';
import type { Snapshot } from '../lib/schema';
import { HistoricalFindings, historicalEnabled } from './Historical';

const SECTION_LABEL: Record<string, string> = { 'cohort-1': 'Cohort drawn at 1 day old', 'cohort-7': 'Cohort drawn at 7 days old',
  'cohort-30': 'Cohort drawn at 30 days old', retention: 'Index retention (megafilter pages)' };

/** Carrega os dados antes do app: estados de carregamento, falha e indisponibilidade explícitos. Nada é inventado no lugar. */
export function Boot({ children }: { children: () => React.ReactNode }) {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [progress, setProgress] = useState<Progress>({});
  const [err, setErr] = useState<{ code: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => { if (state !== 'loading') return; const t0 = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000); return () => clearInterval(id); }, [state, attempt]);
  const wantPrivate = privateSnapshotAvailable && new URLSearchParams(window.location.search).get('source') === 'private-snapshot';

  useEffect(() => {
    let cancel = false;
    setState('loading'); setErr(null);
    (async () => {
      try {
        if (wantPrivate) {
          const s = (await loadPrivateSnapshot()) as Snapshot;
          if (!cancel) { setData(s, { kind: 'snapshot', generatedAt: s.generatedAt }); setState('ready'); }
          return;
        }
        const { snapshot, mode } = await loadLive((p) => { if (!cancel) setProgress(p); });
        if (!cancel) { setData(snapshot, mode); setState('ready'); }
      } catch (e) {
        if (cancel) return;
        setErr(e instanceof LiveUnavailable ? { code: e.code, message: e.message } : { code: 'error', message: e instanceof Error ? e.message : String(e) });
        setState('error');
      }
    })();
    return () => { cancel = true; };
  }, [attempt, wantPrivate]);

  if (state === 'ready') return <>{children()}</>;
  return (
    <div className="shell boot">
      <main className="page">
        <section className="hero">
          <div className="eyebrow mono">Launchpad Afterlife · live re-observation</div>
          {state === 'loading' ? (
            <>
              <h1>Reading the chain and the index <em>now</em>…</h1>
              <p className="thesis">Most launchpad studies start from the index. <b>We start from the chain.</b></p>
              <p className="lede">The server re-checks the pre-registered random sample: 300 pump.fun launches drawn on Solana, their bonding
                curves read on-chain, and the same tokens looked up on the CoinGecko API. A fresh check takes about a minute; later
                visitors get the cached result (up to 6 hours old) instantly.</p>
              <p className="boot-wait mono small">{elapsed}s · nothing is shown until real data arrives{elapsed >= 45 ? ' · still working: the free host may have just woken up' : ''}</p>
              <ul className="boot-list mono small" aria-live="polite">
                {Object.keys(progress).length === 0 && <li><span className="bdot" /> Contacting the app server…</li>}
                {Object.entries(progress).map(([s, st]) => (
                  <li key={s} className={st}><span className="bdot" /> {SECTION_LABEL[s] ?? s}: {st === 'loading' ? 'loading…' : st === 'ok' ? 'loaded' : 'unavailable'}</li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <h1>Live data is <em>unavailable</em> right now.</h1>
              <p className="lede">{err?.message} Nothing is estimated or filled in its place.</p>
              <p className="mono small dim">code: {err?.code}</p>
              <div className="boot-actions">
                <button className="btn" onClick={() => setAttempt((a) => a + 1)}>Try again</button>
                {privateSnapshotAvailable && <a className="btn ghost" href="?source=private-snapshot#/observatory">Open the private local snapshot (development only)</a>}
              </div>
            </>
          )}
        </section>
        {state === 'error' && historicalEnabled && <HistoricalFindings />}
      </main>
    </div>
  );
}
