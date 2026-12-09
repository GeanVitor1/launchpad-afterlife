// Servidor local de produção: serve dist/ e /api/live/*. Uso: npm run build && npm run serve  (http://localhost:8787)
// Lê .env se existir (process.loadEnvFile, Node ≥ 20.12). A chave fica só neste processo.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const { getLive } = await import('./instance');
const dist = join(root, 'dist');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const port = Number(process.env.PORT || 8787);

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname.startsWith('/api/')) {
    const r = await getLive().handle(new Request(url, { method: req.method }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(await r.arrayBuffer()));
    return;
  }
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^[\\/]+/, '');
  let file = join(dist, rel || 'index.html');
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
  if (!existsSync(file)) { res.writeHead(500).end('Run npm run build first.'); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': file.includes(`${join('dist', 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`Launchpad Afterlife: http://localhost:${port} (CoinGecko key ${process.env.CG_PRO_API_KEY ? 'configured' : 'NOT configured: live data disabled'})`));
