import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Em desenvolvimento, /api/* vai para o servidor local (npm run serve, porta 8787), onde a chave fica.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://localhost:8787' } },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
} as any);
