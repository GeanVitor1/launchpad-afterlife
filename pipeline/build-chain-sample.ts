// V118 — Amostra pública: SÓ dados da blockchain Solana (nenhum valor da CoinGecko).
// Entrada: data/census-pumpfun-{1,7,30}d.json (collect/chain-census.mjs) + criações on-chain por hora (do snapshot privado,
// se houver; senão as horas já registradas em data/chain-sample.json).
// Saída: data/chain-sample.json — moldura, sementes, assinaturas, mints, PDAs das curvas e criações on-chain por hora.
// O modo ao vivo (server/live.ts) re-observa estes tokens agora: estado da curva na Solana + índice na CoinGecko.
// Uso: npx tsx pipeline/build-chain-sample.ts
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ChainSample } from '../server/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cohorts: ChainSample['cohorts'] = [];
for (const d of [1, 7, 30]) {
  const raw = JSON.parse(readFileSync(join(root, 'data', `census-pumpfun-${d}d.json`), 'utf8'));
  const s = raw.summary;
  cohorts.push({
    meta: {
      ageDays: d, windowStart: s.window_utc[0], windowEnd: s.window_utc[1], populationN: s.frame_N_ok, failedTx: s.frame_failed_tx,
      drawn: s.n_drawn, seed: s.seed, observedAt: new Date(Date.parse(s.window_utc[1]) + d * 86400_000).toISOString(),
      source: 'Solana RPC (mainnet-beta): getSignaturesForAddress frame on the pump.fun mint authority + getTransaction (Create)',
    },
    // só campos on-chain: o mint e a PDA da curva vêm da transação de criação, não do índice
    rows: raw.rows.filter((r: any) => r.is_create).map((r: any) => ({
      signature: r.signature, createdAt: r.created, mint: r.mint ?? null, bondingCurve: r.chain?.bonding_curve ?? null,
    })),
  });
}
// Criações on-chain por hora absoluta (contadas na moldura on-chain): o lado da cadeia das horas de retenção.
const snapPath = join(root, 'src', 'data', 'snapshot.json');
const hours = new Map<string, { cohort: number; hourStart: string; onchainCreations: number }>();
if (existsSync(snapPath)) {
  const snap = JSON.parse(readFileSync(snapPath, 'utf8'));
  for (const b of snap.retention?.bins ?? []) if (b.mode === 'spread') hours.set(b.hourStart, { cohort: b.cohort, hourStart: b.hourStart, onchainCreations: b.onchainCreations });
} else if (existsSync(join(root, 'data', 'chain-sample.json'))) {
  // repositório público: sem o snapshot privado, mantém as horas já contadas na moldura on-chain
  for (const h of JSON.parse(readFileSync(join(root, 'data', 'chain-sample.json'), 'utf8')).retentionHours ?? []) hours.set(h.hourStart, h);
}
const sample: ChainSample = {
  version: 1,
  description: 'pump.fun launches drawn at random from the Solana chain (pre-registered methodology, commit 813715b). Public blockchain data only: no CoinGecko values.',
  drawnAt: '2026-12-08',
  cohorts,
  retentionHours: [...hours.values()].sort((a, b) => a.cohort - b.cohort || a.hourStart.localeCompare(b.hourStart)),
};
writeFileSync(join(root, 'data', 'chain-sample.json'), JSON.stringify(sample, null, 1));
console.log(`chain-sample: ${cohorts.map((c) => `${c.meta.ageDays}d=${c.rows.length}`).join(' ')} | hours=${sample.retentionHours.length}`);
