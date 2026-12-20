# Note Images and Workspace Loading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Images pasted into notes are stored as Blobs in IndexedDB and only referenced from `msg`. Boot reads only the current workspace's notes, plus their images in parallel, using a synchronous localStorage index.

**Architecture:**
- IndexedDB database `sein` goes to version 2 and gains an `images` store, keyed by SHA-256 hex.
- `msg` holds `<img data-img="<hash>">`. Renders attach object URLs, and a serializer strips `src`.
- A per-note localStorage index `i:<id>` = `{ w, u, img?, r? }` drives:
  - boot (`get` of exact keys),
  - background prefetch of the other workspaces,
  - loading the trash on demand,
  - push / pull / clearTrash.
- `chrome.storage.local` stays the source of truth.

**Tech Stack:** Plain JS (ES modules), webpack 5, Vitest + jsdom, Chrome MV3 (min version 130).

**Spec:** `docs/superpowers/specs/2026-12-20-note-images-and-workspace-loading-design.md` (Vietnamese, binding). It builds on `docs/superpowers/specs/2026-12-20-storage-optimization-design.md`, which is already implemented. Read `CLAUDE.md` for the current design.

## Global Constraints

- Prettier: no semicolons, single quotes, trailing commas, 2-space indent, 120-char lines.
  - Run `yarn lint`.
  - Run prettier only on the files you touched. `yarn format` rewrites unrelated files, so never commit those.
- No new dependencies.
- Tests act and assert only through the DOM, `chrome.storage.local` (`data`, `writes`), localStorage, the fake IndexedDB (`app.idb` and the new `app.images`), `app.objectUrls` and recorded requests. They never import `src/`.
- An unexpected `console.error` fails a test.
  - A test that expects `logger.error` stubs `console.error`.
  - `logger.warning` uses `console.warn`, which is not trapped.
- Never use `fetch` for data URLs. Use `src/core/dataUrl.js`.
- Sync server payload format is unchanged: pushed notes carry their images as `<img data-img="h" src="data:...">` in `msg`.
- Ordering guarantees:
  - An image `put` completes before any note referencing it is written.
  - `i:<id>` is written only after that note's `set` resolves, and deleted only after its `remove` resolves.
  - `flush` removes only notes in an explicit `deleted` set.
- No visible loading state. Notes render together with their images, both on boot and when switching workspace.
- The final task runs `yarn build` (production) and commits `app/js/*.bundle.js`. Commit directly to `master`.

## Review Focus

1. **A note moved by another tab into a workspace this tab has not loaded.** It must leave this tab's memory without ever being removed from storage. Pinned in Task 4: `note moved away by another tab is not deleted`.
2. **The index is lost or stale** (localStorage cleared, a restore, a tab closed between the note write and the index write). Boot still shows every note of the workspace, and the index heals itself. Pinned in Task 4: `missing index rebuilds from a full read` and `note key missing from index is found in the background`.
3. **An image pasted in tab A is not yet saved when tab B runs the orphan GC.** The image must survive. Pinned in Task 3: `gc keeps unreferenced images younger than a day`.
4. **A pulled note from an old-version peer has inline `data:` images.** They are extracted before saving, and the stored `msg` holds no `data:`. Pinned in Task 3: `pull extracts inline images`.
5. **Switching to the trash with many images.** The notes and their images appear together, with no image missing `src` after the switch. Pinned in Task 4: `switching to trash renders notes with images`.

---

### Task 1: Harness — `getKeys`, images store access, `crypto.subtle`

**Files:**
- Modify: `test/helpers/fakeChrome.js`, `test/helpers/bootApp.js`
- Test: `test/harness.test.js`

**Interfaces:**
- Produces:
  - `chrome.storage.local.getKeys(): Promise<string[]>`. It is not recorded in `writes`.
  - `bootApp({ images: { [hash]: { blob, at } } })` seeds `sein`/`images` (creating DB version 2 with both stores).
  - `app.images` is the Map behind `sein`/`images`. It is `undefined` until the store exists, unless seeded.
  - `chrome.storage.local.reads` is an array of `{ keys: null | string[] }`, appended on each `get`.
  - `crypto.subtle.digest('SHA-256', buffer)` and `Blob.prototype.arrayBuffer` must work in the test environment. Polyfill them in `setup.js` only if missing, using `node:crypto`.

- [ ] **Step 1: Write failing harness tests.**
  - `getKeys lists stored keys`
  - `bootApp seeds the images store at version 2 and keeps media`: seed both `media` and `images`.
  - `chrome.storage.local.reads records get keys`
  - `crypto.subtle digests a blob`: the SHA-256 hex of `new Blob(['abc'])` equals `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
- [ ] **Step 2:** Run `yarn test test/harness.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Run `yarn test`. Expected: all tests PASS.
- [ ] **Step 5:** Commit `test: getKeys, images store seed, get log, sha-256 in harness`.

### Task 2: Images in notes — store, paste, render, migration

**Files:**
- Create:
  - `src/core/db.js`: opens `sein` v2 and creates any missing store among `media` and `images`.
  - `src/core/images.js`
  - `src/core/noteHtml.js`
- Modify: `src/core/media.js` (use `db.js`), `src/noter.js`
- Test: `test/noter.images.test.js` (new)

**Interfaces:**
- Consumes: Task 1 harness.
- Produces:
  - `images` (default export of `src/core/images.js`):
    - `put(blob): Promise<string>` resolves the SHA-256 hex after the transaction completes. It stores `{ blob, at: Date.now() }` and keeps the existing `at` if the hash is already there.
    - `getMany(hashes): Promise<Map<hash, Blob>>`
    - `all(): Promise<Map<hash, { blob, at }>>`
    - `remove(hashes): Promise<void>`
    - `clear(): Promise<void>`
  - `src/core/noteHtml.js`:
    - `imageRefs(msg: string): string[]` returns the unique `data-img` hashes in order.
    - `extractImages(msg): Promise<{ msg, refs, failed: number }>` puts each `img[src^="data:"]`. It then rewrites it to `<img data-img="h">`. An undecodable one is left as-is and counted in `failed`.
    - `serialize(editor: Element): string` returns `innerHTML` of a clone with `src` removed from `img[data-img]`.
    - `attachImages(root: Element, urls: Map<hash, string>)` sets `src` on `img[data-img]`. A missing hash is left without `src`, with one `logger.warning` per hash per tab.
    - `inlineImages(msg): Promise<string>` puts back `src="data:..."` for each `data-img` with a stored blob.
  - `noter.imageUrls: Map<hash, objectURL>`, filled once per hash per tab.
  - `noter.ensureImages(notes): Promise<void>` loads the missing hashes of `notes` into `imageUrls`.
  - Render: `noter.render()` stays synchronous and attaches from `imageUrls`. Every path that renders new notes awaits `ensureImages` first:
    - boot
    - incoming cross-tab
    - pull
    - switching workspace

- [ ] **Step 1: Write failing tests** in `test/noter.images.test.js`:
  - `pasting an image file stores it and references it`:
    - stub a paste event whose `clipboardData.files` holds a `File` of type `image/png`
    - `app.images` has the sha-256 hash
    - the stored `msg` contains `data-img="<hash>"` and no `src=`
    - the editor's `img` has a `blob:sein/` src
  - `pasted html with a data: image is converted`: paste an editor `innerHTML` containing `<img src="data:image/png;base64,...">`. The stored `msg` has `data-img` and no `data:`.
  - `note is written only after its image is stored`: in `writes`, no `set` of the note happens before `app.images` holds the hash (spy on `chrome.storage.local.set` and check `app.images` at call time).
  - `notes render with their images on boot`: seed `images` plus a note with `<img data-img="h">`. After boot, the img src is in `app.objectUrls` mapped to the seeded blob.
  - `boot migrates inline images out of notes`:
    - seed a note with two `data:` images
    - after boot, `app.images` has 2 entries
    - the stored `msg` has no `data:`
    - in the write order, the image puts come before the note `set`
  - `one undecodable inline image does not stop the others`: one corrupt image and one good. The good one is extracted, and the corrupt one stays inline. Stub `console.error` if the implementation logs with `logger.error`.
  - `missing image renders without src and warns once`: a note referencing an unknown hash. The img has no `src` attribute, and `console.warn` is called once for two notes using the same hash.
  - `typing in a note with images keeps the reference format`: type after paste. The stored `msg` still has no `blob:`.
- [ ] **Step 2:** Run `yarn test test/noter.images.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Paste handler: if `clipboardData.files` has images, `preventDefault`, put them, then insert at the caret, then call `handleOnChange`. Otherwise, after the default paste (next microtask), run `extractImages` over the editor's new `img[src^="data:"]`.
  - `handleOnChange` stores `serialize(target)`, and compares that against `note.msg`.
  - `noter.load` runs `extractImages` on every loaded note whose `msg` contains `data:`. It awaits the puts, then rewrites those notes through `touch` and `save`.
  - `createElement` uses `attachImages` after building the editor.
- [ ] **Step 4:** Run `yarn test`. Expected: all tests PASS.
- [ ] **Step 5:** Commit `feat(noter): store pasted images as Blobs in IndexedDB and reference them from notes`.

### Task 3: Images through sync, backup/restore, cross-tab and GC

**Files:**
- Modify: `src/noter.js` (push, pull, incoming, gc), `src/setting.js` (backup, restore)
- Test: `test/noter.images.test.js`, `test/noter.sync.test.js`, `test/modules.test.js`

**Interfaces:**
- Consumes: Task 2 `images`, `noteHtml`, `noter.ensureImages`.
- Produces:
  - `noter.gcImages(): Promise<void>`. It runs at most once per `CLEAR_TRASH_COOLDOWN` (localStorage `last_gc_images`), after `clearTrash`.
  - It takes the references from `imageRefs` of every `note_*` value of one background `chrome.storage.local.get(null)`. It deletes only unreferenced images whose `at < Date.now() - DAY`.
  - Backup file gains `images: { [hash]: dataUrl }`.

- [ ] **Step 1: Write failing tests.**
  - `push sends images inline`: the POST body note's `msg` contains `data-img="h"` and `src="data:image/png;base64,`. The stored note is unchanged.
  - `pull extracts inline images`: a pulled note with a `data:` image ends up with a stored `msg` that has `data-img`, an `app.images` entry, and is rendered with an object URL.
  - `incoming note from another tab loads its image before rendering`: `simulateExternalChange` with a note referencing a hash seeded in `app.images`. Once rendered, the img has a src.
  - `gc removes old unreferenced images`
  - `gc keeps unreferenced images younger than a day`
  - `gc keeps referenced images`, including those referenced only by a trash note.
  - `backup includes images as data URLs`
  - `restore replaces images`: images not in the backup are gone, and backup images are stored.
  - `restore of a notes-only backup keeps images`.
- [ ] **Step 2:** Run the focused files. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Restore removes the `i:` keys and skips any `i:` keys from the backup's `storage`. This is harmless before Task 4 exists, and required by the spec.
- [ ] **Step 4:** Run `yarn test`. Expected: all tests PASS.
- [ ] **Step 5:** Commit `feat(noter): note images through sync, backup, cross-tab and gc`.

### Task 4: Index-driven loading of the current workspace

**Files:**
- Create: `src/core/noteIndex.js`
- Modify: `src/core/preload.js`, `src/noter.js`, `src/wallpaper.js`, `app/manifest.json` (`"minimum_chrome_version": "130"`)
- Test: `test/noter.index.test.js` (new); update `test/app.boot.test.js`, `test/noter.workspace.test.js`, `test/noter.sync.test.js` where they assume a full read.

**Interfaces:**
- Consumes: Tasks 2 and 3.
- Produces:
  - `noteIndex` (default export of `src/core/noteIndex.js`), over localStorage keys `i:<id>`:
    - `has(): boolean`: any `i:` key exists.
    - `entries(): Map<id, { w, u, img?, r? }>`
    - `ids(filter)`
    - `set(note)` writes `{ w: note.workspace, u: note.updatedAt, img: imageRefs(note.msg) (omitted if empty), r: note.removeAt (trash only) }`.
    - `remove(id)`
    - `clear()`
  - `preload()` now returns `{ cache, pick, local, media, notes, images, full }`:
    - `full` is true when there is no index. `local` is then `get(null)`.
    - Otherwise `local` is `get(['wallpapers', ...note_<id> of the current workspace])`.
    - `images` is a `Promise<Map<hash, Blob>>` for the `img` refs of those ids, started in parallel.
  - `noter.workspace` is the tab's own displayed workspace. It is read once from `storage.workspace` at boot, and written to both on switch.
  - `noter.loaded: Set<workspace>`
  - `noter.deleted: Set<id>`: `flush` removes only these.
  - `noter.loadWorkspace(w): Promise<void>` reads the ids from the index, then gets the notes, `ensureImages`, merges them into `noter.notes` and `saved`, and fixes their index entries.

- [ ] **Step 1: Write failing tests** in `test/noter.index.test.js`:
  - `boot reads only the current workspace`:
    - seed notes in workspaces 0, 1 and trash, and a matching `i:` index
    - `reads[0].keys` equals `['wallpapers', 'note_<ws0 ids>...']`
    - only workspace 0 is rendered
  - `other workspaces load in the background, trash does not`: after `advance(100)`, `reads` contains workspace 1's keys and not the trash keys.
  - `switching to an unloaded workspace reads it then renders`
  - `switching to trash renders notes with images`: a trash note with a seeded image. After the switch, its img has a src.
  - `missing index rebuilds from a full read`: no `i:` keys. Then `reads[0].keys === null`, every `i:<id>` exists afterwards, and the workspace renders.
  - `index is written after the note`: a spy on `set` delays resolution, and `i:<id>` is unchanged until it resolves.
  - `note key missing from index is found in the background`: `note_X` is stored with no `i:X`. After `advance`, `i:X` exists.
  - `index entry for a missing note is dropped`
  - `note moved away by another tab is not deleted`: `simulateExternalChange` moves note A to workspace 1 while this tab shows 0 with workspace 1 not loaded. No `remove` of `note_A` ever appears in `writes`.
  - `tab keeps its workspace when another tab switches`: change `localStorage.workspace` externally, then type. The rendered workspace is unchanged.
  - `push selects by index and reads unloaded notes`: a note in the unloaded trash with `u > push_date` is in the POST.
  - `pull merges by index`: an incoming note for an unloaded workspace that is newer than the index is written, and its index entry is updated.
  - `clearTrash purges by index without loading the trash`: the old trash note's key and `i:` entry are removed, and `reads` has no trash keys.
  - `wallpaper legacy check uses getKeys`: a leftover `wallpaper_videos_3` key is removed after boot, with no `get(null)`.
- [ ] **Step 2:** Run `yarn test test/noter.index.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The index is updated in the `.then` of each `set` and `remove` in `flush`. A rolled-back write leaves the index alone.
  - The background tasks start after the first render, using `requestIdleCallback ?? setTimeout(…, 0)`:
    - prefetch the non-trash workspaces
    - `getKeys` reconciliation, which reads unindexed `note_*` keys one batch at a time
    - the wallpaper legacy check
  - `boot reads chrome.storage.local once` (in `app.boot.test.js`) becomes "boot issues exactly one `get` before the first render".
- [ ] **Step 4:** Run `yarn test`. Expected: all tests PASS.
- [ ] **Step 5:** Commit `perf(noter): boot reads only the current workspace through a localStorage index`.

### Task 5: Docs and build

**Files:**
- Modify: `CLAUDE.md`, `app/js/index.bundle.js`, `app/js/boot.bundle.js`

- [ ] **Step 1:** Update `CLAUDE.md` storage, boot, noter, migrations, backup and harness sections to match the code.
- [ ] **Step 2:** Run `yarn lint` and `yarn test`. Expected: clean, all tests PASS.
- [ ] **Step 3:** Run `yarn build`. Expected: both bundles are written.
- [ ] **Step 4:** Commit `docs, build: note images and workspace loading` with both bundles.
- [ ] **Step 5:** The user checks by hand in Chrome:
  - Images in notes survive, and the trash note shrinks.
  - Pasting an image works.
  - Run the `perf:` marks plus the storage-size snippet again.
