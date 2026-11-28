// proofpack.js: the proof pack PDF for one order (a claim, or a buyer's question). Page 1 = the order, where it went,
// when its label was made and it shipped, the tracking number (with its tracking page) and when it went to
// TCGplayer, with every photo small; then each photo on a page of its own with the time it was taken.
// Drawing only: app.js `proofPack` gathers the record and the photos, and saves the result.
import { cleanText } from "./render.js";
import { formatName, stamp } from "./history.js";

const money = (v) => "$" + (Number(v) || 0).toFixed(2);

// A saved photo as a JPEG the PDF can hold (at most 2000 px), or null (missing, or a kind the browser can't draw).
async function photoForPdf(p, fetchPhoto) {
  try {
    const res = await fetchPhoto(p);
    if (!res.ok) return null;
    const bmp = await createImageBitmap(await res.blob());
    const s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return { data: c.toDataURL("image/jpeg", 0.85), w: c.width, h: c.height };
  } catch {
    return null;
  }
}

/**
 * buildProofPack({ r, photos, kinds, link, envelopeBarcode, fetchPhoto }) -> { doc, shown, skipped }
 * r = the History record; photos = [{ id, kind, taken }]; kinds = [{ id, label, short }]; link = the tracking page
 * ("" for none); envelopeBarcode = the tracking number is TCGplayer's envelope barcode; fetchPhoto(p) -> Response.
 * shown / skipped = photos put in the PDF / photos that couldn't be drawn.
 */
export async function buildProofPack({ r, photos = [], kinds: kindList = [], link = "", envelopeBarcode = false, fetchPhoto }) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "in", format: "letter", compress: true });
  doc.setProperties({ title: `Proof of shipment ${r.id || r.name}`, creator: "Ship Desk" });
  const W = 8.5, M = 0.75;
  const t = (s) => cleanText(s);
  let y = M + 0.2;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text("Proof of shipment", M, y);
  y += 0.45;
  doc.setFontSize(14);
  doc.text(t(r.id ? `Order ${r.id}` : r.source === "mailer" ? "Mailer (no order # yet)" : "Pasted address"), M, y);
  y += 0.5;
  const kinds = kindList.map((k) => ({ ...k, list: photos.filter((p) => p.kind === k.id).sort((a, b) => String(a.taken).localeCompare(String(b.taken))) }));
  const facts = [
    ["Buyer", r.name],
    ["Ships to", `${r.city || ""}${r.city && r.state ? ", " : ""}${r.state || ""} ${r.zip || ""}`.trim()],
    ["Order date", r.orderDate],
    ["Value", r.value ? money(r.value) : ""],
    ["Items", r.items ? String(r.items) : ""],
    ["Label made", r.printedAt ? `${r.lastPrintedAt || r.printedAt}${r.format ? ` (${formatName(r.format)})` : ""}` : ""],
    ["Shipped", r.shipped ? (r.shippedAt || "yes") : "not marked shipped"],
    ["Tracking", r.tracking ? `${r.tracking}${envelopeBarcode ? " (USPS envelope barcode, tracked on TCGplayer)" : r.carrier ? ` (${r.carrier})` : ""}` : "none"],
    ["Sent to TCGplayer", r.sentAt || ""],
    ["Photos", photos.length ? kinds.filter((k) => k.list.length).map((k) => `${k.list.length} ${k.short}`).join(", ") : "none"],
  ].filter(([, v]) => v);
  doc.setFontSize(11);
  for (const [k, v] of facts) {
    doc.setFont("helvetica", "bold");
    doc.text(t(k), M, y);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(t(v), W - M - 2.6);
    doc.text(lines, M + 1.9, y);
    y += 0.3 * lines.length;
  }
  if (link) {
    y += 0.1;
    doc.setTextColor(19, 111, 99);
    doc.textWithLink(t(`Tracking page: ${link}`.slice(0, 110)), M, y, { url: link });
    doc.setTextColor(0, 0, 0);
    y += 0.3;
  }
  doc.setFontSize(9);
  doc.setTextColor(90, 90, 90);
  doc.text(doc.splitTextToSize(t(`Made by Ship Desk on ${stamp()}. Photos were taken with Ship Desk Photos and saved on the seller's PC; `
    + "times are the phone's clock when each photo was taken."), W - 2 * M), M, 10.4);
  doc.setTextColor(0, 0, 0);
  const shots = [];
  let skipped = 0;
  for (const k of kinds) {
    for (const p of k.list) {
      const img = await photoForPdf(p, fetchPhoto);
      if (img) shots.push({ k, p, img }); else skipped++;
    }
  }
  // Page 1 also shows every photo small, with what and when, so the first page tells the whole story.
  if (shots.length) {
    y += 0.25;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("Photos (each one full size on the next pages)", M, y);
    y += 0.2;
    const cols = 4, gap = 0.15, cw = (W - 2 * M - gap * (cols - 1)) / cols, ch = cw * 1.1;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    shots.forEach(({ k, p, img }, i) => {
      const cx = M + (i % cols) * (cw + gap), cy = y + Math.floor(i / cols) * (ch + 0.4);
      if (cy + ch > 10.1) return; // more than fit: they're on the pages after
      const s = Math.min(cw / img.w, ch / img.h);
      doc.addImage(img.data, "JPEG", cx + (cw - img.w * s) / 2, cy, img.w * s, img.h * s, undefined, "FAST");
      doc.text(t(`${k.label}, ${String(p.taken).replace("T", " ").slice(0, 16)}`), cx, cy + ch + 0.15, { maxWidth: cw });
    });
  }
  // One photo per page, largest that fits under its caption.
  let shown = 0;
  for (const { k, p, img } of shots) {
    doc.addPage("letter", "portrait");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13);
    doc.text(t(`${k.label} photo`), M, M + 0.1);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(t(`${r.id ? `Order ${r.id}` : r.name} - taken ${String(p.taken).replace("T", " ")}`), M, M + 0.38);
    const bw = W - 2 * M, bh = 11 - 2 * M - 0.6;
    const s = Math.min(bw / img.w, bh / img.h);
    doc.addImage(img.data, "JPEG", M + (bw - img.w * s) / 2, M + 0.6, img.w * s, img.h * s, undefined, "FAST");
    shown++;
  }
  return { doc, shown, skipped };
}
