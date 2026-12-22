# Chrome Web Store listing: SEIN

Text to paste into the developer dashboard. Keep it in step with what the extension does: a listing that claims
more (or less) than the code does is a common reason for rejection. The `sein-package` skill
(`.claude/skills/sein-package/SKILL.md`) checks it against the code before each release; what changed in a release
goes in `docs/store/releases/<version>.md`.

## Package tab

Upload `release/sein-<version>.zip` from `yarn package` (the content of `app/`, `manifest.json` at its root).

## Store listing tab

**Summary** (manifest `description`, at most 132 characters, shown from the package):

> A calm new tab: your own wallpapers, most visited sites and bookmarks, and sticky notes in workspaces, stored on your device.

**Category:** Productivity → Workflow & planning

**Language:** English

**Detailed description:**

```
SEIN replaces your new tab page with a quiet workspace: a full-screen wallpaper, your most visited sites and
bookmarks in a side panel, sticky notes you can drag anywhere, and a search box for all of them.

HOW TO USE
• Right-click anywhere on the empty background to open the menu: wallpaper, workspaces, New note, Sort and Settings.
• Press Ctrl+P (Cmd+P on a Mac) to search your bookmarks, notes and commands.
• Move the mouse to the right edge of the screen: a panel slides out with your most visited sites and bookmarks.

STICKY NOTES
• Add, edit, drag and resize notes right on the new tab page. Every keystroke is saved at once.
• Paste images into a note.
• Mark a note with a colour using the bars on its left edge (click again to clear); write #mono in it for a
  monospace font.
• Six workspaces to keep notes apart, switched from the menu.
• Deleted notes go to the trash and are removed for good after 30 days.
• Sort arranges the notes of a workspace to fill the screen; hold it and drag to choose the area.
• Short snippets expand as you type: date==, time== and now== insert the date and time.
• Notes stay in step across all your open tabs.

SEARCH (Ctrl+P)
• One box for your bookmarks, most visited sites, notes in every workspace and commands.
• Ignores case and accents; a title is found even from a few of its letters in order.
• Enter opens a site here, Ctrl+Enter in a new tab; a note opens in its workspace.

WALLPAPERS
• Up to 12 wallpapers; three come with the extension, each with a looping video.
• Flip through them from the menu, and tick the ones new tabs may show: each new tab picks one of them at random.
• Upload your own image or video in Settings. Images are cropped to your screen and stored as WebP to stay small.

SITES AND BOOKMARKS
• Your most visited sites and the Bookmarks bar, with their icons, grouped by folder; a folder stays open or closed
  as you left it. Ctrl+P searches all your bookmarks.
• The list updates as soon as you change your bookmarks.

SETTINGS
• Backup: save all notes, wallpapers and settings to a file. Restore: load such a file, for example on another
  computer.
• Sync (optional): keep notes in step across computers through a server of your own.

YOUR DATA STAYS WITH YOU
• Notes, wallpapers and settings are stored locally in your browser.
• No account, no ads, no analytics, no tracking.
• Nothing is sent anywhere unless you set up your own sync server. (An image copied from a web page together with
  its text stays a link to that page's image, which the browser loads from that site, as it does on the page.)
```

**Screenshots** (1280x800, from `yarn screenshots`, in `release/screenshots/`), in this order:

1. `1-notes.png`: the new tab with notes.
2. `2-menu.png`: the right-click menu.
3. `3-palette.png`: the Ctrl+P search.
4. `4-bookmarks.png`: the bookmark panel at the right edge.
5. `5-settings.png`: the settings.

**Small promo tile:** `promo-440x280.png`. **Marquee promo tile:** `promo-1400x560.png` (optional).

## Test instructions tab

```
No account or login is needed. Open a new tab after installing.

1. Menu: right-click anywhere on the empty background (not on a note). A menu opens with the wallpaper, the
   workspaces (0 to 5 and Trash), New note, Sort (grid icon) and Settings (gear icon).
2. Notes: click New note in that menu. A note appears where you clicked; type in it. Hover over the note: drag the bar
   that appears along its top edge to move it, drag its bottom-right corner to resize it, click × at the right end of
   that bar to delete it (a note with text goes to the Trash workspace, an empty one is deleted).
3. Search: press Ctrl+P. Type part of a bookmark or note title; Enter opens it. Type > to list the commands.
4. Bookmarks and most visited sites: move the mouse to the right edge of the screen; a panel slides out. On a fresh
   profile it lists only what the profile has, so add a bookmark to the Bookmarks bar or visit a few
   sites first.
5. Wallpaper: in the right-click menu, click an arrow to show another wallpaper, then the tick to offer it to new
   tabs. Only one wallpaper is on at first, and its tick is greyed out: new tabs need at least one. In Settings,
   click a wallpaper tile to turn it on or off (the last one on stays on), or the + of an empty tile to upload an
   image or video.
6. Backup / Restore: in Settings, "Backup data" downloads a JSON file, "Restore from file" loads it back.

The optional sync (Settings > Sync) needs the user's own server and is off by default. Note content received from
it is treated as data: it is sanitized (no scripts, event handlers or script URLs) before it is shown.
```

## Privacy practices tab

**Single purpose:**

```
SEIN replaces the new tab page with a personal start page: a wallpaper, the user's most visited sites and
bookmarks, and sticky notes organized into workspaces.
```

**Permission justifications** (one per permission in `app/manifest.json`; a permission added there needs a row here):

| Permission         | Justification                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bookmarks`        | Shows the user's bookmarks, grouped by folder, on the new tab page and in its search box, and refreshes them when bookmarks change. Bookmarks are only read, never modified or sent anywhere. |
| `topSites`         | Shows the user's most visited sites on the new tab page and in its search box as shortcuts. The list is only read and displayed locally.                                                      |
| `favicon`          | Shows the icon of each most visited site and bookmark, using Chrome's built-in favicon cache, so no request is made to any website or third-party icon service.                               |
| `storage`          | Stores the user's notes, wallpaper settings and the list of wallpaper slots in chrome.storage.local, and keeps notes in step across open tabs.                                                |
| `unlimitedStorage` | Users can upload their own wallpaper images and videos and paste images into notes. These are stored locally (IndexedDB) and can exceed the default storage quota.                            |

**Remote code:** No, I am not using remote code.

```
All JavaScript is bundled in the package (js/boot.bundle.js and js/index.bundle.js); nothing is loaded from a
server and there is no eval. The optional, user-configured sync server only exchanges note data (JSON); note
content from it is sanitized before it is shown and is never executed.
```

**Data usage:** tick **Website content** only (the notes the user writes, and images they paste or upload),
because it can leave the device when the user configures their own sync server. Leave every other category
unticked: personally identifiable information, health, financial, authentication, personal communications,
location, web history, user activity.

Note: `topSites` and `bookmarks` are read and shown only on the device. They are never collected or
transmitted, so "Web history" stays unticked.

Then tick all three certifications:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** `https://claude.ai/artifact/LWoxtwPNdSdW4FZcuRoq32`, the public claude.ai artifact that
`docs/store/privacy-policy.html` is published to (step 5 of the `sein-package` skill).
