# plume

Save the posts worth keeping.

plume is a Safari extension for macOS that saves posts, threads, and articles from X as Markdown, PDF, HTML, JSON, CSV, or plain text. It runs entirely on your Mac: no API key, no account, nothing sent anywhere except the requests to X that the page itself makes.

## What works today

plume is early. This table says what has been run in real Safari and what has only been built and unit-tested.

| Feature | State |
|---|---|
| Single post to Markdown (with the post it replies to) | Tested in Safari 27 |
| X Article to Markdown (headings, lists, quotes, links, images) | Tested in Safari 27 |
| Saving files to `~/Downloads`, with subfolders | Tested in Safari 27 |
| Thread to Markdown | Unit-tested, not yet run in Safari; threads longer than X's first page are cut there |
| Popover: download, copy, Notion, Obsidian, PDF, other formats | Built, not yet run in Safari |
| Saving images and videos next to the Markdown | Built, not yet run in Safari |
| Link cards and polls | Not exported on X's current web client |
| Button on each post, right-click on a post in a timeline | Not working on X's current web client |
| Batch export (bookmarks, profile, likes, timeline) | Not working on X's current web client |

"X's current web client" is the rewritten x.com interface. plume reads posts from X's own `TweetDetail` response there; the features marked as not working still depend on the older page markup.

## Build and install

You need macOS with Xcode and Node.js 22 or later. A paid Apple Developer account is not required.

```bash
npm install
npm run package
open safari/build/plume.app
```

`npm run package` builds the extension into `dist/`, then builds `safari/build/plume.app` with an ad hoc signature. Opening the app once registers the extension with Safari.

### Enable it in Safari

An ad hoc build counts as unsigned, so Safari needs to be told to load it:

1. Safari > Settings > Advanced: turn on "Show features for web developers".
2. Safari > Settings > Developer: turn on "Allow unsigned extensions". Safari asks for your password and turns this off again every time it quits.
3. Safari > Settings > Extensions: tick plume.
4. Open a post on x.com, click the plume icon in the toolbar, and choose "Always Allow on This Website".

To skip step 2, sign the build with your own development certificate (a free Apple ID in Xcode is enough):

```bash
PLUME_TEAM_ID=YOURTEAMID npm run package
```

### Update

Pull, run `npm run package` again, and open the app once more. Reload any x.com tabs that were already open.

### Debug

- Background script: Develop > Web Extension Background Content > plume.
- Popover: Control-click inside it > Inspect Element.
- Content scripts: open Web Inspector on the x.com tab and pick plume in the console's context menu.
- Native file writer: `log stream --predicate 'eventMessage CONTAINS "plume"'`.

## Use

Open a post, thread, or article on x.com and click the plume icon.

- **Save to** chooses what the main button does. The four tiles are Markdown, PDF, Notion, and TXT; the More row under them holds HTML, JSON, CSV, and Obsidian. Command-Return runs it.
- **Notion** copies the post as Markdown without the metadata block, ready to paste into a Notion page.
- **Obsidian** copies the note and opens Obsidian to create it. This replaces what was on your clipboard.
- **Copy**, the button beside the main one, puts the chosen format on the clipboard.
- **Options** hold the per-export switches; the collapsed row names the ones that are on. The button at the top right holds what you set once: download subfolder, filename template, Obsidian vault, frontmatter fields.
- **Batch export**, at the bottom, opens the batch view.

Files go to `~/Downloads`. They are written by the plume app rather than by Safari, so they do not appear in Safari's downloads list.

## Develop

```bash
npm run build       # extension only, into dist/
npm run watch       # rebuild scripts on save
npm test            # unit tests
npm run typecheck
swift scripts/render-icons.swift   # re-render icons from design/*.svg
```

[`docs/architecture.md`](docs/architecture.md) explains how a page becomes a file. The Xcode project in `safari/` references the files in `dist/`; if the set of built files changes, regenerate it with `xcrun safari-web-extension-converter`.

## Origin and license

plume is derived from [XClipper](https://github.com/zendegani/XClipper) by Ali Zendegani: the extraction engine, the document model, and the export pipeline are XClipper's work. plume adds the Safari port, support for X's rewritten web client, and its own interface.

It is distributed under the same terms, the [PolyForm Noncommercial License 1.0.0](LICENSE.md). You may use, change, and share it for any noncommercial purpose. Commercial use needs a separate license from the copyright holder named in `LICENSE.md`.

Copyright © 2026 Ali Zendegani (XClipper). Changes in plume copyright © 2026 Kaan Fırat.
