# Ship Desk: test report

Last full run: **2026-12-03, 256 passed, 0 failed** (`python tools/test.py`, headless Edge, about 50 seconds).
The first report (2026-10-20, 113 tests, written by the QA station of the first build) is in git history.

## How to run

- `python tools/test.py` runs everything; `python tools/test.py data render` runs chosen suites;
  `python tools/test.py server` runs only the checks that need no browser.
- Each result line is reported as it happens. One test may take 60 seconds; a page that stops reporting prints how
  far it got.
- Tests write to throwaway folders and stand in for Tailscale, GitHub, the Windows startup list and this PC's
  browsers: the real Saved folder, the registry and the network are never touched.
- `python tools/test_installer.py <exe> [--upgrade-from <older exe>]` and `python tools/test_portable.py <zip>`
  check a built installer and the no-install zip (silent install to a temp folder, run on another port, stop,
  uninstall). `tools/build_installer.py --if-changed --test` runs all of it before recording a build.

## What each suite covers

| Suite | Tests | What it checks |
|---|---|---|
| harness | 2 | the runner itself |
| data | 50 | reading TCGplayer files, the shipping plan and stamps, tracking numbers and the import file, pasted addresses, Pirate Ship's export, TCGplayer's order list, the USPS barcode (IMb) |
| render | 80 | every print format (13), text that must fit its box, packing slips, order QR codes, envelope labels with the barcode |
| ui | 16 | the page: settings that stay, filters, the kept batch, the offline cache |
| history | 31 | History records and the page, the two-week view, saving into the Saved folder, the slip list, the History copy, backup, update notice, health check, browser choice, envelope tracking from saved slips |
| e2e | 18 | whole runs: file in, PDF out and read back, tracking in, import file out |
| phone | 36 | the phone page and its server side: pairing, the offline queue, scanning (QR and tracking barcodes on made-up camera pictures), the post office flow, undo, photos on the PC, proof pack |
| server | 24 | signature check for the Tailscale download, uploads that are cut off, damaged list files, the Archive folders, the offline-cache version |

## Not covered by tests

- A real iPhone's camera, tilt sensor and storage, and Tailscale itself (stand-ins only). Tried by hand on the real
  phone; the log in `PROGRESS.md` says what was confirmed and when.
- The Windows startup entry and the `shipdesk://` link (the tests stand in for the registry; the installer test
  checks they are left alone).
- Clicking through the installer's pages by hand (the test installs silently).
- What TCGplayer accepts: confirmed on real uploads (see `PROGRESS.md`), not something a test can ask.
