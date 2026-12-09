// Cliente mínimo da CoinGecko API (onchain) para a prova técnica do Long Tail.
// Chave (só servidor/scripts, nunca no frontend): CG_PRO_API_KEY; senão o arquivo CG_KEY_FILE
// (ou o arquivo indicado em CG_KEY_FILE, fora do repositório); CG_KEYLESS=1 força a API pública.
// A chave nunca é impressa nem gravada: toda resposta gravada passa por redact(). Respostas brutas → raw/samples/ (fora do git).
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const samples = join(here, '..', 'raw', 'samples');
mkdirSync(samples, { recursive: true });

let FILE_KEY = null;
if (!process.env.CG_PRO_API_KEY && process.env.CG_KEYLESS !== '1') {
  const kf = process.env.CG_KEY_FILE;
  if (kf && existsSync(kf)) { const k = readFileSync(kf, 'utf8').trim(); if (k && !/\s/.test(k)) FILE_KEY = k; }
}
const proKey = () => process.env.CG_PRO_API_KEY || FILE_KEY;
const redact = (t) => { const k = proKey(); return k && t.includes(k) ? t.split(k).join('[REDACTED]') : t; };

export function plan() {
  if (process.env.CG_KEYLESS === '1') return 'keyless';
  if (proKey()) return 'pro';
  if (process.env.CG_DEMO_API_KEY) return 'demo';
  return 'keyless';
}

function base() {
  return plan() === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
}

function headers() {
  const h = { accept: 'application/json' };
  if (plan() === 'pro') h['x-cg-pro-api-key'] = proKey();
  if (plan() === 'demo') h['x-cg-demo-api-key'] = process.env.CG_DEMO_API_KEY;
  return h;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gapMs = () => (plan() === 'pro' ? 150 : 4000); // keyless: limite real < 30/min (429 medido em 08/12 com 2,5 s)

// Controle de cota: orçamento por execução (CG_CALL_BUDGET, padrão 2000; Analyst = 500 mil/mês, 500/min) e cache em disco
// (.cache/, fora do git) para nunca repetir a mesma chamada na mesma execução de coleta. Cache só com CG_CACHE=1.
const budget = Number(process.env.CG_CALL_BUDGET || 2000);
export const usage = { calls: 0, cacheHits: 0, byStatus: {} };
const cacheDir = join(here, '..', '.cache');
let last = 0;
export async function get(path, tag) {
  const key = createHash('sha1').update(plan() + path).digest('hex');
  const cfile = join(cacheDir, key + '.json');
  if (process.env.CG_CACHE === '1' && existsSync(cfile)) {
    const c = JSON.parse(readFileSync(cfile, 'utf8'));
    const ttlH = Number(process.env.CG_CACHE_TTL_H || 24); // termos: atualizar a cada 24 h
    if (c.fetchedAt && Date.now() - Date.parse(c.fetchedAt) < ttlH * 3.6e6) { usage.cacheHits++; return c; }
  }
  if (usage.calls >= budget) return { ok: false, status: 'budget', body: `orçamento de ${budget} chamadas atingido` };
  const wait = last + gapMs() - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  // keyless: api.coingecko.com/onchain exige chave (401 medido em 08/12); a API pública da GeckoTerminal (mesmo
  // provedor, mesmo esquema JSON:API) responde sem chave em /api/v2 com o mesmo caminho sem o prefixo /onchain.
  const url = plan() === 'keyless' && path.startsWith('/onchain/')
    ? 'https://api.geckoterminal.com/api/v2' + path.slice('/onchain'.length)
    : base() + path;
  for (let attempt = 1; attempt <= 3; attempt++) {
    usage.calls++;
    const res = await fetch(url, { headers: headers() });
    usage.byStatus[res.status] = (usage.byStatus[res.status] || 0) + 1;
    const text = redact(await res.text());
    if (res.status === 429) { await sleep(15000 * attempt); continue; }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (tag) writeFileSync(join(samples, `${stamp}_${tag}.json`), text);
    // relógio do servidor (cabeçalho HTTP Date, resolução de 1 s): referência temporal da própria API
    const serverDate = res.headers.get('date') ? new Date(res.headers.get('date')).toISOString() : null;
    if (!res.ok) return { ok: false, status: res.status, body: text.slice(0, 300), fetchedAt: new Date().toISOString(), serverDate };
    const out = { ok: true, status: res.status, json: JSON.parse(text), fetchedAt: new Date().toISOString(), serverDate };
    if (process.env.CG_CACHE === '1') { mkdirSync(cacheDir, { recursive: true }); writeFileSync(cfile, JSON.stringify(out)); }
    return out;
  }
  return { ok: false, status: 429, body: 'rate limited' };
}
