# Storage Optimization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notes stored one key per note with change-only writes, wallpaper images and videos stored as Blobs in IndexedDB, storage reads started from a `<head>` script, and boot timings measured.

**Architecture:** `chrome.storage.local` holds `note_<id>` records plus small metadata. IndexedDB `sein`/`media` holds wallpaper Blobs, shown through object URLs. A preload module (`src/core/preload.js`) starts every boot read in parallel, is shared by both bundles, and is cached on `window.sein_boot`. One-time migrations convert the legacy formats.

**Tech Stack:** Plain JS (ES modules), webpack 5, Vitest + jsdom, Chrome MV3.

**Spec:** `docs/superpowers/specs/2026-12-20-storage-optimization-design.md` (Vietnamese). Read it first.

## Global Constraints

- Prettier style: no semicolons, single quotes, trailing commas, 2-space indent, 120-char lines. Run `yarn lint` and `yarn format` before each commit.
- No new runtime or test dependency. IndexedDB in tests comes from our own `test/helpers/fakeIndexedDB.js`.
- Tests act and assert only through the DOM, `chrome.storage.local`, localStorage, the fake IndexedDB, and recorded requests. They never import `src/` modules.
- An unexpected `console.error` fails a test. A test that expects `logger.error` stubs `console.error` itself.
- Never use `fetch` for data URLs: `fakeFetch` intercepts it. Decode with `atob`, encode with `FileReader`.
- Sync server payloads (`push` body, `pull` query) stay unchanged.
- No visible loading state anywhere, and no deliberate deferral of video or notes.
- Migration deletes legacy data only after the new data has been written (await `set` or the IDB transaction `complete`).
- After any `src/` change, the final task runs `yarn build` (production) and commits `app/js/*.bundle.js`.
- Commit directly to `master`.

## Review Focus

1. **Last keystroke before closing the tab.** The `set` must be issued in the same task as the keyup (microtask flush), not on a timer. Pinned in Task 2: `typing is written without advancing timers`.
2. **Another tab edits note B while this tab edits note A.** Both survive, and this tab never writes B back. Pinned in Task 2: `remote change to another note is applied and not echoed`.
3. **A legacy wallpaper data URL that fails to decode.** The notes migration still completes, the legacy wallpaper keys stay, and `logger.error` is called. Pinned in Task 3: `corrupt legacy data URL keeps legacy keys`.
4. **Restoring a backup over newer local data.** The result equals the backup exactly: notes created after the backup are gone, and media slots not in the backup are cleared. Pinned in Task 4: `restore replaces notes created after the backup`.
5. **An active user slot whose Blob is missing from IndexedDB.** Another active slot is shown, and the broken slot becomes `active: false` and leaves the cache. Pinned in Task 3: `missing media re-picks another slot`.

---

### Task 1: Test harness for per-key storage and IndexedDB

**Files:**
- Create: `test/helpers/fakeIndexedDB.js`
- Modify: `test/helpers/fakeChrome.js` (add `remove`, `writes`)
- Modify: `test/helpers/bootApp.js` (install fake IDB and `createObjectURL`, add `media` option, `app.idb`, `app.objectUrls`)
- Test: `test/harness.test.js`

**Interfaces:**
- Produces:
  - `createFakeIndexedDB(seed?: { [dbName]: { [store]: Map<key, value> } })` returns an object with:
    - `open(name, version)`, which returns a request with `onupgradeneeded`, `onsuccess`, `onerror`, `result`
    - `stores: { [dbName]: { [store]: Map } }`
  - The `db` it opens supports `objectStoreNames.contains(name)`, `createObjectStore(name)`, `transaction(name, mode)`, and `close()`.
  - A transaction has `objectStore(name)` (with `get`, `put(value, key)`, `delete`, `clear`, `getAll`, `getAllKeys`) plus `oncomplete` and `onerror`.
  - Values are stored **by reference**, so Blobs are not cloned. Every callback is fired through `queueMicrotask`.
  - `bootApp({ media: { [slot]: { image: Blob, video: Blob|null } } })` seeds `sein`/`media`. `app.idb` is the `Map` behind `sein`/`media`.
  - `URL.createObjectURL(blob)` returns `blob:sein/<n>` (n counts from 1 per boot). `app.objectUrls` is a `Map<url, blob>`. `URL.revokeObjectURL` is a no-op. Both are restored on teardown.
  - `chrome.storage.local.remove(keys: string|string[])` deletes the keys and notifies `onChanged` with `{ oldValue }` only.
  - `chrome.storage.local.writes` is an array of `{ op: 'set'|'remove', keys: string[] }`, appended on each call.

- [ ] **Step 1: Write failing harness tests** in `test/harness.test.js`:
  - `fake indexedDB stores Blobs by reference`: open `x` v1, create store `s` in upgrade, `put(blob, 1)`, then `get(1)` gives `result === blob`, and `oncomplete` fires.
  - `fake chrome remove notifies onChanged`: after `set({a:1})`, `remove('a')` leaves no `a` in `data`, the listener gets `{ a: { oldValue: 1 } }`, and `writes` equals `[{op:'set',keys:['a']},{op:'remove',keys:['a']}]`.
  - `bootApp seeds media and stubs createObjectURL`: `bootApp({ media: { 3: { image: blob, video: null } } })` gives `app.idb.get(3).image === blob`, and `URL.createObjectURL(blob)` returns `'blob:sein/1'`, recorded in `app.objectUrls`.
- [ ] **Step 2: Run** `yarn test test/harness.test.js`. Expected: the 3 new tests FAIL.
- [ ] **Step 3: Implement** the interfaces above. The existing backup test stubs `URL.createObjectURL` itself and deletes it in `onTestFinished`. Change that test to `vi.spyOn(URL, 'createObjectURL')` so teardown restores the harness stub.
- [ ] **Step 4: Run** `yarn test`. Expected: all tests PASS.
- [ ] **Step 5: Commit** `test: fake IndexedDB, chrome.storage remove and write log`

### Task 2: Notes stored one key per note

**Files:**
- Modify: `src/noter.js` (`fetch`, `save`, `mark`, `chrome.storage.onChanged` handler, workspace-switch save, restore entry point)
- Modify: `test/helpers/bootApp.js` (`storedNotes`)
- Test: `test/noter.notes.test.js`, `test/noter.sync.test.js`, `test/noter.sort.test.js`, `test/modules.test.js`, `test/app.boot.test.js`

**Interfaces:**
- Consumes: Task 1 `chrome.storage.local.remove`, `writes`.
- Produces:
  - Storage key `note_<id>` holds the note object. Keys `notes` and `version` are gone after boot.
  - `noter.save()` keeps its signature and diffs against `noter.saved: Map<id, updatedAt>`.
  - `noter.load(local: object): Promise<void>` builds `noter.notes` from a `chrome.storage.local.get(null)` result, migrating the legacy `notes` array. `noter.fetch()` calls `noter.load(await chrome.storage.local.get(null))`. Task 5 swaps the source for preload.
  - `noter.replaceAll(notes: Note[]): Promise<void>` removes every `note_*` key, resets `noter.saved`, then writes `notes`. Task 4 uses it.
  - `app.storedNotes()` returns the values of the `note_*` keys in key insertion order.

- [ ] **Step 1: Switch `storedNotes`** in `bootApp.js` to read `note_*` keys. Then rewrite every assertion on `data.version` as an assertion on `writes`:
  - "version bumped" becomes "`writes` gained a `set` containing `note_<id>`".
  - "version unchanged" becomes "`writes.length` unchanged since the snapshot".
  
  The affected tests are in `noter.notes.test.js` (lines ~30, ~49, ~67, ~72) and `noter.sort.test.js` (~124, ~129, ~136, ~141). Seeds stay `chromeLocal: { notes, version }`: they now exercise the migration.
- [ ] **Step 2: Rewrite the `cross-tab sync` describe** in `noter.sync.test.js` for per-key changes:
  - `newer note from another tab is applied`: `simulateExternalChange({ note_9000: { newValue: makeNote({id:'9000'}) } })`, then `advance(500)`. `renderedNoteIds()` contains `'9000'`.
  - `remote change with equal or older updatedAt is ignored`: send the same id with `updatedAt` equal to the local one, and then older. The editor text is unchanged.
  - `remote removal removes the note`: `{ note_<id>: { oldValue: note } }` makes `renderedNoteIds()` exclude it.
  - `remote change to another note is applied and not echoed`: type into A, then simulate B with a newer `updatedAt`. Both are rendered, and no later `writes` entry contains `note_<B>`.
  - `non-local namespace is ignored`: keep this test.
- [ ] **Step 3: Add new tests** in `noter.notes.test.js`:
  - `boot migrates the legacy notes array`: seed `{ notes: [a, b], version }`. After boot, `data.notes` and `data.version` are `undefined`, `storedNotes()` equals `[a, b]`, and `writes` shows the `set` before the `remove(['notes','version'])`.
  - `migration keeps the newer of array and key`: seed `notes: [a]` and `note_<a.id>` with a newer `updatedAt`. The stored note is the key's version.
  - `typing writes only the edited note`: with 3 notes, type into one. The last `writes` entry is `{op:'set', keys:['note_<id>']}`.
  - `typing is written without advancing timers`: type, then check `storedNotes()` straight away (only `flush` microtasks, no `advance`).
  - `deleting an empty note removes its key`: last `writes` is `{op:'remove', keys:['note_<id>']}`.
  - `mark bumps updatedAt`: after `note_mark`, the stored `updatedAt` is `Date.now()`.
- [ ] **Step 4: Run** `yarn test`. Expected: the new and rewritten tests FAIL. Other tests may fail only on `storedNotes`.
- [ ] **Step 5: Implement in `src/noter.js`.**

  `save()`:

  ```js
  // Compare with what was last written: write notes whose updatedAt changed, remove notes that are gone.
  // Batched once per microtask, so one event writes once.
  ```

  - Collect the `set` object and the `remove` list in a `queueMicrotask` callback guarded by a `scheduled` flag.
  - Update `noter.saved` when the write is issued.
  - Keep `noter.call.push.execute(noter.push)` on every `save()` call.

  `onChanged` handler (keep the `sync` throttle):
  - Handle only keys starting `note_`.
  - Apply a change when `!local || newValue.updatedAt > local.updatedAt`, and set `noter.saved` to the incoming `updatedAt`.
  - When there is no `newValue`, drop the local note and `noter.saved` entry.
  - Render when any change was applied.

  `mark` sets `note.updatedAt = Date.now()`. Delete `noter.version`.
- [ ] **Step 6: Run** `yarn test`. Expected: all tests PASS.
- [ ] **Step 7: Commit** `feat(noter): store each note under its own key and write only changed notes`

### Task 3: Wallpapers as Blobs in IndexedDB

**Files:**
- Create: `src/core/media.js`, `src/core/dataUrl.js`
- Modify: `src/wallpaper.js`, `src/setting.js` (upload, preview, `pickFile`)
- Test: `test/modules.test.js` (wallpaper and settings describes)

**Interfaces:**
- Consumes: Task 1 harness (`media` option, `app.idb`, `app.objectUrls`).
- Produces:
  - `media` (default export of `src/core/media.js`), on DB `sein` v1, store `media`, out-of-line keys:
    - `get(slot: number): Promise<{image: Blob, video: Blob|null}|undefined>`
    - `put(slot: number, value): Promise<void>` (resolves on transaction `complete`)
    - `all(): Promise<Map<number, value>>`
    - `clear(): Promise<void>`
    - It opens the DB lazily on the first call, so boots that never touch media never open IndexedDB.
  - `dataUrlToBlob(dataUrl: string): Blob` decodes with `atob`. `blobToDataUrl(blob: Blob): Promise<string>` uses `FileReader`. Both live in `src/core/dataUrl.js`.
  - Metadata `chrome.storage.local.wallpapers[i]`:
    - default slot: `{ url, video, active? }`, for example `{ url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }`
    - user slot: `{ media: true, editbale: true, active? }`
    - placeholder: `{ url: 'img/placeholder.png', editbale: true }`
    - No `wallpaper_videos_*` keys remain.
  - Cache `storage.wallpapers` holds the active slots only, each `{ slot: i, ...meta }`.
  - `wallpaper.migrate(local: object): Promise<void>`: idempotent, converts the legacy metadata and `wallpaper_videos_*` keys.
  - `wallpaper.show(pick, mediaPromise)` paints `#wall` and `#wall_video`. Task 5 calls it with preloaded values.

- [ ] **Step 1: Update and add tests.**
  - `first boot seeds wallpapers…` expects:
    - the new default metadata
    - no `wallpaper_videos_*` keys
    - `ls('wallpapers')` equal to `[{ slot: 0, url: 'img/w0.jpg', video: 'video/w0.mp4', active: true }]`
    - `#wall_video source` src `video/w0.mp4` **without advancing timers** (no `setTimeout` deferral)
  - `toggles…` tests: expected cache entries gain `slot`.
  - `uploads an image…`:
    - wait for `wallpapers[3].media === true`
    - `app.idb.get(3).image` is the picked `File`, and `video` is `null`
    - the tile background contains a `blob:sein/` URL
    - the cache is unchanged
  - New tests:
    - `boot shows a user slot from IndexedDB`: seed `media: {3: {image, video}}` and a cache of `[{slot:3, media:true, active:true}]`. `#wall` uses `objectUrls` for the image, and `source` src is the video's object URL.
    - `missing media re-picks another slot`: cache `[{slot:3,media:true,active:true},{slot:0,url:'img/w0.jpg',video:'video/w0.mp4',active:true}]` with an empty IDB, and `Math.random` stubbed to pick slot 3. Expect `#wall` shows `img/w0.jpg`, `wallpapers[3].active === false`, the cache has only slot 0, and one `console.error` (stub it).
    - `boot migrates legacy wallpapers`: seed legacy metadata (`video: 0` numbers, slot 3 with an image `data:` url and `video: 3`), `wallpaper_videos_0: 'video/w0.mp4'`, `wallpaper_videos_3: <video data URL>`, and a legacy cache. Then expect:
      - `wallpapers[0].video === 'video/w0.mp4'`
      - `wallpapers[3]` is `{ media: true, editbale: true, active: … }`
      - `app.idb.get(3)` has Blobs of the right `type` and bytes
      - no `wallpaper_videos_*` keys
      - the cache is rebuilt with `slot`
    - `corrupt legacy data URL keeps legacy keys`: `url: 'data:image/png;base64,%%%'`. The legacy keys stay, notes still migrate, and `console.error` is called once.
- [ ] **Step 2: Run** `yarn test test/modules.test.js`. Expected: the new and updated tests FAIL.
- [ ] **Step 3: Implement.**

  `wallpaper.boot`:
  - If the cache is legacy (any entry without `slot`), `await wallpaper.migrate(await chrome.storage.local.get(null))` and then pick.
  - Otherwise pick at once.
  - Default slot: set the image and the video `<source>` immediately (`type: 'video/mp4'`).
  - User slot: `media.get(slot)`, then object URLs (source `type` is `video.type`).
  - Missing value: deactivate the slot in metadata and cache, `logger.error`, and re-pick from the rest of the cache.

  Migration order: decode, `media.put` (awaited), `set` metadata, rewrite the cache, `remove` the `wallpaper_videos_*` keys.

  `setting.js`:
  - `pickFile(null, cb)` hands over the `File` without reading it.
  - Image upload: `media.put(index, { image: file, video: null })`.
  - Video upload: poster from `canvas.toBlob(resolve, 'image/webp', 0.8)`, drawn at `scale = Math.min(1, holder.w_w / videoWidth, holder.w_h / videoHeight)`, then `media.put(index, { image: poster, video: file })`. The poster video still uses an object URL instead of a data URL.
  - Metadata `{ media: true, editbale: true, active }`.
  - `setting.render` fills user-slot previews from `media.all()`.
- [ ] **Step 4: Run** `yarn test`. Expected: all tests PASS.
- [ ] **Step 5: Commit** `feat(wallpaper): keep wallpaper images and videos as Blobs in IndexedDB`

### Task 4: Backup and restore, with restore replacing everything

**Files:**
- Modify: `src/setting.js` (`setting_backup`, `setting_restore`)
- Test: `test/modules.test.js`

**Interfaces:**
- Consumes: Task 2 `noter.replaceAll`, Task 3 `media.all`, `media.clear`, `media.put`, `blobToDataUrl`, `dataUrlToBlob`.
- Produces: the backup file `{ local, storage, media: { [slot]: { image: dataUrl, video: dataUrl|null } } }`.

- [ ] **Step 1: Write tests.**
  - `backup includes IndexedDB media as data URLs`: seed `media: {3: …}`. `data.media['3'].image` matches `^data:image/png;base64,`.
  - `restore replaces notes created after the backup`: boot with note X, restore `BACKUP_FIXTURE`. `data.note_<X>` is `undefined`, and `data.notes` equals the fixture notes (the legacy array, migrated on reload).
  - `restore clears media not in the backup`: seed `media: {5: …}`, restore a backup without `media`. `app.idb.size === 0`.
  - `restore writes backup media`: a backup with `media['3']` puts a Blob of that type into `app.idb.get(3)`.
  - Keep the existing restore and backup tests.
- [ ] **Step 2: Run** `yarn test test/modules.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**

  Restore order:
  1. `remove` every `note_*`, `notes`, `version` and `wallpaper_videos_*` key.
  2. `media.clear()`.
  3. Write `storage` into localStorage.
  4. `set(local)`.
  5. Put each `media` entry.
  6. For a top-level `notes` (very old format), call `noter.replaceAll(notes)`.
  7. Alert, then reload.

  Backup awaits `blobToDataUrl` for each slot.
- [ ] **Step 4: Run** `yarn test`. Expected: all tests PASS.
- [ ] **Step 5: Commit** `feat(setting): backup includes wallpaper media, restore replaces everything`

### Task 5: Early reads from `<head>` and boot timings

**Files:**
- Create: `src/core/preload.js`, `src/boot.js`
- Modify: `webpack.config.js` (entry `boot: './src/boot.js'`), `app/index.html` (`<script src="js/boot.bundle.js"></script>` as the last child of `<head>`), `src/core/util.js` (`util.mark`), `src/index.js`, `src/noter.js`, `src/wallpaper.js`
- Test: `test/app.boot.test.js`

**Interfaces:**
- Consumes: Task 2 `noter.load`, Task 3 `wallpaper.show`, `media.get`.
- Produces:
  - `preload(): { cache, pick, local: Promise<object>, media: Promise|null }`, memoized on `window.sein_boot`.
    - `pick` is `undefined` when the cache is legacy or empty.
    - `media` is non-null only when `pick.media`.
  - `util.mark(name: string): void` calls `performance.mark?.(name)` and `logger.debug('perf:', name, performance.now().toFixed(1))`.
  - Marks: `sein:start` (preload), `sein:notes-data`, `sein:notes-rendered`, `sein:wall-media` (user slot resolved), `sein:video-playing` (first `playing` event of `#wall_video`).

- [ ] **Step 1: Write tests** in `test/app.boot.test.js`:
  - `boot reads chrome.storage.local once`: spy `chrome.storage.local.get` before import. It must be called exactly once, with `null`, during boot.
  - `debug log reports boot marks`: with `config.log_level: 'debug'`, `console.log` / `console.debug` (whichever `logger.debug` uses) is called with `'perf:'` and `'sein:notes-rendered'`.
- [ ] **Step 2: Run** `yarn test test/app.boot.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `src/boot.js` is just `preload()`.
  - `index.js` calls `preload()` (which reuses `window.sein_boot` when the head bundle ran).
  - `noter.fetch` consumes `preload().local`.
  - `wallpaper.boot` consumes `pick` and `media`, and falls back to the Task 3 legacy path when `pick` is `undefined` and the cache is legacy.
  - Delete `window.sein_boot` in `bootApp` teardown.
- [ ] **Step 4: Run** `yarn test`. Expected: all tests PASS.
- [ ] **Step 5: Commit** `perf: start storage reads from a head script and mark boot timings`

### Task 6: Docs, build, and checking it by hand

**Files:**
- Modify: `CLAUDE.md` (sections "Two storage layers" and "Noter": `note_<id>` keys, the `saved` diff, the IndexedDB `media` store, preload, migrations, how restore works)
- Modify: `app/js/index.bundle.js`, `app/js/boot.bundle.js` (build output)

- [ ] **Step 1: Update `CLAUDE.md`** to match the code.
- [ ] **Step 2: Run** `yarn lint`, `yarn format` and `yarn test`. Expected: no lint errors, all tests PASS.
- [ ] **Step 3: Run** `yarn build`. Expected: `app/js/index.bundle.js` and `app/js/boot.bundle.js` are written without errors.
- [ ] **Step 4: Check by hand** (the user does this in Chrome: load `app/` unpacked and reload). Confirm:
  - old notes and wallpapers survive the first boot
  - a video upload plays immediately on the next tab
  - with `log_level: 'debug'` the console shows the `perf:` marks

  Report the numbers: they decide whether the notes snapshot is needed.
- [ ] **Step 5: Commit** `docs, build: storage optimization` with the bundles.
