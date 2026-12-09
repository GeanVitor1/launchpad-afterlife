// Origem dos dados do app. Publicação: SOMENTE modo ao vivo (servidor próprio, /api/live/*).
// Desenvolvimento privado: o snapshot local (src/data/snapshot.json) só é incluído quando VITE_ALLOW_PRIVATE_SNAPSHOT=1
// e o arquivo existe; a exportação pública não tem o arquivo, e o build sem a variável nem tenta importá-lo.
import type { Snapshot } from './schema';
import type { LiveCohort, LiveMeta, LiveRetention, LiveStatus } from '../../server/types';
import { reconcileTokens } from './reconcile';

export type DataMode =
  | { kind: 'live'; fetchedFrom: string; fetchedTo: string; servedAt: string; nextRefreshAfter: string; ttlMinutes: number; stale: boolean;
      fromCache: boolean; sections: { section: string; ok: boolean; message?: string; meta?: LiveMeta }[]; callsCoingecko: number; callsSolana: number }
  | { kind: 'snapshot'; generatedAt: string };

export type Progress = Record<string, 'loading' | 'ok' | 'error'>;

const PRIVATE = import.meta.env.VITE_ALLOW_PRIVATE_SNAPSHOT === '1'
  ? import.meta.glob<{ default: unknown }>('../data/snapshot.json')
  : {};
export const privateSnapshotAvailable = Object.keys(PRIVATE).length > 0;
export async function loadPrivateSnapshot(): Promise<unknown> {
  const f = Object.values(PRIVATE)[0];
  if (!f) throw new Error('No private snapshot in this build.');
  return (await f()).default;
}

export class LiveUnavailable extends Error {
  constructor(public code: string, message: string) { super(message); }
}

async function getJson<T>(url: string): Promise<T> {
  let r: Response;
  try { r = await fetch(url, { headers: { accept: 'application/json' } }); } catch { throw new LiveUnavailable('server_unreachable', 'The app server could not be reached.'); }
  const body = await r.json().catch(() => null);
  if (!r.ok) throw new LiveUnavailable(body?.error ?? `http_${r.status}`, body?.message ?? `Server answered HTTP ${r.status}.`);
  return body as T;
}

export async function loadLive(onProgress: (p: Progress) => void): Promise<{ snapshot: Snapshot; mode: DataMode }> {
  const status = await getJson<LiveStatus>('/api/live/status');
  if (!status.liveEnabled) throw new LiveUnavailable('live_disabled', 'The server has no CoinGecko API key configured, so live data is unavailable.');
  const progress: Progress = Object.fromEntries(status.sections.map((s) => [s, 'loading']));
  onProgress({ ...progress });
  const settled = await Promise.allSettled(status.sections.map(async (s) => {
    try { const r = await getJson<LiveCohort | LiveRetention>(`/api/live/${s}`); progress[s] = 'ok'; return r; }
    catch (e) { progress[s] = 'error'; throw e; }
    finally { onProgress({ ...progress }); }
  }));
  const sections = status.sections.map((section, i) => {
    const r = settled[i];
    return r.status === 'fulfilled' ? { section, ok: true, meta: r.value.meta } : { section, ok: false, message: (r.reason as Error).message };
  });
  const cohortRes = settled.flatMap((r) => (r.status === 'fulfilled' && 'cohort' in r.value ? [r.value] : [])).sort((a, b) => a.cohort.meta.ageDays - b.cohort.meta.ageDays);
  const ret = settled.flatMap((r) => (r.status === 'fulfilled' && 'bins' in r.value ? [r.value] : []))[0] ?? null;
  if (!cohortRes.length) throw new LiveUnavailable('no_live_cohorts', sections.find((s) => !s.ok)?.message ?? 'No live cohort could be loaded.');
  const metas = sections.flatMap((s) => (s.meta ? [s.meta] : []));
  const min = (xs: string[]) => [...xs].sort()[0], max = (xs: string[]) => [...xs].sort().pop()!;
  const fetchedFrom = min(metas.map((m) => m.fetchedAt)), fetchedTo = max(metas.map((m) => m.finishedAt));
  const tokens = cohortRes.flatMap((c) => c.cohort.tokens);
  const rec = reconcileTokens(tokens);
  const proCalls = metas.reduce((a, m) => a + m.calls.coingecko, 0);
  const snapshot: Snapshot = {
    generatedAt: fetchedTo,
    methodology: { preRegisteredCommit: '813715b', primary: { minLiquidityUsd: 1000, minTrades24h: 10 } },
    reconcile: rec.comparable ? { file: 'live', at: fetchedFrom, curves: tokens.filter((t) => t.curve).length, comparable: rec.comparable,
      median_rel_error: rec.medianRelError, within_5pct: rec.within5pct } : null,
    cohorts: cohortRes.map((c) => c.cohort),
    pro: { file: 'live', at: fetchedFrom, finishedAt: fetchedTo, calls: proCalls },
    recheck: { file: 'live', at: fetchedFrom, finishedAt: fetchedTo, calls: null },
    retention: ret ? { files: ['live'], at: ret.meta.fetchedAt, bins: ret.bins } : null,
    launchpads: null,
  };
  const mode: DataMode = { kind: 'live', fetchedFrom, fetchedTo, servedAt: max(metas.map((m) => m.servedAt)), nextRefreshAfter: min(metas.map((m) => m.nextRefreshAfter)),
    ttlMinutes: status.ttlMinutes, stale: metas.some((m) => m.stale), fromCache: metas.every((m) => m.fromCache), sections, callsCoingecko: proCalls,
    callsSolana: metas.reduce((a, m) => a + m.calls.solana, 0) };
  return { snapshot, mode };
}
