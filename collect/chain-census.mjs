// Amostra IMPARCIAL de lançamentos do pump.fun tirada da própria Solana (não do índice da CoinGecko), e checagem do
// que a CoinGecko/GeckoTerminal ainda devolve para cada token — teste direto de viés de sobrevivência, sem chave.
// Uso: node collect/chain-census.mjs <idadeDias> <n> [seed]
// Moldura: toda criação do pump.fun assina com a mint authority TSLvdd1p… (verificado: 12/12 txs = CreateV2/Create).
// Sorteio: lista TODAS as criações da janela (moldura, N exato) e tira amostra aleatória simples com semente registrada.
// Saída: collect/census-pumpfun-<d>d.json (contagens + linhas) e respostas brutas em raw/samples/.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { get, plan } from './cg.mjs';
import { PublicKey } from '@solana/web3.js';
const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');

const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const MINT_AUTH = 'TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rpc(method, params) {
  for (let i = 0; i < 6; i++) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (r.status === 429) { await sleep(4000 * (i + 1)); continue; }
    const j = await r.json();
    if (j.error) return { error: j.error };
    return { result: j.result };
  }
  return { error: { message: '429' } };
}
// PRNG determinística (semente registrada no JSON) — o sorteio é reproduzível e não escolhido a dedo.
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const [dArg = '7', nArg = '30', seedArg] = process.argv.slice(2);
const d = Number(dArg), n = Number(nArg), seed = seedArg ? Number(seedArg) : Date.now() % 1e9;
const rand = mulberry32(seed);
const nowSlot = (await rpc('getSlot', [])).result;
const nowTime = (await rpc('getBlockTime', [nowSlot - 50])).result;
async function slotAt(t) { // busca por secante usando getBlockTime
  let s = nowSlot - Math.round((nowTime - t) / 0.4);
  for (let i = 0; i < 8; i++) {
    let bt; for (let k = 0; k < 20 && !bt; k++) { const r = await rpc('getBlockTime', [s + k]); bt = r.result; if (bt) s += k; }
    if (Math.abs(bt - t) < 20) return s;
    const rate = (nowTime - bt) / (nowSlot - s) || 0.4; s += Math.round((t - bt) / rate);
  }
  return s;
}
const winEnd = nowTime - d * 86400, winStart = winEnd - 86400;
// 1) Moldura completa: todas as assinaturas da mint authority na janela (paginando para trás a partir do fim da janela).
const endSlot = await slotAt(winEnd);
let anchor; for (let k = 0; k < 30 && !anchor; k++) {
  const b = await rpc('getBlock', [endSlot + k, { transactionDetails: 'signatures', rewards: false, maxSupportedTransactionVersion: 1 }]);
  anchor = b.result?.signatures?.[0];
}
const frame = []; let before = anchor, failed = 0, pages = 0;
while (true) {
  const page = (await rpc('getSignaturesForAddress', [MINT_AUTH, { before, limit: 1000 }])).result || [];
  pages++; if (!page.length) break;
  for (const x of page) { if (x.blockTime >= winStart && x.blockTime < winEnd) { if (x.err) failed++; else frame.push(x); } }
  if (page.at(-1).blockTime < winStart) break;
  before = page.at(-1).signature;
}
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'raw', 'samples', `frame-pumpfun-${d}d-${new Date().toISOString().replace(/[:.]/g, '-')}.json`),
  JSON.stringify(frame.map((x) => [x.signature, x.blockTime])));
console.log(`moldura: ${frame.length} criações ok (+${failed} com erro) em ${pages} páginas`);
// 2) Amostra aleatória simples sem reposição (Fisher-Yates parcial com PRNG semeada).
const idx = [...frame.keys()];
for (let i = 0; i < Math.min(n, idx.length); i++) { const j = i + Math.floor(rand() * (idx.length - i)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
const rows = [];
for (let i = 0; i < Math.min(n, idx.length); i++) {
  const pick = frame[idx[i]];
  const tx = (await rpc('getTransaction', [pick.signature, { encoding: 'json', maxSupportedTransactionVersion: 1 }])).result;
  const isCreate = (tx?.meta?.logMessages || []).some((l) => /^Program log: Instruction: Create/.test(l));
  const keys = new Set([...(tx?.transaction?.message?.accountKeys || []), ...(tx?.meta?.loadedAddresses?.writable || []), ...(tx?.meta?.loadedAddresses?.readonly || [])]);
  const pre = new Set((tx?.meta?.preTokenBalances || []).map((x) => x.mint));
  const cands = [...new Set((tx?.meta?.postTokenBalances || []).map((x) => x.mint))].filter((m) => !pre.has(m));
  // o mint lançado é o candidato cuja PDA de bonding curve está entre as contas da transação (evita pegar o mint do quote)
  const mint = cands.find((m) => keys.has(PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(m).toBuffer()], PUMP)[0].toBase58()));
  const row = { created: new Date(pick.blockTime * 1000).toISOString(), signature: pick.signature, is_create: isCreate, mint: mint ?? null };
  if (mint) { // estado on-chain da bonding curve (PDA ['bonding-curve', mint]); byte 48 = complete (graduou)
    const [bc] = PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(mint).toBuffer()], PUMP);
    const acc = (await rpc('getAccountInfo', [bc.toBase58(), { encoding: 'base64' }])).result?.value;
    const data = acc ? Buffer.from(acc.data[0], 'base64') : null;
    row.chain = { bonding_curve: bc.toBase58(), exists: !!acc, complete: data ? data[48] === 1 : null,
      real_token_reserves_raw: data ? data.readBigUInt64LE(24).toString() : null,
      real_quote_reserves_raw: data ? data.readBigUInt64LE(32).toString() : null };
  }
  if (mint) { // o que a CoinGecko (via GeckoTerminal sem chave / pro-api com chave) devolve para este token
    const r = await get(`/onchain/networks/solana/tokens/${mint}/pools?page=1&include=quote_token`, `census-${d}d-${i}`);
    row.cg_status = r.status;
    if (r.ok) {
      row.pools = r.json.data.map((p) => ({ address: p.attributes.address, dex: p.relationships?.dex?.data?.id,
        created: p.attributes.pool_created_at, reserve_usd: Number(p.attributes.reserve_in_usd),
        tx24: (p.attributes.transactions?.h24?.buys ?? 0) + (p.attributes.transactions?.h24?.sells ?? 0),
        vol24: Number(p.attributes.volume_usd?.h24 ?? 0), quote_usd: Number(p.attributes.quote_token_price_usd),
        quote_decimals: (r.json.included || []).find((t) => t.id === p.relationships?.quote_token?.data?.id)?.attributes?.decimals ?? null }));
      // Liquidez real (METODOLOGIA v2): AMM -> reserve_in_usd; curva não concluída -> reservas REAIS de quote on-chain x preço
      const curve = row.pools.find((p) => p.address === row.chain?.bonding_curve);
      const ownPools = row.pools.filter((p) => p.dex !== 'pump-fun' || p === curve); // exclui curvas de outros tokens que usam este como quote
      let lr = ownPools.filter((p) => p !== curve).reduce((a, p) => a + p.reserve_usd, 0), curveReal = null;
      if (curve && row.chain?.exists && !row.chain.complete && curve.quote_decimals != null) {
        curveReal = Number(row.chain.real_quote_reserves_raw) / 10 ** curve.quote_decimals * curve.quote_usd; lr += curveReal;
      }
      row.curve_reserve_usd_cg = curve ? curve.reserve_usd : null; row.curve_real_quote_usd = curveReal;
      row.Lr = lr; row.T24 = ownPools.reduce((a, p) => a + p.tx24, 0);
    }
    if (!row.pools?.length) { const t2 = await get(`/onchain/networks/solana/tokens/${mint}`, `census-${d}d-${i}-token`);
      row.cg_token_status = t2.status; }
  }
  rows.push(row);
  console.log(i, row.created, row.mint, row.cg_status, row.chain?.complete ? 'GRAD' : '', `Lr=${row.Lr?.toFixed?.(2)} T24=${row.T24} curveCG=${row.curve_reserve_usd_cg}`, (row.pools || []).map((p) => `${p.dex}:$${Math.round(p.reserve_usd)}:${p.tx24}tx`).join(' '));
}
const found = rows.filter((r) => r.pools?.length);
const liq = (r) => r.pools.reduce((a, p) => a + p.reserve_usd, 0), tx = (r) => r.pools.reduce((a, p) => a + p.tx24, 0);
const summary = {
  plan: plan(), rpc: RPC.includes('mainnet-beta') ? 'public mainnet-beta' : 'custom', seed, age_days: d,
  window_utc: [new Date(winStart * 1000).toISOString(), new Date(winEnd * 1000).toISOString()],
  frame_N_ok: frame.length, frame_failed_tx: failed, frame_pages: pages, n_drawn: rows.length, n_creates_confirmed: rows.filter((r) => r.is_create).length,
  creation_rate_per_hour: Math.round(frame.length / 24),
  mint_not_identified: rows.filter((r) => !r.mint).length,
  cg_found: found.length, cg_token_404: rows.filter((r) => r.cg_status === 404).length,
  cg_pools_empty: rows.filter((r) => r.cg_status === 200 && !r.pools?.length).length,
  cg_errors_other: rows.filter((r) => r.mint && ![200, 404].includes(r.cg_status)).length,
  cg_token_known_but_no_pools: rows.filter((r) => r.mint && !r.pools?.length && r.cg_token_status === 200).length,
  chain_curve_complete: rows.filter((r) => r.chain?.complete).length,
  chain_curve_missing: rows.filter((r) => r.chain && !r.chain.exists).length,
  graduated_has_pumpswap_pool: found.filter((r) => r.pools.some((p) => p.dex !== 'pump-fun')).length,
  naive_reserve_ge_1000_usd: found.filter((r) => liq(r) >= 1000).length,
  categories_primary: { NI: rows.filter((r) => r.mint && !r.pools?.length).length,
    SL: found.filter((r) => r.Lr < 1000).length, Z: found.filter((r) => r.Lr >= 1000 && r.T24 < 10).length,
    V: found.filter((r) => r.Lr >= 1000 && r.T24 >= 10).length, erro: rows.filter((r) => !r.mint || ![200, 404].includes(r.cg_status)).length },
  zero_trades_24h: found.filter((r) => tx(r) === 0).length,
  note: 'Contagens brutas da amostra de teste (gate de viés). Estatística final segue METODOLOGIA-METRICAS.md.',
};
function median(a) { a = [...a].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; }
const here = dirname(fileURLToPath(import.meta.url));
writeFileSync(join(here, `census-pumpfun-${d}d.json`), JSON.stringify({ summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
