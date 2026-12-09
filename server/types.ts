// Tipos compartilhados entre o servidor ao vivo e o cliente. Sem dependências de runtime.
import type { CohortMeta, Token } from '../src/lib/metrics';
import type { RetentionBin } from '../src/lib/retention';
import type { ReconcileSummary } from '../src/lib/reconcile';

/** Amostra pública (data/chain-sample.json): só dados da blockchain. */
export interface ChainSample {
  version: 1;
  description: string;
  drawnAt: string;
  cohorts: { meta: CohortMeta; rows: { signature: string; createdAt: string; mint: string | null; bondingCurve: string | null }[] }[];
  retentionHours: { cohort: number; hourStart: string; onchainCreations: number }[];
}

/** Metadados de toda resposta ao vivo: quando a consulta foi feita e de onde veio. */
export interface LiveMeta {
  section: string;
  fetchedAt: string;            // início da consulta às fontes
  finishedAt: string;
  servedAt: string;             // quando o servidor respondeu (pode ser de cache)
  fromCache: boolean;
  stale: boolean;               // fonte falhou e o servidor devolveu o último resultado bom (≤ 24 h)
  ttlMinutes: number;
  nextRefreshAfter: string;
  calls: { coingecko: number; solana: number };
  errors: string[];             // mensagens sem chave nem URL com chave
}

export interface LiveCohort { meta: LiveMeta; cohort: { meta: CohortMeta; tokens: Token[] }; reconcile: ReconcileSummary }
export interface LiveRetention { meta: LiveMeta; bins: RetentionBin[] }
export interface LiveStatus {
  liveEnabled: boolean;         // há chave configurada no servidor (o valor nunca sai do servidor)
  plan: 'analyst' | 'none';
  ttlMinutes: number;
  budget: { day: string; used: number; limit: number };
  sections: string[];
  sample: { drawnAt: string; cohorts: number[]; tokens: number };
}
