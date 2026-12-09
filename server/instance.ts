// Instância única por processo (Vercel reaproveita o processo entre invocações "quentes"; o cache vive nele).
import sample from '../data/chain-sample.json';
import { configFromEnv, createLive } from './live';
import type { ChainSample } from './types';

let live: ReturnType<typeof createLive> | null = null;
export function getLive() {
  if (!live) live = createLive(sample as unknown as ChainSample, configFromEnv());
  return live;
}
