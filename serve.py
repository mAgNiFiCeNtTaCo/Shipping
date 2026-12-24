"""Serve the Ship Desk app on this PC only (127.0.0.1) and open it in the browser.

    python serve.py              # http://127.0.0.1:5091/
    python serve.py --port 5092 --no-browser
    python serve.py --stop       # turn off this copy of Ship Desk if it's the one running (installer, Start menu)

Installed with the Windows installer (installer/ShipDesk.iss), Ship Desk runs on its own copy of Python and keeps
its files in the folder chosen during setup (install.json next to this file: {"dataDir": ...}); without
install.json they go to the Saved folder next to this file.

The app runs entirely in the browser. This server hands out the files in app/ and saves the files the app
makes (label PDFs, packing slips, import/Pirate Ship/history CSVs) into the Saved folder next to this file,
so they don't fill up the browser's Downloads folder:

    POST /api/save?kind=<labels|slips|import|pirate|history>&name=<file name>[&open=1]   body = the file
         (open=1: a PDF opens in the PC's PDF program once saved)
    POST /api/open-folder?kind=<kind, photos or empty>[&order=<order key>]     opens it in Explorer
    POST /api/open-file?kind=<kind>&name=<a saved .pdf>                        opens it (also from Archive)

Labels and packing slips older than 14 days move into an Archive folder inside their folder (archive_old).

These only answer Ship Desk's own page (Host + Origin must be this server, plus an X-Ship-Desk header that
a form on another website can't send), so other websites can't write files here.

Phone photos. The server still listens on 127.0.0.1 only; the phone reaches it through Tailscale
(`tailscale serve --https=<port>` = https://<pc>.<tailnet>.ts.net:<port>, only the user's own Tailscale
devices). Anything that arrives through that proxy (Tailscale adds X-Forwarded-For and Tailscale-User-*
headers and keeps the ts.net Host) is "from the phone": it gets only the phone page and the phone API, and
the phone API also needs the pairing code (X-Ship-Desk-Key) that the PC page shows as a QR code.

    PC page:  GET  /api/ping                  "Ship Desk is on" (+ the shipdesk://start link once registered)
              POST /api/shutdown              the page's Turn off (shipdesk://start turns it on again)
              POST /api/autostart?on=1|0      start with Windows (this user's startup list) or not
              POST /api/photos-archive?months=N   move the photo folders of orders with no photo in N months into
                                              Photos/Archive (they stay listed and open as before)
              GET  /api/health                free disk space, photos, notes waiting from the phone, backup, History copy
              GET/POST /api/open-mode         which browser opens Ship Desk and whether in its own window
                                              (POST browser=<id>|default, window=1|0, now=1 = open it that way)
              GET  /api/history-backups       the History backups in Saved/History/Backups (name, when, how many orders,
                                              shipped, with tracking); /api/history-backup?name= = one of them
              GET/POST /api/history-copy      the History list's copy in Saved/History (+ a dated copy per day)
              GET  /api/backup                backup of Saved to Dropbox or OneDrive: on/off, where, last run
              POST /api/backup?on=1|0&to=dropbox|onedrive | ?now=1 | ?open=1   switch it / pick the place (backs up
                                              right away when on), back up now, open the folder
              GET  /api/phone-link            QR link, code, Tailscale state
              POST /api/phone-access?on=1|0   switch the Tailscale address on/off (a tailnet without Serve/HTTPS gives
                                              Tailscale's enable link)
              POST /api/tailscale-install     download Tailscale's signed installer and start it (setup for new PCs)
              POST /api/tailscale-login       sign in / connect Tailscale (gives the sign-in link)
              GET  /api/slip-files            the TCGplayer slip PDFs in Saved/Packing slips, newest first
                                              (all=1: the archived ones too)
              GET  /api/slip-file?name=       one of them (the page reads it like a dropped PDF)
              GET  /api/update                this version, the newest release, whether to check (Saved/update.json)
              POST /api/update?now=1 | ?on=1|0   check GitHub now (once a day from the page), or switch checking
              POST /api/phone-key             make a new pairing code (old phones must scan again)
              POST /api/phone-orders          the order list the phone picks from (name, city, ZIP; no street)
              GET  /api/photos                photos per order;  GET /api/photo?id=&order=  one photo
              GET  /api/links                 tracking numbers the phone scanned that the PC hasn't taken yet
              POST /api/links-done            {"ids": [...]}: the PC put them in History
              POST /api/photo-rotate?id=&order=   body = the photo turned (a JPEG): replaces the saved file
              POST /api/photos-rekey          {"from", "to", "name"}: a mailer entry got its TCGplayer order #;
                                              its photos move to the order (later uploads under the old key too)
    Phone:    GET  /api/phone/orders          the order list + photo counts
              POST /api/phone/photo?order=&name=&kind=&id=&taken=   body = the picture
              POST /api/phone/photo-delete?id=   take a photo back (the camera screen's "Undo last photo"): only one
                                              received in the last UNDO_MINUTES; the file moves to the Photos folder's
                                              "Taken back on the phone", and its "shipped" note goes when the PC hasn't used it yet
              POST /api/phone/link            {id, order, name, tracking, carrier, taken}: a mailer label's
                                              tracking number scanned and given to an order (or to a
                                              new entry "mailer:<tracking>" with the buyer's name)
A post office photo also leaves a "shipped" note for the PC page (in links.json, without a tracking number):
the order is marked shipped if it isn't already.
Photos are saved in Saved/Photos/<order # and buyer>/<Contents|Packed|Post office> <date time> <id>.jpg,
listed in Saved/Photos/photos.json. A photo sent twice (lost reply, retried) is saved once. Scanned tracking
numbers wait in Saved/Phone/links.json until the PC page takes them (same: one id, kept once).
"""
import argparse
import functools
import hashlib
import hmac
import http.server
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
import datetime

APP_VERSION = "1.1.25"
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "app")


def data_root():
    """Where the files Ship Desk makes go: install.json's "dataDir" (set by the installer), else Saved next to this file."""
    try:
        with open(os.path.join(HERE, "install.json"), encoding="utf-8-sig") as f:
            d = json.load(f)
        path = d.get("dataDir") if isinstance(d, dict) else None
        if isinstance(path, str) and path.strip():
            return os.path.abspath(os.path.expandvars(path.strip()))
    except (OSError, ValueError):
        pass
    return os.path.join(HERE, "Saved")


SAVE_ROOT = data_root()
DEFAULT_PORT = 5091
MAX_BYTES = 100 * 1024 * 1024
MAX_PHOTO_BYTES = 30 * 1024 * 1024
MAX_ORDERS_BYTES = 5 * 1024 * 1024

# kind -> subfolder of Saved
FOLDERS = {
    "labels": "Labels",
    "slips": "Packing slips",
    "import": "TCGplayer import files",
    "pirate": "Pirate Ship",
    "history": "History",
    "proof": "Proof packs",
    "photos": "Photos",
}
NAME_OK = re.compile(r"^[\w ,.'&()+-]{1,150}\.(pdf|csv)$")  # \w: letters of any language, digits, _
# Labels and packing slips older than ARCHIVE_DAYS move into an "Archive" folder inside their own folder, so the
# folder (and the file picker when adding a slip) shows only the last two weeks. In Archive, one folder per two-week
# period named by its dates ("2026-11-09 to 2026-11-22"; the user's wish 2026-11-26). Periods start on a Monday,
# counted from ARCHIVE_EPOCH, so every file of the same two weeks lands in the same folder.
ARCHIVE_KINDS = ("labels", "slips")
ARCHIVE_FOLDER = "Archive"
ARCHIVE_DAYS = 14
ARCHIVE_EPOCH = datetime.date(2024, 1, 1)  # a Monday

# Photo kinds -> the word that starts the file name.
PHOTO_KINDS = {"contents": "Contents", "packed": "Packed", "postoffice": "Post office"}
PHOTO_ID_OK = re.compile(r"^[A-Za-z0-9-]{6,40}$")
UNDO_MINUTES = 120  # how long after it arrived the phone may take a photo back
TAKEN_OK = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$")
ORDER_FIELDS = ("key", "id", "source", "name", "city", "state", "zip", "labelled", "format", "shipped", "inBatch", "tracking",
                "needsTracking")  # needsTracking: the order needs a tracked label (the phone asks for its barcode)
ORDER_FLAGS = ("inBatch", "needsTracking")
TRACKING_OK = re.compile(r"^[0-9A-Z]{8,40}$")
CARRIERS = {"", "USPS", "UPS", "FedEx", "DHL"}
MAX_LINK_BYTES = 4096
MAX_HISTORY_BYTES = 20 * 1024 * 1024
HISTORY_COPY = "ship-desk-history.json"
HISTORY_BACKUP_DAYS = 30
HISTORY_LOSS = 5           # this many orders losing shipped/tracking in one save = keep the copy from before, named
HISTORY_BACKUP_OK = re.compile(r"^history-[A-Za-z0-9 .-]{1,120}\.json$")

# The only files a phone (anything through the Tailscale proxy) may load.
PHONE_FILES = {"/phone.html", "/css/phone.css", "/js/phone.js", "/phone-sw.js", "/icon.svg", "/apple-touch-icon.png",
               "/vendor/zxing-library-0.21.3.min.js", "/vendor/zxing-wasm-3.1.6/reader.js",
               "/vendor/zxing-wasm-3.1.6/zxing_reader.wasm"}
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0/O, 1/I

TYPES = {
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".csv": "text/csv",
    ".wasm": "application/wasm",
}

lock = threading.Lock()  # photos.json, orders.json, links.json and the pairing code

# The pages' content policy: everything from Ship Desk itself; pictures may also be data:/blob: (logos, photos,
# thumbnails); WebAssembly for the barcode reader; inline style attributes allowed (no inline scripts anywhere).
CSP = ("default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; "
       "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'")


def unique_path(folder, name):
    """folder/name, or folder/'name (2).ext' etc. when that file already exists."""
    stem, ext = os.path.splitext(name)
    path, n = os.path.join(folder, name), 2
    while os.path.exists(path):
        path = os.path.join(folder, f"{stem} ({n}){ext}")
        n += 1
    return path


def archive_period(when):
    """The two-week Archive folder name for a file modified at `when` (seconds): "2026-11-09 to 2026-11-22"."""
    day = datetime.date.fromtimestamp(when)
    start = ARCHIVE_EPOCH + datetime.timedelta(days=(day - ARCHIVE_EPOCH).days // 14 * 14)
    return f"{start:%Y-%m-%d} to {start + datetime.timedelta(days=13):%Y-%m-%d}"


def archive_old(save_root, now=None, days=ARCHIVE_DAYS):
    """Move files older than `days` (by their modified time) from Labels and Packing slips into
    <folder>\\Archive\\<two-week period>. Files left loose in Archive (before the periods, 2026-11-26) are sorted in
    too. A file that can't be moved (open in a PDF reader) stays for next time. Returns how many were moved."""
    cutoff = (now if now is not None else time.time()) - days * 86400
    moved = 0
    for kind in ARCHIVE_KINDS:
        folder = os.path.join(save_root, FOLDERS[kind])
        archive = os.path.join(folder, ARCHIVE_FOLDER)
        for where, old_only in ((folder, True), (archive, False)):
            try:
                entries = list(os.scandir(where))
            except OSError:
                continue
            for e in entries:
                try:
                    if not e.is_file() or e.name.startswith(".") or e.name.lower() == "desktop.ini" or e.name.endswith(".tmp"):
                        continue
                    when = e.stat().st_mtime
                    if old_only and when >= cutoff:
                        continue
                    dest = os.path.join(archive, archive_period(when))
                    os.makedirs(dest, exist_ok=True)
                    os.replace(e.path, unique_path(dest, e.name))
                    moved += 1
                except OSError:
                    pass
    return moved


# "+ Add TCGplayer packing slips" lists the PDFs in the Packing slips folder on the page itself, so it always starts
# there whatever folder the Windows file box was in last (the user's wish 2026-11-27). Only the folder itself: older
# slips are in Archive. Ship Desk's own slip PDFs ("Packing slip(s) <date> ...", app.js fileName) aren't TCGplayer's.
OWN_SLIP = re.compile(r"^Packing slips? \d{4}-\d{2}-\d{2} ", re.I)
SLIP_NAME_OK = re.compile(r"^[^\\/:*?\"<>|\x00-\x1f]{1,200}\.pdf$", re.I)
SLIP_LIST_MAX = 60


SLIP_ALL_MAX = 400


def slip_files(save_root, archived=False):
    """The TCGplayer slip PDFs in the Packing slips folder, newest first: [{name, size, modified (ms)}].
    archived = the ones moved into Archive too (for looking up an older order's envelope barcode), up to SLIP_ALL_MAX."""
    folder = os.path.join(save_root, FOLDERS["slips"])
    files = []
    try:
        entries = list(os.scandir(folder))
    except OSError:
        return folder, files
    if archived:
        for base, _dirs, names in os.walk(os.path.join(folder, ARCHIVE_FOLDER)):
            try:
                entries += [e for e in os.scandir(base) if e.is_file()]
            except OSError:
                pass
    for e in entries:
        try:
            if not e.is_file() or not SLIP_NAME_OK.match(e.name) or e.name.startswith(".") or OWN_SLIP.match(e.name):
                continue
            st = e.stat()
            files.append({"name": e.name, "size": st.st_size, "modified": round(st.st_mtime * 1000)})
        except OSError:
            pass
    files.sort(key=lambda f: f["modified"], reverse=True)
    return folder, files[:SLIP_ALL_MAX if archived else SLIP_LIST_MAX]


def find_saved(folder, name):
    """folder/name, else the same name in one of its Archive period folders (or loose in Archive). None if not there."""
    path = os.path.join(folder, name)
    if os.path.isfile(path):
        return path
    archive = os.path.join(folder, ARCHIVE_FOLDER)
    try:
        subs = sorted((e.path for e in os.scandir(archive) if e.is_dir()), reverse=True)
    except OSError:
        return None
    return next((p for p in (os.path.join(d, name) for d in [archive, *subs]) if os.path.isfile(p)), None)


# On Windows a file can't be replaced while another request is reading it (and a read can meet the replace):
# both wait a moment and try again instead of failing.
RETRIES = 40


def read_json(path, default):
    for _ in range(RETRIES):
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except PermissionError:
            time.sleep(0.025)
        except ValueError:
            # Damaged (a power cut mid-write): keep what's there as <name>.bad before anything writes a new file
            # over it, so the photo list or the phone's tracking numbers can still be rescued by hand.
            try:
                if os.path.getsize(path) > 0:
                    shutil.copy2(path, path + ".bad")
                    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {os.path.basename(path)} couldn't be read; kept a copy as {os.path.basename(path)}.bad")
            except OSError:
                pass
            return default
        except OSError:
            return default
    return default


def write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.flush()
        os.fsync(f.fileno())  # on the disk before it replaces the old file: a power cut leaves one whole file
    for i in range(RETRIES):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if i == RETRIES - 1:
                raise
            time.sleep(0.025)


# ---------- backup of the Saved folder ----------
# What's new or changed in Saved is copied to "<Dropbox or OneDrive>\Ship Desk backup" (the user chose OneDrive,
# then Dropbox, 2026-10-25): a minute after Ship Desk starts and then every hour, while switched on
# (Saved/backup.json: on, to). Nothing is ever deleted from the backup, so a file removed by mistake is still there.
# Not copied: the phone's pairing code (its key stays on this PC), the log and half-written files.
BACKUP_NAME = "Ship Desk backup"
BACKUP_SETTINGS = "backup.json"
BACKUP_EVERY = 3600
BACKUP_PLACES = {"dropbox": "Dropbox", "onedrive": "OneDrive"}
BACKUP_SKIP = {os.path.normcase(os.path.join("Phone", "pairing-code.txt")), BACKUP_SETTINGS}
backup_lock = threading.Lock()


def dropbox_base():
    """This PC's Dropbox folder (from Dropbox's own info.json), or ""."""
    for var in ("LOCALAPPDATA", "APPDATA"):
        info = read_json(os.path.join(os.environ.get(var, ""), "Dropbox", "info.json"), {})
        for kind in ("personal", "business"):
            path = info.get(kind, {}).get("path", "") if isinstance(info, dict) and isinstance(info.get(kind), dict) else ""
            if path and os.path.isdir(path):
                return path
    return ""


def onedrive_base():
    for var in ("OneDrive", "OneDriveConsumer"):
        path = os.environ.get(var, "")
        if path and os.path.isdir(path):
            return path
    return ""


def backup_folder(place):
    """Where the backup goes for "dropbox" / "onedrive": "<that folder>\\Ship Desk backup", or "" when it isn't set up."""
    base = {"dropbox": dropbox_base, "onedrive": onedrive_base}.get(place, lambda: "")()
    return os.path.join(base, BACKUP_NAME) if base else ""


def backup_skipped(rel, photos=True):
    name = os.path.basename(rel)
    if os.path.normcase(rel) in BACKUP_SKIP or name.startswith("ship-desk.log") or name.endswith((".tmp", ".part")):
        return True
    parts = os.path.normcase(rel).split(os.sep)
    if parts[0] == os.path.normcase(FOLDERS["photos"]) and len(parts) > 1:
        # Archived photos were backed up where they were before (the backup never deletes): not a second time.
        # photos = False: the backup leaves the pictures out (the list of them still goes).
        if parts[1] == os.path.normcase(ARCHIVE_FOLDER):
            return True
        if not photos and name != "photos.json":
            return True
    return False


def copy_new_files(src, dest, photos=True):
    """Copy the files under src that dest doesn't have yet or has an older copy of. -> (copied, files, failed)"""
    copied = files = failed = 0
    for folder, _dirs, names in os.walk(src):
        for name in names:
            path = os.path.join(folder, name)
            rel = os.path.relpath(path, src)
            if backup_skipped(rel, photos):
                continue
            files += 1
            target = os.path.join(dest, rel)
            try:
                st = os.stat(path)
                if os.path.exists(target):
                    old = os.stat(target)
                    if old.st_size == st.st_size and old.st_mtime >= st.st_mtime - 2:
                        continue
                os.makedirs(os.path.dirname(target), exist_ok=True)
                shutil.copy2(path, target + ".part")
                os.replace(target + ".part", target)
                copied += 1
            except OSError:
                failed += 1
    return copied, files, failed


def backup_status(save_root, folder_for=backup_folder):
    s = read_json(os.path.join(save_root, BACKUP_SETTINGS), {})
    s = s if isinstance(s, dict) else {}
    to = s.get("to") if s.get("to") in BACKUP_PLACES else "onedrive"  # backups made before Dropbox went to OneDrive
    dest = folder_for(to)
    return {"on": bool(s.get("on")), "to": to, "name": BACKUP_PLACES[to], "available": bool(dest), "folder": dest,
            "photos": s.get("photos") is not False,  # the pictures go in the backup unless switched off
            "places": {p: bool(folder_for(p)) for p in BACKUP_PLACES}, "at": str(s.get("at", "")),
            "copied": int(s.get("copied") or 0), "files": int(s.get("files") or 0), "error": str(s.get("error", ""))}


def save_backup_status(save_root, status):
    os.makedirs(save_root, exist_ok=True)
    write_json(os.path.join(save_root, BACKUP_SETTINGS), {k: status[k] for k in ("on", "to", "photos", "at", "copied", "files", "error")})


def backup_into(save_root, st):
    """Copy what's new into st["folder"] and save the result (the caller holds backup_lock). Returns st."""
    dest = st["folder"]
    here, there = os.path.normcase(os.path.abspath(save_root)), os.path.normcase(os.path.abspath(dest or "."))
    if not dest:
        st["error"] = f"{st['name']} isn't set up on this PC."
    elif there == here or there.startswith(here + os.sep) or here.startswith(there + os.sep):
        st["error"] = "The backup folder can't be inside the Saved folder (or the other way round)."
    else:
        copied, files, failed = copy_new_files(save_root, dest, st.get("photos", True))
        st.update(at=time.strftime("%Y-%m-%d %H:%M"), copied=copied, files=files,
                  error=f"{failed} file{'s' if failed != 1 else ''} couldn't be copied (in use?): tried again next time." if failed else "")
    save_backup_status(save_root, st)
    return st


def run_backup(save_root, folder_for=backup_folder):
    """Back up now (whether switched on or not). Returns the new status."""
    with backup_lock:
        return backup_into(save_root, backup_status(save_root, folder_for))


def set_backup(save_root, on=None, to=None, folder_for=backup_folder, photos=None):
    """Switch the hourly backup on/off and/or pick where it goes; backs up right away when it ends up on (in one
    step, so nobody sees the new place with no backup yet)."""
    with backup_lock:
        st = backup_status(save_root, folder_for)
        if to in BACKUP_PLACES and to != st["to"]:
            dest = folder_for(to)
            st.update(to=to, name=BACKUP_PLACES[to], folder=dest, available=bool(dest), at="", copied=0, files=0, error="")
        if on is not None:
            st["on"] = bool(on)
        if photos is not None:
            st["photos"] = bool(photos)
        if st["on"]:
            return backup_into(save_root, st)
        save_backup_status(save_root, st)
        return st


def backup_loop(save_root, first=60, every=BACKUP_EVERY):
    """Ship Desk's own timer: back up while switched on (checked each time, so the page's switch counts at once)."""
    time.sleep(first)
    while True:
        try:
            moved = archive_old(save_root)
            if moved:
                print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} Moved {moved} labels / packing slips older than "
                      f"{ARCHIVE_DAYS} days into their Archive folders")
        except Exception as e:  # noqa: BLE001
            print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} Archiving failed: {e}")
        try:
            if backup_status(save_root)["on"]:
                st = run_backup(save_root)
                print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} Backup to {st['name']}: {st['copied']} new or changed of "
                      f"{st['files']} files{' - ' + st['error'] if st['error'] else ''}")
        except Exception as e:  # noqa: BLE001 - the timer must keep going
            print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} Backup failed: {e}")
        time.sleep(every)


# ---------- health: is everything Ship Desk relies on in good shape? ----------
LOW_DISK_GB = 3            # warn when a drive Ship Desk writes to has less than this free
phone_seen = {"at": "", "photos": 0, "day": ""}  # the phone's last contact and the photos it sent today (since this start)


def note_phone(photo=False):
    day = time.strftime("%Y-%m-%d")
    if phone_seen["day"] != day:
        phone_seen.update(day=day, photos=0)
    phone_seen["at"] = time.strftime("%Y-%m-%d %H:%M")
    if photo:
        phone_seen["photos"] += 1


def free_gb(path):
    """Free space on the drive that holds path, in GB (None when it can't be told)."""
    try:
        p = path
        while p and not os.path.exists(p):
            p = os.path.dirname(p)
        return round(shutil.disk_usage(p or path).free / 1e9, 1)
    except OSError:
        return None


def health(save_root, folder_for=backup_folder):
    """What the History page's "Check Ship Desk" shows: {checks: [{id, ok, text}], ...numbers}. Nothing is changed."""
    checks = []
    add = lambda cid, ok, text: checks.append({"id": cid, "ok": bool(ok), "text": text})  # noqa: E731
    free = free_gb(save_root)
    add("disk", free is None or free >= LOW_DISK_GB,
        f"{free} GB free on the drive with your Saved folder." if free is not None else "Couldn't read the free space of the Saved folder's drive.")
    # Photos: the files on disk against the list.
    photo_root = os.path.join(save_root, FOLDERS["photos"])
    data = read_json(os.path.join(photo_root, "photos.json"), {})
    listed = [p for p in (data.get("photos") if isinstance(data, dict) else None) or [] if isinstance(p, dict)]
    lost = [p for p in listed if not os.path.isfile(os.path.join(photo_root, str(p.get("file", ""))))]
    month_ago = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() - 30 * 86400))
    gone = len(lost)
    fresh = sum(1 for p in lost if str(p.get("received", "")) >= month_ago)  # only a recent loss is a worry
    count = size = 0
    for base, _dirs, names in os.walk(photo_root):
        for n in names:
            if os.path.splitext(n)[1].lower() in (".jpg", ".jpeg", ".png", ".webp", ".heic"):
                count += 1
                try:
                    size += os.path.getsize(os.path.join(base, n))
                except OSError:
                    pass
    add("photos", fresh == 0, f"{count} photos, {round(size / 1e6)} MB." + (f" {gone} listed photo{'s are' if gone != 1 else ' is'} no longer in the Photos folder"
        f" ({fresh} from the last 30 days; moved or deleted by hand?)." if gone else ""))
    bad = [n for n in ("photos.json.bad", os.path.join("..", "Phone", "links.json.bad")) if os.path.isfile(os.path.join(photo_root, n))]
    if bad:
        add("damaged", False, "A list file was damaged and started again; the old one is kept next to it as \".bad\" (Photos\\photos.json.bad or Phone\\links.json.bad).")
    # Notes from the phone the PC page hasn't taken yet.
    links = read_json(os.path.join(save_root, "Phone", "links.json"), {})
    waiting = sum(1 for ln in (links.get("links") if isinstance(links, dict) else None) or [] if isinstance(ln, dict) and not ln.get("applied"))
    add("links", True, f"{waiting} tracking number{'s' if waiting != 1 else ''} or shipped note{'s' if waiting != 1 else ''} from the phone waiting for this page." if waiting
        else "Nothing from the phone is waiting.")
    add("phone", True, f"Phone last heard from {phone_seen['at']}" + (f" ({phone_seen['photos']} photo{'s' if phone_seen['photos'] != 1 else ''} today)." if phone_seen["photos"] else ".")
        if phone_seen["at"] else "The phone hasn't been in touch since Ship Desk last started.")
    st = backup_status(save_root, folder_for)
    if st["on"]:
        bfree = free_gb(st["folder"]) if st["folder"] else None
        ok = bool(st["folder"]) and not st["error"] and (bfree is None or bfree >= LOW_DISK_GB)
        add("backup", ok, f"Backup to {st['name']}: last {st['at'] or 'not yet'}, {st['files']} files."
            + (f" {st['error']}" if st["error"] else "") + (f" {bfree} GB free on that drive." if bfree is not None else "")
            + ("" if st["folder"] else f" {st['name']} isn't set up on this PC."))
    else:
        add("backup", True, "The hourly backup is switched off (History page).")
    hist = read_json(os.path.join(save_root, "History", HISTORY_COPY), {})
    n = len(hist.get("history") or {}) if isinstance(hist, dict) else 0
    add("history", True, f"History copy on this PC: {n} orders, saved {hist.get('savedAt') or 'never'}." if isinstance(hist, dict) and hist else "No History copy on this PC yet.")
    return {"ok": all(c["ok"] for c in checks), "checks": checks, "version": APP_VERSION, "freeGb": free, "photos": count, "photoMb": round(size / 1e6)}


# What an order key may look like (the PC page's history keys): a TCGplayer order number, "paste:<name>|<ZIP>" or
# "mailer:<tracking>". Anything else (e.g. "__proto__", which the page's lists would treat as every order at once)
# is refused. (Security audit 2026-10-25, SHIP-20261025-01.)
ORDER_ID_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
BAD_KEYS = {"__proto__", "constructor", "prototype"}


def valid_order_key(key):
    if not key or len(key) > 200 or key in BAD_KEYS or re.search(r"[\x00-\x1f\x7f]", key):
        return False
    if key.startswith("paste:"):
        return "|" in key
    if key.startswith("mailer:"):
        return bool(TRACKING_OK.match(key[7:]))
    return bool(ORDER_ID_OK.match(key))


def clean_code(code):
    return re.sub(r"[^A-Z0-9]", "", str(code or "").upper())


def image_ext(data):
    """File extension for a JPEG/PNG/WebP/HEIC picture, or None."""
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return ".png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc"):
        return ".heic"
    return None


def order_folder(key, name):
    """Folder name for an order's photos: "<order #> <buyer>", "<buyer> <ZIP>" for pasted addresses, or
    "<buyer> <tracking #>" for a mailer that has no order # yet."""
    if key.startswith("mailer:"):
        base = f"{name or 'Mailer'} {key[7:]}"
    elif key.startswith("paste:"):
        who, _, zip_code = key[6:].partition("|")
        base = f"{name or who} {zip_code}"
    else:
        base = f"{key} {name}"
    s = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", base)
    s = re.sub(r"\s+", " ", s).strip(" .")[:80].strip(" .")
    return s or "Unknown order"


def find_tailscale():
    exe = shutil.which("tailscale")
    if exe:
        return exe
    for p in (r"C:\Program Files\Tailscale\tailscale.exe", r"C:\Program Files (x86)\Tailscale\tailscale.exe"):
        if os.path.exists(p):
            return p
    return None


def run_tailscale(*args, timeout=15):
    exe = find_tailscale()
    if not exe:
        return None
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        return subprocess.run([exe, *args], capture_output=True, text=True, timeout=timeout, creationflags=flags)
    except (OSError, subprocess.SubprocessError):
        return None


TS_LINK = re.compile(r"https://login\.tailscale\.com/\S+")


def tailscale_with_link(args, wait=15, keep=False):
    """Run tailscale until it finishes or prints one of its login.tailscale.com links (sign in, enable Serve).
    Returns (exit code or None, output, link). With keep, a command still waiting after its link carries on (a sign-in
    finishes by itself once the person signs in); otherwise it is stopped."""
    exe = find_tailscale()
    if not exe:
        return None, "Tailscale isn't installed on this PC.", ""
    try:
        p = subprocess.Popen([exe, *args], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except OSError as e:
        return None, str(e), ""
    lines = []
    reader = threading.Thread(target=lambda: lines.extend(iter(p.stdout.readline, "")), daemon=True)
    reader.start()
    end = time.time() + wait
    link = ""
    while time.time() < end:
        m = TS_LINK.search("".join(lines))
        if m:
            link = m.group(0).rstrip(".,)")
            break
        if p.poll() is not None:
            reader.join(1)
            m = TS_LINK.search("".join(lines))
            link = m.group(0).rstrip(".,)") if m else ""
            break
        time.sleep(0.1)
    code = p.poll()
    if code is None and not (keep and link):
        p.kill()
    return code, "".join(lines).strip(), link


# Setting Tailscale up on a new PC: its own installer, downloaded from Tailscale and checked to be signed by them.
TAILSCALE_SETUP_URL = "https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe"
# Tailscale's code-signing certificate, field by field (an EV certificate: SERIALNUMBER is their company number, which
# stays the same when the certificate is renewed). Every field must match exactly (security audit 2026-10-26).
TAILSCALE_SIGNER = {"O": "Tailscale Inc.", "C": "CA", "SERIALNUMBER": "1131559-5"}
POWERSHELL = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
ts_setup = {"state": "", "error": ""}  # state: "" | downloading | started | failed


def subject_fields(subject):
    """'CN=Tailscale Inc., O=Tailscale Inc., C=CA' -> {"CN": "Tailscale Inc.", "O": "Tailscale Inc.", "C": "CA"}
    (quoted values like O="DigiCert, Inc." keep their comma; a field named twice -> None, so it can't be smuggled in)."""
    out = {}
    for m in re.finditer(r'\s*([A-Za-z0-9.]+)=("(?:[^"]|"")*"|[^,]*)(?:,|$)', subject or ""):
        key, value = m.group(1).upper(), m.group(2).strip()
        if value.startswith('"') and value.endswith('"') and len(value) >= 2:
            value = value[1:-1].replace('""', '"')
        if key in out:
            return None
        out[key] = value
    return out


def signed_by(path, want):
    """Is this file's Windows signature valid, from a certificate whose subject has exactly these fields (want)?
    (PowerShell's Get-AuthenticodeSignature)"""
    cmd = ("$s = Get-AuthenticodeSignature -LiteralPath $env:SHIPDESK_CHECK; "
           "if ($s.Status -eq 'Valid') { $s.SignerCertificate.Subject }")
    try:
        r = subprocess.run([POWERSHELL, "-NoProfile", "-NonInteractive", "-Command", cmd], capture_output=True, text=True,
                           timeout=60, env={**os.environ, "SHIPDESK_CHECK": path},
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return False
    lines = [x for x in r.stdout.splitlines() if x.strip()]
    return r.returncode == 0 and len(lines) == 1 and signer_matches(lines[0], want)


def signer_matches(subject, want):
    """Does a certificate subject have exactly these field values (and no field twice)?"""
    fields = subject_fields(subject)
    return bool(fields) and all(fields.get(k) == v for k, v in want.items())


def install_tailscale():
    """Download Tailscale's installer, check its signature, start it (Windows asks for permission)."""
    import tempfile
    import urllib.request
    ts_setup.update(state="downloading", error="")
    try:
        path = os.path.join(tempfile.mkdtemp(prefix="shipdesk-tailscale-"), "tailscale-setup.exe")
        req = urllib.request.Request(TAILSCALE_SETUP_URL, headers={"User-Agent": f"ShipDesk/{APP_VERSION}"})
        with urllib.request.urlopen(req, timeout=120) as r, open(path, "wb") as f:
            shutil.copyfileobj(r, f)
        if not signed_by(path, TAILSCALE_SIGNER):
            ts_setup.update(state="failed", error="The downloaded file isn't signed by Tailscale, so it wasn't run.")
            return
        os.startfile(path)
        ts_setup.update(state="started")
    except OSError as e:
        ts_setup.update(state="failed", error=f"Tailscale's installer couldn't be downloaded ({e}).")


# Update notice: once a day the page asks whether GitHub has a newer Ship Desk release (nothing else is sent).
UPDATE_REPO = "mAgNiFiCeNtTaCo/Shipping"
UPDATE_SETTINGS = "update.json"
UPDATE_EVERY = 24 * 3600


def version_tuple(v):
    return tuple(int(x) for x in re.findall(r"\d+", str(v))[:3]) or (0,)


def fetch_latest_release():
    """(version, page) of the newest release on GitHub."""
    import urllib.request
    req = urllib.request.Request(f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest",
                                 headers={"User-Agent": f"ShipDesk/{APP_VERSION}", "Accept": "application/vnd.github+json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        data = json.loads(r.read().decode("utf-8"))
    page = str(data.get("html_url") or "")
    if not page.startswith(f"https://github.com/{UPDATE_REPO}/"):
        page = f"https://github.com/{UPDATE_REPO}/releases/latest"
    return str(data.get("tag_name") or "").lstrip("vV"), page


# ---------- how Ship Desk's page opens: which browser, and in its own window or a tab ----------
# Saved/open.json {"browser": "default" | <id from browsers()>, "window": bool}; before the person chooses, the
# installer's answer (install.json "ownWindow"). Own window = the browser's --app mode (no tabs, no address bar):
# Edge, Chrome, Brave and Vivaldi have it; Opera / Opera GX open a Speed Dial window instead (tried 2026-11-28)
# and Firefox has none, so those open a tab.
WINDOW_BROWSERS = {"msedge.exe", "chrome.exe", "brave.exe", "vivaldi.exe"}
NOT_BROWSERS = {"iexplore.exe"}


def exe_of(command):
    """The program in a registry "open" command line ('"C:\\x\\y.exe" --flag %1' -> C:\\x\\y.exe), or ""."""
    c = str(command or "").strip()
    m = re.match(r'^"([^"]+)"', c) or re.match(r"^(\S+\.exe)", c, re.I) or re.match(r"^(.+?\.exe)", c, re.I)
    path = os.path.expandvars(m.group(1)) if m else ""
    return path if path.lower().endswith(".exe") and os.path.isfile(path) else ""


def browsers():
    """The web browsers Windows lists on this PC: [{id, name, exe, window}] (window = it can open a page in its own window)."""
    out = {}
    try:
        import winreg
    except ImportError:
        return []
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        try:
            with winreg.OpenKey(root, r"Software\Clients\StartMenuInternet") as k:
                for i in range(100):
                    try:
                        sub = winreg.EnumKey(k, i)
                    except OSError:
                        break
                    try:
                        name = winreg.QueryValue(k, sub) or sub
                        exe = exe_of(winreg.QueryValue(k, sub + r"\shell\open\command"))
                    except OSError:
                        continue
                    base = os.path.basename(exe).lower()
                    if exe and base not in NOT_BROWSERS and sub not in out:
                        out[sub] = {"id": sub, "name": re.sub(r"\s+Stable$", "", name), "exe": exe, "window": base in WINDOW_BROWSERS}
        except OSError:
            continue
    return sorted(out.values(), key=lambda b: b["name"].lower())


def default_browser():
    """Windows' default browser as {name, exe, window}, or None when it can't be told."""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice") as k:
            prog = winreg.QueryValueEx(k, "ProgId")[0]
        exe = ""
        for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                exe = exe_of(winreg.QueryValue(root, rf"Software\Classes\{prog}\shell\open\command"))
            except OSError:
                exe = ""
            if exe:
                break
    except (ImportError, OSError):
        return None
    if not exe:
        return None
    known = next((b for b in browsers() if os.path.normcase(b["exe"]) == os.path.normcase(exe)), None)
    base = os.path.basename(exe).lower()
    return {"name": known["name"] if known else os.path.splitext(os.path.basename(exe))[0], "exe": exe, "window": base in WINDOW_BROWSERS}


def installer_wants_window():
    try:
        with open(os.path.join(HERE, "install.json"), encoding="utf-8-sig") as f:
            d = json.load(f)
        return bool(isinstance(d, dict) and d.get("ownWindow"))
    except (OSError, ValueError):
        return False


def open_setting(save_root):
    """{"browser", "window"}: the person's choice, else the installer's answer, else the default browser in a tab."""
    d = read_json(os.path.join(save_root, "open.json"), None)
    if isinstance(d, dict):
        return {"browser": str(d.get("browser") or "default"), "window": bool(d.get("window"))}
    return {"browser": "default", "window": installer_wants_window()}


def open_status(save_root, list_browsers=browsers, find_default=default_browser):
    """What the page shows: the choice, the browsers to choose from, and how the page will really open."""
    s = open_setting(save_root)
    found = list_browsers()
    dflt = find_default()
    chosen = next((b for b in found if b["id"] == s["browser"]), None)
    if not chosen:
        s["browser"] = "default"
    use = chosen or dflt
    return {**s,
            "browsers": [{"id": b["id"], "name": b["name"], "window": b["window"]} for b in found],
            "defaultName": dflt["name"] if dflt else "", "defaultWindow": bool(dflt and dflt["window"]),
            "canWindow": bool(use and use["window"]), "opensIn": use["name"] if use else "your browser",
            "exe": use["exe"] if use else ""}


def set_open(save_root, browser=None, window=None):
    s = open_setting(save_root)
    if browser is not None:
        s["browser"] = browser
    if window is not None:
        s["window"] = bool(window)
    write_json(os.path.join(save_root, "open.json"), s)
    return s


def open_page(page, save_root=None, force=""):
    """Show Ship Desk's page the way the person chose. force = "window" / "tab" (a shortcut that always opens one way)."""
    st = open_status(save_root or SAVE_ROOT)
    exe = st["exe"]
    window = force == "window" or (st["window"] and force != "tab")
    try:
        if exe and window and st["canWindow"]:
            subprocess.Popen([exe, f"--app={page}"], close_fds=True)
            return "window"
        if exe and st["browser"] != "default":
            subprocess.Popen([exe, page], close_fds=True)
            return "tab"
    except OSError:
        pass
    webbrowser.open(page)
    return "tab"


def update_status(save_root):
    s = read_json(os.path.join(save_root, UPDATE_SETTINGS), {})
    s = s if isinstance(s, dict) else {}
    latest = str(s.get("latest") or "")
    checked = float(s.get("checkedAt") or 0)
    return {"on": s.get("on", True) is not False, "current": APP_VERSION, "latest": latest, "url": str(s.get("url") or ""),
            "newer": bool(latest) and version_tuple(latest) > version_tuple(APP_VERSION),
            "checked": time.strftime("%Y-%m-%d %H:%M", time.localtime(checked)) if checked else "",
            "due": time.time() - checked > UPDATE_EVERY, "error": str(s.get("error") or "")}


def save_update(save_root, **changes):
    path = os.path.join(save_root, UPDATE_SETTINGS)
    s = read_json(path, {})
    s = s if isinstance(s, dict) else {}
    s.update(changes)
    os.makedirs(save_root, exist_ok=True)
    write_json(path, s)


PHOTO_CACHE = {}  # the last photos.json read (Handler.photo_index)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}
    save_root = SAVE_ROOT
    timeout = 120  # a connection that goes silent this long (a phone that walked out of range mid-upload) is dropped

    def end_headers(self):
        # Always fresh files: the service worker does the offline caching.
        self.send_header("Cache-Control", "no-cache")
        # A second wall around the pages (security audit 2026-10-25, SHIP-20261025-03): no framing by other sites,
        # no guessing file types, no referrer, and scripts/data only from Ship Desk itself (the test pages under
        # /tests/ use inline scripts, so they skip the content policy).
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        if not urllib.parse.urlsplit(self.path).path.startswith("/tests/"):
            self.send_header("Content-Security-Policy", CSP)
        super().end_headers()

    def log_message(self, fmt, *args):
        pass

    # ---------- who is asking ----------

    def local_hosts(self):
        port = self.server.server_address[1]
        return {f"127.0.0.1:{port}", f"localhost:{port}"}

    def from_phone_side(self):
        """True for anything that didn't come straight from a browser on this PC (the Tailscale proxy)."""
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            return True
        if any(self.headers.get(h) for h in ("X-Forwarded-For", "X-Forwarded-Host", "Tailscale-User-Login")):
            return True
        return self.headers.get("Host", "") not in self.local_hosts()

    def from_ship_desk(self):
        """Ship Desk's own page on this PC (not another website, not the phone)."""
        if self.from_phone_side() or self.headers.get("X-Ship-Desk") != "1":
            return False
        origin = self.headers.get("Origin", "")
        host = self.headers.get("Host", "")
        # Browsers always send Origin with a POST; a same-origin GET may leave it out.
        if self.command == "POST" or origin:
            return origin == f"http://{host}"
        return True

    def from_paired_phone(self):
        key = self.phone_code(create=False)
        given = clean_code(self.headers.get("X-Ship-Desk-Key"))
        return bool(key and given) and hmac.compare_digest(given, key)

    # ---------- replies ----------

    def reply(self, code, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def refuse(self):
        self.reply(403, {"ok": False, "error": "Only Ship Desk's own page can do this."})

    def body(self, limit):
        try:
            n = int(self.headers.get("Content-Length") or -1)
        except ValueError:
            n = -1
        self.cut_short = False
        if n < 0 or n > limit:
            return None
        try:
            data = self.rfile.read(n)
        except OSError:  # timed out or dropped
            data = b""
        if len(data) != n:
            # The upload stopped part-way (the phone lost signal). Half a photo must never be saved as the photo.
            self.cut_short = True
            self.close_connection = True
            return None
        return data

    # ---------- routing ----------

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(url.path)
        if path.startswith("/api/"):
            self.api_get(path, urllib.parse.parse_qs(url.query))
            return
        if self.from_phone_side():
            if path == "/":
                self.send_response(302)
                self.send_header("Location", "/phone.html")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if path not in PHONE_FILES:
                self.send_error(404)
                return
        super().do_GET()

    def do_HEAD(self):
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path.startswith("/api/") or (self.from_phone_side() and path not in PHONE_FILES):
            self.send_error(404)
            return
        super().do_HEAD()

    def api_get(self, path, q):
        arg = lambda k: (q.get(k) or [""])[0]  # noqa: E731
        if path == "/api/phone/orders":
            if not self.from_paired_phone():
                self.reply(403, {"ok": False, "error": "code"})
                return
            self.reply(200, {"ok": True, **self.phone_orders()})
            return
        if not self.from_ship_desk():
            self.refuse()
            return
        if path == "/api/ping":
            self.reply(200, {"ok": True, "launcher": LAUNCHER_URL if launcher_registered() else "",
                             "autostart": self.autostart_enabled(), "version": APP_VERSION, "home": HERE})
        elif path == "/api/phone-link":
            self.reply(200, {"ok": True, **self.phone_link()})
        elif path == "/api/photos":
            self.reply(200, {"ok": True, "orders": self.photo_summary()})
        elif path == "/api/photo":
            self.send_photo(arg("id"), arg("order"))
        elif path == "/api/links":
            self.reply(200, {"ok": True, "links": [ln for ln in self.links() if not ln.get("applied")]})
        elif path == "/api/history-copy":
            self.reply(200, {"ok": True, **self.history_copy()})
        elif path == "/api/backup":
            self.reply(200, {"ok": True, **backup_status(self.save_root, self.backup_folder_for)})
        elif path == "/api/update":
            self.reply(200, {"ok": True, **update_status(self.save_root)})
        elif path == "/api/open-mode":
            self.reply(200, {"ok": True, **self.open_mode()})
        elif path == "/api/history-backups":
            self.reply(200, {"ok": True, "backups": self.history_backups()})
        elif path == "/api/history-backup":
            d = self.history_backup(arg("name"))
            self.reply(200 if d else 404, {"ok": True, **d} if d else {"ok": False, "error": "No such backup."})
        elif path == "/api/health":
            self.reply(200, health(self.save_root, self.backup_folder_for))
        elif path == "/api/slip-files":
            folder, files = slip_files(self.save_root, archived=arg("all") == "1")
            self.reply(200, {"ok": True, "folder": folder, "files": files})
        elif path == "/api/slip-file":
            self.send_slip(arg("name"))
        else:
            self.send_error(404)

    def send_slip(self, name):
        """One PDF from the Packing slips folder (or its Archive, if it moved there since the list was shown)."""
        if not SLIP_NAME_OK.match(name) or name.startswith(".") or os.path.basename(name) != name:
            self.reply(400, {"ok": False, "error": "Bad file name."})
            return
        path = find_saved(os.path.join(self.save_root, FOLDERS["slips"]), name)
        if not path:
            self.reply(404, {"ok": False, "error": "That file isn't there any more."})
            return
        try:
            if os.path.getsize(path) > MAX_BYTES:
                self.reply(413, {"ok": False, "error": "That file is too big."})
                return
            with open(path, "rb") as f:
                data = f.read()
        except OSError as e:
            self.reply(500, {"ok": False, "error": f"Couldn't read the file: {e.strerror or e}"})
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/pdf")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        url = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(url.query)
        arg = lambda k: (q.get(k) or [""])[0]  # noqa: E731
        if url.path == "/api/phone/photo":
            if not self.from_paired_phone():
                self.reply(403, {"ok": False, "error": "code"})
                return
            self.save_photo(arg)
            return
        if url.path == "/api/phone/link":
            if not self.from_paired_phone():
                self.reply(403, {"ok": False, "error": "code"})
                return
            self.save_link()
            return
        if url.path == "/api/phone/photo-delete":
            if not self.from_paired_phone():
                self.reply(403, {"ok": False, "error": "code"})
                return
            self.take_photo_back(arg("id"))
            return
        if url.path not in ("/api/save", "/api/open-folder", "/api/open-file", "/api/phone-orders", "/api/phone-key", "/api/phone-access",
                            "/api/links-done", "/api/photos-rekey", "/api/photo-rotate", "/api/shutdown",
                            "/api/autostart", "/api/history-copy", "/api/backup", "/api/update", "/api/open-mode", "/api/photos-archive",
                            "/api/tailscale-install", "/api/tailscale-login"):
            self.send_error(404)
            return
        if not self.from_ship_desk():
            self.refuse()
            return
        if url.path == "/api/shutdown":
            # The page's "Turn off": answer first, then stop (the black window closes by itself).
            self.reply(200, {"ok": True})
            threading.Timer(0.3, self.stop_server).start()
            return
        if url.path == "/api/history-copy":
            self.save_history_copy(arg("keep"))
            return
        if url.path == "/api/open-mode":
            # browser=<id>|default, window=1|0: how the icon opens Ship Desk from now on; now=1: open it that way now.
            known = {b["id"] for b in self.open_mode()["browsers"]} | {"default"}
            if arg("browser") and arg("browser") not in known:
                self.reply(400, {"ok": False, "error": "That browser isn't on this PC."})
                return
            if arg("browser") or arg("window") in ("0", "1"):
                set_open(self.save_root, arg("browser") or None, {"0": False, "1": True}.get(arg("window")))
            how = self.show_page(f"http://127.0.0.1:{self.server.server_address[1]}/") if arg("now") == "1" else ""
            self.reply(200, {"ok": True, "opened": how, **self.open_mode()})
            return
        if url.path == "/api/photos-archive":
            try:
                months = int(arg("months"))
            except ValueError:
                months = -1
            if not 0 <= months <= 120:
                self.reply(400, {"ok": False, "error": "Say how many months (0 to 120)."})
                return
            moved, folders = self.archive_photos(months)
            self.reply(200, {"ok": True, "moved": moved, "orders": folders})
            return
        if url.path == "/api/backup":
            if arg("open") == "1":
                st = backup_status(self.save_root, self.backup_folder_for)
                if not st["folder"]:
                    self.reply(400, {"ok": False, "error": f"{st['name']} isn't set up on this PC."})
                    return
                os.makedirs(st["folder"], exist_ok=True)
                self.open_folder(st["folder"])
            elif arg("on") in ("0", "1") or arg("to") in BACKUP_PLACES or arg("photos") in ("0", "1"):
                on = {"0": False, "1": True}.get(arg("on"))
                st = set_backup(self.save_root, on, arg("to") or None, self.backup_folder_for, {"0": False, "1": True}.get(arg("photos")))
            elif arg("now") == "1":
                st = run_backup(self.save_root, self.backup_folder_for)
            else:
                self.reply(400, {"ok": False, "error": "Say on, to, photos, now or open."})
                return
            self.reply(200, {"ok": not st["error"], **st})
            return
        if url.path == "/api/autostart":
            ok = self.set_autostart(arg("on") == "1")
            self.reply(200 if ok else 500, {"ok": ok, "autostart": self.autostart_enabled(),
                                            "error": "" if ok else "Windows didn't accept the change."})
            return
        if url.path == "/api/phone-orders":
            self.save_orders()
            return
        if url.path == "/api/links-done":
            self.links_done()
            return
        if url.path == "/api/photos-rekey":
            self.rekey_photos()
            return
        if url.path == "/api/photo-rotate":
            self.replace_photo(arg("id"), arg("order"))
            return
        if url.path == "/api/phone-key":
            self.phone_code(create=True, new=True)
            self.reply(200, {"ok": True, **self.phone_link()})
            return
        if url.path == "/api/phone-access":
            res = self.tailscale_switch(arg("on") == "1")
            ok, msg, link = res[0], res[1], (res[2] if len(res) > 2 else "")
            self.reply(200 if ok else 500, {"ok": ok, "error": msg, "enableLink": link, **self.phone_link()})
            return
        if url.path == "/api/tailscale-install":
            err = self.tailscale_install()
            self.reply(200 if not err else 500, {"ok": not err, "error": err, **self.phone_link()})
            return
        if url.path == "/api/tailscale-login":
            ok, msg, link = self.tailscale_login()
            self.reply(200 if ok else 500, {"ok": ok, "error": msg, "loginLink": link, **self.phone_link()})
            return
        if url.path == "/api/update":
            if arg("on") in ("0", "1"):
                save_update(self.save_root, on=arg("on") == "1")
            if arg("now") == "1" and update_status(self.save_root)["on"]:
                try:
                    latest, page = self.fetch_latest()
                    save_update(self.save_root, latest=latest, url=page, checkedAt=time.time(), error="")
                except (OSError, ValueError) as e:
                    save_update(self.save_root, checkedAt=time.time(), error=f"Couldn't reach GitHub ({e.__class__.__name__}).")
            self.reply(200, {"ok": True, **update_status(self.save_root)})
            return
        kind = arg("kind")
        if kind and kind not in FOLDERS:
            self.reply(400, {"ok": False, "error": "Unknown kind of file."})
            return
        if url.path == "/api/open-folder":
            folder = os.path.join(self.save_root, FOLDERS[kind]) if kind else self.save_root
            if kind == "photos" and arg("order"):
                folder = self.order_photo_folder(arg("order")) or folder
            os.makedirs(folder, exist_ok=True)
            self.open_folder(folder)
            self.reply(200, {"ok": True, "folder": folder})
            return
        name = arg("name")
        if url.path == "/api/open-file":
            # Open a PDF Ship Desk saved (in its folder, or moved to Archive since) with the PC's PDF program.
            if not kind or kind == "photos" or not NAME_OK.match(name) or not name.lower().endswith(".pdf"):
                self.reply(400, {"ok": False, "error": "Bad file name."})
                return
            folder = os.path.join(self.save_root, FOLDERS[kind])
            path = find_saved(folder, name)
            if not path:
                self.reply(404, {"ok": False, "error": "That file isn't there any more."})
                return
            self.open_file(path)
            self.reply(200, {"ok": True})
            return
        if not kind or kind == "photos" or not NAME_OK.match(name) or name.startswith("."):
            self.reply(400, {"ok": False, "error": "Bad file name."})
            return
        data = self.body(MAX_BYTES)
        if data is None:
            self.reply(400, {"ok": False, "error": "Bad file size."})
            return
        folder = os.path.join(self.save_root, FOLDERS[kind])
        try:
            os.makedirs(folder, exist_ok=True)
            path = unique_path(folder, name)
            with open(path, "xb") as f:
                f.write(data)
        except OSError as e:
            self.reply(500, {"ok": False, "error": f"Couldn't save the file: {e.strerror or e}"})
            return
        opened = False
        if arg("open") == "1" and path.lower().endswith(".pdf"):
            try:
                self.open_file(path)
                opened = True
            except OSError:
                pass  # no PDF program: the page still says where it is
        if kind in ARCHIVE_KINDS:
            try:
                archive_old(self.save_root)
            except Exception:  # noqa: BLE001 - tidying up must never fail a save
                pass
        rel = os.path.relpath(path, os.path.dirname(self.save_root))
        self.reply(200, {"ok": True, "name": os.path.basename(path), "folder": FOLDERS[kind], "path": rel, "full": path,
                         "opened": opened})

    def stop_server(self):
        self.server.shutdown()

    def fetch_latest(self):
        """The newest release (version, page); tests stand in for GitHub."""
        return fetch_latest_release()

    def tailscale_install(self):
        if ts_setup["state"] != "downloading":
            threading.Thread(target=install_tailscale, daemon=True).start()
            time.sleep(0.2)
        return ""

    def tailscale_login(self):
        """Sign in (a new PC) or connect (signed in, switched off). Returns (ok, message, link to open)."""
        st = run_tailscale("status", "--json")
        try:
            state = json.loads(st.stdout).get("BackendState") if st and st.stdout.strip() else ""
        except ValueError:
            state = ""
        if state == "Stopped":
            r = run_tailscale("up", timeout=30)
            return (bool(r) and r.returncode == 0), ("" if r and r.returncode == 0 else "Tailscale didn't connect."), ""
        code, out, link = tailscale_with_link(["login"], wait=20, keep=True)
        if link:
            return True, "", link
        return code == 0, ("" if code == 0 else (out or "Tailscale didn't answer.")[:300]), ""

    def backup_folder_for(self, place):
        """The backup folder for "dropbox" / "onedrive" (tests use a temporary one)."""
        return backup_folder(place)

    # ---------- the History list's copy on this PC ----------
    # The PC page keeps History in the browser; this keeps a copy in Saved/History so a cleared browser (or another
    # browser) can get it back: ship-desk-history.json, plus one dated copy per day in Saved/History/Backups.

    def history_dir(self):
        return os.path.join(self.save_root, FOLDERS["history"])

    def history_copy(self):
        data = read_json(os.path.join(self.history_dir(), HISTORY_COPY), {})
        hist = data.get("history") if isinstance(data, dict) else None
        if not isinstance(hist, dict):
            return {"history": None, "count": 0, "savedAt": ""}
        return {"history": hist, "count": len(hist), "savedAt": data.get("savedAt", "")}

    def history_backups(self):
        """The History backups on this PC, newest first: [{name, savedAt, count, shipped, tracking}] (at most 80)."""
        folder = os.path.join(self.history_dir(), "Backups")
        out = []
        try:
            names = [n for n in os.listdir(folder) if HISTORY_BACKUP_OK.match(n)]
        except OSError:
            names = []
        names.sort(key=lambda n: os.path.getmtime(os.path.join(folder, n)), reverse=True)
        for n in names[:80]:
            d = read_json(os.path.join(folder, n), {})
            h = d.get("history") if isinstance(d, dict) and isinstance(d.get("history"), dict) else None
            if h is None:
                continue
            rows = [r for r in h.values() if isinstance(r, dict)]
            out.append({"name": n, "savedAt": str(d.get("savedAt", "")), "count": len(rows),
                        "shipped": sum(1 for r in rows if r.get("shipped")), "tracking": sum(1 for r in rows if r.get("tracking")),
                        "named": not re.match(r"^history-\d{4}-\d{2}-\d{2}\.json$", n)})
        return out

    def history_backup(self, name):
        if not HISTORY_BACKUP_OK.match(name or ""):
            return None
        d = read_json(os.path.join(self.history_dir(), "Backups", name), None)
        return d if isinstance(d, dict) and isinstance(d.get("history"), dict) else None

    def save_history_copy(self, keep=""):
        d = self.read_json_body(MAX_HISTORY_BYTES)
        hist = d.get("history") if isinstance(d, dict) else None
        if not isinstance(hist, dict) or not all(isinstance(v, dict) for v in hist.values()):
            self.reply(400, {"ok": False, "error": "Bad history."})
            return
        now = time.strftime("%Y-%m-%d %H:%M")
        data = {"savedAt": now, "history": hist}
        if not keep:
            # Safety net, whatever the page does: when this History would take the shipped mark or the tracking number
            # off several orders that the saved copy has them for, the saved copy is put aside first under its own
            # name (2026-11-28: one click cleared every tracking number; named backups are never tidied away).
            old = read_json(os.path.join(self.history_dir(), HISTORY_COPY), {})
            was = old.get("history") if isinstance(old, dict) and isinstance(old.get("history"), dict) else {}
            lost = sum(1 for k, r in was.items() if isinstance(r, dict) and (r.get("tracking") or r.get("shipped"))
                       and not ((hist.get(k) or {}).get("tracking") if r.get("tracking") else (hist.get(k) or {}).get("shipped")))
            if lost >= HISTORY_LOSS:
                with lock:
                    path = unique_path(os.path.join(self.history_dir(), "Backups"),
                                       f"history-{now[:10]} {now[11:].replace(':', '-')} before {lost} orders lost shipped or tracking.json")
                    write_json(path, old)
                print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} History: {lost} orders lost their shipped mark or tracking; the copy before is kept as {os.path.basename(path)}")
            # The same for orders that would leave History altogether (2026-12-23: a window left open for days saved
            # its older History over three newer orders). A mailer that got its order number changes its key: not a loss.
            gone = [k for k, r in was.items() if isinstance(r, dict) and k not in hist and not str(k).startswith("mailer:")]
            if gone and lost < HISTORY_LOSS:
                with lock:
                    path = unique_path(os.path.join(self.history_dir(), "Backups"),
                                       f"history-{now[:10]} {now[11:].replace(':', '-')} before {len(gone)} orders left History.json")
                    write_json(path, old)
                print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} History: {len(gone)} orders are no longer in it; the copy before is kept as {os.path.basename(path)}")
        if keep:
            # Before a clear: this History goes aside under its own name (kept, never tidied away), and the saved
            # copy stays as it is until the page sends the cleared one.
            why = re.sub(r"[^A-Za-z ]", "", keep)[:40].strip() or "kept"
            with lock:
                path = unique_path(os.path.join(self.history_dir(), "Backups"), f"history-{now[:10]} {now[11:].replace(':', '-')} {why}.json")
                write_json(path, data)
            self.reply(200, {"ok": True, "count": len(hist), "kept": os.path.basename(path)})
            return
        with lock:
            write_json(os.path.join(self.history_dir(), HISTORY_COPY), data)
            backups = os.path.join(self.history_dir(), "Backups")
            write_json(os.path.join(backups, f"history-{now[:10]}.json"), data)
            old = sorted(f for f in os.listdir(backups) if re.match(r"^history-\d{4}-\d{2}-\d{2}\.json$", f))
            for f in old[:-HISTORY_BACKUP_DAYS]:
                try:
                    os.remove(os.path.join(backups, f))
                except OSError:
                    pass
        self.reply(200, {"ok": True, "count": len(hist), "savedAt": now})

    # (methods, so the tests can stand in for this PC's browsers and never open one)
    def open_mode(self):
        st = open_status(self.save_root)
        st.pop("exe", None)
        return st

    def show_page(self, page):
        return open_page(page, self.save_root)

    # (methods, so the tests can stand in for the Windows startup list)
    def autostart_enabled(self):
        return autostart_enabled()

    def set_autostart(self, on):
        return set_autostart(on)

    def open_folder(self, folder):
        if hasattr(os, "startfile"):
            os.startfile(folder)  # Windows Explorer

    def open_file(self, path):
        if hasattr(os, "startfile"):
            os.startfile(path)  # the PC's PDF program

    # ---------- phone pairing + Tailscale ----------

    def phone_dir(self):
        return os.path.join(self.save_root, "Phone")

    def photo_dir(self):
        return os.path.join(self.save_root, FOLDERS["photos"])

    def phone_code(self, create=True, new=False):
        """The pairing code phones must send (12 letters/digits), made on first use."""
        path = os.path.join(self.phone_dir(), "pairing-code.txt")
        with lock:
            code = "" if new else clean_code(read_text(path))
            if len(code) < 12 and create:
                code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(12))
                os.makedirs(self.phone_dir(), exist_ok=True)
                with open(path, "w", encoding="utf-8") as f:
                    f.write(code + "\n")
            return code if len(code) >= 12 else ""

    def tailscale_status(self):
        """{installed, running, dns, serving}: is https://<dns>:<port> passed on to this server?"""
        port = self.server.server_address[1]
        info = {"installed": bool(find_tailscale()), "running": False, "dns": "", "serving": False,
                "needsLogin": False, "stopped": False, "setup": dict(ts_setup)}
        st = run_tailscale("status", "--json")
        if not st or st.returncode != 0:
            return info
        try:
            data = json.loads(st.stdout)
        except ValueError:
            return info
        info["running"] = data.get("BackendState") == "Running"
        info["needsLogin"] = data.get("BackendState") in ("NeedsLogin", "NeedsMachineAuth", "NoState")
        info["stopped"] = data.get("BackendState") == "Stopped"
        info["dns"] = ((data.get("Self") or {}).get("DNSName") or "").rstrip(".")
        sv = run_tailscale("serve", "status", "--json")
        try:
            web = (json.loads(sv.stdout) if sv and sv.returncode == 0 and sv.stdout.strip() else {}).get("Web") or {}
        except ValueError:
            web = {}
        handler = ((web.get(f"{info['dns']}:{port}") or {}).get("Handlers") or {}).get("/") or {}
        info["serving"] = str(handler.get("Proxy", "")).rstrip("/") in (f"http://127.0.0.1:{port}", f"127.0.0.1:{port}")
        return info

    def tailscale_switch(self, on):
        """Turn the tailnet-only https://<pc>:<port> address on or off. Returns (ok, message)."""
        port = self.server.server_address[1]
        if not find_tailscale():
            return False, "Tailscale isn't installed on this PC."
        args = ["serve", "--bg", f"--https={port}", f"http://127.0.0.1:{port}"] if on else ["serve", f"--https={port}", "off"]
        # A tailnet that never used Serve prints a link to switch it (and HTTPS addresses) on, then waits.
        code, out, link = tailscale_with_link(args, wait=30)
        if link:
            return False, "Tailscale needs secure addresses (Serve / HTTPS) switched on for your network first.", link
        if code is None:
            return False, "Tailscale didn't answer."
        if code != 0:
            return False, (out or "Tailscale refused.").strip()[:300]
        return True, ""

    def phone_link(self):
        port = self.server.server_address[1]
        ts = self.tailscale_status()
        code = self.phone_code(create=True)
        base = f"https://{ts['dns']}:{port}/phone.html" if ts["dns"] else ""
        return {
            "tailscale": ts,
            "code": "-".join(code[i:i + 4] for i in range(0, len(code), 4)),
            "address": base,
            "link": f"{base}#k={code}" if base else "",
            "ready": bool(ts["running"] and ts["serving"] and base),
        }

    # ---------- orders + photos ----------

    def save_orders(self):
        raw = self.body(MAX_ORDERS_BYTES)
        try:
            orders = json.loads(raw.decode("utf-8"))["orders"] if raw is not None else None
        except (ValueError, KeyError, TypeError, UnicodeDecodeError):
            orders = None
        if not isinstance(orders, list) or len(orders) > 10000:
            self.reply(400, {"ok": False, "error": "Bad order list."})
            return
        clean = []
        for o in orders:
            if not isinstance(o, dict) or not valid_order_key(str(o.get("key", "")).strip()):
                continue
            row = {k: o.get(k) for k in ORDER_FIELDS}
            for k, v in row.items():
                row[k] = bool(v) if k in ORDER_FLAGS else str(v if v is not None else "")[:200]
            clean.append(row)
        if not self.phone_code(create=False):
            # No phone set up yet: don't keep a copy of the order list on disk.
            self.reply(200, {"ok": True, "count": 0, "skipped": True})
            return
        with lock:
            # Tracking numbers the phone scanned that the PC hasn't taken yet stay on their orders.
            waiting = {}
            for ln in self.links():
                if not ln.get("applied"):
                    waiting.setdefault(ln["order"], []).append(ln)
            listed = {row["key"]: row for row in clean}
            for key, lns in waiting.items():
                row = listed.get(key)
                if not row:
                    row = self.link_row(lns[0])
                    clean.append(row)
                for ln in lns:
                    if ln["tracking"] and not row["tracking"]:
                        row["tracking"] = ln["tracking"]
                    row["shipped"] = row["shipped"] or ln["taken"][:10]
            write_json(os.path.join(self.phone_dir(), "orders.json"), {"updated": time.strftime("%Y-%m-%d %H:%M"), "orders": clean})
        self.reply(200, {"ok": True, "count": len(clean)})

    def photo_index(self):
        # Read again only when the file changed (every phone refresh asks for it; it only grows). A copy each time:
        # callers add to the list before writing it back.
        path = os.path.join(self.photo_dir(), "photos.json")
        try:
            st = os.stat(path)
            stamp = (path, st.st_mtime_ns, st.st_size)
        except OSError:
            stamp = None
        if stamp is None or PHOTO_CACHE.get("stamp") != stamp:
            data = read_json(path, {})
            photos = data.get("photos") if isinstance(data, dict) else None
            PHOTO_CACHE.update(stamp=stamp, photos=photos if isinstance(photos, list) else [])
        return [dict(p) if isinstance(p, dict) else p for p in PHOTO_CACHE["photos"]]

    def photo_path(self, p):
        root = os.path.abspath(self.photo_dir())
        path = os.path.abspath(os.path.join(root, str(p.get("file", ""))))
        return path if os.path.commonpath([root, path]) == root and os.path.isfile(path) else None

    def order_photo_folder(self, key):
        for p in self.photo_index():
            if p.get("order") == key and self.photo_path(p):
                return os.path.dirname(self.photo_path(p))
        return None

    def archive_photos(self, months):
        """Move the photo folders of orders whose newest photo arrived more than `months` months ago into
        Photos\\Archive. The photos stay listed and open as before (photos.json gets the new places); the Photos folder
        itself keeps only the recent orders. -> (photos moved, order folders moved)"""
        root = self.photo_dir()
        before = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() - months * 30.5 * 86400))
        with lock:
            photos = self.photo_index()
            newest = {}
            for p in photos:
                folder = os.path.dirname(str(p.get("file", "")).replace("\\", "/"))
                newest[folder] = max(newest.get(folder, ""), str(p.get("received") or p.get("taken") or ""))
            moved = folders = 0
            for folder, last in sorted(newest.items()):
                if not folder or "/" in folder or folder == ARCHIVE_FOLDER or not last or last >= before:
                    continue
                src = os.path.join(root, folder)
                if not os.path.isdir(src):
                    continue
                dest = os.path.join(root, ARCHIVE_FOLDER, folder)
                try:
                    os.makedirs(os.path.join(root, ARCHIVE_FOLDER), exist_ok=True)
                    if os.path.exists(dest):  # an earlier part of this order is there already: join it
                        for name in os.listdir(src):
                            os.replace(os.path.join(src, name), unique_path(dest, name))
                        os.rmdir(src)
                    else:
                        os.replace(src, dest)
                except OSError:
                    continue  # in use: left where it is, tried again next time
                folders += 1
                for p in photos:
                    f = str(p.get("file", "")).replace("\\", "/")
                    if os.path.dirname(f) == folder:
                        name = os.path.basename(f)
                        if not os.path.isfile(os.path.join(dest, name)):
                            continue
                        p["file"] = f"{ARCHIVE_FOLDER}/{folder}/{name}"
                        moved += 1
            if folders:
                write_json(os.path.join(root, "photos.json"), {"photos": photos})
        return moved, folders

    def photo_summary(self):
        """{order key: {contents, packed, postoffice, total, photos: [{id, kind, taken, file}]}} (files that still exist)."""
        out = {}
        for p in self.photo_index():
            if p.get("kind") not in PHOTO_KINDS or not self.photo_path(p):
                continue
            o = out.setdefault(p.get("order", ""), {**{k: 0 for k in PHOTO_KINDS}, "total": 0, "photos": []})
            o[p["kind"]] += 1
            o["total"] += 1
            o["photos"].append({k: p.get(k, "") for k in ("id", "kind", "taken", "file")})
        return out

    def phone_orders(self):
        note_phone()
        data = read_json(os.path.join(self.phone_dir(), "orders.json"), {})
        orders = data.get("orders") if isinstance(data, dict) and isinstance(data.get("orders"), list) else []
        counts = {k: {kk: v[kk] for kk in (*PHOTO_KINDS, "total")} for k, v in self.photo_summary().items()}
        return {"orders": orders, "photos": counts, "updated": data.get("updated", "") if isinstance(data, dict) else ""}

    def rekeys_path(self):
        return os.path.join(self.phone_dir(), "rekeys.json")

    def current_key(self, key):
        """A mailer entry that got its order # since the phone took this photo goes to the order."""
        moved = read_json(self.rekeys_path(), {})
        for _ in range(5):
            if not isinstance(moved, dict) or key not in moved:
                break
            key = str(moved[key])
        return key

    def save_photo(self, arg):
        key, name, kind, pid, taken = self.current_key(arg("order").strip()), arg("name").strip()[:100], arg("kind"), arg("id"), arg("taken")
        if not valid_order_key(key) or kind not in PHOTO_KINDS or not PHOTO_ID_OK.match(pid):
            self.reply(400, {"ok": False, "error": "Bad photo details."})
            return
        data = self.body(MAX_PHOTO_BYTES)
        if not data:
            if self.cut_short:
                self.reply(503, {"ok": False, "error": "The upload was cut off; send it again."})
            else:
                self.reply(400, {"ok": False, "error": "The photo is missing or too big."})
            return
        ext = image_ext(data)
        if not ext:
            self.reply(400, {"ok": False, "error": "That isn't a photo Ship Desk can save (JPEG, PNG, WebP or HEIC)."})
            return
        if not TAKEN_OK.match(taken):
            taken = time.strftime("%Y-%m-%dT%H:%M:%S")
        when = taken.replace("T", " ").replace(":", "-")
        if len(when) == 16:
            when += "-00"
        index_path = os.path.join(self.photo_dir(), "photos.json")
        with lock:
            photos = self.photo_index()
            for p in photos:
                if p.get("id") == pid and p.get("order") == key and self.photo_path(p):
                    self.reply(200, {"ok": True, "file": p["file"], "again": True})
                    return
            folder = self.order_photo_folder(key) or os.path.join(self.photo_dir(), order_folder(key, name))
            try:
                os.makedirs(folder, exist_ok=True)
                path = unique_path(folder, f"{PHOTO_KINDS[kind]} {when} {pid[:6]}{ext}")
                with open(path, "xb") as f:
                    f.write(data)
            except OSError as e:
                self.reply(500, {"ok": False, "error": f"Couldn't save the photo: {e.strerror or e}"})
                return
            rel = os.path.relpath(path, self.photo_dir()).replace("\\", "/")
            photos.append({"id": pid, "order": key, "name": name, "kind": kind, "taken": taken,
                           "received": time.strftime("%Y-%m-%dT%H:%M:%S"), "file": rel})
            try:
                write_json(index_path, {"photos": photos})
                if kind == "postoffice":
                    # Handed in at the post office: the PC page marks the order shipped (if it isn't already).
                    self.record_link(self.ship_note(pid, key), key, "", "", taken, name)
            except OSError as e:
                # Not listed, so the phone's next try must be able to save it again: take the file away.
                try:
                    os.remove(path)
                except OSError:
                    pass
                self.reply(500, {"ok": False, "error": f"Couldn't save the photo: {e.strerror or e}"})
                return
        note_phone(photo=True)
        print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} Phone photo saved: {PHOTO_KINDS[kind]}, {len(data) // 1024} KB")
        self.reply(200, {"ok": True, "file": rel})

    @staticmethod
    def ship_note(pid, key):
        """The id of the "it was shipped" note a post office photo leaves for the PC page."""
        return "ship-" + pid + "-" + hashlib.sha1(key.encode("utf-8")).hexdigest()[:10]

    def take_photo_back(self, pid):
        """The phone's "Undo last photo": a photo that arrived in the last UNDO_MINUTES comes off its orders. The file
        isn't deleted: it moves to the Photos folder's "Taken back on the phone". A post office photo's "shipped" note goes too when
        the PC page hasn't used it yet; orders it already marked shipped are named in the reply."""
        if not PHOTO_ID_OK.match(pid):
            self.reply(400, {"ok": False, "error": "Bad photo id."})
            return
        since = time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(time.time() - UNDO_MINUTES * 60))
        with lock:
            photos = self.photo_index()
            mine = [p for p in photos if p.get("id") == pid]
            if not mine:
                self.reply(200, {"ok": True, "removed": 0, "shipped": []})
                return
            if any(str(p.get("received", "")) < since for p in mine):
                self.reply(400, {"ok": False, "error": "That photo is too old to take back from the phone. Remove it on the PC."})
                return
            away = os.path.join(self.photo_dir(), "Taken back on the phone")
            try:
                for p in mine:
                    path = self.photo_path(p)
                    if path:
                        os.makedirs(away, exist_ok=True)
                        os.replace(path, unique_path(away, os.path.basename(os.path.dirname(path)) + " - " + os.path.basename(path)))
                write_json(os.path.join(self.photo_dir(), "photos.json"), {"photos": [p for p in photos if p.get("id") != pid]})
                kept = []
                posted = [p for p in mine if p.get("kind") == "postoffice"]
                if posted:
                    notes = {self.ship_note(pid, str(p.get("order", ""))): str(p.get("order", "")) for p in posted}
                    links = self.links()
                    kept = [notes[ln.get("id")] for ln in links if ln.get("id") in notes and ln.get("applied")]
                    left = [ln for ln in links if not (ln.get("id") in notes and not ln.get("applied"))]
                    if len(left) != len(links):
                        write_json(self.links_path(), {"links": left})
                    # The phone's list: not shipped any more, unless something else says so.
                    gone = {notes[ln.get("id")] for ln in links if ln.get("id") in notes and not ln.get("applied")}
                    still = {ln.get("order") for ln in left}
                    orders_path = os.path.join(self.phone_dir(), "orders.json")
                    data = read_json(orders_path, {})
                    rows = data.get("orders") if isinstance(data, dict) and isinstance(data.get("orders"), list) else []
                    changed = False
                    for row in rows:
                        if isinstance(row, dict) and row.get("key") in gone and row.get("key") not in still and not row.get("tracking") \
                                and str(row.get("shipped") or "") in {str(p.get("taken", ""))[:10] for p in posted}:
                            row["shipped"] = ""
                            changed = True
                    if changed:
                        write_json(orders_path, data)
            except OSError as e:
                self.reply(500, {"ok": False, "error": f"Couldn't take the photo back: {e.strerror or e}"})
                return
        self.reply(200, {"ok": True, "removed": len(mine), "shipped": kept})

    # ---------- tracking numbers scanned on the phone ----------

    def links_path(self):
        return os.path.join(self.phone_dir(), "links.json")

    def links(self):
        data = read_json(self.links_path(), {})
        links = data.get("links") if isinstance(data, dict) else None
        return [ln for ln in links if isinstance(ln, dict)] if isinstance(links, list) else []

    def read_json_body(self, limit):
        raw = self.body(limit)
        try:
            data = json.loads(raw.decode("utf-8")) if raw is not None else None
        except (ValueError, UnicodeDecodeError):
            data = None
        return data if isinstance(data, dict) else None

    def save_link(self):
        d = self.read_json_body(MAX_LINK_BYTES) or {}
        lid, key = str(d.get("id", "")), self.current_key(str(d.get("order", "")).strip())
        tracking = re.sub(r"[^0-9A-Za-z]", "", str(d.get("tracking", ""))).upper()
        carrier = str(d.get("carrier", ""))
        taken = str(d.get("taken", ""))
        if not PHOTO_ID_OK.match(lid) or not valid_order_key(key) or not TRACKING_OK.match(tracking) or carrier not in CARRIERS:
            self.reply(400, {"ok": False, "error": "Bad tracking details."})
            return
        if not TAKEN_OK.match(taken):
            taken = time.strftime("%Y-%m-%dT%H:%M:%S")
        with lock:
            fresh = self.record_link(lid, key, tracking, carrier, taken, str(d.get("name", ""))[:100])
        self.reply(200, {"ok": True} if fresh else {"ok": True, "again": True})

    def record_link(self, lid, key, tracking, carrier, taken, name):
        """Keep a note for the PC page: a tracking number for the order, or (tracking "") "it was shipped".
        Call with the lock held. False when this id is already kept."""
        links = self.links()
        if any(ln.get("id") == lid for ln in links):
            return False
        orders_path = os.path.join(self.phone_dir(), "orders.json")
        data = read_json(orders_path, {})
        orders = data.get("orders") if isinstance(data, dict) and isinstance(data.get("orders"), list) else []
        info = next((o for o in orders if isinstance(o, dict) and o.get("key") == key), None)
        # What the PC needs to put the order in History even when that batch isn't loaded any more.
        facts = {k: str((info or {}).get(k) or "") for k in ("source", "name", "city", "state", "zip")}
        facts["orderId"] = str((info or {}).get("id") or "")
        if not info:
            kind = "paste" if key.startswith("paste:") else "mailer" if key.startswith("mailer:") else "csv"
            facts.update(orderId=key if kind == "csv" else "", source=kind, name=name)
        links.append({"id": lid, "order": key, "tracking": tracking, "carrier": carrier, "taken": taken,
                      "received": time.strftime("%Y-%m-%dT%H:%M:%S"), "applied": "", **facts})
        write_json(self.links_path(), {"links": links[-2000:]})
        if info:
            if tracking:
                info["tracking"] = tracking
            info["shipped"] = info.get("shipped") or taken[:10]
        else:
            # A new entry made on the phone: list it, so the phone keeps it until the PC has taken it.
            orders.append(self.link_row({**facts, "order": key, "tracking": tracking, "taken": taken}))
            data = {"updated": data.get("updated", "") if isinstance(data, dict) else "", "orders": orders}
        write_json(orders_path, data)
        return True

    @staticmethod
    def link_row(ln):
        """An order-list row for a phone link the PC hasn't taken yet."""
        row = {k: (False if k in ORDER_FLAGS else "") for k in ORDER_FIELDS}
        row.update(key=ln["order"], id=ln.get("orderId", ""), source=ln.get("source", ""), name=ln.get("name", ""),
                   city=ln.get("city", ""), state=ln.get("state", ""), zip=ln.get("zip", ""),
                   tracking=ln["tracking"], shipped=ln["taken"][:10], inBatch=False)
        return row

    def rekey_photos(self):
        d = self.read_json_body(4096) or {}
        old, new, name = str(d.get("from", "")).strip(), str(d.get("to", "")).strip(), str(d.get("name", "")).strip()[:100]
        if not valid_order_key(old) or not valid_order_key(new) or old == new:
            self.reply(400, {"ok": False, "error": "Bad order numbers."})
            return
        moved = 0
        with lock:
            photos = self.photo_index()
            mine = [p for p in photos if p.get("order") == old]
            target = self.order_photo_folder(new) or os.path.join(self.photo_dir(), order_folder(new, name))
            for p in mine:
                src = self.photo_path(p)
                if src:
                    os.makedirs(target, exist_ok=True)
                    dest = unique_path(target, os.path.basename(src))
                    try:
                        os.replace(src, dest)
                    except OSError:
                        continue
                    p["file"] = os.path.relpath(dest, self.photo_dir()).replace("\\", "/")
                    moved += 1
                    try:
                        os.rmdir(os.path.dirname(src))  # only when it's empty now
                    except OSError:
                        pass
                p["order"] = new
            if mine:
                write_json(os.path.join(self.photo_dir(), "photos.json"), {"photos": photos})
            rekeys = read_json(self.rekeys_path(), {})
            rekeys = rekeys if isinstance(rekeys, dict) else {}
            rekeys[old] = new
            write_json(self.rekeys_path(), rekeys)
            links = self.links()
            for ln in links:
                if ln.get("order") == old:
                    ln["order"] = new
            write_json(self.links_path(), {"links": links})
        self.reply(200, {"ok": True, "moved": moved})

    def links_done(self):
        d = self.read_json_body(64 * 1024) or {}
        ids = {str(i) for i in d.get("ids", []) if isinstance(i, str)} if isinstance(d.get("ids"), list) else set()
        if not ids:
            self.reply(400, {"ok": False, "error": "No ids."})
            return
        with lock:
            links = self.links()
            for ln in links:
                if ln.get("id") in ids and not ln.get("applied"):
                    ln["applied"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            write_json(self.links_path(), {"links": links})
        self.reply(200, {"ok": True})

    def replace_photo(self, pid, key):
        """The PC page turned a photo: save the turned JPEG over the old file (same name)."""
        data = self.body(MAX_PHOTO_BYTES)
        if not data or image_ext(data) != ".jpg":
            self.reply(400, {"ok": False, "error": "Not a JPEG."})
            return
        with lock:
            p = next((p for p in self.photo_index() if p.get("id") == pid and p.get("order") == key), None)
            path = p and self.photo_path(p)
            if not path or not path.lower().endswith(".jpg"):
                self.reply(404, {"ok": False, "error": "No such photo."})
                return
            tmp = path + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            for i in range(RETRIES):
                try:
                    os.replace(tmp, path)
                    break
                except PermissionError:
                    if i == RETRIES - 1:
                        raise
                    time.sleep(0.025)
        self.reply(200, {"ok": True})

    def send_photo(self, pid, key):
        p = next((p for p in self.photo_index() if p.get("id") == pid and p.get("order") == key), None)
        path = p and self.photo_path(p)
        if not path:
            self.send_error(404)
            return
        try:
            with open(path, "rb") as f:
                data = f.read()
        except OSError:
            self.send_error(404)
            return
        ctype = {".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".heic": "image/heic"}.get(
            os.path.splitext(path)[1].lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def read_text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except OSError:
        return ""


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64
    daemon_threads = True
    # On Windows, "reuse address" lets a second Ship Desk listen on the same port next to the first one (both
    # answer, Turn off stops only one). Claim the port for this one alone instead.
    allow_reuse_address = sys.platform != "win32"

    def server_bind(self):
        if sys.platform == "win32" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def make_server(port, handler=Handler):
    return Server(("127.0.0.1", port), functools.partial(handler, directory=ROOT))


# "Turn on" from the page: Windows starts Ship Desk for a shipdesk://start link (like mailto: opens mail). Registered
# for this Windows user only (HKCU, no admin). The command is fixed: the link's own text is never passed on.
LAUNCHER_URL = "shipdesk://start"
LAUNCHER_KEY = r"Software\Classes\shipdesk"


def pythonw():
    """The windowless Python (pythonw.exe) next to the one running this, or on PATH; None when there isn't one."""
    beside = os.path.join(os.path.dirname(sys.executable or ""), "pythonw.exe")
    return beside if os.path.isfile(beside) else shutil.which("pythonw")


def launcher_command():
    """What shipdesk://start runs: Ship Desk in the background (no window), or the .bat when there's no pythonw."""
    pyw = pythonw()
    if pyw:
        return f'"{pyw}" "{os.path.join(HERE, "serve.py")}" --no-browser'
    bat = os.path.join(HERE, "Start Ship Desk.bat")
    cmd = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "cmd.exe")
    return f'"{cmd}" /c start "Ship Desk" /D "{HERE}" "{bat}" --no-browser'


def launcher_registered():
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, LAUNCHER_KEY + r"\shell\open\command") as k:
            return winreg.QueryValueEx(k, "")[0] == launcher_command()
    except (ImportError, OSError):
        return False


AUTOSTART_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
AUTOSTART_NAME = "Ship Desk"


def autostart_enabled():
    """Does Ship Desk start (in the background) when this Windows user logs in?"""
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, AUTOSTART_KEY) as k:
            return bool(winreg.QueryValueEx(k, AUTOSTART_NAME)[0])
    except (ImportError, OSError):
        return False


def set_autostart(on):
    """Add or remove Ship Desk in this user's Windows startup list (Task Manager > Startup apps). Returns ok."""
    try:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, AUTOSTART_KEY) as k:
            if on:
                winreg.SetValueEx(k, AUTOSTART_NAME, 0, winreg.REG_SZ, launcher_command())
            else:
                try:
                    winreg.DeleteValue(k, AUTOSTART_NAME)
                except FileNotFoundError:
                    pass
        return True
    except (ImportError, OSError):
        return False


def register_launcher():
    """Make shipdesk://start start Ship Desk (only when missing or pointing elsewhere). False when it can't."""
    if launcher_registered():
        return True
    try:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, LAUNCHER_KEY) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "URL:Ship Desk")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, LAUNCHER_KEY + r"\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, launcher_command())
        return True
    except (ImportError, OSError):
        return False


# ---------- running in the background (pythonw: no window) ----------

LOG_FILE = os.path.join(SAVE_ROOT, "ship-desk.log")
MAX_LOG_BYTES = 1024 * 1024


class LogFile:
    """The background log: one file that starts again (the old one kept as .old) when it passes MAX_LOG_BYTES, also
    while Ship Desk keeps running for weeks (it used to be checked only at start)."""

    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.f = open(path, "a", encoding="utf-8", buffering=1)

    def write(self, text):
        with self.lock:
            try:
                self.f.write(text)
                if self.f.tell() > MAX_LOG_BYTES:
                    self.f.close()
                    os.replace(self.path, self.path + ".old")
                    self.f = open(self.path, "a", encoding="utf-8", buffering=1)
            except (OSError, ValueError):
                pass  # a log line must never stop Ship Desk
        return len(text)

    def flush(self):
        with self.lock:
            try:
                self.f.flush()
            except (OSError, ValueError):
                pass


def start_log():
    """With no window, what Ship Desk prints (and any error) goes to Saved/ship-desk.log."""
    os.makedirs(SAVE_ROOT, exist_ok=True)
    try:
        if os.path.getsize(LOG_FILE) > MAX_LOG_BYTES:
            os.replace(LOG_FILE, LOG_FILE + ".old")
    except OSError:
        pass
    f = LogFile(LOG_FILE)
    sys.stdout = sys.stderr = f
    print(f"\n--- {time.strftime('%Y-%m-%d %H:%M:%S')} Ship Desk started in the background (pid {os.getpid()})")


def tell(message, hidden):
    """Show a problem: in the window, or (in the background) as a Windows message box, and in the log."""
    print(message)
    if hidden:
        try:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, "Ship Desk", 0x30)
        except (ImportError, AttributeError, OSError):
            pass


def ping(port):
    """Ship Desk's answer on this port ({ok, version, home, ...}), or None when nothing (or something else) answers."""
    import urllib.request
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/ping", headers={"X-Ship-Desk": "1"})
        with urllib.request.urlopen(req, timeout=3) as r:
            data = json.loads(r.read().decode("utf-8"))
        return data if isinstance(data, dict) and data.get("ok") else None
    except (OSError, ValueError):
        return None


def already_running(port):
    """Is Ship Desk itself answering on this port?"""
    return ping(port) is not None


def stop_running(port, any_copy=False):
    """Turn off the Ship Desk on this port if it is this copy (or any copy). Returns a line saying what happened."""
    import urllib.request
    info = ping(port)
    if not info:
        return "Ship Desk wasn't running."
    home = info.get("home")
    # Only this copy (an older Ship Desk doesn't say where it runs from: left on too, unless any_copy).
    if not any_copy and (not isinstance(home, str) or os.path.normcase(os.path.abspath(home)) != os.path.normcase(HERE)):
        return f"Another copy of Ship Desk is running (from {home or 'an older version'}); left on."
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/shutdown", data=b"", method="POST",
                                     headers={"X-Ship-Desk": "1", "Origin": f"http://127.0.0.1:{port}"})
        urllib.request.urlopen(req, timeout=5).close()
    except OSError:
        pass
    for _ in range(40):
        if not already_running(port):
            return "Ship Desk is off."
        time.sleep(0.25)
    return "Ship Desk didn't stop."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--stop", action="store_true", help="turn off this copy of Ship Desk if it is the one running")
    ap.add_argument("--open", default="", choices=["", "phone", "history"], help="open the page at this part (installer)")
    ap.add_argument("--stop-any", action="store_true", help="turn off whichever Ship Desk runs on the port")
    ap.add_argument("--window", action="store_true", help="open the page in its own window, whatever the setting says")
    ap.add_argument("--tab", action="store_true", help="open the page as a browser tab, whatever the setting says")
    a = ap.parse_args()
    hidden = sys.stdout is None  # started with pythonw: no window
    if a.stop or a.stop_any:
        msg = stop_running(a.port, any_copy=a.stop_any)
        if not hidden:
            print(msg)
        return
    if hidden:
        start_log()
    url = f"http://127.0.0.1:{a.port}/"
    page = url + (f"#{a.open}" if a.open else "")  # the browser opens this (url stays the plain address)
    force = "window" if a.window else "tab" if a.tab else""
    try:
        srv = make_server(a.port)
    except OSError:
        if already_running(a.port):
            # Started twice: the first one keeps running; just show the page.
            print("Ship Desk is already running.")
            if not a.no_browser:
                open_page(page, force=force)
            return
        tell(f"Ship Desk couldn't start: another program is using port {a.port}.", hidden)
        sys.exit(1)
    if hidden:
        print(f"Ship Desk is running in the background at {url}  (turn it off with the switch at the top of the page)")
    else:
        print(f"Ship Desk is running at {url}  (close this window to stop it)")
    print(f"Files it makes are saved in {SAVE_ROOT}")
    print("Phone photos: in Ship Desk click \"Phone photos\" at the top.")
    if a.port == DEFAULT_PORT and register_launcher():
        print("Turn off / Turn on: the switch at the top of the Ship Desk page.")
    if a.port == DEFAULT_PORT and autostart_enabled():
        set_autostart(True)  # keeps the startup entry pointing at this copy of Ship Desk
        print("Starts with Windows (untick \"Start with Windows\" at the top of the page to stop that).")
    if a.port == DEFAULT_PORT:
        threading.Thread(target=backup_loop, args=(SAVE_ROOT,), daemon=True).start()
        st = backup_status(SAVE_ROOT)
        if st["on"]:
            print(f"Backs up the Saved folder to {st['folder'] or st['name'] + ' (not found)'} every hour.")
    if not a.no_browser:
        threading.Timer(0.5, open_page, [page, None, force]).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} Ship Desk stopped.")


if __name__ == "__main__":
    main()
