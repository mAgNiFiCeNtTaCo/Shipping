// Phone photos: the server's phone/PC split, the Phone photos window, the phone page (phone.html) with its
// waiting-photo queue, the photos in History, and scanning (order QR codes, mailer tracking barcodes). tools/test.py fakes Tailscale and saves into a temp folder.
import { ok, eq } from "./runner.js";
import { KEYS, remove } from "../js/store.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = await fn(); } catch { v = null; }
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out waiting for " + what);
    await sleep(40);
  }
}

const PC = { "X-Ship-Desk": "1" };
const VIA_TAILSCALE = { "X-Forwarded-For": "100.111.33.25", "Tailscale-User-Login": "someone@example.com" };
const PHONE_LS = ["code", "orders", "kind", "pick", "recent", "filter", "palette"].map((k) => "shipdesk.phone." + k);

function clearAll() {
  for (const k of Object.values(KEYS)) remove(k);
  for (const k of PHONE_LS) localStorage.removeItem(k);
}

function dropFrames() {
  for (const f of document.querySelectorAll("iframe.phone-test")) f.remove();
}

async function clearQueue() {
  dropFrames();
  await sleep(50);
  for (const name of ["shipdesk-phone", "shipdesk-phone-pics"]) {
    await new Promise((resolve) => {
      const r = indexedDB.deleteDatabase(name);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    });
  }
}

async function frame(src, id) {
  const f = document.createElement("iframe");
  f.className = "phone-test";
  f.id = id;
  f.style.cssText = "width:420px;height:860px;border:1px solid #999";
  f.src = src;
  document.body.append(f);
  await waitFor(() => f.contentDocument && f.contentDocument.readyState === "complete", src);
  return f;
}

async function openApp(hash = "") {
  const f = await frame("../index.html" + hash, "app-frame");
  const win = await waitFor(() => f.contentWindow.shipdesk && f.contentWindow, "the app to start", 20000);
  win.shipdesk.state.output.saveTo = "downloads";
  win.HTMLAnchorElement.prototype.click = function () {}; // no real downloads
  const Orig = win.jspdf.jsPDF;
  function Quiet(...args) { const d = new Orig(...args); d.save = () => d; return d; }
  Object.assign(Quiet, Orig);
  Quiet.API = Orig.API;
  win.jspdf = { ...win.jspdf, jsPDF: Quiet };
  return { win, doc: f.contentDocument, app: win.shipdesk };
}

const link = async () => (await fetch("/api/phone-link", { headers: PC })).json();

async function openPhone(code) {
  const f = await frame("../phone.html" + (code ? "#k=" + code : ""), "phone-frame-" + Math.random().toString(36).slice(2));
  const win = await waitFor(() => f.contentWindow.shipdeskPhone && f.contentWindow, "the phone page to start");
  return { win, doc: f.contentDocument, phone: win.shipdeskPhone };
}

async function photoFile(name = "IMG_0001.png", w = 1200, h = 800) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.fillStyle = "#c9e4dd"; g.fillRect(0, 0, w, h);
  g.fillStyle = "#136f63"; g.fillRect(w / 4, h / 4, w / 2, h / 2);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  return new File([blob], name, { type: "image/png" });
}

/** Pick orders on the phone the way a finger does (tick their boxes). */
function pick(doc, win, keys) {
  for (const key of keys) {
    const box = doc.querySelector(`#orders input.pick[value="${key}"]`);
    if (!box) throw new Error("order not listed on the phone: " + key);
    box.checked = !box.checked;
    box.dispatchEvent(new win.Event("change", { bubbles: true }));
  }
}

const photosOnPc = async () => (await (await fetch("/api/photos", { headers: PC })).json()).orders;
const sampleText = async () => (await fetch("../samples/tcgplayer-sample.csv")).text();

const tests = {
  "phone: the photo page remembers its own color before pairing": async () => {
    clearAll();
    const { win, doc } = await openPhone();
    const picker = doc.querySelector("#phone-palette");
    eq(picker.options.length, 6);
    picker.value = "berry";
    picker.dispatchEvent(new win.Event("change", { bubbles: true }));
    eq(doc.documentElement.dataset.palette, "berry");
    dropFrames();
    const again = await openPhone();
    eq(again.doc.documentElement.dataset.palette, "berry");
    eq(again.doc.querySelector("#phone-palette").value, "berry");
    dropFrames();
    clearAll();
  },

  "server: through Tailscale only the phone page and the phone API answer": async () => {
    const get = (path, headers = {}) => fetch(path, { headers: { ...VIA_TAILSCALE, ...headers }, cache: "no-store" });
    eq((await get("/index.html")).status, 404, "PC app page");
    eq((await get("/js/app.js")).status, 404, "PC app script");
    eq((await get("/samples/tcgplayer-sample.csv")).status, 404, "sample file");
    eq((await get("/phone.html")).status, 200, "phone page");
    eq((await get("/js/phone.js")).status, 200, "phone script");
    eq((await get("/vendor/zxing-library-0.21.3.min.js")).status, 200, "barcode reader");
    eq((await get("/vendor/zxing-wasm-3.1.6/reader.js")).status, 200, "main barcode reader");
    const bin = await get("/vendor/zxing-wasm-3.1.6/zxing_reader.wasm");
    eq([bin.status, bin.headers.get("Content-Type")], [200, "application/wasm"], "its compiled part");
    eq((await get("/vendor/jspdf.umd.min.js")).status, 404, "other libraries");
    ok((await get("/")).url.endsWith("/phone.html"), "the bare address goes to the phone page");
    eq((await get("/api/phone-link", PC)).status, 403, "pairing code is PC-only");
    eq((await get("/api/photos", PC)).status, 403, "photo list is PC-only");
    eq((await fetch("/api/save?kind=labels&name=a.pdf", { method: "POST", headers: { ...VIA_TAILSCALE, ...PC }, body: "x" })).status, 403, "saving files is PC-only");
    eq((await get("/api/phone/orders")).status, 403, "no pairing code");
    eq((await get("/api/phone/orders", { "X-Ship-Desk-Key": "AAAABBBBCCCC" })).status, 403, "wrong pairing code");
    eq((await fetch("/api/phone-link")).status, 403, "PC page needs the X-Ship-Desk header too");
  },

  "security: protective headers, and the pages still work under their content policy": async () => {
    const page = await fetch("/index.html");
    const csp = page.headers.get("Content-Security-Policy") || "";
    ok(csp.includes("default-src 'self'") && csp.includes("frame-ancestors 'self'") && csp.includes("'wasm-unsafe-eval'"), "content policy: " + csp);
    eq([page.headers.get("X-Content-Type-Options"), page.headers.get("X-Frame-Options"), page.headers.get("Referrer-Policy")],
      ["nosniff", "SAMEORIGIN", "no-referrer"]);
    ok((await fetch("/phone.html")).headers.get("Content-Security-Policy"), "the phone page too");
    ok(!(await fetch("/tests/run.html")).headers.get("Content-Security-Policy"), "not the test pages");
    // Inside the real page: labels (jsPDF) and reading a slip PDF (pdf.js and its worker), watching for blocks.
    const { win, doc, app } = await openApp();
    const blocked = [];
    doc.addEventListener("securitypolicyviolation", (e) => blocked.push(`${e.violatedDirective} ${e.blockedURI}`));
    app.loadCsvText(await sampleText(), "sample.csv");
    const pdfDoc = app.buildPdf();
    await app.loadSlipFile(new win.File([pdfDoc.output("arraybuffer")], "slips.pdf", { type: "application/pdf" }));
    await waitFor(() => app.state.slips && Object.keys(app.state.slips.byOrder || {}).length >= 5, "the slip PDF to be read under the policy");
    eq(blocked, [], "nothing blocked by the content policy");
    dropFrames();
  },

  "security: an order named __proto__ is refused, and can't mark every order shipped": async () => {
    const key = (await link()).code;
    const H = { "X-Ship-Desk-Key": key };
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    for (const bad of ["__proto__", "constructor", "prototype", "has space", "a/b"]) {
      eq((await fetch("/api/phone/photo?" + new URLSearchParams({ order: bad, name: "x", kind: "postoffice", id: "bad12345", taken: "2026-10-25T10:00:00" }),
        { method: "POST", headers: H, body: jpeg })).status, 400, "photo for " + bad);
      eq((await fetch("/api/phone/link", { method: "POST", headers: { ...H, "Content-Type": "application/json" },
        body: JSON.stringify({ id: "badlink01", order: bad, tracking: "9400111899223344550099", carrier: "USPS", taken: "2026-10-25T10:00:00" }) })).status, 400, "link for " + bad);
    }
    // Even if such a note reached the PC page, it's skipped.
    clearAll();
    const { win, app } = await openApp();
    app.loadCsvText(await sampleText(), "sample.csv");
    const realFetch = win.fetch.bind(win);
    win.fetch = (u, o) => (/api\/links(\?|$)/.test(String(u)) && !/links-done/.test(String(u))
      ? Promise.resolve(new Response(JSON.stringify({ ok: true, links: [{ id: "x1", order: "__proto__", orderId: "__proto__", tracking: "9400111899223344550099", carrier: "USPS", taken: "2026-10-25T10:00:00", source: "csv" }] })))
      : realFetch(u, o));
    await app.takePhoneLinks();
    ok(!("shipped" in {}) && !("tracking" in {}), "nothing written onto every object");
    eq(app.printOrders().length, 10, "no order turned shipped");
    eq(app.importFile().count, 0, "nothing in the import file");
    win.fetch = realFetch;
    dropFrames();
  },

  "PC: the header switch turns Ship Desk off (after asking) and on again": async () => {
    eq((await fetch("/api/shutdown", { method: "POST" })).status, 403, "other websites can't turn it off");
    eq((await fetch("/api/shutdown", { method: "POST", headers: { ...PC, ...VIA_TAILSCALE } })).status, 403, "nor the phone");
    eq((await fetch("/api/ping")).status, 403, "the on/off check is for Ship Desk's page");
    ok((await (await fetch("/api/ping", { headers: PC })).json()).ok, "it answers Ship Desk's page");
    const { win, doc, app } = await openApp();
    await waitFor(() => doc.querySelector("#power").dataset.state === "on", "the header to say on");
    ok(doc.querySelector("#power-text").textContent.includes("Ship Desk on"), "says so");
    ok(!doc.querySelector("#btn-power-off").hidden && doc.querySelector("#btn-power-on").hidden, "Turn off shown");
    let asked = "";
    win.confirm = (t) => { asked = t; return false; };
    doc.querySelector("#btn-power-off").click();
    ok(asked.includes("Turn off Ship Desk") && asked.includes("wait on the phone"), "asks first, says what happens");
    eq(app.power.state, "on", "answered no: stays on");
    // The test server only notes the stop; from then on the page's checks get no answer, like a real stop.
    const realFetch = win.fetch.bind(win);
    let off = false;
    win.fetch = (u, o) => (off && /api\/ping/.test(String(u)) ? Promise.reject(new TypeError("Failed to fetch"))
      : realFetch(u, o).then((r) => { if (/api\/shutdown/.test(String(u))) off = true; return r; }));
    win.confirm = () => true;
    doc.querySelector("#btn-power-off").click();
    eq(app.power.state, "stopping");
    await waitFor(async () => (await (await fetch("/__opened")).json()).opened.includes("STOP"), "the server to be asked to stop");
    await waitFor(() => app.power.state === "off", "the header to say off");
    ok(doc.querySelector("#power-text").textContent.includes("off"), "says off");
    const on = doc.querySelector("#btn-power-on");
    ok(!on.hidden && on.getAttribute("href") === "shipdesk://start", "Turn on is the shipdesk://start link");
    // Turn on: Windows starts Ship Desk from the link; here it simply answers again.
    on.addEventListener("click", (e) => e.preventDefault());
    // (openApp turns a link's .click() off to stop downloads, so send the click itself.)
    on.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
    eq(app.power.state, "starting");
    off = false;
    await waitFor(() => app.power.state === "on", "back on", 15000);
    ok(!doc.querySelector("#btn-power-off").hidden && on.hidden, "Turn off again");
    dropFrames();
  },

  "PC: \"Start with Windows\" adds Ship Desk to the startup list and takes it off again": async () => {
    eq((await fetch("/api/autostart?on=1", { method: "POST" })).status, 403, "other websites can't change it");
    eq((await fetch("/api/autostart?on=1", { method: "POST", headers: { ...PC, ...VIA_TAILSCALE } })).status, 403, "nor the phone");
    const { win, doc, app } = await openApp();
    await waitFor(() => !doc.querySelector("#power-auto-wrap").hidden, "the Start with Windows box");
    const box = doc.querySelector("#power-auto");
    ok(!box.checked, "off to begin with (test stand-in for the startup list)");
    box.checked = true;
    box.dispatchEvent(new win.Event("change", { bubbles: true }));
    await waitFor(async () => (await (await fetch("/api/ping", { headers: PC })).json()).autostart === true, "it to be on the startup list");
    eq(app.power.autostart, true);
    // A fresh page shows it ticked.
    dropFrames();
    const again = await openApp();
    await waitFor(() => !again.doc.querySelector("#power-auto-wrap").hidden, "the box again");
    ok(again.doc.querySelector("#power-auto").checked, "ticked after a reload");
    const b2 = again.doc.querySelector("#power-auto");
    b2.checked = false;
    b2.dispatchEvent(new again.win.Event("change", { bubbles: true }));
    await waitFor(async () => (await (await fetch("/api/ping", { headers: PC })).json()).autostart === false, "it to be off the list");
    dropFrames();
  },

  "PC: phone setup from scratch: install Tailscale, sign in, switch on secure addresses, then the QR code": async () => {
    clearAll();
    const tail = (body) => fetch("/__tailnet", { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());
    await tail({ reset: true, installed: false, running: false, needsLogin: true, needEnable: true });
    try {
      const { doc, app } = await openApp();
      const text = () => doc.querySelector("#phone-body").textContent;
      doc.querySelector("#btn-phone").click();
      const install = await waitFor(() => doc.querySelector('#phone-body button[data-phone="install"]'), "Install Tailscale button");
      ok(/Step 1 of 4/.test(text()) && /signed by Tailscale/.test(text()), text());
      install.click();
      await waitFor(() => /installer is open/.test(text()), "says the installer is open");
      ok(!doc.querySelector('#phone-body button[data-phone="install"]'), "no second install while it runs");
      // Installed (the window looks again by itself): sign in next.
      await tail({ installed: true, setup: "" });
      const login = await waitFor(() => doc.querySelector('#phone-body button[data-phone="login"]'), "Sign in button", 8000);
      ok(/Step 2 of 4/.test(text()) && /free for personal use/.test(text()), text());
      login.click();
      const signIn = await waitFor(() => doc.querySelector('#phone-body a[href="https://login.tailscale.com/a/test-sign-in"]'), "Tailscale's sign-in link");
      eq([signIn.target, signIn.rel], ["_blank", "noopener"]);
      await tail({ running: true, needsLogin: false });
      const on = await waitFor(() => doc.querySelector('#phone-body button[data-phone="on"]'), "Switch on button", 8000);
      ok(/Step 3 of 4/.test(text()), text());
      on.click();
      await waitFor(() => doc.querySelector('#phone-body a[href="https://login.tailscale.com/f/serve?node=test"]'), "Tailscale's enable link");
      ok(/switch on secure addresses/.test(text()), text());
      await tail({ needEnable: false });
      doc.querySelector('#phone-body button[data-phone="on"]').click();
      await waitFor(() => doc.querySelector("#phone-body svg.qr"), "QR code");
      ok(/Step 4 of 4/.test(text()) && doc.querySelector('#phone-body a[href^="https://apps.apple.com/"]') && doc.querySelector('#phone-body a[href^="https://play.google.com/"]'),
        "says to put Tailscale on the phone: " + text());
      ok(app.welcomeItems().find((i) => i.id === "phone").done, "ticked on the setup checklist");
      // A PC that's signed in but switched off just connects.
      doc.querySelector("#phone-dialog [data-close]").click();
      await tail({ serving: false, running: false, stopped: true });
      app.openPhone();
      const connect = await waitFor(() => doc.querySelector('#phone-body button[data-phone="login"]'), "Connect button");
      ok(/Connect Tailscale/.test(connect.textContent));
      connect.click();
      await waitFor(() => doc.querySelector('#phone-body button[data-phone="on"]'), "connected: step 3");
    } finally {
      await tail({ reset: true });
      dropFrames();
    }
  },

  "PC: the Phone photos window switches phone access on and shows the QR code and pairing code": async () => {
    clearAll();
    const { win, doc } = await openApp();
    win.confirm = () => true;
    doc.querySelector("#btn-phone").click();
    ok(doc.querySelector("#phone-dialog").open, "window open");
    const on = await waitFor(() => doc.querySelector('#phone-body button[data-phone="on"]'), "Switch on button");
    ok(doc.querySelector("#phone-body").textContent.includes("only your own Tailscale devices"), "says who can open it");
    ok(doc.querySelector("#phone-body").textContent.includes("public list of web certificates"), "says the PC's name becomes public");
    on.click();
    await waitFor(() => doc.querySelector("#phone-body svg.qr"), "QR code");
    const text = doc.querySelector("#phone-body").textContent;
    ok(/https:\/\/test-pc\.example\.ts\.net:\d+\/phone\.html/.test(text), "address shown");
    const code = doc.querySelector(".pair-code").textContent;
    ok(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code), "pairing code: " + code);
    eq((await link()).ready, true, "server says ready");
    doc.querySelector('#phone-body button[data-phone="newcode"]').click();
    await waitFor(() => doc.querySelector(".pair-code") && doc.querySelector(".pair-code").textContent !== code, "a new code");
    doc.querySelector('#phone-body button[data-phone="off"]').click();
    await waitFor(() => doc.querySelector('#phone-body button[data-phone="on"]'), "off again");
    doc.querySelector('#phone-body button[data-phone="on"]').click();
    await waitFor(() => doc.querySelector("#phone-body svg.qr"), "on again");
    doc.querySelector("#phone-dialog [data-close]").click();
    ok(!doc.querySelector("#phone-dialog").open, "closed");
    dropFrames();
  },

  "phone: lists the PC's orders; one photo goes to every picked order and is saved in Saved\\Photos": async () => {
    clearAll();
    await clearQueue();
    const { app, doc: pcDoc } = await openApp();
    app.loadCsvText(await sampleText(), "sample.csv");
    pcDoc.querySelector("#btn-pdf").click();
    ok(await app.syncPhoneOrders(true), "order list sent");
    const { code } = await link();
    const { win, doc, phone } = await openPhone(code.replace(/-/g, ""));
    await waitFor(() => phone.state.link === "ok" && phone.state.orders.length === 10, "the phone to get 10 orders");
    ok(doc.querySelector("#pair").hidden, "paired");
    ok(doc.querySelector("#status").textContent.includes("Connected"), "status says connected: " + doc.querySelector("#status").textContent);
    ok(!/Example St|Larkspur/.test(JSON.stringify(phone.state.orders)), "no street addresses on the phone");
    ok(doc.querySelector("#btn-cam").disabled, "camera waits for an order");
    pick(doc, win, ["SAMPLE-0001", "SAMPLE-0002"]);
    doc.querySelector('#kinds button[data-kind="packed"]').click();
    ok(doc.querySelector("#picked").textContent.includes("Packed photo for 2 orders"), "bar says what happens");
    ok(!doc.querySelector("#btn-cam").disabled, "camera ready");
    const dt = new win.DataTransfer();
    dt.items.add(await photoFile());
    const input = doc.querySelector("#in-cam");
    input.files = dt.files;
    input.dispatchEvent(new win.Event("change", { bubbles: true }));
    await waitFor(async () => (await phone.queueAll()).length === 0 && doc.querySelector("#recent .shot.saved"), "the photo to reach the PC");
    ok(doc.querySelector("#recent").textContent.includes("Saved on PC"), "phone says saved");
    const pc = await photosOnPc();
    for (const key of ["SAMPLE-0001", "SAMPLE-0002"]) {
      eq([pc[key].packed, pc[key].total], [1, 1], key);
      const p = pc[key].photos[0];
      ok(new RegExp(`^${key} [^/]+/Packed \\d{4}-\\d{2}-\\d{2} \\d{2}-\\d{2}-\\d{2} [a-z0-9]{6}\\.jpg$`).test(p.file), "file name: " + p.file);
      const bytes = new Uint8Array(await (await fetch(`/api/photo?id=${p.id}&order=${key}`, { headers: PC })).arrayBuffer());
      eq([...bytes.slice(0, 3)], [0xff, 0xd8, 0xff], "saved as a JPEG");
    }
    eq(pc["SAMPLE-0001"].photos[0].id, pc["SAMPLE-0002"].photos[0].id, "same photo for both orders");
    ok(doc.querySelector('#orders input[value="SAMPLE-0001"]').closest("label").textContent.includes("1 saved"), "count on the order");
    dropFrames();
  },

  "phone: photos taken while the PC can't be reached wait on the phone and send themselves later": async () => {
    const { code } = await link();
    let { win, doc, phone } = await openPhone(code);
    await waitFor(() => phone.state.link === "ok", "connected first");
    win.fetch = () => Promise.reject(new TypeError("Failed to fetch")); // the PC is off / out of reach
    eq(await phone.refresh(), "down");
    ok(doc.querySelector("#status").textContent.includes("PC offline"), "status says so");
    ok(!doc.querySelector("#work").hidden, "orders still there from the phone's own copy");
    phone.state.pick = new Set();
    pick(doc, win, ["SAMPLE-0003"]);
    doc.querySelector('#kinds button[data-kind="postoffice"]').click();
    eq(await phone.addFiles([await photoFile("receipt.png", 600, 900)]), 1);
    eq((await phone.queueAll()).length, 1, "kept on the phone");
    ok(doc.querySelector("#recent .shot.waiting"), "shown as waiting");
    ok(doc.querySelector("#queue-note").textContent.includes("kept on this phone"), "explains it");
    ok(doc.querySelector("#status").textContent.includes("1 waiting"), "status counts it");
    ok(!(await photosOnPc())["SAMPLE-0003"], "nothing on the PC yet");
    // The page is closed and opened again later, with the PC back.
    dropFrames();
    ({ win, doc, phone } = await openPhone());
    ok(phone.state.code, "the phone remembered its code");
    await waitFor(async () => (await phone.queueAll()).length === 0, "the waiting photo to be sent");
    const pc = await photosOnPc();
    eq([pc["SAMPLE-0003"].postoffice, pc["SAMPLE-0003"].total], [1, 1], "post office photo saved");
    ok(/^SAMPLE-0003 [^/]+\/Post office /.test(pc["SAMPLE-0003"].photos[0].file), pc["SAMPLE-0003"].photos[0].file);
    await waitFor(() => doc.querySelector("#recent .shot.saved"), "phone shows it saved");
    dropFrames();
  },

  "phone: a wrong pairing code keeps photos waiting until the right code is entered": async () => {
    const { code } = await link();
    const { win, doc, phone } = await openPhone();
    await waitFor(() => phone.state.link === "ok", "connected");
    eq(await phone.setCode("WRONG-WRONG-WR"), "code");
    ok(!doc.querySelector("#pair").hidden, "asks for the code again");
    ok(doc.querySelector("#status").textContent.includes("Code out of date"), "status says why");
    phone.state.pick = new Set();
    pick(doc, win, ["SAMPLE-0004"]);
    doc.querySelector('#kinds button[data-kind="contents"]').click();
    await phone.addFiles([await photoFile("cards.png", 400, 400)]);
    eq((await phone.queueAll()).length, 1, "kept, not dropped");
    const box = doc.querySelector("#pair-code");
    box.value = code.toLowerCase();
    doc.querySelector("#pair-form").dispatchEvent(new win.Event("submit", { cancelable: true }));
    await waitFor(async () => (await phone.queueAll()).length === 0, "sent after the right code");
    eq((await photosOnPc())["SAMPLE-0004"].contents, 1);
    dropFrames();
  },

  "server: a photo sent twice is saved once; non-photos and bad details are refused": async () => {
    const key = (await link()).code;
    const H = { "X-Ship-Desk-Key": key };
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const send = (q, body = jpeg) => fetch("/api/phone/photo?" + new URLSearchParams(q), { method: "POST", headers: H, body });
    const q = { order: "SAMPLE-0005", name: "Test Buyer", kind: "contents", id: "dup123abc", taken: "2026-10-20T10:11:12" };
    const a = await (await send(q)).json();
    const b = await (await send(q)).json();
    ok(a.ok && b.ok && b.again, "second copy recognised");
    eq(a.file, b.file);
    eq((await photosOnPc())["SAMPLE-0005"].total, 1, "saved once");
    eq((await send({ ...q, id: "text12345" }, "hello")).status, 400, "not a picture");
    eq((await send({ ...q, kind: "selfie" })).status, 400, "unknown kind");
    eq((await send({ ...q, id: "../../x" })).status, 400, "bad id");
    eq((await send({ ...q, order: "" })).status, 400, "no order");
    const odd = await (await send({ ...q, id: "slash1234", order: "paste:a/b\\c|12345", name: 'A/B\\C:"*?' })).json();
    ok(odd.ok && !/[\\:*?"<>|]/.test(odd.file) && odd.file.split("/").length === 2, "unsafe characters left out of the folder: " + odd.file);
  },

  "PC: History shows each order's photos and opens them": async () => {
    const { win, doc, app } = await openApp("#history");
    await waitFor(() => doc.querySelector('#history-table tr[data-key="SAMPLE-0001"] .h-photos'), "photo count in History");
    const row = doc.querySelector('#history-table tr[data-key="SAMPLE-0001"]');
    ok(row.querySelector(".c-photos").textContent.includes("1 photo"), row.querySelector(".c-photos").textContent);
    ok(row.querySelector(".c-photos").textContent.includes("1 packed"), "says what kind");
    ok(doc.querySelector('#history-table tr[data-key="SAMPLE-0009"] .c-photos').textContent.includes("No photos"), "orders without photos");
    row.querySelector(".h-photos").click();
    const dlg = doc.querySelector("#photos-dialog");
    ok(dlg.open, "photos window open");
    ok(doc.querySelector("#photos-h").textContent.includes("SAMPLE-0001"), "title names the order");
    ok(dlg.textContent.includes("Packed, ready to ship (1)"), "grouped by kind");
    await waitFor(() => { const img = dlg.querySelector(".photo img"); return img && img.src.startsWith("blob:") && img.complete && img.naturalWidth > 0; }, "the photo to load");
    [...dlg.querySelectorAll("button")].find((b) => b.textContent.includes("photo folder")).click();
    await waitFor(async () => (await (await fetch("/__opened")).json()).opened.some((p) => /Photos[\\/]SAMPLE-0001 /.test(p)), "the order's folder to open");
    dlg.querySelector("[data-close]").click();
    ok(!dlg.open, "closed");
    eq(Object.keys(app.state.photos).length >= 4, true, "photo summary loaded");
    win.confirm = () => true;
    clearAll();
    await clearQueue();
  },
};

// ---------- scanning: order QR codes on what Ship Desk prints, tracking barcodes on bought labels ----------

const pdfjs = window.pdfjsLib;
if (pdfjs && !pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = "../vendor/pdf.worker.min.js";

// A page of a jsPDF doc as a picture, about as sharp as a phone camera sees a label (scale 2 = 144 dots per inch).
async function pagePicture(doc, n = 1, scale = 2) {
  const pdf = await pdfjs.getDocument({ data: doc.output("arraybuffer") }).promise;
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale });
  const c = document.createElement("canvas");
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  await page.render({ canvasContext: c.getContext("2d"), viewport: vp }).promise;
  return c;
}

const ORDER = (id, extra = {}) => ({ id, name: "Ash Example", firstName: "Ash", lastName: "Example", address1: "45 Example St", address2: "",
  city: "Los Angeles", state: "CA", zip: "90012", country: "US", orderDate: "10/1/2026", itemCount: 2, value: 9.99, items: [], row: { "Order #": id }, ...extra });
const RETURN_ADDR = { name: "Taco Card Shop", street: "12 Return Rd", city: "Austin", state: "TX", zip: "78701" };

// Code 128 (set C, digits) with FNC1, the way USPS labels print their tracking barcode (GS1-128 "IMpb").
const C128 = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 "
  + "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 "
  + "131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 "
  + "213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 "
  + "112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 "
  + "421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112").split(" ");

function code128Canvas(groups, { module = 3, height = 140, turn = false } = {}) {
  // groups: digit strings; an FNC1 goes in front of each one (GS1 style).
  const values = [105];
  for (const g of groups) {
    values.push(102);
    for (let i = 0; i < g.length; i += 2) values.push(Number(g.slice(i, i + 2)));
  }
  values.push(values.reduce((s, v, i) => s + v * (i || 1), 0) % 103, 106);
  const widths = values.map((v) => C128[v]).join("").split("").map(Number);
  const quiet = 12;
  const total = widths.reduce((a, b) => a + b, 0) + quiet * 2;
  const c = document.createElement("canvas");
  c.width = (turn ? height + 40 : total * module);
  c.height = (turn ? total * module : height + 40);
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#000";
  let x = quiet * module;
  widths.forEach((w, i) => {
    if (i % 2 === 0) { if (turn) g.fillRect(20, x, height, w * module); else g.fillRect(x, 20, w * module, height); }
    x += w * module;
  });
  return c;
}

// A 1440 x 1920 phone camera picture of a mailer: the white label (with its tracking barcode, module px per bar
// unit) on a coloured mailer, tilted, a bit soft, grainy and unevenly lit. The old reader read 15 of 96 of these.
function cameraPicture({ module = 2.2, blur = 0.6, tilt = 0, sideways = false, mailer = "#6d5c48", digits = ["42090012", "9400111899223344550001"] } = {}) {
  const W = 1440, H = 1920;
  const bar = document.createElement("canvas");
  bar.width = W; bar.height = H;
  const g = bar.getContext("2d");
  g.fillStyle = mailer; g.fillRect(0, 0, W, H);
  g.translate(W / 2, H / 2);
  g.rotate(((sideways ? 90 : 0) + tilt) * Math.PI / 180);
  const values = [105];
  for (const d of digits) { values.push(102); for (let i = 0; i < d.length; i += 2) values.push(Number(d.slice(i, i + 2))); }
  values.push(values.reduce((s, v, i) => s + v * (i || 1), 0) % 103, 106);
  const widths = values.map((v) => C128[v]).join("").split("").map(Number);
  const bw = widths.reduce((a, b) => a + b, 0) * module, bh = Math.max(60, bw * 0.22);
  g.fillStyle = "#f4f2ec"; g.fillRect(-bw / 2 - 120, -bh * 2.5, bw + 240, bh * 5);
  g.fillStyle = "#222"; g.font = "bold 40px sans-serif"; g.fillText("USPS TRACKING # EP", -bw / 2, -bh / 2 - 30);
  let x = -bw / 2;
  widths.forEach((w, i) => { if (i % 2 === 0) g.fillRect(x, -bh / 2, w * module, bh); x += w * module; });
  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const o = out.getContext("2d");
  o.filter = `blur(${blur}px)`;
  o.drawImage(bar, 0, 0);
  o.filter = "none";
  const light = o.createLinearGradient(0, 0, W, H);
  light.addColorStop(0, "rgba(0,0,0,0)"); light.addColorStop(1, "rgba(0,0,0,0.35)");
  o.fillStyle = light; o.fillRect(0, 0, W, H);
  const img = o.getImageData(0, 0, W, H);
  let r = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    r = (r * 9301 + 49297) % 233280;
    const n = (r / 233280 - 0.5) * 40;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
  }
  o.putImageData(img, 0, 0);
  return out;
}

async function phoneWithOrders() {
  clearAll();
  await clearQueue();
  const { app, doc: pcDoc } = await openApp();
  app.loadCsvText(await sampleText(), "sample.csv");
  ok(await app.syncPhoneOrders(true), "order list sent");
  const { code } = await link();
  const p = await openPhone(code.replace(/-/g, ""));
  await waitFor(() => p.phone.state.link === "ok" && p.phone.state.orders.length === 10, "the phone to get 10 orders");
  return { app, pcDoc, ...p };
}

Object.assign(tests, {
  "scan: what a scanned code means (order QR, USPS/UPS tracking, other text)": async () => {
    const { parseScan } = await import("../js/phone.js");
    eq(parseScan("SHIPDESK:SAMPLE-0001"), { type: "order", key: "SAMPLE-0001" });
    eq(parseScan("SHIPDESK:paste:ash example|90012"), { type: "order", key: "paste:ash example|90012" });
    eq(parseScan("420900129400111899223344556677"), { type: "tracking", tracking: "9400111899223344556677", carrier: "USPS" }, "420 + ZIP");
    eq(parseScan("42090012\u001d9400111899223344556677"), { type: "tracking", tracking: "9400111899223344556677", carrier: "USPS" }, "with the GS1 separator");
    eq(parseScan("420987651234" + "9400111899223344556677").tracking, "9400111899223344556677", "420 + ZIP+4");
    eq(parseScan("]C1420900129400111899223344556677").tracking, "9400111899223344556677", "GS1 symbology prefix");
    eq(parseScan("9400 1118 9922 3344 5566 77"), { type: "tracking", tracking: "9400111899223344556677", carrier: "USPS" });
    eq(parseScan("1Z999AA10123456784"), { type: "tracking", tracking: "1Z999AA10123456784", carrier: "UPS" });
    eq(parseScan("https://example.com/store").type, "text");
    eq(parseScan(""), null);
    // "420" + ZIP alone is the routing part, not a tracking number (read as one on 2026-11-26)
    eq(parseScan("420123459876"), { type: "zip", zip: "123459876" }, "420 + ZIP+4 alone");
    eq(parseScan("42012345"), { type: "zip", zip: "12345" }, "420 + ZIP alone");
  },

  "scan: the order QR code on every printed format reads back as the order (sideways labels too)": async () => {
    const { renderPdf } = await import("../js/render.js");
    const { decodeCanvas } = await import("../js/phone.js");
    const list = [ORDER("QR-1001-ABCDEF"), ORDER("QR-1002", { name: "Misty Waters", zip: "10001" })];
    for (const format of ["thermal4x6", "thermal6x4", "letter1", "letter3", "letter4", "labelSlip", "envelope10"]) {
      const doc = renderPdf(list.slice(0, 1), { format, slips: true, returnAddress: RETURN_ADDR, design: { qrUrl: "" } });
      eq(await decodeCanvas(await pagePicture(doc, 1)), "SHIPDESK:QR-1001-ABCDEF", format + " label");
      if (format.startsWith("thermal")) eq(await decodeCanvas(await pagePicture(doc, 2)), "SHIPDESK:QR-1001-ABCDEF", format + " packing slip");
    }
    const pasted = renderPdf([ORDER("P-001")], { format: "thermal4x6", slips: false, source: "paste", returnAddress: RETURN_ADDR });
    eq(await decodeCanvas(await pagePicture(pasted)), "SHIPDESK:paste:ash example|90012", "pasted addresses: name + ZIP");
    const both = renderPdf(list.slice(0, 1), { format: "thermal4x6", slips: false, returnAddress: RETURN_ADDR, design: { qrUrl: "https://example.com/my-store" } });
    eq(await decodeCanvas(await pagePicture(both)), "SHIPDESK:QR-1001-ABCDEF", "a label with the shop-link QR too: the order's code wins");
    const off = renderPdf(list.slice(0, 1), { format: "thermal4x6", slips: false, returnAddress: RETURN_ADDR, design: { orderQr: false } });
    eq(await decodeCanvas(await pagePicture(off)), "", "switched off: no code");
  },

  "scan: a USPS tracking barcode reads back, upright or sideways": async () => {
    const { decodeCanvas, parseScan } = await import("../js/phone.js");
    for (const sum of C128.slice(0, 106)) eq(sum.split("").reduce((a, b) => a + Number(b), 0), 11, "Code 128 table");
    for (const turn of [false, true]) {
      const text = await decodeCanvas(code128Canvas(["42090012", "9400111899223344556677"], { turn }));
      eq(parseScan(text).tracking, "9400111899223344556677", (turn ? "sideways: " : "upright: ") + JSON.stringify(text));
    }
  },

  "scan: a tracking barcode on a darker mailer, a bit soft and tilted, reads in one look": async () => {
    const { decodeFrame, parseScan } = await import("../js/phone.js");
    const cases = [
      { mailer: "#6d5c48", module: 2.2, blur: 0.6, tilt: 4 },                 // kraft mailer, tilted
      { mailer: "#6d5c48", module: 2.2, blur: 0.6, tilt: 4, sideways: true }, // ...held sideways
      { mailer: "#9a9a9a", module: 3, blur: 1.2 },                            // grey mailer, soft
      { mailer: "#ffffff", module: 1.8, blur: 0.6, sideways: true },          // white mailer, small
    ];
    for (const c of cases) {
      const pic = cameraPicture(c);
      const t = performance.now();
      const text = await decodeFrame(pic, pic.width, pic.height);
      const ms = performance.now() - t;
      const s = parseScan(text);
      eq(s && s.tracking, "9400111899223344550001", JSON.stringify(c) + " read " + JSON.stringify(text));
      ok(ms < 1500, `${JSON.stringify(c)}: one look took ${ms.toFixed(0)} ms`);
    }
  },

  "scan: the JavaScript reader's Code 128 finds a barcode with dark print in front of it on the same line": async () => {
    const { decodeFrame, readers } = await import("../js/phone.js");
    readers.wasm = false;
    try {
      const pic = cameraPicture({ mailer: "#ffffff", module: 3, blur: 0.6 });
      await decodeFrame(pic, pic.width, pic.height); // loads the JavaScript reader (and its fix)
    } finally {
      readers.wasm = true;
    }
    const Z = window.ZXing;
    const c = document.createElement("canvas");
    const code = code128Canvas(["42090012", "9400111899223344556677"]);
    c.width = code.width + 200; c.height = code.height;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#000"; g.fillRect(10, 0, 60, c.height); // the table edge / a label border
    g.drawImage(code, 160, 0);
    const reader = new Z.MultiFormatReader();
    reader.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128]]]));
    const r = reader.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c))));
    eq(r.getText(), "420900129400111899223344556677");
  },

  "scan: if the main reader can't start, the JavaScript reader still reads barcodes and QR codes": async () => {
    const { decodeFrame, parseScan, readers } = await import("../js/phone.js");
    readers.wasm = false;
    try {
      const pic = cameraPicture({ mailer: "#ffffff", module: 3, blur: 0.6 });
      eq(parseScan(await decodeFrame(pic, pic.width, pic.height)).tracking, "9400111899223344550001", "barcode");
      const side = cameraPicture({ mailer: "#9a9a9a", module: 3, blur: 0.6, sideways: true });
      eq(parseScan(await decodeFrame(side, side.width, side.height)).tracking, "9400111899223344550001", "sideways, grey mailer");
    } finally {
      readers.wasm = true;
    }
  },

  "scan: the live camera finds the order QR code on a label and picks the order": async () => {
    const { win, doc, phone } = await phoneWithOrders();
    const { renderPdf } = await import("../js/render.js");
    const label = await pagePicture(renderPdf([ORDER("SAMPLE-0007")], { format: "thermal4x6", slips: false, returnAddress: RETURN_ADDR }), 1, 2);
    // A fake camera: a canvas in the phone page showing the label, as a video stream.
    const cam = doc.createElement("canvas");
    cam.width = 1280; cam.height = 960;
    const paint = () => { const g = cam.getContext("2d"); g.fillStyle = "#7a6a55"; g.fillRect(0, 0, 1280, 960); g.drawImage(label, 340, 30, 600, 900); };
    paint();
    const painter = setInterval(paint, 100);
    win.navigator.mediaDevices.getUserMedia = async () => cam.captureStream(10);
    try {
      doc.querySelector("#btn-scan").click();
      ok(!doc.querySelector("#scanner").hidden, "scanner open");
      await waitFor(() => phone.scan.found.includes("SAMPLE-0007"), "the camera to read the label", 15000);
      ok(doc.querySelector("#scan-found").textContent.includes("SAMPLE-0007"), "shows what it found");
      eq(phone.readers.used, "wasm", "the main (WebAssembly) reader ran inside the page, content policy and all");
      ok(doc.querySelector("#scan-msg").textContent.includes("Got SAMPLE-0007"), doc.querySelector("#scan-msg").textContent);
      eq(doc.querySelector("#scan-done").textContent, "Done (1)");
      doc.querySelector("#scan-done").click();
      ok(doc.querySelector("#scanner").hidden, "closed");
      ok(phone.scan.stream && phone.scan.stream.getVideoTracks()[0].readyState === "live", "the camera stays ready for a while");
      let asked = 0;
      const ask = win.navigator.mediaDevices.getUserMedia;
      win.navigator.mediaDevices.getUserMedia = (...a) => { asked++; return ask(...a); };
      doc.querySelector("#btn-scan").click();
      await waitFor(() => phone.scan.open && !doc.querySelector("#scan-msg").textContent.startsWith("Starting"), "the camera screen again");
      eq(asked, 0, "opening the camera again doesn't ask for it again");
      phone.closeScanner(false);
      phone.stopCamera(true);
      ok(!phone.scan.stream, "switched off when the app goes to the background");
      eq([...phone.state.pick], ["SAMPLE-0007"], "the scanned order is picked");
      ok(doc.querySelector("#picked").textContent.includes("SAMPLE-0007"), "bar names it");
      ok(!doc.querySelector("#btn-cam").disabled, "ready for the photo");
    } finally {
      clearInterval(painter);
      phone.closeScanner(false);
    }
    dropFrames();
  },

  "scan: a mailer's unknown tracking number is given to an order, waits offline, and lands in History and the import file": async () => {
    const { app, win, doc, phone } = await phoneWithOrders();
    win.navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no camera", "NotFoundError"));
    await phone.openScanner();
    ok(!doc.querySelector("#scan-still").hidden, "no camera: offers a still picture instead");
    // A picture of the mailer's label, through "Take a picture of the code".
    const blob = await new Promise((r) => code128Canvas(["42090012", "9400111899223344550001"]).toBlob(r, "image/png"));
    const realFetch = win.fetch;
    win.fetch = () => Promise.reject(new TypeError("Failed to fetch")); // at the post office: the PC can't be reached
    const s = await phone.scanFile(new win.File([blob], "label.png", { type: "image/png" }));
    eq(s && s.tracking, "9400111899223344550001", "read from the picture");
    ok(!doc.querySelector("#scan-ask").hidden, "asks which order");
    ok(doc.querySelector("#scan-ask-text").textContent.includes("9400111899223344550001"), "names the tracking number");
    const choice = doc.querySelector('#scan-ask-list button[data-link="SAMPLE-0006"]');
    ok(choice, "unshipped orders are offered");
    choice.click();
    ok(!doc.querySelector("#scan-ask-confirm").hidden && doc.querySelector("#scan-ask").classList.contains("confirming"), "asks to confirm first");
    eq(phone.scan.found, [], "nothing linked before Yes");
    ok(doc.querySelector("#scan-ask-who").textContent.includes(phone.state.orders.find((o) => o.key === "SAMPLE-0006").name), "names the buyer");
    doc.querySelector("#scan-ask-back").click();
    ok(doc.querySelector("#scan-ask-confirm").hidden && doc.querySelector('#scan-ask-list button[data-link="SAMPLE-0006"]'), "Pick another: the list again");
    doc.querySelector('#scan-ask-list button[data-link="SAMPLE-0006"]').click();
    doc.querySelector("#scan-ask-yes").click();
    await waitFor(() => phone.scan.found.includes("SAMPLE-0006"), "the order to be picked");
    ok(doc.querySelector("#scan-ask").hidden, "question answered");
    const waiting = await phone.queueAll();
    eq(waiting.length, 1, "kept on the phone");
    ok(waiting[0].link && waiting[0].tracking === "9400111899223344550001", "as a tracking link");
    // The same mailer scanned again is now known.
    phone.scan.found = [];
    phone.scan.last = ""; // (a repeat of the same code within 2.5 s counts as the same scan)
    phone.handleScan("420900129400111899223344550001");
    eq(phone.scan.found, ["SAMPLE-0006"], "known tracking number picks the order");
    phone.closeScanner(true);
    ok(doc.querySelector('#orders input[value="SAMPLE-0006"]').closest("label").textContent.includes("Tracking …550001"), "order shows the tracking");
    // Back home: the PC is reachable again.
    win.fetch = realFetch;
    await phone.refresh();
    await waitFor(async () => (await phone.queueAll()).length === 0, "the link to reach the PC");
    eq((await (await fetch("/api/links", { headers: PC })).json()).links.length, 1, "the PC has it");
    eq(await app.takePhoneLinks(), 1, "the PC page takes it");
    const r = app.state.history["SAMPLE-0006"];
    ok(r && r.shipped && r.tracking === "9400111899223344550001" && r.carrier === "USPS", "in History, shipped with tracking: " + JSON.stringify(r));
    eq(app.state.shipped["SAMPLE-0006"].tracking, "9400111899223344550001", "step 4 knows it");
    ok(app.importFile().csv.includes("9400111899223344550001"), "in the TCGplayer import file");
    eq((await (await fetch("/api/links", { headers: PC })).json()).links.length, 0, "taken once");
    eq(await app.takePhoneLinks(), 0, "nothing left to take");
    ok(app.phoneOrders().find((o) => o.key === "SAMPLE-0006").tracking === "9400111899223344550001", "the phone's list carries it");
    dropFrames();
  },

  "scan: the which-order list holds still, and answers itself when the PC gets the tracking number (2026-11-27)": async () => {
    const { app, win, doc, phone } = await phoneWithOrders();
    win.navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no camera", "NotFoundError"));
    await phone.openScanner();
    const T = "9300100000000000000001";
    phone.handleScan("420123459876" + T);
    ok(!doc.querySelector("#scan-ask").hidden, "asks which order");
    const first = doc.querySelector("#scan-ask-list button[data-link]");
    await phone.refresh(); // a background refresh with nothing new
    ok(first.isConnected, "the list isn't redrawn under the finger");
    // On the PC, the tracking number goes on SAMPLE-0008 (typed in step 4); the phone hears about it.
    app.state.shipped["SAMPLE-0008"] = { tracking: T, carrier: "USPS", shipped: true, at: app.today() };
    ok(await app.syncPhoneOrders(true), "order list sent again");
    await phone.refresh();
    ok(doc.querySelector("#scan-ask").hidden, "question closed");
    eq(phone.scan.found, ["SAMPLE-0008"], "the order with that tracking number is picked");
    eq((await phone.queueAll()).filter((q) => q.link).length, 0, "no link made");
    // linkTracking itself refuses a number another order has (a stale tap)
    eq(await phone.linkTracking("SAMPLE-0001", T, "USPS"), false, "refused for another order");
    eq((await phone.queueAll()).filter((q) => q.link).length, 0, "still no link");
    phone.closeScanner(true);
    dropFrames();
  },

  "scan: the PC leaves a phone's tracking number off an order when another order already has it": async () => {
    const { app, pcDoc } = await phoneWithOrders();
    const T = "9300100000000000000002";
    app.state.shipped["SAMPLE-0008"] = { tracking: T, carrier: "USPS", shipped: true, at: app.today() };
    const { code } = await link();
    const r = await fetch("/api/phone/link", { method: "POST", headers: { "X-Ship-Desk-Key": code.replace(/-/g, ""), "Content-Type": "application/json" },
      body: JSON.stringify({ id: "clash-" + Date.now(), order: "SAMPLE-0002", name: "Brenna O'Callahan", tracking: T, carrier: "USPS", taken: "2026-11-27T16:25:36" }) });
    ok(r.ok, "the phone's link reached the PC");
    eq(await app.takePhoneLinks(), 1, "taken");
    ok(!(app.state.shipped["SAMPLE-0002"] && app.state.shipped["SAMPLE-0002"].tracking === T), "not put on the second order");
    const h = app.state.history["SAMPLE-0002"];
    ok(!(h && h.tracking === T), "History unchanged for it");
    const msg = pcDoc.querySelector("#match-msg");
    ok(!msg.hidden && /already on/.test(msg.textContent) && msg.textContent.includes(T), "step 4 says so: " + msg.textContent);
    eq((await (await fetch("/api/links", { headers: PC })).json()).links.length, 0, "the link is done (not taken again)");
    const other = app.trackingElsewhere(T, "SAMPLE-0002");
    eq(other && other.id, "SAMPLE-0008", "trackingElsewhere finds the order that has it");
    eq(app.trackingElsewhere(T, "SAMPLE-0008"), null, "but not the order itself");
    dropFrames();
  },

  "scan: a mailer whose order isn't listed becomes a new entry (name + tracking); its order # added on the PC later": async () => {
    const { app, pcDoc, win, doc, phone } = await phoneWithOrders();
    win.navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no camera", "NotFoundError"));
    await phone.openScanner();
    phone.handleScan("420490009400111899223344550077");
    ok(!doc.querySelector("#scan-new").closest("#scan-ask").hidden, "offers a new entry");
    doc.querySelector("#scan-new").dispatchEvent(new win.Event("submit", { cancelable: true }));
    ok(!(await phone.queueAll()).length, "no name: nothing made yet");
    doc.querySelector("#scan-new-name").value = "Robin Sample";
    doc.querySelector("#scan-new").dispatchEvent(new win.Event("submit", { cancelable: true }));
    const key = "mailer:9400111899223344550077";
    await waitFor(() => phone.scan.found.includes(key), "the new entry to be picked");
    phone.closeScanner(true);
    eq([...phone.state.pick], [key]);
    ok(doc.querySelector("#picked").textContent.includes("Robin Sample"), doc.querySelector("#picked").textContent);
    doc.querySelector('#kinds button[data-kind="packed"]').click();
    await phone.addFiles([await photoFile("mailer.png", 800, 600)]);
    await waitFor(async () => (await phone.queueAll()).length === 0, "the tracking # and photo to reach the PC");
    let pc = await photosOnPc();
    ok(/^Robin Sample 9400111899223344550077\/Packed /.test(pc[key].photos[0].file), "photo folder: " + pc[key].photos[0].file);
    await phone.refresh();
    ok(phone.state.orders.some((o) => o.key === key && o.tracking === "9400111899223344550077"), "the PC's list keeps the entry");
    ok(doc.querySelector("#orders").textContent.includes("No order # yet"), "shown without an order #");
    eq(await app.takePhoneLinks(), 1);
    const r = app.state.history[key];
    ok(r && r.name === "Robin Sample" && r.tracking === "9400111899223344550077" && r.shipped && r.source === "mailer" && !r.id, JSON.stringify(r));
    // On the PC, type the TCGplayer order # into the entry in History.
    app.showView("history");
    const box = await waitFor(() => pcDoc.querySelector(`#history-table tr[data-key="${key}"] .h-oid`), "the order # box");
    ok(box.closest("td").textContent.includes("Mailer scanned on the phone"), "says where it came from");
    box.value = "TCG-ABC-123";
    box.dispatchEvent(new pcDoc.defaultView.Event("change", { bubbles: true }));
    await waitFor(() => app.state.history["TCG-ABC-123"] && !app.state.history[key], "the entry to become the order");
    const now = app.state.history["TCG-ABC-123"];
    ok(now.id === "TCG-ABC-123" && now.source === "csv" && now.name === "Robin Sample" && now.tracking === "9400111899223344550077", JSON.stringify(now));
    eq(app.state.shipped["TCG-ABC-123"].tracking, "9400111899223344550077", "step 4 knows it");
    pc = await waitFor(async () => { const all = await photosOnPc(); return all["TCG-ABC-123"] && all; }, "the photo to move to the order");
    ok(!pc[key], "no photos left under the mailer");
    ok(/^TCG-ABC-123 Robin Sample\/Packed /.test(pc["TCG-ABC-123"].photos[0].file), "photo moved: " + pc["TCG-ABC-123"].photos[0].file);
    // A photo the phone took before it heard about the order # still goes to the order.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    const late = await (await fetch("/api/phone/photo?" + new URLSearchParams({ order: key, name: "Robin Sample", kind: "contents", id: "late12345", taken: "2026-10-20T18:00:00" }),
      { method: "POST", headers: { "X-Ship-Desk-Key": (await link()).code }, body: jpeg })).json();
    ok(late.ok && late.file.startsWith("TCG-ABC-123 Robin Sample/"), "late photo: " + late.file);
    await app.syncPhoneOrders(true);
    await phone.refresh();
    ok(!phone.state.orders.some((o) => o.key === key), "the phone drops the mailer entry");
    eq([...phone.state.pick], ["TCG-ABC-123"], "and picks the order instead");
    // With the order # typed on the phone, the entry is the order straight away.
    eq(await phone.newMailerEntry("9400111899223344550088", "USPS", "Pat Doe", "tcg-xyz-9"), "TCG-XYZ-9");
    await waitFor(async () => (await phone.queueAll()).length === 0, "sent");
    eq(await app.takePhoneLinks(), 1);
    const pat = app.state.history["TCG-XYZ-9"];
    ok(pat && pat.id === "TCG-XYZ-9" && pat.name === "Pat Doe" && pat.tracking === "9400111899223344550088" && pat.shipped, JSON.stringify(pat));
    eq(app.state.shipped["TCG-XYZ-9"].tracking, "9400111899223344550088");
    dropFrames();
  },

  "camera: several photos in a row without leaving it, switching the type, turned the way the phone is held": async () => {
    const { win, doc, phone } = await phoneWithOrders();
    // A fake camera, wider than tall, with a red mark in its top-left corner to see which way photos turn.
    const cam = doc.createElement("canvas");
    cam.width = 1280; cam.height = 960;
    const paint = () => { const g = cam.getContext("2d"); g.fillStyle = "#d8d2c4"; g.fillRect(0, 0, 1280, 960); g.fillStyle = "#e01010"; g.fillRect(0, 0, 200, 200); };
    paint();
    const painter = setInterval(paint, 100);
    win.navigator.mediaDevices.getUserMedia = async () => cam.captureStream(10);
    try {
      pick(doc, win, ["SAMPLE-0010"]);
      doc.querySelector('#kinds button[data-kind="contents"]').click();
      doc.querySelector("#btn-cam").click();
      ok(!doc.querySelector("#scanner").hidden, "the camera screen opens");
      await waitFor(() => !doc.querySelector("#cam-shutter").disabled, "the shutter to be ready");
      eq(phone.scan.found, ["SAMPLE-0010"], "the picked order comes along");
      // Held sideways (top of the phone to the left): photos are turned a quarter to the left.
      win.dispatchEvent(new win.DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: 9.8, y: 0, z: 0.5 } }));
      eq(phone.photoTurn(), 270, "turned left");
      ok(doc.querySelector("#cam-turn").textContent.includes("turned left (auto)"), doc.querySelector("#cam-turn").textContent);
      // Flat on the desk says nothing: the last way it was held stays.
      win.dispatchEvent(new win.DeviceMotionEvent("devicemotion", { accelerationIncludingGravity: { x: 0.3, y: 0.2, z: 9.8 } }));
      eq(phone.photoTurn(), 270, "kept while flat");
      doc.querySelector("#cam-shutter").click();
      await waitFor(() => phone.scan.shots.length === 1, "photo 1");
      doc.querySelector("#cam-shutter").click();
      await waitFor(() => phone.scan.shots.length === 2, "photo 2");
      doc.querySelector('#cam-kinds button[data-kind="packed"]').click();
      eq(phone.state.kind, "packed", "type switched on the camera screen");
      // A tap on the turn button: upright, by hand.
      doc.querySelector("#cam-turn").click();
      eq(phone.photoTurn(), 0, "turned by hand");
      ok(doc.querySelector("#cam-turn").textContent.includes("upright") && !doc.querySelector("#cam-turn").textContent.includes("auto"), "says so");
      doc.querySelector("#cam-shutter").click();
      await waitFor(() => phone.scan.shots.length === 3, "photo 3");
      ok(!doc.querySelector("#scanner").hidden, "still on the camera after 3 photos");
      eq(doc.querySelectorAll("#cam-shots li").length, 3, "3 photos shown");
      ok(doc.querySelector("#scan-msg").textContent.includes("Packed photo 1"), doc.querySelector("#scan-msg").textContent);
      await waitFor(async () => (await phone.queueAll()).length === 0, "the photos to reach the PC");
      doc.querySelector("#scan-done").click();
      ok(doc.querySelector("#scanner").hidden, "closed");
      const pc = (await photosOnPc())["SAMPLE-0010"];
      eq([pc.contents, pc.packed], [2, 1], "2 contents + 1 packed saved");
      const look = async (p) => {
        const blob = await (await fetch(`/api/photo?id=${p.id}&order=SAMPLE-0010`, { headers: PC })).blob();
        const bmp = await createImageBitmap(blob);
        const c = document.createElement("canvas");
        c.width = bmp.width; c.height = bmp.height;
        const g = c.getContext("2d");
        g.drawImage(bmp, 0, 0);
        const red = (x, y) => { const d = g.getImageData(x, y, 1, 1).data; return d[0] > 180 && d[1] < 90; };
        return { w: bmp.width, h: bmp.height, red };
      };
      const turned = await look(pc.photos.find((p) => p.kind === "contents"));
      eq([turned.w, turned.h], [960, 1280], "the sideways photo is saved tall");
      ok(turned.red(20, turned.h - 20) && !turned.red(20, 20), "turned left: the top-left mark is now bottom-left");
      const upright = await look(pc.photos.find((p) => p.kind === "packed"));
      eq([upright.w, upright.h], [1280, 960], "the upright photo stays wide");
      ok(upright.red(20, 20), "mark still top-left");
    } finally {
      clearInterval(painter);
      phone.closeScanner(false);
      phone.turn.manual = null;
    }
    dropFrames();
  },

  "camera: at the post office each photo goes to the order just scanned, not to every order on screen": async () => {
    const { win, doc, phone } = await phoneWithOrders();
    const cam = doc.createElement("canvas");
    cam.width = 640; cam.height = 480;
    const paint = () => { const g = cam.getContext("2d"); g.fillStyle = "#d8d2c4"; g.fillRect(0, 0, 640, 480); };
    paint();
    const painter = setInterval(paint, 100); // (a canvas stream only sends frames while it's drawn on)
    win.navigator.mediaDevices.getUserMedia = async () => cam.captureStream(10);
    const count = async (key) => (((await photosOnPc())[key] || {}).postoffice || 0);
    const before = { a: await count("SAMPLE-0003"), b: await count("SAMPLE-0004"), c: await count("SAMPLE-0002") };
    try {
      phone.openScanner(); // (not awaited: like a tap, the camera starts in the background)
      await waitFor(() => phone.scan.stream && doc.querySelector("#scan-video").videoWidth, "the camera to start");
      doc.querySelector('#cam-kinds button[data-kind="postoffice"]').click();
      phone.handleScan("SHIPDESK:SAMPLE-0003");
      await waitFor(() => !doc.querySelector("#cam-shutter").disabled, "the shutter");
      eq(await phone.shoot(), 1, "photo 1");
      ok(/Post office photo saved for SAMPLE-0003/.test(doc.querySelector("#scan-msg").textContent), doc.querySelector("#scan-msg").textContent);
      ok(doc.querySelector("#scan-found .chip.done") && /✓/.test(doc.querySelector("#scan-found").textContent), "ticked on screen");
      phone.handleScan("SHIPDESK:SAMPLE-0004");
      eq(phone.scan.found, ["SAMPLE-0003", "SAMPLE-0004"], "both still on screen");
      await phone.shoot();
      await phone.shoot(); // a retake, nothing new scanned: the same order again
      ok(/Post office photo saved for SAMPLE-0004 /.test(doc.querySelector("#scan-msg").textContent), "the retake goes to SAMPLE-0004");
      // Contents and packed photos still go to every order on screen.
      doc.querySelector('#cam-kinds button[data-kind="packed"]').click();
      phone.handleScan("SHIPDESK:SAMPLE-0002");
      await phone.shoot();
      eq(phone.state.recent[0].n, 3, "a packed photo for all 3 on screen");
      await waitFor(async () => (await phone.queueAll()).length === 0, "the photos to reach the PC");
      // Stepping through a pile: × on the current order skips it; a label scanned meanwhile becomes the current one.
      phone.closeScanner(false);
      doc.querySelector('#kinds button[data-kind="postoffice"]').click();
      phone.openScanner(["SAMPLE-0005", "SAMPLE-0006", "SAMPLE-0007"], { steps: true });
      eq(phone.scan.fresh, ["SAMPLE-0005"], "the first order is current");
      doc.querySelector('#scan-found button[data-unscan="SAMPLE-0005"]').click();
      eq(phone.scan.fresh, ["SAMPLE-0006"], "skipped: the next one is current");
      ok(/\(1 of 2\)/.test(doc.querySelector("#scan-msg").textContent), doc.querySelector("#scan-msg").textContent);
      phone.handleScan("SHIPDESK:SAMPLE-0009");
      eq(phone.scan.fresh, ["SAMPLE-0009"], "a scanned label becomes the current order");
    } finally {
      clearInterval(painter);
      phone.closeScanner(false);
    }
    eq([await count("SAMPLE-0003") - before.a, await count("SAMPLE-0004") - before.b, await count("SAMPLE-0002") - before.c], [1, 2, 0],
      "one post office photo for the first order, two (one retake) for the second, none for the one scanned afterwards");
    dropFrames();
  },

  "camera: a busy post office visit (a label scanned while a photo saves, the screen locking, stepping, undo)": async () => {
    const { win, doc, phone } = await phoneWithOrders();
    const cam = doc.createElement("canvas");
    cam.width = 640; cam.height = 480;
    const paint = () => { const g = cam.getContext("2d"); g.fillStyle = "#d8d2c4"; g.fillRect(0, 0, 640, 480); };
    paint();
    const painter = setInterval(paint, 100);
    win.navigator.mediaDevices.getUserMedia = async () => cam.captureStream(10);
    win.confirm = () => true;
    const count = async (key) => (((await photosOnPc())[key] || {}).postoffice || 0);
    const said = () => doc.querySelector("#scan-msg").textContent;
    const A = "SAMPLE-0001", B = "SAMPLE-0002", C = "SAMPLE-0010", D = "SAMPLE-0009"; // (A-C: envelope orders without earlier post office photos)
    const before = { a: await count(A), b: await count(B), c: await count(C) };
    try {
      phone.openScanner();
      await waitFor(() => phone.scan.stream && doc.querySelector("#scan-video").videoWidth, "the camera to start");
      doc.querySelector('#cam-kinds button[data-kind="postoffice"]').click();
      phone.handleScan("SHIPDESK:" + A);
      await waitFor(() => !doc.querySelector("#cam-shutter").disabled, "the shutter");
      // The next label is read while the photo is still being kept, and the shutter is tapped twice.
      const first = phone.shoot();
      eq(await phone.shoot(), 0, "a second tap while the photo saves takes nothing");
      phone.handleScan("SHIPDESK:" + B);
      eq(await first, 1, "photo for the first order");
      ok(new RegExp("saved for " + A + " ").test(said()), said());
      eq([phone.scan.posted, phone.scan.fresh], [[A], [B]], "the label scanned meanwhile waits for the next photo");
      ok(/1 of 2 have their post office photo\. The next photo is for the outlined order/.test(doc.querySelector("#scan-count").textContent), doc.querySelector("#scan-count").textContent);
      eq([...doc.querySelectorAll("#scan-found .chip.next")].map((c) => c.textContent.replace("×", "")), [B], "outlined");
      eq(await phone.shoot(), 1);
      ok(new RegExp("saved for " + B + " ").test(said()), "the next photo goes to the order scanned meanwhile: " + said());
      phone.handleScan("SHIPDESK:" + A);
      ok(/already has its post office photo/.test(said()), said());
      // The screen locks: the camera closes. Opening it again doesn't make the finished orders wait for a photo again.
      phone.closeScanner(true);
      eq([...phone.state.pick].sort(), [A, B], "the visit's orders stay picked");
      doc.querySelector("#btn-cam").click();
      await waitFor(() => phone.scan.stream && doc.querySelector("#scan-video").videoWidth && !doc.querySelector("#scanner").hidden, "the camera again");
      eq([phone.scan.posted.slice().sort(), phone.scan.fresh], [[A, B], []], "both are done, nothing waits");
      phone.scan.last = "";
      phone.handleScan("SHIPDESK:" + C);
      eq(phone.scan.fresh, [C]);
      eq(await phone.shoot(), 1);
      ok(new RegExp("saved for " + C + " ").test(said()), "only the new order gets it: " + said());
      await waitFor(async () => (await phone.queueAll()).length === 0, "the photos to reach the PC");
      eq([await count(A) - before.a, await count(B) - before.b, await count(C) - before.c], [1, 1, 1], "one post office photo each");
      // Undo last photo: off the PC again, and the order waits for its photo again.
      ok(!doc.querySelector("#cam-undo").hidden, "Undo is offered");
      eq(await phone.undoLast(), true, said());
      eq(await count(C) - before.c, 0, "taken back on the PC");
      eq([phone.scan.posted.includes(C), phone.scan.fresh, phone.scan.shots.length], [false, [C], 0], "waits for its photo again");
      ok(/Photo taken back/.test(said()), said());
      // A photo still waiting on the phone is simply dropped.
      phone.state.code = "WRONGWRONG12"; // (the PC refuses: the photo stays on the phone)
      eq(await phone.shoot(), 1);
      await waitFor(async () => (await phone.queueAll()).length === 1 && !phone.state.sending, "the photo to wait");
      eq(await phone.undoLast(), true);
      eq((await phone.queueAll()).length, 0, "dropped from the phone");
      eq(phone.scan.fresh, [C]);
      // Stepping through the pile: the label of the package in hand jumps to that order, whatever the list's order.
      phone.closeScanner(false);
      phone.openScanner([B, C, D], { steps: true });
      eq(phone.scan.fresh, [B], "the first of the pile");
      phone.scan.last = "";
      phone.handleScan("SHIPDESK:" + D);
      eq(phone.scan.fresh, [D], "scanned: the current one");
      ok(new RegExp("Post office photo for " + D).test(said()), said());
    } finally {
      clearInterval(painter);
      phone.closeScanner(false);
    }
    dropFrames();
  },

  "camera: an order that needs a tracked label asks for its barcode, and warns before a post office photo without one": async () => {
    const { win, doc, phone } = await phoneWithOrders();
    const cam = doc.createElement("canvas");
    cam.width = 640; cam.height = 480;
    const paint = () => { const g = cam.getContext("2d"); g.fillStyle = "#d8d2c4"; g.fillRect(0, 0, 640, 480); };
    paint();
    const painter = setInterval(paint, 100);
    win.navigator.mediaDevices.getUserMedia = async () => cam.captureStream(10);
    const said = () => doc.querySelector("#scan-msg").textContent;
    const order = (key) => phone.state.orders.find((o) => o.key === key);
    eq([order("SAMPLE-0006").needsTracking, order("SAMPLE-0001").needsTracking], [true, false], "the PC says which orders need a tracked label");
    try {
      phone.openScanner();
      await waitFor(() => phone.scan.stream && doc.querySelector("#scan-video").videoWidth, "the camera to start");
      doc.querySelector('#cam-kinds button[data-kind="postoffice"]').click();
      phone.handleScan("SHIPDESK:SAMPLE-0006");
      ok(/needs a tracking number: scan the long barcode/.test(said()), said());
      ok(/no tracking yet/.test(doc.querySelector("#scan-found").textContent), "the chip says so");
      // The mailer's barcode next: the order is offered straight away, one tap.
      phone.handleScan("420054019400111899223344550606");
      ok(!doc.querySelector("#scan-ask-confirm").hidden && /Tess Okafor/.test(doc.querySelector("#scan-ask-who").textContent), doc.querySelector("#scan-ask-who").textContent);
      doc.querySelector("#scan-ask-yes").click();
      await waitFor(() => order("SAMPLE-0006").tracking === "9400111899223344550606", "the tracking number on the order");
      ok(!/no tracking yet/.test(doc.querySelector("#scan-found").textContent), "chip back to normal");
      await waitFor(() => !doc.querySelector("#cam-shutter").disabled && !phone.scan.ask, "the camera again");
      eq(await phone.shoot(), 1, "photo taken: " + said());
      // Another one, photo without scanning its barcode: a warning first, the second tap takes it.
      phone.scan.last = "";
      phone.handleScan("SHIPDESK:SAMPLE-0007");
      eq(await phone.shoot(), 0, "held back once");
      ok(/SAMPLE-0007 needs a tracking number and has none.*tap the shutter again/.test(said()), said());
      eq(await phone.shoot(), 1, "taken anyway on the second tap");
      await waitFor(async () => (await phone.queueAll()).length === 0, "everything to reach the PC");
    } finally {
      clearInterval(painter);
      phone.closeScanner(false);
    }
    dropFrames();
  },

  "server: a photo can be taken back for a while; an unknown one is fine, a bad id is refused": async () => {
    const key = (await link()).code;
    const H = { "X-Ship-Desk-Key": key };
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 8, 7, 6]);
    const q = { order: "SAMPLE-0002", name: "Test Buyer", kind: "postoffice", id: "undo123abc", taken: "2026-10-20T10:11:12" };
    const was = ((await photosOnPc())["SAMPLE-0002"] || {}).postoffice || 0;
    ok((await (await fetch("/api/phone/photo?" + new URLSearchParams(q), { method: "POST", headers: H, body: jpeg })).json()).ok, "saved");
    eq(((await photosOnPc())["SAMPLE-0002"] || {}).postoffice || 0, was + 1);
    eq((await fetch("/api/phone/photo-delete?id=undo123abc", { method: "POST" })).status, 403, "needs the pairing code");
    const back = await (await fetch("/api/phone/photo-delete?id=undo123abc", { method: "POST", headers: H })).json();
    eq([back.ok, back.removed, Array.isArray(back.shipped)], [true, 1, true]);
    eq(((await photosOnPc())["SAMPLE-0002"] || {}).postoffice || 0, was, "off the order");
    const again = await (await fetch("/api/phone/photo-delete?id=undo123abc", { method: "POST", headers: H })).json();
    eq([again.ok, again.removed], [true, 0], "nothing left to take back");
    eq((await fetch("/api/phone/photo-delete?id=..%2Fx", { method: "POST", headers: H })).status, 400, "bad id");
  },

  "post office photo: the order is marked shipped on the PC, unless it already was": async () => {
    const { app, win, doc, phone } = await phoneWithOrders();
    app.matchPasted("SAMPLE-0005 9400111899223344559999");
    const before = { ...app.state.history["SAMPLE-0005"] };
    ok(before.shipped && before.tracking === "9400111899223344559999", "SAMPLE-0005 already shipped with tracking");
    ok(!app.state.history["SAMPLE-0008"] || !app.state.history["SAMPLE-0008"].shipped, "SAMPLE-0008 not shipped yet");
    await app.syncPhoneOrders(true);
    await phone.refresh();
    phone.state.pick = new Set(["SAMPLE-0005", "SAMPLE-0008"]); // (SAMPLE-0005 is shipped, so not in the "Not shipped" list)
    phone.render();
    doc.querySelector('#kinds button[data-kind="postoffice"]').click();
    await phone.addFiles([await photoFile("counter.png", 600, 800)]);
    ok(phone.state.orders.find((o) => o.key === "SAMPLE-0008").shipped, "shown as shipped on the phone straight away");
    await waitFor(async () => (await phone.queueAll()).length === 0, "the photo to reach the PC");
    eq(await app.takePhoneLinks(), 2, "a shipped note for each order");
    const r = app.state.history["SAMPLE-0008"];
    ok(r && r.shipped && !r.tracking, "SAMPLE-0008 marked shipped: " + JSON.stringify(r));
    ok(app.state.shipped["SAMPLE-0008"] && app.state.shipped["SAMPLE-0008"].shipped, "step 4 knows it");
    ok(/SAMPLE-0008[^\n]*Shipped/.test(app.importFile().csv), "in the import file as Shipped");
    const after = app.state.history["SAMPLE-0005"];
    eq([after.tracking, after.shippedAt, after.carrier], [before.tracking, before.shippedAt, before.carrier], "the already shipped order is left as it was");
    eq(app.state.shipped["SAMPLE-0005"].tracking, "9400111899223344559999", "its tracking is kept");
    eq(await app.takePhoneLinks(), 0, "taken once");
    dropFrames();
  },

  "post office photo of an envelope label: its TCGplayer barcode number becomes the tracking number": async () => {
    const { app, doc, phone } = await phoneWithOrders();
    const o = app.state.orders.find((x) => x.id === "SAMPLE-0003");
    ok(o && !(app.state.history["SAMPLE-0003"] || {}).shipped, "SAMPLE-0003 not shipped yet");
    o.imb = { tracking: "00310123456900000003", routing: "900121234" }; // as read off its tracked slip
    await app.syncPhoneOrders(true);
    await phone.refresh();
    phone.state.pick = new Set(["SAMPLE-0003"]);
    phone.render();
    doc.querySelector('#kinds button[data-kind="postoffice"]').click();
    await phone.addFiles([await photoFile("counter.png", 600, 800)]);
    await waitFor(async () => (await phone.queueAll()).length === 0, "the photo to reach the PC");
    eq(await app.takePhoneLinks(), 1, "a shipped note");
    const r = app.state.history["SAMPLE-0003"];
    eq([r.shipped, r.tracking, r.carrier], [true, "00310123456900000003900121234", "USPS"], "History has the barcode number as tracking");
    eq(app.state.shipped["SAMPLE-0003"].tracking, "00310123456900000003900121234", "step 4 too");
    ok(/SAMPLE-0003[^\n]*Shipped/.test(app.importFile().csv), "the import file says Shipped (TCGplayer has the number already)");
    ok(!app.importFile().csv.includes("00310123456900000003900121234"), "the number isn't sent");
    dropFrames();
  },

  "to do: the phone lists the photo each order needs next, and one tap opens the camera for it": async () => {
    // Orders of its own (the sample orders already have photos from the tests above).
    clearAll();
    await clearQueue();
    const { app, doc: pcDoc } = await openApp();
    app.loadPastedText("Tess Todo\n1 A St\nBoston, MA 02127\n\nUma Todo\n2 B St\nAustin, TX 78701\n\nVic Todo\n3 C St\nDenver, CO 80202\n");
    pcDoc.querySelector("#btn-pdf").click(); // labels made now
    ok(await app.syncPhoneOrders(true), "order list sent");
    const { code } = await link();
    const { win, doc, phone } = await openPhone(code.replace(/-/g, ""));
    await waitFor(() => phone.state.link === "ok" && phone.state.orders.length === 3, "the phone to get 3 orders");
    const A = "paste:tess todo|02127", B = "paste:uma todo|78701";
    eq(doc.querySelector('#filters button[data-filter="todo"]').getAttribute("aria-pressed"), "true", "To do is the first view");
    const group = (k) => phone.todoGroups()[k].map((o) => o.key).sort();
    eq(group("contents").length, 3, "every labelled order needs its contents photo first");
    ok(/Contents photo next\s*3/.test(doc.querySelector("#orders").textContent), "grouped with a count");
    eq(doc.querySelectorAll("#orders li.todo button[data-shoot]").length, 3, "a camera button per order");
    const cam = doc.createElement("canvas");
    cam.width = 640; cam.height = 480;
    const paint = () => { const g = cam.getContext("2d"); g.fillStyle = "#d8d2c4"; g.fillRect(0, 0, 640, 480); };
    paint();
    const painter = setInterval(paint, 100); // (a canvas stream only sends frames while it's drawn on)
    win.navigator.mediaDevices.getUserMedia = async () => cam.captureStream(10);
    const cameraOpens = async () => {
      ok(!doc.querySelector("#scanner").hidden, "the camera opens");
      await waitFor(() => !doc.querySelector("#cam-shutter").disabled, "the camera to start");
      phone.closeScanner(false);
    };
    try {
      doc.querySelector(`#orders button[data-shoot="${A}"]`).click();
      eq([[...phone.state.pick], phone.state.kind], [[A], "contents"], "picks the order and the photo it needs");
      await cameraOpens();
      await phone.addFiles([await photoFile()]);
      eq(phone.nextPhoto(phone.state.orders.find((o) => o.key === A)), "packed", "contents done: packed next");
      // The second order skips its contents photo: packed is enough to move on.
      phone.state.pick = new Set([A, B]);
      doc.querySelector('#kinds button[data-kind="packed"]').click();
      await phone.addFiles([await photoFile()]);
      eq(group("postoffice"), [A, B], "packed: off to the post office next");
      eq(group("contents").length, 1);
      const all = doc.querySelector('#orders button[data-shoot-all="postoffice"]');
      ok(all && /Step through all 2/.test(all.textContent), "step through the pile");
      all.click();
      eq([[...phone.state.pick].sort(), phone.state.kind], [[A, B], "postoffice"]);
      ok(!doc.querySelector("#scanner").hidden, "the camera opens");
      await waitFor(() => !doc.querySelector("#cam-shutter").disabled && doc.querySelector("#scan-video").videoWidth, "the camera to start");
      const first = phone.scan.fresh[0], second = [A, B].find((k) => k !== first);
      ok(/\(1 of 2\)/.test(doc.querySelector("#scan-msg").textContent) && doc.querySelector("#scan-found .chip.now"), "says which order is first: " + doc.querySelector("#scan-msg").textContent);
      eq(await phone.shoot(), 1, "photo for the first order");
      eq(phone.state.recent[0].n, 1, "one order only");
      eq(phone.scan.fresh, [second], "the next order comes up");
      ok(/\(2 of 2\)/.test(doc.querySelector("#scan-msg").textContent), doc.querySelector("#scan-msg").textContent);
      eq(await phone.shoot(), 1, "photo for the second order");
      ok(/All 2 done/.test(doc.querySelector("#scan-msg").textContent), doc.querySelector("#scan-msg").textContent);
      eq(doc.querySelectorAll("#scan-found .chip.done").length, 2, "both ticked");
      await waitFor(async () => (await phone.queueAll()).length === 0, "the photos to reach the PC");
      const pc = await photosOnPc();
      eq([pc[A].postoffice, pc[B].postoffice], [1, 1], "one post office photo each");
      phone.closeScanner(true);
      eq(group("postoffice"), [], "handed in: off the list");
      ok(!/To the post office/.test(doc.querySelector("#orders").textContent), "group gone");
      ok(/Picked\s*2/.test(doc.querySelector("#orders").textContent), "still picked: shown at the top");
    } finally {
      clearInterval(painter);
      phone.closeScanner(false);
    }
    // A label from months ago that never got shipped isn't nagged about; an order loaded on the PC now is listed.
    const old = { key: "OLD-1", id: "OLD-1", name: "Old Order", labelled: "2026-01-02 10:00", inBatch: false, shipped: "" };
    eq(phone.nextPhoto(old), "");
    eq(phone.nextPhoto({ ...old, inBatch: true }), "contents");
    // Search narrows the list; the other views still list everything.
    const search = doc.querySelector("#search");
    search.value = "Vic";
    search.dispatchEvent(new win.Event("input", { bubbles: true }));
    eq(doc.querySelectorAll("#orders li.todo").length, 1, "search");
    search.value = "";
    search.dispatchEvent(new win.Event("input", { bubbles: true }));
    doc.querySelector('#filters button[data-filter="all"]').click();
    eq(doc.querySelectorAll("#orders li.todo").length, 0, "All: plain list");
    eq(doc.querySelectorAll("#orders input.pick").length, 3);
    dropFrames();
    clearAll();
    await clearQueue();
  },

  "PC: the turn buttons in the photos window turn the saved photo": async () => {
    const { doc, app } = await openApp("#history");
    await app.refreshPhotos();
    const key = "SAMPLE-0010";
    const p = app.state.photos[key].photos.find((x) => x.kind === "packed");
    const size = async () => { const b = await createImageBitmap(await (await fetch(`/api/photo?id=${p.id}&order=${key}`, { headers: PC })).blob()); return [b.width, b.height]; };
    eq(await size(), [1280, 960], "wide before");
    await app.openPhotos(key);
    const dlg = doc.querySelector("#photos-dialog");
    const fig = await waitFor(() => [...dlg.querySelectorAll(".photo")].find((f) => f.querySelector("img").naturalWidth === 1280), "the photo to load");
    const right = fig.querySelector('button.turn[aria-label="Turn this photo right"]');
    ok(right && fig.querySelector('button.turn[aria-label="Turn this photo left"]'), "turn left/right buttons");
    right.click();
    await waitFor(async () => (await size())[0] === 960, "the saved file to turn");
    eq(await size(), [960, 1280], "tall now");
    dlg.querySelector("[data-close]").click();
    dropFrames();
  },

  "PC: a proof pack is one PDF with the order, its tracking and every photo": async () => {
    clearAll();
    const { doc, app } = await openApp("#history");
    app.loadCsvText(await sampleText(), "sample.csv");
    doc.querySelector("#btn-pdf").click(); // labels made: SAMPLE-0010 is in History
    app.matchPasted("SAMPLE-0010 9400111899223344550010");
    await app.refreshPhotos();
    const key = "SAMPLE-0010";
    const count = app.state.photos[key].total;
    ok(count >= 3, "the camera test's photos: " + count);
    await app.openPhotos(key);
    const btn = [...doc.querySelectorAll("#photos-dialog button")].find((b) => b.textContent.includes("proof pack"));
    ok(btn, "Make proof pack button in the photos window");
    const pdfDoc = await app.proofPack(key);
    const pdf = await pdfjs.getDocument({ data: pdfDoc.output("arraybuffer") }).promise;
    eq(pdf.numPages, 1 + count, "page 1 + one page per photo");
    const text = async (n) => (await (await pdf.getPage(n)).getTextContent()).items.map((i) => i.str).join(" ");
    const first = await text(1);
    for (const want of ["Proof of shipment", "Order SAMPLE-0010", "9400111899223344550010", "tools.usps.com", "contents", "packed"]) ok(first.includes(want), `page 1 has ${want}`);
    ok(!/Example St|Larkspur/.test(first), "no street address");
    const links = (await (await pdf.getPage(1)).getAnnotations()).filter((a) => a.url);
    ok(links.some((a) => a.url.includes("9400111899223344550010")), "the tracking page is a link");
    ok((await text(2)).includes("Contents photo") && (await text(2)).includes("taken 20"), "photo pages say what and when");
    ok((await text(pdf.numPages)).includes("Packed, ready to ship photo"), "packed photos after contents: " + (await text(pdf.numPages)));
    const ops = await (await pdf.getPage(2)).getOperatorList();
    ok(ops.fnArray.includes(pdfjs.OPS.paintImageXObject), "the photo itself is on the page");
    const res = await app.state.lastSave;
    ok(/^Proof pack \d{4}-\d{2}-\d{2} \d{2}-\d{2} - .+ - SAMPLE-0010\.pdf$/.test(res.name), "file name: " + res.name);
    await waitFor(() => doc.querySelector("#proof-msg") && doc.querySelector("#proof-msg").textContent.includes(`${count} photos`), "the window says it's saved");
    dropFrames();
  },

  "scan: the PC adds a scanned order to History even when its batch isn't loaded": async () => {
    const key = (await link()).code;
    const H = { "X-Ship-Desk-Key": key, "Content-Type": "application/json" };
    const send = (body, headers = H) => fetch("/api/phone/link", { method: "POST", headers, body: JSON.stringify(body) });
    const body = { id: "lnk-0009-a", order: "SAMPLE-0009", name: "", tracking: "9400111899223344550009", carrier: "USPS", taken: "2026-10-20T15:00:00" };
    eq((await send(body, { "Content-Type": "application/json" })).status, 403, "needs the pairing code");
    eq((await send({ ...body, tracking: "12" })).status, 400, "not a tracking number");
    eq((await send({ ...body, carrier: "Pony Express" })).status, 400, "unknown carrier");
    ok((await (await send(body)).json()).ok, "saved");
    ok((await (await send(body)).json()).again, "sent twice, kept once");
    remove(KEYS.batch); // the earlier tests' orders would come back on a fresh page
    const { app } = await openApp(); // a fresh page: no batch loaded
    await waitFor(() => app.state.history["SAMPLE-0009"] && app.state.history["SAMPLE-0009"].tracking, "History to get the order");
    const r = app.state.history["SAMPLE-0009"];
    ok(r.name && r.city && r.zip && r.tracking === "9400111899223344550009" && r.shipped, "name, place and tracking from the phone list: " + JSON.stringify(r));
    eq(app.state.shipped["SAMPLE-0009"].tracking, "9400111899223344550009");
    dropFrames();
    clearAll();
    await clearQueue();
  },
});

tests["phone storage: a photo for three orders keeps one picture; a photo queued the older way still goes"] = async () => {
  const { win, doc, phone } = await phoneWithOrders();
  const idb = (name, store, fn) => new Promise((resolve, reject) => {
    const open = win.indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(store, { keyPath: store === "pics" ? "id" : "qid" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const t = open.result.transaction(store, "readwrite"), req = fn(t.objectStore(store));
      t.oncomplete = () => { open.result.close(); resolve(req && req.result); };
      t.onerror = () => reject(t.error);
    };
  });
  const pics = () => idb("shipdesk-phone-pics", "pics", (st) => st.getAll());
  const realFetch = win.fetch;
  win.fetch = () => Promise.reject(new TypeError("Failed to fetch")); // out of reach: everything waits
  await phone.refresh();
  phone.state.pick = new Set(["SAMPLE-0001", "SAMPLE-0002", "SAMPLE-0003"]); // (some are shipped by now: not in the To do list)
  phone.render();
  doc.querySelector('#kinds button[data-kind="packed"]').click();
  eq(await phone.addFiles([await photoFile("pile.png", 900, 600)]), 1);
  const lines = await phone.queueAll();
  eq([lines.length, lines.filter((q) => q.bytes).length, lines.every((q) => q.size > 0), (await pics()).length], [3, 0, true, 1], "three lines, one picture");
  ok(/1 waiting/.test(doc.querySelector("#status").textContent), "counted as one photo: " + doc.querySelector("#status").textContent);
  // A line written by the older page (the bytes on the line itself) is still on the phone.
  const old = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 5, 5, 5, 5]).buffer;
  await idb("shipdesk-phone", "queue", (st) => st.put({ qid: "oldstyle1|SAMPLE-0004", id: "oldstyle1", order: "SAMPLE-0004", name: "", label: "SAMPLE-0004",
    kind: "contents", taken: "2026-10-20T10:11:12", type: "image/jpeg", bytes: old, created: 1, error: "" }));
  const was = (await photosOnPc())["SAMPLE-0004"] || { contents: 0 };
  win.fetch = realFetch; // back in reach
  await phone.refresh();
  await waitFor(async () => (await phone.queueAll()).length === 0, "everything to be sent");
  eq((await pics()).length, 0, "the picture is gone once its last line is sent");
  const pc = await photosOnPc();
  eq(["SAMPLE-0001", "SAMPLE-0002", "SAMPLE-0003"].map((k) => pc[k].packed > 0), [true, true, true], "on all three orders");
  eq(pc["SAMPLE-0004"].contents, was.contents + 1, "the older line's photo arrived too");
  dropFrames();
  clearAll();
  await clearQueue();
};

// (Last on purpose: it moves every order's photos into Photos\Archive.)
tests["photos: old orders' photos move to Archive and still open; the backup can leave photos out"] = async () => {
  const key = (await link()).code;
  const H = { "X-Ship-Desk-Key": key };
  const jpeg = (n) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 1, n, n]);
  const send = (id, order, body) => fetch("/api/phone/photo?" + new URLSearchParams({ order, name: "Test Buyer", kind: "packed", id, taken: "2026-10-20T10:11:12" }), { method: "POST", headers: H, body });
  ok((await (await send("arch11aaa", "ARCH-1", jpeg(1))).json()).ok, "a photo to tidy away");
  eq((await fetch("/api/photos-archive?months=6", { method: "POST" })).status, 403, "only Ship Desk's own page");
  eq((await fetch("/api/photos-archive?months=x", { method: "POST", headers: PC })).status, 400, "months must be a number");
  const none = await (await fetch("/api/photos-archive?months=6", { method: "POST", headers: PC })).json();
  eq([none.ok, none.moved], [true, 0], "nothing is 6 months old");
  await new Promise((r) => setTimeout(r, 1200)); // (months=0 means "before this second")
  const all = await (await fetch("/api/photos-archive?months=0", { method: "POST", headers: PC })).json();
  ok(all.ok && all.moved >= 1 && all.orders >= 1, JSON.stringify(all));
  const mine = (await photosOnPc())["ARCH-1"];
  ok(/^Archive\/ARCH-1 Test Buyer\/Packed /.test(mine.photos[0].file), "listed in its new place: " + mine.photos[0].file);
  eq((await fetch(`/api/photo?id=arch11aaa&order=ARCH-1`, { headers: PC })).status, 200, "and it still opens");
  // A later photo of the same order joins it there.
  const later = await (await send("arch22bbb", "ARCH-1", jpeg(2))).json();
  ok(later.ok && later.file.startsWith("Archive/ARCH-1 Test Buyer/"), "a later photo joins the archived folder: " + later.file);
  // Backup: archived photos aren't copied (again), and with "photos too" unticked no picture is.
  ok((await (await send("arch33ccc", "FRESH-1", jpeg(3))).json()).ok, "a fresh photo");
  let st = await (await fetch("/api/backup?photos=0", { method: "POST", headers: PC })).json();
  eq(st.photos, false, "switched off");
  st = await (await fetch("/api/backup?now=1", { method: "POST", headers: PC })).json();
  let files = (await (await fetch("/__backup")).json()).files;
  ok(files.includes("Photos/photos.json"), "the list of photos still goes");
  ok(!files.some((f) => f.startsWith("Photos/FRESH-1")) && !files.some((f) => f.startsWith("Photos/Archive/")), "no pictures: " + files.filter((f) => f.startsWith("Photos/")).join(", "));
  await fetch("/api/backup?photos=1", { method: "POST", headers: PC });
  await fetch("/api/backup?now=1", { method: "POST", headers: PC });
  files = (await (await fetch("/__backup")).json()).files;
  ok(files.some((f) => f.startsWith("Photos/FRESH-1 Test Buyer/")), "with photos on, the fresh one is copied");
  ok(!files.some((f) => f.startsWith("Photos/Archive/")), "archived ones never go a second time");
};

export { tests };
