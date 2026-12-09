// Gráficos em SVG próprio: cada um mostra intervalo de confiança quando há proporção.
import type { CohortSummary, Proportion } from '../lib/metrics';
import { fmtPct } from '../lib/metrics';
import { CATEGORY_LABEL } from '../lib/data';

export const CAT_COLORS = { alive: 'var(--c-alive)', zombie: 'var(--c-zombie)', no_liquidity: 'var(--c-none)', not_indexed: 'var(--c-ni)' } as const;

/** Barra horizontal 0–100% com ponto e bigode do IC de Wilson. */
export function CIBar({ p, color, label, sub }: { p: Proportion; color: string; label: string; sub?: string }) {
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  return (
    <div className="cibar" title={`${p.k}/${p.n} · 95% CI ${fmtPct(p.lo)}–${fmtPct(p.hi)}`}>
      <div className="cibar-head">
        <span>{label}</span>
        <span className="mono"><b>{fmtPct(p.p)}</b> <span className="dim">[{fmtPct(p.lo)}–{fmtPct(p.hi)}] · {p.k}/{p.n}</span></span>
      </div>
      <div className="cibar-track">
        <div className="cibar-ci" style={{ left: pct(p.lo), width: pct(Math.max(p.hi - p.lo, 0.002)), background: color }} />
        <div className="cibar-point" style={{ left: pct(p.p), borderColor: color }} />
      </div>
      {sub && <div className="cibar-sub dim">{sub}</div>}
    </div>
  );
}

/** Distribuição empilhada das categorias por coorte (denominador = observações válidas). */
export function StackedCohorts({ data, onPick }: { data: CohortSummary[]; onPick?: (d: number) => void }) {
  const keys = ['alive', 'zombie', 'no_liquidity', 'not_indexed'] as const;
  return (
    <div className="stacked">
      {data.map((s) => (
        <button key={s.meta.ageDays} className="stacked-row" onClick={() => onPick?.(s.meta.ageDays)}>
          <span className="stacked-label mono">{s.meta.ageDays}d</span>
          <span className="stacked-bar">
            {keys.map((k) => {
              const c = s.categories[k];
              return c.k ? (
                <span key={k} className={`seg seg-${k}`} style={{ width: `${c.p * 100}%`, background: CAT_COLORS[k] }}
                  title={`${CATEGORY_LABEL[k]}: ${c.k}/${c.n} (${fmtPct(c.p)}, 95% CI ${fmtPct(c.lo)}–${fmtPct(c.hi)})`}>
                  {c.p >= 0.06 && <em>{c.k}</em>}
                </span>
              ) : null;
            })}
          </span>
          <span className="stacked-n mono dim">n={s.valid}{s.categories.alive.k === 0 ? <><br /><span className="alive-note">0 alive (≤{fmtPct(s.categories.alive.hi)})</span></> : null}</span>
        </button>
      ))}
      <div className="legend">
        {keys.map((k) => <span key={k}><i style={{ background: CAT_COLORS[k] }} className={`sw sw-${k}`} />{CATEGORY_LABEL[k]}</span>)}
      </div>
    </div>
  );
}

/** Halteres: % de tokens indexados com liquidez ≥ limiar segundo o índice vs. verificada na cadeia, por coorte. */
export function Dumbbell({ data, threshold }: { data: CohortSummary[]; threshold: number }) {
  const W = 560, rowH = 58, left = 54, right = 24, top = 26, H = top + data.length * rowH + 20;
  const x = (v: number) => left + v * (W - left - right);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="dumbbell" role="img"
      aria-label={`Share of indexed tokens with at least $${threshold} liquidity: index-reported vs chain-verified, by cohort`}>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={top - 8} y2={H - 14} className="grid" />
          <text x={x(t)} y={H - 2} className="axis" textAnchor="middle">{t * 100}%</text>
        </g>
      ))}
      {data.map((s, i) => {
        const y = top + i * rowH + rowH / 2, a = s.displayedAtLeast, b = s.verifiedAtLeast;
        return (
          <g key={s.meta.ageDays}>
            <text x={8} y={y + 4} className="axis mono">{s.meta.ageDays}d</text>
            <line x1={x(b.p)} x2={x(a.p)} y1={y} y2={y} className="db-link" />
            <rect x={x(a.lo)} y={y - 9} width={x(a.hi) - x(a.lo)} height={18} className="db-ci-index" rx={3} />
            <rect x={x(b.lo)} y={y - 9} width={Math.max(x(b.hi) - x(b.lo), 2)} height={18} className="db-ci-chain" rx={3} />
            <circle cx={x(a.p)} cy={y} r={6} className="db-index"><title>{`Index-reported ≥ $${threshold}: ${a.k}/${a.n}`}</title></circle>
            <circle cx={x(b.p)} cy={y} r={6} className="db-chain"><title>{`Chain-verified ≥ $${threshold}: ${b.k}/${b.n}`}</title></circle>
            <text x={x(a.p)} y={y - 14} className="db-label index" textAnchor="middle">{a.k}/{a.n}</text>
            <text x={x(b.p) + (b.p < 0.04 ? 4 : 0)} y={y + 24} className="db-label chain" textAnchor={b.p < 0.04 ? 'start' : 'middle'}>{b.k}/{b.n}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Parcela NÃO indexada por coorte, eixo a partir de 0 (pontos independentes, não linha: coortes são grupos diferentes). */
export function CoverageDots({ data }: { data: CohortSummary[] }) {
  const W = 420, H = 200, top = 30, bottom = 34, max = 0.3;
  const y = (v: number) => top + (1 - Math.min(v, max) / max) * (H - top - bottom);
  const xs = data.map((_, i) => 90 + i * ((W - 140) / Math.max(data.length - 1, 1)));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="coverage" role="img" aria-label="Share of sampled tokens without a token-to-pool link, by cohort, with 95% confidence intervals">
      {[0, 0.1, 0.2, 0.3].map((t) => (
        <g key={t}><line x1={50} x2={W - 10} y1={y(t)} y2={y(t)} className="grid" /><text x={44} y={y(t) + 4} className="axis" textAnchor="end">{t * 100}%</text></g>
      ))}
      {data.map((s, i) => {
        const k = s.valid - s.indexed.k, lo = 1 - s.indexed.hi, hi = 1 - s.indexed.lo, p = k / s.valid;
        return (
          <g key={s.meta.ageDays}>
            <rect x={xs[i] - 16} y={y(p)} width={32} height={y(0) - y(p)} className="ni-bar" rx={2} />
            <line x1={xs[i]} x2={xs[i]} y1={y(lo)} y2={y(hi)} className="ni-ci" />
            <line x1={xs[i] - 6} x2={xs[i] + 6} y1={y(hi)} y2={y(hi)} className="ni-ci" />
            <text x={xs[i]} y={Math.min(y(hi), y(p)) - 8} className="db-label ni" textAnchor="middle">{fmtPct(p, 0)} · {k}/{s.valid}</text>
            <text x={xs[i]} y={H - 12} className="axis mono" textAnchor="middle">{s.meta.ageDays}d cohort</text>
          </g>
        );
      })}
    </svg>
  );
}
