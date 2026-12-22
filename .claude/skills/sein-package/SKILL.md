---
name: sein-package
description: Use when preparing a new SEIN release for the Chrome Web Store - bumping the version, building the zip, refreshing screenshots and promo tiles, updating the store listing, release notes, permission justifications or test instructions, or resubmitting after a rejection (Blue Argon, remote code, "could not reproduce").
---

# Packaging a SEIN release

A release is one commit that carries the new version and its docs, a zip built from that commit, fresh images, and
a publish sheet the user pastes into the developer dashboard. Claude prepares all of it; **the user uploads and
publishes** (Claude has no dashboard access).

Files involved:

| What                                                                       | Where                                                                     |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Version                                                                    | `app/manifest.json` `version` and `package.json` `version` (always equal) |
| Store text (summary, description, test instructions, privacy, permissions) | `docs/store/listing.md`                                                   |
| Privacy policy (published page)                                            | `docs/store/privacy-policy.html`                                          |
| One record per release (commit, status, what's new, rejections)            | `docs/store/releases/<version>.md`                                        |
| Zip                                                                        | `release/sein-<version>.zip` from `yarn package` (gitignored)             |
| Screenshots and promo tiles                                                | `release/screenshots/` from `yarn screenshots` (gitignored)               |

## Steps

### 1. Last release and what changed

- The last release is the highest `v*` git tag; its record is `docs/store/releases/<that version>.md` (its status
  says whether it was published or rejected).
- List the changes: `git log --format="%h %s" v<last>..HEAD`. Read the `feat`/`fix`/`perf` commits, and any other
  whose diff touches `src/`, `app/` or the manifest. Write each **user-visible** change as one short line in plain
  words (what the user can now do or no longer suffers), not as a commit title. Internal refactors, tests and docs
  are left out.
- If the last record has a **Rejection**, confirm each cited problem is fixed in the code now (find the cited code
  in the current `src/` and bundle), and say how in the new record.

### 2. Version

Propose the next version: patch (`x.y.Z`) for fixes only, minor (`x.Y.0`) when there is a new feature, major only
when the user asks. A version that was uploaded once (even if rejected) is never reused. Ask the user to confirm it
(AskUserQuestion), then set it in **both** `app/manifest.json` and `package.json`.

### 3. Check the listing against the code

`docs/store/listing.md` must describe the extension as it is. Reviewers reject listings that claim features they
cannot find, and items whose test instructions do not work. Check, in this order:

1. **Summary**: the manifest `description`, at most 132 characters, still true.
2. **Detailed description and test instructions**: for every feature, control or shortcut they name, find it in the
   code (`app/index.html` markup, `src/settingItems.js` rows, the palette commands in `src/palette.js`, the click
   menu in `src/menu.js`; CLAUDE.md describes each). Remove what no longer exists, add the user-visible changes from
   step 1, and fix any step of the test instructions that no longer matches the UI (labels, where a button is,
   which click opens what).
3. **Permissions**: the table has exactly one row per permission in `app/manifest.json` `permissions` (and
   `host_permissions`, if any), each saying what the code uses it for. A new permission needs a row and usually
   a sentence in the privacy policy.
4. **Data and privacy**: if the release adds any network request (`grep -rn "fetch(\|XMLHttpRequest\|WebSocket\|sendBeacon" src`)
   or stores new kinds of data, update the Data usage answer, the Remote code answer and
   `docs/store/privacy-policy.html` (with a new effective date).
5. **Remote code** (MV3, rejection "Blue Argon"): every byte of logic ships in the package. In the diff since the
   last release (`git diff v<last>..HEAD -- src`), any new `innerHTML`, `insertAdjacentHTML`, `outerHTML` or
   `document.write` fed by stored, synced, fetched or bookmark data is a defect: such data goes through `sanitize`
   (`src/core/noteHtml.js`), an escape function, or `textContent`/`setAttribute`. Fix it before packaging (with a
   test), do not explain it away in the listing.

### 4. Release record

Create `docs/store/releases/<version>.md` in the shape of the previous one:

```markdown
# SEIN <version>

- **Commit:** (filled in after the release commit)
- **Zip:** release/sein-<version>.zip
- **Status:** ready to upload

## What's new

- <one line per user-visible change from step 1>

## Notes for the reviewer

<only when resubmitting after a rejection, or when a change touches what a reviewer checks (permissions, data,
remote requests): what changed and where to see it, in two to five sentences. Otherwise "None".>
```

### 5. Commit, package, images

1. Commit the version bump and the docs (`chore(release): <version>`), on master (no feature branch). `yarn package`
   refuses a dirty tree, an existing tag, versions that differ or are not newer, stale bundles and remote code;
   **fix the cause** of a failure, never pass `--allow-dirty` or `--force` to get past it for an upload.
2. `yarn package`. Note the zip path, size and sha256 it prints. Look at its warnings (URLs found in the bundle).
3. `yarn build` is part of `yarn package`; then `yarn screenshots`. It must end without "errors on the page".
4. **Look at every image** in `release/screenshots/` (Read each PNG): the UI they show matches the listing (menu,
   palette, bookmark panel, settings), nothing is blank, cut off in a way that hides the point, or shows an error.
   If the UI changed so that a shot no longer shows its feature, change the shot in `scripts/screenshots.mjs`
   (`SHOTS`, demo data), not by hand.
5. Fill in the commit (short hash of the release commit) in the release record, set its status to "ready to upload",
   and commit that.

### 6. Publish sheet

End with one message the user can work from, in this order:

1. **Upload**: the zip path, version, commit, size and sha256.
2. **Images**: the file names, in upload order (as listed in `listing.md`).
3. **Dashboard fields that changed** since the last release, each with the exact text to paste (from `listing.md`;
   `git diff v<last>..HEAD -- docs/store/listing.md` shows which). Fields that did not change: say "unchanged".
4. **Notes for the reviewer**, if any (from the record).
5. **After the upload**: `git tag v<version> <commit>`. Claude creates the tag once the user says the upload is
   done, and pushes it (and master) only when asked. When the store answers, set the record's status (published,
   or rejected with the reference, the cited code and the fix, as in `releases/1.0.0.md`).

## Common mistakes

| Mistake                                               | Instead                                                                 |
| ----------------------------------------------------- | ----------------------------------------------------------------------- |
| Reusing a version that was uploaded and rejected      | Always bump: the store keeps every uploaded version                     |
| Zipping the repo, or a folder with `app/` inside      | `yarn package`: `manifest.json` at the zip's root                       |
| Packaging with uncommitted changes                    | Commit first; the zip must be a commit you can tag                      |
| Copying commit titles into "What's new"               | User-visible outcomes in plain words                                    |
| Leaving test instructions for a UI that changed       | Walk each step against the current markup                               |
| Answering a remote-code rejection with an appeal only | Fix the cited code path, add a test, then resubmit with a reviewer note |
| Screenshots edited or taken by hand                   | `yarn screenshots`, so the next release can redo them                   |
