// slips.js: read TCGplayer's packing-slip PDF with pdf.js. Each page is matched to an order by the order
// number in its text; item lines are picked out heuristically; every page is kept as an image (~150 dpi)
// so "Slips in label order" can reprint the user's own slips in the same order as the labels.

import { findImb, decodeImb } from "./imb.js";

const DPI = 150;
const ORDER_LABEL = /order\s*(?:#|number|no\.?|id)\s*:?\s*([A-Z0-9][A-Z0-9-]{3,})/i;
const PRICE = /\$?\s?(\d{1,6}(?:,\d{3})*\.\d{2})/;
const NOT_ITEM = /^(items?|total|subtotal|sub-total|shipping|tax|sales tax|discount|order|qty|quantity|page)\b/i;

function lib() {
  const pdfjs = typeof window !== "undefined" ? window.pdfjsLib : null;
  if (!pdfjs) throw new Error("pdf.js is not loaded (vendor/pdf.min.js)");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.js", import.meta.url).href;
  }
  return pdfjs;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Rebuild text lines from pdf.js items: group by baseline, sort left to right, and put two spaces
// where there is a visible gap between items (separate table columns).
export function pageLines(items) {
  return pageRows(items).map((r) => r.text);
}

/** The same lines with where each one starts: [{ text, x, y, h }] (x = left edge of its first piece, y = baseline, h = letter height). */
export function pageRows(items) {
  const parts = items
    .filter((it) => it.str && it.str.trim())
    .map((it) => ({ s: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h: Math.abs(it.transform[3]) || it.height || 10 }));
  parts.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const p of parts) {
    const row = rows.find((r) => Math.abs(r.y - p.y) <= Math.max(2, p.h * 0.35));
    if (row) row.parts.push(p); else rows.push({ y: p.y, parts: [p] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    r.parts.sort((a, b) => a.x - b.x);
    let out = "", end = null;
    for (const p of r.parts) {
      if (end !== null) {
        const gap = p.x - end;
        out += gap > p.h * 0.8 ? "  " : gap > p.h * 0.1 ? " " : "";
      }
      out += p.s;
      end = p.x + p.w;
    }
    return { text: out.replace(/\s+$/, ""), x: r.parts[0].x, y: r.y, h: Math.max(...r.parts.map((p) => p.h)) };
  });
}

// TCGplayer's slip describes an item as "Game - Set - Card Name - #Number - Rarity - Condition" (seen on a real slip
// 2026-10-26: "YuGiOh - Beyond the Brave - Elemental Saga Doriado - #BETB-EN028 - Secret Rare - Near Mint 1st
// Edition", wrapped onto a second line). The card name is the part before "#Number"; without a number, the third part
// when the first one names a game. Anything else: the first part is the name, the rest the detail.
const GAMES = /^(yu-?gi-?oh!?|magic(: the gathering)?|mtg|pok[eé]mon|one piece( card game)?|(disney )?lorcana|flesh (and|&) blood|digimon( card game)?|dragon ball( super)?( card game)?|weiss schwarz|star wars:? unlimited|metazoo|final fantasy|sorcery|union arena|cardfight!* ?vanguard|grand archive|alpha clash)$/i;

/** "Game - Set - Name - #No - Rarity - Condition" (or plain "Name - detail") -> { name, detail }. */
export function describeItem(text) {
  const bits = String(text || "").replace(/\s+/g, " ").replace(/\s*-\s*$/, "").split(/\s+-\s+/).map((b) => b.trim()).filter(Boolean);
  if (!bits.length) return { name: "", detail: "" };
  const num = bits.findIndex((b, i) => i > 0 && /^#\S/.test(b));
  let at = 0;
  if (num > 0) at = num - 1;
  else if (bits.length >= 3 && GAMES.test(bits[0])) at = 2;
  const game = at >= 2 && GAMES.test(bits[0]) ? 1 : 0;   // the game's name isn't worth repeating on the slip
  const detail = [...bits.slice(game, at), ...bits.slice(at + 1)];
  return { name: bits[at], detail: detail.join(" - ") };
}

// One item line -> { qty, name, detail, price, text } (text = the description as printed, for wrapped lines).
function parseItem(line) {
  const m = /^\s*(\d{1,3})\s*[xX]?\s+(.+)$/.exec(line);
  if (!m) return null;
  let rest = m[2];
  const prices = [];
  let pm;
  while ((pm = new RegExp(PRICE.source + "\\s*$").exec(rest))) {
    prices.unshift(parseFloat(pm[1].replace(/,/g, "")));
    rest = rest.slice(0, pm.index).replace(/(?:\s+(?:@|x))?\s*$/i, "");
  }
  if (!prices.length) return null;
  rest = rest.replace(/\s{2,}/g, " ").trim();
  if (!rest || NOT_ITEM.test(rest) || !/[A-Za-z]/.test(rest)) return null;
  const qty = parseInt(m[1], 10);
  if (!qty) return null;
  return { qty, ...describeItem(rest), price: prices[0], text: rest };
}

// "1  Dark Magician - LOB - Near Mint  $4.99" (or with more columns) -> { qty, name, detail, price }.
export function parseItemLine(line) {
  const it = parseItem(line);
  if (!it) return null;
  const { text, ...item } = it;
  return item;
}

// A row with only a quantity and its price(s): the newer slip (seen 2026-11-19) centres them on a description that
// wraps, so the description's first line is the row above and the rest are the rows below.
const BARE_ITEM = new RegExp(`^(\\d{1,3})\\s+(${PRICE.source}(?:\\s+${PRICE.source})*)$`);

// Joins a wrapped description: "#CORI-" + "EN002" is one card number (a dash after a space separates words).
const joinWrap = (a, b) => (/[A-Za-z0-9]-$/.test(a) ? a + b : `${a} ${b}`);

// Two rows are lines of one description when the lower one is at most this many letter heights under the upper one
// (the real slip: lines 1.15 apart, the next item 1.9 down). Rows without a position count as near.
const LINE_GAP = 1.6;
const near = (upper, lower) => !(upper.y > 0) || !(lower.y > 0) || upper.y - lower.y <= LINE_GAP * (lower.h || upper.h || 10);

/**
 * The items on one page's rows: item lines, each with the lines under it that carry on its description (indented
 * past the quantity, no price, nothing like "Total": a long description wraps onto them). The newer slip centres the
 * quantity and prices on the description: a 2-line description has its first line above the quantity row and its
 * second below, a 3-line one a line above, one on the row and one below. So a quantity row takes the indented
 * description lines just above it, and then as many lines below as it had above. A row with no lines above
 * (the older slip: quantity on the first line) takes the lines that follow closely.
 */
export function itemsFromRows(rows) {
  const items = [];
  let open = null; // { item, x, last, left } while the next rows may carry on its description
  let loose = []; // description-like rows not yet given to an item
  for (const r of rows) {
    const t = r.text.trim();
    const bare = BARE_ITEM.exec(t);
    const own = bare ? null : parseItem(r.text);
    let above = [];
    if (bare || own) {
      // The indented lines right above this row, as far up as they follow each other closely.
      let under = r;
      for (let i = loose.length - 1; i >= 0 && loose[i].x > r.x + 4 && near(loose[i], under); i--) { above.unshift(loose[i]); under = loose[i]; }
    }
    let it = null;
    if (bare) it = above.length ? parseItem(`${bare[1]}  ${above.map((l) => l.text.trim()).reduce(joinWrap)}  ${bare[2]}`) : null;
    else if (own) {
      it = own;
      if (above.length) {
        it.text = [...above.map((l) => l.text.trim()), it.text].reduce(joinWrap);
        Object.assign(it, describeItem(it.text));
      }
    }
    if (it) {
      items.push(it);
      open = { item: it, x: r.x, last: r, left: above.length || Infinity };
      loose = [];
      continue;
    }
    const described = t && !PRICE.test(t) && !NOT_ITEM.test(t) && /[A-Za-z]/.test(t);
    if (open && described && open.left > 0 && r.x > open.x + 4 && near(open.last, r)) {
      open.item.text = joinWrap(open.item.text, t);
      Object.assign(open.item, describeItem(open.item.text));
      open.last = r;
      open.left--;
      continue;
    }
    open = null;
    loose = described ? [...loose, r] : [];
  }
  return items.map(({ text, ...it }) => it);
}

function findOrder(text, ids) {
  let best = null, bestAt = Infinity;
  const compact = text.replace(/\s+/g, "");
  for (const id of ids) {
    const re = new RegExp("(?<![A-Za-z0-9])" + escapeRe(id) + "(?![A-Za-z0-9])", "i");
    let at = text.search(re);
    if (at < 0) {
      // The number may have been split into several text pieces.
      const c = compact.search(new RegExp(escapeRe(id.replace(/\s+/g, "")), "i"));
      if (c >= 0) at = text.length + c;
    }
    if (at >= 0 && at < bestAt) { best = id; bestAt = at; }
  }
  return best;
}

// TCGplayer's tracked-envelope slips carry a USPS barcode (IMb, imb.js). On the real slip (seen 2026-11-19) it is text in a
// USPS barcode font: the 65 letters F/A/D/T on a row of their own, with the address it was made for on the rows below
// (the address TCGplayer checked, ZIP+4 included) down to the "Fold Line". A slip that draws the bars instead is
// looked for in the page drawn at IMB_DPI.
const IMB_DPI = 300;
const IMB_TEXT = /(?:^|[^A-Z])([FADT]{65})(?![A-Z])/;
// Since 2026-12-15 the slip prints the order's details (date, buyer, seller) in a column on the right, and the
// seller's name lands on the barcode's line: each column of a row (pageRows puts two spaces between them) is
// looked at by itself, so "FADT...  Seller Name" still reads.
const columns = (text) => String(text || "").split(/\s{2,}/);

/** The barcode written as text in the page's rows: { tracking, routing, bars, address: [lines] } or null. */
export function imbFromRows(rows) {
  for (let i = 0; i < rows.length; i++) {
    let m = null, imb = null;
    for (const part of [...columns(rows[i].text), rows[i].text]) {
      m = IMB_TEXT.exec(String(part || "").replace(/\s+/g, ""));
      imb = m && decodeImb(m[1]);
      if (imb) break;
    }
    if (!imb) continue;
    const address = [];
    for (let j = i + 1; j < rows.length && address.length < 5; j++) {
      const t = columns(rows[j].text.trim())[0];
      if (!t || /fold line/i.test(t) || Math.abs(rows[j].x - rows[i].x) > 20) break;
      address.push(t);
    }
    return { ...imb, bars: m[1], address };
  }
  return null;
}

/** The first USPS IMb on the page: { tracking, routing, bars } or null. */
async function pageImb(page) {
  const viewport = page.getViewport({ scale: IMB_DPI / 72 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const c2d = canvas.getContext("2d", { willReadFrequently: true });
  c2d.fillStyle = "#ffffff";
  c2d.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: c2d, viewport }).promise;
  const hits = findImb(c2d.getImageData(0, 0, canvas.width, canvas.height), IMB_DPI);
  canvas.width = canvas.height = 0;
  return hits.length ? { ...hits[0].imb, bars: hits[0].bars } : null;
}

async function pageImage(page) {
  const viewport = page.getViewport({ scale: DPI / 72 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const c2d = canvas.getContext("2d");
  c2d.fillStyle = "#ffffff";
  c2d.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: c2d, viewport }).promise;
  const url = canvas.toDataURL("image/jpeg", 0.88);
  canvas.width = canvas.height = 0; // free the memory now
  return url;
}

/**
 * readSlipPdf(arrayBuffer, orderIds) -> { byOrder: { [orderId]: { items, pageImages } }, unmatchedPages: [n] }
 * Page numbers in unmatchedPages are 1-based. A page with no order number continues the order of the page
 * before it (slips that run over a page); a page naming an order that isn't in orderIds is unmatched.
 * With no orderIds, pages are keyed by the order number printed after "Order #" / "Order Number".
 * A tracked-envelope slip's USPS barcode goes in entry.imb (imbFromRows); with { imb: true } a slip whose barcode
 * isn't text is also looked at as a picture (pageImb, slower).
 */
export async function readSlipPdf(arrayBuffer, orderIds = [], { imb = false } = {}) {
  const pdfjs = lib();
  const ids = [...new Set((orderIds || []).map((s) => String(s).trim()).filter(Boolean))];
  // pdf.js takes ownership of the bytes it is given: pass a copy so the caller's buffer stays usable.
  const data = new Uint8Array(arrayBuffer instanceof ArrayBuffer ? arrayBuffer.slice(0) : arrayBuffer);
  const pdf = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const byOrder = {};
  const unmatchedPages = [];
  let current = null;
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      const rows = pageRows(content.items);
      const text = rows.map((r) => r.text).join("\n");
      let id = ids.length ? findOrder(text, ids) : null;
      const label = ORDER_LABEL.exec(text);
      if (!id && !ids.length && label) id = label[1];
      if (!id) {
        // No known order on this page. If it names some other order, it is not ours; otherwise it is
        // the next page of the previous order's slip.
        id = label || !current ? null : current;
      }
      current = id;
      if (!id) {
        unmatchedPages.push(n);
        page.cleanup();
        continue;
      }
      const entry = byOrder[id] || (byOrder[id] = { items: [], pageImages: [] });
      entry.items.push(...itemsFromRows(rows));
      entry.pageImages.push(await pageImage(page));
      if (!entry.imb) {
        const found = imbFromRows(rows) || (imb ? await pageImb(page) : null);
        if (found) entry.imb = found;
      }
      page.cleanup();
    }
  } finally {
    pdf.destroy();
  }
  return { byOrder, unmatchedPages };
}

/** attachSlips(orders, byOrder) -> orders, with order.items set from the slip PDF where items were found. */
export function attachSlips(orders, byOrder) {
  for (const o of orders || []) {
    const e = byOrder && byOrder[o.id];
    if (e && Array.isArray(e.items) && e.items.length) o.items = e.items.map((it) => ({ ...it }));
    if (e && e.imb) o.imb = { ...e.imb };
  }
  return orders;
}

/** The slip pages in a form renderPdf / slipsInLabelOrderPdf take: [{ orderId, pageImage }], in label order. */
export function slipPagesFor(orders, byOrder) {
  const out = [];
  for (const o of orders || []) {
    const e = byOrder && byOrder[o.id];
    if (e) for (const img of e.pageImages || []) out.push({ orderId: o.id, pageImage: img });
  }
  return out;
}
