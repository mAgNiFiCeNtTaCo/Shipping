# Shipping: progress log

Ship Desk: a local browser app that does what tcgspeedshipper.com does (our own code and design). Drop TCGplayer's
"Export Shipping" CSV and get address labels, packing slips and envelopes as one PDF, a shipping plan with
stamps, and the TCGplayer import file that marks the batch shipped.

## Where it stands (2026-12-23)
- **1.1.26 built locally** (2026-12-23): several open windows no longer save over each other's History; it also holds the redesign, themes and delivery animation of 1.1.22 to 1.1.24. The latest published version remains 1.1.21.
- Working and in daily use: real thermal labels printed and real phone photos/scans sent 2026-10-20; TCGplayer
  import confirmed 2026-10-25; real packing slip read correctly 2026-10-26. Every part has now met real data.
- **Version 1.1.21** (built and published 2026-12-15, latest on GitHub: TCGplayer's new packing slip). **1.1.20** (built and published 2026-12-03: the money summary with its percentages; 1.1.19, the summary without them, was built the same day and never published). **1.1.18** (built and published 2026-11-28: no bulk clear of History, bring back an earlier History, plus 1.1.17's additions; 1.1.17 was built but never published). **1.1.16** (built and published 2026-11-28, latest on GitHub: health check, review round 3). 1.1.15 (published the same day: envelope tracking from the saved slips). 1.1.14 (published the same day: review fixes rounds 0-2 + own window / browser choice; 1.1.13 was built but never published); never publish 1.1.9. Windows installer for other people:
  `dist\ShipDesk-Setup-<version>.exe` (13 MB, own Python, per-user, no admin), every build kept in `dist\` (log
  `dist\builds.json`). Every /save-progress builds a new one when something changed (`tools/build_installer.py
  --if-changed --test`). MIT licence. Published: https://github.com/mAgNiFiCeNtTaCo/Shipping/releases (v1.0.0, v1.1.0, v1.1.1, v1.1.3, v1.1.4, v1.1.5, v1.1.6, v1.1.10, v1.1.11, v1.1.12, v1.1.14, v1.1.15, v1.1.16, v1.1.18 = latest; 1.1.2 and 1.1.7-1.1.9 skipped). A fresh install sets itself up
  completely: first-run checklist, guided Tailscale phone setup, update notice. Since 2026-11-20 every build also
  makes `dist\ShipDesk-<version>-portable.zip` (no installer: unzip, double-click "Start Ship Desk"), for PCs where
  Windows or an antivirus objects to the unsigned installer; 1.1.4's zip is on the release (`tools/test_portable.py`
  18 checks).
- Runs in the background (no window) and starts with Windows; on/off switch + "Start with Windows" box at the top of
  the page, or `Start Ship Desk.bat` / `Stop Ship Desk.bat` -> http://127.0.0.1:5091/ . Works offline.
- On 2026-12-23 `python tools/test.py` passed all 264 checks (240 browser, 24 server).
  The Windows upgrade and portable ZIP checks also passed.
- TCGplayer's own Order List export dropped on the page is checked against Ship Desk (forgotten uploads go back in the
  import file, missed and canceled orders listed); History has a "Not sent to TCGplayer yet" filter.
- TCGplayer's free tracked envelopes: Ship Desk reads the USPS barcode (IMb) and checked address off TCGplayer's
  tracked slip PDF (confirmed on a real slip 2026-11-19) and prints envelope labels for plain envelopes: 2 per 4x6
  cut apart, one 6x4 landscape, or 8 per letter sheet. A printed label's barcode was read back from a phone photo
  and matched TCGplayer's slip.
- 13 print formats (9 below + the three envelope-label formats + sideways letter halves): thermal 4x6, thermal 6x4 sideways (upright page, turned layout), letter 1/2/3/4 per page,
  label + slip, Avery 5160, #10 envelope. Labels, envelopes and slips carry an order QR code (switchable).
- History page (header switch) of every order labelled or shipped; generated files save into `Saved\` (gitignored),
  named by time and buyers (`Labels 2026-10-21 14-05 - 3 orders - A, B, C.pdf`). The loaded orders stay through
  reloads and restarts (until cleared, a new file, or 14 days). Pirate Ship's Shipments export (.xlsx) dropped on
  the page puts the tracking numbers on their orders. `Saved\` is backed up to Dropbox every hour
  (`Dropbox\Ship Desk backup`; switch + Dropbox/OneDrive menu on the History page; on since 2026-10-25). History has a copy in
  `Saved\History` (+ daily backups); import files only carry what's new ("Sent to TCGplayer"); proof pack PDF per order.
- Phone page (`/phone.html`, iPhone through Tailscale serve, pairing code): photos per order (contents / packed /
  post office) into `Saved\Photos`, offline queue. Its camera screen scans order QR codes and mailer tracking
  barcodes and takes any number of photos in a row, turned upright by the tilt sensor. Post office photos mark
  orders shipped; unknown mailers become History entries (name + tracking, order # added later). Phone access is
  on (tailnet only, https://<pc>.<tailnet>.ts.net:5091/phone.html).

## Log
### 2026-12-23: a window left open saved its old History over three orders; 1.1.25
- User: labels made for three buyers (2026-12-20 to 2026-12-22) with slip and CSV loaded were gone from History.
  They were in `Saved/History/Backups/history-2026-12-22.json` (157 orders) and not in the copy of 2026-12-23 (156).
  Cause: a Ship Desk window open since about 2026-12-16 still held the History it read back then. `store.js` `load`
  answers from the window's own memory, so when two labels were made in that window on 2026-12-23 it wrote its
  older list over what the other window had added.
- Fix: `store.js` `loadStored` reads the browser's storage itself. app.js `saveHistory` / `saveShipped` first take
  what other windows changed (`takeOtherWindows`: added, changed or removed elsewhere, against this window's
  last-seen copy `seenStore`; History joins field by field with `mergeRecords`), then write. A `storage` listener
  does the same when another window saves and redraws the page. serve.py `save_history_copy` keeps the previous
  copy as a named backup ("before N orders left History") whenever a save drops an order that isn't a mailer
  entry, even below `HISTORY_LOSS`. New test in `history.test.js` (two windows, with and without the event).
- The user brought the three orders back with **Bring back an earlier History**: the saved copy has 159 orders.
  Ship Desk was restarted on 2026-12-23 at the user's word. Offline cache v65.
- The shortcut opened a browser tab: `Saved/open.json` didn't exist on this PC, so the own-window choice had never
  been saved. Set to own window (`POST /api/open-mode?window=1`), told the user.
- One order's envelope "wasn't scanned": label made 2026-12-20, after the 1.1.21 fix. Its saved label PDF has all
  65 bars, the same as TCGplayer's slip, 22 bars per inch, 0.145 in tall; History had the barcode number. The scan
  showed up on the tracking page two days after mailing. Nothing to fix.
- This save also commits Codex's work of 2026-12-16 (redesign, themes and icons, delivery animation, 1.1.22 to
  1.1.24), which was sitting uncommitted. 264 checks (240 browser, 24 server) passed; installer and zip 1.1.25 built and tested. Not published.
- Later the same day, 1.1.26: History's "Sent to TCGplayer" chip ran under the next column on a narrow
  shipping column (user's screenshot). `.history .hship .sent, .tcg-open` now span the cell and wrap
  (app.css). Offline cache v66. 264 checks passed; installer and zip 1.1.26 built and tested, not published.
  Not looked at on screen by Claude: the user checks it.
- Open: a phone on Tailscale that drops off shows "PC offline" (2026-12-16: the iPhone had left the tailnet).
- Resources 2026-12-23 19:43: Shipping 1 process, CPU 0%, RAM 42 MB, port 5091, disk 1244 MB; whole PC CPU 9% of 32 threads, RAM 32 of 64 GB, GPU 19%.

### 2026-12-16 — Delivery animation, 1.1.24
- Animated the clouds, pin, route, road, van and wheels in `app/delivery.svg`. The pause button stores
  `KEYS.scenePaused` across colors and visits. Reduced motion overrides playback and hides the control.
  Added shorter transitions to theme choices, step changes, import and phone controls. Offline caches v64 and phone v24.
- Compared frames in Edge with temporary data. The scene moved during play and after resume. No pixels changed
  during pause or reduced motion. Checked 390 px width, Windows upgrade from 1.1.23 and portable launch.
- Verified `dist/ShipDesk-1.1.23-before-motion.zip` before editing. Preview in `dist/ShipDesk-1.1.24-motion.mp4`.

### 2026-12-16 — Color themes and app icons, 1.1.23
- Verified the upgrade from 1.1.22, portable launch and packaged icon files. Updated the guide screenshots
  and banner with the new logo. The phone color test runs before the shared pairing and upload sequence.
- The Themes menu changes the colors of the workspace, van and landscape. The PC saves the color and
  System, Light or Dark mode separately. Phone Photos has a color wheel and follows the device's mode.
  Label and packing slip settings stay separate. Updated the offline copies to v63 and phone v23.
- Replaced the logo with a winged parcel. The Windows desktop shortcut uses `shipdesk.ico`.
  Windows loaded all nine sizes from 16 to 256 pixels. The phone and browser icons use the same artwork.
- Verified the local rollback ZIP `dist/ShipDesk-1.1.22-before-themes.zip` before editing. Use this to keep
  the dashboard redesign or the earlier 1.1.21 snapshot to go back to the original. Both exclude orders and photos.

### 2026-12-16 — Browser and desktop redesign, 1.1.22
- Rollback marker `pre-redesign-2026-12-16` points to the clean 1.1.21 tree at `ed1ba21`.
  Verified `dist/ShipDesk-before-redesign-2026-12-16.zip` against that marker. It contains the app,
  server, cache check and guide. It excludes buyer data, settings and photos.
- Added a local animated delivery scene, a light/dark switch, a folding setup checklist, a live batch summary
  and a sticky step bar with the filtered print count. History puts the order table below a compact money summary.
  The sliders button opens settings and backup. Click the status at the top right for power and startup options.
- Sample orders ask before replacing a batch. Preview links keep a saved batch. Updated the guide and the
  screenshot helper. Checked the desktop and narrow layouts using sample orders on a temporary server.
- The History test now waits for the restore to finish and verifies the number on disk. A camera test caught
  a gap between removing an uploaded photo from the queue and counting it on the phone. The count now updates
  before picture cleanup, so reopening the scanner during cleanup sees the completed order.
- Offline caches shipdesk-v62 and shipdesk-phone-v22. Built and tested the installer and portable ZIP in
  `dist`. No live restart, installation over the user's copy, push or release.

### 2026-12-15: TCGplayer's new packing slip (barcode missing on labels); 1.1.21
- User: "the last label is not adding the tracking bar code?". Cause: the slip of 2026-12-15 prints the order details
  (date, buyer, seller) in a column on the right; the seller's name sits 3.3 pt from the barcode's baseline, so
  `pageRows` put both on one row and `imbFromRows` no longer saw 65 barcode letters by themselves.
- Fix (slips.js): `columns` splits a row at its wide gaps, and each column is tried as a barcode; address lines take
  only their first column.
- Found while checking: on slips where card names wrap, `itemsFromRows` gave the next card's first line to the card
  before it (cards missing or names cut short). Rows now carry `y` and `h`; a quantity row takes the close lines above
  it and as many below (`LINE_GAP`). It affected the item list only, not barcodes or addresses.
- User: "verify all old and new slips will work. Also verify the barcode will be read correctly". All 99 TCGplayer
  slips in the Packing slips folder (2026-11-24 to 2026-12-15) through the reader on a throwaway page: barcode read
  99/99 (the old reader missed only the new slip); number written back gives the same 65 bars 99/99; the barcode's ZIP
  = the ZIP of the address under it 99/99; cards and dollars = the slip's own Total line 99/99 (the old reader had
  the items wrong on 72); 564 label pages printed and read back, all the same number.
- Not checked: USPS's machines, and slips from before 2026-11-24 (none on this PC; the tests' copies of them pass).
- Tests: 257 pass (233 in the browser + 24 server checks; 1 new: the 2026-12-15 slip with made-up names). Slop scan:
  no hits in the changed files. sw `shipdesk-v60`. Installer **1.1.21** built, tested and published (setup + zip).
- Open: make the labels of 2026-12-15 08:34 to 08:38 again (they have no barcode).
- Resources: 1 processes, CPU 0% of a core, RAM 49 MB, ports 5091, disk 1144 MB; whole PC: CPU 19% of 32 threads, RAM
  30.9 of 64 GB used, GPU 33%.

### 2026-12-03: money summary on the History page; 1.1.19
- User: "can we add a total money made? show all costs of sold cards, then show fees and then money made after
  fees. also include shipping fees, estimates is fine ... also include cost of shipping things that are over $50 as
  those tend to be more costly since i buy them on pirateship".
- New `app/js/money.js` (`moneySummary`, `orderMoney`, `shipsWithLabel`) and a **Money** box on the History page
  (`#money`, app.js `renderMoney`) for the period in the Showing menu: cards sold, shipping buyers paid, TCGplayer
  fees, after fees, stamps, tracked labels, shipping supplies, money made. TCGplayer orders only; canceled orders
  and scanned mailers with no order are left out and counted in the note.
- Fees: TCGplayer's Level 1-4 rates, looked up 2026-12-03 (`FEES_CHECKED`): 10.75% of items + shipping, at most $75 a
  product, plus 2.5% + $0.30 an order. Sales tax isn't in the file, so the payment fee runs a little low (said on
  the page). Every rate and estimate is a setting under **Fees and cost estimates** (`KEYS.money`, changed values only).
- Costs: stamps = the plan's postage (History records now keep `postage`; older ones are worked out from value and
  card count); supplies $0.10 an envelope / $0.40 a package (my guesses, the user was told to set their own); a
  tracked label = Pirate Ship's real price when known, else $4.75 (+ $3.70 signature at $250+).
- Real label prices: pirate.js reads the Shipments export's "Cost" column; `applyShipments` puts it on the order
  (`labelCost`), also for labels whose tracking was already there, so dropping an old export prices past packages.
- History records now keep `shippingPaid` (only when the order says: missing = not known, shown as "not known for N
  older orders (counted as $0)"). `fillShippingPaid` fills it for orders loaded in the last 14 days from `KEYS.rows`.
- Decided against: guessing the shipping paid on older orders; counting what the cards cost (Ship Desk doesn't
  know it; the page says so).
- Tests: 256 pass (232 in the browser + 24 server checks; 3 new: money sums, History keeps the two fields, the
  page with a Pirate Ship price and own rates). Slop check of the changed files: no hits
  (`AI_SlopAgent\reports\2026-12-03-Shipping.md`). sw `shipdesk-v57`.
- Installer **1.1.19** built and tested (setup + zip); not published. Open: the user should set their own supplies
  and label estimates, and drop a Pirate Ship Shipments export to see real label prices.
- Resources: 1 processes, CPU 0% of a core (0.0% of the PC), RAM 40 MB (0.1%), GPU 0.0%, ports 5091, disk 946 MB; whole PC: CPU 8% of 32 threads, RAM 25.8 of 64 GB used, GPU 30%.
- **Second save the same day: percentages; 1.1.20.** User: "also include total percentage in overall fees i spent".
  `moneySummary` now also gives `feesPct` (TCGplayer's fees), `costsPct` (fees + stamps + labels + supplies) and
  `keptPct`, each a percentage (one decimal) of what buyers paid (cards + shipping; 0 when nothing was paid).
  The fees row starts "N% of what buyers paid"; the Money made row says "fees and shipping took N% of what buyers
  paid, you kept N%". Tests: 256 pass (the two money tests check the numbers and the page text). Slop scan: no hits
  in the changed files. sw `shipdesk-v58`. Installer **1.1.20** built and tested (setup + zip); published on GitHub
  the same day when the user ran the release command (setup + zip, marked Latest).
  Resources: 1 processes, CPU 0% of a core, RAM 53 MB, ports 5091, disk 980 MB; whole PC: CPU 12% of 32 threads,
  RAM 25.4 of 64 GB used, GPU 31%.

### 2026-11-29: compared with tcgquickship.com; no changes
- The user asked which is better. Read its homepage, pricing, privacy policy, terms and one help page (most help
  pages not read). It is a hosted service (Star Three LLC): free plan charges $0.12 per label plus postage, paid
  plans $15 / $29 / $59 a month; buyer names and addresses are uploaded to its servers (kept 18 months after
  shipping). Ahead of Ship Desk: a beta Chrome extension that pulls TCGplayer orders in and marks them shipped,
  other marketplaces (eBay, ManaPool, CardNexus, Whatnot ...), card scanning / inventory / pricing, an on-screen pick
  list with card pictures, postage and insurance bought inside the tool. Ship Desk ahead: nothing leaves the PC, no
  fees, TCGplayer's free envelope barcode on our labels, 13 print formats, post office photos + proof pack, offline.
- **Decision (user: "nahh ours is better"):** stay with Ship Desk; nothing to copy. The pick list with card pictures
  was offered and not taken up.
- Asked whether several import files stay easy to keep track of: yes (each order's `sent`, later files leave sent
  orders out, History's Not sent yet filter, the Order List check). The catch told to the user: an order counts as
  sent when the file is MADE, so upload each file straight away.
- "Are we done improving?": yes for now. Not yet tried for real: the phone's tracking-barcode prompt, Undo last
  photo, the phone's new photo storage on a big visit, the installer's own-window question. Later changes come from
  use, a USPS price change, or TCGplayer changing its export / slip.
- No code or app file changed; no new build (1.1.18 stays the latest, published).

### 2026-11-28: every tracking number cleared by one click, brought back; bulk clears removed; 1.1.18
- User: "i did something that cleared all tracking, undo that and do not make that an option, history tracking
  should never be deleted like that". Cause: **Clear shipped marks** in step 4, which since round 2 (my change of
  2026-11-27) also cleared History's shipped marks, tracking and sentAt. At 13:12 all 88 orders lost them.
- Recovery: `keepHistoryBackup` had put the History from before aside (`Saved\History\Backups\history-2026-11-28
  13-12 before clearing shipped marks.json`: 88 orders, 88 shipped, 63 tracking, 11 sent). Joined it with the cleared
  copy and wrote it back as the saved copy; the user restarted and restored in the browser. Checked afterwards:
  saved copy of 13:24 = 88 / 88 / 63 / 11, every tracking number the same as before the clear.
- Built (3b5d5cc): **no bulk clear any more** (`clearShipped`, `clearHistory` and both buttons removed);
  serve.py `save_history_copy` keeps a named copy when a save takes shipped/tracking off 5+ orders (it fired for
  real during the restore: "... 13-23 before 88 orders lost shipped or tracking.json"); `GET /api/history-backups`
  / `history-backup`; History page **Bring back an earlier History…**; `checkHistoryCopy` offers the saved copy when
  it knows shipped marks or tracking this browser lost. Rule for later work: never add a bulk clear of History.
- Also fixed: phone `refresh` keeps the higher photo counts when its answer was asked for before an upload finished
  (a just-photographed order could look as if it had no post office photo; found by a flaky test).
- Tests: **253 passed** (tests for the removed buttons replaced by ones for the safety copy and the restore).
- **1.1.18 built**: installer test over 1.1.17 and zip test all good. Published 2026-11-28 at the user's request (checked for buyer data first); 1.1.17 was never published
  either (1.1.18's notes carry both).
- Resources: see the brain's RESOURCES.md for this save's snapshot.

### 2026-11-28: three additions (tracking prompt on the phone, print formats, the held-back round 3 items); 1.1.17
- User: "do the 3 suggestions" (the list offered after round 3).
- **Tracking prompt** (64155b6): the phone list carries `needsTracking`; scanning such an order's QR code asks for the
  shipping label's barcode, an unknown tracking barcode scanned next is offered for that order (one tap), a post
  office photo for an order still without tracking is held back once. Came from this morning's question about
  ground packages.
- **Print** (e0eb88a): format `letter2side` (two half sheets, each a tall 5.5 x 8.5 label, drawn with `sideways`);
  the full-sheet `letter1` address starts at 40 pt. Looked at pictures of both. 13 formats now.
- **Held-back items**, done at the user's word: `archive_photos` + **Tidy away photos older than 6 months**
  (Photos\Archive, photos.json paths follow); backup option **photos too** and archived photos never copied twice
  (9d462e5). Phone storage: one picture per photo in a second database `shipdesk-phone-pics`, lines without bytes;
  older lines still send (f81d78a). `proofpack.js` = the proof pack's PDF drawing, out of app.js (d90d1ed); the
  rest of app.js stays one file (too tangled to split safely).
- Tests: **253 passed** (229 browser + 24 server; 7 new, 5 of them the new format's standard set). Slop scan clean.
- **1.1.17 built**: installer test over 1.1.16 and zip test all good. Not published (the user's call).
- Not tried on the real iPhone yet: the tracking prompt and the new phone storage. User: restart Ship Desk, reopen
  the iPhone page, try two packages first.
- Resources: see the brain's RESOURCES.md for this save's snapshot.

### 2026-11-28: review round 3 (health check, tooling guards, docs); 1.1.16
- User: "do round 3". Built (1053b04): serve.py `health()` + `GET /api/health`, History page **Check Ship Desk**
  (`checkHealth`: quiet unless something is wrong); a log line per phone photo, `LogFile` that starts again past
  1 MB while running, `PHOTO_CACHE`; phone camera photos packed once (`prepare(file, asIs)`); tools/test.py
  "offline cache" check (`tools/sw-check.json`: app files changed under the same sw.js VERSION = fail);
  build_installer.py stops without a Python checksum and records `dirty`; test_installer.py refuses next to a real
  install; `Stop Ship Desk.bat` uses `serve.py --stop` (not run: it would stop the live copy);
  `docs/TEST_REPORT.md` rewritten, `CONTRACT.md` brought up to date. make_screens on a private folder was done earlier.
- Health on this PC: 821 GB free, 414 photos (376 MB), Dropbox backup current (32.6 GB free there); two photos
  listed from 2026-10-21 are no longer in the folder (old, harmless: only losses of the last 30 days count).
- **Decided against** (told the user): archiving old photos / a backup without photos (376 MB of 821 GB: nothing to
  solve, and moving photo files is risky; the health check warns under 3 GB), the phone queue storing one copy per
  picture (a storage change right after the post office flow settled), splitting app.js (no user benefit).
- Tests: **246 passed** (222 browser + 24 server; 2 new). Slop scan of README and TEST_REPORT clean.
- **1.1.16 built**: installer test over 1.1.15 and zip test all good. Published 2026-11-28 at the user's request (checked for buyer data first).
- The 2026-11-27 review is finished. Open for the user: restart Ship Desk; GitHub Support purge of the old example
  name; click through the installer's own-window question once by hand.
- Resources: see the brain's RESOURCES.md for this save's snapshot.

### 2026-11-28: envelope tracking filled in from the packing slips in the folder; 1.1.15
- User, after the first post office visit with the new phone code (45 post office photos in 8 minutes, one per
  order, all on the right orders): the tracking seemed missing. Checked the saved History, links.json and
  photos.json. The 7 ground packages had their tracking all along (linked when their mailer barcodes were scanned
  on 11-26/27; my first answer, that they had none, was wrong). **17 envelope orders** were marked shipped with no
  tracking: their labels were made 11-24..11-26, before History kept `r.barcode`, though every one has a slip with
  a barcode in Saved\Packing slips (checked with PyMuPDF: 17 of 17).
- Fix (3532b15): app.js `fillBarcodesFromFolder` reads the folder's slip PDFs (`/api/slip-files?all=1`, Archive
  too) and fills `r.barcode`, and tracking on shipped orders; runs after phone notes mark orders shipped, at page
  start and from **Find envelope tracking in my packing slips** on History. 1 new test -> **244 passed**.
- Confirmed on the real data after the user's reload: History copy of 12:33 has all 38 orders shipped today with
  tracking (0 without).
- **1.1.15 built**: installer test over 1.1.14 and zip test all good. Published 2026-11-28 at the user's request (checked for buyer data first).
- Open: round 3 of the review; the 7 ground orders and today's envelopes still have to go to TCGplayer (import file).
- Resources: see the brain's RESOURCES.md for this save's snapshot.

### 2026-11-28: GitHub page screenshots retaken; the screenshot tool runs on a private copy
- User asked to sync GitHub (already level: 024b927, 1.1.14 latest), then to retake the screenshots. All 36 in
  `docs/screens` and the crops in `docs/readme` redone with sample orders (ad5689f).
- `docs/make_screens.py` now starts its own private server (throwaway Saved folder, stand-in Tailscale) for every
  shot: one of round 3's items, done early because a run on the real Saved folder can swallow waiting phone links.
- Fixed on the way: crop boxes for the plan and print pictures (a fresh browser shows the setup checklist, so step 2
  starts lower); `history-preview.html` dates its sample orders 1 and 3 days back (History opens on the last 14 days,
  the October dates gave an empty picture). Looked at plan, print, history and scan; the rest not checked by eye.
- No new build (nothing in the installer changed since 1.1.14). `social-preview.png` redrawn, not uploaded.
- Resources: see the brain's RESOURCES.md for this save's snapshot.

### 2026-11-28: open Ship Desk in its own window or a tab, in the browser you pick; 1.1.14
- User: "can we have this optionally be installed as a standalone app or a web browser app or both", then asked
  whether it must be a browser at all (like TacoSort) and whether it can use any browser ("mine runs fine in opera
  gx"). Answered: the page, PDF and scanning code are web code, so a Tk rewrite or a bundled browser engine isn't
  worth it; an own window through the browser's `--app` mode looks the same. Tried on this PC first: **Opera GX
  opens a Speed Dial window for `--app`** (no own-window mode), Edge opens a window titled "Ship Desk". Windows'
  default browser here is Edge. User chose option 3: a browser list plus an own-window box.
- Built (61fe602): serve.py `open_page` (replaces `webbrowser.open`), `browsers()` / `default_browser()` from the
  registry, `Saved/open.json`, `GET/POST /api/open-mode`, `--window` / `--tab`; History page `#open-row`; installer
  task `ownwindow` (install.json "ownWindow") and Start menu "Ship Desk (own window)" / "(browser tab)".
  Caveat told to the user: History and settings are per browser (History has Restore the saved copy).
- Tests: **243 passed** (1 new: the setting with stand-in browsers). Slop scan of README clean.
- **1.1.14 built**: installer test over 1.1.13 and zip test all good. Published 2026-11-28 at the user's request (checked for buyer data first; 1.1.13 never was; 1.1.14's
  notes carry both). The installer's new question compiled; clicking through it by hand is still open.
- Open: round 3 of the review (unchanged). User: restart Ship Desk to get the setting.
- Resources: see the brain's RESOURCES.md for this save's snapshot.

### 2026-11-28: whole-app review; fixes in rounds 0-2 (privacy, post office phone flow, PC page); flexible envelopes; 1.1.13
- User: "review app and see what changes should be added or made to make this better". Three read-only review
  agents (PC page; phone + server; code, tests, tooling) reported about 25 problems; the main ones were checked in the
  code. User chose: everything in 3 rounds, the example name in the repo was a real buyer (replaced), History default
  = rolling last 14 days. Plan: `~/.claude/plans/sparkling-moseying-fountain-of-e41cb2ca-...md`.
- Before the review (same session): where to put an envelope label for USPS's reader (bottom 5/8 in clear, straight,
  lower middle); a stiff toploader envelope is hand-sorted and may get no scans, so **envelopes are flexible by
  default**: `rigid: false`, envelope orders count no toploader weight, packages still do; saved settings move over
  once (`settingsVersion` 2). TCGplayer's 3-pocket envelope kit and cheaper options looked up for the user.
- **Round 0, privacy** (d8c4145): example buyer name -> an invented one in app.js, README, phone.test.js and this log;
  a patterned made-up tracking number in data.test.js; `.gitignore` `*.xlsx` (sample kept); build_installer.py
  `stray_app_files` stops a build when app/ holds ignored or non-code untracked files. The old name is still in
  earlier GitHub commits: only GitHub Support can purge it (same request as the earlier leak).
- **Round 1, phone + server** (77dc18e): `shoot` fixes kind + orders at the tap and only takes its own orders out of
  `scan.fresh` (cause of a post office photo landing on the order before); `openScanner` treats orders with a post
  office photo as done (screen lock / reload no longer re-targets them); stepping jumps to a scanned label; count
  line, outlined next orders, chips in a scrolling box, beep; `undoLast` + `POST /api/phone/photo-delete`;
  `decodeFrame` prefers the middle code that still has something to do; queue skips a stuck item; storage failures
  said out loud. serve.py: cut-off upload refused (503), `write_json` fsync, damaged JSON kept as `.bad`, handler
  timeout 120 s. Looked at the camera screen with 25 chips on a private copy.
- **Round 2, PC page** (d11dd6a): pasted bare tracking numbers go to tracked-plan orders without tracking; labels
  already made aren't ticked again; $49.99+ without tracking isn't noted sent; old never-sent orders named with **Put
  them in too**; Clear shipped marks clears step 4 + History after a named backup; Pirate Ship CSV skips ticked
  Shipped; stamp price default follows the letter rate and only changed settings are saved; save-failed banner;
  History restore merges field by field and is offered on the Ship page; History opens on the last 14 days; Today
  line; warnings for unprintable letters, orders abroad, slip ZIP vs order ZIP. sw v43, phone sw v16.
- Decided against: resetting the envelope-label format per batch (the user prints envelope labels daily).
  Not done yet from round 1: `Stop Ship Desk.bat` via `--stop`, log rotation while running.
- Test runner: each line posted as it happens, 60 s per test, a stuck page prints how far it got. Found on the way:
  an unanswered `confirm()` hangs headless Edge (tests stub it, also after a reload).
- Tests: **242 passed** (219 browser + 23 server; 13 new). Slop scan of README, index.html, phone.html: clean.
- **1.1.13 built**: installer test over 1.1.12 and zip test all good. Not published (the user's call).
- **Round 3 open:** health check page, photo storage clean-up, phone queue stores each picture once, make_screens on
  a private Saved folder (a screenshot run on the real one can swallow pending phone links), build/test_installer
  guards, docs (TEST_REPORT.md, CONTRACT.md), app.js split. User: restart Ship Desk, reopen the iPhone page, try 3
  packages before the 40.
- Resources (2026-11-28 00:23, server idle): Shipping 1 process, 0% of a core, 33 MB RAM, port 5091, disk 706 MB;
  whole PC CPU 6% of 32 threads, RAM 29.3 of 64 GB, GPU 31%.

### 2026-11-27: History shows two weeks at a time; search still finds every order
- User: "can we archive history too? dont need to see every order ever, just every 2 weeks but when we need to lookup a
  name or order we should always be able to find it". Nothing is moved or removed: History's All and Shipped show one
  two-week period (newest by default); the new **Showing** menu (`#history-period`) lists every period with its count
  plus Every order. Search, "Labels made, not shipped" and "Not sent to TCGplayer yet" always look at every date
  (`#history-period-note` says so). Periods = Monday periods from 2024-01-01, the same as serve.py's Archive folders
  (history.js `historyPeriod` checked against `archive_period` for 6 dates). A record's day = last labels/shipping,
  else its order date (`recordDay`). MAX_RECORDS stays 5000 (82 orders since October: about ten years).
- Tests: 2 new (periods + filters + search; the page's menu and search in the real app) -> 228 passed. Looked at the
  page with made-up orders on a private copy (port 5098; the real History copy untouched, still 82). README History
  section, sw v41. Slop scan clean.
- Answered: 40 post office photos don't need backing out: each post office photo goes to the orders scanned since
  the last one (phone.js `shoot`, `scan.fresh`); scanning all 40 then one photo gives that photo to all 40.
- **1.1.12 built**: 228 tests, installer test over 1.1.11 and zip test all good. Published 2026-11-27 at the user's request (checked for buyer data first; latest).
- Resources (2026-11-27, during the build): Shipping 18 processes, 150% of a core (tests), 2470 MB RAM, ports
  4450 5091, disk 644 MB; whole PC CPU 11% of 32 threads, RAM 29.0 of 64 GB, GPU 39%.

### 2026-11-27: README explains the no-install zip
- The README (GitHub page + the guide in the installer) never mentioned `ShipDesk-<version>-portable.zip`. New
  "Without installing" paragraph under "Install and start it": Unblock, Extract All, Start/Stop Ship Desk, Saved inside
  the folder, no Start menu entry, update = move Saved into the new folder (same as the zip's READ ME FIRST.txt).
  Slop scan clean.
- **1.1.11 built** (guide text only; app as in 1.1.10): 226 tests, installer test over 1.1.10 and zip test all good.
  Published 2026-11-27 at the user's request (checked for buyer data first; latest).
- Resources (2026-11-27, during the build): Shipping 16 processes, 160% of a core (tests), 1319 MB RAM, ports
  5091 59855, disk 613 MB; whole PC CPU 12% of 32 threads, RAM 27.2 of 64 GB, GPU 35%.

### 2026-11-27: second wrong-order mailer fixed; ZIP part of a barcode no longer counts as tracking
- User (two phone screenshots): a second Pirate Ship label (buyer C) picked another order (buyer D). Phone links file:
  D was linked by a tap on the phone's which-order list at 16:21. Cause found: on 2026-11-26 the phone read only
  "420" + a ZIP+4 (the routing part of the barcode) off C's label and took it as a tracking number, then C's order got
  another number; so on 2026-11-27 C's real number was unknown to the phone, it asked, and D (an envelope order printed
  2026-11-25, near the top of the list) was tapped. The phone then picks the first order with a number: D, "already
  scanned".
- The user confirmed which orders the labels belong to (both already had the right number) and unticked Shipped on the
  two wrong orders (B and D) in History, which clears their tracking; checked in the History copy at 16:52: no tracking
  number on more than one order in all of History.
- D's copy of C's packed photo (16:21, byte-identical to C's) moved to `Saved\Photos taken off the wrong order` and its
  photos.json entry removed (C keeps his).
- phone.js `parseScan`: "420" + a 5 or 9 digit ZIP alone = `{ type: "zip" }`; the scanner says to get the whole long
  barcode in the frame. 2 test lines (made-up ZIPs); phone-sw v15. A first try put the new branch after the last `else`
  (a syntax error): the test run then only timed out, so a TIMEOUT there can mean a JS file that doesn't load.
- **Buyer data reached the public GitHub repo:** commit 5d80d98 (this day's earlier save) had two buyers' names, three
  order numbers and one real tracking number (PROGRESS.md, phone.test.js). The next push was refused by auto mode
  (sensitive data); all of it is now replaced (buyers A-D, made-up numbers in tests). Rule kept on the card: no real
  names, order #s, tracking numbers or ZIPs in the project, its log or commit messages.
- **1.1.10 built** (`dist\ShipDesk-Setup-1.1.10.exe` 13.1 MB + portable zip 13.6 MB; has 1.1.7 to 1.1.9 too): 226 tests,
  installer test over 1.1.9 and zip test all good; nothing left in Downloads. 1.1.9 was built first, then rebuilt because
  a code comment in it held part of a buyer's ZIP: **never publish 1.1.9**. 1.1.10 published 2026-11-27 at the user's
  request (installer + zip uploaded, checked for buyer data first; latest).
- At the user's choice, the two pushed commits with buyer data (5d80d98, d88d86e) were replaced on GitHub by one
  cleaned commit (force push). GitHub may keep the old commit reachable by its exact link until it cleans up;
  GitHub Support can purge it.
- Resources (2026-11-27, during the build): Shipping 18 processes, 138% of a core (tests), 2573 MB RAM, ports
  5091 22922, disk 562 MB; whole PC CPU 9% of 32 threads, RAM 28.5 of 64 GB, GPU 38%.

### 2026-11-27: one label, one order (a mailer's tracking went on the wrong order)
- User (phone screenshot): scanning a Pirate Ship label (buyer A) picked another order (buyer B), "already scanned".
  The phone links file showed the phone itself linked A's tracking to B at 16:25 (the "isn't on an order yet" list, a
  tap on B); A's order got the same number on the PC at about the same time (typed or pasted). Likely cause: the list
  redrew on a background refresh (A dropped out once he had tracking) and the tap landed on the next order. Not
  proven. B had no `sentAt`: TCGplayer never got the wrong number. B fixed by the user (History, untick Shipped).
- Phone (phone.js): the list is drawn once per question/search (`scan.askDrawn`); a tap asks first (`scan.askPick`,
  `#scan-ask-confirm`: buyer, city, ZIP, order #; Yes, this order / Pick another); `answerAskFromList` closes the question
  and picks the order when the PC's list brings the number; `linkTracking` refuses a number another order has.
  phone-sw v14.
- PC (app.js): `trackingElsewhere(tracking, key)`; `takePhoneLinks` leaves a clashing link off and says so in step 4
  (`#match-msg`); typed (step 4, History) and pasted tracking warn. Pirate Ship matching already skipped these. sw v40.
- Tests: the old mailer test now confirms first; 2 new (list holds still + answers itself + refusal; the PC leaves a
  clash off) -> 226 passed.
- tools/test.py: Edge gets a Preferences file so test downloads stay in the temp profile. Test runs had left 36
  "TCGplayer import ... - 1 order.csv" files (made-up SAMPLE orders only, checked one by one) in the user's Downloads
  since October; deleted at the user's request.
- **1.1.8 built** (`dist\ShipDesk-Setup-1.1.8.exe` 13.1 MB + portable zip 13.6 MB; includes 1.1.7's slip list): 226 tests,
  installer test over 1.1.7 and zip test all good; no file left in Downloads. Not published yet.
- Resources (2026-11-27 16:39, during the build): Shipping 13 processes, 110% of a core (tests), 2593 MB RAM, ports
  5091 22345, disk 549 MB; whole PC CPU 8% of 32 threads, RAM 28.9 of 64 GB, GPU 32%.

### 2026-11-27: "+ Add TCGplayer packing slips" lists the Packing slips folder
- User: the slip button should "always default to the folder that holds the packing slips, never anything else even if
  i change to a different folder". A web page can't set the Windows file box's starting folder by path (and Windows
  remembers the last folder), so the user chose (from two options) Ship Desk's own list over a fixed Windows box that
  needs a one-time folder grant.
- **Slip list** (`#slips-dialog`, app.js `openSlipPicker` / `loadSlipFromFolder` / `bindSlipPicker`): the PDFs in
  `Saved\Packing slips` itself, newest first, the newest already picked; date/time + size per file, "loaded now" on the
  loaded one; **Load this slip** (or double-click / Enter), **Pick a file somewhere else…** (the old file box),
  **Open the folder**. No orders yet -> the usual "Add your orders first" message, no list. No server -> the file box.
- **Server** (serve.py): `GET /api/slip-files` (`slip_files`: max 60, skips Ship Desk's own "Packing slip(s) <date>"
  PDFs) and `GET /api/slip-file?name=` (`send_slip`: `SLIP_NAME_OK`, no paths, also finds a file moved to Archive since);
  both only for Ship Desk's own page (403 otherwise, phone side too).
- Page hint text, README "Your own packing slips", `sw.js` VERSION v39. Tests: 2 new History tests (server list order,
  own files left out, 403/400/404 refusals; the button shows the list and loads the picked slip) -> 224 passed.
  Looked at the window in light and dark on a private copy (port 5098) against the real folder: today's two slips on top.
- Also this session (2026-11-26/27): answered Whatnot's stampless envelopes (FCML: a prepaid label with printed postage
  bought through Whatnot; Ship Desk can't print postage) and where to buy Forever stamps online (USPS store, $2.10
  handling per order; Ship Desk's 82¢ is current). "Update my Ship Desk": the running copy said 1.1.4 (started before
  1.1.5); a restart from this session was blocked by auto mode, the user did Turn off / Turn on (then 1.1.6). The slip
  list needs one more restart.
- **1.1.7 built** (`dist\ShipDesk-Setup-1.1.7.exe` 13.1 MB + `ShipDesk-1.1.7-portable.zip` 13.6 MB): 224 tests,
  installer test over 1.1.6 and zip test all good. Not published yet: the `gh release create v1.1.7 ...` line is the user's.
- Resources (2026-11-27 15:50, during the build): Shipping 10 processes, 0% CPU, 2938 MB RAM (test browsers), ports
  5091 21073, disk 555 MB; whole PC CPU 11% of 32 threads, RAM 33.4 of 64 GB, GPU 28%.

### 2026-11-26: GitHub page with banner, screenshots and a "How a batch goes" picture
- User: "make the git super fancy with visuals". Read as the public GitHub page
  (https://github.com/mAgNiFiCeNtTaCo/Shipping); the app itself is unchanged.
- **README top section, GitHub only** (between `<!-- github-only ... -->` and `<!-- /github-only -->`): banner
  `docs/readme/banner.svg` (hand-drawn in the app's green/cream/gold, the parcel icon, a sample label with the four
  plan tags), shields.io badges (latest release = download link, downloads, Windows 10 | 11, works offline, MIT, last
  update), quick links, a 2x2 screenshot table with captions (plan, labels, History, phone + scanner) and the
  "How a batch goes" picture `docs/readme/how-it-works.svg` (the 4 steps as cards + an iPhone strip). Further down:
  print-format pictures under "What you can print on", the proof pack under "Phone photos".
- A Mermaid chart was tried first: the live page showed "Unable to render rich display" (in headless Edge at least),
  so it was replaced with the drawn SVG, which always shows.
- `tools/make_readme_art.py`: crops `docs/readme/*.png` from `docs/screens/` (sample orders only) and draws
  `social-preview.png` (1280x640) with headless Edge. GitHub has no API for the social preview picture: the user
  uploads it (repo Settings -> General -> Social preview).
- `tools/build_installer.py` `write_guide` cuts the github-only parts out of the installed "Ship Desk guide.html" (it has
  no pictures; checked: no leftover tags, only the existing `<version>`-style placeholders).
- Repo "About": description, link to the latest release, topics (tcgplayer, shipping-labels, packing-slips,
  thermal-printer, usps, trading-card-games, windows, offline-first), set with `gh repo edit`.
- Slop check (diff): 0 hits in the 601 added README words, the banner text and the picture text
  (`AI_SlopAgent\reports\2026-11-26-Shipping-2.md`). Checked the live page with headless-Edge screenshots.
- Pushed as 9b3f70c + fcb62e2. GitHub's image cache showed the old two-label crop for a few minutes after the update.
- **1.1.6 built** (README changed, so the save build ran): `dist\ShipDesk-Setup-1.1.6.exe` (13.1 MB) +
  `ShipDesk-1.1.6-portable.zip` (13.6 MB); 222 tests passed, installer test (over 1.1.5) and zip test all good. The app
  itself is unchanged; release notes say so. Published 2026-11-26 at the user's request (`gh release create` ran from this session this time;
  installer + zip uploaded, v1.1.6 = latest).
- Resources (2026-11-26 04:07, during the build): Shipping 10 processes, 0% CPU, 2527 MB RAM (test browsers), disk
  495 MB; whole PC CPU 94% of 32 threads (AI_Songs busy), RAM 32.4 of 64 GB, GPU 39%.
- Social preview: the user uploaded `docs/readme/social-preview.png` in repo Settings (2026-11-26); checked with
  `gh api graphql` (`usesCustomOpenGraphImage: true`, GitHub's copy is the same 1280x640 picture).
- Resource tool: the running Ship Desk (started by the Turn on link / Start with Windows as `pythonw serve.py
  --no-browser`, no folder in the command line) showed as "0 processes". `_brain/resources.json` now matches that
  command (port 5091 not claimed: tailscaled listens there too). Idle snapshot 2026-11-26 04:22: Shipping 2 processes,
  44 MB RAM, port 5091, disk 519 MB; whole PC CPU 7% of 32 threads, RAM 26.7 of 64 GB, GPU 17%.

### 2026-11-26: top scrollbar, two-week Archive folders, PDFs open by themselves, envelope barcode = tracking number
- **Second sideways scrollbar above wide tables** (History and step 2; user: "so i dont have to scroll all the way
  down"): app.js `addTopScrollbar` mirrors the table box's scroll, shows only while the table is wider than its box,
  hidden on phones (cards).
- **Archive** (user: labels and packing slips clutter the folder and the file picker): serve.py `archive_old` moves
  files in `Saved\Labels` and `Saved\Packing slips` older than 14 days (modified time; TCGplayer slip PDFs the user
  downloads there too) into `Archive\<two-week period>` ("2026-10-19 to 2026-11-01"; periods start on a Monday from
  `ARCHIVE_EPOCH` 2024-01-01, `archive_period`; user asked for one dated folder per two weeks). Runs on each label/slip
  save and hourly in `backup_loop` (port 5091), before the backup. Never deletes; a file open in a PDF reader moves
  next time. First run 2026-11-26: 26 labels + 1 slip -> `Archive\2026-10-19 to 2026-11-01`. The Dropbox backup gets
  moved files again under their new path (old copies stay: the backup never deletes).
- **PDFs open once saved** (labels, slips-only, proof packs): `POST /api/save?...&open=1` -> `open_file` (os.startfile;
  .pdf only). Box "Open each PDF once it's saved" under Download PDF (`state.output.openPdf`, on by default). The saved
  message has **Open it** (`POST /api/open-file?kind=&name=`, PC page only, .pdf only, also finds it in Archive via
  `find_saved`). Tests fake `open_file` (recorded in `/__opened`).
- **"Slips in label order" always starts unticked** (user's wish): no longer ticked by loading a slip PDF, not
  remembered across reloads (`loadSettings` resets it).
- **Envelope barcode = tracking number** (user: a scanned envelope is marked shipped but its tracking box stays empty,
  so they look it up on TCGplayer): History keeps each order's barcode number (`r.barcode`, history.js `upsert` from
  `order.imb`); a post office photo (`takePhoneLinks`), the step 4 Shipped tick (`setShipped`) or History's tick fill it
  in as tracking (carrier USPS). Number = 20-digit IMb tracking code + the buyer's ZIP (`barcodeNumber`), as TCGplayer
  shows it (user's example `tcgp.shipment.co/track/<29 digits>`). The phone doesn't read the IMb (zxing can't): the
  label's QR code names the order. Loading a slip PDF again fills orders shipped earlier (`fillBarcodes`). A typed
  20-digit (+5/9/11 ZIP) number on an envelope-label order counts as its barcode (`recordBarcode`). Link: **Track on
  TCGplayer** (`barcodeTrackingUrl`); USPS's own tracking page found neither the 20- nor the 29-digit form (user
  checked 2026-11-26). TCGplayer's help (via other sites; the article is behind Cloudflare) says the tracked slip puts
  the tracking on the order itself, so the import file keeps "Shipped" for these orders (tracking.js compares to
  `o.barcode`): whether TCGplayer's import accepts the number is untested.
- First tracked envelope (its label of 2026-11-19): slip PDF gone; the barcode was read off the
  saved label PDF (vector bars via PyMuPDF, decoded with imb.js in headless Edge) and its number put in History through
  a note in `Saved\Phone\links.json` (as a phone scan would).
- **Dragging the slip PDF** already worked anywhere on the page (also together with the CSV); hints added in step 1
  and next to the slips button, plus a test. Only the first of several dropped PDFs is read (offered to change).
- Restarted Ship Desk twice at the user's request (serve.py changes). Also in this commit, from before this session:
  the phone address in this log made generic, and a note in the phone setup that the PC's name goes into the public
  certificate list (app.js + phone test).
- Writing checks (README, new on-screen text, release notes): 0 hits (AI_SlopAgent report 2026-11-26-Shipping.md).
  Tests: 222 passed (204 browser + 18 server).
- Save build: **1.1.5** (`dist/ShipDesk-Setup-1.1.5.exe` 13.1 MB + `dist/ShipDesk-1.1.5-portable.zip` 13.6 MB), browser
  tests, `test_installer.py` and `test_portable.py` all good; `dist/release-notes-1.1.5.md` rewritten in plain words.
  Publishing is the user's: `gh release create v1.1.5 "dist/ShipDesk-Setup-1.1.5.exe" "dist/ShipDesk-1.1.5-portable.zip"
  --title "Ship Desk 1.1.5" --notes-file "dist/release-notes-1.1.5.md" --target main`.
- Confirmed by the user 2026-11-26: the Track on TCGplayer link opens the first envelope on TCGplayer's tracking page.
  Reading several dropped slip PDFs at once: not wanted (user).
- 1.1.5 published on GitHub 2026-11-26 at the user's request (installer + zip, latest; GitHub's checksums match the local files).
- One-time cleanup at the user's request 2026-11-26: everything in Labels / Packing slips made before 2026-11-26 moved into
  `Archive\2026-11-16 to 2026-11-29` (12 labels + 11 slips; `archive_old(SAVE_ROOT, now=<midnight>, days=0)`); only that
  day's files stay. The normal 14-day rule carries on from there.
- Resources 2026-11-26 02:53 (Ship Desk on 5091 + the installer build and its headless-Edge tests running): Shipping
  21 processes, CPU 173% of a core, RAM 2435 MB (the build), disk 463 MB; whole PC CPU 11% of 32 threads, RAM 27.4 of
  64 GB, GPU 50%.
### 2026-11-20: 1.1.4 published; a no-install zip for PCs that warn about the installer
- 1.1.4 published on GitHub at the user's request (installer, latest release).
- User: "build a version that wont flag windows defender" / "zip file?". Not knowable here what flagged it: this
  PC's antivirus is McAfee (Defender isn't running), no Defender detections recorded. The installer is unsigned; the
  blue SmartScreen "unrecognized app" box only goes with a code-signing certificate (Azure Artifact Signing, $9.99 a
  month, ID check, shows the signer's legal name; or SignPath Foundation, free for open source, needs a GitHub build).
  Not chosen; the user picked the zip.
- **The zip** (`dist/ShipDesk-1.1.4-portable.zip`, 13.5 MB): the same files the installer puts down, plus "Start Ship
  Desk.bat", "Stop Ship Desk.bat" and "READ ME FIRST.txt" (unblock the zip, Extract All, double-click Start Ship
  Desk). No installer program at all; every program file in it is Python's or Microsoft's, signed. Files go in Saved
  inside the unzipped folder. `tools/test_portable.py`: 18 checks, all good (unzipped into a folder with a space,
  started with its own .bat on port 5097, a saved file lands in its Saved, its Stop .bat turns it off, this PC's
  Ship Desk and Windows entries untouched). From now on every build makes both; `--zip-only` adds the zip to a
  version already built. Release notes 1.1.4 got a "No installer needed: the zip" section.
- Writing check: 1 low hit ("Good to know" label -> "Day to day"), report `AI_SlopAgent/reports/2026-11-20-Shipping.md`.
- Zip and its notes added to the v1.1.4 release 2026-11-20 at the user's request (GitHub's checksum matches the local file).
- Save build: no new installer (nothing in it changed since 1.1.4). Open: whether the zip gets past the warning on
  the PC that flagged the installer; if not, a signing certificate is the next step (the user's choice, costs money
  or needs SignPath's approval).
- Resources 2026-11-20 02:20 (Ship Desk running on 5091, idle): Shipping 1 process, CPU 0%, RAM 48 MB, port 5091,
  disk 392 MB; whole PC CPU 13% of 32 threads, RAM 28.3 of 64 GB, GPU 30%.
### 2026-11-19: envelope labels from TCGplayer's tracked slips (real slip, real print checked)
- **First real tracked slip** (`TCGplayer_PackingSlips_20261119_175142.pdf`, Downloads; buyer data, not copied into
  the project): a letter page; the USPS barcode is TEXT in a barcode font (65 F/A/D/T letters) above the buyer's
  checked address (ZIP+4), ~1.1 in from the left and ~2.9 in from the top, "Fold Line" below. slips.js `imbFromRows`
  now reads it from the text (always, no setting needed; the picture search stays as a fallback), with the address
  rows under it (`imb.address`); render.js prints that checked address whenever the barcode is used. Decoded on the
  real slip: a 20-digit tracking code + the buyer's ZIP+4, USPS check passed (numbers not written here: the repo is public).
- **New slip layout broke the card lines** (0 items read): the quantity and prices sit on their own row between the
  two lines of a wrapped description. `itemsFromRows` gives such a bare "qty price price" row the indented rows above
  it (`BARE_ITEM`) and joins "#CORI-" + "EN002" without a space (`joinWrap`).
- **Envelope labels for plain envelopes** (user: return address top left, cut lines, stick on a plain white
  envelope; prints only on the KNAON thermal printer): `drawCutLabel` = return address top left, order QR top right,
  the barcode right above the buyer's name (as on TCGplayer's slip), note + order # at the bottom. Formats
  `thermalCut` (2 per 4x6, 4 x 3 in each, dashed cut line), `thermalEnvelope` (one 6 x 4 in label per 4x6, turned
  like thermal6x4, text ~1.4x bigger; user asked for landscape) and `envelopeCut` (8 per letter page).
  "Print envelope labels" button under the slip message (`useEnvelopeLabels`): picks the last envelope format used
  (`state.output.envelopeFormat`, else thermalCut) and turns slips off on the labels; the slips' weight still counts
  for stamps when a slip PDF is loaded (`planSettings` slips = printed or loaded).
- **Old version kept running** (the user's first two PDFs came from the cached app after one reload): the page now
  shows "Ship Desk was just updated" with **Reload now** when a new service worker takes over (`#reload-note`,
  `controllerchange`; not on the first visit). sw.js `shipdesk-v30`.
- **Is it safe?** USPS: an IMb on an address label in the address block is allowed (1/8 in side clearance, within
  5/8 in of the address). TCGplayer: its help article (quoted by TCGHaulTracker; not readable here, Cloudflare)
  says to use the slip in a #10 window envelope, not a plain envelope, and another tool says thermal labels "aren't
  covered"; protection itself is tied to a USPS scan. Told the user: fine for cheap orders, window envelope (or a
  Pirate Ship label) for $20-49.99; README and the format hints say so. Also: toploader envelopes are
  non-machinable (hand-sorted) and may get no barcode scans at all, whichever way the barcode goes on.
- **Checked end to end:** the user's label PDF read back at 203 dpi (KNAON) with the slip's exact numbers; a phone
  photo of the printed label decoded to the same 65 bars. Next: the user mails it and watches the order in the
  Seller Portal for a USPS scan (1-3 days).
- Writing check of the changed text: 0 hits. Tests: 206 passed (new: real-shaped tracked slip, envelopeCut,
  thermalCut, thermalEnvelope, the one-click button).
- **Installer 1.1.4** built and tested (over 1.1.3, all good). Published 2026-11-20 at the user's request: https://github.com/mAgNiFiCeNtTaCo/Shipping/releases/tag/v1.1.4
- Resources 2026-11-19: Ship Desk 2 processes, CPU 0%, RAM 77 MB, port 5091, disk 366 MB; whole PC CPU 8% of 32 threads,
  RAM 26.9 of 64 GB, GPU 36%.
### 2026-10-29: the old phone-scanning branch, checked and its one useful fix taken
- The user asked to merge `worktree-faster-barcode-scan` (34a0542, 2026-10-21) "so long as it doesn't mess things
  up". It branched from 0972b15, 24 commits behind main; main had since rebuilt scanning (zxing-wasm main reader,
  strips + HybridBinarizer fallback), so a plain merge would have clashed in phone.js / phone.test.js and undone that.
- Kept from it: `fixCode128` (zxing-js 0.21.3's Code 128 start search drops 2 of its 6 counters, so the JavaScript
  fallback missed a barcode with dark print in front of it on the same line). Its test failed on main without the
  fix and passes with it; and the README tip on holding the phone. The branch is recorded as merged (`-s ours`:
  nothing else of it taken). Phone page cache `shipdesk-phone-v13`.
- **Installer 1.1.3** built and tested (over 1.1.2: 15 checks; `tools/test_installer.py` now expects a 1.1.2+ files folder
  with its marker to be deleted on uninstall). 1.1.2 was never published: publish 1.1.3 instead
  (`gh release create v1.1.3 "dist/ShipDesk-Setup-1.1.3.exe" --title "Ship Desk 1.1.3" --notes-file "dist/release-notes-1.1.3.md" --target main`).
  Tests: 189 passed. Published 2026-10-29 at the user's request: https://github.com/mAgNiFiCeNtTaCo/Shipping/releases/tag/v1.1.3
### 2026-10-29: security fixes, TCGplayer Order List check, "Not sent" filter, tracked envelopes + USPS barcode; 1.1.2
- **Security audit (2026-10-26, report `Security_Agent_Audit\reports\2026-10-26-Shipping.md`):** no critical/high/
  medium; 3 low + 2 info, all fixed now with the user's OK (2026-10-29):
  - SHIP-20261026-02 uninstall could delete a person's own Photos/History/... folders in a shared files folder:
    setup now uses `<folder>\Ship Desk` when the chosen folder isn't empty (`UsableDataDir`, also for silent installs
    at ssInstall), writes a marker `Ship Desk files.txt`, and uninstall deletes only where the marker is
    (`/DELETEFILES=1` for silent tests). An older version's folder without the marker is never deleted.
  - SHIP-20261026-01 default files folder inside OneDrive: default is `{localappdata}\Ship Desk` when Documents is
    in OneDrive; a OneDrive/Dropbox folder gets a warning on the folder page.
  - SHIP-20261026-03 Tailscale download check matched any signer name containing "O=Tailscale Inc.": serve.py now
    parses the certificate subject and needs O=Tailscale Inc., C=CA, SERIALNUMBER=1131559-5 exactly (checked on this
    PC's real tailscale.exe: accepted; explorer.exe and look-alike names: refused); PowerShell by full path. New
    "server" checks in tools/test.py (7).
  - SHIP-20261026-04 Python in the installer 3.14.7 -> **3.14.10** (newest 3.14.x on 2026-10-29, SHA-256 from
    python.org's API). SHIP-20261026-05: README says Tailscale's secure addresses make the PC's name public.
- **TCGplayer Order List check** (`app/js/orderlist.js`, app.js `applyOrderList`): drop `TCGplayer_OrderList_*.csv`
  and Ship Desk lists orders shipped here but still "Ready to Ship" there (they go back in the next import file, past
  the 14-day cutoff), "Ready to Ship" there but not shipped here (labels made or not; a scanned mailer to the same
  buyer is pointed out), canceled there but labelled here, and shipped there but never in an import file (left out
  from now on, chip "Shipped on TCGplayer"). History records keep `tcg: { status, text, at }`; the time comes from
  the file name, and an import file made in the same minute or later wins over the list.
- **History filter "Not sent to TCGplayer yet"** (history.js `notSentYet`): shipped TCGplayer orders TCGplayer
  doesn't know about yet (never in an import file since the first one, or still Ready to Ship on the last list).
- **TCGplayer tracked envelopes** (announced 2026-10-27: a free USPS Intelligent Mail barcode on TCGplayer's packing
  slip for orders up to $49.99 to verified US addresses, own stamps, meant for a single-window envelope; sellers get
  it 2026-11-02..06 in the new Orders page). The user's only printer is a KNAON Y813BT thermal label printer (4 in
  wide, no plain paper), so a letter-size slip can't be printed here, and their return address must stay on the
  envelope. Decided: prepare both ways, choose when a real tracked slip arrives.
  - Plan setting **"I use TCGplayer's free tracked envelopes"** (off by default): letter-size orders under $49.99
    (not paid faster shipping) get **Tracked envelope (free)**, count as stamped envelopes and leave the Pirate Ship file.
  - `app/js/imb.js`: USPS-B-3200 IMb encoder/decoder (tables built per its Appendix C, bar map from Appendix D /
    zint, BSD-3), checked against USPS's own Figure 5 example; reads it back upside down; finds the barcode in a
    page picture at any quarter turn. slips.js reads it from TCGplayer's slip PDF (300 dpi) when the setting is on,
    and render.js prints it under the buyer's address on 4x6 / 6x4 / letter / label+slip / #10 envelope labels
    (Avery cells too small). Tests read every format back with pdf.js and decode the barcode.
  - Still unknown (TCGplayer's help article is behind Cloudflare): the slip's layout and window position, how the
    barcode is drawn in their PDF, and whether TCGplayer's protection counts with the barcode on our label instead
    of the slip in a window. Next: the user saves one or two real tracked slips as PDF (Microsoft Print to PDF) when
    they get the feature.
- Writing check of the changed text (`/slop-check Shipping diff`, AI_SlopAgent report 2026-10-29-Shipping.md): clean.
- Seen, not touched: another session's unmerged branch `worktree-faster-barcode-scan` (commit 34a0542, "Faster,
  steadier tracking-barcode scanning on the phone": phone.js, phone tests, README, CLAUDE.md, sw.js). Merging it
  will need the sw.js VERSION and doc lines joined with this save's.
- Tests: `python tools/test.py` 188 passed, 0 failed.
- **Installer 1.1.2** built (`dist\ShipDesk-Setup-1.1.2.exe`, 13.1 MB, Python 3.14.10): installer test passed both ways
  (over 1.1.1: 15 checks; fresh into a folder with the person's own Photos folder: 14 checks, that folder untouched).
  Not published yet: `gh release create v1.1.2 "dist/ShipDesk-Setup-1.1.2.exe" --title "Ship Desk 1.1.2" --notes-file "dist/release-notes-1.1.2.md" --target main`.
- Resources 2026-10-29 01:49: Ship Desk 1 process, CPU 0%, RAM 31 MB, port 5091, disk 327 MB; whole PC CPU 12% of 32
  threads, RAM 25.7 of 64 GB, GPU 20%.
### 2026-10-26: next steps agreed (before a context clear)
- Agreed with the user, in this order: (1) a `/security-audit` of the 1.1 additions (Tailscale installer download +
  run, `/api/tailscale-*`, `/api/update` GitHub check, `--stop`, install.json / data folder, the import rows built from
  History, what the release installer contains); report first, fix only with the user's OK. (2) Read TCGplayer's
  **Order List** export (`TCGplayer_OrderList_*.csv`: Order #, Buyer Name, Order Date, Status, Shipping Type, ...,
  Carrier Information) when dropped on the page: list "shipped in Ship Desk but still Ready to Ship on TCGplayer"
  (upload forgotten) and "Ready to Ship on TCGplayer with no label / post office photo" (missed), and mark orders
  TCGplayer already shows shipped as sent so they don't wait for the import file. (3) A "Not sent to TCGplayer yet"
  filter on the History page. Later: fresh-PC Tailscale test, photo storage, label layout ideas.
- Save build check: no changes since 1.1.1.

### 2026-10-26: import file takes every shipped order; automatic builds on save; 1.1.1
- **Bug (user report):** after scanning all packages at the post office, the TCGplayer import file had 1 order. Cause:
  the import file only took the *loaded* file's orders, and the kept batch was the 1-order packing-slip test file;
  the phone had marked 19 orders shipped in History (all notes applied), 17 never sent. TCGplayer's own Order List
  (D:\Downloads, 00:08) showed which still needed it: 7 envelopes "Ready to Ship" (all post office scans of
  2026-10-26); the older ones were already shipped there (Pirate Ship / earlier uploads).
- **Fix:** import file = loaded orders + History's shipped, not-sent TCGplayer orders (`importCandidates`,
  `historyOnlyOrders`): rows from `KEYS.rows` (every loaded file's rows kept 14 days, `keepRows`) or `rowFromHistory`
  (order #, buyer, city/state/ZIP, tracking; no street, not yet confirmed by a TCGplayer upload). Orders shipped more
  than 14 days ago or before History's earliest `sentAt` (2026-10-25 20:08 here) stay out. Step 4 lists them
  (`#ship-extra`) and shows even with no file loaded. On the real History copy: exactly 9 (7 envelopes + 2 mailers).
- **Phone fix:** a photo added while another was sending waited for the next 15 s timer (`pump` snapshot); now a
  second round runs straight after (`state.pumpAgain`). Found through a flaky test.
- **Standing wish:** every /save-progress builds a new installer when something changed and keeps builds at least a
  month. `tools/build_installer.py --if-changed --test`: fingerprint of everything in the installer (serve.py's
  version line left out) vs `dist/builds.json`, bumps the patch version, runs the browser tests and
  `tools/test_installer.py` (new: silent install over the previous build, run on 5099, save, --stop, uninstall, the
  user's copy and Windows entries untouched; 14 checks), keeps every build (`dist/old/` for rebuilt versions), prunes
  only builds older than 31 days and never the newest 3, writes `dist/release-notes-<v>.md`. Recorded in CLAUDE.md
  ("On /save-progress"), the save-progress skill (step 3b), the shared CLAUDE.md and memory.
- First automatic build: **1.1.1** (`caf281a5...`). The first try stopped on a test that timed out opening the page
  (8 s) during the long full run; it passed 3/3 alone, so the page-start waits are now 20 s; the second try: 173 tests,
  install test 14/14 (over 1.1.0). Release notes rewritten in plain words (the generated list only sees commits).
- Later the same day: 1.1.1 published by the user; the user's copy restarted on 1.1.1 (no banner; backup, phone,
  autostart kept). TCGplayer's help says only Order Number + Tracking Number are required (rows matched by order
  number). Dry run on a private server from the real History copy: the import file has the expected 9 rows, each
  with order #, `Shipped` or tracking, carrier USPS. **Confirmed:** the user's upload imported all 9 rows, so rows
  built from History (no street) work.

### 2026-10-26: the user's own copy on 1.1.0; desktop shortcut
- Restarted the user's running Ship Desk at their request (`serve.py --stop`, then `launcher_command()`): 1.0.0 ->
  1.1.0; start with Windows, Dropbox backup and phone access (ready, same pairing) carried over; the update check
  sees 1.1.0 as the newest.
- Desktop shortcut "Ship Desk" (`C:\Users\RubenNoodle\Desktop\Ship Desk.lnk`): pythonw.exe
  `D:\ClaudeProjects\Shipping\serve.py` in that folder, icon `shipdesk.ico` (now kept in the project root, a copy of
  the installer's icon, so a rebuild can't break it). Opens the page; starts Ship Desk first when it's off.

### 2026-10-26: Ship Desk 1.1.0: everything a new PC needs (Tailscale setup, welcome checklist, update notice)
- User asked for the update notice and the first-run welcome, and for the package to work exactly like their own
  copy with nothing missing, Tailscale setup included. The gap was Tailscale: a new PC must install it, sign in, and
  switch on Serve/HTTPS for its tailnet once (this PC had all of that already).
- **Phone setup from scratch** (Phone photos window, steps 1-4, polling every 3 s while installing / signing in):
  `POST /api/tailscale-install` downloads `https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe`, checks its
  Windows signature is valid and "O=Tailscale Inc." (PowerShell Get-AuthenticodeSignature, checked on the real file),
  then starts it; `POST /api/tailscale-login` runs `tailscale up` (Stopped) or `tailscale login` and hands back the
  sign-in link; switching on phone access returns Tailscale's Serve/HTTPS enable link (`tailscale_with_link` reads
  the login.tailscale.com link and stops the waiting command); step 4 links the Tailscale app for iPhone and Android.
- **Welcome checklist** (`#welcome`): return address, print format, sample, then optional phone / backup / start with
  Windows / update notice; ticks from the real settings; hide + "Setup checklist" to bring it back. Found by its test:
  typing the return address didn't redraw it (now `renderWelcome` on input).
- **Update notice**: `/api/update` asks GitHub `releases/latest` (once a day, from the page), `Saved/update.json`,
  banner with Download / Not now, switch on the History page; on by default; README says what goes out.
- Installer: optional task "Help me set up phone photos" -> `serve.py --open phone` opens the page at #phone;
  uninstall also removes update.json. Generic texts instead of "Start Ship Desk.bat".
- Tests 169 -> 172 (setup checklist, update notice incl. offline, phone setup from not-installed to QR code);
  tools/test.py stands in for Tailscale and GitHub (`POST /__tailnet`). Install test: 1.0.0 then 1.1.0 over it
  keeps the files folder and its files; the user's copy and Windows entries untouched.
- Released v1.1.0 (the user ran `gh release create`; asset checksum matches the tested file; GitHub's latest = 1.1.0).
- Not yet confirmed: the first-time Tailscale steps on a PC that never had Tailscale (only stand-ins + the real
  pieces were tested here). The user's running Ship Desk still runs the older server code until Turn off / Turn on.

### 2026-10-26: Windows installer (Ship Desk 1.0.0), MIT licence
- User asked to package Ship Desk as a Windows installer others can set up their own way. Inno Setup 6.7.3 installed
  with winget at the user's OK (build tool only).
- `tools/build_installer.py`: stages serve.py + app/ (no tests) + Python 3.14.7 embeddable (sha256 checked against
  python.org's release-file API) + `shipdesk.ico` (icon.svg drawn by headless Edge, Pillow, 9 sizes) + "Ship Desk
  guide.html" (README without the developer notes, through a small Markdown converter: wrapped lines joined first
  so bold across a wrap works; list paragraphs by indent) + LICENSE + `installer/THIRD-PARTY-NOTICES.txt` (jsPDF MIT,
  pdf.js Apache-2.0, qrcode-generator MIT, @zxing/library Apache-2.0, zxing-wasm MIT + zxing-cpp Apache-2.0,
  Python PSF), then ISCC -> `dist\ShipDesk-Setup-1.0.0.exe` (13.0 MB).
- `installer/ShipDesk.iss`: per-user (no admin, %LOCALAPPDATA%\Programs\Ship Desk), files folder page (default
  Documents\Ship Desk, user's choice; `/DATADIR=`), tasks desktop icon + start with Windows; Start menu: Ship Desk,
  Turn off Ship Desk, Ship Desk files, guide. Writes `install.json`. Updates stop the running copy first. Uninstall
  removes the Run value / shipdesk:// key only if they start this copy, and asks before deleting only Ship Desk's own
  subfolders (a broad folder like Documents is never wiped).
- serve.py: `APP_VERSION` 1.0.0, `data_root()` (install.json "dataDir", else Saved next to it: this folder unchanged),
  `--stop` / `--stop-any`, `/api/ping` reports version + home.
- Problem on the way: the first install test's `--stop` turned off the user's running copy (its older process didn't
  report "home", and the check let "unknown" through). Turned it straight back on (about a minute off; backup still on,
  Dropbox) and fixed: only a copy that says it is this folder is stopped. Also: a plain silent install would have
  ticked "start with Windows" (both tasks default on); tests use `/MERGETASKS="!desktopicon,!autostart"`.
- Tested: silent install to a temp folder, ran it on port 5099, page served, a saved label landed in the chosen
  files folder, its `--stop` left the user's copy on, uninstall cleaned up, the user's Run value and shipdesk:// key
  identical before/after (twice, the second time on the final file). 169 tests pass.
- Recommended to the user and agreed: MIT licence (LICENSE, copyright mAgNiFiCeNtTaCo), a GitHub release, no code
  signing for now (the SmartScreen "More info -> Run anyway" step is in the guide and notes), try the wizard on another
  Windows account. Code pushed (271e59f). Creating the release was blocked by Claude Code's auto-mode check
  (public surface): the user runs `gh release create v1.0.0 "dist/ShipDesk-Setup-1.0.0.exe" --title "Ship Desk 1.0.0"
  --notes-file "dist/release-notes-1.0.0.md" --target main` (notes kept in dist\, gitignored).

### 2026-10-26: first real TCGplayer packing slip; item reader fixed
- The user ran a real slip PDF (1 order, `TCGplayer_PackingSlips_...pdf` in D:\Downloads): the page matched its order
  and the printed label + slip used TCGplayer's own page, so the printout was right.
- But the item reader was wrong for the real layout: items read "YuGiOh - Beyond the Brave - Elemental Saga Doriado -
  #BETB-EN028 - Secret Rare - Near Mint 1st Edition", wrapped onto a second line, with Price and Total Price columns.
  Ship Desk took "YuGiOh" as the card name and dropped the wrapped part (only Ship Desk's own slip layout shows it).
- slips.js: `describeItem` (name = the part before "#Number"; without a number the third part when the first is a
  game; the game name is left out of the detail; plain "Name - detail" lines as before), `pageRows` (lines with their
  x), `itemsFromRows` (joins the indented rows under an item that have no price and aren't totals). `parseItemLine`
  keeps its old shape.
- Checked on the real slip in a throwaway browser (copy deleted after): 3 x "Elemental Saga Doriado", "Beyond the
  Brave - #BETB-EN028 - Secret Rare - Near Mint 1st Edition", $3.00. Tests 167 -> 169 (describeItem cases; a
  made-up slip laid out like the real one, two items, both wrapped). Cache `shipdesk-v22`.

### 2026-10-26: one post office photo per order; step through the pile
- User asked whether a post office photo went to every scanned order: it did (every shutter press went to all orders
  on the camera screen). Their wish: one post office photo for each scanned order. Now, with Post office selected,
  a photo goes only to the order(s) scanned since the previous post office photo (`scan.fresh`), ticked ✓ on screen;
  another photo without a new scan is a retake for the same order (`scan.lastPost`). Contents and packed photos
  still go to every order on screen (not asked to change).
- The To do list's "One photo for all N" became **Step through all N** (user's choice over removing it):
  `openScanner(keys, { steps: true })` makes one order current (▶ chip, "Post office photo for ... (1 of 4)"), each
  photo moves on to the next (`nextStep`), "All N done" at the end; × skips an order, scanning a label makes it
  the current one.
- Explained to the user: scanning picks the order by itself (Ship Desk's QR code always; a bought label's tracking
  barcode once Ship Desk knows the number, e.g. after dropping Pirate Ship's Shipments export; otherwise it asks
  once and remembers).
- Tests 166 -> 167 (scan A / photo / scan B / photo / retake counts per order; stepping: one photo each, skip,
  scan to jump). Found on the way: awaiting `openScanner` hangs in headless Edge (camera start never settles) and a
  static canvas `captureStream` sends no frames: tests start it like a tap and keep repainting. Phone cache
  `shipdesk-phone-v11`; no PC restart.

### 2026-10-26: phone "To do" list
- The phone page opens on a new **To do** view (filter `todo`, the old "Not shipped" and "All" stay): orders not
  shipped that are loaded on the PC, labelled in the last 14 days (`TODO_DAYS`) or have photos waiting on the phone,
  grouped by the photo they need next: Contents photo next / Packed photo next / To the post office. Counts saved +
  waiting photos; a packed photo skips the contents step; a post office photo takes the order off (the PC marks it
  shipped as before). Old labels never marked shipped are not listed.
- Each order has a camera button (picks it, sets the kind, opens the camera); "To the post office" has "One photo for
  all N" for the pile. Picked orders that aren't on the list show under "Picked" at the top (two scan tests needed
  that: a mailer just scanned is shipped, but must stay in sight). phone.js `nextPhoto` / `todoGroups` / `todoRows`.
- Camera buttons narrowed (icon above the word) after checking phone screenshots (light + dark); `docs/screens`
  phone shots retaken. Phone cache `shipdesk-phone-v9`; no restart needed (serve.py unchanged).
- Test 165 -> 166: contents -> packed -> post office on pasted orders of its own (the sample orders already have
  photos from earlier tests), one-tap camera, one photo for all, old labels left out, search, other views.
- Next: real-iPhone checks of the To do list and camera; a real packing-slip PDF (user); photo storage.

### 2026-10-26: backup moved from OneDrive to Dropbox
- Right after the OneDrive backup (late 2026-10-25) the user asked to move it to Dropbox. Dropbox runs on this PC
  (`C:\Users\RubenNoodle\Dropbox`, path read from `%LOCALAPPDATA%\Dropbox\info.json`).
- serve.py: the place is a setting (`backup.json` `to`: dropbox | onedrive; none = onedrive, for backups made before):
  `dropbox_base()` / `onedrive_base()` / `backup_folder(place)`; `POST /api/backup?to=...` (backs up right away when
  on). `set_backup` switches and backs up in one locked step (`backup_into`): the test saw the new place with no
  backup yet in between. History page: a Dropbox / OneDrive menu next to the switch (`#backup-to`,
  `setBackupPlace`); messages name the place. Cache `shipdesk-v21`.
- Test: the backup test now picks Dropbox from the menu; its async waits use `waitForServer` (the suite's `waitFor`
  treats a promise as done at once). 165 pass.
- Restarted at the user's OK; first Dropbox backup 2026-10-25 23:39: 218 files / 171 MB, compared file by file with
  the OneDrive copy (identical), then the OneDrive copy was deleted at the user's request (OneDrive's online recycle
  bin keeps it ~30 days).

### 2026-10-25: hourly backup of the Saved folder to OneDrive
- User asked "what's next"; suggested a backup of `Saved\` first (photos lived on D: only). Offered E:/G: (other
  drives) or OneDrive; **the user chose OneDrive** (told: buyers' names, addresses and photos go to their Microsoft
  account).
- serve.py: `onedrive_folder()` (`%OneDrive%\Ship Desk backup`), `copy_new_files` / `run_backup` (new or changed
  files only, by size + time; `.part` then rename), `backup_loop` thread (60 s after start, then hourly, port 5091
  only) while `Saved/backup.json` says on. Never deletes in the backup. Not copied: `Phone/pairing-code.txt` (the
  phone's key stays on the PC), `ship-desk.log*`, `*.tmp`/`*.part`. Refuses a backup folder inside `Saved` (or the
  reverse). `GET /api/backup`, `POST /api/backup?on=1|0|now=1|open=1` (PC page only).
- History page: "Back up the Saved folder to OneDrive every hour" box, last backup line, Back up now, Open the backup
  folder (app.js `loadBackup` / `setBackup` / `backupNow`). Cache `shipdesk-v20`.
- Tests 164 -> 165 (tools/test.py sends the backup to a temp folder, `GET /__backup` lists it); direct checks of the
  skip list, changed files, deleted files kept, the inside-Saved refusal. README "Backup to OneDrive", CLAUDE.md.
- Restarted Ship Desk at the user's OK (shutdown API + `launcher_command()`), switched the backup on: first run
  copied 218 files / 171 MB, pairing code not among them. Note: `tailscaled` also listens on port 5091 (tailnet
  addresses), so "is the port free" checks must look at 127.0.0.1 only.
- Next: real-iPhone checks and a real packing-slip PDF (user); phone "to do" list; photo storage (OneDrive is on
  C:, 43 GB free; ~5 MB/order).

### 2026-10-25: loaded orders survive a reload; tracking numbers from Pirate Ship's export
- **Batch kept across reloads** (the agreed next step): the loaded CSV / pasted text, ticks, filter and label order
  are kept in the browser (`shipdesk.batch`, app.js `keepBatch` / `restoreBatch` / `clearBatch`) and come back on
  start with a "Your orders are still here" note. Step 1 shows "N orders from <file>, loaded <time>" and a **Clear
  these orders** button (History and shipped marks stay). Forgotten after 14 days (`BATCH_DAYS`) or when a new file
  replaces them. Packing-slip pages are not kept (too big). So the import file can be made later without dropping
  the CSV again.
- **Pirate Ship tracking import**: new `app/js/pirate.js`. The user's first file was the Transactions export
  (payments only, no tracking); the Shipments export (Reports -> View All Shipments -> Export) is an .xlsx with
  Created Date, Recipient, Tracking Number, Status, ... and **no order # or ZIP**. So:
  - `readXlsx` reads .xlsx with the browser's own `DecompressionStream` (no library); a .csv export works too.
  - `matchShipments` matches by buyer name (accents/case/punctuation ignored, first+last fallback): the buyer's one
    order without tracking from the 21 days before the label (`MATCH_DAYS`); several -> listed, never guessed;
    labels already on an order, voided labels and labels older than every known order are summed up.
  - app.js `applyShipments`: works on the loaded orders (step 4 message) and on History alone (step 1 message:
    drop that day's CSV for the import file). Transactions or other spreadsheets get an explanation.
  - Dry run on the user's real export vs the History copy (throwaway browser, counts only): 22 labels -> 15
    already there (phone scans), 6 older than Ship Desk, 1 non-TCGplayer buyer, 0 wrong matches.
- Tests 158 -> 164: batch reload/clear/14 days (ui), .xlsx reading + matching rules (data), dropping the export
  with and without orders loaded (e2e); invented `app/samples/pirateship-shipments-sample.xlsx` made by
  `tools/make_pirate_sample.py`. One phone test assumed a reload empties the page (fixed). Passed twice. Cache
  `shipdesk-v19`; no restart needed (serve.py unchanged).
- Next: the user's real-iPhone checks and a real packing-slip PDF; backup of `Saved\` (needs a place chosen);
  photo storage; phone "to do" list.

### 2026-10-25: security audit and its fixes
- A full /security-audit (security-auditor subagent, report-only, nothing changed during it) of the week's new parts:
  report `D:\ClaudeProjects\Security_Agent_Audit\reports\2026-10-25-Shipping.md` (proofs in `reports\proofs\`).
  0 critical / high / medium, 3 low, 4 info. Checked and fine: other websites can't reach PC-only routes (62 raw
  attempts refused, DNS rebinding included), the phone side only gets its files + `/api/phone/*` (path tricks 404,
  `Saved/` never served), pairing code ~2^60 with `hmac.compare_digest`, fixed shutdown/autostart/shipdesk://
  commands, no innerHTML/eval anywhere, the public repo's history has no secrets or buyer data.
- Fixed at the user's request (same day):
  - **01 `__proto__` order key** (a forged link/post office note for it marked every order shipped): serve.py
    `valid_order_key()` on photo/link/rekey/order list; app.js `own()`/`safeKey()` in `takePhoneLinks`; phone.js
    `parseScan` refuses such keys.
  - **02 CSV formulas**: `toCsv(rows, { spreadsheetSafe })` puts `'` before `= + - @` cells; History CSV only
    (TCGplayer / Pirate Ship files stay exact).
  - **03 headers**: nosniff, no-referrer, X-Frame-Options SAMEORIGIN and a Content-Security-Policy (self only,
    'wasm-unsafe-eval' for the barcode reader, data:/blob: images; not on /tests/).
  - Info 07: README's opening now says what the phone receives.
  - Not changed (info): jsPDF 2.5.2 / pdf.js 3.11.174 advisories not reachable (pdf.js runs with isEvalSupported
    false); the Tailscale address in this log grants nothing; any local program can use the PC routes (as designed,
    one-account PC).
- Tests 155 -> 158 (headers + labels and a slip PDF read inside the page with no policy violations; `__proto__`
  refused and harmless; formula-safe History CSV); the live camera test now checks the WebAssembly reader really ran
  (`readers.used`). Passed twice. Caches `shipdesk-v17` / `shipdesk-phone-v8`. Ship Desk restarted at the user's OK;
  page and phone address serve the new headers. Fixes noted at the end of the audit report.
- Open questions from the audit for the user: who else is on the tailnet (a Tailscale rule could limit port 5091 to
  the iPhone); if the phone is lost, remove it from Tailscale and press New pairing code.

### 2026-10-25: first real TCGplayer upload; untracked rows need carrier USPS
- The user's first real import file (1 envelope order, Tracking `Shipped`, Carrier empty) came back from TCGplayer's
  Import Tracking page as "0 rows imported ... Carrier is unrecognized". TCGplayer's help article is 403 to fetchers,
  so the fix followed the error: untracked rows now get Carrier `USPS` (tracking.js `importFileCsv`). Re-uploaded
  with "Put them in again": "1 row successfully imported, 0 errors". So the import file is confirmed for tracked
  and untracked orders; only the slip item reader is still unchecked on real data.
- Explained the routine to the user: phone post office photo / mailer scan marks orders shipped on the PC; with the
  day's TCGplayer export loaded, one click makes one CSV with everything new; upload stays manual (user's choice).
- The History copy (`Saved\History\ship-desk-history.json` + Backups) appeared after the user's page load: working.
- Tests updated for the carrier (still 155, all pass). README, CLAUDE.md, CONTRACT.md updated. Cache `shipdesk-v16`.
- Next (suggested): /security-audit of the week's new endpoints; keep the loaded batch across page reloads (so
  the import file never needs the CSV dropped again); Pirate Ship export import; backups; photo storage.

### 2026-10-25: History copy on the PC, "sent to TCGplayer", proof packs
- User asked for improvement ideas, then "start wherever you think is best". Suggested (in order): History copy,
  remember what went to TCGplayer, proof pack, Pirate Ship export import, phone "to do" view, photo storage growth
  (~5 MB/order), backups of `Saved\`, first real TCGplayer upload check, real-iPhone checks, a security review. Did the
  first three; the rest stay open.
- **History copy:** `GET/POST /api/history-copy` -> `Saved/History/ship-desk-history.json` + `Backups/history-<date>.json`
  (30 days). The browser writes it 0.8 s after each change, but only once "linked" (`shipdesk.historyCopy`): a cleared
  browser (or another one) gets an offer in History (Restore = merge + rebuild step 4's shipped list; Keep = this
  browser's becomes the copy) and never overwrites the copy first. Clear history is followed by the copy (dated
  backups stay). The live copy is written when the user next loads the page (not there yet at the save).
- **Sent to TCGplayer:** making the import file marks each order `state.shipped[id].sent = { at, what }` and History
  `sentAt`; the next file leaves out orders sent with the same tracking / "Shipped" (an order that got tracking since
  goes in again); step 4 shows how many and a "Put them in again" box; "Sent to TCGplayer <date>" in step 4 and History.
  `withSent` keeps the note when other code rewrites a shipped entry. Import files made before 2026-10-25 weren't
  recorded, so their orders can appear once more.
- **Proof pack:** "Make proof pack (PDF)" in an order's photos window: letter PDF, page 1 = order, buyer, city/ZIP,
  value, label made, shipped, tracking + clickable tracking page, sent to TCGplayer, every photo small with its
  time; then one photo per page. `Saved\Proof packs`, `Proof pack <date time> - <buyer> - <order #>.pdf`, no street.
  Screenshot `docs/screens/proof-pack.png` (new phone-preview mode "proof").
- Phone status no longer says "Sending..." for a moment when nothing is waiting (it made a phone test flaky in a
  full run once).
- Tests 152 -> 155 (History copy offer/restore/keep/clear and refusals; import only what's new / changed / again;
  proof pack pages, text, link, images, file name), passed twice. Caches `shipdesk-v15` / `shipdesk-phone-v7`.
  Ship Desk restarted at the user's OK (off via the page's request, on via shipdesk://start).

### 2026-10-21: on/off switch, runs in the background, starts with Windows
- **On/off switch** (user: a button on the web app to turn Ship Desk on and off; asked which "this" meant, user chose
  Ship Desk itself): header `#power` shows on / off / turning off / starting, checks `GET /api/ping` every 10 s.
  Turn off asks first, then `POST /api/shutdown` (Ship Desk's own page only) stops the server. Turn on is the link
  `shipdesk://start`: serve.py registers it for this Windows user (HKCU\Software\Classes\shipdesk) on each start;
  the command is fixed (never takes the link's text) and starts Ship Desk with `--no-browser`. The page itself opens
  from sw.js's offline copy while Ship Desk is off.
- **In the background** (user): `Start Ship Desk.bat` starts `pythonw serve.py` and closes; with no console serve.py
  logs to `Saved/ship-desk.log` and shows start problems in a message box. New `Stop Ship Desk.bat` (curl to
  `/api/shutdown`). A second start sees Ship Desk already running and only opens the page.
- **Bug found in the live test, fixed:** two Ship Desks could listen on 5091 at once. Python's server asks for
  SO_REUSEADDR, which on Windows lets a second process bind the same port, so "already running" was never noticed
  and Turn off stopped only one. Now `Server.server_bind` uses SO_EXCLUSIVEADDRUSE (a second bind fails with 10048).
  The second copy came from an old visible window: cmd reads a running .bat from disk line by line, so after Ship
  Desk stopped it went on into the newly edited .bat and started a background copy.
- **Start with Windows** (user): HKCU Run value "Ship Desk" = the windowless command (`set_autostart`), shown in
  Task Manager > Startup apps; "Start with Windows" box in the header (`POST /api/autostart`). Switched on for the
  user; the exact command was run while Ship Desk was up and correctly said "already running".
- Live checks on the user's PC: start (window closes), second start, Stop Ship Desk, Turn on via shipdesk://start,
  Turn off the page's way, on again; phone address still answers. Restarts were done at the user's OK.
- Tests 150 -> 152 (switch: refused for other sites and the phone, asks first, off, Turn on link, back on; Start with
  Windows on/off survives a reload). tools/test.py stands in for stopping and the startup list. The e2e offline test
  now skips `scheme:` links. Caches `shipdesk-v14`.

### 2026-10-21: tracking barcodes read much better (zxing-wasm)
- User: QR codes scan great, but a mailer's tracking barcode took forever and needed the camera moved around.
- Cause found with a 96-picture benchmark (1440x1920 phone-like pictures of a USPS label: bar width 1.4-3 px,
  blur 0.6/1.2 px, 0/4 degree tilt, upright/sideways, on white / grey / kraft mailers, grain, uneven light):
  zxing-js decides black/white over a whole row, so a darker mailer beside the white label made it fail outright
  (it only read once the label filled the picture); it also looked at a picture shrunk to 1280 px and spent every
  other look on the sideways copy. Old look: 15/96, 51 ms.
- Tried: zxing-js on two full-sharpness strips squashed across the bars + patch-by-patch thresholds (HybridBinarizer
  rows): 24/96. zxing-wasm 3.1.6 (zxing-cpp as WebAssembly, MIT) on the whole picture: **50/96, 45 ms**, every code
  at once, turns sideways barcodes itself; on strips it did worse (25), and its options (no downscale, denoise,
  global binarizer) changed nothing. The misses are very soft, small barcodes.
- Now: phone.js `decodeFrame` uses zxing-wasm (`vendor/zxing-wasm-3.1.6/`, local .wasm via `locateFile`, picture up
  to 1920 px, QR + Code 128, up to 4 codes, the useful one wins); the JS strips + QR look is the fallback when
  WebAssembly can't start. serve.py serves `.wasm` as application/wasm and lets the phone load both files;
  phone-sw caches them (`shipdesk-phone-v6`).
- Tests 148 -> 150: `cameraPicture()` makes those mailer pictures; kraft/grey/white, tilted and sideways cases must
  read in one look, and the JS fallback must read too; through Tailscale the reader files load. Passed twice.
  Ship Desk restarted at the user's OK; checked the phone's address serves the reader files.
- Open: confirm on the real iPhone with real mailers.

### 2026-10-21: file names that say what's inside, camera asked for once
- **File names** (user: label names too generic, e.g. `labels-2026-10-20 (2).pdf` ... `(5)`): app.js `fileName()`
  names every saved file by date, time and buyers: `Labels 2026-10-21 14-05 - 3 orders - Robin Sample, Ash Example,
  Pat Doe.pdf` ("... and N more" past 3; one order: `Label <date time> - <buyer> - <order #>.pdf`), `Packing slips ...`,
  `TCGplayer import <date time> - 5 orders.csv`, `Pirate Ship ...`, `Ship Desk history ...`. serve.py `NAME_OK`
  now allows letters of any language, commas, apostrophes, `&`, `+` (max 150). The 5 old `labels-2026-10-20*.pdf`
  files keep their names (renaming them would mean reading each PDF; offered, not done).
- **Camera permission asked every time** (user): each opening of the camera screen called `getUserMedia`, which an
  iPhone home-screen app re-asks. phone.js now keeps the stream for 5 minutes after Done (`KEEP_CAMERA_MS`) and
  reuses it; it stops at once when the app goes to the background. The motion prompt was already once per launch.
  iOS may still ask once per app start (not in the page's control); Safari's Settings for Websites → Camera →
  Allow suggested to the user, not confirmed for home-screen apps.
- Tests stay 148 (file-name patterns updated; the live-camera test now checks a second open doesn't ask again),
  passed twice. Caches `shipdesk-v11` / `shipdesk-phone-v5`. Ship Desk restarted at the user's OK; the live server
  accepts a name like "José O'Hara".

### 2026-10-21: mailer entries, camera screen, post office = shipped, photo turning
- **Mailer not in the list** (user: a scanned USPS label wanted an existing entry; make the entry from name +
  tracking, order # later): the phone's question screen now starts with **Make a new entry** (buyer's name, typed
  or read with the iPhone keyboard's Scan Text; optional TCGplayer order #). Without an order # it is keyed
  `mailer:<tracking>` (history source "mailer"), listed in History as "Mailer scanned on the phone" with an
  **Add order #** box; typing it (`setOrderNumber`) re-keys the record to the order, puts it in step 4's shipped
  list and moves its photos (`POST /api/photos-rekey`; `Saved/Phone/rekeys.json` sends later uploads to the order).
  The server lists phone-made entries in the order list until the PC takes them, so the phone keeps them.
- **Several photos in a row** (user): the scanner became the camera screen: Contents / Packed / Post office switch
  on the picture, round shutter (`shoot`) for any number of photos for all orders on screen, thumbnails strip,
  Done. "Take photo" opens it with the ticked orders; "iPhone camera" still takes one native photo.
- **Sideways photos** (user: rotate photos taken landscape): all 20 photos the user sent were saved tall, i.e. the
  phone held sideways over the desk wasn't noticed. The camera screen reads `devicemotion` gravity (iPhone sign is
  the opposite of Android's), keeps the last turn while the phone lies flat, skips turning when the page itself
  is landscape, and has a tap-to-turn override. The PC photos window got turn left/right buttons that rewrite the
  saved JPEG (`POST /api/photo-rotate`), for photos already saved.
- **Post office photo = shipped** (user): each new post office photo leaves a "shipped" note in `links.json`
  (empty tracking); `takePhoneLinks` marks the order shipped only if it isn't already (tracking and date kept).
- Bug found by the tests: on Windows `os.replace` of photos.json failed while another request was reading it,
  so a photo move could look lost. `read_json` / `write_json` now retry for up to a second.
- Own mistake, recovered: a patch script opened `app/js/phone.js` for writing and then failed on an emoji escape,
  leaving the file empty. Rebuilt from the last commit and re-applied the session's changes in order; the full
  suite proved nothing was lost. Patch scripts now encode before opening the file and keep each file's CRLF/LF.
- Tests 144 -> 148 (mailer entry + order # later, camera shots with turn direction checked by a red corner mark,
  post office shipped vs already shipped, PC turn buttons), stable over 3 runs. Ship Desk restarted twice at the
  user's OK; caches `shipdesk-v10` / `shipdesk-phone-v4`.
- Open: tilt-sensor direction not yet confirmed on the real iPhone (flip `onMotion` if photos turn the wrong way).

### 2026-10-20: phone photos, label scanning, sideways label fix
- **Phone photos** (user: pick the order, attach contents / packed / post office photos from the phone, save them
  here, queue them when the server is down): new `app/phone.html` + `js/phone.js` + `css/phone.css` + `phone-sw.js`.
  Pick a photo kind, tick one or more orders, Take photo / Choose photos. Every photo goes into the phone's
  IndexedDB first (bytes as ArrayBuffer) and is deleted only after `POST /api/phone/photo` says saved; retries on
  load, online, visible, every 15 s. Photos re-encoded to JPEG, max 2560 px (strips location). Saved to
  `Saved\Photos\<order # buyer>\<Kind> <date time> <id>.jpg`, indexed in `photos.json`, same id saved once.
  History got a Photos column + photos window; the PC sends the phone its order list (name/city/ZIP, no street).
- **How the phone reaches the PC**: double NAT at home, so `tailscale serve --https=5091` (tailnet only, never
  Funnel), switched on/off from the PC's new "Phone photos" window (QR link + 12-character pairing code in
  `Saved\Phone\pairing-code.txt`, a secret). serve.py still listens on 127.0.0.1 only; anything through the proxy
  (X-Forwarded-For / Tailscale-User-* headers / non-local Host) gets only the phone files and `/api/phone/*` with the
  code. Checked once against the real Tailscale on a spare port, then switched off; port 5091 is not switched on yet.
- **Sideways label printed cut off** (user's photo: name, return address and order # missing on the left): the
  6x4 PDF page was 6 in wide and the 4 in thermal roll cut it. Now `thermal6x4` is an upright 4x6 page with the
  layout turned a quarter turn (render.js `sideways`, a PDF `cm` transform); new test checks page size, text
  direction and that nothing runs off.
- **Scanning** (user: QR codes on envelopes to scan with the phone, and scan bubble mailer labels into History
  with photos): render.js prints `SHIPDESK:<history key>` as a QR code on labels, envelopes and packing slips
  (design option "Order QR code", default on, not on Avery). The phone's **Scan labels** uses vendored
  `@zxing/library` 0.21.3 (MIT, QR + Code 128, loaded only when scanning): picks orders from Ship Desk's QR codes
  or a known tracking number; an unknown mailer tracking number (USPS `420`+ZIP prefix handled, UPS) asks which
  order, then is queued like a photo and sent to `POST /api/phone/link` (`Saved\Phone\links.json`). The PC page
  takes them (`GET /api/links`, `/api/links-done`) into History (shipped + tracking) and step 4's shipped list,
  so they go in the TCGplayer import file. zxing reads one code per look and doesn't turn 1D codes: phone.js
  covers a useless code (e.g. the shop-link QR) and looks again, and turns every other camera frame.
- Tests 130 -> 144 (new `phone` suite: Tailscale split, pairing window, photo upload, offline queue, wrong code,
  duplicates, History photos, QR read back from every rendered format incl. sideways, a drawn USPS barcode
  upright + sideways, the live scanner on a canvas `captureStream()` camera, an offline mailer link landing in
  History + the import file). Phone screenshots use real-time DevTools capture (virtual time ignores IndexedDB).
- Open: the user must restart Ship Desk, switch on phone access and add the page to the iPhone home screen;
  scanning not yet tried with the real iPhone camera or a real mailer label; iOS only uploads while the page is open.

### 2026-10-20: History tab + files saved into the Saved folder
- **History page** (user asked for a tab of every order labelled and shipped): "Ship orders / History" switch in the
  header (`#history` opens it). New `app/js/history.js`: a record per order when Download PDF runs (date, label
  format, times printed) and when it's marked shipped (date, tracking, carrier; orders shipped without printing
  here too). Filters (All / Labels made, not shipped / Shipped), search, Track on USPS/UPS/FedEx/DHL links,
  Shipped tick + tracking box per row (also updates step 4's shipped list for TCGplayer orders), Remove, Clear,
  Download history (CSV). Stored in localStorage `shipdesk.history`: name, city, state, ZIP only (no street);
  pasted orders keyed by name + ZIP (P-001 repeats); max 5,000 records.
- **Saved folder** (user asked to stop filling Downloads, other downloads unchanged): `serve.py` now saves the
  files the app makes into `Saved\Labels`, `Packing slips`, `TCGplayer import files`, `Pirate Ship`, `History`
  (`POST /api/save`, numbered copies, never overwrites) and opens them in Explorer (`/api/open-folder`). Only
  Ship Desk's own page may call them (Host + Origin + `X-Ship-Desk` header), names whitelisted to .pdf/.csv,
  size checked. "Where files go" choice under Download PDF (Saved folder default / My Downloads, remembered);
  falls back to a normal download when the server isn't running. Decided against changing the browser's
  download folder: it would move every other download too.
- `Saved/` added to `.gitignore` before anything was saved (the repo is public and those files hold buyer
  addresses); checked with `git check-ignore`. Tests save into a temp folder (`tools/test.py`), never `Saved/`.
- Tests 117 -> 130 (new `history` suite: records, filters, CSV, the History page, the Saved folder, the server
  refusing other origins / bad names). Live check: a file posted to the real server landed in
  `Saved\Labels` (then deleted); a cross-site request got 403. Screenshots `docs/screens/app-*-history*.png`.
  Service-worker cache now `shipdesk-v5`.
- User: restart Ship Desk (close the black window, run `Start Ship Desk.bat`) and reload the page to get these.

### 2026-10-20: first build (nodeterm team) + landscape thermal label
- Researched tcgspeedshipper.com: TCGplayer "Export Shipping" CSV columns (from its sample file), TCGplayer
  plan thresholds ($20 / $49.99 / $250), USPS stamped-letter prices from 2026-10-04 (0.82 + 0.29/oz, max 3.5 oz,
  +0.49 nonmachinable), import file = original export columns with `Tracking #` / `Carrier` filled, the word
  `Shipped` for orders sent without tracking. TCGplayer's own help pages are behind a Cloudflare check, so that
  keyword is from second-hand descriptions.
- Decided: our own name (Ship Desk), code, design and wording; nothing copied from the site. Left out accounts,
  plans/limits, billing, referrals, buying postage (only "coming soon" on the site) and Enterprise integrations;
  every paid feature is just on.
- Stack: static ES-module app in `app/`, vendored jsPDF 2.5.2, pdf.js 3.11.174, qrcode-generator 1.4.4 (offline,
  no CDN), Python stdlib `serve.py` on 127.0.0.1:5091. No Node on this PC, so tests run in headless Edge
  (`tools/test.py` serves the app, opens `app/tests/run.html`, the page POSTs results back).
- Built by 4 stations on the shared working tree (no worktrees, as asked), from `CONTRACT.md` + `specs/*.md`:
  Data (CSV/plan/tracking/paste, 39 tests), PDF (labels/slips/slip-PDF reader, 50), UI (page, profiles, offline
  service worker, `Start Ship Desk.bat`, 13), then QA (9 end-to-end tests, 16 screenshots in `docs/screens/`,
  `README.md`, `docs/TEST_REPORT.md`, small fixes: phone scroll box, 2-decimal weights, "envelope OK" wording).
  Details in `WORKFLOW.md`.
- User asked for a landscape label: added format `thermal6x4` ("Thermal label 6 x 4 in, landscape") in
  `app/js/render.js` (same layout code, wide box; slips stay upright 4x6), tests updated, service-worker cache
  bumped to `shipdesk-v3`, README row, screenshot `docs/screens/pdf-thermal6x4.png`.
- Open: check on the first real batch that TCGplayer's Import Shipping Info accepts `Shipped`, that the
  packing-slip reader finds the cards on a real TCGplayer slip PDF, and real-printer alignment (thermal margins,
  Avery). Ideas: sideways letter-paper labels; bigger address on the full-sheet label.
