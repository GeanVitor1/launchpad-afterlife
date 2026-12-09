// V116 — Recoleta Analyst (CoinGecko Pro) dos 300 tokens do census on-chain. Só leitura.
// Por token: pools/multi pela curva (50/chamada) → reserva/transações/graduação, preservando null × "0.0" × campo ausente;
// presença no megafilter (janela de ±1 min em torno da criação on-chain); última negociação observada via trades/range
// (janelas ≤ 30 d; "nenhuma negociação na janela" ≠ "morto"); tokens/{mint}/pools só para graduados (pool de destino).
// Saída: data/pro/census-pro-<ts>.json (fora do repositório público: dado da API). Uso: node collect/pro-census.mjs
import fs from 'node:fs';
import { get, usage, plan } from './cg.mjs';
import { lastTradeOf } from './last-trade.mjs';
if (plan() !== 'pro') { console.error('Precisa da chave Analyst.'); process.exit(2); }
const S = (v) => (v === undefined ? { kind: 'absent' } : v === null ? { kind: 'null' } : { kind: 'value', value: v });
const at = new Date().toISOString();
const rows = [];
for (const d of [1, 7, 30]) for (const r of JSON.parse(fs.readFileSync(`data/census-pumpfun-${d}d.json`, 'utf8')).rows)
  rows.push({ cohort: d, mint: r.mint ?? null, created: r.created, signature: r.signature, curve: r.chain?.bonding_curve ?? null, chainComplete: r.chain?.complete ?? null, censusPools: r.pools?.length ?? 0 });
// 1) pools/multi
const curves = rows.filter((r) => r.curve).map((r) => r.curve);
const multi = new Map(); const multiCalls = [];
for (let i = 0; i < curves.length; i += 50) {
  const q = await get(`/onchain/networks/solana/pools/multi/${curves.slice(i, i + 50).join(',')}`);
  multiCalls.push({ i, ok: q.ok, status: q.status, returned: q.ok ? q.json.data.length : 0, fetchedAt: q.fetchedAt ?? null });
  if (q.ok) for (const p of q.json.data) multi.set(p.attributes.address, p);
}
for (const r of rows) {
  const p = r.curve ? multi.get(r.curve) : undefined;
  r.multi = p ? { returned: true, baseToken: p.relationships?.base_token?.data?.id?.replace(/^solana_/, '') ?? null, dex: p.relationships?.dex?.data?.id ?? null,
    poolCreatedAt: p.attributes.pool_created_at ?? null, reserveUsd: S(p.attributes.reserve_in_usd), tx24: S(p.attributes.transactions?.h24),
    volume24: S(p.attributes.volume_usd?.h24), launchpadCompleted: S(p.attributes.launchpad_details?.completed),
    launchpadMigratedTo: S(p.attributes.launchpad_details?.migrated_destination_pool_address) } : { returned: false };
}
// 2) megafilter (±1 min)
for (const r of rows) {
  if (!r.mint) { r.megafilter = { status: 'skipped_no_mint' }; continue; }
  const ageH = (Date.now() - Date.parse(r.created)) / 3.6e6, half = 1 / 60;
  let found = false, pages = 0, err = null, seen = 0;
  for (let page = 1; page <= 6 && !found; page++) {
    const q = await get(`/onchain/pools/megafilter?networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=${(ageH - half).toFixed(4)}&pool_created_hour_max=${(ageH + half).toFixed(4)}&page=${page}`);
    pages++;
    if (!q.ok) { err = q.status; break; }
    seen += q.json.data.length;
    found = q.json.data.some((x) => x.attributes.address === r.curve || x.relationships?.base_token?.data?.id === `solana_${r.mint}`);
    if (q.json.data.length < 20) break;
  }
  r.megafilter = { status: err ? 'error' : 'ok', found, pages, seenInWindow: seen, error: err, queriedAt: new Date().toISOString() };
}
// 3) última negociação observada (trades/range, janelas de ≤ 30 d, da mais recente para trás)
// margem de 2 min: a API recusa (400) 'to' no futuro do relógio dela
const nowS = Math.floor(Date.now() / 1000) - 120;
for (const r of rows) r.lastTrade = await lastTradeOf(r, nowS);
// 4) graduados: pool de destino
for (const r of rows.filter((x) => x.chainComplete && x.mint)) {
  const q = await get(`/onchain/networks/solana/tokens/${r.mint}/pools`);
  r.destination = q.ok ? q.json.data.filter((p) => p.attributes.address !== r.curve).map((p) => ({ address: p.attributes.address, dex: p.relationships?.dex?.data?.id, reserveUsd: S(p.attributes.reserve_in_usd), tx24: S(p.attributes.transactions?.h24) })) : { status: q.status };
}
fs.mkdirSync('data/pro', { recursive: true });
const file = `data/pro/census-pro-${at.replace(/[:.]/g, '-')}.json`;
fs.writeFileSync(file, JSON.stringify({ at, finishedAt: new Date().toISOString(), plan: 'analyst', multiCalls, usage, rows }));
console.log('wrote', file, JSON.stringify(usage));
