# Shipping (Ship Desk)

Local browser app for the user's TCGplayer shipping: drop TCGplayer's "Export Shipping" CSV, get address labels,
packing slips and envelopes as one PDF, a shipping plan with stamps, and the TCGplayer import file that marks the
batch shipped. Does what tcgspeedshipper.com does, with our own code and design. The user isn't a programmer:
explain in plain words and finish jobs end to end.

## Read first
- `PROGRESS.md` (log + where it stands), `WORKFLOW.md` (who built what), `CONTRACT.md` (the spec: Order object,
  module APIs, formats, file ownership), `README.md` (user guide), `docs/TEST_REPORT.md`.
- `WORKFLOW.html` is the picture of how the project was built, drawn from `workflow.json` by
  `_brain/workflow.py` on each /save-progress: edit the JSON (or let /save-progress do it), never the HTML.

## Layout
- `app/index.html`, `app/css/app.css`, `app/js/app.js` + `store.js`: the page and its saved settings (localStorage).
- The desktop window and browser tab share this page. `bindViews` opens History's `#settings-panel` and calls
  `bindAppearance` for mode (`KEYS.theme`) and color (`KEYS.palette`). Phone Photos uses `shipdesk.phone.palette`
  and system light/dark mode. Keep the two color lists in sync. The header status opens the power controls.
  `bindSteps` highlights the visible section. `renderOutput` updates the sticky print count and batch summary.
  The delivery scene (`app/delivery.svg`) and folder (`app/import.svg`) are local and cached in sw.js.
- `app/icon.svg` is the source for the Windows and mobile icons. Run `python tools/build_installer.py --icons-only`
  after changing it to refresh `shipdesk.ico`, `apple-touch-icon.png` and the two manifest PNGs. Bump both caches.
- `app/js/csv.js`, `plan.js`, `tracking.js`, `paste.js`: reading files, shipping plan + stamps, tracking/import files, pasted addresses.
- `app/js/pirate.js`: Pirate Ship's Shipments export (Reports -> View All Shipments -> Export, an .xlsx; .csv works too)
  -> tracking numbers. `readXlsx` unzips with the browser's DecompressionStream (no library), `readShipments`,
  `matchShipments` (by buyer name: the one open order from `MATCH_DAYS` = 21 before the label; never guesses between
  several). app.js `applyShipments` / `shipmentCandidates` (batch orders + History). The real export has no order #
  or ZIP (checked 2026-10-25); Order ID / ZIP columns are used if present. The Transactions export has no tracking.
- `app/js/orderlist.js` (2026-10-26): TCGplayer's Order List export (`TCGplayer_OrderList_<yyyymmdd>_<hhmmss>.csv`: Order #,
  Buyer Name, Order Date, Status, ...; no addresses) dropped on the page -> app.js `applyOrderList`: `compareOrderList` lists
  forgotten (shipped here, still "Ready to Ship" there), missed, canceled, already shipped there; each History record gets
  `tcg: { status: open|shipped|canceled, text, at }` (`at` = time in the file name). history.js `tcgSays(r)` (an "open"
  older than or same minute as `sentAt` no longer counts), `notSentYet` = History filter `notsent`. importCandidates: "open"
  drops `sent` (goes in again, past the 14-day / firstSent cutoffs), "shipped" = `sent: { tcg: true }` (left out;
  tracking.js skips `sent.tcg`). Chips `.tcg-open` / "Shipped on TCGplayer" in step 4 and History.
- TCGplayer tracked envelopes (announced 2026-10-27, sellers get it 2026-11-02..06: free USPS IMb on the packing slip for
  orders <= $49.99, window envelope, own stamps). Plan setting `trackedEnvelopes` (plan.js, off by default; checkbox in
  "Weights and postage settings"): letter-size `envelope` / non-expedited `tracking-recommended` orders -> tag
  `tracked-envelope` (`isEnvelopeTag`, tracked false = not in the Pirate Ship file). `app/js/imb.js` (2026-10-29): USPS-B-3200
  encoder/decoder (`encodeImb`, `decodeImb`; checked against USPS's Figure 5), `drawImb` (jsPDF, 22 bars/in), `findImb`
  (bars in an ImageData, any quarter turn). slips.js `readSlipPdf(buf, ids, { imb: true })` (when the setting is on)
  renders each slip page at 300 dpi -> `entry.imb` -> `attachSlips` sets `order.imb`; render.js `imbFor` prints it under
  the ship-to block (labels, labelSlip, envelope10; not Avery). Real tracked slip seen 2026-11-19 (letter page, barcode +
  address at ~1.1 in from the left, ~2.9 in from the top, "Fold Line" below): the IMb is TEXT in a barcode font (65
  F/A/D/T letters), so slips.js `imbFromRows` reads it from pdf.js text (always, no setting needed) plus the address
  rows under it (`imb.address`, TCGplayer's checked address with ZIP+4; render.js `shipToLines` prints that address
  whenever `o.imb.address` exists); `pageImb` (picture search) only with { imb: true }. Envelope labels to cut out:
  formats `thermalCut` (2 per 4x6, cut line at 3 in), `thermalEnvelope` (one 6 x 4 per 4x6 via `sideways`, text
  scaled by `u`) and `envelopeCut` (8 per letter page), drawn by `drawCutLabel` (return address top left, order QR
  top right, IMb above the name as on TCGplayer's slip, note + order # at the bottom). app.js `useEnvelopeLabels`
  (button `#btn-env-labels` under the slip message) picks `state.output.envelopeFormat` (last envelope format
  chosen) and turns slips off; `planSettings().slips` counts slip weight when slips print OR a slip PDF is loaded. The new slip also centres qty + prices between the two lines of a wrapped description: slips.js
  `itemsFromRows` gives a bare "qty price price" row the indented rows above it (`BARE_ITEM`, `joinWrap` joins
  "#CORI-" + "EN002"). Slip of 2026-12-15: order details (date, buyer, seller) moved to a column on the right, so the
  seller's name shares the barcode's row and labels came out with no barcode: `imbFromRows` now reads each column of
  a row by itself (`columns`). `pageRows` rows carry `y` and `h`; `itemsFromRows` gives a quantity row the close
  lines above it and as many below (`LINE_GAP`), so two wrapped cards in a row are two items. Still unknown: whether TCGplayer's protection counts with the barcode on our label.
  Barcode = tracking (2026-11-26): History keeps `r.barcode` (history.js `barcodeNumber` = 20-digit code + routing ZIP,
  as TCGplayer shows it); shipped with no tracking (post office photo, Shipped ticks) fills it in (app.js `barcodeOf`,
  `recordBarcode` also takes a typed 20(+5/9/11)-digit number on an envelope-label order, `fillBarcodes` on slip load).
  Link `barcodeTrackingUrl` = tcgp.shipment.co/track/<n> (USPS's page doesn't find these). Import file keeps
  "Shipped" for them (tracking.js compares with `o.barcode`; TCGplayer has the number already).
  "Slips in label order" always starts unticked (`loadSettings`), never auto-ticked.
  Barcode numbers from the folder (2026-11-28: 17 envelopes whose labels were made before History kept `r.barcode`
  got a post office photo and no tracking): app.js `fillBarcodesFromFolder` reads the slip PDFs listed by
  `GET /api/slip-files?all=1` (Archive too) with `readSlipPdf(buf, [])`, sets `r.barcode` for `needBarcode()` records
  (csv, no barcode, no tracking, active in 60 days) and tracking = barcode on shipped ones; runs after
  `takePhoneLinks` marked orders shipped, at page start, and from `#btn-fill-barcodes`; `slipBarcodes` caches each
  file per visit.
- `app/js/render.js` (all PDF formats, `FORMATS`, 13 since `letter2side` 2026-11-28: two half sheets drawn a quarter
  turn with `sideways`; the full-sheet `letter1` address starts at 40 pt), `app/js/slips.js` (reads TCGplayer's
  packing-slip PDF), `app/js/proofpack.js` (`buildProofPack`: draws the proof pack PDF; app.js `proofPack` gathers the
  record and photos and saves it).
- Slip picker (2026-11-27, user: always start in the Packing slips folder, never the last-browsed one): `#btn-slips` ->
  app.js `openSlipPicker` = `#slips-dialog` listing serve.py `GET /api/slip-files` (`slip_files`: PDFs in
  `Saved\Packing slips` itself, newest first, max 60, not Ship Desk's own "Packing slip(s) <date>" files), **Load this
  slip** -> `loadSlipFromFolder` (`GET /api/slip-file?name=`, `send_slip`, `SLIP_NAME_OK`, also finds it in Archive) ->
  `loadSlipFile`. "Pick a file somewhere else…" = the old `#slip-input`; no server -> straight to `#slip-input`.
  A browser page can't set the Windows file box's starting folder by path, hence the list.
- Loaded batch kept across reloads: `KEYS.batch` holds the CSV/pasted text + ticks (app.js `keepBatch` / `restoreBatch` /
  `clearBatch`, "Clear these orders" in step 1, 14 days at most; full addresses, this browser only; slips not kept).
- `app/js/history.js`: the History page's records (`shipdesk.history` in localStorage: name/city/ZIP only, no street).
  Two-week view (2026-11-27): `historyPeriod` (Monday periods from `PERIOD_EPOCH` 2024-01-01 = serve.py ARCHIVE_EPOCH, so
  the same names as the Archive folders), `recordDay` (last labels/shipping, else order date), `historyPeriods`;
  `historyList({ period })` limits only `PERIOD_FILTERS` (all, shipped) and never while searching. app.js
  `renderHistoryPeriod` = `#history-period` menu ("recent" = last 14 days, the default; "" = every order) + `#history-period-note`.
- `app/phone.html` + `js/phone.js` + `css/phone.css` + `phone-sw.js` (scope `./phone`, network-first): the iPhone page for
  order photos (contents / packed / post office). Photos wait in the phone's IndexedDB (`shipdesk-phone`) until
  `POST /api/phone/photo` succeeds; saved to `Saved/Photos/<order # buyer>/`, listed in `Saved/Photos/photos.json`.
- Scanning (phone.js `decodeFrame`): main reader `vendor/zxing-wasm-3.1.6/` (zxing-cpp as WebAssembly, `readBarcodes`, all codes
  in the picture at once, turns sideways ones; served as application/wasm, `locateFile` points at the local .wasm). Fallback
  `vendor/zxing-library-0.21.3.min.js` (JS): Code 128 from two squashed strips with patch-by-patch thresholds, QR from the
  whole picture. Both loaded only when the scanner opens.
  Order QR = `SHIPDESK:<history key>` (render.js `orderQrText`, design option `orderQr`, not on Avery). A mailer's
  unknown tracking number is linked to an order on the phone, queued like a photo (`link: true`), sent to
  `POST /api/phone/link` -> `Saved/Phone/links.json`; the PC page takes them (`takePhoneLinks`, `GET /api/links`,
  `POST /api/links-done`) into History + `state.shipped`. A mailer with no order in the list becomes a new entry
  keyed `mailer:<tracking>` (history source "mailer"); typing its order # in History (`setOrderNumber`) re-keys it and
  `POST /api/photos-rekey` moves its photos (`Saved/Phone/rekeys.json` sends late uploads to the order).
- One label, one order (2026-11-27: a mailer's tracking reached two orders). Phone "which order?" list (`scan.ask`):
  drawn once per question/search (`scan.askDrawn`, never on a background refresh: the list moved under the finger),
  a tap asks first (`scan.askPick`, `#scan-ask-confirm`, Yes / Pick another), `answerAskFromList` picks the order by
  itself when the PC's list brings the number, `linkTracking` refuses a number another order has. PC: app.js
  `trackingElsewhere(tracking, key)`: `takePhoneLinks` leaves such a link off (message in `#match-msg`); typed (step 4,
  History) and pasted tracking warn. Pirate Ship's `matchShipments` already skipped them (`already`). phone.js `parseScan`: "420" +
  a ZIP alone = `{ type: "zip" }` (only the routing part; one was once taken as a tracking number, 2026-11-26), not tracking.
- Phone "To do" view (default filter `todo`, phone.js `nextPhoto` / `todoGroups` / `todoRows`): not-shipped orders that are
  in the PC batch, labelled in the last `TODO_DAYS` = 14, or have photos waiting; grouped by the next photo (packed
  skips contents; a post office photo ends it), counting saved + waiting photos. Row camera button (`data-shoot`) picks,
  sets the kind and clicks `#btn-cam`; "Step through all" (`data-shoot-all`) = `openScanner(keys, { steps: true })`:
  `scan.steps`, `nextStep()` makes one order current (`scan.fresh`), each post office photo moves on; × skips. Picked orders off the list show under
  "Picked".
- Post office photos on the camera screen go only to `scan.fresh` (scanned since the last post office photo), else
  `scan.lastPost` (retake); `scan.posted` get a tick chip. Contents/packed photos go to all of `scan.found` (user's
  wish 2026-10-26).
- Post office visit fixes (2026-11-27 review): `shoot` fixes the kind + target orders at the tap (`scan.shooting`
  guard; `addFiles({ kind, keys })`) and only takes its own orders out of `scan.fresh` (a label read while the photo
  saved used to be wiped). `openScanner` treats orders that already have a post office photo (`photoCounts`) as
  `scan.posted`, so reopening after a screen lock doesn't put the next photo on every finished order. Stepping: a
  scanned label of the pile becomes the current one (`addFound`). `decodeFrame` prefers the code nearest the middle
  that still has something to do (`stillToDo`, `CENTRE`). `undoLast` / `#cam-undo` -> `POST /api/phone/photo-delete?id=`
  (serve.py `take_photo_back`: photos received in the last `UNDO_MINUTES` = 120, file moved to Photos\Taken back on
  the phone, unapplied "shipped" note withdrawn; `undone` set catches a copy still uploading). `#scan-count` line,
  `.chip.next`, chips scroll in a 124 px box, beep on scan (`beep`, WebAudio). Queue: a refused photo backs off
  (`retryAt`), Ship Desk's own 500/503 doesn't stop the rest; storage failures say so (`STORAGE_TROUBLE`,
  `state.queueError`). serve.py `body()` refuses a cut-off upload (`cut_short` -> 503), `write_json` fsyncs,
  `read_json` keeps a damaged file as `.bad`, `Handler.timeout` = 120.
- Tracking prompt (2026-11-28): the PC's phone list carries `needsTracking` (app.js `needsTrackedLabel`: $49.99+ always,
  "tracking recommended" unless it has TCGplayer's barcode or an envelope label format; serve.py `ORDER_FIELDS` /
  `ORDER_FLAGS`). phone.js `wantsTracking(o)`: `addFound` asks for the shipping label's barcode and sets
  `scan.wantTracking`; an unknown tracking barcode scanned next opens the confirm box for that order
  (`scan.askPick`); `shoot` holds a post office photo back once (`scan.noTrackingOk`); chip `.bare`.
- Phone storage (2026-11-28): the waiting list (`shipdesk-phone` / `queue`) holds one line per order WITHOUT bytes; the
  picture is kept once in a second database (`shipdesk-phone-pics` / `pics`, by photo id; `picPut`, `bytesFor`,
  `dropPic` when its last line is sent or deleted). Lines from before still carry `bytes` and send as they are. A
  second database, not version 2 of the first, so a phone running the saved older page still opens the first.
- Camera screen = the scanner (`#scanner`): shutter (`shoot`) takes any number of photos for `scan.found` without
  leaving; turn from `devicemotion` gravity (`onMotion`, iOS sign differs from Android; flat keeps the last turn;
  no turn when the page itself is landscape); `#cam-turn` overrides. A post office photo leaves a "shipped" note
  (`links.json`, empty tracking) that `takePhoneLinks` applies only to orders not shipped yet. PC turn buttons:
  canvas rotate + `POST /api/photo-rotate`. The camera stream is reused and kept 5 min after Done (`KEEP_CAMERA_MS`):
  iPhone home-screen apps re-ask on every `getUserMedia`.
- On/off switch in the PC header (app.js `checkPower` / `turnOff`, `#power`): `GET /api/ping`, `POST /api/shutdown`
  (PC page only; `stop_server` -> the .bat ends, window closes). Turn on = link `shipdesk://start`, registered by
  serve.py `register_launcher()` in HKCU\Software\Classes\shipdesk on each start (port 5091 only); it runs
  `pythonw serve.py --no-browser` (no window; the .bat only without pythonw) and never passes the link's text on.
- Own window or tab, any browser (2026-11-28, the user's wish): serve.py `open_page(page, save_root, force)` replaces
  `webbrowser.open`. `Saved/open.json` {browser: "default" | id, window} (`open_setting`; before a choice:
  install.json "ownWindow" from the installer task `ownwindow`); `browsers()` = HKCU/HKLM
  Software\Clients\StartMenuInternet, `default_browser()` = the http UserChoice ProgId; own window = `<exe>
  --app=<url>` for `WINDOW_BROWSERS` (msedge, chrome, brave, vivaldi) only. Tried 2026-11-28: Opera GX opens a Speed
  Dial window for `--app`, so it gets a tab; Edge gives a window titled "Ship Desk". `GET/POST /api/open-mode`
  (browser=, window=1|0, now=1), History page `#open-row` (app.js `loadOpenMode` / `setOpenMode`), `serve.py
  --window` / `--tab` (Start menu "Ship Desk (own window)" / "(browser tab)"). This PC: default browser Edge, Opera
  GX also installed. tools/test.py stands in for both (`open_mode`, `show_page` -> "SHOW <how> <browser>" in /__opened).
- Photos storage (2026-11-28): `POST /api/photos-archive?months=N` (serve.py `archive_photos`: order folders with no
  photo received in N months move to `Photos\Archive\<folder>`, photos.json paths follow; later photos of the order
  join it there); History `#btn-photos-archive` (6 months). Backup: `backup.json` "photos" (default on;
  `/api/backup?photos=1|0`, `#backup-photos`), and `backup_skipped` never copies `Photos\Archive` (it was backed up
  where it was before).
- Money summary (2026-12-03, the user's wish): `app/js/money.js` `moneySummary(records, settings, planSettings)` /
  `orderMoney` / `shipsWithLabel` (cents inside, dollars out). History page `#money` (app.js `renderMoney(period)`,
  called from `renderHistory`): the Showing period's TCGplayer orders (source csv, not canceled), whatever the filter
  or search. Fees = `DEFAULT_MONEY` (10.75% of items + shipping, at most $75 a product, + 2.5% + $0.30; TCGplayer's
  Level 1-4 rates checked `FEES_CHECKED`; sales tax isn't known, so the payment fee runs a little low). History
  records keep `shippingPaid` and `postage` (history.js `base` / `upsert`, only when the order says: missing = not
  known), and `labelCost` = Pirate Ship's "Cost" (pirate.js shipments carry `cost`; app.js `applyShipments` sets it
  for matches and for labels already on their order). A label without a price = `labelCost` 4.75 (+ `signatureCost`
  at $250+); supplies per envelope / package. `fillShippingPaid` takes older records' shipping paid from `KEYS.rows`.
  Settings `#money-form` -> `KEYS.money` (changed values only). Percentages (2026-12-03): `feesPct`, `costsPct`
  (fees + stamps + labels + supplies) and `keptPct`, all of cards + shipping paid, shown under the fees and Money
  made rows. It does not know what the cards cost the seller.
- Several windows (2026-12-23: a window open for a week saved its old History over three orders made in another
  one). store.js `load` answers from the window's memory; `loadStored` reads the browser's storage itself. app.js
  `saveHistory` / `saveShipped` call `takeHistory` / `takeShipped` first (`takeOtherWindows`: what other windows
  added, changed or removed since this window's last-seen copy, `seenStore` / `noteStore`), and a `storage`
  listener merges and redraws when another window saves. Never write `KEYS.history` or `KEYS.shipped` straight
  from `state`. serve.py `save_history_copy` keeps a named backup ("before N orders left History") when a save
  drops any order that isn't a `mailer:` entry.
- History can't lose tracking in bulk (2026-11-28, the user's rule): no clear buttons. serve.py `save_history_copy`
  puts the saved copy aside as a named backup when a save takes shipped/tracking off `HISTORY_LOSS` (5) or more
  orders; `GET /api/history-backups` + `/api/history-backup?name=` (`HISTORY_BACKUP_OK`); History page **Bring back
  an earlier History…** (`loadHistoryBackups`, `restoreHistoryBackup` -> `takeSavedHistory`, the same field-by-field
  join as Restore the saved copy). `checkHistoryCopy` also offers the saved copy when it has shipped marks or
  tracking this browser lacks (`poorer`). Named backups are never tidied away.
- Health check (2026-11-28): serve.py `health(save_root)` -> `GET /api/health` {ok, checks: [{id, ok, text}]}: free
  disk (`LOW_DISK_GB` = 3), photos on disk vs photos.json (only losses from the last 30 days count as a problem),
  `.bad` list files, phone notes not taken, `phone_seen` (last contact, photos today), backup, History copy. History
  page `#health-row` / `#health-box` (app.js `checkHealth`: quiet unless something is wrong; **Check Ship Desk** lists
  all). One log line per phone photo. The log is a `LogFile` that starts again past 1 MB while running.
  `Handler.photo_index` re-reads photos.json only when it changed (`PHOTO_CACHE`).
- Background: `Start Ship Desk.bat` starts `pythonw serve.py` and closes (falls back to a visible window without
  pythonw); with no console serve.py logs to `Saved/ship-desk.log` and shows start problems in a message box.
  Port claimed exclusively (`Server.server_bind`, SO_EXCLUSIVEADDRUSE): a second start sees `already_running()`
  and only opens the page. `Stop Ship Desk.bat` posts `/api/shutdown` with curl.
- Start with Windows: HKCU\...\CurrentVersion\Run value "Ship Desk" = `launcher_command()` (serve.py
  `set_autostart` / `autostart_enabled`, `POST /api/autostart?on=1|0`, `#power-auto` in the header; refreshed on each
  start). Switched on for the user on 2026-10-21. tools/test.py stands in for it (never touches the registry).
  tools/test.py fakes `stop_server` (records "STOP" in `/__opened`).
- Backup (user chose Dropbox 2026-10-25, OneDrive before): serve.py copies new/changed files in `Saved\` to
  `<Dropbox or OneDrive>\Ship Desk backup` (`backup_folder(place)`: Dropbox's path from `%LOCALAPPDATA%\Dropbox\info.json`,
  OneDrive from `%OneDrive%`; `run_backup` / `set_backup` / `backup_into`; `backup_loop` thread: 60 s after start, then
  hourly, port 5091 only) while `Saved/backup.json` (`on`, `to`) says on; no `to` = onedrive. Never deletes in the backup;
  skips `Phone/pairing-code.txt`, `ship-desk.log*`, `*.tmp`. `GET /api/backup`, `POST /api/backup?on=1|0&to=dropbox|onedrive
  |now=1|open=1`; History page `#backup-row` + `#backup-to` (app.js `loadBackup` / `setBackup` / `setBackupPlace` /
  `backupNow`). tools/test.py points `backup_folder_for()` at a temp folder (`GET /__backup` lists it).
- History copy: `GET/POST /api/history-copy` -> `Saved/History/ship-desk-history.json` (+ `Backups/history-<date>.json`,
  30 days). A browser writes it only once linked (`KEYS.historyCopy` = "on"); unlinked + different -> `#history-copy`
  offer (`restoreHistoryCopy` merges, rebuilds `state.shipped`; `keepThisHistory`). `copyHistory` runs 0.8 s after
  every `saveHistory`.
- Import file = loaded orders + History's shipped, not-sent TCGplayer orders (app.js `importCandidates` /
  `historyOnlyOrders`, 2026-10-26: it used to take only the loaded file, so post office scans of earlier files were
  left out). Their rows: `KEYS.rows` (every loaded file's rows by order #, `keepRows`, `ROW_DAYS` = 14) else
  `rowFromHistory` (no street). Left out: shipped more than 14 days ago, or before History's earliest `sentAt` (handled
  before the import file kept track). `#ship-extra` lists them; step 4 shows even with no file loaded.
- PC page fixes of the 2026-11-27 review: `matchTracking(pasted, orders, { skip, prefer })`: bare numbers go to
  tracked-plan orders without tracking (app.js `matchPasted`; more numbers than those = every order without tracking,
  with a warning; "Went to:" line). Import file: $49.99+ with no tracking stays in the file but isn't noted `sent`;
  shipped more than `ROW_DAYS` ago and never sent = `importCandidates().old` -> `#ship-old`, **Put them in too**
  (`state.importOld`). (`clearShipped` and `clearHistory` are GONE since 2026-11-28: the user pressed Clear shipped marks and lost every
  tracking number; never add a bulk clear of History again.) Was: `clearShipped` cleared `state.shipped` and History's shipped/tracking/sentAt together (after
  `keepHistoryBackup`: `POST /api/history-copy?keep=<why>` = a named copy in History\Backups that is never tidied
  away); removing a History row drops its `state.shipped` entry. `pirateShipCsv` skips ticked-Shipped orders.
  `setBatch` leaves orders with labels made (`labelsMade`) unticked; `shipStatus` says "Labels made MM-DD, not
  shipped". Plan: `foreverValue` default = `LETTER_RATES.firstOz`, `savePlan` keeps only changed values,
  `RATES_EFFECTIVE` -> `#rates-note` (asks to check USPS after 200 days). store.js `onSaveFail` -> `#save-note`.
  History copy: `mergeRecords` (restore joins field by field), a linked browser lacking saved records gets the offer
  (`#history-offer` on the Ship page too; `historyChoices` stops a late check asking again). History opens on period
  "recent" (`isRecent`, `RECENT_DAYS` = 14, counted back from today). `renderToday` = `#today-line`. render.js
  `isAbroad`, `losesLetters`, `COUNTRY_NAMES`; slip barcode ZIP vs order ZIP warned on slip load. "Clear these
  orders" asks first (tests: `win.confirm = () => true`, also after a reload; an unanswered confirm hangs headless Edge).
- Sent to TCGplayer: making the import file sets `state.shipped[id].sent = { at, what }` (what = tracking or
  "Shipped") and history `sentAt`; `importFileCsv(..., { skipSent })` leaves out same-`what` orders unless
  `state.importAgain` ("Put them in again"). Code that rewrites a shipped entry keeps `sent` (`withSent`).
- Proof pack (app.js `proofPack`, photos window button): jsPDF letter PDF, page 1 facts + thumbnails, then one photo
  per page (photos redrawn as JPEG via createImageBitmap); kind "proof" -> `Saved/Proof packs`.
- Archive (2026-11-26): serve.py `archive_old` moves Labels / Packing slips files older than `ARCHIVE_DAYS` = 14 into
  `<folder>\Archive\<two-week period>` (`archive_period`, Monday periods from `ARCHIVE_EPOCH`), on each label/slip save
  and hourly in `backup_loop`. PDFs open once saved (`/api/save?...&open=1`, `open_file`; box `#open-pdf` =
  `state.output.openPdf`); **Open it** = `POST /api/open-file` (.pdf only, `find_saved` looks in Archive too). Tests
  fake `open_file`. Wide tables get a second scrollbar on top (app.js `addTopScrollbar`).
- Saved file names come from app.js `fileName()` ("Labels <date> <HH-MM> - N orders - buyer, buyer ...pdf"); serve.py
  `NAME_OK` must keep allowing what it produces (any-language letters, `,'&+()`).
- `app/sw.js` offline cache (bump `VERSION` whenever app files change), `app/manifest.webmanifest`, `app/icon.svg`.
- `app/vendor/` jsPDF 2.5.2, pdf.js 3.11.174, qrcode-generator 1.4.4, @zxing/library 0.21.3, zxing-wasm 3.1.6 reader (MIT) (no CDN: the app works offline).
- `app/samples/tcgplayer-sample.csv` invented sample orders; `pirateship-shipments-sample.xlsx` invented Pirate Ship
  labels for those buyers (made by `tools/make_pirate_sample.py`, same columns as the real export). `app/tests/` browser test suites.
- `Saved/` (gitignored, real buyer addresses): files the app makes, written by `serve.py` (`POST /api/save`,
  `/api/open-folder`; only Ship Desk's own page may call them: Host + Origin + `X-Ship-Desk` header). Tests write to a temp folder.
  `Saved/Phone/pairing-code.txt` is a secret (the phone's key): never print or commit it.
- Phone access: `serve.py` stays on 127.0.0.1; the phone comes in through `tailscale serve --https=5091` (switched on/off
  by the Phone photos window, tailnet only, never Funnel). Anything with X-Forwarded-For / Tailscale-User-* headers or a
  non-local Host gets only `PHONE_FILES` + `/api/phone/*` (with the `X-Ship-Desk-Key` pairing code).
- `serve.py` local server, `tools/test.py` test runner, `docs/make_screens.py` + `docs/screens/` screenshots.
- GitHub page (2026-11-26): README parts between `<!-- github-only ... -->` and `<!-- /github-only -->` (banner, badges,
  screenshot table, "How a batch goes" picture `docs/readme/how-it-works.svg` (a Mermaid chart showed "Unable to render" there), print-format pictures, proof pack picture) show on GitHub only;
  build_installer.py `write_guide` cuts them out of the installed guide (it has no pictures). `docs/readme/banner.svg`
  is drawn by hand in the app's colours; `python tools/make_readme_art.py` re-crops `docs/readme/*.png` from
  `docs/screens/` and draws `social-preview.png` (1280x640, uploaded by hand: repo Settings -> Social preview).
- Windows installer (2026-10-26): `tools/build_installer.py` -> `dist/ShipDesk-Setup-<APP_VERSION>.exe` (build/ and dist/
  gitignored). It stages serve.py + app/ (no tests) + Python's embeddable zip (`PY_VERSION`, checked against
  `PY_SHA256` from python.org's API) + `shipdesk.ico` (icon.svg drawn by Edge, Pillow) + "Ship Desk guide.html" (README
  without "For developers", own small converter) + `installer/THIRD-PARTY-NOTICES.txt`, then compiles
  `installer/ShipDesk.iss` (Inno Setup 6, per-user, no admin, AppId DCB21337-...). Setup asks the files folder (default
  Documents\Ship Desk, `/DATADIR=` on the command line) and writes `{app}\install.json` {"dataDir"}; serve.py
  `data_root()` reads it (no install.json = Saved next to serve.py, as in this folder). Tasks: desktop icon, start
  with Windows (same Run value as `launcher_command()`). Uninstall removes the Run value / shipdesk:// key only when
  they point into {app}, and asks before deleting only Ship Desk's own subfolders in the files folder.
  Since 1.1.2 (audit 2026-10-26): a chosen folder that isn't empty (and isn't the previous one / marked) gets `\Ship Desk`
  appended (`UsableDataDir`, also at ssInstall for silent installs); setup writes the marker `Ship Desk files.txt` into a
  new/empty folder (or one named Ship Desk) and uninstall deletes only where the marker is (`/DELETEFILES=1` = silent
  delete, used by test_installer.py); default folder `{localappdata}\Ship Desk` when Documents is inside OneDrive, and a
  warning for OneDrive/Dropbox folders. serve.py `signed_by` compares the signer's subject fields exactly
  (`TAILSCALE_SIGNER` O/C/SERIALNUMBER, `subject_fields`, `signer_matches`; PowerShell by full path); `tools/test.py`
  runs these as the "server" checks (`python tools/test.py server`).
  `serve.py --stop` turns off only the copy whose `/api/ping` "home" is this folder (`--stop-any` for any).
  No-install zip (2026-11-20, the user's answer to Windows/antivirus warnings on the unsigned installer): every build
  also makes `dist/ShipDesk-<version>-portable.zip` = build\stage + "Start Ship Desk.bat" / "Stop Ship Desk.bat" (own
  Python by relative path) + "READ ME FIRST.txt" (`START_BAT`, `STOP_BAT`, `PORTABLE_README`, `PORTABLE_NOTES` in
  build_installer.py). No install.json, so files go in Saved inside the unzipped folder. Every .exe/.dll/.pyd in it is
  signed (Python Software Foundation, Microsoft); only the two .bat files are ours. `tools/test_portable.py <zip>`
  unzips it, starts it with its own .bat on port 5097, saves a file, stops it. `--zip-only --test` = just the zip for
  a version already built (refuses if Ship Desk's files changed since: `appFingerprint` in builds.json = the
  fingerprint without build_installer.py). Not testable here against Defender: McAfee is this PC's antivirus
  (Defender "Not running"). Only a code-signing certificate removes SmartScreen's "unrecognized app" box.
- 1.1.0 (2026-10-26): first-run checklist (`#welcome`, app.js `welcomeItems` / `renderWelcome` / `setWelcome`,
  `KEYS.welcome` {hidden, format, sample, phone}; ticks come from real settings; "Setup checklist" `#btn-setup` brings
  it back). Update notice: serve.py `/api/update` (GET status; POST `now=1` asks GitHub `releases/latest` of
  `UPDATE_REPO`, `on=1|0`; `Saved/update.json`, daily from the page via `checkUpdates`), `#update-note` banner,
  `#update-row` switch on the History page, "Not now" = `KEYS.updateSkip`. Phone setup from scratch (`renderPhone`
  steps 1-4): `POST /api/tailscale-install` (downloads `TAILSCALE_SETUP_URL`, `signed_by()` checks the Windows signature
  is "O=Tailscale Inc." via PowerShell, then starts it; `ts_setup` state), `POST /api/tailscale-login` (`tailscale up`
  when Stopped, else `tailscale login` -> `loginLink`), `/api/phone-access` returns Tailscale's Serve/HTTPS
  `enableLink` (`tailscale_with_link` reads the login.tailscale.com link and stops the waiting command). The window
  polls every 3 s while installing / signing in. `serve.py --open phone` opens the page at `#phone` (installer task
  "phonesetup"). tools/test.py fakes all of it: `tailnet` dict, `POST /__tailnet {...}` (reset, installed, running,
  needsLogin, stopped, needEnable, latest, offline); tests never reach GitHub or Tailscale.
- `shipdesk.ico` (project root): the Ship Desk icon for the user's desktop shortcut "Ship Desk.lnk" (pythonw.exe
  serve.py here, made 2026-10-26); the installer makes its own copy in build/stage.
- `specs/` the build briefs of 2026-10-20.

## On /save-progress (the user's standing wish, 2026-10-26)
Every save: `python tools/build_installer.py --if-changed --test` before the git snapshot. It builds a new installer
only when something that goes into it changed since the last build (fingerprint in `dist/builds.json`), bumps the
patch version in serve.py when needed (1.1.0 -> 1.1.1; commit that), runs the browser tests first and
`tools/test_installer.py` on the result (silent install over the previous build, run on port 5099, stop, uninstall,
the user's own copy and Windows entries untouched). Keep every build at least a month: they stay in `dist/` (older
same-version files in `dist/old/`); the script removes only builds older than 31 days, never the newest 3. It writes
`dist/release-notes-<version>.md` (its "What's new" comes from commit subjects, so rewrite it in plain words from the
save's log entry: this save's own work isn't committed yet); publishing stays the user's call: give them the printed `gh release create ...` line (it lists the installer and
the zip), and run it only when they ask (blocked in auto mode before; ran fine on 2026-11-26 when the user asked). Log the new version in PROGRESS.md and on the card.

## Commands
- Run: `Start Ship Desk.bat` (background) / `Stop Ship Desk.bat`, or `python serve.py` (in a window) ->
  http://127.0.0.1:5091/ (`--port`, `--no-browser`, `--stop`).
- Installer: `python tools/build_installer.py` (Inno Setup 6 in %LOCALAPPDATA%\Programs, installed 2026-10-26 with winget);
  `--if-changed --test` = the save-progress build (see above). `python tools/test_installer.py <exe> [--upgrade-from <older exe>]`
  checks one by itself.
- Tests: `python tools/test.py` (all) or `python tools/test.py data render ui e2e`; runs in headless Edge.
- Screenshots: `python docs/make_screens.py` (every shot on a private server with a throwaway Saved folder and fake
  Tailscale, since 2026-11-28; `phone` = only the phone shots). Never point it at a Ship Desk on the real Saved folder:
  a page takes the phone's waiting tracking numbers when it opens. Then `python tools/make_readme_art.py` re-crops
  the phone and PDF pictures in `docs/readme/`. The plan, print and history pictures come directly from
  `app_shots` in `docs/make_screens.py`, which scrolls to the section before capture.
  `app/tests/history-preview.html` dates its sample orders 1 and 3 days back, so "Last 14 days" has them.

## Rules
- Order files contain buyers' names and addresses: never save them into the project or commit them; the app keeps everything in the browser.
- Don't copy tcgspeedshipper.com's code, text, images or name; it is the feature reference only.
- Adding a print format: add it to `FORMATS` in render.js, update the format list in `app/tests/render.test.js`, bump `VERSION` in `sw.js`, add a README row, and add it to `CONTRACT.md`'s format list and `docs/make_screens.py` `FORMATS`.
- Any change to app files needs a new `VERSION` in `app/sw.js`: `python tools/test.py` fails otherwise ("offline
  cache" server check, fingerprint kept in `tools/sw-check.json`; commit that file when it changes).
- Security (audit 2026-10-25, report in `D:\ClaudeProjects\Security_Agent_Audit\reports\2026-10-25-Shipping.md`):
  order keys from the phone go through serve.py `valid_order_key()`; app.js looks keyed lists up with `own()` (never
  `state.history[key]` for a key from outside); CSVs meant for Excel use `toCsv(..., { spreadsheetSafe: true })`;
  pages are served with a Content-Security-Policy (`CSP` in serve.py): no inline scripts, new script/wasm/worker
  sources must be allowed there. No innerHTML anywhere: keep building DOM with `el()` / textContent.

## Gotchas
- No Node on this PC: JS tests only run through `tools/test.py` (headless Edge). Each result line is posted as it
  happens (`/__test-line`), one test may take 60 s (`runner.js` `TEST_MS`), and a stuck page prints the lines so far;
  "before its first test" = a JS file that doesn't load (a syntax error shows as FAIL lines with the error).
- tools/test.py gives Edge a Preferences file so a browser download in a test lands in the temp profile: before
  2026-11-27 test runs left sample "TCGplayer import ... - 1 order.csv" files in the user's real Downloads.
- Testing the installer on this PC: install silently to a temp folder with `/MERGETASKS="!desktopicon,!autostart"
  /NOICONS /DATADIR=...` (both tasks are ticked by default: a plain silent install would point the user's "Start with
  Windows" at the test copy), run it on another port, never on 5091. On 2026-10-26 a test `--stop` turned off the
  user's running copy because that older process didn't report "home"; now a copy that doesn't say where it runs
  from is left on. PowerShell scripts can't be run with `powershell -Command & x.ps1` here (execution policy): use
  the PowerShell tool.
- TCGplayer's help pages are behind a Cloudflare check (403 to fetchers). Confirmed on a real upload 2026-10-25: an
  untracked row = Tracking `Shipped` + Carrier `USPS` (an empty carrier is refused: "Carrier is unrecognized").
  TCGplayer's help ("Importing Shipping Info for Customer Orders", found via search 2026-10-26) says rows are matched by
  Order Number and only Order Number + Tracking Number are required. Confirmed on a real upload 2026-10-26: 9 rows built
  from History (no street; 7 `Shipped` + 2 tracked) all imported.
  Slip reader checked on a real slip 2026-10-26: items read "Game - Set - Name - #Number - Rarity - Condition" and wrap
  onto a second line (slips.js `describeItem`, `itemsFromRows` joins indented rows without a price).
- Windows reads a running .bat from disk line by line: editing `Start Ship Desk.bat` while an old window still runs
  it made that window start a second copy when Ship Desk stopped (2026-10-21). Close old windows first.
- Browsers keep the old app until the service worker's `VERSION` changes: reload once or twice after an update.
  Since 2026-11-19 the page shows `#reload-note` ("Ship Desk was just updated", Reload now) when a new worker takes
  over (`controllerchange`); before that the user made labels with the cached old version twice.
- Home network is double NAT: the phone can't reach 192.168.1.x, so phone access is Tailscale only (iPhone "iphone182").
- `--virtual-time-budget` screenshots don't wait for IndexedDB: the phone shots use real-time DevTools capture (`live_shot`).
- Tests never touch real Tailscale (`tools/test.py` fakes `tailscale_status` / `tailscale_switch`).
- The `thermal6x4` label is an upright 4x6 page with the layout turned (render.js `sideways`): thermal printers cut a wide page off.
- Patch scripts: encode before opening for "wb" (a failed write must not empty the file), keep each file's
  line endings (CRLF files exist), and never re-run a script whose `new` text contains its `old` text.
- zxing-js (the fallback) finds one code per look, doesn't turn 1D barcodes, and its row reader fails when a darker
  mailer is beside the label (whole-row threshold): hence strips + HybridBinarizer rows. Its Code 128 start search
  (0.21.3) drops 2 of 6 counters, so a barcode with dark print before it on the line was missed: phone.js
  `fixCode128` replaces `Code128Reader.findStartPattern` on load (ported 2026-10-29 from the old branch
  `worktree-faster-barcode-scan`, whose other changes main had already replaced). On 96 phone-like test pictures
  the old look read 15, JS strips 24, zxing-wasm 50 (the misses are very soft small barcodes). `cameraPicture()` in
  phone.test.js makes such pictures. Scanner tests use a canvas `captureStream()` as the camera.
