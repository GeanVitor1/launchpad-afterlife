// V115 — amplia a validação da fórmula de venda com vendas reais em SLOTS ALEATÓRIOS (seed fixa), com checagens
// independentes do evento: variação de lamports da conta da curva, do fee recipient e do creator vault (meta da transação).
// Só leitura (RPC público). Uso: node collect/collect-sells.mjs <nBlocks> <seed> [spanDays]
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { PublicKey } = createRequire(process.cwd() + '/package.json')('@solana/web3.js');
const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const DISC = 'bddb7fd34ee661ee';
const [nBlocks = 40, seed = 115, spanDays = 7] = process.argv.slice(2).map(Number);
let s = seed >>> 0; const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function rpc(method, params, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (r.status === 429) { await sleep(2000 * (i + 1)); continue; }
    const j = await r.json(); if (j.error) { if ([-32007, -32009, -32004].includes(j.error.code)) return null; console.error('rpc error', j.error.code, j.error.message.slice(0, 80)); return null; } return j.result;
  }
  return null;
}
const pk = (b, o) => new PublicKey(b.subarray(o, o + 32)).toBase58();
const u64 = (b, o) => b.readBigUInt64LE(o);
function parse(b) {
  if (b.length < 225 || b.subarray(0, 8).toString('hex') !== DISC) return null;
  return { mint: pk(b, 8), sol: u64(b, 40), tok: u64(b, 48), isBuy: b[56] === 1, user: pk(b, 57), vSolPost: u64(b, 97), vTokPost: u64(b, 105), rSolPost: u64(b, 113), rTokPost: u64(b, 121),
    feeRecipient: pk(b, 129), feeBps: u64(b, 161), fee: u64(b, 169), creator: pk(b, 177), creatorFeeBps: u64(b, 209), creatorFee: u64(b, 217) };
}
const ceilDiv = (a, b) => (a + b - 1n) / b;
const tip = await rpc('getSlot', [{ commitment: 'finalized' }]);
const span = Math.round(spanDays * 216_000);
const out = []; let blocks = 0, skipped = 0;
while (blocks < nBlocks) {
  const slot = tip - 1000 - Math.floor(rnd() * span);
  const blk = await rpc('getBlock', [slot, { encoding: 'json', maxSupportedTransactionVersion: 1, transactionDetails: 'full', rewards: false }]);
  if (!blk) { skipped++; if (skipped > nBlocks * 3) throw new Error('too many skipped slots'); continue; }
  blocks++; let inBlock = 0;
  for (const tx of blk.transactions) {
    if (tx.meta?.err || !tx.meta?.logMessages?.some((l) => l.includes(PUMP.toBase58()))) continue;
    const evs = tx.meta.logMessages.filter((l) => l.startsWith('Program data: ')).map((l) => parse(Buffer.from(l.slice(14), 'base64'))).filter(Boolean);
    if (!evs.length) continue;
    // chaves da transação (estáticas + carregadas por lookup table), na ordem dos saldos da meta
    const ak = tx.transaction?.message?.accountKeys;
    if (!Array.isArray(ak)) continue;
    const keys = ak.map((k) => (typeof k === 'string' ? k : k.pubkey)).concat(tx.meta.loadedAddresses?.writable ?? [], tx.meta.loadedAddresses?.readonly ?? []);
    const delta = (addr) => { const i = keys.indexOf(addr); return i < 0 ? null : BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]); };
    const sig = tx.transaction.signatures?.[0];
    for (const e of evs) {
      if (e.isBuy || inBlock >= 15) continue;
      inBlock++;
      const curve = PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(e.mint).toBuffer()], PUMP)[0].toBase58();
      const vault = PublicKey.findProgramAddressSync([Buffer.from('creator-vault'), new PublicKey(e.creator).toBuffer()], PUMP)[0].toBase58();
      const sameCurve = evs.filter((x) => x.mint === e.mint).length, sameRecipient = evs.filter((x) => x.feeRecipient === e.feeRecipient).length, sameCreator = evs.filter((x) => x.creator === e.creator).length;
      // estado ANTES da venda reconstruído do estado DEPOIS informado pelo evento
      const vT = e.vTokPost - e.tok, vQ = e.vSolPost + e.sol;
      const gross = (vQ * e.tok) / (vT + e.tok);
      const row = { slot, sig, mint: e.mint, curve, feeBps: String(e.feeBps), creatorFeeBps: String(e.creatorFeeBps),
        standard: e.vSolPost - e.rSolPost === 30_000_000_000n && e.vTokPost - e.rTokPost === 279_900_000_000_000n,
        vQuoteOffset: String(e.vSolPost - e.rSolPost), tok: String(e.tok), vSolPost: String(e.vSolPost), vTokPost: String(e.vTokPost), rSolPost: String(e.rSolPost), rTokPost: String(e.rTokPost), eventGross: String(e.sol), formulaGross: String(gross), grossDiff: String(gross - e.sol),
        eventFee: String(e.fee), formulaFee: String(ceilDiv(e.sol * e.feeBps, 10000n)), eventCreatorFee: String(e.creatorFee), formulaCreatorFee: String(ceilDiv(e.sol * e.creatorFeeBps, 10000n)),
        seller: e.user, sellerIsFeePayer: keys[0] === e.user, sellerDelta: String(delta(e.user)), txFee: String(tx.meta.fee),
        sellsBySellerInTx: evs.filter((x) => x.user === e.user).length,
        otherPositiveDeltas: keys.map((k, i) => [k, tx.meta.postBalances[i] - tx.meta.preBalances[i]]).filter(([k, d]) => d > 0 && k !== e.user).map(([k, d]) => `${k}:${d}`),
        curveDelta: sameCurve === 1 ? String(delta(curve)) : null, recipientDelta: sameRecipient === 1 ? String(delta(e.feeRecipient)) : null, vaultDelta: sameCreator === 1 ? String(delta(vault)) : null };
      out.push(row);
    }
  }
  process.stdout.write(`block ${blocks}/${nBlocks} slot ${slot} sells ${out.length}\n`);
  await sleep(600);
}
fs.mkdirSync('audit', { recursive: true });
const file = `audit/sell-validation-v115-seed${seed}.json`;
fs.writeFileSync(file, JSON.stringify({ rpc: 'public mainnet-beta', seed, nBlocks: blocks, skippedSlots: skipped, spanDays, tipSlot: tip, collectedAt: new Date().toISOString(), rows: out }, null, 1));
console.log('wrote', file, out.length);
