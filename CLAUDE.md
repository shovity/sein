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

`yarn test` runs the Vitest + jsdom suite in `test/`. The tests are characterization tests: they pin the current behavior as a safety net for refactoring. Each test boots the real app through `test/helpers/bootApp.js`, which loads the markup of `app/index.html`, installs fake `chrome` (`fakeChrome.js`) and `fetch` (`fakeFetch.js`) objects with fake timers, and imports `src/index.js`. Tests act and assert only through the DOM, `chrome.storage.local`, localStorage and recorded requests, and never import internal modules, so internals can change freely. Behavior that looks like a bug but is pinned as-is carries a `// CURRENT BEHAVIOR:` comment. jsdom under Vitest has no `window.<id>` named access, so `bootApp` defines those getters itself. An unexpected `console.error` (the app's `logger.error`) fails the test (`test/helpers/setup.js`); a test that expects one stubs `console.error` itself. `test/harness.test.js` checks the harness against browser behavior the app relies on.

To try changes by hand, load the `app/` directory as an unpacked extension in `chrome://extensions` and reload it after a build.

Webpack bundles `src/index.js` into `app/js/index.bundle.js`. The bundle is committed on purpose, so that a fresh `git clone` can be loaded as an extension without building. After changing anything in `src/`, run `yarn build` (production, not `dev`) and commit the updated bundle together with the source change.

Prettier style: no semicolons, single quotes, trailing commas, 2-space indent, 120-char lines.

## Architecture

- **`app/`** is the extension as loaded by Chrome: `manifest.json`, `index.html` (all markup), `css/index.css`, and the default images and videos.
- **`src/index.js`** is the entry point. It sets the global `window.holder` (viewport size plus `code_tables` text-expansion snippets), boots `wallpaper`, `noter` and `bookmark`, mounts the click emitter, and merges defaults into `storage.config`. `setting.js` and `waver.js` run on import.
- **DOM access by element id**: modules reach elements as `window.<id>` (for example `window.btn_switch_workspace`, `window.modal_content`, `window.wall`), so ids in `index.html` are effectively the API. Renaming an id means updating the JS.
- No built-in prototypes are extended: use `classList` and the standard DOM APIs.
- ESLint (`.eslintrc.js`) uses the browser env and declares `holder` and `chrome` as globals.

### Event flow

- `core/event.js` is a minimal pub/sub (`on`, `emit`, `next`, where `next` emits on a `setTimeout`).
- `core/emitter.js`: the `click` emitter uses one delegated body click listener and walks up to 5 parents looking for a `click-emit="name:payload"` attribute, then calls `event.next(name, payload, { target, domEvent })`. A payload that starts with `?` is parsed as a query string into an object. UI actions are wired this way: add `click-emit` in HTML, then handle it with `event.on('name', ...)` in a module (for example `note_remove`, `noter_add`, `noter_switch_workspace`, `setting_open`).

### Two storage layers

Keep these apart:

- **`core/storage.js`** is a `Proxy` over `window.localStorage` with JSON serialization (`storage.config`, `storage.workspace`, `storage.pull_date`, `storage.push_date`, `storage.wallpapers` (active ones only, cached), `storage.last_clear_trash`). It is synchronous. `storage.config` is the user JSON config edited in the settings panel (`log_level`, `number_of_workspace`, `sync_url`).
- **`chrome.storage.local`** (with `unlimitedStorage`) holds bulky or shared data: `notes` and `version`, the full `wallpapers` list, and `wallpaper_videos_N` data. Backup and restore in `setting.js` dumps and loads all of `chrome.storage.local`.

### Noter (`src/noter.js`, the bulk of the logic)

- `noter.notes` is the in-memory array. Each change sets `note.updatedAt = Date.now()` and calls `noter.save()`, which writes `notes` plus a new `version` timestamp to `chrome.storage.local` and schedules a debounced `push`.
- **Cross-tab sync**: `chrome.storage.onChanged` replaces the local notes when the incoming `version` is newer than `noter.version`.
- **Remote sync**: `storage.config.sync_url` has the form `<url>#<secret>`, and the secret is sent as the `X-Secret` header. `push` POSTs notes with `updatedAt > push_date`. `pull` GETs `?date=<pull_date>&exclude=id:updatedAt,...` (limited by `pull_cooldown`, 10s) and merges by newest `updatedAt`. Any change that should propagate must bump `updatedAt`. Sorting does this too (see the latest commit).
- **Workspaces**: `note.workspace` is a number, and `storage.workspace` is the current one. `-1` is the trash: removing a non-empty note moves it there with `removeAt`, and `clearTrash` purges entries older than 30 days.
- `noter.sort` is a bin-packing layout for the current workspace's notes, triggered by `btn_sort_note` (click, or drag to set the area). It trims blank space at both ends of each note, gives each note just the height its text needs (no scrollbar, no blank space below; up to the screen height), and may resize notes by up to 20% of their width and 30% of their height (never so small that the text scrolls) to fill the holes; while a note is resized, `baseW`/`baseH` keep the size the user gave it, which sort resizes around and a manual resize resets.
