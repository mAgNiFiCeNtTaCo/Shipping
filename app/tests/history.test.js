// History: history.js on its own, then the History page in the real app (iframe).
import { ok, eq } from "./runner.js";
import { parseCsv } from "../js/csv.js";
import { KEYS, load, save, remove } from "../js/store.js";
import { historyKey, recordPrinted, recordShipped, historyCounts, historyList, historyCsv, trackingUrl,
  HISTORY_CSV_HEADER, MAX_RECORDS, HISTORY_FILTERS, historyPeriod, historyPeriods } from "../js/history.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting for " + what);
    await sleep(25);
  }
}

const order = (id, extra = {}) => ({ id, name: "Buyer " + id, city: "Austin", state: "TX", zip: "78701", value: 12.5,
  itemCount: 2, orderDate: "10/20/2026", plan: { tag: "envelope" }, address1: "1 Secret St", ...extra });

const tests = {
  "printing records each order once, counts reprints and keeps no street address": async () => {
    const h = {};
    recordPrinted(h, [order("A-1"), order("A-2")], { format: "thermal4x6", when: "2026-10-20 09:00" });
    recordPrinted(h, [order("A-1")], { format: "avery5160", when: "2026-10-21 10:00" });
    eq(Object.keys(h).sort(), ["A-1", "A-2"]);
    eq(h["A-1"].printCount, 2);
    eq(h["A-1"].printedAt, "2026-10-20 09:00", "first time kept");
    eq(h["A-1"].lastPrintedAt, "2026-10-21 10:00");
    eq(h["A-1"].format, "avery5160");
    ok(!JSON.stringify(h).includes("Secret St"), "street address must not be stored");
    eq(h["A-2"].shipped, false);
  },
  "shipping updates the record, and works for orders never printed here": async () => {
    const h = {};
    recordPrinted(h, [order("B-1")], { when: "2026-10-20 09:00" });
    recordShipped(h, order("B-1"), { tracking: "9400100000000000000000", carrier: "USPS", shipped: true }, { when: "2026-10-20 15:00" });
    eq([h["B-1"].shipped, h["B-1"].tracking, h["B-1"].carrier, h["B-1"].shippedAt], [true, "9400100000000000000000", "USPS", "2026-10-20 15:00"]);
    recordShipped(h, order("B-2"), { shipped: true }, { when: "2026-10-20 16:00" });
    eq([h["B-2"].shipped, h["B-2"].printCount, h["B-2"].tracking], [true, 0, ""]);
    recordShipped(h, order("B-1"), null);
    eq([h["B-1"].shipped, h["B-1"].tracking, h["B-1"].shippedAt], [false, "", ""], "unmarked");
  },
  "pasted orders are keyed by name + ZIP, not P-001": async () => {
    eq(historyKey({ id: "P-001", name: "Ann Lee ", zip: "02127" }, "paste"), "paste:ann lee|02127");
    const h = {};
    recordPrinted(h, [{ id: "P-001", name: "Ann Lee", zip: "02127" }], { source: "paste" });
    recordPrinted(h, [{ id: "P-001", name: "Bo Kim", zip: "10001" }], { source: "paste" });
    eq(Object.keys(h).length, 2, "two different people, both P-001");
    eq(h["paste:ann lee|02127"].id, "", "pasted orders have no order number");
  },
  "filters, search, counts and newest-first order": async () => {
    const h = {};
    recordPrinted(h, [order("C-1")], { when: "2026-10-18 09:00" });
    recordPrinted(h, [order("C-2", { name: "Zed Quill", city: "Boston" })], { when: "2026-10-19 09:00" });
    recordPrinted(h, [order("C-3")], { when: "2026-10-20 09:00" });
    recordShipped(h, order("C-1"), { tracking: "1Z999AA10123456784", carrier: "UPS", shipped: true }, { when: "2026-10-21 09:00" });
    eq(historyCounts(h), { all: 3, printed: 3, waiting: 2, shipped: 1, notsent: 1 });
    eq(historyList(h).map((r) => r.id), ["C-1", "C-3", "C-2"], "C-1 shipped last, so newest");
    eq(historyList(h, { filter: "shipped" }).map((r) => r.id), ["C-1"]);
    eq(historyList(h, { filter: "waiting" }).map((r) => r.id), ["C-3", "C-2"]);
    eq(historyList(h, { search: "quill" }).map((r) => r.id), ["C-2"]);
    eq(historyList(h, { search: "boston" }).map((r) => r.id), ["C-2"]);
    eq(historyList(h, { search: "1z999" }).map((r) => r.id), ["C-1"]);
  },
  "two-week periods: the same as the Archive folders, and search, unshipped and not-sent look at every date": async () => {
    // (expected names from serve.py archive_period, so History and the Archive folders agree)
    eq(historyPeriod("2026-11-27 16:25").label, "2026-11-16 to 2026-11-29");
    eq(historyPeriod("2026-11-16").label, "2026-11-16 to 2026-11-29", "a period starts on its Monday");
    eq(historyPeriod("2026-11-15").label, "2026-11-02 to 2026-11-15", "and ends on the Sunday 13 days later");
    eq(historyPeriod("2024-01-01").label, "2024-01-01 to 2024-01-14");
    eq(historyPeriod("2023-12-31").label, "2023-12-18 to 2023-12-31", "before the first period too");
    eq(historyPeriod("2026-10-20").label, "2026-10-19 to 2026-11-01");
    eq(historyPeriod(""), null);
    const h = {};
    recordPrinted(h, [order("P-1")], { when: "2026-10-20 09:00" });          // old, shipped
    recordShipped(h, order("P-1"), { tracking: "", shipped: true }, { when: "2026-10-21 09:00" });
    recordPrinted(h, [order("P-2", { name: "Old Unshipped" })], { when: "2026-10-22 09:00" }); // old, not shipped
    recordPrinted(h, [order("P-3")], { when: "2026-11-27 10:00" });          // latest
    recordShipped(h, order("P-3"), { tracking: "", shipped: true }, { when: "2026-11-27 11:00" });
    const periods = historyPeriods(h);
    eq(periods.map((p) => [p.label, p.count]), [["2026-11-16 to 2026-11-29", 1], ["2026-10-19 to 2026-11-01", 2]], "newest first, with counts");
    eq(historyList(h, { period: "2026-11-16" }).map((r) => r.id), ["P-3"], "All: the latest two weeks only");
    eq(historyList(h, { period: "2026-10-19" }).map((r) => r.id), ["P-2", "P-1"], "an older period");
    eq(historyList(h, { period: "" }).length, 3, "every order");
    eq(historyList(h, { filter: "shipped", period: "2026-11-16" }).map((r) => r.id), ["P-3"], "Shipped follows the period");
    eq(historyList(h, { filter: "waiting", period: "2026-11-16" }).map((r) => r.id), ["P-2"], "unshipped: every date");
    eq(historyList(h, { search: "old unshipped", period: "2026-11-16" }).map((r) => r.id), ["P-2"], "search: every date");
    eq(historyList(h, { search: "P-1", period: "2026-11-16" }).map((r) => r.id), ["P-1"], "an order # from weeks ago");
  },

  "Not sent to TCGplayer yet: shipped orders with no import file, or still Ready to Ship on TCGplayer's list": async () => {
    const h = {};
    const ship = (id, when, extra = {}) => { recordShipped(h, order(id), { shipped: true }, { when }); Object.assign(h[id], extra); };
    ship("N-1", "2026-10-24 09:00"); // before this browser's first import file: sent some other way
    ship("N-2", "2026-10-25 09:00", { sentAt: "2026-10-25 10:00" });
    ship("N-3", "2026-10-25 12:00"); // waiting
    ship("N-4", "2026-10-25 12:00", { tcg: { status: "shipped", text: "Shipped - In Transit", at: "2026-10-26 00:08" } });
    ship("N-5", "2026-10-23 12:00", { sentAt: "2026-10-25 10:00", tcg: { status: "open", text: "Ready to Ship", at: "2026-10-26 00:08" } });
    ship("N-6", "2026-10-25 12:00", { sentAt: "2026-10-26 00:08", tcg: { status: "open", text: "Ready to Ship", at: "2026-10-26 00:08" } }); // sent the same minute
    recordPrinted(h, [order("N-7")], { when: "2026-10-25 12:00" }); // not shipped
    recordShipped(h, { name: "Pat Mailer", tracking: "9400111899223344550099" }, { tracking: "9400111899223344550099", shipped: true }, { source: "mailer", when: "2026-10-25 12:00" });
    ok(HISTORY_FILTERS.some((f) => f.id === "notsent" && /Not sent to TCGplayer/.test(f.label)), "filter offered");
    eq(historyList(h, { filter: "notsent" }).map((r) => r.id).sort(), ["N-3", "N-5"], "N-5: the list said Ready to Ship after its import file");
    eq(historyCounts(h).notsent, 2);
  },
  "money: sales, TCGplayer's fees, stamps, labels and what is left": async () => {
    const { moneySummary, orderMoney, shipsWithLabel } = await import("../js/money.js");
    const recs = [
      { source: "csv", id: "M-1", value: 10, items: 2, shippingPaid: 1.31, tag: "envelope", postage: 0.82 },
      { source: "csv", id: "M-2", value: 60, items: 1, shippingPaid: 0, tag: "tracking-required", tracking: "9400100000000000000001", labelCost: 4.5 },
      { source: "csv", id: "M-3", value: 300, items: 1, tag: "signature" }, // shipping paid not known; label + signature estimated
      { source: "csv", id: "M-4", value: 5, items: 1, shippingPaid: 1.31, tag: "envelope", tcg: { status: "canceled" } },
      { source: "mailer", key: "mailer:X1", value: 0, tracking: "9400100000000000000002" },
    ];
    const t = moneySummary(recs);
    eq([t.orders, t.cards, t.canceled, t.other, t.shippingUnknown], [3, 4, 1, 1, 1]);
    eq([t.sold, t.shippingPaid, t.fees, t.afterFees], [370, 1.31, 50.1, 321.21]);
    eq([t.envelopes, t.stamps, t.labels, t.labelsKnown, t.labelCost, t.supplies], [1, 0.82, 2, 1, 12.95, 0.9]);
    eq([t.shippingCosts, t.made], [14.67, 306.54]);
    eq([t.feesPct, t.costsPct, t.keptPct], [13.5, 17.4, 82.6], "shares of the 371.31 buyers paid");
    eq([moneySummary([]).feesPct, moneySummary([]).keptPct], [0, 0]);
    // The person's own rates and estimates.
    const mine = moneySummary(recs, { commissionPct: 0, processingPct: 0, processingFlat: 0, labelCost: 6, signatureCost: 0, envelopeSupplies: 0, packageSupplies: 0 });
    eq([mine.fees, mine.labelCost, mine.supplies, mine.made], [0, 10.5, 0, 371.31 - 0.82 - 10.5]);
    // Commission stops at $75 a product.
    eq(orderMoney({ source: "csv", value: 2000, items: 1, shippingPaid: 0 }).fees, 7500 + 5000 + 30);
    // An envelope with no kept postage gets the plan's stamps; TCGplayer's envelope barcode is not a bought label.
    eq(orderMoney({ source: "csv", value: 10, items: 2, tag: "envelope" }).stamps, 82);
    eq(shipsWithLabel({ tag: "tracking-recommended", tracking: "00123456789012345678" + "78701", barcode: "00123456789012345678" + "78701" }), false);
    eq(shipsWithLabel({ tag: "envelope", tracking: "9400100000000000000003" }), true, "a carrier's number = a label");
    eq(shipsWithLabel({ tag: "tracking-required" }), true);
    eq(moneySummary([]).made, 0);
  },
  "History keeps what the buyer paid for shipping and the stamps, and never loses them to a barer order": async () => {
    const h = {};
    recordPrinted(h, [order("S-1", { shippingPaid: 1.31, plan: { tag: "envelope", postage: 0.82 } }), order("S-2")], { when: "2026-10-20 09:00" });
    eq([h["S-1"].shippingPaid, h["S-1"].postage], [1.31, 0.82]);
    ok(!("shippingPaid" in h["S-2"]) && !("postage" in h["S-2"]), "not known stays different from $0");
    recordShipped(h, order("S-1"), { shipped: true }, { when: "2026-10-20 15:00" }); // (an order built from History has neither)
    eq([h["S-1"].shippingPaid, h["S-1"].postage], [1.31, 0.82]);
    recordPrinted(h, [order("S-1", { shippingPaid: 0, plan: { tag: "envelope", postage: 1.11 } })], { when: "2026-10-21 09:00" });
    eq([h["S-1"].shippingPaid, h["S-1"].postage], [0, 1.11], "a corrected file updates them");
  },
  "history CSV has a header row and one row per record": async () => {
    const h = {};
    recordPrinted(h, [order("D-1", { name: "O'Hara, Pat" })], { format: "thermal6x4", when: "2026-10-20 09:00" });
    const rows = parseCsv(historyCsv(historyList(h), { envelope: "Envelope OK" }));
    eq(rows[0], HISTORY_CSV_HEADER);
    eq(rows.length, 2);
    eq(rows[1][0], "D-1");
    eq(rows[1][1], "O'Hara, Pat", "comma kept inside quotes");
    eq(rows[1][7], "Envelope OK");
    eq(rows[1][11], "6x4 thermal (landscape)");
    eq(rows[1][12], "No");
  },
  "tracking links per carrier": async () => {
    eq(trackingUrl("9400 1000 0000", "USPS"), "https://tools.usps.com/go/TrackConfirmAction?tLabels=940010000000");
    ok(trackingUrl("1Z999AA10123456784", "UPS").includes("ups.com"));
    eq(trackingUrl("123", ""), "");
    eq(trackingUrl("", "USPS"), "");
  },
  "the oldest records are dropped past the limit": async () => {
    const h = {};
    const many = Array.from({ length: MAX_RECORDS + 3 }, (_, i) => order("E-" + String(i).padStart(5, "0")));
    many.forEach((o, i) => recordPrinted(h, [o], { when: `2026-10-20 ${String(Math.floor(i / 60) % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}` }));
    eq(Object.keys(h).length, MAX_RECORDS);
  },
};

// ---------- the History page in the real app ----------

const clearStore = () => { for (const k of Object.values(KEYS)) remove(k); };

async function openApp(hash = "", { folder = false } = {}) {
  const old = document.getElementById("history-frame");
  if (old) old.remove();
  const f = document.createElement("iframe");
  f.id = "history-frame";
  f.style.cssText = "width:1200px;height:900px;border:1px solid #999";
  f.src = "../index.html" + hash;
  document.body.append(f);
  const win = await waitFor(() => f.contentWindow && f.contentWindow.shipdesk && f.contentWindow, "the app to start", 20000);
  const saved = [];
  const Orig = win.jspdf.jsPDF;
  function Spy(...args) { const d = new Orig(...args); d.save = (name) => { saved.push({ name }); return d; }; return d; }
  Object.assign(Spy, Orig);
  Spy.API = Orig.API;
  win.jspdf = { ...win.jspdf, jsPDF: Spy };
  const click = win.HTMLAnchorElement.prototype.click;
  win.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, href: this.href }); else click.call(this); };
  if (!folder) win.shipdesk.state.output.saveTo = "downloads";
  return { win, doc: f.contentDocument, app: win.shipdesk, saved };
}

const sampleText = async () => (await fetch("../samples/tcgplayer-sample.csv")).text();
const visible = (n) => n && !n.hidden && !n.closest("[hidden]");

tests["app: Download PDF puts the printed orders in History; the header switch shows it"] = async () => {
  clearStore();
  const { doc, app, saved } = await openApp();
  ok(visible(doc.querySelector("#main")) && !visible(doc.querySelector("#history-view")), "starts on the main page");
  ok(doc.querySelector("#history-count").hidden, "no badge while the history is empty");
  app.loadCsvText(await sampleText(), "sample.csv");
  app.setFilter("tracked");
  doc.querySelector("#btn-pdf").click();
  eq(saved.filter((s) => /^Labels? \d{4}-/.test(s.name)).length, 1, "PDF saved");
  eq(Object.keys(app.state.history).length, 5, "5 tracked orders recorded");
  eq(doc.querySelector("#history-count").textContent, "5");
  eq(Object.keys(load(KEYS.history, {})).length, 5, "saved in browser storage");
  doc.querySelector("#view-history").click();
  await waitFor(() => visible(doc.querySelector("#history-view")), "History page");
  ok(!visible(doc.querySelector("#main")) && !visible(doc.querySelector(".steps")), "main page hidden");
  eq(doc.querySelectorAll("#history-table tbody tr[data-key]").length, 5);
  ok(doc.querySelector("#history-totals").textContent.includes("5 not shipped yet"));
  doc.querySelector("#view-ship").click();
  await waitFor(() => visible(doc.querySelector("#main")), "back to the main page");
};

tests["app: the History page adds up the money; Pirate Ship's label prices and your own rates change it"] = async () => {
  clearStore();
  const { win, doc, app } = await openApp();
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  const n = app.state.orders.length;
  await waitFor(() => Object.keys(app.state.history).length === n, "every order in History");
  doc.querySelector("#view-history").click();
  await waitFor(() => visible(doc.querySelector("#history-view")), "History page");
  const box = doc.querySelector("#money");
  ok(visible(box), "the money box shows");
  const rows = () => Object.fromEntries([...doc.querySelectorAll("#money-table tr")].map((tr) => [tr.querySelector("th").firstChild.textContent, tr.querySelector("td").textContent]));
  const dollars = (s) => Number(s.replace(/[^0-9.]/g, "")) * (s.startsWith("\u2212") ? -1 : 1);
  const sold = app.state.orders.reduce((a, o) => a + o.value, 0), paid = app.state.orders.reduce((a, o) => a + o.shippingPaid, 0);
  let r = rows();
  eq(Object.keys(r), ["Cards sold", "Shipping buyers paid", "TCGplayer fees", "After fees", "Stamps", "Tracked labels", "Shipping supplies", "Money made"]);
  eq([dollars(r["Cards sold"]), dollars(r["Shipping buyers paid"])], [Math.round(sold * 100) / 100, Math.round(paid * 100) / 100]);
  ok(dollars(r["TCGplayer fees"]) < 0 && dollars(r["Stamps"]) < 0 && dollars(r["Tracked labels"]) < 0, JSON.stringify(r));
  const t = app.renderMoney();
  eq(dollars(r["Money made"]), t.made);
  const subs = Object.fromEntries([...doc.querySelectorAll("#money-table tr")].map((tr) => [tr.querySelector("th").firstChild.textContent, (tr.querySelector(".sub") || {}).textContent || ""]));
  ok(subs["TCGplayer fees"].startsWith(`${t.feesPct}% of what buyers paid`), subs["TCGplayer fees"]);
  eq(subs["Money made"], `fees and shipping took ${t.costsPct}% of what buyers paid, you kept ${t.keptPct}%`);
  ok(t.feesPct > 10 && t.feesPct < t.costsPct && Math.abs(t.costsPct + t.keptPct - 100) < 0.01, JSON.stringify([t.feesPct, t.costsPct, t.keptPct]));
  eq(Math.round((t.sold + t.shippingPaid - t.fees - t.stamps - t.labelCost - t.supplies) * 100), Math.round(t.made * 100), "the lines add up");
  ok(/estimated at \$4\.75/.test(box.textContent) && !/Pirate Ship's price/.test(doc.querySelector("#money-table").textContent), "labels are estimates so far");
  ok(/older order/.test(box.textContent) === false, "the file said what every buyer paid");
  // A Pirate Ship label with its price: the order's real cost replaces the estimate.
  const tracked = app.state.orders.find((o) => o.plan.tracked);
  app.applyShipments({ shipments: [{ name: tracked.name, tracking: "9400100000000000000021", carrier: "USPS", cost: 9.4, created: "", status: "", orderId: "", zip: "" }], voided: 0 });
  eq(app.state.history[tracked.id].labelCost, 9.4);
  const t2 = app.renderMoney();
  eq([t2.labelsKnown, Math.round((t2.labelCost - t.labelCost) * 100)], [1, 940 - 475]);
  ok(/1 at Pirate Ship's price/.test(doc.querySelector("#money-table").textContent));
  // Own rates: no fees at all, kept for the next visit.
  const input = doc.querySelector("#money-form").elements.commissionPct;
  input.value = "0";
  input.dispatchEvent(new win.Event("change", { bubbles: true }));
  ok(dollars(rows()["TCGplayer fees"]) > dollars(r["TCGplayer fees"]), "lower fees");
  eq(load(KEYS.money, null), { commissionPct: 0 }, "only the changed value is saved");
  input.value = "-3";
  input.dispatchEvent(new win.Event("change", { bubbles: true }));
  eq(input.value, "0", "a bad value is put back");
  doc.querySelector("#money-reset").click();
  eq([app.state.money.commissionPct, load(KEYS.money, null)], [10.75, {}]);
  eq(dollars(rows()["TCGplayer fees"]), dollars(r["TCGplayer fees"]));
  clearStore();
};

tests["app: a window left open doesn't save its older History over what another window did"] = async () => {
  clearStore();
  const { win, doc, app } = await openApp();
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  const n = app.state.orders.length;
  await waitFor(() => Object.keys(app.state.history).length === n, "every order in History");
  const first = app.state.orders[0].id, second = app.state.orders[1].id;
  // Another window (this test page: the same browser storage) makes labels for two more orders, marks one of this
  // window's orders shipped with tracking, and removes one.
  const theirs = JSON.parse(localStorage.getItem(KEYS.history));
  recordPrinted(theirs, [order("W-1"), order("W-2")], { format: "thermalEnvelope", when: "2026-12-21 16:11" });
  recordShipped(theirs, order(first), { tracking: "9400100000000000000031", carrier: "USPS", shipped: true }, { when: "2026-12-21 17:00" });
  delete theirs[second];
  localStorage.setItem(KEYS.history, JSON.stringify(theirs));
  // The open window hears of it at once.
  await waitFor(() => app.state.history["W-1"] && app.state.history["W-2"], "the other window's orders in this one");
  eq([app.state.history[first].tracking, app.state.history[first].shipped, second in app.state.history], ["9400100000000000000031", true, false]);
  doc.querySelector("#view-history").click();
  await waitFor(() => /Buyer W-1/.test(doc.querySelector("#history-view").textContent), "them on the History page");
  // And when it didn't hear (the page was asleep): its next save still keeps them.
  const more = JSON.parse(localStorage.getItem(KEYS.history));
  recordPrinted(more, [order("W-3")], { format: "thermalEnvelope", when: "2026-12-22 00:27" });
  win.localStorage.setItem(KEYS.history, JSON.stringify(more)); // written from inside the window: it gets no "storage" event
  await sleep(150);
  ok(!app.state.history["W-3"], "this window hasn't heard of the third order");
  doc.querySelector("#view-ship").click();
  doc.querySelector("#btn-pdf").click(); // labels again here: History is saved
  await waitFor(() => app.state.history["W-3"], "the third order taken in before saving");
  const stored = JSON.parse(localStorage.getItem(KEYS.history));
  eq([!!stored["W-1"], !!stored["W-2"], !!stored["W-3"], second in stored], [true, true, true, true], "nothing of the other window's is lost; the order labelled again here is back");
  eq(stored[first].tracking, "9400100000000000000031");
  ok(stored[app.state.orders[2].id].printCount >= 2, "this window's own work is in too");
  clearStore();
};

tests["app: marking shipped in step 4 shows in History, and ticking in History updates step 4"] = async () => {
  clearStore();
  const { doc, app } = await openApp();
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  eq(Object.keys(app.state.history).length, 10);
  app.matchPasted("SAMPLE-0005 9400100000000000000000");
  const r5 = app.state.history["SAMPLE-0005"];
  eq([r5.shipped, r5.tracking, r5.carrier], [true, "9400100000000000000000", "USPS"]);
  app.showView("history");
  const row1 = doc.querySelector('#history-table tr[data-key="SAMPLE-0001"]');
  const box = row1.querySelector(".h-shipped");
  box.checked = true;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  ok(app.state.history["SAMPLE-0001"].shipped, "history record shipped");
  ok(app.state.shipped["SAMPLE-0001"] && app.state.shipped["SAMPLE-0001"].shipped, "step 4 shipped list updated too");
  const csv = parseCsv(app.importFile().csv);
  ok(csv.some((row) => row[0] === "SAMPLE-0001" && row.includes("Shipped")), "import file includes it");
  // A tracking number typed in History.
  const row2 = doc.querySelector('#history-table tr[data-key="SAMPLE-0002"]');
  const trk = row2.querySelector(".h-trk");
  trk.value = "1Z999AA10123456784";
  trk.dispatchEvent(new Event("change", { bubbles: true }));
  eq([app.state.history["SAMPLE-0002"].carrier, app.state.shipped["SAMPLE-0002"].tracking], ["UPS", "1Z999AA10123456784"]);
  ok(doc.querySelector('#history-table tr[data-key="SAMPLE-0002"] a[href*="ups.com"]'), "track link shown");
  // Filters and search.
  doc.querySelector('#history-filters button[data-filter="shipped"]').click();
  eq(doc.querySelectorAll("#history-table tbody tr[data-key]").length, 3, "3 shipped");
  doc.querySelector('#history-filters button[data-filter="all"]').click();
  const s = doc.querySelector("#history-search");
  s.value = "SAMPLE-0007";
  s.dispatchEvent(new Event("input", { bubbles: true }));
  eq([...doc.querySelectorAll("#history-table tbody tr[data-key]")].map((t) => t.dataset.key), ["SAMPLE-0007"]);
  s.value = "";
  s.dispatchEvent(new Event("input", { bubbles: true }));
};

tests["app: History survives a reload, opens from #history, downloads CSV, removes and clears"] = async () => {
  // Uses the history left by the previous test.
  ok(Object.keys(load(KEYS.history, {})).length >= 10, "history saved by the previous test");
  const { doc, app, saved, win } = await openApp("#history");
  ok(visible(doc.querySelector("#history-view")), "#history opens the History page");
  eq(doc.querySelectorAll("#history-table tbody tr[data-key]").length, 10);
  doc.querySelector("#btn-history-csv").click();
  const file = saved.find((s) => /^Ship Desk history \d{4}-\d{2}-\d{2} \d{2}-\d{2} - \d+ orders?\.csv$/.test(s.name));
  ok(file, "history CSV saved");
  const rows = parseCsv(await (await fetch(file.href)).text());
  eq(rows.length, 11, "header + 10 orders");
  win.confirm = () => true;
  doc.querySelector('#history-table tr[data-key="SAMPLE-0003"] .h-del').click();
  ok(!app.state.history["SAMPLE-0003"], "removed one");
  eq(doc.querySelectorAll("#history-table tbody tr[data-key]").length, 9);
  ok(!doc.querySelector("#btn-clear-history") && !app.clearHistory, "the whole History can't be cleared with one click");
  clearStore();
  document.getElementById("history-frame").remove();
};

// ---------- files saved into Ship Desk's Saved folder (tools/test.py points it at a throwaway folder) ----------

const savedBytes = async (rel) => {
  const r = await fetch("/__saved?rel=" + encodeURIComponent(rel));
  return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
};
const ascii = (bytes, n) => String.fromCharCode(...bytes.slice(0, n));

tests["saved folder: every file goes to its own subfolder, not to the browser's downloads"] = async () => {
  clearStore();
  const { doc, app, saved } = await openApp("", { folder: true });
  eq(app.state.output.saveTo, "folder", "the Saved folder is the default");
  ok(doc.querySelector('input[name="saveTo"][value="folder"]').checked, "radio shows it");
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  const pdf = await app.state.lastSave;
  eq(pdf.where, "folder");
  ok(/Labels[\\/]Labels \d{4}-\d{2}-\d{2} \d{2}-\d{2} - 10 orders - [^\\/]+ and \d+ more\.pdf$/.test(pdf.path), "labels path: " + pdf.path);
  eq(ascii(await savedBytes(pdf.path), 5), "%PDF-", "a real PDF was written");
  ok(doc.querySelector("#print-msg").textContent.includes(pdf.path), "message says where");
  ok(doc.querySelector("#print-msg .saved-where button"), "Open the folder button");
  // The PDF opens by itself (the test server only records it), and "Open it again" opens it once more.
  ok(pdf.opened, "server opened the PDF");
  const openedNow = async () => (await (await fetch("/__opened")).json()).opened;
  ok((await openedNow()).some((p) => p.endsWith(pdf.name)), "asked to open the saved PDF");
  ok(doc.querySelector("#open-pdf").checked, "Open each PDF box ticked by default");
  const before = (await openedNow()).length;
  ok(await app.openSavedFile("labels", pdf.name), "Open it again answered");
  eq((await openedNow()).length, before + 1, "opened once more");
  // Same name again: kept, not overwritten.
  doc.querySelector("#btn-pdf").click();
  const again = await app.state.lastSave;
  ok(again.name !== pdf.name, "second copy kept under its own name: " + again.name);
  eq(ascii(await savedBytes(pdf.path), 5), "%PDF-", "the first copy is still there");
  // CSVs go to their own folders.
  app.matchPasted("SAMPLE-0005 9400100000000000000000");
  doc.querySelector("#btn-import").click();
  const imp = await app.state.lastSave;
  ok(/TCGplayer import files[\\/]TCGplayer import \d{4}-/.test(imp.path), "import path: " + imp.path);
  ok(ascii(await savedBytes(imp.path), 7) === "Order #", "import file starts with the header");
  ok(!imp.opened, "CSV files aren't opened");
  doc.querySelector("#btn-pirate").click();
  ok(/Pirate Ship[\\/]Pirate Ship \d{4}-/.test((await app.state.lastSave).path), "Pirate Ship path");
  app.showView("history");
  doc.querySelector("#btn-history-csv").click();
  ok(/History[\\/]Ship Desk history \d{4}-/.test((await app.state.lastSave).path), "history path");
  eq(saved.length, 0, "nothing went through the browser's downloads");
  // Open the folder (the test server only records it).
  ok(await app.openSavedFolder("labels"), "open folder answered");
  const opened = (await (await fetch("/__opened")).json()).opened;
  ok(opened.some((p) => /Labels$/.test(p)), "asked to open the Labels folder");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["saved folder: switching to My Downloads uses the browser again, and it's remembered"] = async () => {
  clearStore();
  const { doc, app, saved, win } = await openApp("", { folder: true });
  const radio = doc.querySelector('input[name="saveTo"][value="downloads"]');
  radio.checked = true;
  radio.dispatchEvent(new win.Event("change", { bubbles: true }));
  eq(app.state.output.saveTo, "downloads");
  ok(doc.querySelector("#btn-open-folder").hidden, "no open-folder button for Downloads");
  eq(load(KEYS.output, {}).saveTo, "downloads", "saved setting");
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  eq((await app.state.lastSave).where, "downloads");
  eq(saved.length, 1, "browser download used");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["saved folder: the server refuses other websites and bad file names"] = async () => {
  const post = (url, headers = { "X-Ship-Desk": "1" }) => fetch(url, { method: "POST", headers, body: "x" });
  eq((await post("/api/save?kind=labels&name=a.pdf", {})).status, 403, "no X-Ship-Desk header");
  eq((await post("/api/save?kind=labels&name=..%2F..%2Fevil.pdf")).status, 400, "path in the name");
  eq((await post("/api/save?kind=labels&name=evil.exe")).status, 400, "only .pdf / .csv");
  eq((await post("/api/save?kind=windows&name=a.pdf")).status, 400, "unknown kind");
  eq((await post("/api/open-folder?kind=..")).status, 400, "unknown folder");
  eq((await post("/api/open-file?kind=labels&name=a.pdf", {})).status, 403, "open-file: no X-Ship-Desk header");
  eq((await post("/api/open-file?kind=labels&name=..%2F..%2Fevil.pdf")).status, 400, "open-file: path in the name");
  eq((await post("/api/open-file?kind=import&name=a.csv")).status, 400, "open-file: only PDFs");
  eq((await post("/api/open-file?kind=labels&name=not-there.pdf")).status, 404, "open-file: missing file");
};

// "+ Add TCGplayer packing slips" lists the Packing slips folder (the user's wish 2026-11-27).
const putSlip = async (name, body) => {
  const r = await fetch(`/api/save?kind=slips&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "X-Ship-Desk": "1" }, body });
  ok(r.ok, "saved " + name);
  return (await r.json()).name;
};
const slipStamp = () => new Date().toISOString().replace(/\D/g, "").slice(0, 14) + String(Math.random()).slice(2, 6);

tests["packing slip list: the server lists TCGplayer's slip PDFs newest first and hands one out"] = async () => {
  const stamp = slipStamp();
  const older = await putSlip(`TCGplayer_PackingSlips_${stamp}_a.pdf`, "%PDF-older");
  await new Promise((r) => setTimeout(r, 30));
  const newer = await putSlip(`TCGplayer_PackingSlips_${stamp}_b.pdf`, "%PDF-newer");
  const own = await putSlip(`Packing slips 2026-11-27 10-15 - 2 orders - Test ${stamp}.pdf`, "%PDF-own");
  const list = await (await fetch("/api/slip-files", { headers: { "X-Ship-Desk": "1" } })).json();
  const names = list.files.map((f) => f.name);
  ok(names.indexOf(newer) >= 0 && names.indexOf(newer) < names.indexOf(older), "newest first: " + names.join(", "));
  ok(!names.includes(own), "Ship Desk's own slip PDFs are left out");
  ok(/Packing slips$/.test(list.folder), "says which folder: " + list.folder);
  const get = (q, headers = { "X-Ship-Desk": "1" }) => fetch(`/api/slip-file?name=${q}`, { headers });
  const r = await get(encodeURIComponent(newer));
  eq([r.status, r.headers.get("Content-Type"), await r.text()], [200, "application/pdf", "%PDF-newer"], "hands out the file");
  eq((await get(encodeURIComponent(newer), {})).status, 403, "only Ship Desk's own page");
  eq((await fetch(`/api/slip-files`)).status, 403, "the list too");
  eq((await get("..%2F..%2Fserve.py")).status, 400, "no paths");
  eq((await get("..%5CHistory%5Cx.pdf")).status, 400, "no Windows paths");
  eq((await get("a.exe")).status, 400, "only PDFs");
  eq((await get("not-there.pdf")).status, 404, "missing file");
};

tests["packing slip list: the button shows the folder's slips and loads the one picked"] = async () => {
  clearStore();
  const { doc, app } = await openApp("", { folder: true });
  doc.querySelector("#btn-slips").click();
  await waitFor(() => !doc.querySelector("#slip-msg").hidden, "the no-orders message");
  ok(!doc.querySelector("#slips-dialog").open, "no list before the orders are in");
  ok(/orders first/.test(doc.querySelector("#slip-msg").textContent), "asks for the orders first");
  app.loadCsvText(await sampleText(), "sample.csv");
  const name = await putSlip(`TCGplayer_PackingSlips_${slipStamp()}.pdf`, new Blob([app.buildPdf().output("arraybuffer")]));
  doc.querySelector("#btn-slips").click();
  await waitFor(() => doc.querySelector("#slips-dialog").open && doc.querySelector('#slips-body input[name="slip-pick"]'), "the slip list");
  const first = doc.querySelector('#slips-body input[name="slip-pick"]');
  eq([first.value, first.checked], [name, true], "the newest slip comes first, already picked");
  ok(doc.querySelector('#slips-body [data-slip="browse"]'), "a way to pick a file somewhere else");
  doc.querySelector('#slips-body [data-slip="load"]').click();
  await waitFor(() => app.state.slips && app.state.slips.fileName === name && Object.keys(app.state.slips.byOrder).length >= 5, "the picked slip to be read");
  ok(!doc.querySelector("#slips-dialog").open, "the list closes");
  ok(/Found slips for/.test(doc.querySelector("#slip-msg").textContent), "says what it found");
  doc.querySelector("#btn-slips").click();
  await waitFor(() => doc.querySelector("#slips-dialog").open && doc.querySelector('#slips-body input[name="slip-pick"]'), "the list again");
  ok(/loaded now/.test(doc.querySelector("#slips-body .slip-row small").textContent), "marks the slip that's loaded");
  doc.querySelector('#slips-dialog [data-close]').click();
  ok(!doc.querySelector("#slips-dialog").open, "closes");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["history page: opens on the last 14 days, the menu picks an older two weeks, and search finds any date"] = async () => {
  clearStore();
  const hist = {};
  recordPrinted(hist, [order("OLD-1", { name: "Wilma Oldfield" })], { when: "2026-10-20 09:00" });
  recordShipped(hist, order("OLD-1", { name: "Wilma Oldfield" }), { tracking: "", shipped: true }, { when: "2026-10-21 09:00" });
  // (NEW-1 is from the day before yesterday: "the last 14 days" is counted from the real today)
  const p = (n) => String(n).padStart(2, "0"), d = new Date(Date.now() - 2 * 864e5);
  const recent = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  recordPrinted(hist, [order("NEW-1")], { when: recent + " 10:00" });
  recordShipped(hist, order("NEW-1"), { tracking: "", shipped: true }, { when: recent + " 11:00" });
  save(KEYS.history, hist);
  const { doc, app, win } = await openApp("#history");
  await waitFor(() => doc.querySelector("#history-table tbody tr[data-key]"), "the History table");
  const keys = () => [...doc.querySelectorAll("#history-table tbody tr[data-key]")].map((tr) => tr.dataset.key);
  eq(keys(), ["NEW-1"], "only the last 14 days");
  const sel = doc.querySelector("#history-period");
  eq([sel.value, sel.options[0].textContent], ["recent", "Last 14 days (1 order)"], "the menu opens on the last 14 days");
  ok([...sel.options].some((o) => /^2026-10-19 to 2026-11-01 \(1 order\)$/.test(o.textContent)), "and lists the older two-week blocks");
  ok(/Every order \(2 orders\)/.test(sel.options[sel.options.length - 1].textContent), "and every order");
  sel.value = "2026-10-19";
  sel.dispatchEvent(new win.Event("change", { bubbles: true }));
  eq(keys(), ["OLD-1"], "an older period");
  sel.value = "";
  sel.dispatchEvent(new win.Event("change", { bubbles: true }));
  eq(keys().length, 2, "every order");
  sel.value = "recent";
  sel.dispatchEvent(new win.Event("change", { bubbles: true }));
  eq(keys(), ["NEW-1"], "back to the last 14 days");
  const search = doc.querySelector("#history-search");
  search.value = "oldfield";
  search.dispatchEvent(new win.Event("input", { bubbles: true }));
  eq(keys(), ["OLD-1"], "search finds an order from weeks ago");
  ok(sel.disabled && /every order/i.test(doc.querySelector("#history-period-note").textContent), "and says it searches every date");
  ok(app.state.history["OLD-1"], "nothing was removed");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["import file: an order shipped weeks ago and never sent is named in step 4, and goes in on request"] = async () => {
  clearStore();
  const p = (n) => String(n).padStart(2, "0");
  const day = (ago) => { const d = new Date(Date.now() - ago * 864e5); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const hist = {};
  recordShipped(hist, order("OLD-9"), { tracking: "", shipped: true }, { when: day(20) + " 09:00" });
  recordShipped(hist, order("NEW-9"), { tracking: "", shipped: true }, { when: day(1) + " 09:00" });
  save(KEYS.history, hist);
  const { doc, app } = await openApp("");
  await waitFor(() => visible(doc.querySelector("#ship-old")), "the note about the old order");
  ok(/1 order shipped more than 14 days ago was never put in an import file.*OLD-9/.test(doc.querySelector("#ship-old-text").textContent), doc.querySelector("#ship-old-text").textContent);
  eq(app.importFile().included.map((i) => i.id), ["NEW-9"], "left out, as before");
  ok(/1 shipped/.test(doc.querySelector("#today-line").textContent) === false && /2 shipped orders not sent to TCGplayer yet/.test(doc.querySelector("#today-line").textContent), doc.querySelector("#today-line").textContent);
  doc.querySelector("#btn-import-old").click();
  eq(app.importFile().included.map((i) => i.id), ["NEW-9", "OLD-9"], "in on request");
  ok(!visible(doc.querySelector("#ship-old")), "note gone");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["envelope tracking: an order shipped without its barcode number gets it from the slip in the Packing slips folder"] = async () => {
  clearStore();
  const { encodeImb } = await import("../js/imb.js");
  const { jsPDF } = window.jspdf;
  const slip = new jsPDF({ unit: "pt", format: "letter" });
  slip.setFontSize(11);
  slip.text("Order Number: ENV-77", 56, 60);
  slip.text(encodeImb("00310123456900000077", "787011234"), 80, 222);
  slip.text(["Buyer ENV-77", "1 EXAMPLE ST", "AUSTIN, TX 78701-1234"], 80, 236, { lineHeightFactor: 1.4 });
  slip.setFontSize(8); slip.text("Fold Line", 306, 312);
  await putSlip(`TCGplayer_PackingSlips_${slipStamp()}.pdf`, new Blob([slip.output("arraybuffer")]));
  // Labels made and marked shipped (a post office photo) before History kept barcode numbers; one more with no slip.
  const p = (n) => String(n).padStart(2, "0"), d = new Date(Date.now() - 864e5);
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const hist = {};
  for (const id of ["ENV-77", "ENV-78"]) {
    recordPrinted(hist, [order(id)], { format: "thermalEnvelope", when: day + " 09:00" });
    recordShipped(hist, order(id), { tracking: "", shipped: true }, { when: day + " 15:00" });
  }
  save(KEYS.history, hist);
  const { doc, app } = await openApp("#history");
  await waitFor(() => /Found the envelope barcode/.test(doc.querySelector("#history-msg").textContent), "the barcode number to be found");
  const r = app.state.history["ENV-77"];
  eq([r.tracking, r.barcode, r.carrier], ["00310123456900000077787011234", "00310123456900000077787011234", "USPS"]);
  eq(app.state.history["ENV-78"].tracking, "", "no slip, no number");
  ok(/Found the envelope barcode number for 1 order.*1 order still without/.test(doc.querySelector("#history-msg").textContent), doc.querySelector("#history-msg").textContent);
  ok(/Track on TCGplayer/.test(doc.querySelector('#history-table tr[data-key="ENV-77"]').textContent), "the row links to TCGplayer's tracking page");
  doc.querySelector("#btn-fill-barcodes").click();
  await waitFor(() => /No barcode numbers found/.test(doc.querySelector("#history-msg").textContent), "the button says nothing more was found");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["health check: the History page lists what Ship Desk checks, and speaks up by itself only when something is wrong"] = async () => {
  clearStore();
  eq((await fetch("/api/health")).status, 403, "only Ship Desk's own page");
  const h = await (await fetch("/api/health", { headers: { "X-Ship-Desk": "1" } })).json();
  eq(h.checks.map((c) => c.id).filter((id) => id !== "damaged"), ["disk", "photos", "links", "phone", "backup", "history"]);
  ok(typeof h.photos === "number" && /GB free/.test(h.checks[0].text), JSON.stringify(h.checks[0]));
  const { doc } = await openApp("#history");
  await waitFor(() => visible(doc.querySelector("#health-row")) && doc.querySelector("#health-text").textContent, "the health line");
  doc.querySelector("#btn-health").click();
  await waitFor(() => visible(doc.querySelector("#health-box")) && doc.querySelectorAll("#health-box li, #health-box p").length >= 5, "every check listed: " + doc.querySelector("#health-box").textContent);
  ok(/free on the drive with your Saved folder/.test(doc.querySelector("#health-box").textContent), doc.querySelector("#health-box").textContent);
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["opening Ship Desk: pick the browser, and its own window where the browser can do that"] = async () => {
  clearStore();
  const H = { "X-Ship-Desk": "1" };
  eq((await fetch("/api/open-mode", { method: "POST" })).status, 403, "only Ship Desk's own page");
  eq((await fetch("/api/open-mode?browser=Nope", { method: "POST", headers: H })).status, 400, "a browser this PC doesn't have");
  const { doc, win } = await openApp("#history");
  await waitFor(() => visible(doc.querySelector("#open-row")), "the row on the History page");
  const sel = doc.querySelector("#open-browser"), box = doc.querySelector("#open-window");
  eq([...sel.options].map((o) => o.textContent), ["Windows' default browser (Edge Test)", "Edge Test", "Opera Test"]);
  eq([sel.value, box.checked, box.disabled], ["default", false, false], "a tab in the default browser to start with");
  const pick = async (v) => { sel.value = v; sel.dispatchEvent(new win.Event("change", { bubbles: true })); await waitFor(() => win.shipdesk && doc.querySelector("#open-text").textContent.includes(v === "OperaTest" ? "Opera Test" : "Edge Test"), "the choice " + v); };
  await pick("OperaTest");
  ok(box.disabled && /Opera Test can't open a page in its own window/.test(doc.querySelector("#open-text").textContent), doc.querySelector("#open-text").textContent);
  doc.querySelector("#open-now").click();
  await waitForServer(async () => ((await (await fetch("/__opened")).json()).opened || []).some((x) => x === "SHOW tab Opera Test"), "a tab in the chosen browser");
  await pick("EdgeTest");
  box.click();
  await waitFor(() => /opens its own Edge Test window/.test(doc.querySelector("#open-text").textContent), "own window: " + doc.querySelector("#open-text").textContent);
  doc.querySelector("#open-now").click();
  await waitForServer(async () => ((await (await fetch("/__opened")).json()).opened || []).some((x) => x === "SHOW window Edge Test"), "its own window");
  const kept = await (await fetch("/api/open-mode", { headers: H })).json();
  eq([kept.browser, kept.window], ["EdgeTest", true], "remembered");
  await fetch("/api/open-mode?browser=default&window=0", { method: "POST", headers: H });
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["saved folder: unticking 'Open each PDF' saves without opening, and it's remembered"] = async () => {
  clearStore();
  const { doc, app, win } = await openApp("", { folder: true });
  const box = doc.querySelector("#open-pdf");
  box.checked = false;
  box.dispatchEvent(new win.Event("change", { bubbles: true }));
  eq(load(KEYS.output, {}).openPdf, false, "saved setting");
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  const pdf = await app.state.lastSave;
  eq(pdf.where, "folder");
  ok(!pdf.opened, "not opened");
  eq(doc.querySelector("#print-msg .open-file").textContent, "Open it", "Open it button still there");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["slips in label order: always starts unticked, even if an older version saved it ticked"] = async () => {
  clearStore();
  save(KEYS.output, { slipsInLabelOrder: true, saveTo: "downloads" });
  const { doc, app } = await openApp();
  eq(app.state.output.slipsInLabelOrder, false, "setting starts off");
  ok(!doc.querySelector("#slip-order").checked, "box unticked");
  clearStore();
  document.getElementById("history-frame").remove();
};

tests["history: a wide table gets a second scrollbar on top that moves with it"] = async () => {
  clearStore();
  const { doc, app, win } = await openApp("", { folder: true });
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  await app.state.lastSave;
  app.showView("history");
  const frame = document.getElementById("history-frame");
  const table = doc.querySelector("#history-table");
  const wrap = table.closest(".table-wrap");
  table.style.minWidth = "2000px"; // wider than the 1200 px window, whatever the columns hold
  const bar = wrap.previousElementSibling;
  ok(bar && bar.classList.contains("top-scroll"), "bar sits right above the table");
  await waitFor(() => !bar.hidden && wrap.scrollWidth > wrap.clientWidth, "bar shows for a wide table");
  eq(bar.scrollWidth - bar.clientWidth, wrap.scrollWidth - wrap.clientWidth, "both scroll the same distance");
  bar.scrollLeft = 120;
  await waitFor(() => wrap.scrollLeft === 120, "table followed the top bar");
  wrap.scrollLeft = 40;
  await waitFor(() => bar.scrollLeft === 40, "top bar followed the table");
  table.style.minWidth = "";
  await waitFor(() => bar.hidden, "bar goes away once the table fits");
  clearStore();
  frame.remove();
};

tests["security: the History CSV keeps buyer names that look like formulas as text (other files stay exact)"] = async () => {
  const h = {};
  recordPrinted(h, [order("F-1", { name: "=HYPERLINK(\"http://x\",\"hi\")" }), order("F-2", { name: "+1 Plus" }), order("F-3", { name: "@Pat" }),
    order("F-4", { name: "-Dash" }), order("F-5", { name: "Normal Name" })], { when: "2026-10-25 10:00" });
  const rows = parseCsv(historyCsv(historyList(h)));
  const names = Object.fromEntries(rows.slice(1).map((r) => [r[0], r[1]]));
  eq(names["F-1"], "'=HYPERLINK(\"http://x\",\"hi\")", "formula kept as text");
  eq([names["F-2"], names["F-3"], names["F-4"], names["F-5"]], ["'+1 Plus", "'@Pat", "'-Dash", "Normal Name"]);
  ok(rows.slice(1).every((r) => r[5] === "12.50"), "numbers untouched");
  const { toCsv } = await import("../js/csv.js");
  eq(toCsv([["=SUM(A1)", "-5", "x"]]), "=SUM(A1),-5,x\r\n", "files for TCGplayer / Pirate Ship stay exact");
};

tests["copy on the PC: a cleared browser is offered the saved History; a linked browser keeps the copy current"] = async () => {
  const PC = { "X-Ship-Desk": "1" };
  const copy = async () => (await fetch("/api/history-copy", { headers: PC })).json();
  const put = (history) => fetch("/api/history-copy", { method: "POST", headers: { ...PC, "Content-Type": "application/json" }, body: JSON.stringify({ history }) });
  eq((await fetch("/api/history-copy")).status, 403, "only Ship Desk's own page reads it");
  eq((await fetch("/api/history-copy", { method: "POST", body: "{}" })).status, 403, "or writes it");
  eq((await fetch("/api/history-copy", { method: "POST", headers: PC, body: "[]" })).status, 400, "not a History list: refused");
  eq((await fetch("/api/history-copy", { method: "POST", headers: PC, body: JSON.stringify({ history: { a: 1 } }) })).status, 400, "records must be objects");
  // A copy from before: two orders, one shipped with tracking.
  const h = {};
  recordPrinted(h, [order("C-1"), order("C-2")], { format: "thermal4x6", when: "2026-10-22 10:00" });
  recordShipped(h, order("C-2"), { tracking: "9400100000000000000222", carrier: "USPS", shipped: true }, { when: "2026-10-22 16:00" });
  ok((await put(h)).ok, "copy written");
  eq((await copy()).count, 2);
  // This browser lost its History (cleared): it's asked, and doesn't overwrite the copy meanwhile.
  clearStore();
  let { doc, app, win } = await openApp("#history");
  await waitFor(() => visible(doc.querySelector("#history-copy")), "the offer");
  ok(doc.querySelector("#history-copy-text").textContent.includes("2 orders"), doc.querySelector("#history-copy-text").textContent);
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click(); // a change before answering
  await sleep(1200);
  eq((await copy()).count, 2, "the copy wasn't overwritten by the cleared browser");
  doc.querySelector("#btn-history-restore").click();
  await waitFor(() => !visible(doc.querySelector("#history-copy")) && app.state.history["C-2"], "the restore");
  ok(app.state.history["C-1"] && Object.keys(app.state.history).length === 12, "both: the copy's 2 + this browser's 10");
  eq(app.state.shipped["C-2"] && app.state.shipped["C-2"].tracking, "9400100000000000000222", "step 4's shipped list rebuilt");
  await waitForServer(async () => (await copy()).count === 12, "the copy to follow");
  ok(doc.querySelector("#history-totals").textContent.includes("copy in Saved\\History"), "History says where the copy is");
  // Reopened: linked, nothing to ask.
  ({ doc, app, win } = await openApp("#history"));
  await sleep(600);
  ok(!visible(doc.querySelector("#history-copy")), "no offer for the linked browser");
  // Tracking lost in this browser (as when every mark was cleared at once, 2026-11-28): the saved copy from before is
  // put aside by itself, the browser is offered it back at its next start, and "Bring back an earlier History" lists it.
  for (const id of ["SAMPLE-0001", "SAMPLE-0002", "SAMPLE-0003", "SAMPLE-0004"]) Object.assign(app.state.history[id], { shipped: true, shippedAt: "2026-10-23 10:00" });
  ok((await put(app.state.history)).ok, "four more shipped");
  const tracked = Object.values(app.state.history).filter((r) => r.shipped).length;
  for (const r of Object.values(app.state.history)) Object.assign(r, { shipped: false, shippedAt: "", tracking: "", carrier: "" });
  for (const id of Object.keys(app.state.shipped)) delete app.state.shipped[id];
  ok((await put(app.state.history)).ok, "the emptied History reaches the server");
  const backups = (await (await fetch("/api/history-backups", { headers: { "X-Ship-Desk": "1" } })).json()).backups;
  const kept = backups.find((b) => /lost shipped or tracking/.test(b.name));
  ok(kept && kept.shipped === tracked && kept.named, "the copy from before is kept under its own name: " + JSON.stringify(backups.slice(0, 2)));
  win.confirm = () => true;
  doc.querySelector("#btn-history-backups").click();
  await waitFor(() => doc.querySelector(`#history-backups button[data-backup="${kept.name}"]`), "the backup in the list");
  doc.querySelector(`#history-backups button[data-backup="${kept.name}"]`).click();
  await waitFor(() => app.state.history["C-2"].tracking === "9400100000000000000222", "the tracking number back");
  eq([Object.values(app.state.history).filter((r) => r.shipped).length, app.state.shipped["C-2"].tracking], [tracked, "9400100000000000000222"], "every shipped mark is back, step 4 too");
  // Tracking changes in memory first. The success message follows the server save.
  await waitFor(() => /History brought back from the backup/.test(doc.querySelector("#history-msg").textContent), "restore confirmation");
  eq((await copy()).history["C-2"].tracking, "9400100000000000000222", "restored tracking saved on disk");
  // Another browser with its own, different History: Keep makes it the copy.
  ok((await put(h)).ok);
  clearStore();
  ({ doc, app, win } = await openApp("#history"));
  app.loadCsvText(await sampleText(), "sample.csv");
  app.setFilter("tracked");
  doc.querySelector("#btn-pdf").click();
  app.checkHistoryCopy();
  await waitFor(() => visible(doc.querySelector("#history-copy")), "the offer (different History)");
  win.confirm = () => true;
  doc.querySelector("#btn-history-keep").click();
  await waitForServer(async () => (await copy()).count === 5, "this browser's 5 orders to become the copy");
  ok(!visible(doc.querySelector("#history-copy")), "offer gone");
  document.getElementById("history-frame").remove();
  clearStore();
};

// waitFor checks right away; this one waits for checks that have to ask the server.
async function waitForServer(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error("timed out waiting for " + what);
    await sleep(50);
  }
}

tests["backup: the Saved folder is copied to the backup folder (Dropbox or OneDrive), only what's new, never the pairing code"] = async () => {
  clearStore();
  const H = { "X-Ship-Desk": "1" };
  eq((await fetch("/api/backup?on=1", { method: "POST" })).status, 403, "only Ship Desk's own page");
  eq((await fetch("/api/backup", { method: "POST", headers: H })).status, 400, "a POST that doesn't say what to do");
  const before = await (await fetch("/api/backup", { headers: H })).json();
  ok(before.available && !before.on, "available, off at first: " + JSON.stringify(before));
  // Something to back up: a label PDF, and the phone's pairing code (which must stay on this PC).
  const { doc, app, win } = await openApp("", { folder: true });
  app.loadCsvText(await sampleText(), "sample.csv");
  doc.querySelector("#btn-pdf").click();
  const pdf = await app.state.lastSave;
  await fetch("/api/phone-link", { headers: H });
  app.showView("history");
  await waitFor(() => visible(doc.querySelector("#backup-row")), "the backup row on the History page");
  ok(!doc.querySelector("#backup-on").checked && /Off/.test(doc.querySelector("#backup-text").textContent), "shows it's off");
  const box = doc.querySelector("#backup-on");
  box.checked = true;
  box.dispatchEvent(new win.Event("change", { bubbles: true }));
  await waitFor(() => /Last backup \d{4}-\d{2}-\d{2}/.test(doc.querySelector("#backup-text").textContent), "the first backup");
  const files = (await (await fetch("/__backup")).json()).files;
  ok(files.includes("Labels/" + pdf.name), "the label PDF is in the backup: " + JSON.stringify(files));
  ok(!files.some((f) => /pairing-code/.test(f)), "the pairing code is not");
  ok(!files.includes("backup.json") && !files.some((f) => /\.(tmp|part)$/.test(f)), "nor the backup's own note or half-written files");
  const on = await (await fetch("/api/backup", { headers: H })).json();
  ok(on.on && on.copied >= 1 && on.files === files.length, "status: " + JSON.stringify(on));
  // Again: nothing new.
  const again = await app.backupNow();
  eq(again.copied, 0, "only new or changed files are copied");
  ok(/nothing new/.test(doc.querySelector("#backup-text").textContent));
  // Where it goes: OneDrive at first (backups from before Dropbox), then Dropbox from the menu (backs up right away).
  eq([on.to, on.name, on.places], ["onedrive", "OneDrive", { dropbox: true, onedrive: true }]);
  const place = doc.querySelector("#backup-to");
  eq(place.value, "onedrive", "the menu shows it");
  place.value = "dropbox";
  place.dispatchEvent(new win.Event("change", { bubbles: true }));
  await waitForServer(async () => (await (await fetch("/api/backup", { headers: H })).json()).to === "dropbox", "Dropbox picked");
  const db = await (await fetch("/api/backup", { headers: H })).json();
  ok(db.on && db.name === "Dropbox" && /^\d{4}-/.test(db.at), "still on, backed up right away: " + JSON.stringify(db));
  await waitFor(() => /Last backup/.test(doc.querySelector("#backup-text").textContent) && place.value === "dropbox" && !place.disabled, "the page shows it");
  // A changed file is copied again; a deleted one stays in the backup.
  await fetch("/api/history-copy", { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ history: { "X-1": { key: "X-1", id: "X-1", name: "A" } } }) });
  eq((await app.backupNow()).copied >= 1, true, "the new History copy is backed up");
  doc.querySelector("#btn-backup-open").click();
  await waitForServer(async () => (await (await fetch("/__opened")).json()).opened.some((p) => /shipdesk-backup-/.test(p)), "the backup folder to open");
  box.checked = false;
  box.dispatchEvent(new win.Event("change", { bubbles: true }));
  await waitForServer(async () => !(await (await fetch("/api/backup", { headers: H })).json()).on, "switched off");
  ok((await (await fetch("/__backup")).json()).files.includes("Labels/" + pdf.name), "switching off keeps what's backed up");
  clearStore();
  document.getElementById("history-frame").remove();
};

export { tests };
