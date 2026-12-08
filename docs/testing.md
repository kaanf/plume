# Testing plume

```bash
npm test            # all suites, vitest + jsdom
npm run test:watch
npm run typecheck
```

`tests/setup.ts` installs a minimal `chrome` API shim so content and background modules can be imported under jsdom. Tests never load the extension in a browser.

## What a green run does not prove

- **It does not prove a feature works in Safari.** No suite drives Safari, the popover, native messaging, or the app extension. The table in [`README.md`](../README.md) records what has been run in a real browser.
- **It does not prove the snapshot suites ran.** The suites below skip with a console warning when their input capture is missing, and the captures are not committed. On a fresh clone they all skip, and a suite whose cases were skipped this way can still be reported as passed. Read the warnings before trusting the result.

| Suite | Input (local only) | Committed expectation |
|---|---|---|
| `tests/extractor.test.ts` | `tests/fixtures/<handle>-<id>.html` | `tests/fixtures/<handle>-<id>.md` |
| `tests/ast-snapshot.test.ts` | the same `.html` | `tests/fixtures/<handle>-<id>.ast.json` |
| `tests/json-to-ast-live.test.ts`, parts of `tests/tweet-detail.test.ts` | `tests/_local/*.json` | assertions in the test |

The other suites build their inputs inline or read the small minified captures in `tests/fixtures/graphql/`, and always run.

## Snapshot rules

`extractor.test.ts` pairs each `.md` in `tests/fixtures/` with the `.html` whose name contains the status id from the snapshot's `source:` frontmatter, runs the extractor, and compares the Markdown byte for byte. `ast-snapshot.test.ts` does the same for the `Document`, for the fixtures listed in `AST_READY_FIXTURES`. Both normalize volatile fields (date and engagement counts) to `<ignored>` first.

When a change alters output:

1. Run `npm test` and read each diff.
2. Decide whether the diff is intended. Often it is not: fix the code, not the fixture.
3. For an intended change, update the `.md` or `.ast.json` in the same commit and explain why.

`toMatchFileSnapshot` writes a missing `.ast.json` on first run, so a new file in the diff needs the same review as a changed one.

## Capturing a DOM fixture

DOM fixtures come from X's older web client, the one the DOM extractor reads.

1. Log in to X. Anonymous visitors see only the first post of a thread.
2. Open the post, thread, or article permalink, scroll to the focused post, and wait for videos, images, and lazy embeds to finish loading. A capture taken mid-render produces a flaky fixture.
3. In the Web Inspector console, run `copy(document.documentElement.outerHTML)`.
4. Save it as `tests/fixtures/<handle>-<tweetId>.html`.
5. Export the same page with plume and save the Markdown as `tests/fixtures/<handle>-<tweetId>.md`.
6. Read the `.md` and confirm it holds nothing you would not publish.
7. To snapshot the AST as well, add the name to `AST_READY_FIXTURES` in `tests/ast-snapshot.test.ts`.
8. Run `npm test`.

The `.html` stays local (`.gitignore` excludes `tests/fixtures/*.html`): it is large and can hold session data. The `.md` and `.ast.json` are committed.

## Capturing a GraphQL response

The GraphQL mappers (`src/graphql/`) are tested against X's JSON.

1. On x.com, open Web Inspector > Network and filter for `graphql`.
2. Load the page that makes the request: `Bookmarks` for the bookmarks feed, `TweetDetail` for a post, thread, or article.
3. Copy the response body and save it under `tests/_local/` with the name the test looks for (`bookmarks-response.json`, `threaddetail-response.json`, `article.json`, `article-with-table.json`).

`tests/_local/` is ignored and must stay that way: a feed response is your own bookmarks, likes, or timeline. To commit a GraphQL fixture, cut the response down to the one public post the test needs, remove viewer-specific fields, minify it, and put it in `tests/fixtures/graphql/`.

## What must never be committed

- Anything under `tests/_local/`
- Raw `.html` page captures
- Request headers, cookies, or CSRF tokens from a logged-in session
