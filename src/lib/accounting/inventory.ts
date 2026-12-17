// ============================================================
// inventory.ts -- perpetual inventory cost layers (Phase 5E.3,
// ACCOUNTS_SPEC §4.6; decisions D6, D7).
//
// One inventory item, tracked by units in cost layers. The cost flow is a
// document policy (decision D9), applied to every sale of the period:
//
//   FIFO            units leave from the oldest layer first;
//   LIFO            units leave from the newest layer first (US GAAP only;
//                   IFRS, IAS 2.25, does not permit it);
//   moving average  every purchase is merged into one pool, and a sale
//                   takes the pool's average cost.
//
// Rounding: taking u of a layer's n units takes round(cost × u ÷ n) of its
// remaining cost, half away from zero, and the rest stays in the layer. The
// cost taken plus the cost left is therefore always exactly the cost before,
// and a layer emptied of units is emptied of cost. Every cent bought is
// either still in a layer or in cost of goods sold.
//
// Pure functions on copies; no rounding residue is ever created or lost.
// ============================================================
import { prorate, type Cents } from './money';
import type { CostFlow, InventoryLayer, InventoryRecord } from './records';

export const AVERAGE_POOL_ID = 'Average cost pool';

/** Adds goods to inventory: a new layer, or, under moving average, into the one pool. */
export function addToInventory(inv: InventoryRecord, layer: InventoryLayer, flow: CostFlow): void {
  if (layer.units === 0 && layer.cost === 0) return;
  if (flow === 'movingAverage') {
    const pool = inv.layers.find((l) => l.id === AVERAGE_POOL_ID);
    if (pool) { pool.units += layer.units; pool.cost += layer.cost; return; }
    // The first goods start the pool; layers held before (opening layers) are merged into it.
    const units = inv.layers.reduce((t, l) => t + l.units, layer.units);
    const cost = inv.layers.reduce((t, l) => t + l.cost, layer.cost);
    inv.layers = [{ id: AVERAGE_POOL_ID, origin: 'purchase', units, cost }];
    return;
  }
  inv.layers.push(layer);
}

/** Under moving average, the opening layers become one pool before anything is taken from them. */
export function poolForFlow(inv: InventoryRecord, flow: CostFlow): void {
  if (flow !== 'movingAverage' || inv.layers.length === 0) return;
  if (inv.layers.length === 1 && inv.layers[0].id === AVERAGE_POOL_ID) return;
  const units = inv.layers.reduce((t, l) => t + l.units, 0);
  const cost = inv.layers.reduce((t, l) => t + l.cost, 0);
  inv.layers = [{ id: AVERAGE_POOL_ID, origin: 'opening', units, cost }];
}

/**
 * Takes `units` out of inventory by the cost flow. The caller has checked
 * that enough units are on hand. Returns the cost taken and where it came
 * from; layers emptied of units are removed.
 */
export function takeFromInventory(inv: InventoryRecord, units: number, flow: CostFlow): { cost: Cents; fromLayers: { layerId: string; units: number; cost: Cents }[] } {
  poolForFlow(inv, flow);
  const order = flow === 'lifo' ? [...inv.layers].reverse() : [...inv.layers];
  let left = units;
  let cost = 0;
  const fromLayers: { layerId: string; units: number; cost: Cents }[] = [];
  for (const layer of order) {
    if (left === 0) break;
    if (layer.units === 0) continue;
    const u = Math.min(left, layer.units);
    const c = prorate(layer.cost, u, layer.units);
    layer.units -= u;
    layer.cost -= c;
    left -= u;
    cost += c;
    fromLayers.push({ layerId: layer.id, units: u, cost: c });
  }
  inv.layers = inv.layers.filter((l) => l.units > 0 || l.cost !== 0);
  return { cost, fromLayers };
}

/**
 * Writes inventory down to `marketPerUnit` (ASC 330-10-35-1B: NRV under
 * FIFO and average cost; under LIFO, market, 330-10-35-1C). The item is
 * tested as a whole: loss = max(0, cost on hand − units on hand × market).
 * The loss is allocated to the layers in proportion to each layer's excess
 * of cost over its units at market, by cumulative rounding, so no layer is
 * written below market and the parts add up exactly to the loss.
 */
export function writeDownInventory(inv: InventoryRecord, marketPerUnit: Cents): { loss: Cents; units: number; costBefore: Cents } {
  const units = inv.layers.reduce((t, l) => t + l.units, 0);
  const costBefore = inv.layers.reduce((t, l) => t + l.cost, 0);
  // Exact: units × market can exceed 2^53 before it is compared with the cost.
  const over = (cost: Cents, u: number): Cents => {
    const d = BigInt(cost) - BigInt(u) * BigInt(marketPerUnit);
    return d > 0n ? Number(d) : 0;
  };
  const loss = over(costBefore, units);
  if (loss === 0) return { loss: 0, units, costBefore };
  const excess = inv.layers.map((l) => over(l.cost, l.units));
  const totalExcess = excess.reduce((t, x) => t + x, 0);
  let cumulative = 0;
  let allocated = 0;
  inv.layers.forEach((l, i) => {
    cumulative += excess[i];
    const upTo = prorate(loss, cumulative, totalExcess);
    l.cost -= upTo - allocated;
    allocated = upTo;
  });
  return { loss, units, costBefore };
}

/** LIFO's lower of cost or market: market is replacement cost, not above NRV and not below NRV − normal profit. */
export function lifoMarket(nrv: Cents, replacementCost: Cents, normalProfit: Cents): Cents {
  return Math.min(nrv, Math.max(replacementCost, nrv - normalProfit));
}
