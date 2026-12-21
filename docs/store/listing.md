# Chrome Web Store listing: SEIN

Text to paste into the developer dashboard. Keep it in step with what the extension does: a listing that claims
more (or less) than the code does is a common reason for rejection.

## Store listing tab

**Summary** (manifest `description`, at most 132 characters):

> A calm new tab: your own wallpapers, most visited sites and bookmarks, and sticky notes in workspaces, stored on your device.

**Category:** Productivity → Workflow & planning (or "Tools")

**Language:** English

**Detailed description:**

```
SEIN replaces your new tab page with a quiet workspace: a full-screen wallpaper, your most visited sites and
bookmarks in a side panel, and sticky notes you can drag anywhere.

HOW TO USE
• Bookmarks: move the mouse to the right edge of the screen. A panel slides out with your most visited sites
  and your bookmarks.
• Notes: click the pink + button in the bottom-right corner to add a note, then type in it.
• More buttons: hover over the + button to show the settings (⚙️), workspace (number) and sort (🎲) buttons.

WALLPAPERS
• A random wallpaper on every new tab, picked from up to 12 slots.
• Comes with three default wallpapers, each with a looping video.
• Change the wallpapers in the settings (⚙️): turn each one on or off, or click EDIT on a slot to upload your own
  image or video. Images are cropped to your screen size and stored as WebP to keep them small.

SITES AND BOOKMARKS
• Your most visited sites and your bookmarks, with their icons, in the panel at the right edge of the screen.
• Bookmarks are grouped by folder; click a folder to open or close it, and it stays as you left it.
• The list updates as soon as you change your bookmarks.

STICKY NOTES
• Add, edit, drag and resize notes right on the new tab page.
• Paste images into a note.
• Mark a note with a colour using the dots on its left edge; write #mono in it for a monospace font.
• Click × on a note to delete it.
• Organize notes into workspaces: click the workspace button to go to the next one.
• Deleted notes go to a trash (the 🗑️ workspace) and are removed for good after 30 days.
• The 🎲 button arranges the notes of a workspace neatly to fill the screen.
• Short snippets expand as you type: date==, time==, now==.
• Every keystroke is saved at once, and notes stay in step across all open tabs.

SETTINGS (⚙️)
• Backup: save all notes, wallpapers and settings to a file. Restore: load such a file, for example on another
  computer.
• Wallpaper: turn wallpapers on or off and upload your own.
• Config: a JSON box for advanced options: number_of_workspace (how many workspaces), sync_url (your own sync
  server, see below) and log_level. Click "Save config" to apply.

YOUR DATA STAYS WITH YOU
• Notes, wallpapers and settings are stored locally in your browser.
• No account, no ads, no analytics, no tracking.
• Optional: sync notes to your own server by setting sync_url in the config. Nothing is sent anywhere unless you
  set this up.
```

**Screenshots:** at least one, 1280x800 or 640x400 (PNG or JPEG). The rejection of March 2023 said notes and
bookmarks could not be reproduced, so show where they are: (1) the new tab with a few notes and the + button;
(2) the bookmark panel slid out at the right edge; (3) the settings panel with the wallpaper slots and the config.
**Small promo tile:** 440x280 (optional but recommended).

## Test instructions tab

Paste into the "Test instructions" tab, so the reviewer can find every feature (the first review could not):

```
No account or login is needed. Open a new tab after installing.

1. Notes: click the pink + button in the bottom-right corner. A note appears; click in it and type. Drag the bar above
   it to move it, drag its bottom-right corner to resize it, click × to delete it.
2. Buttons: hover over the + button. Three more buttons appear: settings (gear), workspace (number) and sort (dice).
   Click the number to switch workspace (0, 1, then the trash), click the dice to arrange the notes.
3. Bookmarks and most visited sites: move the mouse to the right edge of the screen; a panel slides out. On a fresh
   profile it lists only what the profile has, so add a bookmark or visit a few sites first.
4. Wallpaper: open a few new tabs, each shows a random default wallpaper. In settings (gear) > Wallpaper, click a
   wallpaper to turn it off, or click EDIT on an empty slot to upload an image.
5. Config: in settings > Config, change "number_of_workspace" to 4 and click "Save config"; the workspace
   button now goes through 0 to 3.
6. Backup / Restore: in settings, "Backup data" downloads a JSON file, "Restore data" loads it back.

The optional sync_url setting needs the user's own server and is off by default.
```

## Privacy practices tab

**Single purpose:**

```
SEIN replaces the new tab page with a personal start page: a wallpaper, the user's most visited sites and
bookmarks, and sticky notes organized into workspaces.
```

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `bookmarks` | Shows the user's bookmarks, grouped by folder, on the new tab page, and refreshes it when bookmarks change. Bookmarks are only read, never modified or sent anywhere. |
| `topSites` | Shows the user's most visited sites on the new tab page as shortcuts. The list is only read and displayed locally. |
| `favicon` | Shows the icon of each most visited site and bookmark, using Chrome's built-in favicon cache, so no request is made to any website or third-party icon service. |
| `storage` | Stores the user's notes, wallpaper settings and the list of wallpaper slots in chrome.storage.local, and keeps notes in step across open tabs. |
| `unlimitedStorage` | Users can upload their own wallpaper images and videos and paste images into notes. These are stored locally (IndexedDB) and can exceed the default storage quota. |

**Remote code:** No, I am not using remote code. (All JavaScript is bundled in the package; nothing is loaded
from a server, and there is no eval.)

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

**Privacy policy URL:** the public URL of the published `docs/store/privacy-policy.html`.
