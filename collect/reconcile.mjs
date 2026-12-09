// Reconciliação de `reserve_in_usd` (CoinGecko: "Total reserve in USD") com as reservas da bonding curve lidas on-chain
// no MESMO instante (diferença de segundos). Objetivo: entender que conceito cada número mede, sem chamar nenhum de "errado".
// Para cada curva da amostra (data/census-*.json):
//   on-chain: virtual_token, virtual_quote, real_token, real_quote, complete   (getMultipleAccounts, layout pump.fun)
//   indexador: reserve_in_usd, base_token_price_usd, quote_token_price_usd, decimais (pools/multi + include)
// Hipóteses testadas (qual reproduz reserve_in_usd?):
//   H1 = real_token·P_base + real_quote·P_quote   (estoque real dos dois lados a preço marginal)
//   H2 = virtual_token·P_base + virtual_quote·P_quote (inclui reservas virtuais)
//   H3 = real_quote·P_quote (só o quote efetivamente depositado)
// Uso: node collect/reconcile.mjs   -> data/reconcile-<timestamp>.json
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, plan } from './cg.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rpc(method, params) {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (r.status === 429) { await sleep(4000 * (i + 1)); continue; }
    const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result;
  }
  throw new Error('rpc 429');
}
const curves = [];
for (const d of [1, 7, 30]) {
  const { rows } = JSON.parse(readFileSync(join(here, '..', 'data', `census-pumpfun-${d}d.json`), 'utf8'));
  for (const r of rows) if (r.chain?.exists && r.pools?.some((p) => p.address === r.chain.bonding_curve)) curves.push({ cohort: d, mint: r.mint, curve: r.chain.bonding_curve });
}
const out = [];
for (let i = 0; i < curves.length; i += 30) {
  const batch = curves.slice(i, i + 30);
  const t0 = new Date().toISOString();
  const cg = await get(`/onchain/networks/solana/pools/multi/${batch.map((b) => b.curve).join(',')}?include=base_token,quote_token`, `reconcile-${i}`);
  const acc = await rpc('getMultipleAccounts', [batch.map((b) => b.curve), { encoding: 'base64' }]);
  const t1 = new Date().toISOString();
  const inc = new Map((cg.ok ? cg.json.included || [] : []).map((t) => [t.id, t.attributes]));
  batch.forEach((b, k) => {
    const v = acc.value[k]; const data = v ? Buffer.from(v.data[0], 'base64') : null;
    const p = cg.ok ? cg.json.data.find((x) => x.attributes.address === b.curve) : null;
    const row = { ...b, cg_status: cg.status, cg_pool_found: !!p, chain_found: !!data, observed_between: [t0, t1] };
    if (data) Object.assign(row, { vTok: data.readBigUInt64LE(8).toString(), vQuote: data.readBigUInt64LE(16).toString(),
      rTok: data.readBigUInt64LE(24).toString(), rQuote: data.readBigUInt64LE(32).toString(), complete: data[48] === 1 });
    if (p) {
      const a = p.attributes, bt = inc.get(p.relationships?.base_token?.data?.id), qt = inc.get(p.relationships?.quote_token?.data?.id);
      Object.assign(row, { reserve_in_usd: Number(a.reserve_in_usd), p_base: Number(a.base_token_price_usd), p_quote: Number(a.quote_token_price_usd),
        base_decimals: bt?.decimals ?? null, quote_decimals: qt?.decimals ?? null, quote_symbol: qt?.symbol ?? null, quote_address: qt?.address ?? null,
        tx24: (a.transactions?.h24?.buys ?? 0) + (a.transactions?.h24?.sells ?? 0) });
    }
    if (data && p && row.base_decimals != null && row.quote_decimals != null) {
      const tok = (x) => Number(x) / 10 ** row.base_decimals, q = (x) => Number(x) / 10 ** row.quote_decimals;
      row.H1_real_two_sided = tok(row.rTok) * row.p_base + q(row.rQuote) * row.p_quote;
      row.H2_virtual_two_sided = tok(row.vTok) * row.p_base + q(row.vQuote) * row.p_quote;
      row.H3_real_quote_only = q(row.rQuote) * row.p_quote;
      row.base_inventory_usd = tok(row.rTok) * row.p_base;
    }
    out.push(row);
  });
  console.log(`${Math.min(i + 30, curves.length)}/${curves.length}`);
}
const ok = out.filter((r) => r.H1_real_two_sided != null && r.reserve_in_usd > 0);
const relErr = (h) => ok.map((r) => Math.abs(r[h] - r.reserve_in_usd) / r.reserve_in_usd).sort((a, b) => a - b);
const med = (a) => a[Math.floor(a.length / 2)];
const within = (a, t) => a.filter((x) => x <= t).length;
const summary = { plan: plan(), at: new Date().toISOString(), curves: curves.length, comparable: ok.length,
  median_rel_error: { H1: med(relErr('H1_real_two_sided')), H2: med(relErr('H2_virtual_two_sided')), H3: med(relErr('H3_real_quote_only')) },
  within_5pct: { H1: within(relErr('H1_real_two_sided'), 0.05), H2: within(relErr('H2_virtual_two_sided'), 0.05), H3: within(relErr('H3_real_quote_only'), 0.05) },
  quote_symbols: Object.fromEntries(Object.entries(ok.reduce((m, r) => (m[r.quote_symbol] = (m[r.quote_symbol] || 0) + 1, m), {}))) };
writeFileSync(join(here, '..', 'data', `reconcile-${summary.at.replace(/[:.]/g, '-')}.json`), JSON.stringify({ summary, rows: out }, null, 2));
console.log(JSON.stringify(summary, null, 2));
