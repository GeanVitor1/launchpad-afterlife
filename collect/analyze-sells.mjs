// V115 — resume a validação ampliada (audit/sell-validation-v115-seed*.json)
import fs from 'node:fs';
const f = process.argv[2]; const j = JSON.parse(fs.readFileSync(f, 'utf8')); const R = j.rows;
const B = (x) => (x == null ? null : BigInt(x));
const abs = (x) => (x < 0n ? -x : x);
const groups = {};
for (const r of R) {
  const k = `feeBps=${r.feeBps}/creator=${r.creatorFeeBps}/${r.standard ? 'standard' : 'non-standard'}`;
  const g = (groups[k] ??= { n: 0, mints: new Set(), slots: new Set(), grossExact: 0, grossWithin1: 0, feeExact: 0, creatorFeeExact: 0,
    sellerComparable: 0, sellerExact: 0, sellerAnyComparable: 0, sellerAnyExact: 0, curveOutflowExplained: 0, curveComparable: 0, curveEqGross: 0, maxGrossDiff: 0n });
  g.n++; g.mints.add(r.mint); g.slots.add(r.slot);
  const d = abs(B(r.grossDiff)); if (d === 0n) g.grossExact++; if (d <= 1n) g.grossWithin1++; if (d > g.maxGrossDiff) g.maxGrossDiff = d;
  if (r.eventFee === r.formulaFee) g.feeExact++; if (r.eventCreatorFee === r.formulaCreatorFee) g.creatorFeeExact++;
  const net = B(r.eventGross) - B(r.eventFee) - B(r.eventCreatorFee);
  // vendedor: só quando é o pagador da taxa, faz 1 venda na tx e nenhuma outra conta recebe lamports (sem gorjeta/transferência paralela)
  if (r.sellerIsFeePayer && r.sellsBySellerInTx === 1 && r.otherPositiveDeltas.length === 0 && r.sellerDelta != null) {
    g.sellerComparable++; if (B(r.sellerDelta) + B(r.txFee) === net) g.sellerExact++;
  }
  // vendedor (critério amplo): pagador da taxa, 1 venda na tx; outras saídas do vendedor (gorjeta, taxa de bot) produzem divergência
  if (r.sellerIsFeePayer && r.sellsBySellerInTx === 1 && r.sellerDelta != null && r.sellerDelta !== 'null') {
    g.sellerAnyComparable++; if (B(r.sellerDelta) + B(r.txFee) === net) g.sellerAnyExact++;
  }
  if (r.curveDelta != null && r.curveDelta !== 'null') {
    const out = -B(r.curveDelta), f = B(r.eventFee);
    if (out === B(r.eventGross) || out === net + f / 2n || out === net + (f + 1n) / 2n) g.curveOutflowExplained++; g.curveComparable++; if (-B(r.curveDelta) === B(r.eventGross)) g.curveEqGross++; }
}
const out = Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, { ...g, mints: g.mints.size, slots: g.slots.size, maxGrossDiff: String(g.maxGrossDiff) }]));
console.log(JSON.stringify({ file: f, blocks: j.nBlocks, spanDays: j.spanDays, sells: R.length, groups: out }, null, 1));
