# Store submissions

Everything to copy and paste into each store. Most of it is the same everywhere. The images are in `store/images/`.

| Store | Dashboard | Package | Notes |
| :-- | :-- | :-- | :-- |
| Chrome Web Store | [Developer Dashboard](https://chrome.google.com/webstore/devconsole) | `dist/Rold-<version>-chromium.zip` | One-time US$5 developer registration. Also covers Brave, Vivaldi, Arc and other Chromium browsers that install from it. |
| Edge Add-ons | [Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview) | `dist/Rold-<version>-chromium.zip` | Free. |
| Firefox Add-ons (AMO) | [Developer Hub](https://addons.mozilla.org/developers/) | `dist/Rold-<version>-firefox.zip` | Free. Firefox 142 or later. |

Opera's add-ons store takes the same Chromium zip at [addons.opera.com/developer](https://addons.opera.com/developer/), with the same texts.

## Package

Build both zips (they land in `dist/`):

```powershell
powershell -ExecutionPolicy Bypass -File store\build.ps1
```

Pushing a version tag also builds them and attaches them to the GitHub release.

## Every release

1. Run the checks that need no model (`node lint.mjs`, `node unit/loop.mjs` and `node e2e/ui.mjs`, in `tests/`), and one or two tasks of `node e2e/run.mjs` with a real one.
2. Update `js/news.js`: the version, and short lines (one per slide, as many as the version needs) with only what is new in that very version. The old lines and their pictures go. A small release (1.6.1) keeps the lines and pictures of the one before it (1.6.0): only `version` changes, and `from` stays. Each line says what the person gets and has a new screenshot of the real Rold in `icons/news/` (dark and light, 1080 × 588, the whole subject centered). The lines are approved before anything is published. Rold opens it once after the update. The build stops if it's about another version.
3. Write `store/release-notes/<version>.md`: the GitHub release uses it, with `store/install.md` after it.
4. If anything on screen changed, take the screenshots again: `node tests/shots.mjs` makes the ones in `.github/assets/` and `store/images/`.
5. Read `README.md`, `PRIVACY.md`, `TERMS.md`, `native/README.md` and this file, and fix what the version changed.
6. Leave `js/update.js` alone unless the updater itself needs a fix: Microsoft Defender can take a new version of it for a threat and stop the update (it did with 1.4.0 and 1.4.1). New pictures go under `icons/`, which it already cleans up.
7. If anything in `native/` changed, raise `HOST_VERSION` in `native/host.mjs` and `BRIDGE` in `js/agent.js`, with this release's version: the release then carries the new bridge, and Rold tells people to update theirs.
8. Put the version in `manifest.json`, commit as `Release <version>: …` and push the tag `v<version>`.

The Firefox zip has its own manifest, written by the build: background scripts instead of a service worker, and no `favicon` or `debugger` permissions (Firefox has no such APIs). That means no computer use in Firefox, and charts there are drawn without scripts.

## Properties

- **Category:** Productivity (Chrome, Edge). Firefox: **Tabs** and **Search Tools**.
- **Language:** English
- **Website / homepage:** https://github.com/federicoroldos/Rold
- **Support:** https://github.com/federicoroldos/Rold/issues
- **License (Firefox):** MIT
- **Mature content:** no
- **Visibility:** Public, all markets/regions

## Privacy

### Single purpose description

Rold replaces the new tab page with an AI assistant that can browse for the user: it searches the web, reads pages and carries out tasks in the user's tabs, using a coding agent CLI the user installed on their computer and signed in to themselves (OpenCode, Codex CLI or Claude Code).

### Permission justifications

The Chrome Web Store and Edge ask for one per permission. Firefox doesn't ask, and its zip doesn't have the permissions marked "Chromium only".

| Permission | Justification |
| :-- | :-- |
| `storage` | Saves the user's settings, chats, instructions, facts and routines locally in the browser profile. |
| `unlimitedStorage` | Chat history and saved facts can exceed the default 10 MB local storage quota over time. |
| `tabs` | Lists the open tabs and reads their titles and URLs, so the assistant can tell which page the user means. Also opens, switches and closes the tabs the agent works in. |
| `activeTab` | Captures the visible area of a browser-internal page (for example the extensions page) after the user invokes Rold on that tab, because the browser blocks direct access to those pages. |
| `scripting` | Reads the text of a page, and clicks or types on it, when the user asks the assistant to read that page or act on it. When the user asks how to do something, it highlights the next button or field on their page and notices when they use it, to show the following step. |
| `favicon` (Chromium only) | Shows site icons next to the sources the assistant cites. |
| `tabGroups` | Keeps the tabs the agent opens in their own labeled "Rold" tab group, so they don't mix with the user's tabs. |
| `search` | When the user switches the message box to Search, sends what they typed to the browser's default search engine, instead of to the assistant. |
| `alarms` | Runs the scheduled routines the user creates (for example, a daily news summary). |
| `notifications` | Tells the user when a routine finishes, or when a running task needs their approval. |
| `debugger` (Chromium only) | Computer use, which the user can turn off in Settings. While a task runs, the debugger takes screenshots of the agent's tab and sends real mouse and keyboard input, so the agent can use interfaces the DOM can't reach: canvas apps, maps, editors, drag and drop. It attaches only during a task the user started, the browser shows its debugging bar the whole time, and it detaches when the task ends. |
| `downloads` | Saves files the user asks the assistant to make (for example a table as a CSV) into a "Rold" folder in Downloads, and downloads a file from a link when the user asks for it. |
| `bookmarks` (optional) | Requested only when the user turns on "Search on bookmarks" in Settings, so the assistant can find and add bookmarks when asked. |
| `sessions` (optional) | Requested only when the user turns on "Find and reopen closed tabs" in Settings, so the assistant can find and reopen a tab the user closed. |
| `history` (optional) | Requested only when the user turns on "Use browsing history" in Settings, so the assistant can find pages the user visited before. |
| `nativeMessaging` | Rold answers through the coding agent CLIs on the user's computer (OpenCode CLI, Codex or Claude Code). The permission is used only for them, so Rold finds its bridge as soon as the user installs it, with no extra prompt. Rold talks only to its own bridge, `com.rold.claude`, which the user installs on their computer with the command shown in Settings. The bridge starts the CLI the user picked and passes messages between it and Rold. |
| Host permission `<all_urls>` | The user can ask the agent to read or act on any website they choose. Pages are read only for tasks the user starts, or for routines they created. It also captures the visible area of the tab in front when a page shows something that isn't text (a chart, a scanned PDF) that the assistant needs to see. The user can list sites Rold must never read in Settings > Privacy. |

### Remote code

No. All code ships in the package. The extension talks to the AI provider through the CLI on the user's computer, and never loads or runs remote code.

### Data usage

Chrome and Edge ask which kinds of data the extension handles. Check these:

- **Personally identifiable information:** the user's messages, instructions and facts can contain it.
- **Authentication information:** the user's own Exa search key, only if they add one, which is sent only to Exa. The coding agent CLIs keep their own sign-in, which the extension never sees.
- **Personal communications:** pages the user asks the agent to read, such as email, can contain them.
- **Web history:** only when "Use browsing history" is on.
- **Website content:** page text and screenshots of the tabs the agent works in.

Certify all three statements: the data isn't sold to third parties, it isn't used for purposes unrelated to the single purpose, and it isn't used to determine creditworthiness or for lending.

Firefox reads the same information from the manifest (`data_collection_permissions`: authentication info, personally identifying info, personal communications, website content, search terms and browsing activity), and shows it to the user when they install.

### Privacy policy

URL (Chrome, Edge): https://github.com/federicoroldos/Rold/blob/main/PRIVACY.md

Terms of use, where a store asks for them (Edge's "Terms of use" field, Firefox's "License agreement" or "EULA" if wanted): https://github.com/federicoroldos/Rold/blob/main/TERMS.md

Firefox wants the policy as text: paste the contents of `PRIVACY.md`.

## Store listing (English)

### Summary (Firefox, at most 250 characters)

```
Your new tab as an AI agent that searches the web, reads pages and uses your tabs for you. Claude, GPT and more through OpenCode, Codex or Claude Code on your computer. Chats stay in your browser.
```

### Description: Chrome Web Store, Edge, Opera

```
Rold turns every new tab into an AI assistant that can also use your browser for you.

Ask a question and it searches the web, reads the best sources and answers with links. Ask for a task and it does the steps itself: it opens tabs, clicks, fills in forms and presses keys, and you watch every step as it happens.

• Works with Claude, GPT, Gemini, DeepSeek, Kimi, GLM and more, through the coding agent CLIs on your computer: OpenCode CLI (free models, balance or OpenCode Go), Codex CLI or Claude Code. Setting one up takes a command in a terminal, once.
• Computer use: it sees tabs through screenshots and uses a real mouse and keyboard, so it can handle canvas apps, maps, editors and drag and drop. It closes cookie notices and popups that get in the way.
• You choose the permission level: Read only, Ask before acting (it asks before sending, buying, deleting or publishing), or Full access. It never types passwords or card numbers.
• Talk to it while it works: steer it mid-task, queue follow-ups, or pause and take over.
• Tasks keep running when you switch tabs or chats, and you get a notification when one needs your approval.
• Facts and instructions: tell it once how to answer and work, and it follows that in every chat. It learns facts about you as it goes, and you can see, edit and delete every one.
• Earlier chats: ask about something from another chat and it finds it, whichever model answered it. Export your chats to a file and import them in another browser.
• Routines: scheduled tasks, like a morning news summary or a price check, that run in the background and notify you. Manage them from Routines in the sidebar.
• Share a chat as a single web page that anyone can open in a browser, even without Rold. You see a preview first, and screenshots and attachments stay out unless you add them.
• Excluded sites: list the sites it must never read or act on, like your bank.

Private by design: your chats and facts stay in your browser, and each CLI keeps its own sign-in. Requests go only to the CLI you pick and its provider, and there are no analytics or tracking.

You use your own AI accounts, under each provider's terms: check that they allow using your plan from other software. Rold isn't affiliated with or endorsed by Anthropic, OpenAI or OpenCode. Terms of use: https://github.com/federicoroldos/Rold/blob/main/TERMS.md

Open source (MIT): https://github.com/federicoroldos/Rold
```

### Description: Firefox

No computer use (Firefox has no debugger for extensions).

```
Rold turns every new tab into an AI assistant that can also use your browser for you.

Ask a question and it searches the web, reads the best sources and answers with links. Ask for a task and it does the steps itself: it opens tabs, clicks, fills in forms and presses keys, and you watch every step as it happens.

• Works with Claude, GPT, Gemini, DeepSeek, Kimi, GLM and more, through the coding agent CLIs on your computer: OpenCode CLI (free models, balance or OpenCode Go), Codex CLI or Claude Code. Setting one up takes a command in a terminal, once.
• You choose the permission level: Read only, Ask before acting (it asks before sending, buying, deleting or publishing), or Full access. It never types passwords or card numbers.
• Talk to it while it works: steer it mid-task, queue follow-ups, or pause and take over.
• Tasks keep running when you switch tabs or chats, and you get a notification when one needs your approval.
• Facts and instructions: tell it once how to answer and work, and it follows that in every chat. It learns facts about you as it goes, and you can see, edit and delete every one.
• Earlier chats: ask about something from another chat and it finds it, whichever model answered it. Export your chats to a file and import them in another browser.
• Routines: scheduled tasks, like a morning news summary or a price check, that run in the background and notify you. Manage them from Routines in the sidebar.
• Share a chat as a single web page that anyone can open in a browser, even without Rold. You see a preview first, and screenshots and attachments stay out unless you add them.
• Excluded sites: list the sites it must never read or act on, like your bank.

Private by design: your chats and facts stay in your browser, and each CLI keeps its own sign-in. Requests go only to the CLI you pick and its provider, and there are no analytics or tracking.

You use your own AI accounts, under each provider's terms: check that they allow using your plan from other software. Rold isn't affiliated with or endorsed by Anthropic, OpenAI or OpenCode. Terms of use: https://github.com/federicoroldos/Rold/blob/main/TERMS.md

Open source (MIT): https://github.com/federicoroldos/Rold
```

### Images

| Field | File |
| :-- | :-- |
| Store icon (Chrome: 128 × 128) | `store/images/icon-128.png` (a copy of `icons/icon128.png`) |
| Extension logo (Edge: 300 × 300) | `store/images/logo-300.png` |
| Small promotional tile (440 × 280) | `store/images/tile-small-440x280.png` |
| Large promotional tile / marquee (1400 × 560) | `store/images/tile-large-1400x560.png` |
| Screenshots (1280 × 800) | `store/images/screenshot-1-agent.png` … `screenshot-5-routines.png` |

Firefox takes the screenshots only (the icon comes from the package). Leave out the computer use screenshot there, if any shows it.

### Search terms (Edge only)

At most 7 terms and 21 words.

```
AI agent; new tab; Claude; ChatGPT; browser automation; AI assistant
```

## Notes for reviewers

### Chrome Web Store and Edge

```
Rold answers through a coding agent CLI on the computer. For this test, use OpenCode CLI, whose free models need no account. It needs Node.js.

How to test:
1. Open a new tab. If the browser asks about the new tab page, choose "Keep changes". Settings opens on Accounts → OpenCode CLI.
2. In a terminal, run: npm i -g opencode-ai. Then run the command Settings shows there: it installs Rold's bridge for this user, with no admin rights. Rold connects on its own within a few seconds. Pick any model marked (free) and click "Use OpenCode CLI".
3. Ask: "What's on the front page of Hacker News?" The agent searches, opens a tab in the "Rold" group, reads it and answers.
4. Computer use: ask "Open https://excalidraw.com and draw a rectangle." The browser shows its debugging bar while the agent works. The bar goes away when the task ends.
5. Open any article in another tab, go back to Rold and ask "Summarize the page I was just on".

The debugger permission is used only during a task the user starts (screenshots and mouse/keyboard input), and it can be turned off in Settings → Agent → Allow computer use. The nativeMessaging permission is used only for Rold's bridge to the CLIs. The other tabs (Codex and Claude Code) work the same way and need an account with each. No remote code, analytics or developer-side servers.
```

### Firefox

AMO asks whether the code is minified or generated. Rold's own code isn't: the zip is the source as it is. The only minified files are the third-party library pdf.js in lib/pdfjs, unmodified from the official package, so no separate source upload is needed. Say so in the reviewer notes below.

```
Rold answers through a coding agent CLI on the computer. For this test, use OpenCode CLI, whose free models need no account. It needs Node.js.

How to test:
1. Open a new tab. Settings opens on Accounts → OpenCode CLI.
2. In a terminal, run: npm i -g opencode-ai. Then run the command Settings shows there: it installs Rold's bridge for this user, with no admin rights. Rold connects on its own within a few seconds. Pick any model marked (free) and click "Use OpenCode CLI".
3. Ask: "What's on the front page of Hacker News?" The agent searches, opens a tab in the "Rold" group, reads it and answers.
4. Open any article in another tab, go back to Rold and ask "Summarize the page I was just on".

About the linter warnings:
- The Function constructor in js/page.js is the run_js tool: a script the AI model writes for a task the user started, run in that web page (never in the extension). In the default mode, Ask before acting, the user approves each script first.
- innerHTML is set from js/markdown.js, which escapes all text before adding its own markup, and from templates whose values go through esc().
- debugger calls are guarded by feature checks and never run in Firefox.
- lib/pdfjs/pdf.min.mjs and lib/pdfjs/pdf.worker.min.mjs are Mozilla's pdf.js 6.5.438, unmodified from the pdfjs-dist npm package (legacy/build): https://www.npmjs.com/package/pdfjs-dist/v/6.5.438. Rold uses it to read the text of PDFs, with isEvalSupported off.

The source is the same for all browsers: https://github.com/federicoroldos/Rold (store/build.ps1 writes the Firefox manifest). The nativeMessaging permission is used only for Rold's bridge to the CLIs. No remote code, analytics or developer-side servers.
```
