# plume: agent guide

plume is a Safari Web Extension for macOS that saves posts, threads, and articles from X as Markdown, PDF, HTML, JSON, CSV, or plain text. It is derived from [XClipper](https://github.com/zendegani/XClipper); the extraction engine, the Content AST, and the export pipeline come from there. plume adds the Safari port, support for X's rewritten web client, and its own popover.

Read these before changing code:

- [`README.md`](README.md): what works today, and how to build, install, and debug
- [`GLOSSARY.md`](GLOSSARY.md): the product terms, with the words to avoid
- [`docs/architecture.md`](docs/architecture.md): how a page becomes a file, plus the navigation map from each responsibility to its modules and tests
- [`docs/ast-schema.md`](docs/ast-schema.md): the field-level contract of the Content AST
- [`docs/testing.md`](docs/testing.md): snapshots, fixtures, and what a green run does not prove
- [`docs/adr/`](docs/adr/): why the AST, the batch design, and the GraphQL path exist
- [`PRIVACY.md`](PRIVACY.md): what the extension reads, stores, and requests

## Commands

```bash
npm install
npm run typecheck   # tsc --noEmit, strict, no unused locals or parameters
npm test            # vitest + jsdom
npm run build       # extension only, into dist/
npm run watch       # rebuild scripts on save (static files are copied once)
npm run package     # dist/ plus safari/build/plume.app (needs macOS and Xcode)
npm run dead-locales
swift scripts/render-icons.swift   # re-render icons from design/*.svg
```

Run `npm run typecheck` and `npm test` before calling a change done. Neither one exercises Safari.

## Layout

```text
src/
  content/      content scripts: DOM extraction (dom-to-ast/), x-web.ts for the rewritten client, injector, preview
  graphql/      X GraphQL JSON to Content AST, feed pagination, TweetDetail, x-web-normalize
  ast/          Content AST types and the renderers (Markdown, PDF HTML, digest)
  background/   service worker: message router, native downloads, batch engines, zip, context menus, print tab
  popup/        the popover; popup.css is structure and state, plume.css is the look
  platform/     native-downloads.ts, the extension's end of the native messaging channel
  shared/       logic used by both popup and content script (settings, post-process, media, obsidian, ledger)
  types/        message actions and payloads
  print/        extension-origin page that calls window.print() for PDF
  _locales/     en, de, es, fr, ja, zh_CN
  manifest.json
safari/plume/   Xcode project: the macOS app and the app extension that writes files
scripts/        package.mjs, find-dead-locale-keys.mjs, render-icons.swift
design/         icon sources (SVG)
tests/          vitest suites and fixtures
docs/           architecture, AST schema, testing, ADRs
```

`dist/` and `safari/build/` are build output and are not committed.

## Rules that are easy to break

- **The Content AST is the source of truth.** Acquisition (`content/dom-to-ast/`, `graphql/`) produces a `Document`; renderers in `ast/` read only the `Document` and never touch the DOM or X's JSON. A `Document` must stay JSON-serializable because it crosses the `chrome.runtime` message boundary.
- **Exported output is product.** A change to what lands in a user's Markdown, frontmatter, or filename is a behavior change. Make it deliberately, update the snapshot in the same commit, and say why. Frontmatter holds what a user would query or display, never diagnostics.
- **A failing snapshot is a signal.** Find out why it changed before touching the fixture. See [`docs/testing.md`](docs/testing.md).
- **Every background message goes through the route table.** Add an action as a row in `src/background/background.ts` with its trusted senders, declared in `src/types/messages.ts`; `router.ts` checks the sender before the handler runs, and `tests/message-routes.test.ts` checks the table. Do not add a separate `onMessage` listener.
- **Safari has no downloads API.** Files are written by the app extension (`safari/plume/plume Extension/SafariWebExtensionHandler.swift`) over native messaging, under `~/Downloads` only. Paths are sanitized on both ends. The media host allowlist exists twice, in `src/shared/media.ts` and in the Swift handler; change both together.
- **Every bundle is a classic script.** `build.mjs` emits IIFE for all five entries, since content scripts cannot be modules and Safari's packager rejects a module-typed background worker. Target is `safari17`.
- **Permissions stay minimal.** A new manifest permission, host, or dependency needs a concrete reason and a `PRIVACY.md` update. No remote scripts, no `eval`, no string timers.
- **Keep the compatibility names.** Storage keys, message actions, URL markers, and internal names such as `ManualBatch*`, `FAST_BATCH_*`, `batchMode: manual | auto | super`, and `#plume=batch` keep their spelling so saved settings and jobs keep working. The list is in `docs/architecture.md` under "Compatibility names and historical terms". Use the GLOSSARY terms (Scroll, Auto Full, Auto Fast) in UI text, docs, and new code.
- **Locales move together.** `src/_locales/en/messages.json` is the canonical key set. Add or remove a key in all six locales, and run `npm run dead-locales` after removing UI.
- **The Xcode project lists the files in `dist/`.** If the set of built files changes (a new entry in `build.mjs`, a new static file, a new locale), regenerate it with `xcrun safari-web-extension-converter` and check that `npm run package` still builds.
- **Root dotfiles are local.** `.gitignore` excludes every root dotfile and dot-folder except `.gitignore` and `.github/`. Agent instructions that should be shared belong in this file, not in a dot-folder.

## Two web clients

X serves two interfaces, and plume handles them differently.

- The older client: the DOM extractor (`content/dom-to-ast/`) reads the page markup. The in-page button, right-click target detection (`content/injector.ts`), and all three batch engines still depend on it.
- The rewritten client: the page has none of that markup. A single export asks X for the post through `src/content/x-web.ts`, and `src/graphql/x-web-normalize.ts` rewrites the response into the shape the GraphQL mappers understand.

When fixing an export bug, find out which client produced it first. The table in `README.md` says which features work on which client.

## Honest status

`README.md` separates "Tested in Safari" from "Unit-tested" and "Built, not yet run in Safari". Keep that distinction when you report work: passing unit tests do not mean a feature works in Safari, and only a person running the built app can move a row to "Tested in Safari". Update the table when a feature's state changes.

## Style

- TypeScript, ES modules in source. Match the surrounding file's formatting.
- Prefer adding to an existing module over creating one, unless the responsibility is clearly separable.
- Comments explain why, not what.
- No abstraction for single-use code.
- Smallest change that solves the problem; keep refactors separate from fixes and features.

## License and attribution

plume is distributed under the PolyForm Noncommercial License 1.0.0, the same terms as XClipper. Keep `LICENSE.md`, the "Origin and license" section of `README.md`, and the attribution headers in the Swift sources intact. Do not add code or assets under terms that conflict with a noncommercial license.
