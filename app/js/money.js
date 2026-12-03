// money.js: what a set of History orders brought in, and what it cost to sell and ship them.
// Sales and the shipping buyers paid come from TCGplayer's file; TCGplayer's fees are worked out from its
// published rates; stamps, shipping supplies and labels without a known price are estimates the person can change.
// A label's real price comes from Pirate Ship's Shipments export (record.labelCost, pirate.js "Cost" column).
import { planOrder, planTag, isEnvelopeTag } from "./plan.js";

// TCGplayer's rates for a Level 1-4 Marketplace seller, as its Fees help page gave them on FEES_CHECKED:
// commission 10.75% of items + shipping (at most $75 a product), payment processing 2.5% + $0.30 an order.
export const FEES_CHECKED = "2026-12-03";
export const DEFAULT_MONEY = {
  commissionPct: 10.75, processingPct: 2.5, processingFlat: 0.3,
  envelopeSupplies: 0.1, // envelope, penny sleeve, team bag or backer, slip paper
  packageSupplies: 0.4, // bubble mailer, toploader, team bag, label
  labelCost: 4.75, // a tracked label whose real price isn't known (USPS Ground Advantage, a few ounces)
  signatureCost: 3.7, // added to that estimate for $250+ orders (signature confirmation)
};
const COMMISSION_CAP = 75; // dollars per product

const cents = (n) => Math.round((Number(n) || 0) * 100);
const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);

/** Does this order go out with a bought label (true) or in an envelope with stamps (false)? */
export function shipsWithLabel(r) {
  if (num(r.labelCost) > 0) return true;
  const tracking = String(r.tracking || "").replace(/\s/g, "");
  if (tracking && tracking !== String(r.barcode || "")) return true; // a carrier's number (the envelope barcode isn't one)
  if (tracking || r.barcode) return false; // TCGplayer's tracked envelope
  return !isEnvelopeTag(r.tag || planTag(r.value));
}

/**
 * orderMoney(r, settings, planSettings) -> the order's amounts in cents:
 * { sold, shippingPaid, shippingKnown, fees, label (true/false), stamps, labelCost, labelKnown, supplies }
 */
export function orderMoney(r, settings, planSettings) {
  const m = { ...DEFAULT_MONEY, ...(settings || {}) };
  const sold = cents(r.value);
  const paid = num(r.shippingPaid);
  const shippingPaid = cents(paid);
  const base = sold + shippingPaid;
  const items = Math.max(1, Number(r.items) || 1);
  const commission = Math.min(Math.round(base * m.commissionPct / 100), cents(COMMISSION_CAP) * items);
  const fees = base > 0 ? commission + Math.round(base * m.processingPct / 100) + cents(m.processingFlat) : 0;
  let label = shipsWithLabel(r), stamps = 0, labelCost = 0, labelKnown = false;
  if (!label) {
    const kept = num(r.postage);
    const postage = kept != null ? kept : planOrder({ value: r.value, itemCount: items }, planSettings).postage;
    if (postage == null) label = true; // too heavy for a letter
    else stamps = cents(postage);
  }
  if (label) {
    labelKnown = num(r.labelCost) > 0;
    labelCost = labelKnown ? cents(r.labelCost) : cents(m.labelCost) + (cents(r.value) >= 25000 ? cents(m.signatureCost) : 0);
  }
  return { sold, shippingPaid, shippingKnown: paid != null, fees, label, stamps, labelCost, labelKnown,
    supplies: cents(label ? m.packageSupplies : m.envelopeSupplies) };
}

/**
 * moneySummary(records, settings, planSettings) -> dollars:
 * { orders, cards, sold, shippingPaid, shippingUnknown, fees, afterFees, envelopes, stamps, labels, labelsKnown,
 *   labelCost, supplies, shippingCosts, made, feesPct, costsPct, keptPct, canceled, other }
 * feesPct / costsPct / keptPct = TCGplayer's fees / fees + shipping costs / what is left, as a percentage (one
 * decimal) of what buyers paid (cards + shipping); 0 when nothing was paid.
 * Counts TCGplayer orders (source "csv") that TCGplayer hasn't canceled. canceled / other = how many records were
 * left out (canceled orders / pasted addresses and scanned mailers with no order).
 */
export function moneySummary(records, settings, planSettings) {
  const t = { orders: 0, cards: 0, sold: 0, shippingPaid: 0, shippingUnknown: 0, fees: 0, envelopes: 0, stamps: 0,
    labels: 0, labelsKnown: 0, labelCost: 0, supplies: 0, canceled: 0, other: 0 };
  for (const r of records || []) {
    if (!r || typeof r !== "object") continue;
    if (r.source !== "csv") { t.other++; continue; }
    if (r.tcg && r.tcg.status === "canceled") { t.canceled++; continue; }
    const o = orderMoney(r, settings, planSettings);
    t.orders++;
    t.cards += Number(r.items) || 0;
    t.sold += o.sold; t.shippingPaid += o.shippingPaid; t.fees += o.fees;
    if (!o.shippingKnown) t.shippingUnknown++;
    if (o.label) { t.labels++; t.labelCost += o.labelCost; if (o.labelKnown) t.labelsKnown++; }
    else { t.envelopes++; t.stamps += o.stamps; }
    t.supplies += o.supplies;
  }
  const afterFees = t.sold + t.shippingPaid - t.fees;
  const shippingCosts = t.stamps + t.labelCost + t.supplies;
  const d = (c) => c / 100;
  const paid = t.sold + t.shippingPaid;
  const pct = (c) => (paid > 0 ? Math.round(c * 1000 / paid) / 10 : 0);
  const costsPct = pct(t.fees + shippingCosts);
  return { ...t, feesPct: pct(t.fees), costsPct, keptPct: paid > 0 ? Math.round((100 - costsPct) * 10) / 10 : 0, sold: d(t.sold), shippingPaid: d(t.shippingPaid), fees: d(t.fees), afterFees: d(afterFees), stamps: d(t.stamps),
    labelCost: d(t.labelCost), supplies: d(t.supplies), shippingCosts: d(shippingCosts), made: d(afterFees - shippingCosts) };
}
