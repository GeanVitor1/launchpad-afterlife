// Matemática da bonding curve do pump.fun (produto constante sobre reservas VIRTUAIS), validada contra eventos reais
// TradeEvent on-chain (data/fixtures/pumpfun-sell-events.json; ver curve.test.ts). Só simula — nunca transaciona.
//
// Venda de `tokenIn` (unidades brutas): quote bruto = floor(vQuote · tokenIn / (vToken + tokenIn)).
// Taxas observadas nos eventos de 08/12/2026: protocolo 95 bps + criador 30 bps, cobradas sobre o bruto.
// Líquido recebido pelo vendedor = bruto − taxas. Limite físico: o bruto nunca excede o quote REAL depositado.

export interface CurveState {
  virtualToken: bigint;
  virtualQuote: bigint;
  realToken: bigint;
  realQuote: bigint;
}

export interface FeeModel { protocolBps: bigint; creatorBps: bigint }
export const OBSERVED_FEES: FeeModel = { protocolBps: 95n, creatorBps: 30n };

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

export function sellGross(c: CurveState, tokenIn: bigint): bigint {
  if (tokenIn <= 0n) return 0n;
  return (c.virtualQuote * tokenIn) / (c.virtualToken + tokenIn);
}

export function sellFees(gross: bigint, f: FeeModel = OBSERVED_FEES) {
  const protocol = ceilDiv(gross * f.protocolBps, 10_000n);
  const creator = ceilDiv(gross * f.creatorBps, 10_000n);
  return { protocol, creator };
}

/** Tokens em circulação vendidos PELA curva (podem ser devolvidos a ela): supply inicial real − estoque real atual. */
export function circulatingFromCurve(c: CurveState, initialRealToken: bigint): bigint {
  return initialRealToken > c.realToken ? initialRealToken - c.realToken : 0n;
}

export interface SellQuote {
  tokenIn: bigint; gross: bigint; protocolFee: bigint; creatorFee: bigint; net: bigint;
  marginalPrice: number;    // quote por token antes da venda (vQuote/vToken)
  averagePrice: number;     // bruto / tokenIn
  priceImpact: number;      // 1 − médio/marginal = tokenIn/(vToken+tokenIn); bruto, sem taxas
  cappedByRealQuote: boolean;
}

export function quoteSell(c: CurveState, tokenIn: bigint, f: FeeModel = OBSERVED_FEES): SellQuote {
  let gross = sellGross(c, tokenIn);
  const capped = gross > c.realQuote;
  if (capped) gross = c.realQuote;
  const { protocol, creator } = sellFees(gross, f);
  const net = gross - protocol - creator;
  const marginal = Number(c.virtualQuote) / Number(c.virtualToken);
  const avg = tokenIn > 0n ? Number(gross) / Number(tokenIn) : 0;
  return { tokenIn, gross, protocolFee: protocol, creatorFee: creator, net: net > 0n ? net : 0n,
    marginalPrice: marginal, averagePrice: avg, priceImpact: marginal > 0 && tokenIn > 0n ? 1 - avg / marginal : 0, cappedByRealQuote: capped };
}

// ---- Ligação com o snapshot (só curvas que a validação cobre) ----
export const WSOL = 'So11111111111111111111111111111111111111112';
export const INITIAL_REAL_TOKEN = 793_100_000_000_000n; // estoque real inicial de toda curva pump.fun (unidades brutas)
export const STANDARD_VIRTUAL_QUOTE_OFFSET = 30_000_000_000n; // 30 SOL virtuais
export const STANDARD_VIRTUAL_TOKEN_OFFSET = 279_900_000_000_000n;

export interface SnapshotCurve { vTok: string; vQuote: string; rTok: string; rQuote: string; baseDecimals: number; quoteDecimals: number;
  quoteUsd: number; quoteSymbol: string | null; quoteAddress: string | null; complete: boolean; readAt: string; indexReserveUsdAtRead?: number | null }

export type Eligibility = { ok: true; state: CurveState } | { ok: false; reason: string };

/** Simulável apenas: curva em SOL (variante validada), não concluída, estoque coerente com o supply inicial. */
export function simEligibility(c: SnapshotCurve | null | undefined): Eligibility {
  if (!c) return { ok: false, reason: 'Curve state was not read for this token.' };
  if (c.complete) return { ok: false, reason: 'The curve is complete (graduated); trading happens on the destination AMM.' };
  if (c.quoteAddress !== WSOL) return { ok: false, reason: `This curve is quoted in ${c.quoteSymbol ?? 'a non-SOL token'}. That fee variant was not validated, so no simulation is shown.` };
  const state = { virtualToken: BigInt(c.vTok), virtualQuote: BigInt(c.vQuote), realToken: BigInt(c.rTok), realQuote: BigInt(c.rQuote) };
  if (state.realToken > INITIAL_REAL_TOKEN || state.virtualToken <= 0n) return { ok: false, reason: 'Curve state is outside the validated range.' };
  // Só a configuração padrão (vQuote − rQuote = 30 SOL, vToken − rToken = 279,9 M) — a mesma de 12 dos 15 eventos validados.
  if (state.virtualQuote - state.realQuote !== STANDARD_VIRTUAL_QUOTE_OFFSET || state.virtualToken - state.realToken !== STANDARD_VIRTUAL_TOKEN_OFFSET)
    return { ok: false, reason: 'This curve uses non-standard virtual reserves. Only the standard configuration is simulated.' };
  return { ok: true, state };
}

/** Venda de uma fração (em pontos-base) dos tokens em circulação. */
export function quoteSellShare(state: CurveState, shareBps: bigint, f: FeeModel = OBSERVED_FEES): SellQuote {
  return quoteSell(state, (circulatingFromCurve(state, INITIAL_REAL_TOKEN) * shareBps) / 10_000n, f);
}
