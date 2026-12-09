// Última negociação observada de um pool via trades/range (janelas ≤ 30 d, da mais recente para trás).
// 'none_in_window' = nenhuma negociação na janela consultada; não significa token morto.
import { get } from './cg.mjs';
export async function lastTradeOf(r, nowS) {
  if (!r.curve || !r.multi.returned) return { status: 'not_queried' };
  const createdS = Math.floor(Date.parse(r.created) / 1000);
  const windows = [[Math.max(createdS, nowS - 7 * 86400), nowS], [Math.max(createdS, nowS - 30 * 86400), nowS - 7 * 86400]].filter(([a, b]) => b > a);
  let last = null, err = null, calls = 0, covered = null, capped = false;
  for (const [from, to] of windows) {
    let page = 1, max = null;
    while (page <= 5) {
      const q = await get(`/onchain/networks/solana/pools/${r.curve}/trades/range?from=${from}&to=${to}&per_page=100&page=${page}`);
      calls++;
      if (!q.ok) { err = q.status; break; }
      for (const t of q.json.data) { const ts = t.attributes.block_timestamp; if (!max || ts > max) max = ts; }
      if (q.json.data.length < 100) break;
      page++;
      if (page > 5) capped = true;
    }
    covered = covered ? [from, covered[1]] : [from, to];
    if (err || max) { last = max; break; }
  }
  // capped: mais de 500 negociações na janela; 'at' é então um limite inferior da última negociação
  return { status: err ? 'error' : last ? 'found' : 'none_in_window', at: last, atIsLowerBound: capped, windowFrom: covered ? new Date(covered[0] * 1000).toISOString() : null,
    windowTo: covered ? new Date(covered[1] * 1000).toISOString() : null, error: err, calls };
}
