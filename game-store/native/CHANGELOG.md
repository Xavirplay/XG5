# Native app changelog

## 0.7.0

- The catalogue now lives in an **XG5** folder on Homebrew (`/data/homebrew/XG5`, or beside the app):
  `games.json`, its config files, `catalog/part-0..3.json` and the image pack under `Images/`. The
  app's own `/data/XG5` keeps only queue, logs and cache.
- Every launch opens with two choices after the video: **Update from GitHub** downloads the newest
  catalogue into that folder and saves it for later launches, **Continue with Local** uses what is
  there. The store never contacts GitHub at boot.
- Images load from the image pack on disk (covers/heroes/logos); the engine accepts absolute image
  paths, so art no longer needs the network. The pack is a separate download.
- The ArvanCloud catalogue host is gone.
- Release builds ship `XG5-Catalog.zip` (the XG5 folder) and `XG5-Images.zip` (its Images folder).

## 0.6.2

- PS5 packages install again: the installer accepted only the PS4 `\x7FCNT` header and refused every
  PS5 `\x7FFIH` file as "not a PKG"; the archive check now recognises it too.
- A package the feed names `.binary` is published to `homebrew/` as `.pkg`, and Install PKG renames
  an older `.binary` before installing, so nothing needs re-downloading.
- The Downloads row offers Install PKG for a package that was never published instead of sending
  the person to the game page.
- Reopening Files or a second game page no longer freezes: the ShadowMount probe returned a cached
  boolean where every caller expected a promise.

## 0.6.1

- The catalog's JSON is served from an ArvanCloud bucket, so the store opens on networks that block
  GitHub Pages; the cover art still comes from GitHub.

## 0.6.0

- The catalog is kept on the console: the first launch downloads it with the covers, and every
  later launch opens the store from disk without a request. Settings has **Update catalogue**,
  which compares the host's version and downloads only when it changed.
- The catalog moved to the new host; cover, hero and logo addresses follow it.
- Apps (MihawkOS, EVO Player, …) resolve their newest release straight from GitHub, so their
  download button works on the static catalog host.
- Each source link states its download size again; single-file releases take the feed's total.
- The PKG flow: an extracted game's package is moved to `homebrew/` and the download counts as
  finished; **Install PKG** is a separate choice, and the archives stay for a manual extract.

## 0.5.6

- Scrolling to the last game no longer freezes: the library asked for another row batch at the end
  of a finished list and re-rendered the grid without ever stopping.
- The filters name the main source TOP2D, as the download box already did, instead of "Source 1".
- The catalog loads on a slow link: the startup fetch accepts a compressed answer (the file is about
  7x smaller gzipped) and waits 40 s instead of 15 before offering Retry.

## 0.5.5

- The download box groups its links under their source: a Top2D header with its links, then a
  P30Day header with its own. Each source's best link comes first, and the site name is no longer
  repeated on every row.
- Under the space box, the sheet lists the DLC a game page names ("Premium Edition DLC content
  included") when the chosen link carries it.
- A set volume is checked against the size the server states before it counts as done: a transfer
  the host cuts short fails that volume and is fetched again instead of passing, so a set no longer
  downloads to the end and unpacks as a partial game. Extraction also refuses a set whose volume on
  disk is shorter than measured.
- Resume forgets the link a job failed with, so a dead or mistyped link is resolved again from the
  catalog instead of being retried forever.
- Versions a source states for its uploads (base, update, backport, DLC) are shown on the rows.

## 0.5.4

- A set whose parts unpack into a single 7z now extracts that archive too, after the parts go, and
  publishes the game. A previous build stopped at "extracted" because the engine's own receipt in
  the folder hid the archive from the check.
- Search no longer crashes when a query matches nothing. The no-match panel used a genre list that
  only existed on the suggestions screen, so it threw as it rendered and the screen stopped; it
  builds its own list now.
- Scheduled downloads read the console's timezone setting. They were running on UTC, so a window set
  for local time opened hours late, and a launch already inside the window starts its paused
  downloads now.

## 0.5.3

- The schedule now uses the console's local time. It was comparing against UTC, so a window set for
  19:32 never opened; the engine was reporting an offset of zero.
- Everything the app owns lives in one folder, `/data/XG5`: queue, state, downloads, cache and logs.
  The first launch of this build moves the old folders and removes them; `/data/homebrew` stays where
  ShadowMount expects it.
- Downloads and installed images are named after the game instead of a set id, so a resumed set and
  the homebrew image are recognisable. A repeated name gets ` - 2`.
- Search no longer freezes when a query matches nothing; every settled query writes one log line.
- A download that finishes with no size and no hash keeps its resume checkpoint instead of cleaning
  it up, so a connection that closes early cannot pass as done.
- "Overdrive" naming is gone from the app: logs, update check, background folder, image label.

## 0.5.2

- Scheduled downloads work again: the schedule asked for a Date object the engine does not provide,
  so it never started. It now reads the console clock the engine exposes.
- The schedule is a keypad instead of six cycling rows: Start at and Stop at open a pad, four digits,
  Apply. Turning the switch on inside its window starts paused downloads at once, and off stops them.
- A drive unplugged and plugged back in resumes its paused download while the task's own files are on
  it: the console gives a drive a new device number every time, which used to read as another disk.
- Catalog files load one at a time behind the cover traffic, so the transport's 8-request cap no longer
  drops a game's releases and page.
- The picture loader no longer writes through a missing connection slot: the crash that closed the app
  while covers loaded (fault address 8, thread img-fetch).
- Logs say more: version, console model, firmware, language and free memory at boot; the queue's job
  count; the screen the person is on; the schedule's state and when its window opens and closes.

## 0.4.1

- Fixed the crash and freeze when Download was pressed on a game page: the space box beside the
  source sheet used a missing name, which killed the page's UI. This was in the first 0.4.1 build.
- Extracted names are cleaned before anything installs: the source site's file names ride with
  invisible characters and site tags, so every extracted file and folder comes out as plain letters,
  digits, dot, dash and underscore — the console installs from a clean path.
- A compressed download that cannot be extracted for lack of drive space now says so: the engine's
  failure reaches the row, which explains the shortfall and offers Retry — extracting and installing
  once space is free. It never again ended in a row that said extracted.
- The usage count loses its Settings switch: it is simply on, as it always was by default. The
  counter's row and behavior are unchanged.

## 0.4.0

- The app updates itself: at every launch it checks the GitHub releases, and a newer tag offers a
  pop-up with a download button, a progress bar and a hash check against GitHub's own digest. An
  image install swaps the new exFAT over the old one in place — nothing by hand in folders — then
  asks to close the app so it reopens on the new version.
- Settings gained the project's GitHub page row: the readme, releases and issues open in the
  console's browser.
- The sticks split jobs: R3 scrolls a page on every screen, and its hint joins every screen's bar
  and never vanishes; L3 reloads the catalog from GitHub on the library — the bar says so there
  too — and a failed reload keeps the one on screen.
- Package installs write their whole lifecycle to the log — the console taking the content,
  reporting it playable, or refusing with its own error code — so a failed update is no longer
  invisible.
- Download screens stop hitching under a full download: the queue's progress saves run at a third
  of the rate, and a finished part of a set no longer forces a synchronous disk sync on the
  screen's thread, where the saturated disk made it stall for over 100 ms.
- The boot logs the step just before the display opens, so a console that crashes in the GPU
  initialization says so instead of dying silently.
- The counter moves into the controller legend's open side with a green online dot: "People
  online" refreshes every five minutes, the all-time "Total used" an hour later, and opening the
  app reads both fresh. The counter answers on the store's own domain, where a landing page and a
  `/stats` page carry the same numbers, and an all-time count is one per network address, so a
  reinstall does not raise it.
- Background downloads: a Settings switch hands file downloads to a helper process the app
  spawns through the payload loader, so closing the app or playing a game leaves them running.
  The helper is the app's own downloader — the same checkpoints, resumed by the app when it
  opens — and it talks to the app through plain files. Off unless turned on.
- Show how many stores are online and how many have ever been used: the app pings the store's own
  counter with a random install id and nothing else, on unless turned off in Settings → Usage
  count, and every answer that fails is silent.
- Keep a pause honest: the row holds its count instead of dropping to zero, and
  the engine's checkpoint also saves how far into each unfinished range the
  download reached, so Resume fetches the missing tails instead of discarding
  up to a connection's worth of written data per range.
- Take every Rootz and AkiraBox source out of the catalog, however a feed spells
  or wraps the link, so a re-import cannot bring them back. A game left with no
  other source leaves the store. A download of theirs saved by an earlier
  version opens in the browser.
- Delete partials, archives, extracted games and the update's leftovers off the
  render thread, so Cancel, Restart, Delete from disk and Files no longer freeze
  the screen for seconds on a large file. A task reads Deleting files until its
  delete ends; a delete that fails keeps the task with the reason. Needs PS5
  React with `FileSystem.removeAsync`.
- Show English text when a language file cannot be read, as on a console where
  the runtime pointed the app folder at another sandbox: English now ships in
  the bundle, and the screen showed raw message keys.
- Mark a finished image installed once ShadowMount's game list shows it, at
  launch and on the Downloads screen and game page, instead of leaving it Ready
  to install. Its row's X takes it off the list without deleting the game, and
  an installed game's page offers Remove from queue and Delete from disk, which
  uninstalls the title ShadowMount registered and keeps the files of an installed
  game whose uninstall it refuses.
- Treat any HTTP answer from ShadowMount's API as running, and ask again on the
  next screen after a failed probe instead of reusing it for 30 seconds.
- Store mode 0777 for every release ZIP entry for manual installation. In-app
  updates also open the existing install root without traversing retained files.

- Validate captured Vikingfile links using a one-byte GET and checked storage
  redirects instead of HEAD. Report capture phases and memory-read failures.
- Hand validated captures directly to the native downloader without a second
  HEAD request. Preserve visible recovery for storage/queue-save handoff failures.

- Capture a selected Vikingfile file URL after the user's browser verification;
  validate its name, type and size, then start immediately. Show verification
  instructions with shimmer and retain manual link entry on failure.

- Downloads typed `binary` (no extension in the catalog) are routed by their bytes:
  archives are extracted, PKGs and images move to where they belong. An archive
  whose first headers need more than the console's 64 MiB decoder budget stops
  within seconds of starting.
- Expired page-host links are resolved again and the partial continues; a hand-entered
  link continues a partial too. Servers without strong ETags resume.
- Verified extractions delete their archive or volumes; Delete from disk removes a
  job's whole tree. Archives reserve room to extract, sets estimate theirs per volume.
- Resuming a set skips finished volumes, and finished downloads without an expected
  hash are no longer read back to hash them.
- The download that was running when the app closed resumes when it opens again.

- Scroll the whole catalog instead of paging it: browse and search render
  results through `VirtualList`, which keeps only the rows around the viewport
  and focus mounted, and browse loads eight more rows as focus nears the end.

- Load all store artwork by URL at runtime instead of baking it into the
  eboot (46 MB to 32 MB): covers, heroes, logos and screenshots for every
  catalog entry with art, not only a 14-game selection. The spotlight prefetches
  the next slide's art and the gallery its other shots.
- Accept Orbit schema-1 release envelopes and its complete v0.7.0 catalog.
  Preserve existing release IDs for the compatible Archive.org ordering, retain
  genre metadata, and reject browser-only Vikingfile sources from native downloads.

- Recover published files after interrupted queue saves through native completion
  receipts and full SHA-256 verification. Add explicit restart-from-zero and
  removal of paused/failed tasks, preserving final files and releasing queue slots.

- Replace simulated installation with real native downloads, persistent release
  queue, pause/resume, source and storage selection, and actionable failures.
- Import complete Orbit/Spectrum catalogs while retaining format/version variants
  and separate add-on entries. Keep artwork bounded and paginate catalog/search.
- Route image formats to ShadowMount roots and packages/archives to staging
  directories. Expose capability-checked ShadowMount rescan after download.
  Installation and extraction remain external, and completion no longer claims
  the game is installed or ready to launch.
