---
name: sein-package
description: Use when preparing a new SEIN release for the Chrome Web Store - bumping the version, building the zip, refreshing screenshots and promo tiles, updating the store listing, release notes, permission justifications or test instructions, or resubmitting after a rejection (Blue Argon, remote code, "could not reproduce").
---

# Packaging a SEIN release

A release is one commit that carries the new version and its docs, a zip built from that commit, fresh images, and
a publish sheet the user pastes into the developer dashboard. Claude prepares all of it; **the user uploads and
publishes** (Claude has no dashboard access).

| What                                                                       | Where                                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Version                                                                    | `app/manifest.json` `version` and `package.json` `version` (always equal) |
| Store text (summary, description, test instructions, privacy, permissions) | `docs/store/listing.md`                                                   |
| Privacy policy (published page)                                            | `docs/store/privacy-policy.html`                                          |
| One record per release                                                     | `docs/store/releases/<version>.md`                                        |
| Zip                                                                        | `release/sein-<version>.zip` from `yarn package` (gitignored)             |
| Screenshots and promo tiles                                                | `release/screenshots/` from `yarn screenshots` (gitignored)               |

## Records

A release record has a **Status**: `draft` (being prepared), `ready to upload` (zip built from the release
commit), `uploaded` (tag `v<version>` made), `published`, or `rejected` (with a Rejection section, as in
`releases/1.0.0.md`). It also has **Listing**: the commit whose `docs/store/listing.md` was pasted into the
dashboard for that upload. Two baselines come from the records:

- **Last upload**: the highest `v*` tag. A new version must be newer: the store keeps every uploaded version,
  rejected ones too.
- **Last published**: the highest record with status `published`, if any. It is what users have, so "What's new" is
  measured against it. When nothing is published yet, What's new is "First public release".

## Steps

### 1. Baselines and what changed

- Find the last upload and the last published release. If the last upload's record has a **Rejection**, confirm
  each cited problem is fixed: find the cited code by a distinctive literal from the snippet (a class name, an
  attribute: the bundle is minified) in `src/` and in `app/js/`, and note how it was fixed.
- List the changes since the last published release (or all, when none):
  `git log --format="%h %s" v<base>..HEAD`. Read the `feat`/`fix`/`perf` commits, and any other whose diff touches
  `src/`, `app/` or the manifest. Write each **user-visible** change as one short line in plain words (what the
  user can now do or no longer suffers), not as a commit title. Internal refactors, tests and docs are left out.

### 2. Version

Propose the next version, newer than the last upload: patch (`x.y.Z`) for fixes only, minor (`x.Y.0`) when there is
a new feature since the last upload, major only when the user asks. Ask the user to confirm it (AskUserQuestion),
then set it in **both** `app/manifest.json` and `package.json`. If an older record names a different next version,
correct that record.

### 3. Check the code and the listing

Reviewers test on a **fresh profile**: few bookmarks, no most visited sites, default settings, one active
wallpaper. Judge every claim and every test step from that state.

1. **Remote code and html injection** (MV3, rejection "Blue Argon"). Check all of `src/`, not only the diff: a
   rejected upload means none of its code was accepted.
   `grep -rn "innerHTML\|insertAdjacentHTML\|outerHTML\|document.write" src`, and for each hit trace every `${...}`
   in the html it receives back to its source, including ids, numbers and labels built a few lines away (rows,
   chips). A value from notes (storage, other tabs, the sync server), bookmarks, top sites or any fetch reaches the
   page only through `sanitize` (`src/core/noteHtml.js`), `escapeHtml` (`src/palette.js`), the escape in
   `src/bookmark.js`, or `textContent`/`setAttribute`/a DOM property. Also check urls set from data (`src`, `href`,
   `chrome.tabs.update({ url })`: never `javascript:`). A finding is a bug: fix it in its own `fix(...)` commit,
   with a test that fails without the fix, before the release commit. Never explain it away in the listing.
2. **Summary**: the manifest `description`, at most 132 characters, still true.
3. **Detailed description and test instructions**: for every feature, control, gesture or shortcut they name, find
   it in the code:

   | Area                                                               | Code                                    |
   | ------------------------------------------------------------------ | --------------------------------------- |
   | Markup, what shows on hover, where things sit                      | `app/index.html`, `app/css/index.css`   |
   | Click menu                                                         | `src/menu.js`                           |
   | Search (Ctrl+P) and its commands                                   | `src/palette.js`, `src/core/match.js`   |
   | Settings                                                           | `src/settingItems.js`, `src/setting.js` |
   | Notes (create, move, resize, ×, colours, #mono, trash, sort, sync) | `src/noter.js`                          |
   | Side panel (which folders it shows)                                | `src/bookmark.js`                       |
   | Wallpapers (defaults, which are active)                            | `src/wallpaper.js`                      |
   | Snippets                                                           | `src/index.js` (`code_tables`)          |

   Remove what no longer exists, add the user-visible changes from step 1, and rewrite any test step a reviewer could
   not follow on a fresh profile (labels, where a button is, what must be hovered, which click opens what).

4. **Permissions**: exactly one row per permission in `app/manifest.json` `permissions` (and `host_permissions`, if
   any), each saying what the code uses it for. A new permission needs a row and usually a sentence in the privacy
   policy.
5. **Data and privacy**, compared with the last upload (`git diff v<last>..HEAD -- src`):

   - network requests: `grep -rn "fetch(\|XMLHttpRequest\|WebSocket\|sendBeacon\|EventSource" src`;
   - stored data: new localStorage keys (`storage.<key>`, `localStorage`), `chrome.storage.local` keys, IndexedDB
     stores (`src/core/db.js`).

   Every kind of data stored or sent appears in `docs/store/privacy-policy.html` (a change there gets a new effective
   date) and matches the Data usage answer in `listing.md`: tick a category only if that data can leave the device.
   Re-read the Single purpose and Remote code answers: each sentence must be literally true of this build.

### 4. Release record

Create `docs/store/releases/<version>.md`:

```markdown
# SEIN <version>

- **Commit:** (the release commit, filled in at step 5)
- **Zip:** release/sein-<version>.zip
- **Status:** draft
- **Listing:** (the release commit, filled in at step 5)

## What's new

- <one line per user-visible change from step 1, or "First public release">

## Notes for the reviewer

<When the last upload was rejected, or a change touches what a reviewer checks (permissions, data, network
requests): what changed and where to see it, in two to five sentences, each true of this build. Otherwise "None".>
```

What's new is for the user and the project history (the store has no release-notes field). Notes for the reviewer
go into the dashboard (step 6).

### 5. Commit, package, images

1. Commit the version bump and the docs (`chore(release): <version>`) on master, after any `fix(...)` commits from
   step 3. `yarn package` refuses a dirty tree, an existing tag, versions that differ or are not newer, stale
   bundles and remote code: **fix the cause**, never pass `--allow-dirty` or `--force` for an upload.
2. `yarn package`. Note the zip path, size and sha256 it prints, and read its warnings (URLs in the bundle).
3. `yarn screenshots`. It must end without "errors on the page".
4. **Look at every image** in `release/screenshots/` (Read each PNG): each shows what `listing.md` says it shows
   (notes, menu, search, bookmark panel, settings), and nothing is blank or shows an error. If the UI changed so a
   shot no longer shows its feature, change `scripts/screenshots.mjs` (`SHOTS`, demo data), not the image.
5. In the record, fill in **Commit** and **Listing** with the release commit's short hash, set Status to
   `ready to upload`, and commit (`docs(release): <version> ready`). The zip stays valid: it holds `app/`, which
   this commit does not touch.

### 6. Publish sheet

End with one message the user can work from, in this order:

1. **Upload** (Package tab): zip path, version, commit, size and sha256.
2. **Images** (Store listing tab): the paths in `release/screenshots/`, in the upload order given in `listing.md`.
3. **Dashboard fields that changed**, each with the exact text to paste from `listing.md`: diff against the
   **Listing** commit of the last upload (`git diff <that commit> HEAD -- docs/store/listing.md`); when that record
   has no Listing commit, every field counts as changed. The others: "unchanged".
4. **Notes for the reviewer** (Test instructions tab, after the instructions), if any.
5. **After the upload**: when the user says it is uploaded, `git tag v<version> <commit>` and set Status to
   `uploaded` (commit); push master and the tag only when asked. When the store answers, set Status to `published`,
   or to `rejected` with a Rejection section (reference, cited code, fix) as in `releases/1.0.0.md`.

## Common mistakes

| Mistake                                                     | Instead                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------- |
| Reusing a version that was uploaded and rejected            | Always bump: the store keeps every uploaded version           |
| Zipping the repo, or a folder with `app/` inside            | `yarn package`: `manifest.json` at the zip's root             |
| Packaging with uncommitted changes                          | Commit first; the zip must be a commit you can tag            |
| Checking only the diff for html injection after a rejection | Check all of `src/`: nothing rejected was ever accepted       |
| Grepping sink lines without tracing the values into them    | Follow every `${...}` back to its source                      |
| Copying commit titles into "What's new"                     | User-visible outcomes in plain words                          |
| Judging test steps on your own profile                      | Walk them as a fresh profile: one wallpaper, few bookmarks    |
| Answering a remote-code rejection with an appeal only       | Fix the cited code, add a test, resubmit with a reviewer note |
| Screenshots edited or taken by hand                         | `yarn screenshots`, so the next release can redo them         |
