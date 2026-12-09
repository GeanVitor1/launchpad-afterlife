import { useEffect, useState } from 'react';
import { Observatory } from './views/Observatory';
import { Auditor } from './views/Auditor';
import { Explorer } from './views/Explorer';
import { Methodology } from './views/Methodology';
import { Retention } from './views/Retention';
import { snapshot, dataMode, fmtDate } from './lib/data';
import { LiveBar } from './components/LiveBar';

export type Route = { view: 'observatory' | 'auditor' | 'explorer' | 'retention' | 'method'; params: URLSearchParams };
const VIEWS: { id: Route['view']; label: string; num: string }[] = [
  { id: 'observatory', label: 'Observatory', num: '01' },
  { id: 'auditor', label: 'Liquidity Auditor', num: '02' },
  { id: 'explorer', label: 'Cohort Explorer', num: '03' },
  { id: 'retention', label: 'Index Retention', num: '04' },
  { id: 'method', label: 'Methodology', num: '05' },
];

function parse(): Route {
  const [v, q] = window.location.hash.replace(/^#\/?/, '').split('?');
  const view = (VIEWS.find((x) => x.id === v)?.id ?? 'observatory') as Route['view'];
  return { view, params: new URLSearchParams(q ?? '') };
}
export const go = (view: Route['view'], params?: Record<string, string>) => {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  window.location.hash = `/${view}${q}`;
};

export function App() {
  const [route, setRoute] = useState<Route>(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo({ top: 0 }); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return (
    <div className="shell">
      <header className="top">
        <a className="brand" href="#/observatory" aria-label="Launchpad Afterlife home">
          <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true"><circle cx="16" cy="16" r="13" fill="none" stroke="var(--index)" strokeWidth="2.5" strokeDasharray="60 22" /><circle cx="16" cy="16" r="5" fill="var(--chain)" /></svg>
          <span><b>Launchpad</b> Afterlife</span>
        </a>
        <nav>
          {VIEWS.map((v) => (
            <a key={v.id} href={`#/${v.id}`} className={route.view === v.id ? 'on' : ''}>
              <span className="mono dim">{v.num}</span> {v.label}
            </a>
          ))}
        </nav>
        {dataMode.kind === 'live' ? (
          <div className="snapshot-tag live mono" title="Live: re-observed by the app server from Solana and the CoinGecko API. Last query time shown.">
            <span className="dot" /> LIVE · last query {fmtDate(dataMode.fetchedTo)}
          </div>
        ) : (
          <div className="snapshot-tag mono" title="Private local snapshot (development only). Not live data and not for publication.">
            <span className="dot" /> PRIVATE SNAPSHOT · {fmtDate(snapshot.generatedAt)}
          </div>
        )}
      </header>
      <LiveBar />
      <main>
        {route.view === 'observatory' && <Observatory />}
        {route.view === 'auditor' && <Auditor params={route.params} />}
        {route.view === 'explorer' && <Explorer params={route.params} />}
        {route.view === 'retention' && <Retention />}
        {route.view === 'method' && <Methodology />}
      </main>
      <footer className="foot">
        <span>Powered by <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a> · On-chain data provided by <a href="https://www.geckoterminal.com" target="_blank" rel="noreferrer">GeckoTerminal</a> · Chain state: Solana mainnet RPC</span>
        <span className="dim">Research tool, not investment advice. No wallet connection, no transactions.</span>
      </footer>
    </div>
  );
}
