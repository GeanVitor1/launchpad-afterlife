// Tabela final a partir dos JSON do census, aplicando EXATAMENTE a metodologia v2 pré-registrada (METODOLOGIA-METRICAS.md).
// Uso: node collect/stats.mjs collect/census-pumpfun-1d.json collect/census-pumpfun-7d.json ...
import { readFileSync } from 'node:fs';

function wilson(k, n, z = 1.96) {
  if (!n) return [null, null];
  const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const pct = (x) => (x == null ? '—' : (100 * x).toFixed(1) + '%');
// Correção de implementação (08/12, declarada): `tokens/{mint}/pools` também devolve bonding curves de OUTROS tokens que usam
// este como quote (dex pump-fun, endereço ≠ curva própria). Elas não são pools do token e têm reserva virtual: ficam fora.
function own(r) { return (r.pools || []).filter((p) => p.dex !== 'pump-fun' || p.address === r.chain?.bonding_curve); }
function fix(r) {
  if (!r.pools?.length) return r;
  const o = own(r), amm = o.filter((p) => p.address !== r.chain?.bonding_curve);
  return { ...r, Lr: amm.reduce((a, p) => a + p.reserve_usd, 0) + (r.curve_real_quote_usd ?? 0), T24: o.reduce((a, p) => a + p.tx24, 0) };
}
function classify(r, Lmin, Tmin) {
  r = fix(r);
  if (!r.mint || ![200, 404].includes(r.cg_status)) return 'erro';
  if (!r.pools?.length) return 'NI';
  if (r.Lr < Lmin) return 'SL';
  return r.T24 < Tmin ? 'Z' : 'V';
}
for (const f of process.argv.slice(2)) {
  const { summary: s, rows } = JSON.parse(readFileSync(f, 'utf8'));
  const valid = rows.filter((r) => r.is_create && classify(r, 1000, 10) !== 'erro');
  const n = valid.length;
  console.log(`\n## pump.fun, idade ${s.age_days} d — janela ${s.window_utc.join(' → ')} — N_pop=${s.frame_N_ok} — n=${n} (sorteados ${s.n_drawn}, semente ${s.seed})`);
  console.log('| Categoria | k | p | IC 95% (Wilson) | estimativa na população |');
  console.log('|---|---|---|---|---|');
  for (const k of ['V', 'Z', 'SL', 'NI']) {
    const c = valid.filter((r) => classify(r, 1000, 10) === k).length, [lo, hi] = wilson(c, n);
    console.log(`| ${k} | ${c} | ${pct(c / n)} | ${pct(lo)}–${pct(hi)} | ${Math.round(lo * s.frame_N_ok)}–${Math.round(hi * s.frame_N_ok)} |`);
  }
  const g = valid.filter((r) => r.chain?.complete).length, [glo, ghi] = wilson(g, n);
  console.log(`| Graduados (atributo) | ${g} | ${pct(g / n)} | ${pct(glo)}–${pct(ghi)} | — |`);
  const idx = valid.filter((r) => r.pools?.length);
  const naive = idx.filter((r) => r.pools.reduce((a, p) => a + p.reserve_usd, 0) >= 1000).length;
  const real = idx.filter((r) => fix(r).Lr >= 1000).length;
  console.log(`Cobertura do índice CoinGecko: ${idx.length}/${n} = ${pct(idx.length / n)}.`);
  console.log(`Liquidez ≥ US$1.000: exibida (reserve_in_usd) ${naive}/${idx.length} vs. real ${real}/${idx.length}.`);
  const sens = [];
  for (const L of [100, 1000, 10000]) for (const T of [1, 10, 50]) {
    const v = valid.filter((r) => classify(r, L, T) === 'V').length, z = valid.filter((r) => classify(r, L, T) === 'Z').length;
    sens.push(`L≥${L}/T≥${T}: V ${v}, Z ${z}`);
  }
  console.log('Sensibilidade: ' + sens.join(' · '));
}
