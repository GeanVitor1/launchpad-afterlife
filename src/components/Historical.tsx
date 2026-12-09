import { useEffect, useState } from 'react';
import { fmtPct, proportion } from '../lib/metrics';

// Resultados históricos (8/12/2026): só contagens agregadas, nunca valores por token. Exibidos apenas com
// VITE_SHOW_HISTORICAL_AGGREGATES=1 (pendente de confirmação da CoinGecko sobre publicar agregados).
export const historicalEnabled = import.meta.env.VITE_SHOW_HISTORICAL_AGGREGATES === '1';
type Item = { label: string; k?: number; n?: number; text?: string; extra?: string };
type Findings = { collectedOn: string; denominators: string; findings: { id: string; title: string; approximate?: boolean; items: Item[] }[] };

export function HistoricalFindings() {
  const [f, setF] = useState<Findings | null>(null);
  // O arquivo de agregados não vai para o repositório público enquanto a CoinGecko não confirmar a publicação (glob tolera a ausência).
  useEffect(() => { const load = Object.values(import.meta.glob('../data/historical-findings.json'))[0]; if (historicalEnabled && load) load().then((m) => setF((m as { default: Findings }).default)); }, []);
  if (!historicalEnabled || !f) return null;
  return (
    <section className="finding historical" aria-label="Historical results">
      <header>
        <div className="eyebrow mono"><span className="tag hist">HISTORICAL</span> Results of the {f.collectedOn} collection · frozen · not live</div>
        <h2>What the pre-registered study found</h2>
      </header>
      <p className="small dim">These counts come from the dated collection and never change. The live numbers elsewhere in the app are a new
        observation of the same sample and can differ. {f.denominators}</p>
      <div className="hist-grid">
        {f.findings.map((g) => (
          <div key={g.id} className="hist-card">
            <h3><span className="mono dim">{g.id}</span> {g.title}{g.approximate && <span className="small dim"> (approximate counts)</span>}</h3>
            <ul>
              {g.items.map((it) => {
                const p = it.k != null && it.n != null ? proportion(it.k, it.n) : null;
                return (
                  <li key={it.label}>
                    <b className="mono">{p ? `${it.k!.toLocaleString('en-US')}/${it.n!.toLocaleString('en-US')}` : it.text}</b>
                    {p && <span className="mono dim small"> ({fmtPct(p.p)})</span>} {it.label}{it.extra && <span className="dim"> · {it.extra}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
