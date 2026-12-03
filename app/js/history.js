// history.js: the list of every order Ship Desk made labels for or marked shipped.
// Kept by app.js in localStorage (KEYS.history) as { [key]: record }. Only what's needed to recognise an
// order is kept (buyer name, city, state, ZIP; no street address).
//
// record = { key, id, source: "csv" | "paste" | "mailer", name, city, state, zip, value, items, tag, orderDate,
//            printedAt, lastPrintedAt, printCount, format,          // labels ("" / 0 when never printed here)
//            shipped, tracking, carrier, shippedAt,                   // shipping
//            sentAt,                                                  // in a TCGplayer import file
//            tcg: { status: "open" | "shipped" | "canceled", text, at } } // what TCGplayer's Order List said (orderlist.js)

import { toCsv } from "./csv.js";

export const MAX_RECORDS = 5000;

export const HISTORY_FILTERS = [
  { id: "all", label: "All" },
  { id: "waiting", label: "Labels made, not shipped" },
  { id: "shipped", label: "Shipped" },
  { id: "notsent", label: "Not sent to TCGplayer yet" },
];

const FORMAT_NAMES = {
  thermal4x6: "4x6 thermal",
  thermal6x4: "6x4 thermal (landscape)",
  letter1: "Letter, 1 per page",
  letter2: "Letter, 2 per page",
  letter3: "Letter, 3 per page",
  letter4: "Letter, 4 per page",
  labelSlip: "Label + slip",
  envelopeCut: "Envelope labels to cut out",
  thermalCut: "4x6 thermal, 2 envelope labels",
  thermalEnvelope: "6x4 thermal envelope label",
  avery5160: "Avery 5160",
  envelope10: "#10 envelope",
};

export const formatName = (id) => FORMAT_NAMES[id] || id || "";

/** Local date and time as "YYYY-MM-DD HH:MM". */
export function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * TCGplayer order numbers are unique; pasted orders (P-001...) restart every paste, so use name + ZIP; a mailer
 * scanned on the phone before its order # is known uses its tracking number.
 */
export function historyKey(order, source) {
  if (source === "mailer") return "mailer:" + String(order.tracking || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  if (source === "paste") return `paste:${String(order.name || "").trim().toLowerCase()}|${String(order.zip || "").trim()}`;
  return String(order.id || "");
}

function base(order, source) {
  return {
    key: historyKey(order, source),
    id: source === "paste" || source === "mailer" ? "" : String(order.id || ""),
    source: source === "paste" || source === "mailer" ? source : "csv",
    name: order.name || "",
    city: order.city || "",
    state: order.state || "",
    zip: order.zip || "",
    value: Number(order.value) || 0,
    items: Number(order.itemCount) || 0,
    tag: (order.plan && order.plan.tag) || "",
    orderDate: order.orderDate || "",
    // For the History page's money summary (money.js): what the buyer paid for shipping (TCGplayer's file) and the
    // stamps the plan worked out. Left off when the order doesn't say, so "not known" stays different from $0.
    ...(order.shippingPaid != null && isFinite(Number(order.shippingPaid)) ? { shippingPaid: Number(order.shippingPaid) } : {}),
    ...(order.plan && typeof order.plan.postage === "number" ? { postage: order.plan.postage } : {}),
    printedAt: "", lastPrintedAt: "", printCount: 0, format: "",
    shipped: false, tracking: "", carrier: "", shippedAt: "",
  };
}

// Refresh the descriptive fields from the order (a re-upload may correct a name), keep the history fields.
function upsert(hist, order, source) {
  const key = historyKey(order, source);
  if (!key || key === "paste:|" || key === "mailer:") return null;
  const fresh = base(order, source);
  const cur = hist[key];
  hist[key] = cur ? { ...cur, name: fresh.name || cur.name, city: fresh.city || cur.city, state: fresh.state || cur.state,
    zip: fresh.zip || cur.zip, value: fresh.value || cur.value, items: fresh.items || cur.items, tag: fresh.tag || cur.tag,
    orderDate: fresh.orderDate || cur.orderDate,
    ...("shippingPaid" in fresh ? { shippingPaid: fresh.shippingPaid } : {}),
    ...("postage" in fresh ? { postage: fresh.postage } : {}) } : fresh;
  // TCGplayer's tracked-slip USPS barcode (slips.js entry.imb): kept so a later "shipped" (a post office photo
  // after a reload, when the slip PDF is gone) can still fill in the tracking number.
  if (barcodeNumber(order.imb)) hist[key].barcode = barcodeNumber(order.imb);
  return hist[key];
}

/**
 * The tracking number of a TCGplayer tracked-slip barcode ({ tracking, routing } from imb.js): the 20-digit tracking
 * code + the buyer's ZIP (routing), as TCGplayer's tracking page shows it (tcgp.shipment.co/track/<29 digits>,
 * the user's example 2026-11-26). "" when there is no barcode.
 */
export function barcodeNumber(imb) {
  return imb && imb.tracking ? String(imb.tracking) + String(imb.routing || "") : "";
}

/** TCGplayer's tracking page for an envelope barcode number (USPS's own page doesn't find these). */
export const barcodeTrackingUrl = (n) => `https://tcgp.shipment.co/track/${encodeURIComponent(String(n || "").replace(/\D/g, ""))}`;

/** Labels were downloaded for these orders. Mutates and returns hist. */
export function recordPrinted(hist, orders, { source = "csv", format = "", when = stamp() } = {}) {
  for (const o of orders || []) {
    const r = upsert(hist, o, source);
    if (!r) continue;
    if (!r.printedAt) r.printedAt = when;
    r.lastPrintedAt = when;
    r.printCount = (r.printCount || 0) + 1;
    r.format = format;
  }
  return prune(hist);
}

/** The order has photos from the phone: list it (without changing its labels or shipped state). */
export function recordSeen(hist, order, { source = "csv" } = {}) {
  upsert(hist, order, source);
  return prune(hist);
}

/**
 * The order's shipped state changed (entry = the app's shippedState entry, or null when unmarked).
 * Records orders marked shipped without labels from Ship Desk too. Mutates and returns hist.
 */
export function recordShipped(hist, order, entry, { source = "csv", when = stamp() } = {}) {
  const r = upsert(hist, order, source);
  if (!r) return hist;
  applyShipped(r, entry, when);
  return prune(hist);
}

/** Set a record's shipped fields from a shippedState-style entry ({ tracking, carrier, shipped }) or null. */
export function applyShipped(r, entry, when = stamp()) {
  const tracking = entry ? String(entry.tracking || "").trim() : "";
  const shipped = !!(entry && (entry.shipped || tracking));
  if (shipped && !r.shipped) r.shippedAt = when;
  if (!shipped) r.shippedAt = "";
  r.shipped = shipped;
  r.tracking = tracking;
  r.carrier = tracking ? (entry.carrier || "") : "";
  return r;
}

/** Drop the oldest records past MAX_RECORDS. */
function prune(hist, max = MAX_RECORDS) {
  const keys = Object.keys(hist);
  if (keys.length <= max) return hist;
  keys.sort((a, b) => lastActivity(hist[a]).localeCompare(lastActivity(hist[b])));
  for (const k of keys.slice(0, keys.length - max)) delete hist[k];
  return hist;
}

const lastActivity = (r) => [r.lastPrintedAt || "", r.shippedAt || ""].sort().pop();

/**
 * What TCGplayer's Order List last said that still holds: "open" (still to ship there, and no import file made since),
 * "shipped", "canceled", or "".
 */
export function tcgSays(r) {
  const t = r && r.tcg;
  if (!t || !t.status) return "";
  if (t.status === "open" && r.sentAt && String(r.sentAt) >= String(t.at || "")) return "";
  return t.status;
}

/**
 * When this browser's first import file was made (History's earliest sentAt): TCGplayer orders shipped before it
 * were sent to TCGplayer some other way.
 */
export function firstSentAt(hist) {
  return Object.values(hist || {}).filter((r) => r && r.source === "csv").map((r) => r.sentAt).filter(Boolean).sort()[0] || "";
}

/** A shipped TCGplayer order TCGplayer doesn't know is shipped yet (no import file, or its Order List says so). */
export function notSentYet(r, firstSent = "") {
  if (!r || r.source !== "csv" || !r.shipped) return false;
  const says = tcgSays(r);
  if (says === "open") return true;
  if (r.sentAt || says) return false;
  return !firstSent || String(r.shippedAt || "") >= firstSent;
}

export function historyCounts(hist) {
  const list = Object.values(hist || {});
  const first = firstSentAt(hist);
  return {
    all: list.length,
    printed: list.filter((r) => r.printCount > 0).length,
    waiting: list.filter((r) => !r.shipped).length,
    shipped: list.filter((r) => r.shipped).length,
    notsent: list.filter((r) => notSentYet(r, first)).length,
  };
}

// ---------- two-week periods ----------
// The History page shows one two-week period at a time (the user's wish 2026-11-27: "just every 2 weeks, but when we
// need to look up a name or order we should always be able to find it"): search, "Labels made, not shipped" and "Not
// sent to TCGplayer yet" always look at every date. Periods start on a Monday counted from PERIOD_EPOCH, the same as the
// Archive folders for labels and slips (serve.py archive_period), so "2026-11-16 to 2026-11-29" means the same in both.
export const PERIOD_EPOCH = "2024-01-01"; // a Monday (serve.py ARCHIVE_EPOCH)
export const PERIOD_FILTERS = ["all", "shipped"]; // the filters a period limits
const DAY_MS = 86400000;
const utcDay = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
const ymdOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The two-week period a "YYYY-MM-DD..." date falls in: { start, end, label }, or null for no date. */
export function historyPeriod(date) {
  const d = String(date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const epoch = utcDay(PERIOD_EPOCH);
  const start = epoch + Math.floor((utcDay(d) - epoch) / DAY_MS / 14) * 14 * DAY_MS;
  const s = ymdOf(start), e = ymdOf(start + 13 * DAY_MS);
  return { start: s, end: e, label: `${s} to ${e}` };
}

/** The day a record belongs to: its last labels or shipping, else its order date. */
export const recordDay = (r) => (lastActivity(r) || r.orderDate || r.sentAt || r.printedAt || "").slice(0, 10);

// The History page opens on the last RECENT_DAYS days, counted back from today (period "recent"): a fixed two-week
// block would open nearly empty every second Monday. The fixed blocks stay in the menu for older orders.
export const RECENT_DAYS = 14;
export const recentSince = (today = stamp().slice(0, 10)) => ymdOf(utcDay(today) - (RECENT_DAYS - 1) * DAY_MS);
export const isRecent = (r, today) => { const d = recordDay(r); return !!d && d >= recentSince(today); };

/**
 * A record from the saved copy joined with this browser's: this browser's values win where it has one, the saved
 * copy fills in what it lacks (a browser that lost its History only has bare records made since), and the label
 * count is the larger one.
 */
export function mergeRecords(saved, mine) {
  const out = { ...saved };
  for (const [k, v] of Object.entries(mine || {})) {
    const empty = v == null || v === "" || v === false || v === 0 || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length);
    if (!empty || !(k in out)) out[k] = v;
  }
  out.printCount = Math.max(Number(saved && saved.printCount) || 0, Number(mine && mine.printCount) || 0);
  return out;
}

/** Every period that has records, newest first: [{ start, end, label, count }]. Records without any date: start "". */
export function historyPeriods(hist) {
  const by = new Map();
  for (const r of Object.values(hist || {})) {
    const p = historyPeriod(recordDay(r)) || { start: "", end: "", label: "No date" };
    const cur = by.get(p.start) || { ...p, count: 0 };
    cur.count++;
    by.set(p.start, cur);
  }
  return [...by.values()].sort((a, b) => b.start.localeCompare(a.start));
}

/**
 * Records matching a HISTORY_FILTERS id and a search text, newest activity first. `period` (a period's start date)
 * limits "all" and "shipped" to that two weeks, only while not searching; "" = every date.
 */
export function historyList(hist, { filter = "all", search = "", period = "", today = undefined } = {}) {
  const q = String(search || "").trim().toLowerCase();
  const first = filter === "notsent" ? firstSentAt(hist) : "";
  const inPeriod = !(period && !q && PERIOD_FILTERS.includes(filter)) ? () => true
    : period === "recent" ? (r) => isRecent(r, today)
      : (r) => ((historyPeriod(recordDay(r)) || { start: "" }).start === (period === "nodate" ? "" : period));
  return Object.values(hist || {})
    .filter(inPeriod)
    .filter((r) => (filter === "shipped" ? r.shipped : filter === "waiting" ? !r.shipped : filter === "notsent" ? notSentYet(r, first) : true))
    .filter((r) => !q || [r.id, r.name, r.city, r.state, r.zip, r.tracking].some((v) => String(v || "").toLowerCase().includes(q)))
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)) || String(b.id).localeCompare(String(a.id)));
}

/** A carrier's public tracking page for this number, or "" when unknown. */
export function trackingUrl(tracking, carrier) {
  const t = encodeURIComponent(String(tracking || "").replace(/[\s-]/g, ""));
  if (!t) return "";
  switch (String(carrier || "").toUpperCase()) {
    case "USPS": return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`;
    case "UPS": return `https://www.ups.com/track?tracknum=${t}`;
    case "FEDEX": return `https://www.fedex.com/fedextrack/?trknbr=${t}`;
    case "DHL": return `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${t}`;
    default: return "";
  }
}

export const HISTORY_CSV_HEADER = ["Order #", "Buyer", "City", "State", "ZIP", "Value", "Items", "Plan", "Labels made",
  "Last labels", "Times printed", "Label format", "Shipped", "Shipped date", "Tracking #", "Carrier", "Source"];

/** The records as a CSV (for a spreadsheet). */
export function historyCsv(records, tagLabels = {}) {
  return toCsv([HISTORY_CSV_HEADER, ...records.map((r) => [
    r.id || (r.source === "mailer" ? "(not added yet)" : "(pasted)"), r.name, r.city, r.state, r.zip, (Number(r.value) || 0).toFixed(2), String(r.items || ""),
    tagLabels[r.tag] || r.tag || "", r.printedAt, r.lastPrintedAt, String(r.printCount || 0), formatName(r.format),
    r.shipped ? "Yes" : "No", r.shippedAt, r.tracking, r.carrier, r.source === "paste" ? "Pasted addresses" : r.source === "mailer" ? "Mailer scanned on the phone" : "TCGplayer file",
  ])], { spreadsheetSafe: true }); // opened in Excel: a buyer name like "=..." must stay text
}
