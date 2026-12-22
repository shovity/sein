<div align="center">

<img src="app/img/128.png" width="72" alt="SEIN logo">

# SEIN

**A calm new tab:** your own wallpapers, most visited sites and bookmarks,<br>
and sticky notes in workspaces, stored on your device.

![Manifest V3](https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white)
![Chrome 130+](https://img.shields.io/badge/Chrome-130%2B-34A853)
![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)

<img src="docs/images/promo.webp" alt="SEIN" width="100%">

</div>

## Features

- **Sticky notes**: drag, resize, color-mark and paste images; every keystroke is saved and synced across open tabs.
- **Six workspaces** plus a trash that empties itself after 30 days; **Sort** packs a workspace's notes to fill the screen.
- **Command palette** (`Ctrl/Cmd+P`): one box for bookmarks, most visited sites, notes and commands, accent-insensitive.
- **Wallpapers**: up to 12 slots, image + looping video; uploads are cropped to your screen and stored as WebP.
- **Sites & bookmarks** in a side panel that slides out from the right edge.
- **Private by default**: everything lives in your browser; backup/restore to a file, optional sync to your own server.

## Screenshots

|              Notes               |               Command palette                |
| :------------------------------: | :------------------------------------------: |
| ![Notes](docs/images/notes.webp) | ![Command palette](docs/images/palette.webp) |
|             **Menu**             |                **Bookmarks**                 |
|  ![Menu](docs/images/menu.webp)  |   ![Bookmarks](docs/images/bookmarks.webp)   |

<p align="center"><img src="docs/images/settings.webp" alt="Settings" width="49%"></p>

## Install

The built bundles are committed, so a fresh clone loads as is:

```bash
git clone https://github.com/shovity/sein.git
```

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `app/` folder.

## Usage

| Action            | How                                          |
| ----------------- | -------------------------------------------- |
| Open the menu     | Right-click the empty background             |
| Search everything | `Ctrl+P` / `Cmd+P`                           |
| Sites & bookmarks | Move the mouse to the right edge             |
| Expand snippets   | Type `date==`, `time==` or `now==` in a note |
| Monospace note    | Write `#mono` in it                          |

## Development

Plain JavaScript, no framework; webpack bundles `src/` into `app/js/`.

```bash
yarn            # install
yarn dev        # watch build
yarn build      # production build (commit the bundles with the source)
yarn test       # Vitest + jsdom
yarn package    # lint, test, build -> release/sein-<version>.zip
```

See [`CLAUDE.md`](CLAUDE.md) for the architecture and [`docs/store/`](docs/store) for the store listing and privacy policy.

## License

[MIT](package.json) © Huong Nguyen
