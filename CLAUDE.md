# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

SEIN is a Manifest V3 Chrome extension that overrides the New Tab page (`chrome_url_overrides.newtab` → `app/index.html`). It shows a random wallpaper (image + optional video), top sites/bookmarks, and draggable sticky notes organized into workspaces, with optional sync to a remote server. Plain JavaScript (no TypeScript, no framework), no background service worker, no content scripts.

## Commands

```bash
yarn dev      # webpack --watch, development mode (inline source maps)
yarn build    # production bundle
yarn lint     # eslint . --fix
yarn format   # prettier --write .
yarn test     # vitest run (jsdom)
yarn coverage # tests + V8 coverage of src/ (text summary, HTML in coverage/)
```

`yarn test` runs the Vitest + jsdom suite in `test/`. The tests are characterization tests: they pin the current behavior as a safety net for refactoring. Each test boots the real app through `test/helpers/bootApp.js`, which loads the markup of `app/index.html`, installs fake `chrome` (`fakeChrome.js`), `fetch` (`fakeFetch.js`) and `indexedDB` (`fakeIndexedDB.js`) objects with fake timers, stubs `URL.createObjectURL`, and imports `src/index.js`. The fake IndexedDB keeps Blobs by reference (no structured clone) and calls back on microtasks. The `media` seed option of `bootApp` pre-fills the `media` store, and `chrome.storage.local.writes` records each `set`/`remove` (`{ op, keys }`) so tests can check which keys were written. Tests act and assert only through the DOM, `chrome.storage.local`, localStorage, the fake IndexedDB and recorded requests, and never import internal modules, so internals can change freely. Behavior that looks like a bug but is pinned as-is carries a `// CURRENT BEHAVIOR:` comment. jsdom under Vitest has no `window.<id>` named access, so `bootApp` defines those getters itself. An unexpected `console.error` (the app's `logger.error`) fails the test (`test/helpers/setup.js`); a test that expects one stubs `console.error` itself. `test/harness.test.js` checks the harness against browser behavior the app relies on.

To try changes by hand, load the `app/` directory as an unpacked extension in `chrome://extensions` and reload it after a build.

Webpack bundles `src/index.js` into `app/js/index.bundle.js` and `src/boot.js` into `app/js/boot.bundle.js`. The bundles are committed on purpose, so that a fresh `git clone` can be loaded as an extension without building. After changing anything in `src/`, run `yarn build` (production, not `dev`) and commit the updated bundles together with the source change.

Prettier style: no semicolons, single quotes, trailing commas, 2-space indent, 120-char lines.

## Architecture

- **`app/`** is the extension as loaded by Chrome: `manifest.json`, `index.html` (all markup), `css/index.css`, and the default images and videos.
- **`src/index.js`** is the entry point. It sets the global `window.holder` (viewport size plus `code_tables` text-expansion snippets), starts the storage reads (`core/preload.js`, unless the head script already did), boots `wallpaper`, `noter` and `bookmark`, mounts the click emitter, and merges defaults into `storage.config`. `setting.js` and `waver.js` run on import.
- **DOM access by element id**: modules reach elements as `window.<id>` (for example `window.btn_switch_workspace`, `window.modal_content`, `window.wall`), so ids in `index.html` are effectively the API. Renaming an id means updating the JS.
- No built-in prototypes are extended: use `classList` and the standard DOM APIs.
- ESLint (`.eslintrc.js`) uses the browser env and declares `holder` and `chrome` as globals.

### Event flow

- `core/event.js` is a minimal pub/sub (`on`, `emit`, `next`, where `next` emits on a `setTimeout`).
- `core/emitter.js`: the `click` emitter uses one delegated body click listener and walks up to 5 parents looking for a `click-emit="name:payload"` attribute, then calls `event.next(name, payload, { target, domEvent })`. A payload that starts with `?` is parsed as a query string into an object. UI actions are wired this way: add `click-emit` in HTML, then handle it with `event.on('name', ...)` in a module (for example `note_remove`, `noter_add`, `noter_switch_workspace`, `setting_open`).

### Storage layers

Keep these apart:

- **`core/storage.js`** is a `Proxy` over `window.localStorage` with JSON serialization (`storage.config`, `storage.workspace`, `storage.pull_date`, `storage.push_date`, `storage.wallpapers`, `storage.last_clear_trash`). It is synchronous. `storage.config` is the user JSON config edited in the settings panel (`log_level`, `number_of_workspace`, `sync_url`). `storage.wallpapers` is a small cache of the active wallpapers only; each entry carries its `slot` index, so boot picks one synchronously.
- **`chrome.storage.local`** (with `unlimitedStorage`) holds small or shared data: one `note_<id>` key per note, and `wallpapers`, the 12-slot metadata list. A default slot is `{ url, video, active }` (file paths); a user slot is `{ media: true, editbale: true, active }`. There are no `notes`/`version` keys and no `wallpaper_videos_N` keys any more (that is the legacy format, see Migrations).
- **IndexedDB** (`core/media.js`): database `sein`, object store `media`, key is the slot number, value `{ image: Blob, video: Blob | null }`. Wallpaper media is kept as Blobs and shown through `URL.createObjectURL`. The database opens on first use. `core/dataUrl.js` converts between Blob and data URL (`atob` and `FileReader`, never `fetch`, which the tests intercept).

### Boot and preload

- `src/boot.js` is a second webpack entry (`app/js/boot.bundle.js`) loaded by a `<script>` in the `<head>` of `index.html`, before the body is parsed. It calls `core/preload.js`, which picks the wallpaper from the localStorage cache and starts, in parallel, `chrome.storage.local.get(null)` and (for a user slot) `media.get(slot)`. The promises are memoized on `window.sein_boot`; `index.js` calls the same function, which reuses them or, when there is no head script (tests), starts them itself.
- No loading state and no deliberate deferral: a default wallpaper's image and video are assigned straight from their file paths, a user slot's as soon as its Blob is read. If a user slot has no media, `logger.error` is written, the slot is set `active: false` in cache and metadata, and another slot is picked.
- **Perf marks**: `util.mark` calls `performance.mark` (`sein:start`, `sein:notes-data`, `sein:notes-rendered`, `sein:wall-media`, `sein:video-playing`) and, when `storage.config.log_level` is `debug`, logs `perf: <name> <ms>` to the console. The numbers decide whether a synchronous notes snapshot in localStorage is worth adding (not built).

### Migrations (one time, idempotent, at boot)

Legacy data is deleted only after the new data is written, so a tab closed halfway just reruns the migration.

- **Notes**: a `notes` array in `chrome.storage.local` is written out as `note_<id>` keys, then `notes` and `version` are removed. If both formats exist, the copy with the newer `updatedAt` wins. The notes are rendered before these writes; if a write fails, `logger.error` is written, the legacy keys stay and the next boot retries.
- **Wallpapers** (`wallpaper.migrate`): `url` and `wallpaper_videos_N` values that are `data:` URLs are decoded to Blobs and put in IndexedDB (after the transaction completes), the metadata and cache are rewritten, and last the `wallpaper_videos_N` keys are removed. Video file paths move into the metadata. Legacy is detected from the stored data: a missing cache or a cache without `slot` entries makes boot read the stored metadata first; otherwise the check runs in the background after the first paint. Each slot is decoded on its own: a slot with a corrupt data URL is logged and left exactly in its legacy form (metadata entry and `wallpaper_videos_N` key, so it is retried every boot), while the other slots migrate and only their legacy keys are removed.

### Backup and restore (`setting.js`)

- Backup file: `{ local, storage, media }`: all of `chrome.storage.local`, all of localStorage, and the IndexedDB slots as data URLs.
- Restore replaces everything. The file is parsed and its media decoded first (an invalid file alerts and touches nothing). Then the `note_*`, `notes` and `version` keys are removed; when the backup has `local` or `media`, the `wallpaper_videos_*` keys are removed and the `media` store is cleared too (a notes-only backup leaves wallpapers and media untouched). `storage` and `local` are written, the media is put, and the page reloads. Older backups (`local.notes` array, `wallpaper_videos_N` data URLs) restore as they are, and the migrations convert them on the next boot. A top-level `notes` backup is written straight away through `noter.replaceAll` as `note_<id>` keys.

### Noter (`src/noter.js`, the bulk of the logic)

- `noter.notes` is the in-memory array. Every change MUST set `note.updatedAt = Date.now()` (`mark` included) and call `noter.save()`. `noter.saved` is a `Map` of `id -> updatedAt` of the last write; `save` schedules one flush per microtask (no debounce, so no text is lost when a tab closes), which `set`s each `note_<id>` whose `updatedAt` differs from `noter.saved` and `remove`s the keys of notes that are gone. If a write rejects, `logger.error` is written and the affected `noter.saved` entries are rolled back, so the next save retries them. A change without an `updatedAt` bump is never written. `save` also schedules the debounced `push`.
- **Cross-tab sync**: `chrome.storage.onChanged` is read per `note_*` key (throttled by `noter.call.sync`). A new value is applied only when the note is new locally or its `updatedAt` is strictly newer than the local one (so a tab's own writes are ignored); `newValue === undefined` removes the note only when its id is in `noter.saved` (guards against the echo of a restore). Applying also updates `noter.saved`, so the tab does not write it back. The current workspace re-renders when something changed.
- **Remote sync**: `storage.config.sync_url` has the form `<url>#<secret>`, and the secret is sent as the `X-Secret` header. `push` POSTs notes with `updatedAt > push_date`. `pull` GETs `?date=<pull_date>&exclude=id:updatedAt,...` (limited by `pull_cooldown`, 10s) and merges by newest `updatedAt`. Any change that should propagate must bump `updatedAt`. Sorting does this too (`sort` bumps `updatedAt` through `touch`).
- **Workspaces**: `note.workspace` is a number, and `storage.workspace` is the current one. `-1` is the trash: removing a non-empty note moves it there with `removeAt`, and `clearTrash` purges entries older than 30 days.
- `noter.sort` is a bin-packing layout for the current workspace's notes, triggered by `btn_sort_note` (click, or drag to set the area). It trims blank space at both ends of each note, gives each note just the height its text needs (no scrollbar, no blank space below; up to the screen height), and may resize notes by up to 20% of their width and 30% of their height (never so small that the text scrolls) to fill the holes; while a note is resized, `baseW`/`baseH` keep the size the user gave it, which sort resizes around and a manual resize resets.
