// Clientes das fontes ao vivo, só no servidor. A chave da CoinGecko vem de CG_PRO_API_KEY e nunca é registrada,
// devolvida ou colocada em URL: vai só no cabeçalho x-cg-pro-api-key. Mensagens de erro não incluem URL nem cabeçalhos.

export const CG_BASE = 'https://pro-api.coingecko.com/api/v3';

export function cgKey(env: Record<string, string | undefined> = process.env): string | null {
  const k = env.CG_PRO_API_KEY?.trim();
  return k && !/\s/.test(k) ? k : null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Orçamento diário de chamadas à CoinGecko por instância do servidor (controle de cota; zera à meia-noite UTC). */
export class Budget {
  day = '';
  used = 0;
  constructor(public limit: number, private now: () => number = Date.now) {}
  private roll() { const d = new Date(this.now()).toISOString().slice(0, 10); if (d !== this.day) { this.day = d; this.used = 0; } }
  remaining() { this.roll(); return Math.max(0, this.limit - this.used); }
  take(n = 1): boolean { this.roll(); if (this.used + n > this.limit) return false; this.used += n; return true; }
}

export interface CgResult { ok: boolean; status: number | string; json?: any; serverDate: string | null; fetchedAt: string }
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** Só caminhos montados pelo próprio servidor chegam aqui (nenhum parâmetro do visitante vira caminho). */
export class CoinGecko {
  calls = 0;
  constructor(private key: string, private budget: Budget, private fetcher: Fetcher = fetch, private retryMs = 2000) {}
  async get(path: string): Promise<CgResult> {
    const fetchedAt = new Date().toISOString();
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (!this.budget.take()) return { ok: false, status: 'budget', serverDate: null, fetchedAt };
      this.calls++;
      let res: Response;
      try {
        res = await this.fetcher(CG_BASE + path, { headers: { accept: 'application/json', 'x-cg-pro-api-key': this.key }, signal: AbortSignal.timeout(20_000) });
      } catch {
        if (attempt < 3) { await sleep(this.retryMs * attempt); continue; }
        return { ok: false, status: 'network', serverDate: null, fetchedAt };
      }
      const serverDate = res.headers.get('date') ? new Date(res.headers.get('date')!).toISOString() : null;
      if (res.status === 429 || res.status >= 500) { await res.body?.cancel(); if (attempt < 3) { await sleep(this.retryMs * attempt); continue; } }
      if (!res.ok) { await res.body?.cancel(); return { ok: false, status: res.status, serverDate, fetchedAt }; }
      try { return { ok: true, status: res.status, json: await res.json(), serverDate, fetchedAt }; } catch { return { ok: false, status: 'bad_json', serverDate, fetchedAt }; }
    }
    return { ok: false, status: 429, serverDate: null, fetchedAt };
  }
}

/** RPC da Solana (somente leitura). Sem carteira, sem assinatura, sem transação. */
export class SolanaRpc {
  calls = 0;
  constructor(private url: string, private fetcher: Fetcher = fetch, private retryMs = 1000) {}
  async call<T = any>(method: string, params: unknown[]): Promise<T> {
    for (let i = 0; i < 4; i++) {
      this.calls++;
      try {
        const r = await this.fetcher(this.url, { method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(20_000) });
        if (r.status === 429 || r.status >= 500) { await r.body?.cancel(); await sleep(this.retryMs * 2 ** i); continue; }
        const j: any = await r.json();
        if (j.error) throw new Error(`Solana RPC error ${j.error.code ?? ''}`.trim());
        return j.result as T;
      } catch (e) {
        if (i === 3) throw e instanceof Error ? e : new Error('Solana RPC failed');
        await sleep(this.retryMs * 2 ** i);
      }
    }
    throw new Error('Solana RPC rate limited');
  }
}

export interface CurveAccount { vTok: string; vQuote: string; rTok: string; rQuote: string; complete: boolean }
/** Layout da conta BondingCurve do pump.fun (discriminador de 8 bytes; u64 LE; flag complete no byte 48). */
export function decodeCurve(b64: string): CurveAccount | null {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (bin.length < 49) return null;
  const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const u64 = (o: number) => dv.getBigUint64(o, true).toString();
  return { vTok: u64(8), vQuote: u64(16), rTok: u64(24), rQuote: u64(32), complete: bin[48] === 1 };
}

export async function mapLimit<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}
