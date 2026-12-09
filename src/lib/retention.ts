// Retenção do índice (megafilter) e estado dos campos da API — tipos e métricas puras, sem rede.
// Princípios: o census on-chain é o denominador; ausência de dado nunca vira zero; nenhuma causa é atribuída.
import { proportion, type Proportion } from './metrics';

/** Campo como veio da API: valor, null explícito ou ausente. */
export type Field<T> = { kind: 'value'; value: T } | { kind: 'null' } | { kind: 'absent' };

export interface ProObservation {
  observedAt: string;                 // início da coleta Analyst (não é a criação do token)
  poolByAddress: boolean;             // pools/multi devolveu a curva pelo endereço
  baseTokenMatches: boolean | null;   // token base do pool = mint do census
  dex: string | null;
  poolCreatedAt: string | null;
  reserveUsd: Field<string>;
  tx24: Field<{ buys?: number; sells?: number }>;
  launchpadCompleted: Field<boolean>;
  inMegafilter: boolean | null;       // null = não consultado / erro
  /** atIsLowerBound: a paginação de trades/range parou antes do fim da janela; `at` é só o mínimo do último trade. */
  lastTrade: { status: 'found' | 'none_in_window' | 'error' | 'not_queried'; at: string | null; atIsLowerBound: boolean; windowFrom: string | null; windowTo: string | null };
  /** Rechecagem de tokens/{mint}/pools pela Analyst (V117). null = não rechecado (só os sem vínculo no censo são). */
  tokenLookup: TokenLookup | null;
}

export type LookupClass = 'link_present_analyst' | 'link_absent_analyst' | 'other_pools_only' | 'lookup_http_error' | 'lookup_no_data';
export interface TokenLookup {
  at: string; serverDate: string | null; httpStatus: number | string;
  responseKind: 'pools' | 'empty_array' | 'data_null' | 'data_absent' | 'data_not_array' | 'http_error';
  classification: LookupClass; byAddressAt: string | null; byAddressReturned: boolean | null;
}
export const LOOKUP_LABEL: Record<LookupClass, string> = {
  link_present_analyst: 'Link present on Analyst re-check',
  link_absent_analyst: 'No token→pool link, confirmed on Analyst',
  other_pools_only: 'Lookup lists other pools, not this curve',
  lookup_http_error: 'Re-check failed (HTTP error), unknown',
  lookup_no_data: 'Re-check returned no data field, unknown',
};

export interface RetentionBin {
  cohort: number; mode: 'spread' | 'edge'; queriedAt: string; hourStart: string; ageHoursAtQuery: [number, number];
  onchainCreations: number; megafilterPools: number; megafilterPoolsInExactHour: number; pages: number; error: string | number | null;
  /** legacy: janela "horas atrás" fixada no início (deriva durante a paginação). fixed-ref: recalculada por página pelo relógio do servidor, com folga.
   *  sliced: sem paginação; a hora é dividida em fatias que cabem numa página (deduplicadas por endereço). */
  method: 'legacy' | 'fixed-ref' | 'sliced'; duplicatesAcrossPages: number | null; capped: boolean | null;
}
export interface RetentionRun { files: string[]; at: string; bins: RetentionBin[] }

export type ReserveState = 'value' | 'zero' | 'null' | 'absent' | 'not_returned' | 'not_collected';
/** Estado da reserva exibida: distingue zero explícito de null, de campo ausente e de pool não devolvido. */
export function reserveState(p: ProObservation | null | undefined): ReserveState {
  if (!p) return 'not_collected';
  if (!p.poolByAddress) return 'not_returned';
  if (p.reserveUsd.kind !== 'value') return p.reserveUsd.kind;
  const v = Number(p.reserveUsd.value);
  return Number.isFinite(v) && v === 0 ? 'zero' : 'value';
}
export const RESERVE_STATE_LABEL: Record<ReserveState, string> = {
  value: 'Reserve reported', zero: 'Reserve reported as 0', null: 'Reserve field is null (no data)', absent: 'Reserve field missing',
  not_returned: 'Pool not returned by address', not_collected: 'Not collected',
};

/** Negociações nas últimas 24 h: null quando o campo é null/ausente (nunca zero por omissão). */
export function tx24Of(p: ProObservation | null | undefined): number | null {
  if (!p || !p.poolByAddress || p.tx24.kind !== 'value') return null;
  const { buys, sells } = p.tx24.value;
  // uma metade ausente torna a soma desconhecida (não completamos com zero)
  if (buys == null || sells == null) return null;
  return buys + sells;
}

export interface SampleRetention { ageDays: number; n: number; megafilter: Proportion; byAddress: Proportion; notQueried: number }
/** Retenção na amostra sorteada: denominador = sorteios com mint identificado e consulta feita. */
export function sampleRetention(ageDays: number, obs: (ProObservation | null | undefined)[]): SampleRetention {
  const q = obs.filter((o): o is ProObservation => !!o && o.inMegafilter != null);
  return { ageDays, n: q.length, megafilter: proportion(q.filter((o) => o.inMegafilter).length, q.length),
    byAddress: proportion(q.filter((o) => o.poolByAddress).length, q.length), notQueried: obs.length - q.length };
}

export interface BinSummary { cohort: number; bins: number; onchain: number; megafilter: number; ratio: number; minRatio: number; maxRatio: number; ageRange: [number, number]; methods: RetentionBin['method'][]; queriedAt: [string, string] }
/** Contagens de populações (não amostras) por hora absoluta alinhada; a razão é descritiva, sem IC. */
export function binSummary(bins: RetentionBin[], mode: RetentionBin['mode'] = 'spread'): BinSummary[] {
  const by = new Map<number, RetentionBin[]>();
  for (const b of latestPerHour(bins.filter((x) => x.mode === mode))) { if (b.error != null || b.onchainCreations <= 0) continue; (by.get(b.cohort) ?? by.set(b.cohort, []).get(b.cohort)!).push(b); }
  return [...by].sort((a, b) => a[0] - b[0]).map(([cohort, bs]) => {
    const r = bs.map((b) => b.megafilterPoolsInExactHour / b.onchainCreations);
    const on = bs.reduce((a, b) => a + b.onchainCreations, 0), mf = bs.reduce((a, b) => a + b.megafilterPoolsInExactHour, 0);
    return { cohort, bins: bs.length, onchain: on, megafilter: mf, ratio: mf / on, minRatio: Math.min(...r), maxRatio: Math.max(...r),
      ageRange: [Math.min(...bs.map((b) => b.ageHoursAtQuery[0])), Math.max(...bs.map((b) => b.ageHoursAtQuery[1]))],
      methods: [...new Set(bs.map((b) => b.method))], queriedAt: [bs.map((b) => b.queriedAt).sort()[0], bs.map((b) => b.queriedAt).sort().at(-1)!] };
  });
}

/** Uma medição por hora absoluta: prefere sliced, depois fixed-ref, depois legacy; dentro do método, a mais recente. */
export function latestPerHour(bins: RetentionBin[]): RetentionBin[] {
  const m = new Map<string, RetentionBin>();
  const rank = (b: RetentionBin) => (b.method === 'sliced' ? 2 : b.method === 'fixed-ref' ? 1 : 0);
  for (const b of bins) {
    const k = `${b.cohort}|${b.hourStart}`; const o = m.get(k);
    if (!o || rank(b) > rank(o) || (rank(b) === rank(o) && b.queriedAt > o.queriedAt)) m.set(k, b);
  }
  return [...m.values()].sort((a, b) => a.hourStart.localeCompare(b.hourStart));
}

/** Mesma hora absoluta consultada mais de uma vez com o MESMO método: como a contagem mudou entre as consultas. */
export function stability(bins: RetentionBin[], method: RetentionBin['method'] = 'legacy') {
  const m = new Map<string, RetentionBin[]>();
  for (const b of bins) if (b.error == null && b.method === method) { const k = `${b.cohort}|${b.hourStart}`; (m.get(k) ?? m.set(k, []).get(k)!).push(b); }
  return [...m.values()].filter((a) => a.length > 1).map((a) => {
    const s = [...a].sort((x, y) => x.queriedAt.localeCompare(y.queriedAt)), f = s[0], l = s[s.length - 1];
    return { cohort: f.cohort, hourStart: f.hourStart, first: { at: f.queriedAt, pools: f.megafilterPoolsInExactHour }, last: { at: l.queriedAt, pools: l.megafilterPoolsInExactHour },
      minutesApart: (Date.parse(l.queriedAt) - Date.parse(f.queriedAt)) / 60000, onchain: f.onchainCreations, queries: a.length };
  });
}

/** Pares de métodos para a mesma hora, medidos com até `maxMin` minutos de diferença: tamanho do efeito do método de contagem. */
export function driftComparison(bins: RetentionBin[], a: RetentionBin['method'] = 'legacy', b: RetentionBin['method'] = 'fixed-ref', maxMin = 15) {
  const legacy = bins.filter((x) => x.method === a && x.error == null);
  const out: { cohort: number; hourStart: string; onchain: number; legacy: number; fixed: number; legacyOutsideHour: number; legacyDupes: number | null; fixedDupes: number | null }[] = [];
  for (const f of bins) {
    if (f.method !== b || f.error != null) continue;
    const l = legacy.filter((x) => x.cohort === f.cohort && x.hourStart === f.hourStart && Math.abs(Date.parse(f.queriedAt) - Date.parse(x.queriedAt)) < maxMin * 60_000)
      .sort((x, y) => Math.abs(Date.parse(f.queriedAt) - Date.parse(x.queriedAt)) - Math.abs(Date.parse(f.queriedAt) - Date.parse(y.queriedAt)))[0];
    if (!l) continue;
    out.push({ cohort: f.cohort, hourStart: f.hourStart, onchain: f.onchainCreations, legacy: l.megafilterPoolsInExactHour, fixed: f.megafilterPoolsInExactHour,
      legacyOutsideHour: l.megafilterPools - l.megafilterPoolsInExactHour, legacyDupes: l.duplicatesAcrossPages, fixedDupes: f.duplicatesAcrossPages });
  }
  return out;
}

export type Recency = 'recent' | 'not_recent' | 'unknown';
/** Houve negociação nos últimos `days` dias antes de `observedAt`? 'unknown' quando a consulta não permite dizer. */
export function tradeRecency(o: ProObservation, createdAt: string, days = 7): Recency {
  const lt = o.lastTrade, ref = Date.parse(o.observedAt), from = ref - days * 86400_000, slack = 60_000;
  if (lt.status === 'error' || lt.status === 'not_queried') return 'unknown';
  if (lt.status === 'found' && lt.at != null && Date.parse(lt.at) >= from) return 'recent';
  // "sem trade recente" exige janela que chega ao presente e começa antes de (ref − days) ou da criação do token
  if (lt.windowTo == null || ref - Date.parse(lt.windowTo) > 3600_000) return 'unknown';
  if (lt.windowFrom == null || Date.parse(lt.windowFrom) > Math.max(from, Date.parse(createdAt)) + slack) return 'unknown';
  // limite inferior antigo: o último trade real pode estar dentro dos últimos `days` dias
  if (lt.status === 'found' && lt.atIsLowerBound) return 'unknown';
  return 'not_recent';
}

export interface AssocItem { cohort: number; createdAt: string; obs: ProObservation | null | undefined }
export type AssocCells = { both: number; mfOnly: number; tradeOnly: number; neither: number; unknown: number; n: number; agreement: number; ageRuleAgree: number };
/**
 * Associação observada (não regra documentada): presença no megafilter × negociação nos últimos `days` dias,
 * no total e por coorte, com a linha de base "só a idade" (prevê presença quando o token tem menos de `days` dias).
 */
export function recentTradeAssociation(items: AssocItem[], days = 7) {
  const blank = (): AssocCells => ({ both: 0, mfOnly: 0, tradeOnly: 0, neither: 0, unknown: 0, n: 0, agreement: NaN, ageRuleAgree: 0 });
  const tot = blank(), per = new Map<number, AssocCells>();
  for (const it of items) {
    const c = per.get(it.cohort) ?? per.set(it.cohort, blank()).get(it.cohort)!;
    const o = it.obs;
    const r: Recency = !o || o.inMegafilter == null ? 'unknown' : tradeRecency(o, it.createdAt, days);
    if (r === 'unknown') { c.unknown++; tot.unknown++; continue; }
    const mf = o!.inMegafilter!, rec = r === 'recent';
    const k = mf && rec ? 'both' : mf ? 'mfOnly' : rec ? 'tradeOnly' : 'neither';
    c[k]++; tot[k]++;
    const young = Date.parse(o!.observedAt) - Date.parse(it.createdAt) < days * 86400_000;
    if (young === mf) { c.ageRuleAgree++; tot.ageRuleAgree++; }
  }
  const fin = (c: AssocCells) => { c.n = c.both + c.mfOnly + c.tradeOnly + c.neither; c.agreement = c.n ? (c.both + c.neither) / c.n : NaN; return c; };
  return { ...fin(tot), byCohort: [...per].sort((a, b) => a[0] - b[0]).map(([cohort, c]) => ({ cohort, ...fin(c) })) };
}
