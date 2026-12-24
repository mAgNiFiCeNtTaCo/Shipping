// Ship Desk: the page. Wires the drop zone, return address, plan table, print options, label design
// and tracking panels to the Data modules (csv / plan / tracking / paste) and the PDF modules
// (render / slips). See CONTRACT.md "app.js / store.js / UI".

import { load, loadStored, save, remove, KEYS, onSaveFail } from "./store.js";
import { parseOrders, splitName } from "./csv.js";
import { planOrder, DEFAULT_PLAN_SETTINGS, FILTERS, filterOrders, summarize, TAG_LABELS, isEnvelopeTag, RATES_EFFECTIVE } from "./plan.js";
import { detectCarrier, matchTracking, importFileCsv, pirateShipCsv, TCG_HEADERS } from "./tracking.js";
import { parseAddresses } from "./paste.js";
import { renderPdf, FORMATS, slipsInLabelOrderPdf, cleanText, isAbroad, losesLetters } from "./render.js";
import { readSlipPdf, attachSlips } from "./slips.js";
import { readXlsx, isShipmentsHeader, readShipments, shipmentsFromCsv, matchShipments, isoDate } from "./pirate.js";
import { HISTORY_FILTERS, recordPrinted, recordShipped, applyShipped, historyCounts, historyList, historyCsv, isRecent, RECENT_DAYS, mergeRecords, notSentYet,
  trackingUrl, formatName, historyKey, recordSeen, stamp, tcgSays, firstSentAt, barcodeNumber, barcodeTrackingUrl,
  historyPeriods, PERIOD_FILTERS } from "./history.js";
import { orderListFromCsv, compareOrderList, listTime } from "./orderlist.js";
import { buildProofPack } from "./proofpack.js";
import { moneySummary, DEFAULT_MONEY, FEES_CHECKED } from "./money.js";

// ---------- small helpers ----------

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (typeof v === "boolean") n[k] = v;
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
}

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const money = (v) => "$" + (Number(v) || 0).toFixed(2);
// Lists keyed by order (History, shipped): look up only the list's own entries. A key such as "__proto__" would
// otherwise give every record's shared base object (security audit 2026-10-25, SHIP-20261025-01).
const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const safeKey = (k) => typeof k === "string" && k !== "" && !BAD_KEYS.has(k);
const own = (obj, k) => (safeKey(k) && Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined);
const oz = (v) => (v == null ? "" : Number(v).toFixed(2) + " oz");

/** Today's date on this PC as YYYY-MM-DD. */
export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * A file name that says what's inside: "Labels 2026-10-21 14-05 - 3 orders - Robin Sample, Ash Example, Pat Doe.pdf",
 * "Label 2026-10-21 14-05 - Robin Sample - 1A2B3C4D.pdf", or with no orders given "TCGplayer import 2026-10-21 14-05 - 5 orders.csv".
 * what = [one, several] words; count = how many orders when `orders` isn't the list.
 */
export function fileName(what, ext, orders = [], count = orders.length, d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const when = `${today(d)} ${p(d.getHours())}-${p(d.getMinutes())}`;
  const clean = (t) => String(t || "").normalize("NFC").replace(/[^\p{L}\p{N} ,.'&()+-]/gu, " ").replace(/\s+/g, " ").trim();
  const names = [...new Set(orders.map((o) => clean(o.name)).filter(Boolean))];
  let who;
  if (orders.length === 1) who = [names[0], clean(orders[0].id)].filter(Boolean).join(" - ");
  else if (names.length) who = `${count} orders - ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}`;
  else who = plural(count, "order");
  let base = `${count === 1 ? what[0] : what[1]} ${when}${who ? " - " + who : ""}`;
  if (base.length > 140) base = base.slice(0, 140).replace(/[\s,.-]+\S*$/, "") + " and more";
  return `${base.replace(/^[.\s]+|[.\s]+$/g, "")}.${ext}`;
}

function asList(x) {
  if (Array.isArray(x)) return x;
  return Object.entries(x || {}).map(([id, v]) => (typeof v === "string" ? { id, label: v } : { id, ...v }));
}

/** A message box: kind = ok | warn | error | info; lines are strings or nodes. */
function showMsg(box, kind, title, lines = []) {
  if (!box) return;
  if (!title) { box.hidden = true; box.replaceChildren(); return; }
  box.className = `msg ${kind}`;
  box.replaceChildren(el("p", { class: "msg-title", text: title }), ...lines.filter(Boolean).map((l) => (l instanceof Node ? l : el("p", { text: l }))));
  box.hidden = false;
}

let toastTimer = 0;
function toast(text) {
  const t = $("#toast");
  if (!t) return;
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 4500);
}

function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Save a file the app made. With saveTo "folder" (the default) serve.py writes it into Ship Desk's Saved
 * folder (Saved\<kind folder>\name); with "downloads", or when that fails (server not running), the browser
 * downloads it. kind: labels | slips | import | pirate | history. getBlob() makes the file; download() is the
 * browser way (jsPDF's doc.save or a download link). The browser download happens before any await, so a
 * click handler still counts as the user's action. Resolves to { where: "folder" | "downloads", name, path?, fellBack? }.
 */
function deliver(name, kind, getBlob, download, { open = false } = {}) {
  if (state.output.saveTo === "downloads") {
    download();
    return Promise.resolve({ where: "downloads", name });
  }
  const openIt = open && state.output.openPdf !== false;
  return (async () => {
    try {
      const r = await fetch(`api/save?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}${openIt ? "&open=1" : ""}`, {
        method: "POST", headers: { "X-Ship-Desk": "1", "Content-Type": "application/octet-stream" }, body: getBlob(),
      });
      const info = r.ok ? await r.json() : null;
      if (info && info.ok) return { where: "folder", name: info.name, path: info.path, folder: info.folder, kind, opened: !!info.opened, pdf: open };
    } catch { /* server not running: fall back to a normal download */ }
    download();
    return { where: "downloads", name, fellBack: true };
  })();
}

const saveBlob = (name, kind, blob) => deliver(name, kind, () => blob, () => downloadBlob(name, blob));
const savePdf = (doc, name, kind) => deliver(name, kind, () => doc.output("blob"), () => doc.save(name), { open: true });

/** Ask serve.py to open a PDF it saved (kind folder, or its Archive) in the PC's PDF program. */
export async function openSavedFile(kind, name) {
  try {
    const r = await fetch(`api/open-file?kind=${encodeURIComponent(kind)}&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "X-Ship-Desk": "1" } });
    if (r.ok) return true;
    if (r.status === 404) { toast("That file isn't in the Saved folder any more."); return false; }
  } catch { /* not running */ }
  toast("The file couldn't be opened. Start Ship Desk with \"Start Ship Desk.bat\".");
  return false;
}

/** Ask serve.py to open the Saved folder (or one kind's subfolder, or one order's photo folder) in Explorer. */
export async function openSavedFolder(kind = "", order = "") {
  try {
    const r = await fetch(`api/open-folder?kind=${encodeURIComponent(kind)}&order=${encodeURIComponent(order)}`, { method: "POST", headers: { "X-Ship-Desk": "1" } });
    if (r.ok) return true;
  } catch { /* not running */ }
  toast("The Saved folder couldn't be opened. Start Ship Desk with \"Start Ship Desk.bat\".");
  return false;
}

// The lines of a "Saved ..." message: where the file went, and a button to open that folder.
function savedLines(res) {
  if (res.where === "folder") {
    return [el("p", { class: "saved-where" }, "In ", el("code", { text: res.path }), " ",
      res.pdf ? el("button", { type: "button", class: "link open-file", text: res.opened ? "Open it again" : "Open it", onclick: () => openSavedFile(res.kind, res.name) }) : null,
      res.pdf ? " · " : null,
      el("button", { type: "button", class: "link", text: "Open the folder", onclick: () => openSavedFolder(res.kind) }))];
  }
  return [res.fellBack ? "Ship Desk's Saved folder couldn't be reached (is the Ship Desk window still open?), so it went to your Downloads folder." : "In your Downloads folder."];
}

// ---------- state ----------

const DEFAULT_DESIGN = { accent: "#136f63", font: "helvetica", logo: null, darkness: 0, note: "", qrUrl: "", slipMessage: "", orderQr: true };
const DEFAULT_OUTPUT = { format: "", slips: true, boldReturn: false, noDivider: false, slipsInLabelOrder: false, saveTo: "folder", openPdf: true };
const ADDRESS_FIELDS = ["name", "phone", "street", "street2", "city", "state", "zip"];
const formatList = asList(FORMATS);
const filterList = asList(FILTERS);

export const state = {
  source: "",          // "csv" (TCGplayer file) or "paste"
  fileName: "",
  batchText: "",       // the file / pasted text the orders came from (kept in KEYS.batch)
  batchAt: "",         // when it was loaded (ISO time)
  orders: [],
  selected: new Set(), // order ids ticked for printing
  filter: "all",
  slips: null,         // { byOrder, unmatchedPages, fileName } from readSlipPdf
  lastPrinted: [],     // order ids in the order they were last printed (label order for tracking)
  done: { 3: false, 4: false },
  profiles: [],
  activeProfile: "",
  design: { ...DEFAULT_DESIGN },
  output: { ...DEFAULT_OUTPUT },
  plan: { ...DEFAULT_PLAN_SETTINGS },
  money: { ...DEFAULT_MONEY }, // the money summary's fee rates and cost estimates (History page)
  shipped: {},
  history: {},         // history.js records, by key
  historyFilter: "all",
  historySearch: "",
  historyPeriod: null, // the two-week period History shows (a start date); null = the newest; "" = every order
  importAgain: false,    // step 4: put orders already sent to TCGplayer in the next import file too
  historyCopy: null,     // the saved copy in Saved\History when this browser should be asked about it
  historySavedAt: "",    // when the copy was last written
  photos: {},          // order key -> { contents, packed, postoffice, total, photos: [{ id, kind, taken, file }] } from serve.py
  phone: null,         // serve.py's /api/phone-link answer while the Phone photos window is open
};

function newProfile(label = "My store") {
  return { id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), label, ...Object.fromEntries(ADDRESS_FIELDS.map((f) => [f, ""])) };
}

function loadSettings() {
  const profiles = load(KEYS.profiles, []);
  state.profiles = Array.isArray(profiles) && profiles.length ? profiles : [newProfile()];
  const active = load(KEYS.activeProfile, "");
  state.activeProfile = state.profiles.some((p) => p.id === active) ? active : state.profiles[0].id;
  state.design = { ...DEFAULT_DESIGN, ...load(KEYS.design, {}) };
  state.output = { ...DEFAULT_OUTPUT, ...load(KEYS.output, {}) };
  state.output.slipsInLabelOrder = false; // always starts unticked (the user's wish 2026-11-26); tick it per batch
  if (!formatList.some((f) => f.id === state.output.format)) state.output.format = formatList[0] ? formatList[0].id : "";
  const savedPlan = load(KEYS.plan, {});
  state.plan = { ...DEFAULT_PLAN_SETTINGS, ...(savedPlan && typeof savedPlan === "object" ? savedPlan : {}) };
  const savedMoney = load(KEYS.money, null);
  state.money = { ...DEFAULT_MONEY };
  for (const k of Object.keys(DEFAULT_MONEY)) if (savedMoney && typeof savedMoney[k] === "number" && savedMoney[k] >= 0) state.money[k] = savedMoney[k];
  if (!(savedPlan && savedPlan.settingsVersion >= 2)) {
    // Before version 2 envelopes had a toploader by default (rigid: the $0.49 non-machinable charge); the user moved
    // to flexible envelopes (2026-11-27). Packages still count toploaders; every other value is kept.
    state.plan.rigid = false;
    state.plan.settingsVersion = DEFAULT_PLAN_SETTINGS.settingsVersion;
    if (savedPlan && Object.keys(savedPlan).length) savePlan();
  }
  const shipped = load(KEYS.shipped, {});
  state.shipped = shipped && typeof shipped === "object" ? shipped : {};
  const history = load(KEYS.history, {});
  state.history = history && typeof history === "object" && !Array.isArray(history) ? history : {};
  noteStore(KEYS.shipped, state.shipped);
  noteStore(KEYS.history, state.history);
}

/**
 * Keep the weights and postage settings: only the values that differ from the usual ones (plus the version), so a
 * usual value that changes in a later Ship Desk (a new stamp price) isn't held back by an old saved copy of it.
 */
function savePlan() {
  const changed = Object.fromEntries(Object.entries(state.plan).filter(([k, v]) => k === "settingsVersion" || v !== DEFAULT_PLAN_SETTINGS[k]));
  save(KEYS.plan, changed);
}

// The browser couldn't keep something (its storage is full or switched off): say so until the page is reloaded.
onSaveFail(() => { const n = document.querySelector("#save-note"); if (n) n.hidden = false; });

const activeProfile = () => state.profiles.find((p) => p.id === state.activeProfile) || state.profiles[0];

/** The return address in the shape render.js wants. */
export function returnAddress() {
  const p = activeProfile() || {};
  return Object.fromEntries(ADDRESS_FIELDS.map((f) => [f, (p[f] || "").trim()]));
}

const hasReturnAddress = () => { const r = returnAddress(); return !!(r.name && r.street && r.city && r.state && r.zip); };

export function planSettings() {
  // A packing slip goes in the envelope when Ship Desk prints one or when TCGplayer's slips were added (step 3).
  return { ...DEFAULT_PLAN_SETTINGS, ...state.plan, slips: !!(state.output.slips || state.slips) };
}

const ENVELOPE_FORMATS = ["thermalCut", "thermalEnvelope", "envelopeCut"];

/**
 * TCGplayer's tracked slips were added: print envelope labels (the kind last picked, else 2 per 4x6 cut apart) and
 * leave the slips off the thermal labels (they print on their own with "Only my slips, in label order").
 */
export function useEnvelopeLabels() {
  const format = ENVELOPE_FORMATS.includes(state.output.envelopeFormat) ? state.output.envelopeFormat : "thermalCut";
  Object.assign(state.output, { format, slips: false, slipsInLabelOrder: false });
  save(KEYS.output, state.output);
  setWelcome({ format: true });
  replan();
  renderAll();
  toast(`Printing ${(formatList.find((f) => f.id === format) || {}).label || "envelope labels"}. Packing slips are off for these labels.`);
}

function replan() {
  const s = planSettings();
  for (const o of state.orders) o.plan = planOrder(o, s);
}

/** Orders shown in the table (filter applied), in file order. */
export function visibleOrders() {
  return filterOrders(state.orders, state.filter, state.shipped);
}

/** Orders that go into the PDF: shown and ticked, in table order. */
export function printOrders() {
  return visibleOrders().filter((o) => state.selected.has(o.id));
}

const isShippedNow = (o) => { const s = state.shipped[o.id]; return !!(o.tracking || (s && (s.tracking || s.shipped))); };
/** The day this order's labels were last made here ("2026-11-26"), or "". */
const labelsMade = (o) => { const r = own(state.history, historyKey(o, state.source)); return r && r.printCount > 0 ? String(r.lastPrintedAt || "").slice(0, 10) : ""; };

// ---------- loading orders ----------

/** Make `orders` the batch. text = what they were read from (kept for reloads); kept = a restored KEYS.batch. */
function setBatch(source, orders, fileName, text, kept = null) {
  state.source = source;
  state.fileName = fileName;
  state.batchText = String(text || "");
  state.batchAt = (kept && kept.at) || new Date().toISOString();
  state.orders = orders;
  state.filter = "all";
  state.slips = null;
  state.lastPrinted = [];
  state.done = { 3: false, 4: false };
  replan();
  // Ticked for printing: orders that aren't shipped and have no labels yet (TCGplayer's export still lists orders
  // printed yesterday and dropped off today: they must not print twice). All done already = tick what isn't shipped.
  const open = orders.filter((o) => !isShippedNow(o));
  const fresh = open.filter((o) => !labelsMade(o));
  state.selected = new Set((fresh.length ? fresh : open.length ? open : orders).map((o) => o.id));
  if (kept) {
    const ids = new Set(orders.map((o) => o.id));
    if (Array.isArray(kept.selected)) state.selected = new Set(kept.selected.filter((id) => ids.has(id)));
    if (filterList.some((f) => f.id === kept.filter)) state.filter = kept.filter;
    if (Array.isArray(kept.lastPrinted)) state.lastPrinted = kept.lastPrinted.filter((id) => ids.has(id));
  }
  keepBatch();
  renderAll();
}

// ---------- keeping the batch ----------
// The loaded orders stay in this browser (KEYS.batch: the file's text plus what is ticked), so a reload or a
// restart of the PC still has them and the TCGplayer import file can be made later without dropping the CSV
// again. They hold buyers' addresses, so they are forgotten after BATCH_DAYS, when a new batch replaces them,
// or with "Clear these orders". Packing-slip pages are not kept (too big): the PDF is added again if needed.
const BATCH_DAYS = 14;

function keepBatch() {
  if (!state.batchText) return;
  save(KEYS.batch, { source: state.source, fileName: state.fileName, text: state.batchText, at: state.batchAt,
    selected: [...state.selected], filter: state.filter, lastPrinted: state.lastPrinted });
}

/** "2026-10-25 14:05" for an ISO time. */
function whenText(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${today(d)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Bring back the batch kept by keepBatch (on start). True when there was one. */
export function restoreBatch() {
  const b = load(KEYS.batch, null);
  if (!b || typeof b !== "object" || typeof b.text !== "string" || !b.text) return false;
  if (!(Date.now() - Date.parse(b.at) < BATCH_DAYS * 864e5)) { remove(KEYS.batch); return false; }
  const source = b.source === "paste" ? "paste" : "csv";
  let res;
  try { res = source === "paste" ? parseAddresses(b.text) : parseOrders(b.text); } catch { res = null; }
  if (!res || !res.orders.length) { remove(KEYS.batch); return false; }
  const name = typeof b.fileName === "string" && b.fileName ? b.fileName : "your file";
  setBatch(source, res.orders, name, b.text, b);
  if (source === "paste") $("#paste-text").value = b.text;
  showMsg($("#load-msg"), "info", `Your orders are still here: ${plural(res.orders.length, "order")} from ${name}, loaded ${whenText(b.at)}.`,
    ["Drop a new file to replace them, or press Clear these orders when you're done with them."]);
  return true;
}

/** Forget the loaded orders (the "Clear these orders" button). History and shipped marks stay. */
export function clearBatch() {
  remove(KEYS.batch);
  Object.assign(state, { source: "", fileName: "", batchText: "", batchAt: "", orders: [], selected: new Set(), filter: "all",
    slips: null, lastPrinted: [], done: { 3: false, 4: false } });
  for (const id of ["#load-msg", "#slip-msg", "#print-msg", "#match-msg", "#ship-msg"]) showMsg($(id), "", "");
  $("#paste-text").value = "";
  renderAll();
  toast("Orders cleared. Your History is still there.");
}

/** Load the text of a TCGplayer shipping CSV (what a drop or "Try the sample" does). */
export function loadCsvText(text, fileName = "your file") {
  const box = $("#load-msg");
  const res = parseOrders(String(text || ""));
  if (!res.orders.length) {
    showLoadProblem(res, fileName);
    return res;
  }
  setBatch("csv", res.orders, fileName, text);
  keepRows(res.orders);
  const already = res.orders.filter(isShippedNow).length;
  const made = res.orders.filter((o) => !isShippedNow(o) && labelsMade(o));
  const lines = [];
  if (res.skipped.length) lines.push(skippedList(res.skipped));
  if (already) lines.push(`${plural(already, "order was", "orders were")} already marked shipped, so ${already === 1 ? "it is" : "they are"} not ticked for printing.`);
  if (made.length && made.length < res.orders.length - already) {
    const last = made.map(labelsMade).sort().pop();
    lines.push(`${plural(made.length, "order already has", "orders already have")} labels (made ${last}${made.some((o) => labelsMade(o) !== last) ? " or earlier" : ""}), so ${made.length === 1 ? "it is" : "they are"} not ticked: tick ${made.length === 1 ? "it" : "them"} to print again.`);
  }
  showMsg(box, res.skipped.length ? "warn" : "ok",
    `Loaded ${plural(res.orders.length, "order")} from ${fileName}.` + (res.skipped.length ? ` ${plural(res.skipped.length, "row")} could not be used:` : ""), lines);
  return res;
}

function skippedList(skipped) {
  return el("ul", { class: "plain" }, skipped.slice(0, 12).map((s) => el("li", { text: `Line ${s.line}: ${s.reason}` })),
    skipped.length > 12 ? el("li", { text: `…and ${skipped.length - 12} more.` }) : null);
}

function showLoadProblem(res, fileName) {
  const box = $("#load-msg");
  if (res.errors && res.errors.length) {
    const lines = [res.errors[0]];
    if (res.headers && res.headers.length) {
      lines.push(el("div", { class: "found" }, el("span", { class: "small muted", text: "Columns in your file: " }),
        res.headers.filter((h) => String(h).trim()).map((h) => el("code", { text: h }))));
    }
    lines.push("Make sure you used Export Shipping in the TCGplayer Seller Portal (Orders → tick orders → Export Shipping). The Packing Slip button makes a PDF, not this file.");
    showMsg(box, "error", `${fileName} doesn't look like TCGplayer's shipping export.`, lines);
  } else if (res.skipped && res.skipped.length) {
    showMsg(box, "error", `None of the rows in ${fileName} could be used.`, [skippedList(res.skipped)]);
  } else {
    showMsg(box, "error", `${fileName} has no orders in it.`, ["Open the file to check it has rows under the header line, or export it again from TCGplayer."]);
  }
}

/** Use pasted addresses as the batch (step 1, Paste tab). */
export function loadPastedText(text) {
  const box = $("#load-msg");
  const res = parseAddresses(String(text || ""));
  const probs = (res.problems || []).map((p) => el("li", { text: `${p.reason}: "${String(p.text).replace(/\s+/g, " ").slice(0, 80)}"` }));
  if (!res.orders.length) {
    showMsg(box, "error", "No addresses found in what you pasted.", ["Put each address on its own lines (name, street, city ST ZIP) with a blank line between addresses.",
      probs.length ? el("ul", { class: "plain" }, probs) : null]);
    return res;
  }
  setBatch("paste", res.orders, "pasted addresses", text);
  showMsg(box, probs.length ? "warn" : "ok", `Got ${plural(res.orders.length, "address", "addresses")}.` + (probs.length ? ` ${plural(probs.length, "part")} could not be read:` : ""),
    [probs.length ? el("ul", { class: "plain" }, probs) : null]);
  return res;
}

async function loadSample(jump = true) {
  try {
    const r = await fetch("samples/tcgplayer-sample.csv");
    if (!r.ok) throw new Error("status " + r.status);
    const text = await r.text();
    if (state.orders.length && !window.confirm("Replace your loaded orders with 10 sample orders? Your current print selection and packing slips will be cleared. History and shipped marks stay.")) return;
    loadCsvText(text, "the sample file");
    setWelcome({ sample: true });
    if (jump) jumpTo("#step2");
  } catch {
    showMsg($("#load-msg"), "error", "The sample file couldn't be opened.", ["Turn Ship Desk on (the switch at the top, or Ship Desk in the Start menu) and try again."]);
  }
}

async function handleFiles(files) {
  const list = [...(files || [])];
  if (!list.length) return;
  const isPdf = (f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
  const csvs = list.filter((f) => !isPdf(f)), pdfs = list.filter(isPdf);
  if (!$("#history-view").hidden) {
    // A file dropped on the History page goes to the main page.
    if (location.hash) window.history.pushState(null, "", location.pathname + location.search);
    showView("ship");
  }
  if (csvs.length) {
    const f = csvs[0];
    if (/\.xlsx$/i.test(f.name)) {
      await loadSpreadsheet(f);
    } else if (/\.(xls|numbers|ods)$/i.test(f.name)) {
      showMsg($("#load-msg"), "error", `${f.name} is a spreadsheet, not a CSV.`, ["Use the .csv file from TCGplayer's Export Shipping button, or in Excel use File → Save As → CSV."]);
    } else {
      let text = "";
      try { text = await f.text(); } catch { showMsg($("#load-msg"), "error", `${f.name} couldn't be read.`); return; }
      const shipments = text.startsWith("%PDF") ? null : shipmentsFromCsv(text);
      const orderList = text.startsWith("%PDF") || shipments ? null : orderListFromCsv(text);
      if (text.startsWith("%PDF")) pdfs.push(f);
      else if (shipments) applyShipments(shipments, f.name);
      else if (orderList) applyOrderList(orderList, f.name, f.lastModified);
      else { const res = loadCsvText(text, f.name); if (res.orders.length && !pdfs.length) jumpTo("#step2"); }
    }
  }
  if (pdfs.length) await loadSlipFile(pdfs[0]);
}

function jumpTo(sel) {
  const t = $(sel);
  if (t && t.scrollIntoView) t.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
}

// ---------- Pirate Ship's Shipments export ----------

/** A dropped .xlsx: Pirate Ship's Shipments export gives tracking numbers; anything else gets told what to use. */
async function loadSpreadsheet(f) {
  let rows = null;
  try { rows = await readXlsx(await f.arrayBuffer()); } catch { rows = null; }
  if (rows && rows.length && isShipmentsHeader(rows[0])) return applyShipments(readShipments(rows), f.name);
  const heads = rows && rows[0] ? rows[0].filter((h) => String(h).trim()) : [];
  const payments = heads.some((h) => /balance/i.test(h)) && heads.some((h) => /description/i.test(h));
  showMsg($("#load-msg"), "error", payments ? `${f.name} is Pirate Ship's Transactions list (payments), not the Shipments list.` : `${f.name} isn't a file Ship Desk can use.`, [
    payments ? "In Pirate Ship open Reports → View All Shipments, then Export: that file has the tracking numbers."
      : "For orders, use the .csv file from TCGplayer's Export Shipping button. For tracking numbers, use Pirate Ship's Shipments export (Reports → View All Shipments → Export).",
    heads.length ? el("div", { class: "found" }, el("span", { class: "small muted", text: "Columns in your file: " }), heads.map((h) => el("code", { text: h }))) : null]);
  return null;
}

/**
 * Orders a Pirate Ship label can go to: this batch's TCGplayer orders and History's, one per order #. History
 * entries of other kinds (mailers) that carry a tracking number come along so their labels count as already there.
 */
function shipmentCandidates() {
  const out = new Map();
  for (const o of fileOrders()) {
    const s = own(state.shipped, o.id) || {};
    out.set(o.id, { id: o.id, name: o.name, zip: o.zip, date: isoDate(o.orderDate), tracking: s.tracking || o.tracking || "", shipped: !!s.shipped });
  }
  for (const r of Object.values(state.history)) {
    if (!r || typeof r !== "object") continue;
    const id = r.source === "csv" ? r.id : r.key;
    if (!safeKey(id) || out.has(id) || (r.source !== "csv" && !r.tracking)) continue;
    const s = (r.source === "csv" && own(state.shipped, id)) || {};
    out.set(id, { id, name: r.name, zip: r.zip, date: isoDate(r.orderDate) || String(r.printedAt || "").slice(0, 10),
      tracking: s.tracking || r.tracking || "", shipped: !!(s.shipped || r.shipped) });
  }
  return [...out.values()];
}

/** Put the tracking numbers from Pirate Ship's Shipments export on their orders (readShipments' result). */
export function applyShipments(res, fileName = "the Pirate Ship file") {
  const box = state.orders.length ? $("#match-msg") : $("#load-msg");
  if (!res || !res.shipments.length) {
    showMsg(box, "warn", `${fileName} has no labels with tracking numbers.`, [res && res.voided ? `${plural(res.voided, "voided label")} left out.` : null]);
    return null;
  }
  const m = matchShipments(res.shipments, shipmentCandidates());
  const inBatch = new Set(fileOrders().map((o) => o.id));
  for (const x of m.matches) {
    const entry = { tracking: x.tracking, carrier: x.carrier, shipped: true, at: today() };
    state.shipped[x.orderId] = withSent(x.orderId, entry);
    if (inBatch.has(x.orderId)) noteShipped(x.orderId);
    else { const r = own(state.history, x.orderId); if (r) applyShipped(r, entry); }
  }
  // What each label cost goes on its order (also labels whose tracking was already there): the History page's money
  // summary uses the real price instead of its estimate.
  let priced = 0;
  for (const x of [...m.matches, ...m.already]) {
    const r = own(state.history, x.orderId);
    if (!r || !(x.cost > 0) || r.labelCost === x.cost) continue;
    r.labelCost = x.cost;
    priced++;
  }
  if (m.matches.length) saveShipped();
  if (m.matches.length || priced) saveHistory();
  const list = (items, text) => (items.length ? el("ul", { class: "plain" }, items.slice(0, 12).map((x) => el("li", {}, ...text(x))),
    items.length > 12 ? el("li", { text: `…and ${items.length - 12} more.` }) : null) : null);
  const lines = [
    list(m.matches, (x) => [`${x.orderId} (${x.name}): `, el("code", { text: x.tracking })]),
    m.already.length ? `${plural(m.already.length, "label was", "labels were")} already on ${m.already.length === 1 ? "its order" : "their orders"}.` : null,
    m.matches.some((x) => !inBatch.has(x.orderId))
      ? `${plural(m.matches.filter((x) => !inBatch.has(x.orderId)).length, "order isn't", "orders aren't")} in the orders loaded now: marked in History. Drop that day's TCGplayer CSV to put ${m.matches.length === 1 ? "it" : "them"} in an import file.` : null,
    m.conflicts.length ? "These buyers' orders already have a different tracking number (left as they are):" : null,
    list(m.conflicts, (x) => [`${x.name}: `, el("code", { text: x.tracking }), x.has ? ` (order ${x.orderId} has ${x.has})` : ` (order ${x.orderId})`]),
    m.unmatched.length ? "Not matched (type these on the order in the list if they're yours):" : null,
    list(m.unmatched, (x) => [`${x.name || "No name"}: `, el("code", { text: x.tracking }), ` (${x.why})`]),
    m.older.length ? `${plural(m.older.length, "label is", "labels are")} older than any order Ship Desk knows (left out).` : null,
    res.voided ? `${plural(res.voided, "voided label")} left out.` : null,
    priced ? `Noted what ${plural(priced, "label")} cost (History's money summary uses it).` : null,
  ];
  showMsg(box, m.conflicts.length || m.unmatched.length ? "warn" : m.matches.length ? "ok" : "info",
    m.matches.length ? `Added ${plural(m.matches.length, "tracking number")} from ${fileName}.` : `No new tracking numbers in ${fileName}.`, lines);
  renderAll();
  if (state.orders.length) jumpTo("#step4");
  return m;
}

// ---------- TCGplayer's Order List ----------

/**
 * TCGplayer's Order List export (what TCGplayer itself shows for each order, orderlist.js): noted on History's records
 * (record.tcg), so orders TCGplayer already shows shipped stay out of the import file and shipped orders it still has
 * as Ready to Ship go back in; then says what doesn't match. modified = the file's time when its name has none.
 */
export function applyOrderList(list, fileName = "TCGplayer's order list", modified = 0) {
  const box = $("#load-msg");
  if (!list || !list.orders.length) { showMsg(box, "warn", `${fileName} has no orders.`); return null; }
  const at = listTime(fileName) || stamp(modified ? new Date(modified) : new Date());
  const c = compareOrderList(list, state.history, state.shipped, at);
  let noted = 0;
  for (const o of list.orders) {
    const r = own(state.history, o.id);
    if (!r || !o.kind || (r.tcg && String(r.tcg.at || "") > at)) continue; // a newer list already said
    r.tcg = { status: o.kind, text: o.status, at };
    noted++;
  }
  if (noted) saveHistory();
  const day = (s) => String(s || "").slice(5, 10);
  const list12 = (items, text) => (items.length ? el("ul", { class: "plain" }, items.slice(0, 12).map((x) => el("li", { text: text(x) })),
    items.length > 12 ? el("li", { text: `…and ${items.length - 12} more.` }) : null) : null);
  const n = (items, one, many) => plural(items.length, one, many);
  const issues = c.forgotten.length + c.missed.length + c.canceled.length;
  const lines = [
    c.forgotten.length ? `${n(c.forgotten, "order you shipped is", "orders you shipped are")} still “Ready to Ship” on TCGplayer:` : null,
    list12(c.forgotten, (x) => `${x.id} (${x.name}): shipped ${day(x.shippedAt) || "here"}, ${x.sentAt ? `in the import file of ${x.sentAt}: was it uploaded?` : "not in an import file yet"}`),
    c.forgotten.length ? "They go in the next import file: make it in step 4 and upload it in the Seller Portal (Orders → Import Shipping Info)." : null,
    c.missed.length ? `${n(c.missed, "order is", "orders are")} “Ready to Ship” on TCGplayer and not shipped in Ship Desk:` : null,
    list12(c.missed, (x) => `${x.id} (${x.name}): ${x.label ? `labels made ${day(x.label)}` : "no labels made here"}`
      + (x.mailer ? `; a mailer to ${x.mailer.name} was scanned: if it's this order, type ${x.id} on it in History` : "")),
    c.canceled.length ? `Canceled on TCGplayer, don't ship ${c.canceled.length === 1 ? "it" : "them"}:` : null,
    list12(c.canceled, (x) => `${x.id} (${x.name})`),
    c.tcgShipped.length ? `${n(c.tcgShipped, "shipped order", "shipped orders")} TCGplayer already shows as shipped: left out of the import file.` : null,
    `Checked ${plural(list.orders.length, "order")} from TCGplayer's list of ${at}.`,
  ];
  showMsg(box, issues ? "warn" : "ok", issues ? `TCGplayer's order list: ${plural(issues, "order")} to look at.` : "TCGplayer's order list matches Ship Desk.", lines);
  renderAll();
  jumpTo("#load-msg");
  return c;
}

// ---------- packing slips ----------

async function loadSlipFile(file) {
  const box = $("#slip-msg");
  if (!file || !state.orders.length) {
    showMsg(box, "warn", "Add your orders first.", ["Drop the shipping CSV in step 1, then add the packing-slip PDF."]);
    showMsg($("#load-msg"), "warn", "That's the packing-slip PDF. Add your orders CSV first, then the slips.");
    return;
  }
  showMsg(box, "info", `Reading ${file.name}…`);
  try {
    const buf = await file.arrayBuffer();
    const res = await readSlipPdf(buf, state.orders.map((o) => o.id), { imb: !!planSettings().trackedEnvelopes });
    attachSlips(state.orders, res.byOrder || {});
    state.slips = { byOrder: res.byOrder || {}, unmatchedPages: res.unmatchedPages || [], fileName: file.name };
    fillBarcodes();
    replan(); // the slips go in the envelopes: their weight counts
    const matched = state.orders.filter((o) => state.slips.byOrder[o.id]).length;
    const lines = [];
    if (state.slips.unmatchedPages.length) lines.push(`${plural(state.slips.unmatchedPages.length, "page")} didn't mention any of your orders (page ${state.slips.unmatchedPages.join(", ")}).`);
    if (matched < state.orders.length) lines.push(`No slip found for: ${state.orders.filter((o) => !state.slips.byOrder[o.id]).map((o) => o.id).join(", ")}.`);
    const barcoded = state.orders.filter((o) => o.imb);
    // The label prints the slip's address with its barcode: say so when that isn't the ZIP in the orders file.
    const zip5 = (z) => String(z || "").replace(/\D/g, "").slice(0, 5);
    const offZip = barcoded.filter((o) => zip5(o.imb.routing) && zip5(o.zip) && zip5(o.imb.routing) !== zip5(o.zip));
    if (offZip.length) lines.push(`Check ${offZip.map((o) => `${o.id} (slip ${zip5(o.imb.routing)}, file ${zip5(o.zip)})`).join(", ")}: the ZIP in the slip's barcode isn't the ZIP in your orders file. The label prints the slip's address.`);
    if (barcoded.length) {
      lines.push(`${plural(barcoded.length, "slip has", "slips have")} TCGplayer's USPS tracking barcode: Ship Desk prints it with the address TCGplayer checked on ${barcoded.length === 1 ? "its label" : "their labels"} (every format but Avery). TCGplayer's protection is only sure with the slip in a #10 window envelope.`);
      if (!ENVELOPE_FORMATS.includes(state.output.format)) {
        const kind = state.output.envelopeFormat === "thermalEnvelope" ? "6 x 4, one per label" : state.output.envelopeFormat === "envelopeCut" ? "letter paper, cut out" : "2 per 4x6, cut apart";
        const b = el("button", { type: "button", id: "btn-env-labels", class: "btn primary small", text: `Print envelope labels (${kind})` });
        b.addEventListener("click", useEnvelopeLabels);
        lines.push(b);
      }
    }
    showMsg(box, matched ? (lines.length ? "warn" : "ok") : "error",
      matched ? `Found slips for ${matched} of ${plural(state.orders.length, "order")}.` : "None of the pages matched your orders.",
      matched ? lines : ["Check that the PDF is for the same orders as your CSV."]);
  } catch (e) {
    showMsg(box, "error", `${file.name} couldn't be read as a packing-slip PDF.`, [e && e.message ? `Details: ${e.message}` : null]);
  }
  renderAll();
}

// "+ Add TCGplayer packing slips" lists the PDFs in the Packing slips folder on the page (serve.py /api/slip-files),
// so it always starts there, whatever folder the Windows file box last showed (the user's wish 2026-11-27). The
// browser's own file box stays one click away for a PDF kept somewhere else.
const slipWhen = (ms) => { const d = new Date(ms); return `${today(d)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export async function openSlipPicker() {
  if (!state.orders.length) { loadSlipFile(null); return; } // says "Add your orders first"
  let res = null;
  try {
    const r = await shipdeskFetch("api/slip-files");
    res = r.ok ? await r.json() : null;
  } catch { res = null; }
  // No Ship Desk server behind the page (opened some other way): the browser's own file box.
  if (!res || !res.ok) { $("#slip-input").click(); return; }
  const files = res.files || [];
  const pickElsewhere = el("button", { type: "button", class: "btn ghost", "data-slip": "browse", text: "Pick a file somewhere else…" });
  const openFolder = el("button", { type: "button", class: "btn ghost", "data-slip": "folder", text: "Open the folder" });
  const msg = el("div", { id: "slips-pick-msg", class: "msg", role: "status", hidden: true });
  const intro = el("p", { class: "muted dlg-intro" }, "The PDFs in your Packing slips folder, newest first. Slips older than two weeks are in its Archive folder. ",
    el("code", { text: res.folder || "" }));
  let body;
  if (files.length) {
    const loaded = state.slips && state.slips.fileName;
    const list = el("ul", { class: "slip-list" }, files.map((f, i) => el("li", {},
      el("label", { class: "slip-row" },
        el("input", { type: "radio", name: "slip-pick", value: f.name, checked: i === 0 }),
        el("span", {}, el("b", { text: f.name }),
          el("small", { text: `${slipWhen(f.modified)} · ${kb(f.size)}${f.name === loaded ? " · loaded now" : ""}` }))))));
    body = [intro, list, el("div", { class: "slip-actions" },
      el("button", { type: "button", class: "btn primary", "data-slip": "load", text: "Load this slip" }), pickElsewhere, openFolder), msg];
  } else {
    body = [intro, el("p", { class: "msg warn", text: "No TCGplayer packing slips in this folder from the last two weeks. Save the PDF from TCGplayer's Packing Slip button into it, or pick it from where it is." }),
      el("div", { class: "slip-actions" }, pickElsewhere, openFolder), msg];
  }
  $("#slips-body").replaceChildren(...body);
  const dlg = $("#slips-dialog");
  if (!dlg.open) dlg.showModal();
  const first = dlg.querySelector('input[name="slip-pick"]:checked') || pickElsewhere;
  first.focus();
}

export async function loadSlipFromFolder(name) {
  const msg = $("#slips-pick-msg");
  try {
    const r = await shipdeskFetch(`api/slip-file?name=${encodeURIComponent(name)}`);
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `The server said ${r.status}.`);
    const blob = await r.blob();
    $("#slips-dialog").close();
    await loadSlipFile(new File([blob], name, { type: "application/pdf" }));
  } catch (e) {
    showMsg(msg, "error", `${name} couldn't be opened.`, [e && e.message ? e.message : null]);
  }
}

function bindSlipPicker() {
  const dlg = $("#slips-dialog");
  const pick = () => { const r = dlg.querySelector('input[name="slip-pick"]:checked'); if (r) loadSlipFromFolder(r.value); };
  dlg.addEventListener("click", (e) => {
    if (e.target === dlg || e.target.closest("[data-close]")) { dlg.close(); return; }
    const b = e.target.closest("button[data-slip]");
    if (!b) return;
    if (b.dataset.slip === "load") pick();
    else if (b.dataset.slip === "browse") { dlg.close(); $("#slip-input").click(); }
    else if (b.dataset.slip === "folder") openSavedFolder("slips");
  });
  dlg.addEventListener("dblclick", (e) => { if (e.target.closest(".slip-row")) pick(); });
  dlg.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.name === "slip-pick") { e.preventDefault(); pick(); } });
}

/** The user's own slip pages for these orders, in the same order as the labels. */
function slipPagesFor(orders) {
  if (!state.slips) return [];
  const pages = [];
  for (const o of orders) {
    const s = state.slips.byOrder[o.id];
    for (const img of (s && s.pageImages) || []) pages.push({ orderId: o.id, pageImage: img });
  }
  return pages;
}

// ---------- PDF ----------

const currentFormat = () => formatList.find((f) => f.id === state.output.format) || formatList[0] || {};

/** The options passed to renderPdf for these orders. */
export function pdfOptions(orders = printOrders()) {
  const useOwnSlips = !!(state.output.slipsInLabelOrder && state.slips);
  const pages = useOwnSlips ? slipPagesFor(orders) : [];
  return {
    format: state.output.format,
    source: state.source,
    slips: !!state.output.slips || pages.length > 0, // "Slips in label order" prints them even with slips off
    returnAddress: returnAddress(),
    boldReturn: !!state.output.boldReturn,
    noDivider: !!state.output.noDivider,
    design: { ...state.design, darkness: Number(state.design.darkness) || 0, note: (state.design.note || "").slice(0, 60) },
    slipPages: pages.length ? pages : null,
    plan: Object.fromEntries(orders.map((o) => [o.id, o.plan])),
  };
}

/** Build the labels PDF for the ticked orders (what "Download PDF" saves). Returns the jsPDF doc. */
export function buildPdf(orders = printOrders()) {
  if (!orders.length) throw new Error("Tick at least one order in step 2 to print.");
  return renderPdf(orders, pdfOptions(orders));
}

export function downloadPdf() {
  const box = $("#print-msg");
  const orders = printOrders();
  if (!orders.length) {
    showMsg(box, "warn", state.orders.length ? "No orders are ticked." : "Add your orders first.",
      [state.orders.length ? "Tick the orders you want to print in step 2." : "Drop your TCGplayer CSV in step 1, or try the sample."]);
    return null;
  }
  let doc;
  try { doc = buildPdf(orders); } catch (e) {
    showMsg(box, "error", "The PDF couldn't be made.", [e && e.message ? `Details: ${e.message}` : null]);
    return null;
  }
  const name = fileName(["Label", "Labels"], "pdf", orders);
  state.lastSave = savePdf(doc, name, "labels").then((res) => {
    showMsg(box, "ok", `Saved ${res.name} with ${plural(orders.length, "order")}.`,
      [...savedLines(res), "Open it and print at 100% scale (Actual size).", "These orders are now in your History."]);
    return res;
  });
  state.lastPrinted = orders.map((o) => o.id);
  keepBatch();
  state.done[3] = true;
  recordPrinted(state.history, orders, { source: state.source, format: state.output.format });
  saveHistory();
  renderSteps();
  renderTable(); // "Labels made <date>" in the Shipped column
  renderShip();  // the Today line
  renderHistory();
  return doc;
}

function downloadSlipsOnly() {
  const box = $("#print-msg");
  const orders = printOrders();
  const pages = slipPagesFor(orders);
  if (!pages.length) { showMsg(box, "warn", "No packing slips to print for the ticked orders."); return null; }
  const f = currentFormat();
  let doc;
  try { doc = slipsInLabelOrderPdf(orders, pages, f.slipSize || f.pageSize); } catch (e) {
    showMsg(box, "error", "The slips PDF couldn't be made.", [e && e.message ? `Details: ${e.message}` : null]);
    return null;
  }
  const name = fileName(["Packing slip", "Packing slips"], "pdf", orders);
  state.lastSave = savePdf(doc, name, "slips").then((res) => {
    showMsg(box, "ok", `Saved ${res.name}: ${plural(pages.length, "slip page")} in label order.`, savedLines(res));
    return res;
  });
  return doc;
}

// ---------- tracking / shipped ----------

// ---------- Several Ship Desk windows ----------
// Each window keeps History and the shipped list in memory and used to write its whole copy back: a window left
// open for days then wiped out the orders made in another one (2026-12-23: three orders gone from History after
// labels were made in an older window). Now a window takes what other windows saved, right when they save (the
// browser's "storage" event) and again just before it writes. seenStore = each record as this window last read or
// wrote it, so what changed elsewhere (added, changed, removed) can be told from what changed here.
const seenStore = {};
function noteStore(key, obj) {
  seenStore[key] = Object.fromEntries(Object.entries(obj || {}).map(([k, v]) => [k, JSON.stringify(v)]));
}
/** Bring another window's saved changes for `key` into `mine`. join(mine, theirs) settles a record both changed. */
function takeOtherWindows(key, mine, join) {
  const theirs = loadStored(key, null);
  if (!theirs || typeof theirs !== "object" || Array.isArray(theirs)) return false;
  const base = seenStore[key] || {};
  let changed = false;
  for (const [k, v] of Object.entries(theirs)) {
    if (!safeKey(k) || !v || typeof v !== "object") continue;
    const t = JSON.stringify(v);
    if (base[k] === t) continue; // not touched elsewhere
    const m = own(mine, k);
    const mt = m === undefined ? undefined : JSON.stringify(m);
    if (mt === t) continue;
    mine[k] = m === undefined || mt === base[k] ? v : join(m, v);
    changed = true;
  }
  for (const k of Object.keys(base)) {
    // Removed elsewhere, and not changed here since: removed here too.
    if (!Object.prototype.hasOwnProperty.call(theirs, k) && own(mine, k) !== undefined && JSON.stringify(mine[k]) === base[k]) { delete mine[k]; changed = true; }
  }
  return changed;
}
const takeShipped = () => takeOtherWindows(KEYS.shipped, state.shipped, (m, v) => ({ ...v, ...m }));
const takeHistory = () => takeOtherWindows(KEYS.history, state.history, (m, v) => mergeRecords(v, m));

function saveShipped() { takeShipped(); save(KEYS.shipped, state.shipped); noteStore(KEYS.shipped, state.shipped); }
function saveHistory() { takeHistory(); save(KEYS.history, state.history); noteStore(KEYS.history, state.history); scheduleHistoryCopy(); }

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEYS.history && e.key !== KEYS.shipped) return;
    const a = takeShipped(), b = takeHistory();
    if (!a && !b) return;
    // What this window shows is now what the browser holds (plus anything of its own it hasn't written yet).
    noteStore(KEYS.shipped, loadStored(KEYS.shipped, {}));
    noteStore(KEYS.history, loadStored(KEYS.history, {}));
    try { renderAll(); } catch { /* the page is still starting */ }
  });
}

// ---------- History's copy on this PC (Saved\History\ship-desk-history.json) ----------
// The browser holds History; Ship Desk keeps a copy so clearing the browser (or another browser) doesn't lose it.
// A browser only writes the copy once it is "linked" (KEYS.historyCopy): a browser that lost its History is
// offered the copy instead of overwriting it. Clearing the browser's storage clears that mark too.

let historyCopyTimer = 0;
function scheduleHistoryCopy() {
  clearTimeout(historyCopyTimer);
  historyCopyTimer = setTimeout(copyHistory, 800);
}

/** Write this browser's History to Saved\History (only when this browser is the linked one). */
export async function copyHistory() {
  clearTimeout(historyCopyTimer);
  if (load(KEYS.historyCopy, "") !== "on") return false;
  try {
    const r = await shipdeskFetch("api/history-copy", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ history: state.history }) });
    if (!r.ok) return false;
    state.historySavedAt = (await r.json()).savedAt || "";
    if (!$("#history-view").hidden) renderHistory();
    return true;
  } catch {
    return false; // Ship Desk is off: copied with the next change
  }
}

const sameRecords = (a, b) => {
  const ka = Object.keys(a || {}), kb = Object.keys(b || {});
  if (ka.length !== kb.length) return false;
  const sig = (r) => JSON.stringify([r.id, r.name, r.lastPrintedAt, r.printCount, r.shipped, r.shippedAt, r.tracking]);
  return ka.every((k) => b[k] && sig(a[k]) === sig(b[k]));
};

/** At start: link this browser to the copy, or (when it differs and this browser isn't linked) offer it. */
let historyChoices = 0; // Restore / Keep pressed: a check that was still on its way mustn't ask again
export async function checkHistoryCopy() {
  let copy;
  const asked = historyChoices;
  try {
    const r = await shipdeskFetch("api/history-copy");
    if (!r.ok) return null;
    copy = await r.json();
  } catch {
    return null;
  }
  if (asked !== historyChoices) return "linked"; // answered while this was reading the copy
  state.historyCopy = null;
  state.historySavedAt = copy.savedAt || "";
  const linked = load(KEYS.historyCopy, "") === "on";
  // A linked browser normally just writes its History over the copy. Not when the copy has orders this browser
  // doesn't know: then this browser lost something (its storage was full, or partly cleared), so it asks first.
  const lacks = Object.keys(copy.history || {}).some((k) => !own(state.history, k));
  // ... or has shipped marks or tracking numbers this browser's records don't (they were cleared here).
  const poorer = Object.entries(copy.history || {}).filter(([k, c]) => { const m = own(state.history, k); return m && c && ((c.tracking && !m.tracking) || (c.shipped && !m.shipped)); }).length;
  if ((linked && !lacks && !poorer) || !copy.count || sameRecords(state.history, copy.history)) {
    save(KEYS.historyCopy, "on");
    if (!sameRecords(state.history, copy.history)) await copyHistory();
  } else {
    state.historyCopy = { ...copy, poorer }; // this browser lost its History (or part of it), or is another browser: ask
  }
  renderHistory();
  return state.historyCopy ? "offer" : "linked";
}

/**
 * Saved records back into this browser: what this browser still knows wins, what it lost (an empty value) comes from
 * the saved record; orders only this browser has stay. Step 4's shipped list follows.
 */
function takeSavedHistory(saved) {
  const mine = state.history;
  state.history = { ...saved };
  for (const [k, r] of Object.entries(mine)) state.history[k] = own(saved, k) ? mergeRecords(saved[k], r) : r;
  for (const r of Object.values(state.history)) {
    if (!(r.source === "csv" && r.id && r.shipped)) continue;
    const st = own(state.shipped, r.id);
    if (!st) state.shipped[r.id] = { tracking: r.tracking || "", carrier: r.carrier || "", shipped: true, at: String(r.shippedAt || "").slice(0, 10) };
    else if (!st.tracking && r.tracking) Object.assign(st, { tracking: r.tracking, carrier: r.carrier || "", shipped: true });
  }
}

// ---------- History backups on this PC (Saved\History\Backups): look at them, bring one back ----------
export async function loadHistoryBackups() {
  const box = $("#history-backups");
  let list = null;
  try {
    const r = await shipdeskFetch("api/history-backups");
    list = r.ok ? (await r.json()).backups : null;
  } catch { list = null; }
  box.hidden = false;
  if (!list) { box.replaceChildren(el("p", { class: "muted", text: "Ship Desk isn't running (or needs a restart to show its backups): turn it off and on at the top of the page, then try again." })); return null; }
  if (!list.length) { box.replaceChildren(el("p", { class: "muted", text: "No History backups on this PC yet." })); return list; }
  const now = Object.values(state.history);
  box.replaceChildren(
    el("p", { class: "muted", text: `Now: ${plural(now.length, "order")}, ${now.filter((r) => r.shipped).length} shipped, ${now.filter((r) => r.tracking).length} with tracking. Bringing a backup back fills in what this History lost; orders and changes made since stay.` }),
    el("ul", { class: "plain backups" }, list.map((b) => el("li", {},
      el("button", { type: "button", class: "btn secondary small", "data-backup": b.name, text: "Bring this one back" }),
      el("span", { text: ` ${b.savedAt || b.name}: ${plural(b.count, "order")}, ${b.shipped} shipped, ${b.tracking} with tracking` }),
      b.named ? el("span", { class: "muted", text: ` (${b.name.replace(/^history-[\d-]+ [\d-]+ /, "").replace(/\.json$/, "")})` }) : null))));
  return list;
}

export async function restoreHistoryBackup(name) {
  let d = null;
  try {
    const r = await shipdeskFetch("api/history-backup?name=" + encodeURIComponent(name));
    d = r.ok ? await r.json() : null;
  } catch { d = null; }
  if (!d || !d.history) { showMsg($("#history-msg"), "error", "That backup couldn't be read."); return 0; }
  historyChoices++;
  const before = Object.values(state.history).filter((r) => r.tracking).length;
  takeSavedHistory(d.history);
  state.historyCopy = null;
  save(KEYS.historyCopy, "on");
  saveShipped();
  saveHistory();
  await copyHistory();
  renderAll();
  $("#history-backups").hidden = true;
  const got = Object.values(state.history);
  showMsg($("#history-msg"), "ok", `History brought back from the backup of ${d.savedAt || name}: ${plural(got.length, "order")}, ${got.filter((r) => r.shipped).length} shipped, ${got.filter((r) => r.tracking).length} with tracking (${before} before).`);
  return got.length;
}

/** The saved copy's records back into this browser (records this browser has win), plus step 4's shipped list. */
export async function restoreHistoryCopy() {
  const copy = state.historyCopy;
  if (!copy || !copy.history) return 0;
  historyChoices++;
  takeSavedHistory(copy.history);
  state.historyCopy = null;
  save(KEYS.historyCopy, "on");
  saveShipped();
  saveHistory();
  await copyHistory();
  renderAll();
  showMsg($("#history-msg"), "ok", `History restored: ${plural(Object.keys(state.history).length, "order")}.`);
  toast(`History restored: ${plural(Object.keys(state.history).length, "order")}.`);
  return Object.keys(state.history).length;
}

/** Keep this browser's History and make it the copy from now on (the earlier copy stays in Saved\History\Backups). */
export async function keepThisHistory() {
  historyChoices++;
  state.historyCopy = null;
  save(KEYS.historyCopy, "on");
  renderHistory();
  await copyHistory();
  toast("This browser's History is the saved copy now.");
}

function renderHistoryCopy() {
  const box = $("#history-copy");
  const c = state.historyCopy;
  box.hidden = !c;
  // Said on the Ship page too: until the choice is made, orders shipped earlier look not shipped there.
  $("#history-offer").hidden = !c;
  if (!c) return;
  $("#history-offer-text").textContent = `Ship Desk has a saved copy of your History (${plural(c.count, "order")}, saved ${c.savedAt || "earlier"}) and this browser's is different. Until you choose, orders you shipped before may show as not shipped here.`;
  $("#history-copy-text").textContent = `Ship Desk has a saved copy of your History: ${plural(c.count, "order")}, last saved ${c.savedAt || "earlier"}. `
    + (c.poorer ? `It has shipped marks or tracking numbers for ${plural(c.poorer, "order")} that this browser's History lost. Restore the saved copy?`
      : "This browser's History is different (it may have been cleared). Restore the saved copy?");
}

// Copy an order's shipped state (from this batch) into the history.
function noteShipped(id) {
  const o = state.orders.find((x) => x.id === id);
  if (!o) return;
  recordShipped(state.history, o, state.shipped[id] || null, { source: state.source });
  saveHistory();
}

// A new shipped entry for an order, keeping the note of what was already sent to TCGplayer (entry.sent).
const withSent = (id, entry) => (state.shipped[id] && state.shipped[id].sent ? { ...entry, sent: state.shipped[id].sent } : entry);

/**
 * The USPS barcode number (20 digits + the buyer's ZIP, history.js barcodeNumber) TCGplayer put on an order's tracked slip (and Ship Desk on its envelope label):
 * from the loaded slip PDF, else from History (kept when the labels were made). "" when there is none. An order
 * marked shipped with no tracking gets this as its tracking number (the user's wish 2026-11-26), so it can be
 * looked up here instead of on TCGplayer. The import file still says "Shipped" for it (tracking.js).
 */
/**
 * A slip PDF was loaded: History keeps each order's barcode number, and orders already marked shipped with no
 * tracking (scanned at the post office before Ship Desk kept the number) get it now.
 */
function fillBarcodes() {
  if (state.source !== "csv") return;
  let changed = false;
  for (const o of state.orders) {
    const bc = barcodeNumber(o.imb);
    if (!bc) continue;
    const r = own(state.history, o.id);
    if (r) {
      r.barcode = bc;
      if (r.shipped && !r.tracking) Object.assign(r, { tracking: bc, carrier: "USPS" });
      changed = true;
    }
    const st = own(state.shipped, o.id);
    if (st && st.shipped && !st.tracking) { Object.assign(st, { tracking: bc, carrier: "USPS" }); changed = true; }
  }
  if (changed) { saveHistory(); saveShipped(); }
}

// ---------- envelope barcode numbers from the slips already in the Packing slips folder ----------
// History only keeps an order's barcode number when its slip was loaded while Ship Desk already did that (labels made
// before 2026-11-26 have none), so a post office photo marked such envelopes shipped without tracking (2026-11-28: 17
// of them). The slips are still in Saved\Packing slips (or its Archive): read them and fill the numbers in.
const slipBarcodes = new Map(); // "<file name>|<modified>" -> { orderId: barcode number } (read once per visit)

/** History's TCGplayer orders with no barcode number and no tracking, active in the last 60 days. */
function needBarcode() {
  const since = stamp(new Date(Date.now() - 60 * 864e5));
  return Object.values(state.history).filter((r) => r && r.source === "csv" && r.id && !r.barcode && !r.tracking
    && [r.lastPrintedAt, r.shippedAt].some((d) => String(d || "") >= since));
}

/**
 * Look the missing barcode numbers up in the slip PDFs of the Packing slips folder. Shipped orders without tracking
 * get the number as their tracking number. Returns how many orders got one (0 when Ship Desk is off or nothing fits).
 */
export async function fillBarcodesFromFolder({ say = false } = {}) {
  let want = needBarcode();
  if (!want.length) { if (say) showMsg($("#history-msg"), "info", "Every envelope order in History already has its barcode number or a tracking number."); return 0; }
  let files;
  try {
    const r = await shipdeskFetch("api/slip-files?all=1");
    files = r.ok ? (await r.json()).files || [] : [];
  } catch { files = []; }
  let filled = 0, tracked = 0;
  for (const f of files) {
    want = needBarcode();
    if (!want.length) break;
    const key = `${f.name}|${f.modified}`;
    if (!slipBarcodes.has(key)) {
      const found = {};
      try {
        const r = await shipdeskFetch(`api/slip-file?name=${encodeURIComponent(f.name)}`);
        if (r.ok) {
          const res = await readSlipPdf(await r.arrayBuffer(), []);
          for (const [id, entry] of Object.entries(res.byOrder || {})) { const bc = barcodeNumber(entry && entry.imb); if (bc) found[id] = bc; }
        }
      } catch { /* a PDF that can't be read has no numbers */ }
      slipBarcodes.set(key, found);
    }
    const found = slipBarcodes.get(key);
    for (const r of want) {
      const bc = own(found, r.id);
      if (!bc || trackingElsewhere(bc, r.key)) continue;
      r.barcode = bc;
      filled++;
      if (r.shipped) {
        Object.assign(r, { tracking: bc, carrier: "USPS" });
        const st = own(state.shipped, r.id);
        if (st && st.shipped && !st.tracking) Object.assign(st, { tracking: bc, carrier: "USPS" });
        tracked++;
      }
    }
  }
  if (filled) { saveHistory(); saveShipped(); renderAll(); }
  const left = needBarcode().length;
  if (filled || say) {
    showMsg($("#history-msg"), filled ? "ok" : "info",
      filled ? `Found the envelope barcode number for ${plural(filled, "order")} in your packing slips${tracked ? ` (${tracked} shipped: it is their tracking number now)` : ""}.`
        : "No barcode numbers found in your packing slips for the orders that lack one.",
      left ? [`${plural(left, "order")} still without: their slips aren't in the Packing slips folder, or have no USPS barcode (plain stamped envelopes).`] : []);
    if (filled) toast(`Envelope tracking added to ${plural(filled, "order")} from your packing slips.`);
  }
  return filled;
}

function barcodeOf(id) {
  const o = state.orders.find((x) => x.id === id);
  if (barcodeNumber(o && o.imb)) return barcodeNumber(o.imb);
  return recordBarcode(own(state.history, id));
}

/**
 * A History record's barcode number: the one kept from its slip, else (labels made before 2026-11-26 kept it) a
 * tracking number typed in by hand that is shaped like one (20 digits, the 2nd 0-4, + a 5, 9 or 11 digit ZIP or
 * none) on an order printed as an envelope label. Real USPS package numbers on such orders (a Pirate Ship label bought
 * later) are 22 digits.
 */
function recordBarcode(r) {
  if (!r) return "";
  if (r.barcode) return String(r.barcode);
  const t = String(r.tracking || "").replace(/\s/g, "");
  return ENVELOPE_FORMATS.includes(r.format) && /^\d[0-4]\d{18}(\d{5}|\d{9}|\d{11})?$/.test(t) ? t : "";
}

// One label goes on one order. On 2026-11-27 a mailer's tracking number reached two orders (the phone gave it to the
// wrong one): every way a tracking number comes in now checks whether another order already has it.
const trackingKey = (t) => String(t || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();

/** Another order (History or step 4) that already has this tracking number: { key, id, name }, else null. */
export function trackingElsewhere(tracking, key) {
  const t = trackingKey(tracking);
  if (t.length < 10) return null;
  for (const [k, r] of Object.entries(state.history)) {
    if (k !== key && r && trackingKey(r.tracking) === t) return { key: k, id: r.id || "", name: r.name || "" };
  }
  for (const [id, x] of Object.entries(state.shipped)) {
    if (id !== key && x && trackingKey(x.tracking) === t) {
      const o = state.orders.find((y) => y.id === id) || own(state.history, id) || {};
      return { key: id, id, name: o.name || "" };
    }
  }
  return null;
}

const whose = (x) => [x.name, x.id ? `order ${x.id}` : ""].filter(Boolean).join(", ");
const alsoOn = (tracking, x) => `Tracking ${tracking} is also on ${whose(x)}. One label goes on one order: clear it on the wrong one (untick Shipped there if it wasn't shipped).`;

function setTracking(id, tracking) {
  const t = String(tracking || "").trim();
  if (t) state.shipped[id] = withSent(id, { tracking: t, carrier: detectCarrier(t) || "USPS", shipped: true, at: today() });
  else if (state.shipped[id]) state.shipped[id] = { ...state.shipped[id], tracking: "", carrier: "" };
  saveShipped();
  noteShipped(id);
}

function setShipped(id, on) {
  const cur = state.shipped[id];
  if (on) {
    state.shipped[id] = { tracking: "", carrier: "", ...cur, shipped: true, at: today() };
    const bc = !(cur && cur.shipped) && !state.shipped[id].tracking && barcodeOf(id);
    if (bc) Object.assign(state.shipped[id], { tracking: bc, carrier: "USPS" });
  }
  else delete state.shipped[id];
  saveShipped();
  noteShipped(id);
}

/** Orders in label order: as last printed, else the ticked ones, else all. */
function labelOrder() {
  const byId = new Map(state.orders.map((o) => [o.id, o]));
  const printed = state.lastPrinted.map((id) => byId.get(id)).filter(Boolean);
  if (printed.length) return printed;
  const ticked = printOrders();
  return ticked.length ? ticked : state.orders;
}

/** Match pasted tracking numbers to orders and remember them. */
export function matchPasted(text) {
  const box = $("#match-msg");
  if (!String(text || "").trim()) { showMsg(box, "warn", "Paste some tracking numbers first."); return null; }
  // Numbers without an order # go to the orders that need a tracked label and have none yet, in label order.
  const had = (o) => String((state.shipped[o.id] || {}).tracking || o.tracking || "").replace(/[\s-]/g, "").toUpperCase();
  const res = matchTracking(String(text), labelOrder(), { skip: (o) => !!had(o), prefer: (o) => !!(o.plan && o.plan.tracked) });
  const byId = new Map(state.orders.map((o) => [o.id, o]));
  const replaced = res.matches.filter((m) => byId.has(m.orderId) && had(byId.get(m.orderId)) && had(byId.get(m.orderId)) !== m.tracking)
    .map((m) => `Order ${m.orderId} had tracking …${had(byId.get(m.orderId)).slice(-6)}: it now has …${m.tracking.slice(-6)}.`);
  for (const m of res.matches) {
    state.shipped[m.orderId] = withSent(m.orderId, { tracking: m.tracking, carrier: m.carrier || detectCarrier(m.tracking) || "USPS", shipped: true, at: today() });
  }
  saveShipped();
  for (const m of res.matches) noteShipped(m.orderId);
  const lines = [...(res.warnings || []), ...replaced];
  if (res.matches.length) {
    lines.push(el("div", { class: "small" }, "Went to: ", res.matches.slice(0, 40).flatMap((m, i) => [i ? ", " : "", el("span", { text: `${m.orderId}${byId.has(m.orderId) ? " " + byId.get(m.orderId).name : ""} …${m.tracking.slice(-4)}` })]),
      res.matches.length > 40 ? ` and ${res.matches.length - 40} more` : ""));
  }
  for (const m of res.matches) { const other = trackingElsewhere(m.tracking, m.orderId); if (other) lines.push(alsoOn(m.tracking, other)); }
  if (res.unmatched && res.unmatched.length) lines.push(el("div", {}, "Not matched: ", res.unmatched.map((u) => el("code", { text: u }))));
  const worry = (res.warnings || []).length + replaced.length + (res.unmatched || []).length + res.matches.filter((m) => trackingElsewhere(m.tracking, m.orderId)).length;
  showMsg(box, res.matches.length ? (worry ? "warn" : "ok") : "error",
    res.matches.length ? `Matched ${plural(res.matches.length, "tracking number")}.` : "No tracking numbers matched your orders.", lines);
  renderAll();
  return res;
}

const fileOrders = () => (state.source === "csv" ? state.orders : []);

/**
 * The TCGplayer import file for this batch: { csv, count, missingRequired, included, already }. Orders already
 * sent in an earlier import file (with the same tracking number or "Shipped") are left out, unless "Put them in
 * again" is ticked.
 */
export function importFile({ skipSent = !state.importAgain } = {}) {
  const c = importCandidates();
  const r = importFileCsv(c.orders, c.shipped, { skipSent });
  const went = new Set(r.included.map((i) => i.id));
  return { ...r, shipped: c.shipped, extra: c.extra.filter((o) => went.has(o.id)), waiting: c.extra, old: c.old };
}

// ---------- every shipped order goes in, loaded or not ----------
// The import file used to hold only the loaded file's orders, so orders shipped later (a post office photo, a mailer
// scan) whose file was no longer loaded were left out (2026-10-26). Now it also takes every order History has as
// shipped and not sent yet: with its TCGplayer row from an earlier file (kept ROW_DAYS by keepRows) or, without one, a
// row built from History (order #, buyer, place, tracking; no street). Orders shipped before this browser's first
// import file with Ship Desk (History's earliest sentAt) were handled another way and stay out.
const ROW_DAYS = 14;

function keptRows() {
  const rows = load(KEYS.rows, {});
  return rows && typeof rows === "object" && !Array.isArray(rows) ? rows : {};
}

/** Remember the TCGplayer rows of a loaded file (by order #), forgetting rows older than ROW_DAYS. */
function keepRows(orders) {
  const rows = keptRows(), now = new Date().toISOString(), cutoff = Date.now() - ROW_DAYS * 864e5;
  for (const [id, v] of Object.entries(rows)) if (!v || !(Date.parse(v.at) > cutoff)) delete rows[id];
  for (const o of orders) if (o.row && safeKey(o.id)) rows[o.id] = { row: o.row, at: now };
  save(KEYS.rows, rows);
}

/** A TCGplayer-shaped row from a History record (what Ship Desk knows without the file). */
function rowFromHistory(r) {
  const { firstName, lastName } = splitName(r.name);
  const row = Object.fromEntries(TCG_HEADERS.map((h) => [h, ""]));
  Object.assign(row, { "Order #": r.id, FirstName: firstName, LastName: lastName, City: r.city || "", State: r.state || "",
    PostalCode: r.zip || "", "Order Date": r.orderDate || "", "Item Count": r.items ? String(r.items) : "",
    "Value Of Products": r.value ? Number(r.value).toFixed(2) : "" });
  return row;
}

/** Shipped TCGplayer orders from History that aren't in the loaded file, as orders the import file can take. */
function historyOnlyOrders() {
  const loaded = new Set(fileOrders().map((o) => o.id));
  const recs = Object.values(state.history).filter((r) => r && typeof r === "object" && r.source === "csv" && safeKey(r.id));
  const firstSent = firstSentAt(state.history);
  const since = stamp(new Date(Date.now() - ROW_DAYS * 864e5));
  const rows = keptRows();
  const out = [], old = [];
  for (const r of recs) {
    const when = String(r.shippedAt || "");
    if (loaded.has(r.id) || !r.shipped) continue;
    // TCGplayer's Order List decides when there is one: shipped there = done; still Ready to Ship = goes in, however old.
    const says = tcgSays(r);
    if (says === "shipped" || says === "canceled" || (says !== "open" && firstSent && when < firstSent)) continue;
    if (says !== "open" && when < since && !state.importOld) {
      // Shipped more than ROW_DAYS ago and never in an import file: left out, but said so in step 4 (it used to
      // drop out without a word while History still listed it as not sent).
      if (!r.sentAt && !(own(state.shipped, r.id) || {}).sent) old.push(r.id);
      continue;
    }
    const kept = own(rows, r.id);
    out.push({ id: r.id, name: r.name, value: r.value, barcode: recordBarcode(r), fromHistory: !kept, row: kept ? kept.row : rowFromHistory(r) });
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  out.old = old.sort();
  return out;
}

/** What the import file looks at: the loaded orders + History's shipped ones, and their shipped state. */
function importCandidates() {
  const extra = historyOnlyOrders();
  const orders = [...fileOrders().map((o) => ({ ...o, barcode: barcodeOf(o.id) })), ...extra];
  const shipped = { ...state.shipped };
  for (const o of orders) {
    const r = own(state.history, o.id);
    let entry = own(state.shipped, o.id);
    if (!entry && r && (r.shipped || r.tracking)) entry = { tracking: r.tracking || "", carrier: r.carrier || "", shipped: true };
    if (entry && !entry.sent && r && r.sentAt) entry = { ...entry, sent: { at: r.sentAt, what: entry.tracking || "Shipped" } };
    // What TCGplayer's Order List said since: shipped there = nothing to send; still Ready to Ship = send it again.
    const says = tcgSays(r);
    if (entry && says === "open" && entry.sent && String(entry.sent.at) < String(r.tcg.at)) entry = { ...entry, sent: undefined };
    if (entry && !entry.sent && says === "shipped") entry = { ...entry, sent: { at: r.tcg.at, what: "TCGplayer", tcg: true } };
    if (entry) shipped[o.id] = entry;
  }
  return { orders, extra, shipped, old: extra.old || [] };
}

export function downloadImportFile() {
  const box = $("#ship-msg");
  const r = importFile();
  if (state.source !== "csv" && !r.waiting.length) { showMsg(box, "warn", "The import file only works with orders from a TCGplayer CSV.", ["Pasted addresses aren't TCGplayer orders, so there's nothing to mark shipped there."]); return null; }
  if (!r.count) {
    showMsg(box, "warn", "Nothing to import yet.", [r.already.length
      ? `The ${plural(r.already.length, "shipped order")} ${r.already.length === 1 ? "was" : "were"} already in an earlier import file. Tick "Put them in again" to send ${r.already.length === 1 ? "it" : "them"} again.`
      : "Add a tracking number or tick Shipped for at least one order."]);
    return null;
  }
  const name = fileName(["TCGplayer import", "TCGplayer import"], "csv", [], r.count);
  // Remember what went in, so the next import file only has what's new (or changed).
  // ($49.99 or more with no tracking number: TCGplayer may refuse the row, so it isn't noted as sent and stays on
  // the list until it has a number or TCGplayer's order list shows it shipped.)
  const at = stamp(), unsure = new Set(r.missingRequired);
  for (const { id, what } of r.included) {
    if (unsure.has(id)) continue;
    state.shipped[id] = { ...(own(state.shipped, id) || r.shipped[id] || { tracking: "", carrier: "", shipped: true, at: today() }), sent: { at, what } };
    const rec = own(state.history, id);
    if (rec) rec.sentAt = at;
  }
  state.importAgain = false;
  state.importOld = false;
  saveShipped();
  saveHistory();
  state.lastSave = saveBlob(name, "import", new Blob([r.csv], { type: "text/csv" })).then((res) => {
    showMsg(box, r.missingRequired.length ? "warn" : "ok", `Saved ${res.name} with ${plural(r.count, "order")}.`,
      [...savedLines(res), r.missingRequired.length ? `${r.missingRequired.join(", ")}: $49.99 or more with no tracking number. TCGplayer may refuse ${r.missingRequired.length === 1 ? "it" : "them"}, so Ship Desk keeps ${r.missingRequired.length === 1 ? "it" : "them"} as not sent until ${r.missingRequired.length === 1 ? "it has" : "they have"} one.` : null,
        r.already.length ? `Left out ${plural(r.already.length, "order")} already in an earlier import file.` : null,
        r.extra.length ? `${plural(r.extra.length, "order")} in it ${r.extra.length === 1 ? "isn't" : "aren't"} in the loaded file (shipped since, from History): ${r.extra.map((o) => o.id).join(", ")}.` : null,
        r.extra.some((o) => o.fromHistory) ? "If TCGplayer refuses any of those, export them from TCGplayer (Orders → tick them → Export Shipping), drop that file here and make the import file again." : null,
        "Upload it in the Seller Portal: Orders → Import Shipping Info."]);
    return res;
  });
  state.done[4] = true;
  renderSteps();
  renderShip();
  return r;
}

export function pirateFile() {
  return pirateShipCsv(state.orders, Object.fromEntries(state.orders.map((o) => [o.id, o.plan])), state.shipped);
}

export function downloadPirateShip() {
  const box = $("#ship-msg");
  const csv = pirateFile();
  const rows = csv.trim().split(/\r?\n/).length - 1;
  if (rows < 1) { showMsg(box, "info", "No orders need a tracked label right now.", ["Pirate Ship is for orders of $20 or more, or with paid faster shipping, that don't have tracking yet."]); return null; }
  const name = fileName(["Pirate Ship", "Pirate Ship"], "csv", [], rows);
  state.lastSave = saveBlob(name, "pirate", new Blob([csv], { type: "text/csv" })).then((res) => {
    showMsg(box, "ok", `Saved ${res.name} with ${plural(rows, "order")}.`, [...savedLines(res), "In Pirate Ship choose Import → Spreadsheet and pick this file."]);
    return res;
  });
  return csv;
}

// ---------- rendering ----------

function chip(p) {
  if (!p) return "";
  return el("span", { class: `chip tag-${p.tag}`, text: p.label });
}

function shipStatus(o) {
  const s = state.shipped[o.id];
  if (s && s.tracking) return { kind: "done", text: `Shipped · ${s.carrier || "tracked"} …${s.tracking.replace(/\s/g, "").slice(-4)}`, title: s.tracking };
  if (s && s.shipped) return { kind: "done", text: "Shipped" };
  if (o.tracking) return { kind: "info", text: "Tracking in file", title: o.tracking };
  const made = labelsMade(o);
  if (made) return { kind: "todo", text: `Labels made ${made.slice(5)}, not shipped`, title: `Labels made ${made}` };
  return { kind: "todo", text: "Not shipped yet" };
}

function weightCell(o) {
  const p = o.plan || {};
  const w = el("span", { class: "w", text: oz(p.weightOz) });
  if (!p.letterOk) return [w, el("span", { class: "sub warn-text", text: p.note || "Too heavy for a letter" })];
  if (p.tracked) return [w, el("span", { class: "sub muted", text: "tracked label" })];
  return [w, el("span", { class: "sub", text: `${plural(p.stamps, "stamp")} · ${money(p.postage)}` })];
}

function rowFor(o) {
  const sel = state.selected.has(o.id);
  const st = shipStatus(o);
  const items = o.items && o.items.length
    ? el("span", { title: o.items.map((i) => `${i.qty} × ${i.name}`).join("\n"), text: String(o.itemCount) + " ✓" })
    : String(o.itemCount);
  return el("tr", { "data-id": o.id, class: sel ? "" : "off" },
    el("td", { class: "c-check" }, el("input", { type: "checkbox", checked: sel, "data-id": o.id, "aria-label": `Print order ${o.id} for ${o.name}` })),
    el("td", { class: "c-id" }, el("span", { class: "oid", text: o.id }), o.orderDate ? el("span", { class: "sub muted", text: o.orderDate }) : null),
    el("td", { class: "c-buyer" }, o.name,
      losesLetters(o.name, o.address1, o.address2, o.city) ? el("span", { class: "sub warn-text", text: "Has letters the label can't print (they come out as ?): write them in by hand" }) : null),
    el("td", { class: "c-dest" }, `${o.city}, ${o.state} ${o.zip}`,
      isAbroad(o.country) ? el("span", { class: "sub warn-text", text: `Outside the US (${o.country}): US stamps and the plan here don't cover it` }) : null),
    el("td", { class: "c-items num", "data-label": "Items" }, items),
    el("td", { class: "c-value num", "data-label": "Value" }, money(o.value)),
    el("td", { class: "c-plan" }, chip(o.plan)),
    el("td", { class: "c-weight" }, weightCell(o)),
    el("td", { class: "c-status" }, el("span", { class: `status ${st.kind}`, title: st.title || null, text: st.text })));
}

function renderTable() {
  const has = state.orders.length > 0;
  $("#plan-empty").hidden = has;
  $("#plan-area").hidden = !has;
  if (!has) return;
  for (const b of $$("#filters button")) {
    const id = b.dataset.filter;
    b.setAttribute("aria-pressed", String(id === state.filter));
    b.querySelector(".count").textContent = filterOrders(state.orders, id, state.shipped).length;
  }
  const rows = visibleOrders();
  const tbody = $("#orders-table tbody");
  tbody.replaceChildren(...rows.map(rowFor));
  if (!rows.length) tbody.append(el("tr", { class: "none" }, el("td", { colspan: "9", text: "No orders match this filter." })));
  const n = rows.filter((o) => state.selected.has(o.id)).length;
  const all = $("#check-all");
  all.checked = rows.length > 0 && n === rows.length;
  all.indeterminate = n > 0 && n < rows.length;
  renderTotals(rows);
}

function renderTotals(rows) {
  const s = planSettings();
  const sum = summarize(rows, s);
  // Stamps to get ready: the envelopes ticked for this run that haven't shipped (not every row of a half-done batch).
  const env = summarize(rows.filter((o) => o.plan && isEnvelopeTag(o.plan.tag) && state.selected.has(o.id) && !isShippedNow(o)), s);
  const tagNames = { envelope: "envelope OK", "tracked-envelope": "tracked envelope", "tracking-recommended": "tracking recommended", "tracking-required": "tracking required", signature: "signature" };
  const parts = Object.entries(tagNames).filter(([t]) => sum.byTag[t]).map(([t, name]) => el("span", { class: `dot tag-${t}`, text: `${sum.byTag[t]} ${name}` }));
  const box = $("#totals");
  box.replaceChildren(
    el("strong", { text: plural(sum.count, "order") }), " · ", money(sum.totalValue), " in cards",
    parts.length ? el("span", { class: "tags" }, parts) : null,
    env.count ? el("span", { class: "stamps", text: `${plural(env.count, "ticked envelope needs", "ticked envelopes need")} about ${plural(env.totalStamps, "stamp")} (${money(env.totalPostage)})` }) : null);
}

function renderOutput() {
  const f = $("#output-form");
  f.elements.format.value = state.output.format;
  for (const k of ["slips", "boldReturn", "noDivider", "slipsInLabelOrder"]) f.elements[k].checked = !!state.output[k];
  for (const r of f.elements.saveTo) r.checked = r.value === (state.output.saveTo === "downloads" ? "downloads" : "folder");
  $("#btn-open-folder").hidden = state.output.saveTo === "downloads";
  $("#open-pdf").checked = state.output.openPdf !== false;
  $("#open-pdf-wrap").hidden = state.output.saveTo === "downloads";
  const slipOrder = $("#slip-order");
  slipOrder.disabled = !state.slips;
  $("#slip-order-wrap").classList.toggle("disabled", !state.slips);
  if (!state.slips) slipOrder.checked = false;
  $("#btn-slip-pdf").hidden = !state.slips;

  const orders = printOrders();
  const count = $("#print-count");
  $("#step-count").textContent = state.orders.length ? ` (${orders.length})` : "";
  $("#print-selected").textContent = `Print options for ${plural(orders.length, "order")} →`;
  $("#print-selected").hidden = !orders.length;
  $("#batch-summary").textContent = state.orders.length
    ? `${plural(state.orders.length, "order")} loaded · ${orders.length} selected for print · ${state.orders.filter(isShippedNow).length} shipped`
    : "Make labels and packing slips for your TCGplayer orders.";
  if (!state.orders.length) count.textContent = "Add orders in step 1 to print.";
  else if (!orders.length) count.textContent = "No orders ticked. Tick the ones to print in step 2.";
  else {
    const fmt = currentFormat();
    const own = state.output.slipsInLabelOrder && state.slips;
    const what = own ? "labels + your TCGplayer slips" : state.output.slips ? "labels + packing slips" : "labels only";
    count.replaceChildren(el("strong", { text: plural(orders.length, "order") }), ` ready: ${what}`, el("span", { class: "fmt-hint muted small", text: fmt.hint || "" }));
  }
  const warn = $("#print-warn");
  warn.hidden = hasReturnAddress();
  warn.replaceChildren("Labels will print without a return address. ", el("a", { href: "#return", text: "Fill it in" }));
  $("#btn-pdf").textContent = orders.length ? `Download PDF (${plural(orders.length, "order")})` : "Download PDF";
}

/** One line over step 4: what happened today and what is still open. */
function renderToday() {
  const t = today(), recs = Object.values(state.history).filter((r) => r && typeof r === "object");
  const shipped = recs.filter((r) => r.shipped && String(r.shippedAt || "").slice(0, 10) === t).length;
  const made = recs.filter((r) => !r.shipped && r.printCount > 0 && String(r.lastPrintedAt || "").slice(0, 10) === t);
  const first = firstSentAt(state.history);
  const unsent = recs.filter((r) => notSentYet(r, first)).length;
  const box = $("#today-line");
  box.hidden = !(shipped || made.length || unsent);
  if (box.hidden) return;
  box.replaceChildren(el("strong", { text: "Today: " }),
    `${shipped} shipped · `,
    made.length ? `${plural(made.length, "order")} with labels made, not shipped yet${made.length <= 6 ? " (" + made.map((r) => r.id || r.name).join(", ") + ")" : ""} · ` : "every label made today is shipped · ",
    unsent ? `${plural(unsent, "shipped order")} not sent to TCGplayer yet (make the import file below)` : "nothing waiting to go to TCGplayer");
}

function renderShip() {
  renderToday();
  const cand = importCandidates(), waiting = cand.extra;
  const has = state.orders.length > 0 || waiting.length > 0 || cand.old.length > 0;
  $("#ship-empty").hidden = has;
  $("#ship-area").hidden = !has;
  if (!has) return;
  const list = $("#ship-list");
  list.replaceChildren(...state.orders.map((o) => {
    const s = state.shipped[o.id] || {};
    const id = `trk-${o.id.replace(/[^\w-]/g, "_")}`;
    return el("li", { class: "ship-row", "data-id": o.id },
      el("div", { class: "who" }, el("span", { class: "oid", text: o.id }), el("span", { class: "muted", text: o.name }), chip(o.plan),
        tcgChip(own(state.history, o.id), own(cand.shipped, o.id))),
      el("label", { class: "sr", for: id, text: `Tracking number for order ${o.id}` }),
      el("input", { id, class: "trk-input", type: "text", value: s.tracking || "", placeholder: o.tracking || "Tracking #", "data-id": o.id, autocomplete: "off", spellcheck: "false" }),
      el("label", { class: "check ship-check" }, el("input", { type: "checkbox", "data-id": o.id, checked: !!(s.shipped || s.tracking), disabled: !!s.tracking,
        "aria-label": `Shipped: order ${o.id} for ${o.name}` }), " Shipped"));
  }));
  renderShipWarn();
  $("#btn-import").disabled = state.source !== "csv" && !waiting.length;
  $("#btn-import").title = $("#btn-import").disabled ? "Only for orders from a TCGplayer CSV" : "";
}

// Where an order stands with TCGplayer: in an import file, shown shipped on TCGplayer's Order List, or shipped here
// while that list still has it as Ready to Ship. r = its History record, s = its importCandidates() shipped entry.
function tcgChip(r, s) {
  const sent = s && s.sent;
  if (sent && sent.tcg) return el("span", { class: "sent small", title: `TCGplayer's order list of ${sent.at}`, text: "Shipped on TCGplayer" });
  if (sent) return el("span", { class: "sent small", title: `In the import file of ${sent.at} (${sent.what})`, text: `Sent to TCGplayer ${String(sent.at).slice(5, 10)}` });
  if (r && r.shipped && tcgSays(r) === "open") return el("span", { class: "tcg-open small", title: `TCGplayer's order list of ${r.tcg.at}`, text: "Still Ready to Ship on TCGplayer" });
  return null;
}

function renderShipWarn() {
  const r = importFile();
  const extra = $("#ship-extra");
  const fresh = r.waiting.filter((o) => r.included.some((i) => i.id === o.id));
  extra.hidden = !fresh.length;
  extra.textContent = fresh.length ? `Also going in: ${plural(fresh.length, "order")} you shipped that ${fresh.length === 1 ? "isn't" : "aren't"} in the loaded file (from History): ${fresh.map((o) => o.id).join(", ")}.` : "";
  const oldBox = $("#ship-old");
  oldBox.hidden = !r.old.length;
  if (r.old.length) {
    $("#ship-old-text").textContent = `${plural(r.old.length, "order")} shipped more than ${ROW_DAYS} days ago ${r.old.length === 1 ? "was" : "were"} never put in an import file, and ${r.old.length === 1 ? "is" : "are"} left out: ${r.old.slice(0, 20).join(", ")}${r.old.length > 20 ? ", …" : ""}.`;
  }
  const box = $("#ship-warn");
  if (r.missingRequired.length) {
    showMsg(box, "warn", "These orders need a tracking number before TCGplayer will accept them:",
      [r.missingRequired.join(", "), "Orders of $49.99 or more must have tracking. Type it in above, or leave them out of this upload by unticking Shipped. Without one they stay \"not sent\" here."]);
  } else showMsg(box, "", "");
  // Orders already sent in an earlier import file (same tracking number or "Shipped").
  const all = importFile({ skipSent: true });
  const sent = all.already.filter((id) => !all.shipped[id].sent.tcg), onTcg = all.already.length - sent.length;
  $("#ship-sent").hidden = !sent.length && !onTcg;
  if (sent.length || onTcg) {
    const last = sent.map((id) => all.shipped[id].sent.at).sort().pop();
    $("#ship-sent-text").textContent = [
      sent.length ? `${plural(sent.length, "shipped order")} ${sent.length === 1 ? "was" : "were"} already in an import file (last ${last}).` : "",
      onTcg ? `${plural(onTcg, "order")} TCGplayer already shows as shipped.` : "",
      state.importAgain ? "They will go in again." : `${all.already.length === 1 ? "It" : "They"} will be left out.`].filter(Boolean).join(" ");
    $("#import-again").checked = state.importAgain;
  }
  $("#btn-import").textContent = r.count ? `Download TCGplayer import file (${plural(r.count, "order")})` : "Download TCGplayer import file";
}

// ---------- history ----------

// An envelope barcode number (TCGplayer's tracked slip) isn't found on USPS's tracking page (tried 2026-11-26, both
// the 20 digits and with the ZIP): it links to TCGplayer's own tracking page instead.
const isBarcodeTracking = (r) => !!(r && r.tracking && r.tracking === recordBarcode(r));
const trackingLink = (r) => (isBarcodeTracking(r) ? barcodeTrackingUrl(r.tracking) : trackingUrl(r.tracking, r.carrier));

function historyRow(r) {
  const tid = "htrk-" + r.key.replace(/[^\w-]/g, "_");
  const link = trackingLink(r);
  const label = r.id || r.name;
  return el("tr", { "data-key": r.key },
    el("td", { class: "c-printed" },
      r.printCount ? el("span", { text: String(r.lastPrintedAt).slice(0, 10) }) : el("span", { class: "muted", text: "Not made here" }),
      r.printCount ? el("span", { class: "sub muted", text: formatName(r.format) + (r.printCount > 1 ? ` · ${r.printCount} times` : "") }) : null),
    r.source === "mailer" && !r.id
      ? el("td", { class: "c-id" },
        el("label", { class: "sr", for: "hoid-" + tid, text: `TCGplayer order number for ${label}` }),
        el("input", { id: "hoid-" + tid, class: "trk-input h-oid", type: "text", placeholder: "Add order #", autocomplete: "off", spellcheck: "false" }),
        el("span", { class: "sub muted", text: "Mailer scanned on the phone" }))
      : el("td", { class: "c-id" }, el("span", { class: "oid", text: r.id || "Pasted" }), r.orderDate ? el("span", { class: "sub muted", text: r.orderDate }) : null),
    el("td", { class: "c-buyer", text: r.name }),
    el("td", { class: "c-dest", text: `${r.city}${r.city && r.state ? ", " : ""}${r.state} ${r.zip}`.trim() }),
    el("td", { class: "num c-value", text: money(r.value) }),
    el("td", { class: "c-plan" }, r.tag ? chip({ tag: r.tag, label: TAG_LABELS[r.tag] || r.tag }) : null),
    el("td", { class: "c-ship" },
      el("div", { class: "hship" },
        el("label", { class: "check ship-check" },
          el("input", { type: "checkbox", class: "h-shipped", checked: !!r.shipped, disabled: !!r.tracking, "aria-label": `Shipped: ${label}` }),
          r.shipped ? ` Shipped ${String(r.shippedAt).slice(0, 10)}` : " Shipped"),
        el("label", { class: "sr", for: tid, text: `Tracking number for ${label}` }),
        el("input", { id: tid, class: "trk-input h-trk", type: "text", value: r.tracking || "", placeholder: "Tracking #", autocomplete: "off", spellcheck: "false" }),
        link ? el("a", { href: link, target: "_blank", rel: "noopener noreferrer", class: "small", text: `Track on ${isBarcodeTracking(r) ? "TCGplayer" : r.carrier} ↗` }) : null,
        r.sentAt && tcgSays(r) !== "open" ? el("span", { class: "sent small", text: `Sent to TCGplayer ${String(r.sentAt).slice(0, 10)}` })
          : tcgSays(r) === "shipped" ? el("span", { class: "sent small", title: `TCGplayer's order list of ${r.tcg.at}`, text: "Shipped on TCGplayer" }) : null,
        r.shipped && tcgSays(r) === "open" ? el("span", { class: "tcg-open small", title: `TCGplayer's order list of ${r.tcg.at}`, text: "Still Ready to Ship on TCGplayer" }) : null,
        !r.shipped && tcgSays(r) === "canceled" ? el("span", { class: "tcg-open small", text: "Canceled on TCGplayer" }) : null)),
    photoCell(r, label),
    el("td", { class: "c-del" }, el("button", { type: "button", class: "link danger h-del", "aria-label": `Remove ${label} from the history`, text: "Remove" })));
}

function photoCell(r, label) {
  const ph = state.photos[r.key];
  if (!ph || !ph.total) return el("td", { class: "c-photos" }, el("span", { class: "muted", text: "No photos" }));
  return el("td", { class: "c-photos" },
    el("button", { type: "button", class: "link h-photos", "aria-label": `See the ${plural(ph.total, "photo")} for ${label}`, text: plural(ph.total, "photo") }),
    PHOTO_KINDS.filter((k) => ph[k.id]).map((k) => el("span", { class: "sub muted", text: `${ph[k.id]} ${k.short}` })));
}

export function renderHistory() {
  schedulePhoneSync();
  renderHistoryCopy();
  const counts = historyCounts(state.history);
  const badge = $("#history-count");
  badge.hidden = !counts.all;
  badge.textContent = String(counts.all);
  const has = counts.all > 0;
  $("#history-empty").hidden = has;
  $("#history-area").hidden = !has;
  if (!has) return;
  for (const b of $$("#history-filters button")) {
    b.setAttribute("aria-pressed", String(b.dataset.filter === state.historyFilter));
    b.querySelector(".count").textContent = String(counts[b.dataset.filter] ?? 0);
  }
  $("#history-totals").textContent = `${plural(counts.all, "order")} · ${counts.printed} with labels made here · ${counts.shipped} shipped · ${counts.waiting} not shipped yet`
    + (state.historySavedAt && load(KEYS.historyCopy, "") === "on" ? ` · copy in Saved\\History (${state.historySavedAt})` : "");
  const period = renderHistoryPeriod();
  renderMoney(period);
  const rows = historyList(state.history, { filter: state.historyFilter, search: state.historySearch, period });
  const body = $("#history-table tbody");
  body.replaceChildren(...(rows.length ? rows.map(historyRow)
    : [el("tr", { class: "none" }, el("td", { colspan: "9", text: state.historySearch ? "No orders match your search."
      : period === "recent" && PERIOD_FILTERS.includes(state.historyFilter) ? `No orders in the last ${RECENT_DAYS} days. Pick an older two weeks under Showing, or search.` : "No orders here." }))]));
}

/**
 * The "Showing" menu: one two-week period at a time, newest first, or every order. Searching, "Labels made, not
 * shipped" and "Not sent to TCGplayer yet" always look at every date (the note says so). Returns the period to show.
 */
function renderHistoryPeriod() {
  const periods = historyPeriods(state.history);
  const keyOf = (p) => p.start || "nodate";
  if (state.historyPeriod == null || (!["", "recent"].includes(state.historyPeriod) && !periods.some((p) => keyOf(p) === state.historyPeriod))) state.historyPeriod = "recent";
  const sel = $("#history-period");
  const recent = Object.values(state.history).filter((r) => isRecent(r)).length;
  sel.replaceChildren(el("option", { value: "recent", text: `Last ${RECENT_DAYS} days (${plural(recent, "order")})` }),
    ...periods.map((p) => el("option", { value: keyOf(p), text: `${p.label} (${plural(p.count, "order")})` })),
    el("option", { value: "", text: `Every order (${plural(Object.keys(state.history).length, "order")})` }));
  sel.value = state.historyPeriod;
  const searching = !!String(state.historySearch || "").trim();
  const limited = PERIOD_FILTERS.includes(state.historyFilter);
  sel.disabled = searching || !limited;
  $("#history-period-note").textContent = searching ? "Searching every order, any date."
    : !limited ? "This list shows every date." : state.historyPeriod ? "Search finds every order, any date." : "";
  return state.historyPeriod;
}

/**
 * Records made before History kept what the buyer paid for shipping get it from the TCGplayer rows of the files
 * loaded lately (KEYS.rows, ROW_DAYS). Once per visit.
 */
let shippingPaidFilled = false;
function fillShippingPaid() {
  if (shippingPaidFilled) return;
  shippingPaidFilled = true;
  const rows = keptRows();
  let filled = 0;
  for (const r of Object.values(state.history)) {
    if (!r || typeof r !== "object" || r.source !== "csv" || r.shippingPaid != null) continue;
    const kept = own(rows, r.id);
    const v = kept && kept.row ? parseFloat(String(kept.row["Shipping Fee Paid"] ?? "").replace(/[^0-9.]/g, "")) : NaN;
    if (v >= 0) { r.shippingPaid = v; filled++; }
  }
  if (filled) saveHistory();
}

/**
 * The money box on the History page: sales, TCGplayer's fees, shipping costs and what is left, for the orders of
 * the period in the Showing menu (every TCGplayer order of that period, whatever the filter or search shows).
 */
export function renderMoney(period = state.historyPeriod) {
  fillShippingPaid();
  const records = historyList(state.history, { filter: "all", search: "", period });
  const t = moneySummary(records, state.money, planSettings());
  const box = $("#money");
  box.hidden = !t.orders;
  if (!t.orders) return t;
  const sel = $("#history-period");
  const name = sel.selectedOptions[0] ? sel.selectedOptions[0].textContent.replace(/\s*\(.*\)$/, "") : "";
  $("#money-h").textContent = `Money: ${name.replace(/^Last/, "last").replace(/^Every order$/, "every order")}`;
  $("#money-overview").textContent = `${money(t.sold)} in cards · about ${money(t.made)} after fees and shipping`;
  const m = state.money;
  const row = (label, amount, { sub = "", cls = "", minus = false } = {}) => el("tr", { class: cls },
    el("th", { scope: "row" }, label, sub ? el("span", { class: "sub", text: sub }) : null),
    el("td", { text: (minus && amount > 0 ? "\u2212" : amount < 0 ? "\u2212" : "") + money(Math.abs(amount)) }));
  const estimated = t.labels - t.labelsKnown;
  $("#money-table tbody").replaceChildren(
    row("Cards sold", t.sold, { sub: `${plural(t.orders, "order")}, ${plural(t.cards, "card")}` }),
    row("Shipping buyers paid", t.shippingPaid, { sub: t.shippingUnknown ? `not known for ${plural(t.shippingUnknown, "older order")} (counted as $0)` : "" }),
    row("TCGplayer fees", t.fees, { minus: true, sub: `${t.feesPct}% of what buyers paid; estimate: ${m.commissionPct}% commission + ${m.processingPct}% and ${money(m.processingFlat)} an order for payment` }),
    row("After fees", t.afterFees, { cls: "sum" }),
    row("Stamps", t.stamps, { minus: true, sub: `estimate, ${plural(t.envelopes, "envelope")}` }),
    row("Tracked labels", t.labelCost, { minus: true, sub: !t.labels ? "none" : `${plural(t.labels, "package")}: ${t.labelsKnown ? `${t.labelsKnown} at Pirate Ship's price` : ""}${t.labelsKnown && estimated ? ", " : ""}${estimated ? `${estimated} estimated at ${money(m.labelCost)}` : ""}` }),
    row("Shipping supplies", t.supplies, { minus: true, sub: `estimate: ${money(m.envelopeSupplies)} an envelope, ${money(m.packageSupplies)} a package` }),
    row("Money made", t.made, { cls: "sum made", sub: `fees and shipping took ${t.costsPct}% of what buyers paid${t.keptPct >= 0 ? `, you kept ${t.keptPct}%` : ""}` }));
  const notes = [
    "What you paid for the cards isn't counted: Ship Desk doesn't know it.",
    estimated ? "Drop Pirate Ship's Shipments export on the page to use the real label prices." : "",
    t.canceled ? `${plural(t.canceled, "canceled order")} left out.` : "",
    t.other ? `${plural(t.other, "entry", "entries")} with no TCGplayer order left out.` : "",
  ];
  $("#money-note").textContent = notes.filter(Boolean).join(" ");
  const f = $("#money-form");
  for (const k of Object.keys(DEFAULT_MONEY)) {
    const input = f.elements[k];
    if (input && document.activeElement !== input) input.value = state.money[k];
  }
  $("#money-rates-note").textContent = `Fee rates are TCGplayer's for a Level 1-4 seller, checked ${FEES_CHECKED}; change them if yours differ. The payment fee is worked out without sales tax, so the real one is a little higher.`;
  return t;
}

function saveMoney() {
  save(KEYS.money, Object.fromEntries(Object.entries(state.money).filter(([k, v]) => v !== DEFAULT_MONEY[k])));
}

// A Shipped tick or tracking number changed on the History page. TCGplayer orders also update the
// shipped list used by step 4, so the import file and a re-uploaded file agree with the history.
function updateHistoryShipped(key, entry) {
  const r = state.history[key];
  if (!r) return;
  // Ticked shipped just now with no tracking: the envelope's barcode number, if it has one.
  if (entry && entry.shipped && !r.shipped && !String(entry.tracking || "").trim() && r.barcode) entry = { ...entry, tracking: r.barcode, carrier: "USPS" };
  applyShipped(r, entry);
  saveHistory();
  if (r.source === "csv" && r.id) {
    if (r.shipped) state.shipped[r.id] = withSent(r.id, { tracking: r.tracking, carrier: r.carrier, shipped: true, at: today() });
    else delete state.shipped[r.id];
    saveShipped();
  }
  renderAll();
}

/**
 * A mailer entry (scanned on the phone, no order # yet) gets its TCGplayer order #: it becomes that order's
 * record (merged with one already in History), counts as shipped with its tracking in step 4, and its photos
 * move to the order's folder.
 */
export async function setOrderNumber(oldKey, value) {
  const id = String(value || "").trim();
  const r = state.history[oldKey];
  if (!r || !id || id === oldKey) return null;
  const cur = state.history[id];
  const rec = { ...r, ...(cur || {}), key: id, id, source: "csv", name: (cur && cur.name) || r.name };
  if (!rec.tracking) Object.assign(rec, { tracking: r.tracking, carrier: r.carrier });
  rec.shipped = true;
  rec.shippedAt = (cur && cur.shippedAt) || r.shippedAt;
  delete state.history[oldKey];
  state.history[id] = rec;
  state.shipped[id] = withSent(id, { tracking: rec.tracking, carrier: rec.carrier, shipped: true, at: today() });
  saveHistory();
  saveShipped();
  try {
    await shipdeskFetch("api/photos-rekey", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: oldKey, to: id, name: rec.name }) });
  } catch { /* Ship Desk's window is closed: the photos stay under the mailer for now */ }
  await refreshPhotos();
  renderAll();
  toast(`${r.name || "The mailer"} is now order ${id}.`);
  return rec;
}

export function historyFile() {
  return historyCsv(historyList(state.history, { filter: state.historyFilter, search: state.historySearch }), TAG_LABELS);
}

function bindHistory() {
  $("#history-filters").replaceChildren(...HISTORY_FILTERS.map((f) =>
    el("button", { type: "button", class: "filter", "data-filter": f.id, "aria-pressed": "false" }, f.label, " ", el("span", { class: "count" }))));
  $("#history-filters").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-filter]");
    if (!b) return;
    state.historyFilter = b.dataset.filter;
    renderHistory();
  });
  $("#history-search").addEventListener("input", (e) => { state.historySearch = e.target.value; renderHistory(); });
  $("#history-period").addEventListener("change", (e) => { state.historyPeriod = e.target.value; renderHistory(); });
  $("#money-form").addEventListener("change", (e) => {
    const k = e.target.name, v = parseFloat(e.target.value);
    if (!(k in DEFAULT_MONEY)) return;
    if (!(v >= 0)) { e.target.value = state.money[k]; return; }
    state.money[k] = v;
    saveMoney();
    renderMoney();
  });
  $("#money-form").addEventListener("submit", (e) => e.preventDefault());
  $("#money-reset").addEventListener("click", () => { state.money = { ...DEFAULT_MONEY }; saveMoney(); renderMoney(); });
  const body = $("#history-table tbody");
  body.addEventListener("change", (e) => {
    const tr = e.target.closest("tr[data-key]");
    if (!tr) return;
    const key = tr.dataset.key;
    if (e.target.classList.contains("h-shipped")) {
      const r = state.history[key];
      updateHistoryShipped(key, e.target.checked ? { shipped: true, tracking: r && r.tracking, carrier: r && r.carrier } : null);
    } else if (e.target.classList.contains("h-oid")) {
      setOrderNumber(key, e.target.value);
    } else if (e.target.classList.contains("h-trk")) {
      const t = e.target.value.trim();
      const r = state.history[key];
      updateHistoryShipped(key, t ? { tracking: t, carrier: detectCarrier(t) || "USPS", shipped: true } : (r && r.shipped ? { shipped: true } : null));
      const other = t && trackingElsewhere(t, key);
      showMsg($("#history-msg"), other ? "warn" : "", other ? alsoOn(t, other) : "");
    }
  });
  body.addEventListener("click", (e) => {
    const pb = e.target.closest(".h-photos");
    if (pb) { openPhotos(pb.closest("tr[data-key]").dataset.key); return; }
    const b = e.target.closest(".h-del");
    if (!b) return;
    const key = b.closest("tr[data-key]").dataset.key;
    const r = state.history[key];
    if (!r || !window.confirm(`Remove ${r.id || r.name} from the history? (Nothing changes on TCGplayer.)`)) return;
    delete state.history[key];
    // Its shipped mark goes with it, so step 4 and the import file don't keep an order History no longer has.
    if (r.source === "csv" && r.id && own(state.shipped, r.id)) { delete state.shipped[r.id]; saveShipped(); }
    saveHistory();
    renderAll();
  });
  $("#btn-history-csv").addEventListener("click", () => {
    const n = historyList(state.history, { filter: state.historyFilter, search: state.historySearch }).length;
    state.lastSave = saveBlob(fileName(["Ship Desk history", "Ship Desk history"], "csv", [], n), "history", new Blob([historyFile()], { type: "text/csv" })).then((res) => {
      showMsg($("#history-msg"), "ok", `Saved ${res.name}.`, savedLines(res));
      return res;
    });
  });
  $("#btn-history-restore").addEventListener("click", () => restoreHistoryCopy());
  $("#btn-history-backups").addEventListener("click", () => loadHistoryBackups());
  $("#history-backups").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-backup]");
    if (b && window.confirm("Bring this backup's shipped marks and tracking numbers back into History? Orders and changes made since stay.")) restoreHistoryBackup(b.dataset.backup);
  });
  $("#btn-fill-barcodes").addEventListener("click", () => fillBarcodesFromFolder({ say: true }));
  $("#btn-history-keep").addEventListener("click", () => {
    if (window.confirm("Keep this browser's History and replace the saved copy with it? (The earlier copy stays in Saved\\History\\Backups.)")) keepThisHistory();
  });
}

/** Show the main page ("ship") or the History page ("history"). */
export function showView(name) {
  const hist = name === "history";
  $("#main").hidden = hist;
  $(".steps").hidden = hist;
  $("#history-view").hidden = !hist;
  for (const [id, on] of [["#view-ship", !hist], ["#view-history", hist]]) {
    if (on) $(id).setAttribute("aria-current", "page"); else $(id).removeAttribute("aria-current");
  }
  if (hist) { renderHistory(); refreshPhotos(); loadBackup(); loadOpenMode(); checkHealth(); }
}

function bindAppearance() {
  const theme = $("#theme");
  const root = document.documentElement;
  const system = matchMedia("(prefers-color-scheme: dark)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const motion = $("#scene-motion");
  const scene = $(".landscape");
  const palettes = $$('#appearance input[name="palette"]');
  const modes = $$('#appearance input[name="mode"]');
  function paintScene() {
    const paused = reduced.matches || load(KEYS.scenePaused, false);
    motion.hidden = reduced.matches;
    motion.dataset.paused = String(paused);
    motion.title = paused ? "Play delivery animation" : "Pause delivery animation";
    motion.setAttribute("aria-label", motion.title);
    scene.style.backgroundImage = `url("delivery.svg#${root.dataset.palette}${paused ? "-still" : ""}")`;
  }
  motion.addEventListener("click", () => {
    save(KEYS.scenePaused, motion.dataset.paused !== "true");
    paintScene();
  });
  reduced.addEventListener("change", paintScene);
  function paintTheme() {
    const selected = load(KEYS.palette, "ocean");
    const preference = load(KEYS.theme, "system");
    const palette = palettes.find((b) => b.value === selected) || palettes[0];
    const mode = modes.find((b) => b.value === preference) || modes[0];
    palette.checked = mode.checked = true;
    const dark = mode.value === "system" ? system.matches : mode.value === "dark";
    root.dataset.theme = dark ? "dark" : "light";
    root.dataset.palette = palette.value;
    paintScene();
    const colors = getComputedStyle(root);
    $('meta[name="theme-color"]').content = dark ? colors.backgroundColor : colors.getPropertyValue("--accent").trim();
    theme.setAttribute("aria-pressed", String(dark));
    theme.title = dark ? "Switch to light mode" : "Switch to dark mode";
  }
  $("#appearance").addEventListener("change", ({ target }) => {
    save(target.name === "mode" ? KEYS.theme : KEYS.palette, target.value);
    paintTheme();
  });
  theme.addEventListener("click", () => {
    save(KEYS.theme, theme.getAttribute("aria-pressed") === "true" ? "light" : "dark");
    paintTheme();
  });
  system.addEventListener("change", paintTheme);
  paintTheme();
}

function bindViews() {
  bindAppearance();
  const settings = $("#settings-panel");
  const sync = () => {
    const open = location.hash === "#settings-panel";
    const hist = location.hash === "#history" || open;
    showView(hist ? "history" : "ship");
    if (open) {
      settings.open = true;
      settings.querySelector("summary").focus({ preventScroll: true });
      jumpTo("#settings-panel");
    } else if (hist) window.scrollTo(0, 0);
  };
  $("#btn-settings").addEventListener("click", () => {
    if (location.hash === "#settings-panel") sync();
  });
  settings.addEventListener("toggle", () => {
    if (!settings.open && location.hash === "#settings-panel") window.history.replaceState(null, "", "#history");
  });
  $("#view-history").addEventListener("click", () => {
    settings.open = false;
    window.scrollTo(0, 0);
  });
  window.addEventListener("hashchange", sync);
  $("#view-ship").addEventListener("click", (e) => {
    e.preventDefault();
    if (location.hash) window.history.pushState(null, "", location.pathname + location.search);
    showView("ship");
    window.scrollTo(0, 0);
  });
  sync();
}

// ---------- phone photos ----------
// The phone page (phone.html) takes photos for orders and serve.py saves them in Saved\Photos. The PC
// page sends serve.py the order list the phone picks from, shows the pairing QR code, and shows each
// order's photos in History.

export const PHOTO_KINDS = [
  { id: "contents", label: "Contents", short: "contents" },
  { id: "packed", label: "Packed, ready to ship", short: "packed" },
  { id: "postoffice", label: "At the post office", short: "post office" },
];

const shipdeskFetch = (path, opts = {}) => fetch(path, { ...opts, headers: { ...(opts.headers || {}), "X-Ship-Desk": "1" } });

// ---------- backup of the Saved folder ----------
// serve.py copies what's new in Saved\ to <Dropbox or OneDrive>\Ship Desk backup every hour while it's switched on;
// the History page shows the switch, where it goes, the last backup and "Back up now".

const backup = { status: null, busy: false };

/** How the backup stands, from Ship Desk ({ on, to, name, available, places, folder, at, copied, files, error }; null when it's off). */
// ---------- how the Ship Desk icon opens the page: which browser, own window or tab (serve.py open_status) ----------
const opening = { status: null };

export async function loadOpenMode() {
  try {
    const r = await shipdeskFetch("api/open-mode");
    opening.status = r.ok ? await r.json() : null;
  } catch { opening.status = null; }
  renderOpenMode();
  return opening.status;
}

export async function setOpenMode(query) {
  try {
    const data = await (await shipdeskFetch(`api/open-mode?${query}`, { method: "POST" })).json();
    if (data && data.ok) opening.status = data;
    else if (data && data.error) toast(data.error);
    renderOpenMode();
    return data;
  } catch {
    toast("Ship Desk isn't running, so this can't be changed now.");
    return null;
  }
}

function renderOpenMode() {
  const s = opening.status;
  $("#open-row").hidden = !s;
  if (!s) return;
  const sel = $("#open-browser");
  sel.replaceChildren(el("option", { value: "default", text: `Windows' default browser${s.defaultName ? ` (${s.defaultName})` : ""}` }),
    ...s.browsers.map((b) => el("option", { value: b.id, text: b.name })));
  sel.value = s.browser;
  const box = $("#open-window");
  box.checked = !!s.window && s.canWindow;
  box.disabled = !s.canWindow;
  // History and settings live in the browser: say so when the choice is another browser than this page's.
  $("#open-text").textContent = !s.canWindow ? `${s.opensIn} can't open a page in its own window (Edge, Chrome, Brave and Vivaldi can), so it opens as a tab.`
    : s.window ? `The Ship Desk icon opens its own ${s.opensIn} window from now on.` : `The Ship Desk icon opens a tab in ${s.opensIn}.`;
  $("#open-text").textContent += " Your History and settings are kept per browser: in another browser, History offers \"Restore the saved copy\" and settings start fresh.";
}

// ---------- health check (serve.py health): disk space, photos, notes from the phone, backup, History copy ----------
/** Ask Ship Desk how things stand. show = list every check; otherwise only speak up when something is wrong. */
export async function checkHealth({ show = false } = {}) {
  let h = null;
  try {
    const r = await shipdeskFetch("api/health");
    h = r.ok ? await r.json() : null;
  } catch { h = null; }
  $("#health-row").hidden = !h;
  if (!h) return null;
  const bad = h.checks.filter((c) => !c.ok);
  $("#health-text").textContent = bad.length ? `${plural(bad.length, "thing")} to look at.` : `All good: ${h.freeGb == null ? "" : h.freeGb + " GB free, "}${plural(h.photos, "photo")} (${h.photoMb} MB).`;
  if (show || bad.length) {
    showMsg($("#health-box"), bad.length ? "warn" : "ok", bad.length ? "Ship Desk found something to look at" : "Everything Ship Desk checks is fine",
      (show ? h.checks : bad).map((c) => `${c.ok ? "✓" : "⚠"} ${c.text}`));
  } else showMsg($("#health-box"), "", "");
  return h;
}

/** Move the photo folders of orders with no new photo in `months` months into Photos\\Archive (they stay in History). */
export async function archiveOldPhotos(months = 6) {
  if (!window.confirm(`Move the photos of orders with no new photo in ${months} months into the Photos folder's Archive? They stay in History and open as before.`)) return null;
  try {
    const d = await (await shipdeskFetch(`api/photos-archive?months=${months}`, { method: "POST" })).json();
    if (!d.ok) throw new Error(d.error || "");
    showMsg($("#health-box"), "ok", d.moved ? `Moved ${plural(d.moved, "photo")} of ${plural(d.orders, "order")} into Photos\\Archive.` : `No order's photos are older than ${months} months: nothing to tidy away.`);
    await refreshPhotos();
    return d;
  } catch (e) {
    showMsg($("#health-box"), "error", "The photos couldn't be moved.", [e && e.message ? e.message : "Is Ship Desk running?"]);
    return null;
  }
}

export async function loadBackup() {
  try {
    const r = await shipdeskFetch("api/backup");
    backup.status = r.ok ? await r.json() : null;
  } catch { backup.status = null; }
  renderBackup();
  return backup.status;
}

async function backupCall(query) {
  backup.busy = true;
  renderBackup();
  try {
    const data = await (await shipdeskFetch(`api/backup?${query}`, { method: "POST" })).json();
    if (data && "on" in data) backup.status = data;
    return data;
  } catch {
    toast("Ship Desk isn't running, so the backup can't be changed now.");
    return null;
  } finally {
    backup.busy = false;
    renderBackup();
  }
}

const backupWhat = (s) => (s.copied ? `${plural(s.copied, "new or changed file")} copied` : "nothing new to copy");

/** Switch the hourly backup on (it backs up right away) or off (what's already backed up stays). */
export async function setBackup(on) {
  const d = await backupCall(`on=${on ? 1 : 0}`);
  if (d) toast(d.error || (on ? `Backed up to ${d.name}: ${backupWhat(d)}. From now on every hour.` : `Backup switched off. What's in ${d.name} stays there.`));
  return d;
}

/** Back up to "dropbox" or "onedrive" from now on (right away when it's on). The old place keeps its copy. */
export async function setBackupPlace(to) {
  const d = await backupCall(`to=${encodeURIComponent(to)}`);
  if (d) toast(d.error || (d.on ? `Backed up to ${d.name}: ${backupWhat(d)}. From now on every hour.` : `The backup will go to ${d.name}.`));
  return d;
}

export async function backupNow() {
  const d = await backupCall("now=1");
  if (d) toast(d.error || `Backed up to ${d.name}: ${backupWhat(d)}.`);
  return d;
}

function renderBackup() {
  renderWelcome();
  const s = backup.status;
  $("#backup-row").hidden = !s;
  if (!s) return;
  const can = s.available && !backup.busy;
  $("#backup-on").checked = !!s.on;
  $("#backup-on").disabled = !can;
  const to = $("#backup-to");
  for (const o of to.options) o.disabled = !(s.places && s.places[o.value]);
  to.value = s.to;
  to.disabled = backup.busy;
  $("#backup-photos").checked = s.photos !== false;
  $("#backup-photos").disabled = backup.busy;
  $("#btn-backup-now").hidden = $("#btn-backup-open").hidden = !s.available;
  $("#btn-backup-now").disabled = !can;
  $("#backup-text").textContent = !s.available ? `${s.name} isn't set up on this PC.`
    : backup.busy ? "Backing up…"
    : s.error ? s.error
    : s.at ? `Last backup ${s.at}: ${plural(s.files, "file")}${s.copied ? `, ${s.copied} new or changed` : ", nothing new"}.`
    : s.on ? "The first backup runs soon." : "Off.";
}

function bindBackup() {
  $("#backup-on").addEventListener("change", (e) => setBackup(e.target.checked));
  $("#backup-to").addEventListener("change", (e) => setBackupPlace(e.target.value));
  // Photos are the big part of the Saved folder: the backup can leave them out (what it already holds stays there).
  $("#backup-photos").addEventListener("change", (e) => backupCall("photos=" + (e.target.checked ? "1" : "0")));
  $("#btn-photos-archive").addEventListener("click", () => archiveOldPhotos(6));
  $("#btn-backup-now").addEventListener("click", backupNow);
  $("#btn-backup-open").addEventListener("click", () => backupCall("open=1"));
}

// ---------- update notice ----------
// Once a day (while switched on) Ship Desk asks GitHub whether a newer release is out (serve.py /api/update; nothing
// about orders is sent). A newer one shows a note at the top until it's downloaded or "Not now".

export const update = { status: null };

/** How the update check stands; checks GitHub when a day has passed. */
export async function checkUpdates() {
  try {
    let st = await (await shipdeskFetch("api/update")).json();
    if (st.on && st.due) st = await (await shipdeskFetch("api/update?now=1", { method: "POST" })).json();
    update.status = st && "current" in st ? st : null;
  } catch { update.status = null; }
  renderUpdate();
  renderWelcome();
  return update.status;
}

/** Switch the daily check on (it checks right away) or off. */
export async function setUpdates(on) {
  try {
    update.status = await (await shipdeskFetch(`api/update?on=${on ? 1 : 0}${on ? "&now=1" : ""}`, { method: "POST" })).json();
  } catch { toast("Ship Desk isn't running, so that can't be changed now."); }
  renderUpdate();
  renderWelcome();
  return update.status;
}

function renderUpdate() {
  const st = update.status;
  const show = !!(st && st.on && st.newer && st.latest !== load(KEYS.updateSkip, ""));
  $("#update-note").hidden = !show;
  if (show) {
    $("#update-text").textContent = `Ship Desk ${st.latest} is out (you have ${st.current}).`;
    $("#update-link").href = st.url;
  }
  $("#update-row").hidden = !st;
  if (!st) return;
  $("#update-on").checked = !!st.on;
  $("#update-row-text").textContent = !st.on ? `Off. This is version ${st.current}.`
    : st.error ? st.error
      : st.newer ? `Version ${st.latest} is out (you have ${st.current}).`
        : `This is version ${st.current}${st.checked ? `, the newest (checked ${st.checked})` : ""}.`;
}

function bindUpdates() {
  $("#update-later").addEventListener("click", () => { if (update.status) save(KEYS.updateSkip, update.status.latest); renderUpdate(); });
  $("#update-on").addEventListener("change", (e) => setUpdates(e.target.checked));
  $("#open-browser").addEventListener("change", (e) => setOpenMode("browser=" + encodeURIComponent(e.target.value)));
  $("#open-window").addEventListener("change", (e) => setOpenMode("window=" + (e.target.checked ? "1" : "0")));
  $("#open-now").addEventListener("click", () => setOpenMode("now=1"));
  $("#btn-health").addEventListener("click", () => checkHealth({ show: true }));
}

// ---------- the first-run checklist ----------
// What someone new sets up once: the must-haves (return address, what they print on, a try with the sample) and the
// extras (phone photos with Tailscale, backup, start with Windows, update notice). Ticks come from the real settings.

const welcomeState = () => { const w = load(KEYS.welcome, {}); return w && typeof w === "object" ? w : {}; };

export function setWelcome(changes) {
  save(KEYS.welcome, { ...welcomeState(), ...changes });
  renderWelcome();
}

export function welcomeItems() {
  const w = welcomeState();
  return [
    { id: "address", title: "Your return address", text: "Printed on every label and envelope.", done: hasReturnAddress(), action: "Fill it in" },
    { id: "format", title: "What you print on", text: "Thermal 4x6 labels, letter sheets, Avery 5160 or #10 envelopes.", done: !!w.format, action: "Choose" },
    { id: "sample", title: "Try it with the sample", text: "10 made-up orders: see the shipping plan and make a test PDF.", done: !!w.sample, action: "Try the sample" },
    { id: "phone", optional: true, title: "Phone photos and label scanning", text: "Sets up Tailscale (free) so your phone can reach this PC privately, then shows a QR code for the phone.", done: !!w.phone, action: "Set up" },
    { id: "backup", optional: true, title: "Back up your files", text: "Copies them to Dropbox or OneDrive every hour (History page).", done: !!(backup.status && backup.status.on), action: "Set up" },
    { id: "autostart", optional: true, title: "Start with Windows", text: "Ship Desk runs in the background whenever you sign in.", done: power.autostart === true, action: "Switch on" },
    { id: "updates", optional: true, title: "Tell me about new versions", text: "Checks GitHub once a day; nothing about your orders is sent.", done: !!(update.status && update.status.on), action: "Switch on" },
  ];
}

export function renderWelcome() {
  const card = $("#welcome");
  if (!card) return;
  const hidden = !!welcomeState().hidden;
  card.hidden = hidden;
  $("#btn-setup").hidden = !hidden;
  if (hidden) return;
  const items = welcomeItems();
  $("#setup-count").textContent = `${items.filter((it) => it.done).length}/${items.length}`;
  $("#welcome-list").replaceChildren(...items.map((it) => el("li", { class: it.done ? "done" : "" },
    el("span", { class: "tick", "aria-hidden": "true", text: it.done ? "✓" : "" }),
    el("span", { class: "w-title" }, it.title, it.optional ? el("span", { class: "w-opt", text: " (optional)" }) : null,
      el("span", { class: "sr", text: it.done ? " (done)" : "" })),
    el("span", { class: "w-text", text: it.text }),
    el("button", { type: "button", class: "btn secondary small", "data-welcome": it.id, text: it.done && it.id !== "sample" ? "Change" : it.action }))));
}

async function welcomeAction(id) {
  if (id === "address") { jumpTo("#return-form"); const f = $("#return-form").elements.name; if (f) f.focus({ preventScroll: true }); }
  else if (id === "format") { jumpTo("#format"); $("#format").focus({ preventScroll: true }); }
  else if (id === "sample") await loadSample();
  else if (id === "phone") await openPhone();
  else if (id === "backup") { location.hash = "#settings-panel"; await loadBackup(); const b = $("#backup-on"); if (b) b.focus(); }
  else if (id === "autostart") await setAutostart(true);
  else if (id === "updates") await setUpdates(true);
  renderWelcome();
}

function bindWelcome() {
  bindUpdates();
  $("#welcome-list").addEventListener("click", (e) => { const b = e.target.closest("button[data-welcome]"); if (b) welcomeAction(b.dataset.welcome); });
  $("#welcome-hide").addEventListener("click", () => {
    setWelcome({ hidden: true });
    $("#btn-setup").focus();
  });
  $("#btn-setup").addEventListener("click", () => {
    setWelcome({ hidden: false });
    $("#welcome").open = true;
    $("#welcome summary").focus();
  });
  renderWelcome();
}

// ---------- turning Ship Desk off and on ----------
// Off: the page asks serve.py (running in the background) to stop. On: the shipdesk://start link, which serve.py
// registers with Windows, starts it again. The page itself still opens when Ship Desk is off (sw.js).

const POWER_TEXT = { checking: "Checking…", on: "Ship Desk on", stopping: "Turning off…", off: "Ship Desk is off", starting: "Starting…" };
const POWER_CHECK_MS = 10000;   // how often the header checks while nothing is happening
const POWER_WAIT_MS = 40000;    // how long turning on/off may take before the header gives up
export const power = { state: "checking", since: 0, timer: 0, autostart: null }; // autostart: null = not known

async function ping() {
  try {
    const r = await shipdeskFetch("api/ping", { cache: "no-store" });
    return r.ok ? await r.json() : null;
  } catch {
    return null; // not running
  }
}

function renderPower() {
  const box = $("#power");
  if (!box) return;
  box.dataset.state = power.state;
  $("#power-text").textContent = POWER_TEXT[power.state];
  $("#btn-power-off").hidden = power.state !== "on";
  $("#btn-power-on").hidden = power.state !== "off";
  $("#power-auto-wrap").hidden = power.state !== "on" || power.autostart == null;
  if (document.activeElement !== $("#power-auto")) $("#power-auto").checked = !!power.autostart;
}

/** "Start with Windows": add Ship Desk to this Windows user's startup list, or take it off. */
export async function setAutostart(on) {
  try {
    const r = await shipdeskFetch(`api/autostart?on=${on ? 1 : 0}`, { method: "POST" });
    const data = await r.json();
    power.autostart = !!data.autostart;
    renderWelcome();
    toast(data.ok ? (power.autostart ? "Ship Desk now starts with Windows (in the background)." : "Ship Desk won't start with Windows any more.")
      : "Windows didn't accept that change.");
  } catch {
    toast("Ship Desk isn't running, so that can't be changed now.");
  }
  renderPower();
  return power.autostart;
}

/** Ask whether Ship Desk is running and show it; while turning on/off, keep asking until it has. */
export async function checkPower() {
  clearTimeout(power.timer);
  const info = await ping();
  const up = !!info;
  if (info) power.autostart = typeof info.autostart === "boolean" ? info.autostart : null;
  const waited = Date.now() - power.since;
  if (power.state === "stopping") {
    if (!up) power.state = "off";
    else if (waited > POWER_WAIT_MS) { power.state = "on"; toast("Ship Desk didn't turn off. Double-click \"Stop Ship Desk\" in the Shipping folder."); }
  } else if (power.state === "starting") {
    if (up) { power.state = "on"; toast("Ship Desk is on."); refreshPhotos(); takePhoneLinks(); checkHistoryCopy(); }
    else if (waited > POWER_WAIT_MS) { power.state = "off"; toast("Ship Desk didn't start. Double-click \"Start Ship Desk\" in the Shipping folder."); }
  } else {
    power.state = up ? "on" : "off";
  }
  renderPower();
  const busy = power.state === "stopping" || power.state === "starting";
  power.timer = setTimeout(checkPower, busy ? 700 : POWER_CHECK_MS);
  return power.state;
}

/** The header's Turn off. */
export async function turnOff() {
  if (!window.confirm("Turn off Ship Desk?\n\nWhile it's off, files save to your Downloads folder, and photos from your phone wait on the phone until it's on again.")) return false;
  power.state = "stopping";
  power.since = Date.now();
  renderPower();
  try { await shipdeskFetch("api/shutdown", { method: "POST" }); } catch { /* already off */ }
  checkPower();
  return true;
}

function bindPower() {
  for (const menu of [$("#power"), $("#appearance")]) {
    document.addEventListener("click", (e) => { if (!menu.contains(e.target)) menu.open = false; });
    menu.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false;
    });
    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { menu.open = false; menu.querySelector("summary").focus(); }
    });
  }
  $("#btn-power-off").addEventListener("click", () => turnOff());
  $("#power-auto").addEventListener("change", (e) => setAutostart(e.target.checked));
  // The link itself asks Windows to start Ship Desk (the browser asks first); the page then waits for it.
  $("#btn-power-on").addEventListener("click", () => {
    power.state = "starting";
    power.since = Date.now();
    renderPower();
    setTimeout(checkPower, 1500);
  });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkPower(); });
  checkPower();
}

// Does an order need a tracked label (so the phone asks for its barcode at the post office)? $49.99 and up always;
// a "tracking recommended" order only when it isn't going as an envelope label or with TCGplayer's own barcode.
const needsTrackedLabel = (tag, format, hasBarcode) => tag === "tracking-required" || tag === "signature"
  || (tag === "tracking-recommended" && !hasBarcode && !ENVELOPE_FORMATS.includes(format));

/** The orders the phone can pick from: the History list plus the batch loaded now (name, city, ZIP; no street). */
export function phoneOrders() {
  const out = new Map();
  for (const r of Object.values(state.history)) {
    out.set(r.key, { key: r.key, id: r.id, source: r.source, name: r.name, city: r.city, state: r.state, zip: r.zip,
      labelled: r.lastPrintedAt || r.printedAt || "", format: formatName(r.format), shipped: r.shipped ? (r.shippedAt || today()) : "",
      inBatch: false, tracking: r.tracking || "", needsTracking: needsTrackedLabel(r.tag, r.format, !!r.barcode) });
  }
  for (const o of state.orders) {
    const key = historyKey(o, state.source);
    if (!key || key === "paste:|") continue;
    const cur = out.get(key);
    const tracking = (state.shipped[o.id] || {}).tracking || o.tracking || "";
    const needs = !!(o.plan && o.plan.tracked) && !barcodeNumber(o.imb);
    out.set(key, cur ? { ...cur, inBatch: true, tracking: cur.tracking || tracking, needsTracking: cur.needsTracking && needs } : { key, id: state.source === "paste" ? "" : String(o.id || ""),
      source: state.source === "paste" ? "paste" : "csv", name: o.name || "", city: o.city || "", state: o.state || "", zip: o.zip || "",
      labelled: "", format: "", shipped: isShippedNow(o) ? today() : "", inBatch: true, tracking, needsTracking: needs });
  }
  return [...out.values()];
}

let phoneSyncTimer = 0;
let phoneSynced = "";
function schedulePhoneSync() {
  clearTimeout(phoneSyncTimer);
  phoneSyncTimer = setTimeout(syncPhoneOrders, 400);
}

/** Send the order list to serve.py for the phone (only kept once a phone has been set up). */
export async function syncPhoneOrders(force = false) {
  clearTimeout(phoneSyncTimer);
  const body = JSON.stringify({ orders: phoneOrders() });
  if (!force && body === phoneSynced) return true;
  try {
    const r = await shipdeskFetch("api/phone-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body });
    if (r.ok) { phoneSynced = body; return true; }
  } catch { /* Ship Desk's window is closed: nothing to sync with */ }
  return false;
}

/** Ask serve.py which orders have photos, then redraw History. Orders of this batch with photos join History. */
export async function refreshPhotos() {
  try {
    const r = await shipdeskFetch("api/photos");
    if (r.ok) state.photos = (await r.json()).orders || {};
  } catch { /* not running: keep what we had */ }
  let added = 0;
  for (const o of state.orders) {
    const key = historyKey(o, state.source);
    if (state.photos[key] && !state.history[key]) { recordSeen(state.history, o, { source: state.source }); added++; }
  }
  if (added) saveHistory();
  if (!$("#history-view").hidden || added) renderHistory();
  return state.photos;
}

/**
 * Notes from the phone: a tracking number scanned off a mailer and given to an order, or (no tracking number)
 * "shipped", left by a post office photo. They go on the order in History and, for TCGplayer orders, in the
 * shipped list step 4 uses for the import file. A "shipped" note leaves an order that is already shipped as it
 * is. Returns how many notes were taken.
 */
export async function takePhoneLinks() {
  let links = [];
  try {
    const r = await shipdeskFetch("api/links");
    if (r.ok) links = (await r.json()).links || [];
  } catch { return 0; }
  if (!links.length) return 0;
  let tracked = 0, shipped = 0;
  const clashes = [];
  for (const ln of links) {
    // A note for "__proto__" & co. would reach every record at once: skip anything that isn't an order key.
    if (!safeKey(ln.order) || (ln.orderId && !safeKey(ln.orderId))) continue;
    const o = state.orders.find((x) => historyKey(x, state.source) === ln.order);
    const source = o ? state.source : ["paste", "mailer"].includes(ln.source) ? ln.source : "csv";
    const order = o || { id: ln.orderId || "", name: ln.name, city: ln.city, state: ln.state, zip: ln.zip, tracking: ln.tracking };
    const r = own(state.history, ln.order);
    const now = (source === "csv" && order.id && own(state.shipped, order.id)) || {};
    let entry;
    const other = ln.tracking && trackingElsewhere(ln.tracking, ln.order);
    if (other) { clashes.push({ ln, other }); continue; } // one label, one order: left off this one
    if (ln.tracking) {
      entry = { tracking: ln.tracking, carrier: ln.carrier || detectCarrier(ln.tracking) || "USPS", shipped: true };
      tracked++;
    } else {
      if ((r && r.shipped) || (o && isShippedNow(o)) || now.shipped) continue;
      const kept = now.tracking || (r && r.tracking) || "";
      // An envelope label carries TCGplayer's USPS barcode: its number becomes the tracking number.
      const bc = !kept && source === "csv" && order.id ? barcodeOf(order.id) : "";
      const tracking = kept || bc;
      entry = { tracking, carrier: bc ? "USPS" : tracking ? now.carrier || (r && r.carrier) || "" : "", shipped: true };
      shipped++;
    }
    if (r && !o) applyShipped(r, entry, String(ln.taken || "").replace("T", " ").slice(0, 16) || undefined);
    else recordShipped(state.history, order, entry, { source, when: String(ln.taken || "").replace("T", " ").slice(0, 16) || undefined });
    if (source === "csv" && order.id) state.shipped[order.id] = { ...now, ...entry, at: today() };
  }
  saveHistory();
  saveShipped();
  try {
    await shipdeskFetch("api/links-done", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: links.map((l) => l.id) }) });
  } catch { /* taken again next time: applying twice gives the same result */ }
  renderAll();
  const said = [tracked ? `${plural(tracked, "tracking number")} added` : "", shipped ? `${plural(shipped, "order")} marked shipped (post office photo)` : ""].filter(Boolean);
  if (said.length) toast(`From your phone: ${said.join(", ")}.`);
  if (shipped) fillBarcodesFromFolder(); // envelopes marked shipped: their barcode numbers from the slips, if History lacks them
  if (clashes.length) {
    showMsg($("#match-msg"), "warn", `Your phone gave ${plural(clashes.length, "tracking number")} to the wrong order (left off)`,
      clashes.map(({ ln, other }) => `${ln.tracking} was put on ${ln.name || ln.orderId || ln.order} on the phone, but it is already on ${whose(other)}. Nothing changed on ${ln.name || "that order"}.`));
    toast("A tracking number from your phone is already on another order: see step 4.");
  }
  return links.length;
}

const svgNode = (tag, attrs) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

function qrSvg(text) {
  const qr = window.qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  const svg = svgNode("svg", { viewBox: `0 0 ${n + 8} ${n + 8}`, class: "qr", role: "img", "aria-label": "QR code with the phone link" });
  svg.append(svgNode("rect", { width: n + 8, height: n + 8, fill: "#fff" }), svgNode("path", { d, fill: "#000", "shape-rendering": "crispEdges" }));
  return svg;
}

async function loadPhoneLink(method = "GET", path = "api/phone-link") {
  try {
    const r = await shipdeskFetch(path, { method });
    const data = await r.json();
    state.phone = data;
    return data;
  } catch {
    state.phone = { ok: false, error: "Ship Desk isn't running. Turn it on with the switch at the top (or Ship Desk in the Start menu)." };
    return state.phone;
  }
}

// Tailscale's own pages (the phone app is installed from the store and signed in with the same account).
const TS_DOWNLOAD = "https://tailscale.com/download";
const TS_IPHONE = "https://apps.apple.com/app/tailscale/id1470499037";
const TS_ANDROID = "https://play.google.com/store/apps/details?id=com.tailscale.ipn";
const outLink = (href, text, cls = "") => el("a", { href, target: "_blank", rel: "noopener", class: cls, text });
const phoneExtra = { loginLink: "", enableLink: "", timer: 0 }; // links Tailscale handed out while the window is open

/** While Tailscale is being installed or signed in to, look again every few seconds. */
function pollPhone(on) {
  clearTimeout(phoneExtra.timer);
  if (!on) return;
  phoneExtra.timer = setTimeout(async () => {
    if (!$("#phone-dialog").open) return;
    await loadPhoneLink();
    renderPhone();
  }, 3000);
}

function renderPhone() {
  const box = $("#phone-body");
  const body = { replaceChildren: (...kids) => box.replaceChildren(...kids.filter(Boolean)) };
  const p = state.phone;
  if (!p) { body.replaceChildren(el("p", { class: "muted", text: "Checking…" })); return; }
  const ts = p.tailscale || {};
  const setup = ts.setup || {};
  const err = p.error ? el("div", { class: "msg error" }, el("p", { class: "msg-title", text: "That didn't work." }), el("p", { text: p.error })) : null;
  const again = el("button", { type: "button", class: "btn secondary", "data-phone": "check", text: "Check again" });
  const step = (n, text) => el("p", { class: "phone-step" }, el("strong", { text: `Step ${n} of 4: ` }), text);
  pollPhone(false);
  if (!p.tailscale) { body.replaceChildren(err || el("p", { text: "Ship Desk's window isn't running." }), el("div", { class: "row" }, again)); return; }
  if (!ts.installed) {
    const busy = setup.state === "downloading" || setup.state === "started";
    pollPhone(busy);
    body.replaceChildren(
      step(1, "Install Tailscale on this PC."),
      el("p", { text: "Your phone reaches this PC through Tailscale, a free private network between your own devices (nothing is opened to the internet)." }),
      setup.state === "downloading" ? el("p", { class: "msg info", text: "Downloading Tailscale's installer…" }) : null,
      setup.state === "started" ? el("div", { class: "msg info" },
        el("p", { class: "msg-title", text: "Tailscale's installer is open." }),
        el("p", { text: "Click through it (Windows asks for permission). This window moves on by itself when it's installed." })) : null,
      setup.state === "failed" ? el("div", { class: "msg error" }, el("p", { text: setup.error || "That didn't work." }),
        el("p", {}, "You can get it from ", outLink(TS_DOWNLOAD, "tailscale.com/download"), " instead.")) : null,
      err,
      el("div", { class: "row" },
        busy ? null : el("button", { type: "button", class: "btn primary", "data-phone": "install", text: "Install Tailscale on this PC" }),
        again),
      busy ? null : el("p", { class: "muted small" }, "Ship Desk downloads Tailscale's own installer and checks it is signed by Tailscale before starting it. Or get it yourself: ",
        outLink(TS_DOWNLOAD, "tailscale.com/download"), "."));
    return;
  }
  if (!ts.running) {
    const login = !ts.stopped;
    if (phoneExtra.loginLink) pollPhone(true);
    body.replaceChildren(
      step(2, login ? "Sign in to Tailscale on this PC." : "Connect Tailscale on this PC."),
      el("p", { text: login ? "Tailscale is free for personal use. Sign in with Google, Microsoft, Apple or GitHub, and use the same account on your phone later."
        : "Tailscale is installed and signed in, but switched off." }),
      phoneExtra.loginLink ? el("div", { class: "msg info" },
        el("p", { class: "msg-title", text: "Sign in on Tailscale's page:" }),
        el("p", {}, outLink(phoneExtra.loginLink, "Open Tailscale's sign-in page", "btn primary")),
        el("p", { class: "muted small", text: "This window moves on by itself once you've signed in (and connected the device, if Tailscale asks)." })) : null,
      err,
      el("div", { class: "row" },
        phoneExtra.loginLink ? null : el("button", { type: "button", class: "btn primary", "data-phone": "login", text: login ? "Sign in to Tailscale" : "Connect Tailscale" }),
        again));
    return;
  }
  if (!p.ready) {
    body.replaceChildren(
      step(3, "Switch on phone access."),
      el("p", { class: "muted" }, "This gives Ship Desk's phone page an address that only your own Tailscale devices can open (not the internet): ",
        el("code", { text: p.address || "" }), ". The rest of Ship Desk stays on this PC only."),
      el("p", { class: "muted small", text: "Tailscale puts this PC's name from that address in a public list of web certificates. Nobody can open it from outside your Tailscale devices, but a PC named after you shows your name there, so a plain PC name is better." }),
      phoneExtra.enableLink ? el("div", { class: "msg info" },
        el("p", { class: "msg-title", text: "One more thing: switch on secure addresses for your Tailscale network." }),
        el("p", { text: "Tailscale asks once per network. Open its page, click Enable, then come back and click Switch on phone access again." }),
        el("p", {}, outLink(phoneExtra.enableLink, "Open Tailscale's page", "btn secondary"))) : err,
      el("div", { class: "row" }, el("button", { type: "button", class: "btn primary", "data-phone": "on", text: "Switch on phone access" })));
    return;
  }
  setWelcome({ phone: true });
  body.replaceChildren(
    step(4, "Set up your phone."),
    el("div", { class: "phone-grid" },
      el("div", { class: "qr-box" }, qrSvg(p.link)),
      el("ol", { class: "phone-steps" },
        el("li", {}, "Install the ", el("strong", { text: "Tailscale" }), " app on your phone (", outLink(TS_IPHONE, "iPhone"), " or ",
          outLink(TS_ANDROID, "Android"), "), sign in with the same account as on this PC, and check it says Connected."),
        el("li", {}, "Open the ", el("strong", { text: "Camera" }), " app, point it at this code and tap the link that pops up."),
        el("li", {}, "On an iPhone, in Safari tap ", el("strong", { text: "Share → Add to Home Screen" }), " (on Android: Chrome's menu → Add to Home screen). Next time it's one tap, and it opens even with no signal."))),
    el("dl", { class: "phone-facts" },
      el("dt", { text: "Address" }), el("dd", {}, el("code", { text: p.address })),
      el("dt", { text: "Pairing code" }), el("dd", {}, el("code", { class: "pair-code", text: p.code }), el("span", { class: "muted small", text: " (type it on the phone if the QR code doesn't work)" }))),
    el("p", { class: "muted small", text: "Photos taken where the PC can't be reached (at the post office, or with the PC off) wait on the phone and are sent when Ship Desk is running again and you open the page." }),
    err,
    el("div", { class: "row" },
      el("button", { type: "button", class: "btn secondary", "data-phone": "folder", text: "Open the Photos folder" }),
      el("button", { type: "button", class: "link", "data-phone": "newcode", text: "New pairing code" }),
      el("button", { type: "button", class: "link danger", "data-phone": "off", text: "Switch off phone access" })));
}

export async function openPhone() {
  const dlg = $("#phone-dialog");
  state.phone = null;
  Object.assign(phoneExtra, { loginLink: "", enableLink: "" });
  renderPhone();
  if (!dlg.open) dlg.showModal();
  await loadPhoneLink();
  renderPhone();
  if (state.phone && state.phone.code) syncPhoneOrders(true);
  return state.phone;
}

async function phoneAction(what) {
  if (what === "check") { state.phone = null; renderPhone(); await loadPhoneLink(); }
  else if (what === "install") { await loadPhoneLink("POST", "api/tailscale-install"); }
  else if (what === "login") {
    const data = await loadPhoneLink("POST", "api/tailscale-login");
    phoneExtra.loginLink = (data && data.loginLink) || "";
  } else if (what === "on" || what === "off") {
    if (what === "off" && !window.confirm("Switch off phone access? The phone can't send photos until you switch it on again (photos it takes meanwhile wait on the phone).")) return;
    state.phone = null;
    renderPhone();
    const data = await loadPhoneLink("POST", `api/phone-access?on=${what === "on" ? 1 : 0}`);
    phoneExtra.enableLink = (data && data.enableLink) || "";
  } else if (what === "newcode") {
    if (!window.confirm("Make a new pairing code? Phones that were set up must scan the new QR code (their waiting photos are kept).")) return;
    await loadPhoneLink("POST", "api/phone-key");
  } else if (what === "folder") { openSavedFolder("photos"); return; }
  renderPhone();
}

let photoUrls = [];
function closePhotos() {
  for (const u of photoUrls) URL.revokeObjectURL(u);
  photoUrls = [];
}

// ---------- proof pack: one PDF per order for a claim or a buyer's question ----------

/**
 * The proof pack for one order: page 1 = the order, where it went, when its label was made and it shipped, the
 * tracking number (with its tracking page), when it went to TCGplayer; then every photo (contents, packed,
 * post office), one per page with the time it was taken. Saved in Saved\Proof packs. Returns the jsPDF doc.
 */
export async function proofPack(key) {
  const box = $("#proof-msg");
  const r = state.history[key] || { key, id: key.startsWith("paste:") || key.startsWith("mailer:") ? "" : key, name: "" };
  const ph = state.photos[key] || { photos: [] };
  if (box) showMsg(box, "info", "Making the proof pack…");
  // (The PDF itself is drawn by proofpack.js.)
  const { doc, shown, skipped } = await buildProofPack({ r, photos: ph.photos, kinds: PHOTO_KINDS, link: trackingLink(r),
    envelopeBarcode: isBarcodeTracking(r),
    fetchPhoto: (p) => shipdeskFetch(`api/photo?id=${encodeURIComponent(p.id)}&order=${encodeURIComponent(key)}`) });
  const name = fileName(["Proof pack", "Proof pack"], "pdf", [{ id: r.id, name: r.name }]);
  state.lastSave = savePdf(doc, name, "proof").then((res) => {
    if (box) showMsg(box, "ok", `Saved ${res.name}: the order and ${plural(shown, "photo")}.`,
      [...savedLines(res), skipped ? `${plural(skipped, "photo")} couldn't be put in the PDF (not a picture this browser can show).` : null]);
    return res;
  });
  return doc;
}

/** Turn a saved photo a quarter turn (deg = 90 right, -90 left) and save it over the old file. */
export async function rotatePhoto(p, key, img, deg) {
  if (!img.naturalWidth) return false;
  const c = document.createElement("canvas");
  c.width = img.naturalHeight;
  c.height = img.naturalWidth;
  const g = c.getContext("2d");
  g.translate(c.width / 2, c.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
  if (!blob) return false;
  try {
    const r = await shipdeskFetch(`api/photo-rotate?id=${encodeURIComponent(p.id)}&order=${encodeURIComponent(key)}`,
      { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
    if (!r.ok) { toast("Couldn't turn that photo."); return false; }
  } catch { toast("Ship Desk's window isn't running, so the photo can't be turned."); return false; }
  return true;
}

/** The photos window for one order (History → Photos). */
export async function openPhotos(key) {
  const r = state.history[key] || {};
  const ph = state.photos[key] || { photos: [] };
  const dlg = $("#photos-dialog");
  closePhotos();
  $("#photos-h").textContent = `Photos · ${r.id || r.name || key}${r.id && r.name ? " · " + r.name : ""}`;
  const groups = PHOTO_KINDS.map((k) => {
    const list = ph.photos.filter((p) => p.kind === k.id).sort((a, b) => String(a.taken).localeCompare(String(b.taken)));
    if (!list.length) return null;
    return el("section", { class: "photo-group" }, el("h3", { text: `${k.label} (${list.length})` }),
      el("div", { class: "photo-grid" }, list.map((p) => {
        const when = String(p.taken).replace("T", " ").slice(0, 16);
        const img = el("img", { alt: `${k.label} photo, ${when}`, loading: "lazy" });
        const a = el("a", { class: "photo-link", target: "_blank", rel: "noopener" }, img);
        const load = () => shipdeskFetch(`api/photo?id=${encodeURIComponent(p.id)}&order=${encodeURIComponent(key)}&t=${Date.now()}`)
          .then((res) => (res.ok ? res.blob() : null)).then((blob) => {
            if (!blob) return;
            const url = URL.createObjectURL(blob);
            photoUrls.push(url);
            img.src = url;
            a.href = url;
          }).catch(() => {});
        load();
        const turnable = /\.jpe?g$/i.test(String(p.file || ""));
        const turn = (deg) => el("button", { type: "button", class: "link turn", "aria-label": `Turn this photo ${deg < 0 ? "left" : "right"}`,
          title: `Turn ${deg < 0 ? "left" : "right"}`, text: deg < 0 ? "\u21ba" : "\u21bb",
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            try { if (await rotatePhoto(p, key, img, deg)) load(); } finally { e.currentTarget.disabled = false; }
          } });
        return el("figure", { class: "photo" }, a,
          el("figcaption", { class: "small muted" }, el("span", { text: when }), turnable ? el("span", { class: "turns" }, turn(-90), turn(90)) : null));
      })));
  }).filter(Boolean);
  $("#photos-body").replaceChildren(...(groups.length ? groups : [el("p", { class: "muted", text: "No photos for this order yet." })]),
    el("div", { class: "row" },
      el("button", { type: "button", class: "btn primary", text: "Make proof pack (PDF)", title: "One PDF with the order, its tracking and every photo, for a claim or a buyer question", onclick: () => proofPack(key) }),
      el("button", { type: "button", class: "btn secondary", text: "Open this order's photo folder", onclick: () => openSavedFolder("photos", key) })),
    el("div", { id: "proof-msg", class: "msg", role: "status", "aria-live": "polite", hidden: true }));
  if (!dlg.open) dlg.showModal();
  return groups.length;
}

function bindPhone() {
  $("#btn-phone").addEventListener("click", () => openPhone());
  $("[data-open-phone]").addEventListener("click", () => openPhone());
  $("#phone-body").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-phone]");
    if (b) phoneAction(b.dataset.phone);
  });
  for (const dlg of [$("#phone-dialog"), $("#photos-dialog")]) {
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  }
  $("#phone-dialog").addEventListener("close", () => { state.phone = null; pollPhone(false); refreshPhotos(); });
  $("#photos-dialog").addEventListener("close", closePhotos);
  // Pick up tracking numbers the phone scans, and (while History is on screen) the photos it sends.
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    takePhoneLinks();
    if (!$("#history-view").hidden) refreshPhotos();
  }, 20000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") takePhoneLinks(); });
  takePhoneLinks().then(() => fillBarcodesFromFolder()).catch(() => {});
}

function renderProfiles() {
  const pick = $("#profile-pick");
  pick.replaceChildren(...state.profiles.map((p) => el("option", { value: p.id, text: p.label || p.name || "Unnamed address" })));
  pick.value = state.activeProfile;
  $("#profile-del").disabled = state.profiles.length < 2;
  const p = activeProfile();
  const f = $("#return-form");
  for (const k of ["label", ...ADDRESS_FIELDS]) if (document.activeElement !== f.elements[k]) f.elements[k].value = p[k] || "";
}

function renderDesign() {
  const f = $("#design-form");
  const d = state.design;
  for (const k of ["accent", "font", "darkness", "note", "qrUrl", "slipMessage"]) if (document.activeElement !== f.elements[k]) f.elements[k].value = d[k] ?? "";
  f.elements.orderQr.checked = d.orderQr !== false;
  $("#note-count").textContent = `${(d.note || "").length} / 60`;
  const img = $("#logo-preview");
  img.hidden = !d.logo;
  if (d.logo) img.src = d.logo; else img.removeAttribute("src");
  $("#logo-remove").hidden = !d.logo;
  $("#btn-logo").textContent = d.logo ? "Change logo" : "Choose a logo";
}

function renderPlanForm() {
  const f = $("#plan-form");
  for (const k of Object.keys(DEFAULT_PLAN_SETTINGS)) {
    const input = f.elements[k];
    if (!input || document.activeElement === input) continue;
    if (input.type === "checkbox") input.checked = !!state.plan[k]; else input.value = state.plan[k];
  }
  const days = (Date.now() - Date.parse(RATES_EFFECTIVE + "T00:00:00")) / 864e5;
  $("#rates-note").textContent = `Stamp prices are USPS's from ${RATES_EFFECTIVE}.`
    + (days > 200 ? " That is a while ago, and USPS usually changes them in January and July: check usps.com and the Forever stamp value above." : "");
}

function renderSteps() {
  const done = { 1: state.orders.length > 0, 2: state.done[3], 3: state.done[3], 4: state.done[4] };
  for (const li of $$(".steps li")) {
    const n = Number(li.dataset.step);
    li.classList.toggle("done", !!done[n]);
  }
}

function renderBatchRow() {
  $("#batch-row").hidden = !state.orders.length;
  $("#batch-info").textContent = state.orders.length
    ? `${plural(state.orders.length, "order")} from ${state.fileName}, loaded ${whenText(state.batchAt)}. They stay here until you clear them or load new ones (${BATCH_DAYS} days at most).`
    : "";
}

export function renderAll() {
  renderSteps();
  renderWelcome();
  renderBatchRow();
  renderProfiles();
  renderTable();
  renderOutput();
  renderShip();
  renderHistory();
}

// ---------- wiring ----------

function buildStatic() {
  $("#filters").replaceChildren(...filterList.map((f) =>
    el("button", { type: "button", class: "filter", "data-filter": f.id, "aria-pressed": "false" }, f.label, " ", el("span", { class: "count" }))));
  $("#format").replaceChildren(...formatList.map((f) => el("option", { value: f.id, text: f.label || f.id })));
}

function bindTabs() {
  const tabs = $$('[role="tab"]');
  const pick = (tab) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      $("#" + t.getAttribute("aria-controls")).hidden = !on;
    }
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pick(t));
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const next = tabs[(i + d + tabs.length) % tabs.length];
      pick(next);
      next.focus();
    });
  });
}

function bindDrop() {
  const overlay = $("#drop-overlay");
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
  window.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; overlay.hidden = false; });
  window.addEventListener("dragover", (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  window.addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    overlay.hidden = true;
    handleFiles(e.dataTransfer.files);
  });
  const input = $("#file-input");
  $("#dropzone").addEventListener("click", () => input.click());
  input.addEventListener("change", () => { handleFiles(input.files); input.value = ""; });
}

function bindReturn() {
  const f = $("#return-form");
  let savedTimer = 0;
  f.addEventListener("input", (e) => {
    const p = activeProfile();
    const k = e.target.name;
    if (!k) return;
    p[k] = k === "state" ? e.target.value.toUpperCase() : e.target.value;
    if (k === "state" && e.target.value !== p[k]) e.target.value = p[k];
    const stored = save(KEYS.profiles, state.profiles);
    renderWelcome();
    if (k === "label" || k === "name") {
      const opt = $("#profile-pick").selectedOptions[0];
      if (opt) opt.textContent = p.label || p.name || "Unnamed address";
    }
    const msg = $("#return-saved");
    msg.textContent = stored ? "Saved on this PC." : "Saved for now. This browser blocks saving, so it will be gone next time.";
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { msg.textContent = ""; }, 2500);
    renderOutput();
  });
  $("#profile-pick").addEventListener("change", (e) => {
    state.activeProfile = e.target.value;
    save(KEYS.activeProfile, state.activeProfile);
    renderProfiles();
    renderOutput();
  });
  $("#profile-new").addEventListener("click", () => {
    const p = newProfile(`Address ${state.profiles.length + 1}`);
    state.profiles.push(p);
    state.activeProfile = p.id;
    save(KEYS.profiles, state.profiles);
    save(KEYS.activeProfile, p.id);
    renderProfiles();
    renderOutput();
    f.elements.label.focus();
    f.elements.label.select();
  });
  $("#profile-del").addEventListener("click", () => {
    if (state.profiles.length < 2) return;
    const p = activeProfile();
    if (!window.confirm(`Delete the return address "${p.label || p.name || "Unnamed"}"?`)) return;
    state.profiles = state.profiles.filter((x) => x.id !== p.id);
    state.activeProfile = state.profiles[0].id;
    save(KEYS.profiles, state.profiles);
    save(KEYS.activeProfile, state.activeProfile);
    renderProfiles();
    renderOutput();
  });
}

function bindSteps() {
  // Follow the section being read, even when the batch is long.
  const links = $$(".steps a");
  const sections = links.map((a) => $(a.hash));
  let pending = false;
  function markSection() {
    pending = false;
    if ($("#main").hidden) return;
    const edge = Math.max(100, window.innerHeight * .28);
    const end = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    const current = end ? links.length - 1 : Math.max(0, sections.findLastIndex((s) => s.getBoundingClientRect().top <= edge));
    links.forEach((a, i) => {
      if (i === current) a.setAttribute("aria-current", "step");
      else a.removeAttribute("aria-current");
    });
  }
  function scheduleMark() {
    if (!pending) requestAnimationFrame(markSection);
    pending = true;
  }
  window.addEventListener("scroll", scheduleMark, { passive: true });
  new ResizeObserver(scheduleMark).observe($("#main"));
}

function bindTable() {
  $("#filters").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-filter]");
    if (!b) return;
    setFilter(b.dataset.filter);
  });
  $("#orders-table tbody").addEventListener("change", (e) => {
    const id = e.target.dataset.id;
    if (!id) return;
    if (e.target.checked) state.selected.add(id); else state.selected.delete(id);
    keepBatch();
    e.target.closest("tr").classList.toggle("off", !e.target.checked);
    const rows = visibleOrders();
    const n = rows.filter((o) => state.selected.has(o.id)).length;
    $("#check-all").checked = n === rows.length;
    $("#check-all").indeterminate = n > 0 && n < rows.length;
    renderTotals(rows); // the stamp count is for what is ticked
    renderOutput();
  });
  $("#check-all").addEventListener("change", (e) => {
    for (const o of visibleOrders()) { if (e.target.checked) state.selected.add(o.id); else state.selected.delete(o.id); }
    keepBatch();
    renderTable();
    renderOutput();
  });
  const pf = $("#plan-form");
  pf.addEventListener("change", (e) => {
    const k = e.target.name;
    if (!k) return;
    if (e.target.type === "checkbox") state.plan[k] = e.target.checked;
    else {
      const v = parseFloat(e.target.value);
      if (!(v >= 0) || (k === "cardsPerToploader" && v < 1) || (k === "foreverValue" && v <= 0)) { e.target.value = state.plan[k]; return; }
      state.plan[k] = k === "cardsPerToploader" ? Math.round(v) : v;
    }
    savePlan();
    replan();
    renderAll();
  });
  $("#plan-reset").addEventListener("click", () => {
    state.plan = { ...DEFAULT_PLAN_SETTINGS };
    savePlan();
    renderPlanForm();
    replan();
    renderAll();
  });
}

/** Show only the orders matching a FILTERS id. */
export function setFilter(id) {
  state.filter = filterList.some((f) => f.id === id) ? id : "all";
  keepBatch();
  renderTable();
  renderOutput();
}

function bindOutput() {
  const f = $("#output-form");
  f.addEventListener("change", (e) => {
    const k = e.target.name;
    if (!k) return;
    state.output[k] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (k === "format" && ENVELOPE_FORMATS.includes(e.target.value)) state.output.envelopeFormat = e.target.value; // for useEnvelopeLabels
    save(KEYS.output, state.output);
    if (k === "format") setWelcome({ format: true });
    if (k === "slips") replan();
    renderAll();
  });
  const slipInput = $("#slip-input");
  $("#btn-slips").addEventListener("click", () => openSlipPicker());
  bindSlipPicker();
  slipInput.addEventListener("change", () => { if (slipInput.files[0]) loadSlipFile(slipInput.files[0]); slipInput.value = ""; });
  $("#btn-pdf").addEventListener("click", downloadPdf);
  $("#btn-open-folder").addEventListener("click", () => openSavedFolder());
  // The "Where files go" choice sits below the print bar, outside the form, so it has its own listener.
  $(".save-to").addEventListener("change", (e) => {
    if (e.target.id === "open-pdf") state.output.openPdf = e.target.checked;
    else if (e.target.name === "saveTo") state.output.saveTo = e.target.value === "downloads" ? "downloads" : "folder";
    else return;
    save(KEYS.output, state.output);
    renderOutput();
  });
  $("#btn-slip-pdf").addEventListener("click", downloadSlipsOnly);

  const d = $("#design-form");
  const onDesign = (e) => {
    const k = e.target.name;
    if (!k) return;
    state.design[k] = k === "darkness" ? Number(e.target.value) : e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (k === "note") $("#note-count").textContent = `${e.target.value.length} / 60`;
    save(KEYS.design, state.design);
  };
  d.addEventListener("input", onDesign);
  d.addEventListener("change", onDesign);
  const logoInput = $("#logo-input");
  $("#btn-logo").addEventListener("click", () => logoInput.click());
  logoInput.addEventListener("change", async () => {
    const file = logoInput.files[0];
    logoInput.value = "";
    if (!file) return;
    try {
      state.design.logo = await shrinkImage(file, 600);
      if (!save(KEYS.design, state.design)) toast("Logo added for now. This browser blocks saving, so it won't be kept.");
    } catch {
      toast("That picture couldn't be opened. Try a PNG or JPG.");
    }
    renderDesign();
  });
  $("#logo-remove").addEventListener("click", () => { state.design.logo = null; save(KEYS.design, state.design); renderDesign(); });
}

/** Read an image file and scale it down so it fits in storage: a PNG data URL. */
function shrinkImage(file, max) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = el("canvas", { width: String(Math.max(1, Math.round(img.naturalWidth * k))), height: String(Math.max(1, Math.round(img.naturalHeight * k))) });
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}

function bindShip() {
  $("#btn-paste").addEventListener("click", () => { const r = loadPastedText($("#paste-text").value); if (r.orders.length) jumpTo("#step2"); });
  $("#btn-sample").addEventListener("click", () => loadSample());
  $("#btn-clear-batch").addEventListener("click", () => {
    if (!state.orders.length || window.confirm("Take the loaded orders off this page? Your History and shipped marks stay. What is ticked, and the label order that pasted tracking numbers follow, is forgotten.")) clearBatch();
  });
  $("#btn-match").addEventListener("click", () => matchPasted($("#track-text").value));
  $("#import-again").addEventListener("change", (e) => { state.importAgain = e.target.checked; renderShipWarn(); });
  $("#btn-import-old").addEventListener("click", () => { state.importOld = true; renderShip(); });
  const list = $("#ship-list");
  list.addEventListener("change", (e) => {
    const id = e.target.dataset.id;
    if (!id) return;
    const row = e.target.closest(".ship-row");
    const box = row.querySelector('.ship-check input');
    if (e.target.classList.contains("trk-input")) {
      setTracking(id, e.target.value);
      const other = e.target.value.trim() && trackingElsewhere(e.target.value, id);
      if (other) showMsg($("#match-msg"), "warn", "Same tracking number on two orders", [alsoOn(e.target.value.trim(), other)]);
      const has = !!(state.shipped[id] && state.shipped[id].tracking);
      box.checked = has || !!(state.shipped[id] && state.shipped[id].shipped);
      box.disabled = has;
    } else {
      setShipped(id, e.target.checked);
    }
    renderTable();
    renderShipWarn();
  });
  $("#btn-import").addEventListener("click", downloadImportFile);
  $("#btn-pirate").addEventListener("click", downloadPirateShip);
}

// (There is no "clear shipped marks" and no "clear history" any more: on 2026-11-28 one click took every tracking
// number off History. A single order can still be removed or unticked on its row; anything bigger is brought back
// with "Bring back an earlier History".)

function registerWorker() {
  if (!/^https?:$/.test(location.protocol) || !("serviceWorker" in navigator) || window.top !== window) return;
  navigator.serviceWorker.register("sw.js").catch(() => { /* offline mode is a bonus; the app works without it */ });
  // sw.js takes over as soon as a new version is installed, but this page keeps running the old code until it is
  // reloaded (2026-11-19: labels were made with the old version after one reload). Say so, unless this is the first
  // visit (no old version was showing).
  const hadOne = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadOne) $("#reload-note").hidden = false; });
  $("#reload-now").addEventListener("click", () => location.reload());
}

let started = false;

/** Start the app on index.html. Returns the test/automation API (also window.shipdesk). */
/**
 * A second sideways scrollbar above a wide table (the user's wish 2026-11-26: no scrolling to the bottom of a long
 * History to reach the one under it). It mirrors the table box's own scrollbar and shows only while the table is
 * wider than its box.
 */
function addTopScrollbar(wrap) {
  const inner = el("div", { class: "top-scroll-inner" });
  const bar = el("div", { class: "top-scroll", "aria-hidden": "true" }, inner);
  wrap.before(bar);
  // Each side copies the other only when they differ, so the echo of a copied scroll stops at once.
  const follow = (from, to) => () => { if (Math.abs(to.scrollLeft - from.scrollLeft) >= 1) to.scrollLeft = from.scrollLeft; };
  bar.addEventListener("scroll", follow(bar, wrap));
  wrap.addEventListener("scroll", follow(wrap, bar));
  const fit = () => {
    const wide = wrap.scrollWidth > wrap.clientWidth + 1;
    bar.hidden = !wide;
    if (!wide) return;
    // The bar is as wide as the table's box (border included), so add the border: both then scroll the same distance.
    inner.style.width = `${wrap.scrollWidth + wrap.offsetWidth - wrap.clientWidth}px`;
    bar.scrollLeft = wrap.scrollLeft;
  };
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    const table = wrap.querySelector("table");
    if (table) ro.observe(table);
  } else window.addEventListener("resize", fit);
  fit();
  return bar;
}

export function init() {
  if (started) return api;
  started = true;
  if (window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
  loadSettings();
  buildStatic();
  bindTabs();
  bindDrop();
  bindReturn();
  bindSteps();
  bindTable();
  bindOutput();
  bindShip();
  bindHistory();
  for (const wrap of document.querySelectorAll(".table-wrap")) addTopScrollbar(wrap);
  bindPhone();
  bindPower();
  bindBackup();
  bindViews();
  renderPlanForm();
  renderDesign();
  renderAll();
  registerWorker();
  checkHistoryCopy();
  bindWelcome();
  loadBackup();
  checkUpdates();
  window.shipdesk = api;
  // The installer's "set up phone photos" opens the page at #phone.
  if (location.hash === "#phone") { window.history.replaceState(null, "", location.pathname + location.search); openPhone(); }
  // A bookmarked preview link must never overwrite a saved batch.
  if (!restoreBatch() && new URLSearchParams(location.search).has("sample")) loadSample(false);
  return api;
}

export const api = {
  state, init, loadCsvText, loadPastedText, setFilter, visibleOrders, printOrders, returnAddress, planSettings, useEnvelopeLabels,
  pdfOptions, buildPdf, downloadPdf, matchPasted, importFile, downloadImportFile, pirateFile, downloadPirateShip,
  renderAll, handleFiles, loadSlipFile, openSlipPicker, loadSlipFromFolder, fillBarcodesFromFolder, checkHealth, archiveOldPhotos, renderMoney, trackingElsewhere, today, restoreBatch, clearBatch, applyShipments,
  renderHistory, historyFile, showView, loadHistoryBackups, restoreHistoryBackup, openSavedFolder, openSavedFile,
  phoneOrders, syncPhoneOrders, refreshPhotos, takePhoneLinks, setOrderNumber, openPhone, openPhotos, rotatePhoto,
  power, checkPower, turnOff, setAutostart, loadBackup, setBackup, setBackupPlace, backupNow,
  renderWelcome, welcomeItems, setWelcome, checkUpdates, setUpdates, update,
  copyHistory, checkHistoryCopy, restoreHistoryCopy, keepThisHistory, proofPack,
};

if (document.querySelector("[data-shipdesk]")) init();
