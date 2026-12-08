# Privacy

plume runs on your Mac. It has no server, no account, no analytics, and no telemetry. The only network requests it makes go to X, for the content you asked it to save.

## What it reads

- **The x.com page you are on.** The content scripts run on `x.com` only, and only after you allow the extension on that site in Safari. They read the post, thread, or article you export.
- **Your X session, for requests to X.** On X's rewritten web client, plume asks X for the post through the same `api.x.com/graphql` endpoint the page uses, sending your session's CSRF token as the page does. Your password is never seen or stored.
- **Your X request headers, only if you opt in.** The Auto Full and Auto Fast batch engines and local video saving need the optional `webRequest` permission, which Safari asks you to grant when you choose them. With it, plume captures the authorization header and CSRF token of your own requests to X and replays them to fetch your bookmarks, likes, or a profile's posts. They are kept in session storage, which is cleared when the browser session ends, and they are sent nowhere but X.

## Where requests go

| Host | Why |
|---|---|
| `x.com`, `api.x.com` | Fetch the posts, threads, articles, and feeds you export |
| `pbs.twimg.com`, `video.twimg.com`, `abs.twimg.com`, `abs-0.twimg.com` | Download images and videos when you save media next to the file |

Media downloads are limited to those hosts. Images hosted elsewhere stay as remote links in the Markdown.

## What it stores

- **Settings** (format, download subfolder, filename template, Obsidian vault name, frontmatter fields) and the **export history** used to skip posts a batch already exported, in the extension's local storage on your Mac. Reset history clears the history.
- **In-progress batch jobs and the captured session headers**, in session storage.
- **Your exports**, as files under `~/Downloads`. The app that carries the extension is sandboxed with access to the Downloads folder only, and it writes nowhere else.

Nothing is synced or uploaded.

## Other apps

- **Copy** and **Notion** put the export on your clipboard. Nothing is sent to Notion.
- **Obsidian** copies the note to your clipboard, replacing what was there, and opens an `obsidian://` link so Obsidian creates the note from it. The note text is not placed in the link.

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Read the current page when you click the toolbar icon |
| `storage` | Remember settings and export history |
| `contextMenus` | Add the save and copy actions to the right-click menu on x.com |
| `alarms` | Keep a batch job alive while the background worker idles |
| `nativeMessaging` | Hand files to the plume app, since Safari has no downloads API |
| `x.com` (optional host) | Run the content scripts on x.com once you allow it |
| `webRequest` (optional) | Auto Full, Auto Fast, and local video saving, as described above |

## Changes

A change that adds a permission, a host, or a new kind of stored data must update this file in the same commit.
