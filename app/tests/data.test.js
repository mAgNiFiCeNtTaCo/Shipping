// Data station tests: csv.js, plan.js, tracking.js, paste.js and the sample CSV.
import { ok, eq, near, throws } from "./runner.js";
import { parseCsv, HEADER_ALIASES, parseOrders, toCsv, normalizeZip } from "../js/csv.js";
import { planOrder, DEFAULT_PLAN_SETTINGS, FILTERS, filterOrders, summarize, letterPostage } from "../js/plan.js";
import { detectCarrier, matchTracking, importFileCsv, pirateShipCsv } from "../js/tracking.js";
import { parseAddresses } from "../js/paste.js";
import { readXlsx, readShipments, shipmentsFromCsv, matchShipments, nameKey, isoDate } from "../js/pirate.js";
import { isOrderListHeader, orderListFromCsv, statusKind, listTime, compareOrderList } from "../js/orderlist.js";
import { encodeImb, decodeImb, imbParts, findImb, IMB_SIZE } from "../js/imb.js";

const TCG_HEADER = "Order #,FirstName,LastName,Address1,Address2,City,State,PostalCode,Country,Order Date,Product Weight,Shipping Method,Item Count,Value Of Products,Shipping Fee Paid,Tracking #,Carrier";
const row = (id, first, last, value, more = {}) => {
  const m = { a1: "1 Main St", a2: "", city: "Springfield", st: "IL", zip: "62701", w: "0.06", ship: "Standard (7-10 days)", n: "1", track: "", car: "", ...more };
  return [id, first, last, m.a1, m.a2, m.city, m.st, m.zip, "US", "10/1/2026", m.w, m.ship, m.n, value, "0.99", m.track, m.car].join(",");
};
const csvOf = (...rows) => [TCG_HEADER, ...rows].join("\r\n") + "\r\n";
const order = (over = {}) => ({
  id: "X-1", firstName: "Ash", lastName: "Example", name: "Ash Example", address1: "1 Main St", address2: "",
  city: "Springfield", state: "IL", zip: "62701", country: "US", orderDate: "", weightOz: null,
  shippingMethod: "Standard", itemCount: 1, value: 1, shippingPaid: 0, tracking: "", carrier: "", items: [],
  row: {}, line: 2, ...over,
});
// Only the contents weigh something: makes the stamp table exact.
const BARE = { ...DEFAULT_PLAN_SETTINGS, envelopeOz: 0, slipOz: 0, toploaderOz: 0 };
const sample = async () => (await fetch("../samples/tcgplayer-sample.csv")).text();

export const tests = {
  "TCGplayer's Order List is recognised, read and compared with what Ship Desk knows": async () => {
    const head = "Order #,Buyer Name,Order Date,Status,Shipping Type,Product Amt,Shipping Amt,Total Amt,Buyer Paid,Carrier Information";
    ok(isOrderListHeader(head.split(",")), "Order List");
    ok(!isOrderListHeader("Order #,FirstName,LastName,Address1,City,State,PostalCode,Status".split(",")), "not the Export Shipping file");
    ok(!isOrderListHeader("Created Date,Recipient,Tracking Number,Status".split(",")), "not Pirate Ship's");
    eq(orderListFromCsv("Order #,FirstName\n1,A\n"), null);
    eq(["Ready to Ship", "Shipped - In Transit", "Shipped - Delivered", "Canceled", "Pulling", ""].map(statusKind), ["open", "shipped", "shipped", "canceled", "open", ""]);
    eq(listTime("TCGplayer_OrderList_20261026_000845.csv"), "2026-10-26 00:08");
    eq(listTime("orders.csv"), "");
    const rows = [
      ["A-1", "Ann Lee", "Ready to Ship"], ["A-2", "Bo Kim", "Ready to Ship"], ["A-3", "Cy Park", "Ready to Ship"],
      ["A-4", "Di Ng", "Shipped - In Transit"], ["A-5", "Ed Fox", "Shipped - Delivered"], ["A-6", "Flo Ray", "Canceled"],
      ["A-7", "Gus Oak", "Ready to Ship"], ["A-8", "Zoë Quill", "Ready to Ship"], ["A-1", "Ann Lee", "Shipped - In Transit"],
      ["__proto__", "Evil", "Ready to Ship"]];
    const list = orderListFromCsv("\uFEFF" + head + "\r\n" + rows.map(([id, name, st]) => `${id},${name},"Saturday, 24 October 2026",${st},Standard,3.00,0.99,3.99,3.99,`).join("\r\n"));
    eq(list.orders.length, 9, "one row per order (the first wins)");
    eq(list.orders[0], { id: "A-1", name: "Ann Lee", date: "Saturday, 24 October 2026", status: "Ready to Ship", kind: "open" });
    const rec = (id, extra) => ({ key: id, id, source: "csv", name: "", shipped: false, printCount: 0, ...extra });
    const history = {
      "A-1": rec("A-1", { shipped: true, shippedAt: "2026-10-25 15:00", sentAt: "2026-10-25 20:08" }),
      "A-3": rec("A-3", { printCount: 1, lastPrintedAt: "2026-10-24 10:00" }),
      "A-4": rec("A-4", { shipped: true, shippedAt: "2026-10-25 15:00" }),
      "A-5": rec("A-5", { shipped: true, shippedAt: "2026-10-25 15:00", sentAt: "2026-10-25 20:08" }),
      "A-6": rec("A-6", { printCount: 1 }),
      "A-7": rec("A-7", { shipped: true, shippedAt: "2026-10-26 08:00", sentAt: "2026-10-26 09:00" }),
      "mailer:9400111899223344550099": { key: "mailer:9400111899223344550099", id: "", source: "mailer", name: "Zoe Quill", shipped: true },
    };
    const c = compareOrderList(list, history, {}, "2026-10-26 00:08");
    eq(c.forgotten.map((x) => [x.id, x.sentAt]), [["A-1", "2026-10-25 20:08"]], "A-7 was sent after the list was made");
    eq(c.missed.map((x) => [x.id, x.label, x.mailer && x.mailer.name]), [["A-2", "", null], ["A-3", "2026-10-24 10:00", null], ["A-8", "", "Zoe Quill"], ["__proto__", "", null]]);
    eq(c.canceled.map((x) => x.id), ["A-6"]);
    eq(c.tcgShipped.map((x) => x.id), ["A-4"]);
    // The shipped list counts too (an order ticked Shipped in step 4 before History has it).
    eq(compareOrderList(list, {}, { "A-2": { shipped: true, at: "2026-10-25" } }, "2026-10-26 00:08").forgotten.map((x) => x.id), ["A-2"]);
  },
  // ---------- parseCsv ----------
  "parseCsv: plain rows": async () => {
    eq(parseCsv("a,b,c\n1,2,3"), [["a", "b", "c"], ["1", "2", "3"]]);
  },
  "parseCsv: quoted commas, newlines and doubled quotes": async () => {
    const rows = parseCsv('id,addr,note\r\n1,"10 Elm St, Apt 2","say ""hi""\nline two"\r\n2,"",x');
    eq(rows.length, 3);
    eq(rows[1], ["1", "10 Elm St, Apt 2", 'say "hi"\nline two']);
    eq(rows[2], ["2", "", "x"]);
  },
  "parseCsv: strips BOM, handles CRLF / LF / CR": async () => {
    eq(parseCsv("﻿a,b\r\n1,2\n3,4\r5,6"), [["a", "b"], ["1", "2"], ["3", "4"], ["5", "6"]]);
  },
  "parseCsv: drops blank rows (empty and all-commas) and trailing newline": async () => {
    eq(parseCsv("a,b\r\n\r\n1,2\r\n,,\r\n  ,\r\n3,4\r\n\r\n"), [["a", "b"], ["1", "2"], ["3", "4"]]);
  },
  "parseCsv: empty input, quoted field at end of file, trailing empty cell": async () => {
    eq(parseCsv(""), []);
    eq(parseCsv('a,"b'), [["a", "b"]]);
    eq(parseCsv("a,b,\n1,2,"), [["a", "b", ""], ["1", "2", ""]]);
  },

  // ---------- toCsv ----------
  "toCsv: quotes only when needed, CRLF ends": async () => {
    const out = toCsv([["a", "b,c", 'd"e', "f\ng", 5, null], ["x"]]);
    eq(out, 'a,"b,c","d""e","f\ng",5,\r\nx\r\n');
  },
  "toCsv -> parseCsv round trip": async () => {
    const rows = [["Order #", "Name"], ["1", 'O\'Brien, "Jr"'], ["2", "two\r\nlines"]];
    eq(parseCsv(toCsv(rows)), rows);
  },

  // ---------- parseOrders ----------
  "parseOrders: TCGplayer export -> Order objects": async () => {
    const r = parseOrders(csvOf(row("A-1", "Ash", "Example", "9.99", { a2: "Apt 2", w: "0.12", n: "2" })));
    eq(r.errors, []); eq(r.missing, []); eq(r.skipped, []);
    eq(r.headers, TCG_HEADER.split(","));
    eq(r.orders.length, 1);
    const o = r.orders[0];
    eq([o.id, o.firstName, o.lastName, o.name, o.address1, o.address2, o.city, o.state, o.zip, o.country],
      ["A-1", "Ash", "Example", "Ash Example", "1 Main St", "Apt 2", "Springfield", "IL", "62701", "US"]);
    eq([o.orderDate, o.weightOz, o.shippingMethod, o.itemCount, o.value, o.shippingPaid, o.tracking, o.carrier],
      ["10/1/2026", 0.12, "Standard (7-10 days)", 2, 9.99, 0.99, "", ""]);
    eq(o.items, []); eq(o.line, 2);
    eq(o.row["Order #"], "A-1"); eq(o.row["Value Of Products"], "9.99");
    eq(Object.keys(o.row), TCG_HEADER.split(","));
  },
  "parseOrders: real-shaped export (BOM, CRLF, quoted commas, blank rows)": async () => {
    const text = "﻿" + TCG_HEADER + "\r\n" +
      'B-1,"Mary Kate",O\'Neil,"12 Oak Rd, Unit 4",,Newark,NJ,7102,US,10/2/2026,0.06,Standard,1,"$1,250.00",0,,\r\n' +
      "\r\n,,,,,,,,,,,,,,,,\r\n" +
      row("B-2", "Lee", "Park", "5") + "\r\n";
    const r = parseOrders(text);
    eq(r.errors, []); eq(r.orders.length, 2);
    eq(r.orders[0].address1, "12 Oak Rd, Unit 4");
    eq(r.orders[0].zip, "07102");
    eq(r.orders[0].value, 1250);
    eq(r.orders[0].name, "Mary Kate O'Neil");
    eq(r.orders[1].line, 5);
  },
  "parseOrders: header variants (spacing, case, # vs number, full name)": async () => {
    const variants = [
      "Order Number,First Name,Last Name,Address 1,Address 2,City,State,Zip,Value",
      "order_no,buyer first name,buyer last name,ship to address 1,ship to address 2,ship to city,province,zip code,product value",
      "ORDER #,Full Name,Address Line 1,Address Line 2,City,State,Postal Code,Order Value",
      "Order No.,Name,Street Address,Apt,Town,State,Zipcode,Value Of Products",
      "Order ID,Buyer Name,Address1,Address2,City,State Code,Postcode,Subtotal",
    ];
    for (const h of variants) {
      const hasSplit = /first name/i.test(h);
      const data = hasSplit ? "7,Ash,Example,1 Main St,Apt 2,Springfield,IL,62701,25" : "7,Ash B. Example,1 Main St,Apt 2,Springfield,IL,62701,25";
      const r = parseOrders(h + "\n" + data);
      eq(r.errors, [], h);
      const o = r.orders[0];
      eq([o.id, o.lastName, o.address1, o.address2, o.city, o.state, o.zip, o.value], ["7", "Example", "1 Main St", "Apt 2", "Springfield", "IL", "62701", 25], h);
      ok(o.firstName === (hasSplit ? "Ash" : "Ash B."), h + ": first name " + o.firstName);
      eq(o.itemCount, 1, h + " default item count");
      eq(o.weightOz, null, h + " no weight column");
    }
  },
  "HEADER_ALIASES: covers TCGplayer headers and the contract's variants": async () => {
    const all = Object.values(HEADER_ALIASES).flat();
    for (const h of TCG_HEADER.split(",").concat(["First Name", "Buyer First Name", "Ship To Address 1", "Address 1", "Zip", "Zip Code", "Postal Code", "Order Number", "Buyer Name", "Full Name", "Name", "Province"])) {
      ok(all.includes(h), "alias missing: " + h);
    }
    for (const k of ["id", "firstName", "lastName", "name", "address1", "address2", "city", "state", "zip", "country", "orderDate", "weightOz", "shippingMethod", "itemCount", "value", "shippingPaid", "tracking", "carrier"]) {
      ok(Array.isArray(HEADER_ALIASES[k]), "key " + k);
    }
  },
  "parseOrders: missing columns -> no orders, error lists missing and found headers": async () => {
    const r = parseOrders("Order,Buyer,Street,Town\n1,Ash,1 Main St,Springfield");
    eq(r.orders, []);
    eq(r.missing, ["State", "Postal Code"]);
    ok(/State, Postal Code/.test(r.errors[0]), r.errors[0]);
    ok(r.errors[0].includes("Order, Buyer, Street, Town"), "found headers listed: " + r.errors[0]);
    const r2 = parseOrders("Foo,Bar\n1,2");
    eq(r2.missing, ["Order #", "First Name", "Last Name", "Address 1", "City", "State", "Postal Code"]);
    ok(r2.errors[0].includes("Foo, Bar"), r2.errors[0]);
    const r3 = parseOrders("");
    ok(r3.errors.length === 1 && r3.orders.length === 0);
  },
  "parseOrders: rows missing a required value are skipped with a reason": async () => {
    const r = parseOrders(csvOf(row("", "Ash", "Example", "1"), row("C-2", "", "", "1"), row("C-3", "Bo", "Lee", "1", { a1: "", zip: "" }), row("C-4", "Cy", "Moe", "1")));
    eq(r.orders.map((o) => o.id), ["C-4"]);
    eq(r.skipped.map((s) => s.line), [2, 3, 4]);
    ok(/Order #/.test(r.skipped[0].reason), r.skipped[0].reason);
    ok(/Name/.test(r.skipped[1].reason), r.skipped[1].reason);
    ok(/Address 1/.test(r.skipped[2].reason) && /Postal Code/.test(r.skipped[2].reason) && /C-3/.test(r.skipped[2].reason), r.skipped[2].reason);
  },
  "parseOrders: duplicate Order # keeps the first": async () => {
    const r = parseOrders(csvOf(row("D-1", "Ash", "One", "1"), row("D-2", "Bo", "Two", "1"), row("D-1", "Cy", "Three", "1")));
    eq(r.orders.map((o) => o.lastName), ["One", "Two"]);
    eq(r.skipped.length, 1); eq(r.skipped[0].line, 4);
    ok(/[Dd]uplicate/.test(r.skipped[0].reason) && /D-1/.test(r.skipped[0].reason) && /line 2/.test(r.skipped[0].reason), r.skipped[0].reason);
  },
  "parseOrders: line numbers count quoted newlines": async () => {
    const r = parseOrders(TCG_HEADER + '\nE-1,Ash,Ex,"1 Main St\nRear",,Springfield,IL,62701,US,,,,1,1,0,,\nE-2,Bo,Ex,2 Main St,,Springfield,IL,62701,US,,,,1,1,0,,');
    eq(r.orders.map((o) => o.line), [2, 4]);
  },
  "ZIP: 4-digit fix, ZIP+4 kept, 9 digits get a dash, non-US untouched": async () => {
    eq(normalizeZip("2134"), "02134");
    eq(normalizeZip("02134"), "02134");
    eq(normalizeZip("501"), "00501");
    eq(normalizeZip("12345-6789"), "12345-6789");
    eq(normalizeZip("2134-0001"), "02134-0001");
    eq(normalizeZip("123456789"), "12345-6789");
    eq(normalizeZip(" 62701 ", "USA"), "62701");
    eq(normalizeZip("1234", "CA"), "1234");
    const r = parseOrders(csvOf(row("Z-1", "A", "B", "1", { zip: "7302" }), row("Z-2", "A", "B", "1", { zip: "60611-1234" })));
    eq(r.orders.map((o) => o.zip), ["07302", "60611-1234"]);
  },
  "parseOrders: messy numbers, item count default, lower-case state": async () => {
    const r = parseOrders(csvOf(row("N-1", "A", "B", "\"$1,020.50\"", { w: "", n: "", st: "il" }), row("N-2", "A", "B", "", { w: "0.5 oz", n: "0" })));
    eq(r.orders[0].value, 1020.5); eq(r.orders[0].weightOz, null); eq(r.orders[0].itemCount, 1); eq(r.orders[0].state, "IL");
    eq(r.orders[1].value, 0); eq(r.orders[1].weightOz, 0.5); eq(r.orders[1].itemCount, 1);
  },

  // ---------- plan ----------
  "plan: value thresholds 19.99/20, 49.98/49.99, 249.99/250": async () => {
    const tag = (v, m = "Standard (7-10 days)") => planOrder(order({ value: v, shippingMethod: m })).tag;
    eq(tag(0), "envelope"); eq(tag(19.99), "envelope"); eq(tag(20), "tracking-recommended");
    eq(tag(49.98), "tracking-recommended"); eq(tag(49.99), "tracking-required");
    eq(tag(249.99), "tracking-required"); eq(tag(250), "signature"); eq(tag(1000), "signature");
    eq(tag(19.999999999), "tracking-recommended", "float error near 20");
  },
  "plan: expedited / priority / express / tracked methods under $20": async () => {
    for (const m of ["Expedited (1-5 days)", "PRIORITY", "Express Mail", "Tracked shipping"]) {
      const p = planOrder(order({ value: 3, shippingMethod: m }));
      eq(p.tag, "tracking-recommended", m); eq(p.tracked, true, m);
    }
    eq(planOrder(order({ value: 3, shippingMethod: "Standard" })).tracked, false);
    eq(planOrder(order({ value: 300, shippingMethod: "Expedited" })).tag, "signature");
  },
  "plan: labels": async () => {
    eq(planOrder(order({ value: 300 })).label, "Signature required");
    eq(planOrder(order({ value: 60 })).label, "Tracking required");
    eq(planOrder(order({ value: 25 })).label, "Tracking recommended");
    eq(planOrder(order({ value: 5 })).label, "Envelope OK");
  },
  "plan: stamp table 1 / 1.01 / 2 / 3 / 3.5 / 3.51 oz, rigid on and off": async () => {
    const table = [[1, 0.82, 1.31], [1.01, 1.11, 1.60], [2, 1.11, 1.60], [3, 1.40, 1.89], [3.5, 1.69, 2.18]];
    for (const [oz, plain, rigid] of table) {
      const off = planOrder(order({ weightOz: oz }), { ...BARE, rigid: false });
      const on = planOrder(order({ weightOz: oz }), { ...BARE, rigid: true });
      near(off.weightOz, oz, 1e-9, "weight " + oz);
      eq(off.postage, plain, oz + " oz plain"); eq(on.postage, rigid, oz + " oz rigid");
      eq(off.letterOk, true); eq(off.note, "");
      eq(off.stamps, Math.ceil(plain / 0.82 - 1e-9), oz + " oz stamps");
      eq(on.stamps, Math.ceil(rigid / 0.82 - 1e-9), oz + " oz rigid stamps");
    }
    eq(planOrder(order({ weightOz: 1 }), { ...BARE, rigid: false }).stamps, 1);
    eq(planOrder(order({ weightOz: 1 }), { ...BARE, rigid: true }).stamps, 2);
    eq(planOrder(order({ weightOz: 3.5 }), { ...BARE, rigid: false }).stamps, 3);
    eq(planOrder(order({ weightOz: 3.5 }), { ...BARE, rigid: true }).stamps, 3);
    for (const rigid of [true, false]) {
      const heavy = planOrder(order({ weightOz: 3.51 }), { ...BARE, rigid });
      eq([heavy.letterOk, heavy.postage, heavy.stamps], [false, null, null]);
      eq(heavy.note, "Too heavy for a letter: ship as a flat or package");
    }
    eq(letterPostage(0.5, false), { letterOk: true, postage: 0.82 });
  },
  "plan: estimated weight formula (weight given, weight missing, slips off, toploaders)": async () => {
    const TOP = { rigid: true }; // envelopes with toploaders
    const p = planOrder(order({ weightOz: 0.12, itemCount: 2 }), TOP);
    near(p.weightOz, 0.12 + 0.2 + 0.16 + 0.3, 1e-9); eq(p.postage, 1.31); eq(p.stamps, 2);
    const q = planOrder(order({ weightOz: null, itemCount: 9 }), { ...TOP, slips: false });
    near(q.weightOz, 0.06 * 9 + 0.2 + 0.3 * 3, 1e-9);
    const r = planOrder(order({ weightOz: null, itemCount: 4 }), { ...TOP, cardsPerToploader: 4 });
    near(r.weightOz, 0.24 + 0.2 + 0.16 + 0.3, 1e-9);
    const s = planOrder(order({ weightOz: null, itemCount: 5 }), TOP);
    near(s.weightOz, 0.30 + 0.2 + 0.16 + 0.6, 1e-9);
    const t = planOrder(order({ weightOz: 0.06 }), { foreverValue: 0.5, rigid: false });
    eq(t.postage, 0.82); eq(t.stamps, 2);
  },
  "plan: defaults": async () => {
    eq(DEFAULT_PLAN_SETTINGS, { cardOz: 0.06, envelopeOz: 0.2, slipOz: 0.16, toploaderOz: 0.3, cardsPerToploader: 4, rigid: false, slips: true, foreverValue: 0.82, trackedEnvelopes: false, settingsVersion: 2 });
    // Flexible envelope, no toploader: one card + envelope + slip = 0.42 oz = one Forever stamp.
    const one = planOrder(order({ value: 5, weightOz: null, itemCount: 1 }));
    eq(one.tag, "envelope");
    near(one.weightOz, 0.06 + 0.2 + 0.16, 1e-9); eq([one.postage, one.stamps], [0.82, 1]);
    // A package still counts its toploaders (the Pirate Ship weight).
    const pack = planOrder(order({ value: 80, weightOz: null, itemCount: 5 }));
    eq(pack.tag, "tracking-required");
    near(pack.weightOz, 0.3 + 0.2 + 0.16 + 0.6, 1e-9);
    // Rigid: the envelope counts its toploader and the non-machinable charge.
    const stiff = planOrder(order({ value: 5, weightOz: null, itemCount: 1 }), { rigid: true });
    near(stiff.weightOz, 0.06 + 0.2 + 0.16 + 0.3, 1e-9); eq([stiff.postage, stiff.stamps], [1.31, 2]);
    // Tracked envelopes: whether it fits a letter is judged without toploaders when flexible.
    const tr = planOrder(order({ value: 30, weightOz: null, itemCount: 40 }), { trackedEnvelopes: true });
    eq([tr.tag, tr.letterOk], ["tracked-envelope", true], "40 cards = 2.76 oz, a letter without toploaders");
    near(tr.weightOz, 0.06 * 40 + 0.2 + 0.16, 1e-9);
  },
  "plan: TCGplayer's tracked envelopes (when switched on) take letter-size orders under $49.99": async () => {
    const on = { ...DEFAULT_PLAN_SETTINGS, trackedEnvelopes: true };
    const tag = (o, s) => planOrder(order(o), s).tag;
    eq([5, 30, 49.98, 49.99, 300].map((value) => tag({ value }, on)), ["tracked-envelope", "tracked-envelope", "tracked-envelope", "tracking-required", "signature"]);
    eq([5, 30].map((value) => tag({ value })), ["envelope", "tracking-recommended"], "off: as before");
    eq(tag({ value: 30, shippingMethod: "Expedited Shipping (3-5 days)" }, on), "tracking-recommended", "paid for faster shipping: a tracked label");
    eq(tag({ value: 10, itemCount: 80, weightOz: "" }, on), "envelope", "too heavy for a letter: not an envelope order");
    const p = planOrder(order({ value: 30 }), on);
    eq([p.label, p.tracked, p.stamps > 0], ["Tracked envelope (free)", false, true], "stamps, no tracked label to buy");
    const os = [order({ id: "a", value: 5 }), order({ id: "b", value: 30 }), order({ id: "c", value: 60 })].map((o) => ({ ...o, plan: planOrder(o, on) }));
    eq(filterOrders(os, "envelope").map((o) => o.id), ["a", "b"]);
    eq(filterOrders(os, "tracked").map((o) => o.id), ["c"]);
    eq(summarize(os, on).byTag["tracked-envelope"], 2);
  },
  "USPS IMb: USPS's own example, every ZIP length, read back upside down, a damaged bar refused": async () => {
    // USPS-B-3200 Rev. H Figure 5.
    const fig5 = "AADTFFDFTDADTAADAATFDTDDAAADDTDTTDAFADADDDTFFFDDTTTADFAAADFTDAADA";
    eq(encodeImb("01234567094987654321", "01234567891"), fig5);
    eq(decodeImb(fig5), { tracking: "01234567094987654321", routing: "01234567891" });
    for (const t of ["01234567094987654321", "00040123456200800001", "44999999999999999999"]) {
      for (const z of ["", "01234", "012345678", "99999999999"]) eq(decodeImb(encodeImb(t, z)), { tracking: t, routing: z }, `${t} ${z || "(no ZIP)"}`);
    }
    const upsideDown = [...fig5].reverse().map((c) => ({ A: "D", D: "A" })[c] || c).join("");
    eq(decodeImb(upsideDown).tracking, "01234567094987654321");
    eq(decodeImb(fig5.slice(0, 10) + (fig5[10] === "T" ? "F" : "T") + fig5.slice(11)), null, "one bar wrong");
    eq(decodeImb(fig5.slice(1)), null, "64 bars");
    await throws(() => encodeImb("123", ""), "too short");
    await throws(() => encodeImb("05234567094987654321", ""), "second digit 5");
    await throws(() => encodeImb("01234567094987654321", "1234"), "4-digit ZIP");
    eq(imbParts("01234567094987654321"), { barcodeId: "01", serviceType: "234", mailerId: "567094", serial: "987654321" });
    eq(imbParts("01234912345678654321").mailerId, "912345678", "a mailer ID starting with 9 is 9 digits");
  },
  "USPS IMb: found in a picture, also turned sideways, among other marks": async () => {
    const dpi = 200, bars = encodeImb("01234567094987654321", "78701");
    const draw = (turned) => {
      const c = document.createElement("canvas");
      c.width = turned ? 300 : 900; c.height = turned ? 900 : 300;
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#000";
      g.font = "28px sans-serif"; g.fillText("Il1 | Order 1234", 20, 40); // thin upright marks that aren't bars
      const s = IMB_SIZE, ext = (s.full - s.tracker) / 2;
      [...bars].forEach((b, i) => {
        const top = b === "F" || b === "A" ? 0 : ext, bottom = b === "F" || b === "D" ? s.full : ext + s.tracker;
        const x = 100 + i * s.pitch * dpi, y = 150 + top * dpi, w = s.bar * dpi, h = (bottom - top) * dpi;
        if (turned) g.fillRect(300 - y - h, x, h, w); // the picture turned a quarter clockwise: bars lie flat
        else g.fillRect(x, y, w, h);
      });
      return g.getImageData(0, 0, c.width, c.height);
    };
    const upright = findImb(draw(false), dpi);
    eq(upright.map((h) => h.imb), [{ tracking: "01234567094987654321", routing: "78701" }]);
    eq(upright[0].bars, bars);
    const turned = findImb(draw(true), dpi);
    eq(turned.map((h) => h.imb.tracking), ["01234567094987654321"], "sideways");
  },
  "FILTERS + filterOrders keep file order": async () => {
    eq(FILTERS.map((f) => f.id), ["all", "envelope", "tracked", "unshipped"]);
    ok(FILTERS.every((f) => f.label), "labels");
    eq(FILTERS[1].label, "Envelopes only (stamps)");
    const os = [order({ id: "1", value: 5 }), order({ id: "2", value: 30 }), order({ id: "3", value: 2, shippingMethod: "Expedited" }),
      order({ id: "4", value: 300, tracking: "9400111111111111111111" }), order({ id: "5", value: 1 }), order({ id: "6", value: 60 })];
    const ids = (f, st) => filterOrders(os, f, st).map((o) => o.id);
    eq(ids("all"), ["1", "2", "3", "4", "5", "6"]);
    eq(ids("envelope"), ["1", "5"]);
    eq(ids("tracked"), ["2", "3", "4", "6"]);
    eq(ids("unshipped", {}), ["1", "2", "3", "5", "6"]);
    eq(ids("unshipped", { 1: { shipped: true }, 2: { tracking: "9400", shipped: false }, 5: { shipped: false } }), ["3", "5", "6"]);
    ok(filterOrders(os, "all") !== os, "returns a new array");
    // order.plan is used when present
    eq(filterOrders([order({ id: "p", value: 5, plan: { tag: "signature", tracked: true } })], "tracked").length, 1);
  },
  "summarize: counts, totals, stamps": async () => {
    const os = [order({ value: 5, weightOz: 0.06 }), order({ value: 25.5, weightOz: 0.06 }), order({ value: 300, weightOz: 10 }), order({ value: 60, weightOz: 0.06 })];
    const s = summarize(os, DEFAULT_PLAN_SETTINGS);
    eq(s.count, 4);
    eq(s.byTag, { signature: 1, "tracking-required": 1, "tracking-recommended": 1, "tracked-envelope": 0, envelope: 1 });
    near(s.totalValue, 390.5, 1e-9);
    near(s.totalPostage, 0.82 * 3, 1e-9);
    eq(s.totalStamps, 3);
    eq(summarize([], undefined), { count: 0, byTag: { signature: 0, "tracking-required": 0, "tracking-recommended": 0, "tracked-envelope": 0, envelope: 0 }, totalValue: 0, totalPostage: 0, totalStamps: 0 });
  },

  // ---------- sample ----------
  "sample CSV: exact header, ~10 orders, every plan tag and edge case": async () => {
    const text = await sample();
    eq(parseCsv(text)[0].join(","), TCG_HEADER);
    const r = parseOrders(text);
    eq(r.errors, []); eq(r.skipped, []);
    ok(r.orders.length >= 8 && r.orders.length <= 12, "count " + r.orders.length);
    const plans = r.orders.map((o) => planOrder(o));
    const tags = plans.map((p) => p.tag);
    ok(tags.filter((t) => t === "envelope").length >= 3, "several envelopes");
    for (const t of ["signature", "tracking-required", "tracking-recommended"]) ok(tags.includes(t), "tag " + t);
    ok(r.orders.some((o) => o.value >= 20 && o.value < 49.99), "$20-49");
    ok(r.orders.some((o) => o.value < 20 && /expedited/i.test(o.shippingMethod)), "expedited under $20");
    ok(r.orders.some((o) => o.address2 && /apt|suite|unit/i.test(o.address2)), "apt/suite");
    ok(r.orders.some((o) => o.zip.startsWith("0")), "leading-zero ZIP");
    ok(r.orders.some((o) => o.name.includes("'")), "apostrophe");
    ok(r.orders.every((o) => /^\d{5}(-\d{4})?$/.test(o.zip)), "all ZIPs 5 digits");
  },

  // ---------- tracking ----------
  "detectCarrier": async () => {
    eq(detectCarrier("1Z999AA10123456784"), "UPS");
    eq(detectCarrier("1z 999 aa1 0123 4567 84"), "UPS");
    eq(detectCarrier("9400 1000 0000 0000 0000 00"), "USPS");
    eq(detectCarrier("94001000000000000000"), "USPS");
    eq(detectCarrier("9205512345678901234567"), "USPS");
    eq(detectCarrier("420627019400100000000000000000"), "USPS");
    eq(detectCarrier("42062701123494001000000000000000"), "USPS");
    eq(detectCarrier("EA123456789US"), "USPS");
    eq(detectCarrier("1234-5678-9012"), "FedEx");
    eq(detectCarrier("123456789012345"), "FedEx");
    eq(detectCarrier("1234567890"), "DHL");
    eq(detectCarrier("hello"), ""); eq(detectCarrier(""), ""); eq(detectCarrier("12345"), "");
  },
  "matchTracking: bare numbers go to orders in label order": async () => {
    const os = [order({ id: "A" }), order({ id: "B" }), order({ id: "C" })];
    const r = matchTracking("9400100000000000000001\n\n 1Z999AA10123456784 \n", os);
    eq(r.matches, [{ orderId: "A", tracking: "9400100000000000000001", carrier: "USPS" }, { orderId: "B", tracking: "1Z999AA10123456784", carrier: "UPS" }]);
    eq(r.unmatched, []);
    ok(r.warnings.some((w) => /got none/.test(w)), "fewer numbers warned: " + r.warnings);
  },
  "matchTracking: bare numbers go to the orders that need a tracked label, never onto a number already there": async () => {
    const os = [order({ id: "ENV-1" }), order({ id: "TRK-1" }), order({ id: "ENV-2" }), order({ id: "TRK-2" }), order({ id: "TRK-3" })];
    const opts = { prefer: (o) => o.id.startsWith("TRK"), skip: (o) => o.id === "TRK-2" };
    const r = matchTracking("9400100000000000000001\n9400100000000000000002", os, opts);
    eq(r.matches.map((m) => [m.orderId, m.tracking.slice(-1)]), [["TRK-1", "1"], ["TRK-3", "2"]], "tracked orders without tracking, in label order");
    eq(r.warnings, [], "nothing to warn about: " + r.warnings);
    // More numbers than tracked orders: every order without tracking, in label order, and it says so.
    const more = matchTracking("9400100000000000000001\n9400100000000000000002\n9400100000000000000003", os, opts);
    eq(more.matches.map((m) => m.orderId), ["ENV-1", "TRK-1", "ENV-2"], "TRK-2 keeps the number it has");
    ok(more.warnings.some((w) => /3 tracking numbers for 2 orders that need a tracked label/.test(w)), String(more.warnings));
    // With its order # in front, a number goes where it says.
    eq(matchTracking("TRK-2 9400100000000000000009", os, opts).matches.map((m) => m.orderId), ["TRK-2"]);
  },
  "labels: country names, orders going abroad, letters the PDF fonts don't have": async () => {
    const { isAbroad, losesLetters } = await import("../js/render.js");
    eq([isAbroad(""), isAbroad("US"), isAbroad("United States"), isAbroad("CA"), isAbroad("Canada")], [false, false, false, true, true]);
    eq([losesLetters("José Müller", "12 Rue de l'Église"), losesLetters("Łukasz"), losesLetters("Who?")], [false, false, false], "accents and a real ? are fine");
    ok(losesLetters("Ash", "\u0418\u0432\u0430\u043d"), "Cyrillic would print as ?");
  },
  "history: the last 14 days, and joining a saved record with this browser's": async () => {
    const { historyList, mergeRecords, recentSince } = await import("../js/history.js");
    eq(recentSince("2026-11-30"), "2026-11-17", "14 days, today included");
    const h = { a: { id: "a", lastPrintedAt: "2026-11-17 09:00" }, b: { id: "b", lastPrintedAt: "2026-11-16 09:00" }, c: { id: "c", shippedAt: "2026-11-30 08:00", shipped: true } };
    eq(historyList(h, { period: "recent", today: "2026-11-30" }).map((r) => r.id), ["c", "a"], "a Monday still shows last week");
    eq(historyList(h, { period: "recent", today: "2026-11-30", search: "b" }).map((r) => r.id), ["b"], "search looks everywhere");
    const saved = { id: "X", name: "Buyer X", shipped: true, shippedAt: "2026-11-01 10:00", tracking: "9400100000000000000001", sentAt: "2026-11-02 09:00", printCount: 2, value: 12 };
    const mine = { id: "X", name: "", shipped: false, shippedAt: "", tracking: "", sentAt: "", printCount: 1, value: 0, lastPrintedAt: "2026-11-20 09:00" };
    eq(mergeRecords(saved, mine), { ...saved, lastPrintedAt: "2026-11-20 09:00" }, "the saved copy fills in what this browser lost");
    eq(mergeRecords(saved, { tracking: "1Z999AA10123456784" }).tracking, "1Z999AA10123456784", "this browser's own value wins");
  },
  "matchTracking: order# + tracking (space, tab, comma, semicolon), mixed with bare": async () => {
    const os = [order({ id: "SAMPLE-0001" }), order({ id: "SAMPLE-0002" }), order({ id: "SAMPLE-0003" }), order({ id: "SAMPLE-0004" }), order({ id: "SAMPLE-0005" })];
    const r = matchTracking([
      "SAMPLE-0003 9400100000000000000003",
      "sample-0001\t9400 1000 0000 0000 0000 01",
      "9400100000000000000099",
      "SAMPLE-0005, 9400100000000000000005",
      "SAMPLE-0004;9400100000000000000004",
    ].join("\r\n"), os);
    eq(r.matches.map((m) => [m.orderId, m.tracking]), [
      ["SAMPLE-0001", "9400100000000000000001"], ["SAMPLE-0002", "9400100000000000000099"],
      ["SAMPLE-0003", "9400100000000000000003"], ["SAMPLE-0004", "9400100000000000000004"],
      ["SAMPLE-0005", "9400100000000000000005"]]);
    eq(r.unmatched, []); eq(r.warnings, []);
  },
  "matchTracking: warns on duplicates, extra numbers and junk": async () => {
    const os = [order({ id: "A" }), order({ id: "B" })];
    const r = matchTracking("9400100000000000000001\n9400100000000000000001\nA 9400100000000000000002\nA 9400100000000000000003\n9400100000000000000004\n9400100000000000000005\nhello there\nB", os);
    eq(r.matches, [{ orderId: "A", tracking: "9400100000000000000002", carrier: "USPS" }, { orderId: "B", tracking: "9400100000000000000001", carrier: "USPS" }]);
    eq(r.unmatched, ["9400100000000000000001", "A 9400100000000000000003", "hello there", "B", "9400100000000000000004", "9400100000000000000005"]);
    ok(r.warnings.some((w) => /more than once/.test(w) && w.includes("9400100000000000000001")), "dup number");
    ok(r.warnings.some((w) => /Order A is pasted more than once/.test(w)), "dup order");
    ok(r.warnings.some((w) => /2 more tracking numbers than orders/.test(w)), "extra: " + r.warnings);
    ok(r.warnings.some((w) => /hello there/.test(w)), "junk");
    ok(r.warnings.some((w) => /Order B has no tracking/.test(w)), "order alone");
  },
  "matchTracking: TCGplayer-style ids that look like numbers alone are not tracking": async () => {
    const os = [order({ id: "36666676-C2E9D3-A8F21" })];
    const r = matchTracking("36666676-C2E9D3-A8F21", os);
    eq(r.matches, []); eq(r.unmatched.length, 1);
  },
  "importFileCsv: original columns in order, Shipped keyword, missingRequired": async () => {
    const r0 = parseOrders(csvOf(
      row("I-1", "Ash", "One", "5"), row("I-2", "Bo", "Two", "60"), row("I-3", "Cy", "Three", "70"),
      row("I-4", "Di", "Four", "8"), row("I-5", "Ed", "Five", "9", { track: "1Z999AA10123456784", car: "UPS" })));
    const os = r0.orders.concat(parseAddresses("Pat Paste\n1 Elm St\nAustin, TX 78701").orders);
    const st = {
      "I-1": { tracking: "9400 1000 0000 0000 0000 01", carrier: "USPS", shipped: true, at: "2026-10-20" },
      "I-2": { shipped: true, at: "2026-10-20" },
      "I-3": { tracking: "9400100000000000000003", shipped: true },
      "P-001": { shipped: true },
    };
    const out = importFileCsv(os, st);
    eq(out.count, 4);
    eq(out.missingRequired, ["I-2"]);
    const rows = parseCsv(out.csv);
    eq(rows[0], TCG_HEADER.split(","));
    const col = (name) => rows[0].indexOf(name);
    eq(rows.slice(1).map((r) => [r[0], r[col("Tracking #")], r[col("Carrier")]]), [
      ["I-1", "9400100000000000000001", "USPS"], ["I-2", "Shipped", "USPS"], ["I-3", "9400100000000000000003", "USPS"], ["I-5", "1Z999AA10123456784", "UPS"]]);
    eq(rows[1][col("Value Of Products")], "5");
    eq(rows[1][col("LastName")], "One");
    ok(out.csv.includes("\r\n"), "CRLF");
  },
  "importFileCsv: odd column order kept, missing Tracking #/Carrier appended, round trip": async () => {
    const text = 'City,Order #,Address1,Name,State,Zip,Notes\nSpringfield,K-1,1 Main St,Ash Example,IL,62701,"fragile, ""top"""\nAustin,K-2,2 Elm St,Bo Lee,TX,78701,\n';
    const r = parseOrders(text);
    eq(r.errors, []);
    const out = importFileCsv(r.orders, { "K-1": { tracking: "1Z999AA10123456784", carrier: "UPS", shipped: true }, "K-2": { shipped: false } });
    eq(out.count, 1);
    const rows = parseCsv(out.csv);
    eq(rows, [["City", "Order #", "Address1", "Name", "State", "Zip", "Notes", "Tracking #", "Carrier"],
      ["Springfield", "K-1", "1 Main St", "Ash Example", "IL", "62701", 'fragile, "top"', "1Z999AA10123456784", "UPS"]]);
    // A tracking number with no carrier known falls back to detection, then USPS.
    const out2 = importFileCsv(r.orders, { "K-2": { tracking: "XX12345678" } });
    eq(parseCsv(out2.csv)[1].slice(-2), ["XX12345678", "USPS"]);
    // Nothing shipped: header only.
    eq(importFileCsv(r.orders, {}).count, 0);
  },
  "importFileCsv: uses the file's own tracking column spelling": async () => {
    const r = parseOrders("Order Number,Name,Address 1,City,State,Zip,Tracking Number\nT-1,Ash Ex,1 Main,Springfield,IL,62701,\n");
    const rows = parseCsv(importFileCsv(r.orders, { "T-1": { tracking: "9400100000000000000001" } }).csv);
    eq(rows[0], ["Order Number", "Name", "Address 1", "City", "State", "Zip", "Tracking Number", "Carrier"]);
    eq(rows[1].slice(-2), ["9400100000000000000001", "USPS"]);
  },
  "pirateShipCsv: an order ticked Shipped is left out (it went another way)": async () => {
    const os = [order({ id: "1", value: 30, weightOz: 0.1 }), order({ id: "2", value: 30, weightOz: 0.1 })];
    eq(parseCsv(pirateShipCsv(os, null, { 1: { shipped: true, tracking: "" } })).slice(1).map((r) => r[0]), ["2"]);
  },
  "pirateShipCsv: tracked orders without tracking, weight rounded up to 0.1": async () => {
    const os = [
      order({ id: "1", value: 5, weightOz: 0.06 }),
      order({ id: "2", name: "Bo Lee", value: 30, weightOz: 0.12, itemCount: 2, address2: "Apt 2", zip: "02134" }),
      order({ id: "3", value: 300, weightOz: 0.06, tracking: "9400100000000000000001" }),
      order({ id: "4", value: 60, weightOz: 0.7, itemCount: 1 }),
      order({ id: "5", value: 2, shippingMethod: "Expedited", weightOz: 0.06 }),
    ];
    const planned = Object.fromEntries(os.map((o) => [o.id, planOrder(o)]));
    const rows = parseCsv(pirateShipCsv(os, planned));
    eq(rows[0], ["Order ID", "Name", "Address", "Address Line 2", "City", "State", "Zipcode", "Country", "Ounces"]);
    eq(rows.slice(1).map((r) => r[0]), ["2", "4", "5"]);
    eq(rows[1], ["2", "Bo Lee", "1 Main St", "Apt 2", "Springfield", "IL", "02134", "US", "0.8"]);
    eq(rows[2][8], "1.4"); // 0.7 + 0.2 + 0.16 + 0.3 = 1.36 -> 1.4
    eq(rows[3][8], "0.8"); // 0.72 -> 0.8
    // array form and shippedState both accepted
    eq(parseCsv(pirateShipCsv(os, os.map((o) => planOrder(o)), { 2: { tracking: "9400" } })).slice(1).map((r) => r[0]), ["4", "5"]);
  },

  // ---------- paste ----------
  "parseAddresses: blocks separated by blank lines, noise ignored": async () => {
    const text = [
      "Ship to:", "Ash Example", "45 Example St", "Apt 2", "Los Angeles, CA 90012", "United States", "(213) 555-0147", "ash@example.com",
      "", "",
      "Shipping address", "Brenna O'Callahan", "1820 Larkspur Ln", "Portland OR 97214-1234", "USA",
      "",
      "Ship to: Dmitri Vale", "77 Harbor View Rd", "Boston, Massachusetts 2127", "Phone: +1 617 555 0100",
    ].join("\n");
    const r = parseAddresses(text);
    eq(r.problems, []);
    eq(r.orders.map((o) => o.id), ["P-001", "P-002", "P-003"]);
    const [a, b, c] = r.orders;
    eq([a.name, a.firstName, a.lastName, a.address1, a.address2, a.city, a.state, a.zip, a.country], ["Ash Example", "Ash", "Example", "45 Example St", "Apt 2", "Los Angeles", "CA", "90012", "US"]);
    eq([b.name, b.address1, b.address2, b.city, b.state, b.zip], ["Brenna O'Callahan", "1820 Larkspur Ln", "", "Portland", "OR", "97214-1234"]);
    eq([c.name, c.address1, c.city, c.state, c.zip], ["Dmitri Vale", "77 Harbor View Rd", "Boston", "MA", "02127"]);
    eq([a.value, a.itemCount, a.row, a.items, a.tracking, a.weightOz, a.line], [0, 1, {}, [], "", null, 1]);
    eq(b.line, 11);
  },
  "parseAddresses: one address per line (commas and tabs)": async () => {
    const r = parseAddresses("Ash Example, 45 Example St, Apt 2, Los Angeles, CA 90012\r\nBo Lee, 2 Elm St, Austin, TX, 78701, USA\nCy Moe, 9 Oak Ave, Newark, NJ 7102");
    eq(r.problems, []);
    eq(r.orders.map((o) => [o.id, o.name, o.address1, o.address2, o.city, o.state, o.zip]), [
      ["P-001", "Ash Example", "45 Example St", "Apt 2", "Los Angeles", "CA", "90012"],
      ["P-002", "Bo Lee", "2 Elm St", "", "Austin", "TX", "78701"],
      ["P-003", "Cy Moe", "9 Oak Ave", "", "Newark", "NJ", "07102"]]);
    const t = parseAddresses("Name\tStreet\tStreet 2\tCity\tState\tZip\nAsh Example\t45 Example St\t\tLos Angeles\tCA\t90012\nBo Lee\t2 Elm St\tSuite 5\tAustin\tTX\t78701-0001");
    eq(t.problems, []);
    eq(t.orders.map((o) => [o.name, o.address2, o.city, o.state, o.zip, o.line]), [["Ash Example", "", "Los Angeles", "CA", "90012", 2], ["Bo Lee", "Suite 5", "Austin", "TX", "78701-0001", 3]]);
  },
  "parseAddresses: problems reported, good ones still parsed": async () => {
    const r = parseAddresses("Ash Example\n45 Example St\nLos Angeles, CA 90012\n\nJust a name\nsomewhere\n\nBo Lee\nAustin, TX 78701\n\n555-123-4567\nfoo@bar.com");
    eq(r.orders.map((o) => o.name), ["Ash Example"]);
    eq(r.problems.length, 2);
    ok(r.problems[0].text.includes("Just a name") && /city, state and ZIP/.test(r.problems[0].reason), JSON.stringify(r.problems[0]));
    ok(r.problems[1].text.includes("Bo Lee") && /street/i.test(r.problems[1].reason), JSON.stringify(r.problems[1]));
    eq(parseAddresses(""), { orders: [], problems: [] });
  },
  "Pirate Ship: the Shipments export (.xlsx) reads like a real one": async () => {
    const rows = await readXlsx(await (await fetch("../samples/pirateship-shipments-sample.xlsx")).arrayBuffer());
    eq(rows[0].slice(0, 6), ["Created Date", "Recipient", "Email", "Tracking Number", "Cost", "Status"]);
    eq(rows[1][2], "", "an empty cell left out of the file still keeps the columns in place");
    eq(rows[1][3], "9300110000000000000005");
    eq(rows[1][4], "4.97", "number cells too");
    const r = readShipments(rows);
    eq(r.voided, 1, "the refunded label is left out");
    eq(r.shipments.length, 5);
    eq(r.shipments[0], { name: "Marcus Delgado", tracking: "9300110000000000000005", carrier: "USPS", cost: 4.97, created: "2026-10-18",
      status: "Purchased", orderId: "", zip: "" });
    // What a label cost travels with its match, and with a label whose tracking is on its order already.
    const m = matchShipments([{ name: "Ann Lee", tracking: "9400100000000000000011", carrier: "USPS", cost: 5.1, created: "2026-10-18" },
      { name: "Bo Day", tracking: "9400100000000000000012", carrier: "USPS", cost: 6.2, created: "2026-10-18" }],
    [{ id: "C-1", name: "Ann Lee", date: "2026-10-17", tracking: "" }, { id: "C-2", name: "Bo Day", date: "2026-10-17", tracking: "9400100000000000000012" }]);
    eq(m.matches.map((x) => [x.orderId, x.cost]), [["C-1", 5.1]]);
    eq(m.already.map((x) => [x.orderId, x.cost]), [["C-2", 6.2]]);
    eq(readShipments([["Recipient", "Tracking Number", "Cost"], ["Cy Fox", "9400100000000000000013", "$1,004.50"], ["Di Moss", "9400100000000000000014", ""]]).shipments.map((s) => s.cost), [1004.5, 0]);
    eq(r.shipments[2].name, "rafael ito brandt", "trailing comma trimmed");
    let bad = null;
    try { await readXlsx(new TextEncoder().encode("not a zip").buffer); } catch (e) { bad = e; }
    ok(bad, "a file that isn't an .xlsx is refused");
  },
  "Pirate Ship: a .csv export and the helpers": async () => {
    const r = shipmentsFromCsv("Created Date,Recipient,Tracking Number,Status,Order ID,Zipcode\n2026-10-18,Ash Example,9400 1000 0000 0000 0000 01,Purchased,SAMPLE-0001,90012\n");
    eq(r.shipments[0].tracking, "9400100000000000000001");
    eq(r.shipments[0].orderId, "SAMPLE-0001");
    eq(r.shipments[0].zip, "90012");
    eq(shipmentsFromCsv("Order #,FirstName\n1,A\n"), null, "a TCGplayer file isn't a Shipments export");
    eq(nameKey("  Zo\u00eb  O'Neil-Smith "), "zoe o neil smith");
    eq(isoDate("9/4/26 3:04 PM EDT"), "2026-09-04");
    eq(isoDate("2026-10-19"), "2026-10-19");
    eq(isoDate("soon"), "");
  },
  "Pirate Ship: labels go to the one open order of that buyer, never guessed": async () => {
    const S = (name, tracking, created, extra = {}) => ({ name, tracking, carrier: "USPS", created, status: "Purchased", orderId: "", zip: "", ...extra });
    const C = (id, name, date, extra = {}) => ({ id, name, zip: "", date, tracking: "", shipped: false, ...extra });
    const m = matchShipments([
      S("Ash Example", "T1", "2026-10-18"),                    // one open order
      S("ASH  EXAMPLE", "T2", "2026-10-19"),                   // same buyer again: the first label took the order -> conflict
      S("Bo Lee", "T3", "2026-10-18"),                         // two open orders -> not guessed
      S("Cy Moe", "T4", "2026-10-18"),                         // already has this tracking
      S("Di Ray", "T5", "2026-10-18"),                         // her only order is from long ago
      S("Ed Fox", "T6", "2026-10-18", { orderId: "E-2" }),     // the Order ID column decides
      S("Fay Kim", "T7", "2026-10-18"),                        // one ticked Shipped (envelope), one open: the open one
      S("Gus Tan Moreno", "T8", "2026-10-18"),                 // first + last name when the middle name differs
      S("Hal Ng", "T9", "2026-10-18", { zip: "10001" }),       // ZIP picks between two buyers of the same name
      S("Old Timer", "T0", "2026-07-01"),                      // before every known order: summed up, not listed
    ], [
      C("A-1", "Ash Example", "2026-10-15"),
      C("B-1", "Bo Lee", "2026-10-14"), C("B-2", "Bo Lee", "2026-10-15"),
      C("C-1", "Cy Moe", "2026-10-15", { tracking: "T4" }),
      C("D-1", "Di Ray", "2026-08-01"),
      C("E-1", "Ed Fox", "2026-10-15"), C("E-2", "Ed Fox", "2026-10-16"),
      C("F-1", "Fay Kim", "2026-10-15", { shipped: true }), C("F-2", "Fay Kim", "2026-10-16"),
      C("G-1", "Gus Moreno", "2026-10-16"),
      C("H-1", "Hal Ng", "2026-10-16", { zip: "94110" }), C("H-2", "Hal Ng", "2026-10-16", { zip: "10001-2345" }),
    ]);
    eq(m.matches.map((x) => `${x.orderId} ${x.tracking}`).sort(), ["A-1 T1", "E-2 T6", "F-2 T7", "G-1 T8", "H-2 T9"]);
    eq(m.already, [{ orderId: "C-1", tracking: "T4", cost: 0 }]);
    eq(m.conflicts.map((x) => `${x.orderId} ${x.tracking}`), ["A-1 T2"]);
    eq(m.unmatched.map((x) => x.tracking).sort(), ["T3", "T5"]);
    ok(/2 orders/.test(m.unmatched.find((x) => x.tracking === "T3").why), "says why");
    eq(m.older, [{ name: "Old Timer", tracking: "T0" }]);
    // A label bought before the order isn't for it.
    eq(matchShipments([S("Ash Example", "T1", "2026-10-14")], [C("A-1", "Ash Example", "2026-10-15")]).matches, []);
  },
  "parseAddresses: single address with no blank lines is one block": async () => {
    const r = parseAddresses("Ash Example\n45 Example St\nLos Angeles, CA 90012");
    eq(r.orders.length, 1); eq(r.orders[0].city, "Los Angeles");
    const one = parseAddresses("Ash Example, 45 Example St, Los Angeles, CA 90012");
    eq(one.orders.length, 1); eq(one.orders[0].address1, "45 Example St");
  },
};
