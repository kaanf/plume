<p align="center"><img src="docs/hero.png" alt="plume's popover in safari, about to save a thread from x" width="100%"></p>

a safari extension that saves posts from x as files you keep.

open a post, a thread or an article on x.com, click the feather in the toolbar, and it lands in your downloads folder as markdown, with its images and videos next to it. or as a pdf, or on your clipboard ready for notion, or as a new note in obsidian.

it runs on your mac and nowhere else. no api key, no account, and the only requests it makes are the ones to x that the page makes anyway.

## what it does

- a post, with the post it replies to, as markdown
- x articles too: headings, lists, quotes, links and images
- images and videos saved in a folder beside the markdown file, when you set save locally to media. videos are capped at 720p, because the top quality can be a gigabyte
- frontmatter with the author, date, link and the numbers (likes, reposts, replies, bookmarks, views)
- files go to `~/Downloads`, or a subfolder of it that you pick
- your own filename template, and a mode that writes the frontmatter the way obsidian likes it

## built, but not tried in safari yet

i've only run part of it in real safari so far. these are written and unit-tested, and that's all i can promise:

- threads. ones longer than x's first page are cut there
- pdf, html, json, csv and plain text
- copy, notion and obsidian from the popover
- zipping an export into one file

## what's not in yet

x is moving everyone to a rewritten web interface, and plume reads posts there from x's own response instead of the page. these still depend on the old page and don't work on the new one:

- link cards and polls
- the button on each post, and right click on a post in a timeline
- batch export: bookmarks, likes, a profile, a timeline

## building

there's no download yet, so you build it:

```sh
npm install
npm run package
open safari/build/plume.app
```

you need macos with xcode and node 22 or later. opening the app once is what hands the extension to safari.

the build is signed ad hoc unless you tell it otherwise, and safari hides unsigned extensions. so either turn on "allow unsigned extensions" under safari › settings › developer (you get that tab from "show features for web developers" under advanced), or sign with your own team:

```sh
PLUME_TEAM_ID=YOURTEAMID npm run package
```

do the second one if you can. safari turns the unsigned setting off again every time it quits, which gets old fast.

then tick plume under safari › settings › extensions, open a post on x.com, click the feather and choose "always allow on this website".

after an update, run `npm run package`, open the app again and reload the x.com tabs you had open.

## using it

- **save to** picks what the big button does: markdown, pdf, notion or plain text, with html, json, csv and obsidian under more. ⌘↩ runs it
- **copy**, the button next to it, puts the same thing on your clipboard
- **options** are the switches for this export, and the row tells you which ones are on
- the ⋯ at the top right holds what you set once: the downloads subfolder, the filename template, your obsidian vault, the frontmatter fields

the files don't show up in safari's downloads list, because safari isn't the one writing them.

## permissions

- **x.com**: it only runs there, and only reads the post you ask for
- **downloads folder**: the app that carries the extension is sandboxed and can write there and nowhere else
- **webRequest**: optional, asked for when you pick media or one of the automatic batch engines. it lets plume see the headers your own browser already sends to x, so it can ask x for the same things the page does

## how it works

safari extensions can't download files. so plume is two things: the extension, and a small mac app around it. the extension hands every file to the app over native messaging, and the app writes it under `~/Downloads`. for images and videos it only gets the address and fetches them itself, so a 40mb video never has to squeeze through a message.

a post becomes a file in two steps. first it's turned into a plain document tree (the content ast), either from the page's markup on the old interface or from x's `TweetDetail` response on the new one. then a renderer turns that tree into markdown, pdf html or whatever you asked for. the renderers never look at the page, which is why the same post comes out the same from both interfaces.

video is the odd one. the page only has the poster image, the real mp4 is in x's response, so that's where plume takes it from.

[`docs/architecture.md`](docs/architecture.md) has the long version.

## project layout

```text
src/content/       reads the post: the page markup, or x's own response
src/graphql/       x's json into the document tree
src/ast/           the document tree and its renderers
src/background/    message routes, downloads, batch engines, zip
src/popup/         the popover
src/platform/      the extension's end of the line to the mac app
src/shared/        settings, filenames, frontmatter, media
safari/plume/      the mac app and the part that writes files
scripts/           packaging, icons
design/            icon sources (svg)
tests/             vitest suites and fixtures
```

for working on it:

```sh
npm run watch       # rebuild on save
npm test
npm run typecheck
```

## privacy

everything stays on your mac. no accounts, no analytics, no servers. plume talks to x and to x's media hosts, and that's it. [PRIVACY.md](PRIVACY.md) lists what it reads, keeps and asks for.

## where it comes from

plume started from [XClipper](https://github.com/zendegani/XClipper) by Ali Zendegani. the extraction engine, the document tree and the export pipeline are XClipper's work. plume adds the safari port, the new x interface, and its own popover.

---

made by Kaan Fırat
