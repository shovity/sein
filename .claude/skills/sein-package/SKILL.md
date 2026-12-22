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
| Privacy policy (source)                                                    | `docs/store/privacy-policy.html`                                          |
| Privacy policy (public page, the dashboard's Privacy policy URL)           | claude.ai artifact `9e072573-1a52-4ee8-9ecd-b320e321d325` (step 5)        |
| One record per uploaded version                                            | `docs/store/releases/<version>.md`                                        |
| Zip                                                                        | `release/sein-<version>.zip` from `yarn package` (gitignored)             |
| Screenshots and promo tiles                                                | `release/screenshots/` from `yarn screenshots` (gitignored)               |

## Records

A release record has the shape of the template in step 4. **Status** is one of `draft` (being prepared),
`ready to upload` (zip built from the release commit), `uploaded` (tag `v<version>` made), `published`, or
`rejected` (then a Rejection section: Date, Reference, Cited code, Fix, as in `releases/1.0.0.md`). **Listing** is
the commit whose `docs/store/listing.md` was pasted into the dashboard for that upload, or "none". Two baselines:

- **Last upload**: the highest tag of `git tag --list "v*" --sort=-v:refname`. A new version must be newer: the
  store keeps every uploaded version, rejected ones too.
- **Last published**: the highest record with Status `published`, if any. It is what users have.

## Steps

### 1. Baselines and what changed

- Find the last upload and the last published release. If the last upload's record has a **Rejection**, confirm
  each cited problem is fixed: find the cited code by a distinctive literal from the snippet (a class name, an
  attribute: the bundle is minified) in `src/` and in `app/js/`, and note how it was fixed.
- **What's new**: with a published release, list `git log --format="%h %s" v<last published>..HEAD`, read the
  `feat`/`fix`/`perf` commits and any other whose diff touches `src/`, `app/` or the manifest, and write each
  **user-visible** change as one short line in plain words (what the user can now do or no longer suffers), not a
  commit title; refactors, tests and docs are left out. With nothing published, What's new is "First public
  release".
- **Since the last upload**: list `v<last upload>..HEAD` the same way. It decides the version (step 2) and the notes
  for the reviewer (step 4).

### 2. Version

Propose the next version, newer than the last upload: minor (`x.Y.0`) when the changes since the last upload add a
feature, otherwise patch (`x.y.Z`); major only when the user asks. Ask the user to confirm it (AskUserQuestion),
then set it in **both** `app/manifest.json` and `package.json`. Any record that names a planned version number
other than the chosen one gets corrected.

### 3. Check the code and the listing

Reviewers test on a **fresh profile**: few bookmarks, no most visited sites, default settings, one active wallpaper
(on which the menu's tick is disabled: it cannot be the last one off). Judge every claim and test step from there.

1. **Remote code and html injection** (MV3, rejection "Blue Argon"). Check all of `src/`, not only the diff: an
   html injection blocks the release even where the extension's CSP would stop a script, because the reviewer
   judges the code.
   - Untrusted sources: notes (storage, other tabs, the sync server), bookmarks, top sites, anything fetched, and
     anything a restored backup writes (it copies its `local` and `storage` objects as they are).
   - Sinks: `grep -rn "innerHTML\s*=\|insertAdjacentHTML\|outerHTML\s*=\|document.write\|srcdoc\|DOMParser\|createContextualFragment\|html:" src`,
     plus CSS built from data (`url("${...}")`) and urls set from data (`src`, `href`,
     `chrome.tabs.update({ url })`: never `javascript:`). Reads of `innerHTML` and parses into a `<template>` that
     is only read are fine. A helper that takes html (such as `h({ html })` in `src/setting.js`) is a sink: trace
     its callers.
   - For each sink, trace every `${...}` in the html it receives back to its source, including ids, numbers,
     classes and labels built a few lines away. An untrusted value reaches html only through `sanitize`
     (`src/core/noteHtml.js`), `escapeHtml` (`src/palette.js`), the escape in `src/bookmark.js`, a whitelist of known
     values, or `textContent`/`setAttribute`/a DOM property.
   - When `sanitize` changed since the last upload, or the last upload was rejected, review `sanitize` itself
     against the known bypasses (SVG animation, `xlink:href`, entity- or whitespace-obfuscated `javascript:`,
     `srcdoc`, `formaction`) and make sure `test/noter.sanitize.test.js` covers each.
   - Each finding is fixed in its own `fix(...)` commit, with a test that fails without the fix, before the release
     commit. Never explain it away in the listing.
2. **Summary**: the manifest `description`, at most 132 characters, still true.
3. **Detailed description and test instructions**: for every feature, control, gesture or shortcut they name, find
   it in the code. The listing need not name every feature, but everything it names must exist and work as said.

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

   Remove what no longer exists, add the user-visible changes, and rewrite any test step a reviewer could not follow
   on a fresh profile (labels, where a button is, what must be hovered, which click opens what, what must be done
   first).

4. **Manifest exposure**: one permission-table row per entry in `permissions` and `host_permissions`. Also look at
   `web_accessible_resources`, `content_security_policy` and `externally_connectable`: each must be needed by the
   code (`yarn package` rejects a CSP that allows remote or eval code). A new permission needs a row and usually a
   sentence in the privacy policy.
5. **Data and privacy**. When the last upload's record has Listing "none", or the privacy policy changed since,
   check the whole policy and the Data usage answer against all of the code; otherwise against
   `git diff v<last upload>..HEAD -- src`:

   - network requests: `grep -rnE "(^|[^.a-zA-Z])fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource" src`, and
     what note html can load (remote images);
   - stored data: localStorage keys (`storage.<key>`, `localStorage`), `chrome.storage.local` keys, IndexedDB
     stores (`src/core/db.js`).

   Every kind of data stored or sent appears in `docs/store/privacy-policy.html` (a change there gets a new
   effective date). Data usage ticks what the extension collects or transmits for its own use; data the user sends
   to a server of their own choosing (the sync server, its secret) is described in the policy and the reviewer
   notes. When in doubt about a category, ask the user. Re-read the Single purpose and Remote code answers: each
   sentence must be literally true of this build.

### 4. Release record

Create `docs/store/releases/<version>.md`:

```markdown
# SEIN <version>

- **Commit:** (the release commit, filled in at step 5)
- **Zip:** release/sein-<version>.zip
- **Status:** draft
- **Listing:** (the release commit, filled in at step 5)

## What's new

- <one line per user-visible change since the last published release, or "First public release">

## Notes for the reviewer

<When the last upload was rejected, or a change since it touches what a reviewer checks (permissions, data,
network requests): what changed and where to see it, in two to five sentences, each true of this build. Otherwise
"None".>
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
6. **Publish the privacy policy** to its public artifact, never to a new one (the dashboard's Privacy policy URL
   points at it): `https://claude.ai/artifact/LWoxtwPNdSdW4FZcuRoq32`, slug `9e072573-1a52-4ee8-9ecd-b320e321d325`.
   `list_files` gives the live `index.html` sha256: when it differs from `sha256sum docs/store/privacy-policy.html`,
   republish the file with `publish_files` (slug, `base_version` from `list_files`, `shared_live: "public"`,
   `artifact_title: "SEIN privacy policy"`, label `<version>`). First look for the live sha256 among the committed
   versions of the file (`git log --format=%h -- docs/store/privacy-policy.html`, then `git show <h>:<path> | sha256sum`):
   when none has it, the page was edited outside the repo, so read it and ask the user before replacing it.

### 6. Publish sheet

End with one message the user can work from, in this order:

1. **Upload** (Package tab): zip path, version, commit, size and sha256.
2. **Images** (Store listing tab): the paths in `release/screenshots/`, in the upload order given in `listing.md`.
3. **Dashboard fields that changed**, each with the exact text to paste from `listing.md`: diff against the
   **Listing** commit of the last upload (`git diff <that commit> HEAD -- docs/store/listing.md`); when it is
   "none", every field counts as changed. The others: "unchanged".
4. **Notes for the reviewer** (Test instructions tab, after the instructions), if any.
5. **Privacy policy**: the artifact URL, and whether this release republished it.
6. **After the upload**: when the user says it is uploaded, `git tag v<version> <commit>` and set Status to
   `uploaded` (commit); push master and the tag only when asked. When the store answers, set Status to `published`,
   or to `rejected` with a Rejection section.

## Common mistakes

| Mistake                                                     | Instead                                                       |
| ----------------------------------------------------------- | ------------------------------------------------------------- |
| Reusing a version that was uploaded and rejected            | Always bump: the store keeps every uploaded version           |
| Zipping the repo, or a folder with `app/` inside            | `yarn package`: `manifest.json` at the zip's root             |
| Packaging with uncommitted changes                          | Commit first; the zip must be a commit you can tag            |
| Checking only the diff for html injection after a rejection | Check all of `src/`: nothing rejected was ever accepted       |
| Grepping sink lines without tracing the values into them    | Follow every `${...}` back to its source                      |
| Trusting localStorage because the app wrote it              | A restored backup writes it too: whitelist or escape          |
| Letting a CSP-blocked injection through                     | Fix it: the reviewer judges the code, not the CSP             |
| Copying commit titles into "What's new"                     | User-visible outcomes in plain words                          |
| Judging test steps on your own profile                      | Walk them as a fresh profile: one wallpaper, few bookmarks    |
| Answering a remote-code rejection with an appeal only       | Fix the cited code, add a test, resubmit with a reviewer note |
| Publishing the privacy policy as a new artifact             | Republish the existing public one: the store links to it      |
| Screenshots edited or taken by hand                         | `yarn screenshots`, so the next release can redo them         |
