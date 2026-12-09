// V117 — Rechecagem dos tokens "sem vínculo token→pool" na CoinGecko API Analyst (auditoria V116, E1).
// O censo (keyless, API pública da GeckoTerminal, ~13:30–14:30 UTC) não achou pool em tokens/{mint}/pools para estes mints.
// Aqui: 1 chamada pools/multi (as 25 curvas, mesmo instante) + 1 chamada tokens/{mint}/pools por mint, ambas pela Analyst.
// Guarda horário UTC (local e do servidor), status HTTP, resposta original e a classificação individual. Só leitura.
// Saída: data/pro/recheck-unlinked-<ts>.json (gitignored). Uso: node collect/recheck-unlinked.mjs
import fs from 'node:fs';
import { get, usage, plan } from './cg.mjs';
if (plan() !== 'pro') { console.error('Precisa da chave Analyst.'); process.exit(2); }
const proFile = fs.readdirSync('data/pro').filter((f) => f.startsWith('census-pro-')).sort().at(-1);
const pro = JSON.parse(fs.readFileSync('data/pro/' + proFile, 'utf8'));
const rows = pro.rows.filter((r) => r.mint && r.censusPools === 0);
if (rows.length === 0) throw new Error('nenhum token sem vínculo no censo');

// estado de um campo: valor / null / ausente (nunca vira zero)
const F = (o, k) => (o == null || !(k in o) ? { kind: 'absent' } : o[k] === null ? { kind: 'null' } : { kind: 'value', value: o[k] });

// 1) pools/multi das curvas, no mesmo instante da rechecagem
const t0 = new Date().toISOString();
const multi = await get(`/onchain/networks/solana/pools/multi/${rows.map((r) => r.curve).join(',')}`);
const byAddr = new Map(multi.ok ? multi.json.data.map((p) => [p.attributes.address, p]) : []);

// 2) tokens/{mint}/pools, um por mint
const out = [];
for (const r of rows) {
  const requestedAt = new Date().toISOString();
  const q = await get(`/onchain/networks/solana/tokens/${r.mint}/pools`);
  let responseKind, pools = null;
  if (!q.ok) responseKind = 'http_error';
  else if (!('data' in q.json)) responseKind = 'data_absent';
  else if (q.json.data === null) responseKind = 'data_null';
  else if (!Array.isArray(q.json.data)) responseKind = 'data_not_array';
  else if (q.json.data.length === 0) responseKind = 'empty_array';
  else responseKind = 'pools';
  if (responseKind === 'pools') pools = q.json.data.map((p) => ({
    address: p.attributes.address, dex: p.relationships?.dex?.data?.id ?? null,
    baseToken: p.relationships?.base_token?.data?.id?.replace(/^solana_/, '') ?? null,
    quoteToken: p.relationships?.quote_token?.data?.id?.replace(/^solana_/, '') ?? null,
    isOwnCurve: p.attributes.address === r.curve, reserveUsd: F(p.attributes, 'reserve_in_usd'), poolCreatedAt: p.attributes.pool_created_at ?? null,
  }));
  const own = pools?.find((p) => p.isOwnCurve) ?? null;
  const m = byAddr.get(r.curve);
  const classification =
    responseKind === 'http_error' ? 'lookup_http_error'
    : ['data_absent', 'data_null', 'data_not_array'].includes(responseKind) ? 'lookup_no_data'
    : own ? 'link_present_analyst'
    : responseKind === 'pools' ? 'other_pools_only'
    : 'link_absent_analyst';
  out.push({
    cohort: r.cohort, mint: r.mint, curve: r.curve, created: r.created,
    lookup: { requestedAt, respondedAt: q.fetchedAt ?? null, serverDate: q.serverDate ?? null, httpStatus: q.status, responseKind,
      rawResponse: q.ok ? q.json : { errorBody: q.body ?? null }, pools },
    byAddress: m ? { returned: true, baseToken: m.relationships?.base_token?.data?.id?.replace(/^solana_/, '') ?? null,
      dex: m.relationships?.dex?.data?.id ?? null, poolCreatedAt: m.attributes.pool_created_at ?? null, reserveUsd: F(m.attributes, 'reserve_in_usd') }
      : { returned: multi.ok ? false : null, httpStatus: multi.status },
    classification,
  });
  console.log(r.cohort, r.mint.slice(0, 8), q.status, responseKind, classification);
}
const res = { at: t0, finishedAt: new Date().toISOString(), plan: 'analyst', source: proFile,
  multi: { requestedAt: t0, respondedAt: multi.fetchedAt ?? null, serverDate: multi.serverDate ?? null, httpStatus: multi.status, returned: byAddr.size },
  usage, rows: out };
const file = `data/pro/recheck-unlinked-${t0.replace(/[:.]/g, '-')}.json`;
fs.writeFileSync(file, JSON.stringify(res));
console.log('wrote', file, 'calls', usage.calls, 'multi returned', byAddr.size, '/', rows.length);
