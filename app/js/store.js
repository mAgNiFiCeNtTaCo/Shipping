// Saved settings for Ship Desk, kept in this browser's localStorage.
// Every call is guarded: when the browser blocks storage (private window, strict settings, full disk)
// the app keeps working with the values held in memory for this visit.

export const KEYS = {
  theme: "shipdesk.theme",
  palette: "shipdesk.palette",
  scenePaused: "shipdesk.scenePaused",
  profiles: "shipdesk.profiles",
  activeProfile: "shipdesk.activeProfile",
  design: "shipdesk.design",
  output: "shipdesk.output",
  plan: "shipdesk.plan",
  shipped: "shipdesk.shipped",
  history: "shipdesk.history",
  historyCopy: "shipdesk.historyCopy", // "on" once this browser's History is the one copied to Saved\History
  welcome: "shipdesk.welcome", // the first-run checklist: { hidden, format, sample, phone }
  updateSkip: "shipdesk.updateSkip", // a newer version the person said "Not now" to
  rows: "shipdesk.rows", // TCGplayer rows of every file loaded, by order # (full addresses): app.js ROW_DAYS
  money: "shipdesk.money", // the History page's fee rates and cost estimates the person changed (money.js)
  batch: "shipdesk.batch", // the loaded orders (file or pasted text) so a reload keeps them; app.js BATCH_DAYS
};

const memory = new Map(); // key -> JSON text written during this visit

function storage() {
  try { return window.localStorage || null; } catch { return null; }
}

function parse(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

/** The saved value for `key`, or `fallback` when nothing (readable) is saved. */
export function load(key, fallback) {
  if (memory.has(key)) return parse(memory.get(key), fallback);
  let text = null;
  try { const s = storage(); text = s ? s.getItem(key) : null; } catch { text = null; }
  return text == null ? fallback : parse(text, fallback);
}

/**
 * What the browser holds for `key` right now, not what this window last read or wrote: another Ship Desk window
 * or tab may have saved since. This window's own remembered value is refreshed with it.
 */
export function loadStored(key, fallback) {
  let text = null;
  try { const s = storage(); text = s ? s.getItem(key) : null; } catch { return load(key, fallback); }
  if (text == null) return fallback;
  memory.set(key, text);
  return parse(text, fallback);
}

// Called when a value couldn't be written to the browser (storage full or switched off): the page says so, because
// what is only in memory is gone with the next reload.
let failed = null;
export function onSaveFail(fn) { failed = fn; }
function tellFailed(key) {
  try { if (failed) failed(key); } catch { /* telling is a bonus */ }
  return false;
}

/** Save `value` (JSON). Returns true when it reached localStorage, false when only kept in memory. */
export function save(key, value) {
  let text;
  try { text = JSON.stringify(value); } catch { return false; }
  if (text === undefined) return remove(key);
  memory.set(key, text);
  try { const s = storage(); if (!s) return tellFailed(key); s.setItem(key, text); return true; } catch { return tellFailed(key); }
}

/** Forget a saved value. */
export function remove(key) {
  memory.delete(key);
  try { const s = storage(); if (!s) return false; s.removeItem(key); return true; } catch { return false; }
}
