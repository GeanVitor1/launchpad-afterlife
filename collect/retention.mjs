// V116 — Retenção do megafilter contra a moldura on-chain, na MESMA hora absoluta (não por idade aproximada).
// Para cada coorte do census, toma B blocos de 1 h dentro da janela on-chain (raw/samples/frame-*.json: [assinatura, blockTime])
// e conta: criações on-chain na hora × pools pump-fun que o megafilter devolve para a mesma hora (idade convertida a cada chamada;
// paginação completa, sort=pool_created_at_desc, até a página vir com < 20). Só leitura. Saída: data/pro/retention-<ts>.json
// Uso: node collect/retention.mjs [blocosPorCoorte=4] [spread|edge] [fixed-ref|legacy|compare]  (padrão: fixed-ref)
//   spread = blocos espalhados na janela de 24 h; edge = as últimas horas da janela (idades mais novas de cada coorte).
import fs from 'node:fs';
import { get, usage, plan } from './cg.mjs';
if (plan() !== 'pro') { console.error('Precisa da chave Analyst (arquivo ou CG_PRO_API_KEY).'); process.exit(2); }
const B = Number(process.argv[2] || 4), MODE = process.argv[3] === 'edge' ? 'edge' : 'spread';
const frames = {};
for (const d of [1, 7, 30]) {
  const meta = JSON.parse(fs.readFileSync(`data/census-pumpfun-${d}d.json`, 'utf8')).summary;
  const files = fs.readdirSync('raw/samples').filter((f) => f.startsWith(`frame-pumpfun-${d}d-`)).sort();
  // usa a moldura cujo tamanho bate com o census publicado
  const f = files.map((x) => [x, JSON.parse(fs.readFileSync('raw/samples/' + x, 'utf8'))]).find(([, a]) => a.length === meta.frame_N_ok);
  if (!f) throw new Error(`moldura do census ${d}d não encontrada`);
  frames[d] = { file: f[0], times: f[1].map(([, t]) => t), window: meta.window_utc.map((x) => Date.parse(x) / 1000) };
}
const out = { at: new Date().toISOString(), alignment: 'hour-aligned', mode: MODE, blocksPerCohort: B, bins: [] };
// Contagem de uma hora absoluta [t0, t1) no megafilter.
//  legacy:    "horas atrás" calculadas UMA vez pelo relógio local; o servidor avança durante a paginação (deriva).
//  fixed-ref: "horas atrás" recalculadas a CADA página a partir do relógio do servidor (cabeçalho Date, offset medido),
//             janela consultada com folga de PAD s nos dois lados; a hora exata é filtrada aqui por pool_created_at.
const PAD = 120;
let offsetMs = null; // relógio do servidor − relógio local, medido nas respostas (Date tem resolução de 1 s)
const noteOffset = (r) => { if (!r.serverDate || !r.fetchedAt) return; const o = Date.parse(r.serverDate) + 500 - Date.parse(r.fetchedAt); offsetMs = offsetMs == null ? o : 0.8 * offsetMs + 0.2 * o; };
async function countHour(t0, t1, method) {
  const seen = new Map(); let pages = 0, err = null, dupes = 0, capped = false; const pageLog = [];
  const fixedNow = Date.now() / 1000;
  for (let page = 1; ; page++) {
    if (page > 200) { capped = true; break; }
    const nowS = method === 'legacy' ? fixedNow : (Date.now() + (offsetMs ?? 0)) / 1000;
    const a = method === 'legacy' ? t0 : t0 - PAD, b = method === 'legacy' ? t1 : t1 + PAD;
    const hmin = +((nowS - b) / 3600).toFixed(5), hmax = +((nowS - a) / 3600).toFixed(5);
    const r = await get(`/onchain/pools/megafilter?networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=${hmin}&pool_created_hour_max=${hmax}&page=${page}`);
    pages++; noteOffset(r);
    if (!r.ok) { err = r.status; break; }
    let d = 0;
    for (const p of r.json.data) { if (seen.has(p.attributes.address)) { dupes++; d++; } seen.set(p.attributes.address, { created: p.attributes.pool_created_at, token: p.relationships?.base_token?.data?.id?.replace(/^solana_/, '') }); }
    pageLog.push({ page, hmin, hmax, n: r.json.data.length, dupes: d, serverDate: r.serverDate ?? null });
    if (r.json.data.length < 20) break;
  }
  const inHour = [...seen.values()].filter((p) => { const t = Date.parse(p.created) / 1000; return t >= t0 && t < t1; });
  return { pages, err, dupes, capped, returned: seen.size, inHour: inHour.length, tokens: inHour.map((p) => p.token), pageLog };
}
//  sliced:    EXPERIMENTAL, NÃO VÁLIDO (V117): a API não respeita janelas < ~1 min (collect/window-granularity.mjs: 10 s → 0 pools
//             dentro de um minuto que tinha 20). Gastou 1.274 chamadas numa hora e foi interrompido. Mantido só como registro.
//             Ideia original: sem paginação. A hora é dividida em fatias absolutas (4 partes, recursivamente) até cada fatia caber em
//             UMA página (< 20 pools); fatias vizinhas se sobrepõem 2 s e os pools são deduplicados por endereço.
//             Evita a deriva e a ordenação instável entre páginas (empates de pool_created_at). Fatia ≤ 2 s ainda cheia: pagina.
const OVERLAP = 2;
async function countHourSliced(t0, t1) {
  const seen = new Map(); let calls = 0, err = null, slices = 0, fullTiny = 0;
  const stack = [[t0, t1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let page = 1, full = false;
    for (;;) {
      const nowS = (Date.now() + (offsetMs ?? 0)) / 1000;
      const hmin = +((nowS - (b + OVERLAP)) / 3600).toFixed(6), hmax = +((nowS - (a - OVERLAP)) / 3600).toFixed(6);
      const r = await get(`/onchain/pools/megafilter?networks=solana&dexes=pump-fun&sort=pool_created_at_desc&pool_created_hour_min=${hmin}&pool_created_hour_max=${hmax}&page=${page}`);
      calls++; noteOffset(r);
      if (!r.ok) { err = r.status; break; }
      const n = r.json.data.length;
      full = n >= 20;
      if (full && page === 1 && b - a > 2) break; // subdivide sem usar estes itens
      for (const p of r.json.data) seen.set(p.attributes.address, { created: p.attributes.pool_created_at, token: p.relationships?.base_token?.data?.id?.replace(/^solana_/, '') });
      if (!full) break;
      if (page === 1) fullTiny++;
      page++;
      if (page > 50) { err = 'tiny-slice-cap'; break; }
    }
    if (err) break;
    if (full && page === 1 && b - a > 2) { const w = (b - a) / 4; for (let k = 3; k >= 0; k--) stack.push([a + k * w, a + (k + 1) * w]); continue; }
    slices++;
  }
  const inHour = [...seen.values()].filter((p) => { const t = Date.parse(p.created) / 1000; return t >= t0 && t < t1; });
  return { pages: calls, err, dupes: null, capped: err === 'tiny-slice-cap', returned: seen.size, inHour: inHour.length, tokens: inHour.map((p) => p.token),
    pageLog: [{ slices, fullTinySlices: fullTiny, calls }] };
}
const METHODS = MODE_METHODS();
function MODE_METHODS() {
  const m = process.argv[4];
  return m === 'compare' ? ['legacy', 'fixed-ref'] : m === 'legacy' ? ['legacy'] : m === 'sliced-experimental' ? ['sliced'] : ['fixed-ref'];
}
out.methods = METHODS; out.padSeconds = PAD;
for (const d of [1, 7, 30]) {
  const { times, window, file } = frames[d];
  const span = window[1] - window[0];
  for (let i = 0; i < B; i++) {
    const t0 = MODE === 'edge' ? window[1] - (i + 1) * 3600 : Math.floor(window[0] + ((i + 0.5) * span) / B - 1800), t1 = t0 + 3600;
    const onchain = times.filter((t) => t >= t0 && t < t1).length;
    for (const method of METHODS) {
      const queriedAt = new Date().toISOString(), q0 = Date.now() / 1000;
      const c = method === 'sliced' ? await countHourSliced(t0, t1) : await countHour(t0, t1, method);
      const bin = { cohort: d, mode: MODE, method, queriedAt, frame: file, hourStart: new Date(t0 * 1000).toISOString(),
        ageHoursAtQuery: [+((q0 - t1) / 3600).toFixed(4), +((q0 - t0) / 3600).toFixed(4)], onchainCreations: onchain,
        megafilterPools: c.returned, megafilterPoolsInExactHour: c.inHour, pages: c.pages, duplicatesAcrossPages: c.dupes, capped: c.capped,
        serverOffsetMs: offsetMs == null ? null : Math.round(offsetMs), error: c.err, tokens: c.tokens, pageLog: c.pageLog };
      out.bins.push(bin);
      console.log(d, method, bin.hourStart, 'onchain', onchain, 'returned', c.returned, 'exact', c.inHour, 'pages', c.pages, 'dupes', c.dupes, 'offsetMs', bin.serverOffsetMs, c.err ?? '');
    }
  }
}
out.usage = usage;
fs.mkdirSync('data/pro', { recursive: true });
const file = `data/pro/retention-${out.at.replace(/[:.]/g, '-')}.json`;
fs.writeFileSync(file, JSON.stringify(out));
console.log('wrote', file, 'calls', usage.calls);
