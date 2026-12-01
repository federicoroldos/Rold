<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" alt="Rold: an AI agent in your browser" width="100%">
</picture>

<br>

[![Chromium browsers](https://img.shields.io/badge/Chrome%20%C2%B7%20Edge%20%C2%B7%20Brave%20%C2%B7%20Opera-116%2B-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](#installation)
[![Firefox](https://img.shields.io/badge/Firefox-142%2B-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white)](#installation)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-8b7bff?style=for-the-badge)](manifest.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-ff8a4c?style=for-the-badge)](LICENSE)

An AI chat on every new tab that is also a browsing agent, for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers, and Firefox. It searches the web, reads pages, and opens, clicks and types in your tabs, with **OpenCode Zen** (pay per use), **OpenCode Go** (subscription) or your **ChatGPT** plan, for Claude, GPT, Kimi, GLM and more.

</div>

<p align="center">
  <img src=".github/assets/agent.png" alt="Rold replying to an email: it opened the inbox and Ana's email, typed the reply and is waiting for approval before clicking Send." width="100%">
</p>

## Features

### 🧭 An agent that uses your browser
Ask for something and it does the steps: searches, reads pages, opens tabs, clicks buttons, fills in forms, moves sliders and presses keys. It answers a page's pop-up questions (*"Are you sure?"*, a prompt for a name) and follows links that open in a new tab. You see every step as it happens. The tabs it opens go into their own purple **Rold** tab group, so they never get mixed up with yours.

It keeps going until the job is done (up to 100 steps): it plans longer tasks as a checklist you can follow, does several steps at once on a page, splits research between helpers working in parallel, and checks its own work before it answers. Long tasks don't run out of room: old page reads are cleared as it goes, and it remembers what it did in earlier turns of the chat.

It's quick about it: it reads several pages at once, moves on from a site that doesn't answer within 12 seconds, reuses a page it already read in the chat, and shows how long each step took.

### 🛒 Prices from where you are
It works out your country from your time zone, so searches, stores and prices match where you live. It reads store results pages instead of guessing from search snippets, opens Mercado Libre straight in a tab, and keeps prices in the currency the store shows unless you ask for a conversion.

### 🗺️ Knows popular sites
Built-in guides for Gmail, Outlook, Google Calendar, Docs, Drive and Maps, GitHub, Slack, Notion, Jira, Linear, Trello, Amazon, YouTube, LinkedIn, X, Reddit, WhatsApp Web and Discord tell it the fastest way to get things done there, like direct links that skip menus.

### ✉️ Drafts, visuals and files
- Emails, messages, posts and calendar events come back as cards you can copy, or open straight in Gmail, Outlook, X or Google Calendar.
- It can draw charts, diagrams and small interactive widgets right in the answer. They run in a locked-down frame with no internet access. (In Firefox they're drawn without scripts, so they can't be interactive.)
- Attach files and images to a message (📎, paste or drag and drop). It can also save what it makes as a file, or download one for you.

### 🖱️ Sees and uses any page
With **Computer use** on (Settings → Agent), it takes screenshots of tabs and uses a real mouse and keyboard, so it works with anything on screen: canvas apps, maps, editors, drag and drop. On an unfamiliar page it starts with a labeled screenshot that boxes and numbers every control, including icon-only buttons and color swatches, so it knows what it's looking at and what each thing does. It works in background tabs without switching away from what you're doing. While it does, the browser shows a *"started debugging this browser"* bar, which goes away when the task ends; clicking **Cancel** on it stops screen control. With models that can't see images, it falls back to reading the page.

Computer use needs a Chromium browser. Firefox doesn't give extensions a way to do it, so there Rold uses the page's elements instead (clicking, typing and reading still work).

Even without Computer use (and in Firefox), a model that sees images can look at the tab in front, so it reads charts, dashboards and scanned PDFs too. Long tables that load rows as you scroll are read to the end, and content inside frames and PDFs shown in a page is read with the rest.

### 🧑‍🏫 Shows you how
Ask *"how do I…?"* or *"guide me"* and it doesn't do it for you: it rings the button or field on your own page with a short note and waits. When you click it (or fill it in), it looks at the new screen and points at the next step, until you're done. **Stop guiding** ends it, and so does sending any message.

### 🛡️ You decide how much it can do
The pill under the chat box sets the permission mode:

| Mode | What the agent can do |
| :-- | :-- |
| **Read only** | Search and read pages and tabs. No clicking or typing. |
| **Guard** *(default)* | Everything, but it stops and asks before anything important: sending, buying, deleting, publishing, booking. |
| **Full access** | Everything, without asking. |

Password and card fields are always off-limits.

### 💬 Talk to it while it works
- **Steer:** type while it's working and the message reaches it right away, so you can correct it mid-task.
- **Queue:** or have your messages wait and run as soon as it finishes.
- **⏸ Pause** to take over the browser yourself, then **Resume**.
- If it really needs a choice from you, it asks a quick question in the chat with buttons to answer.
- If a site wants you to sign in or solve a CAPTCHA, it does everything else and tells you what's left for you.
- Tasks keep running when you switch tabs or open another chat. If one needs your approval, the chat gets a badge and you get a notification.

### 🧠 Instructions and facts
**Settings → Instructions and Facts** is where you tell Rold how to answer and work (*"be brief, answer in Spanish, sort options from best to worst"*); it follows them in every chat. It also learns facts about you (where you live, how you like answers, who's who) and uses them in every chat. The same section lists every fact so you can add, edit or delete them. Turn off *Let Rold learn facts on its own* and it saves only what you ask it to remember. It can also look through your browsing history, your bookmarks and recently closed tabs if you turn those on, and remember the pages it read so it can find them again later. Tell it what something means on a site or an internal system (*"BLQ-CRED here means a credit hold; Accounts releases it"*) and it keeps that as a note for that site, which comes up whenever you're there.

### ⏰ Routines
Tasks that run on their own: every few minutes, daily, on weekdays, weekly, or once at a set time (*"remind me in 20 minutes"*). They run in the background and send a notification with the result. A routine can start a new chat each time or keep adding to an existing one, and you can ask the agent to set one up for you. **Routines** in the sidebar lists them, with their recent runs, and lets you add, run, pause, edit or delete one.

### 🔗 Share a chat
**Share** (top right of a chat) saves the chat as one web page that opens in any browser, on a phone or a computer, so you can send it to someone who doesn't use Rold. A preview shows exactly what's in it. Screenshots, your attachments and the agent's individual steps are left out unless you add them back. It names the models that answered and marks where you switched models. The page has no tracking and can't load anything from the internet.

<table>
  <tr>
    <td width="32%" valign="top"><img src=".github/assets/sidepanel.png" alt="The side panel summarizing the page next to it."></td>
    <td width="68%" valign="top"><img src=".github/assets/settings.png" alt="Settings: your instructions for every chat and the facts Rold knows about you, which you can edit or delete."></td>
  </tr>
</table>

<a id="installation"></a>

## Installation

Download the zip for your browser from the [latest release](../../releases/latest): `Rold-<version>-chromium.zip` for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers, or `Rold-<version>-firefox.zip` for Firefox.

### Chrome, Edge, Brave, Opera, Vivaldi…

1. Extract the zip to a folder you'll keep (or `git clone` this repo).
2. Open the extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions`…) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder with `manifest.json` in it.
4. Open a new tab. If the browser asks about the changed new tab page, choose **Keep changes** (or **Keep it**).
5. Settings opens by itself: paste an OpenCode key or sign in with ChatGPT, then pick a model.

To update, open **Settings → Updates** and click **Check for updates**, then **Install**: Rold downloads the new version, writes it into its folder (you pick the folder once) and reloads. Or extract the new version over the old folder and click **↻** on Rold in the extensions page. If you cloned the repo, use `git pull` instead.

### Firefox (142 or later)

1. Open `about:debugging#/runtime/this-firefox` and click **Load Temporary Add-on…**.
2. Pick `Rold-<version>-firefox.zip` (or the `manifest.json` inside it, once extracted).
3. Open a new tab, then follow step 5 above.

To update, **Settings → Updates** downloads the new zip; load it the same way.

A temporary add-on stays until Firefox restarts. To keep Rold installed for good, install it from Firefox Add-ons once it's listed there, or, in Firefox Developer Edition or Nightly, set `xpinstall.signatures.required` to `false` in `about:config` and install the zip from `about:addons` (⚙ → **Install Add-on From File…**).

To build both zips from the source, run `store/build.ps1` (they land in `dist/`).

## Accounts

| Provider | Plan | What you need | Models |
| :-- | :-- | :-- | :-- |
| **OpenCode Zen** | Pay per use | Key from [opencode.ai/zen](https://opencode.ai/zen) and a prepaid balance | Zen's paid models: Claude, GPT, Kimi, GLM, Qwen, DeepSeek… |
| **OpenCode Go** | Subscription | Key from your [OpenCode Go](https://opencode.ai/console/go) subscription | Everything in Go, including its free models |
| **ChatGPT** | Subscription | Sign in with a paid ChatGPT account (Plus, Pro, Business…). No API key | The GPT models your plan offers in Codex |

Zen's free models (the ones ending in `-free`, and `big-pickle`) only work inside OpenCode's own app, so Rold doesn't list them. ChatGPT sign-in uses the same login as OpenAI's Codex CLI, so usage counts toward your plan's Codex limits. Web search goes through DuckDuckGo, falling back to Bing, with every account.

Models load as soon as you paste a key or sign in. Under the chat box you can switch provider and model, and set the thinking effort for models that have it. **Auto** (the default) picks a level for each message: less for quick questions and guide steps, more for ones that need reasoning.

> [!NOTE]
> Claude models are used through OpenCode Zen or OpenCode Go. Anthropic accounts and OpenAI API keys aren't supported.

<details>
<summary><b>Everything the agent can do</b></summary>
<br>

| Tool | What it does |
| :-- | :-- |
| `web_search` | Search the web |
| `read_url` | Read any page or PDF (falls back to a background tab for sites that need JavaScript) |
| `list_tabs`, `read_tab` | See your open tabs and read them, including pages you're logged into, content inside iframes and PDFs (a PDF tab or one shown in the page), every row of a long list that loads as you scroll, or every mention of something on a long page |
| `browser_info` | Installed Rold and browser version, platform and current tab |
| `open_tab`, `navigate_tab`, `scroll_page`, `close_tab` | Drive tabs |
| `point_to` | Guide you: ring a button or field on your page with a short note, and wait for you to do that step before showing the next one |
| `get_page_elements`, `click_element`, `type_text`, `press_key`, `wait` | Use pages: buttons, links, forms, menus. After an action it shows only what changed |
| `batch_actions` | Several clicks, typing and keys on a page in one step |
| `run_js` | Run a short script on a page to read or change it when clicking is too slow (asks first in Guard) |
| `screenshot` | See a tab (charts, dashboards, scans), optionally with every control boxed and numbered; or show it to you as proof. Background tabs need Computer use |
| `click_at`, `type_keys`, `scroll_at`, `drag`, `computer_batch` | Real mouse and keyboard at screen coordinates or onto elements, one step or several at once (Computer use) |
| `request_approval`, `ask_user` | Ask you before doing something important, or ask a quick question |
| `update_todos` | Keep a checklist for longer tasks |
| `delegate` | Hand research to helpers that work in parallel |
| `read_skill` | Read a built-in guide for a site |
| `save_file`, `download_url` | Save text it made as a file, or download a file |
| `search_history` | Search your browsing history (only when turned on) |
| `search_bookmarks`, `add_bookmark`, `recently_closed` | Bookmarks and recently closed tabs (only when turned on) |
| `save_memory`, `forget_memory`, `search_memory` | Remember, forget or look up things about you, or notes about how a site works |
| `search_past_reads` | Find pages it read before (only when turned on) |
| `create_routine`, `list_routines`, `update_routine` | Set up, see and change scheduled tasks (asks first) |

</details>

> [!NOTE]
> Browsers don't let extensions read or control their own internal pages (`chrome://`, `edge://`, `about:` and the like) or the add-ons store. Open Rold's side panel on one of those pages (toolbar button, or right-click → **Summarize this page with Rold**) and `read_tab` can capture the visible area and read it from the screenshot with a vision-capable model. For build and browser details, `browser_info` is faster.

## Privacy

- Your API keys, ChatGPT sign-in, chats and memories stay in this browser profile. They're never synced or sent anywhere else.
- Your messages, and the pages the agent reads, go only to the provider you picked. Web searches go to DuckDuckGo or Bing. That includes your company's internal systems: the first time you use Rold on one, it reminds you.
- **Settings → Privacy** lists sites Rold never reads, scans, captures or acts on (your bank, HR, anything you shouldn't share).
- No analytics, no tracking, no servers of its own.

<details>
<summary><b>Project structure</b></summary>
<br>

```
manifest.json         MV3 manifest: new tab override, side panel, context menus
background.js         side panel (sidebar in Firefox), right-click menu, routine alarms
newtab.html           new tab page
sidepanel.html        side panel
routine.html          background runner for routines
visual.html           sandboxed page that runs visuals and the share preview (Chromium)
css/app.css
js/app.js             UI: chats, composer, settings, approvals
js/agent.js           providers (Anthropic Messages, OpenAI Responses, Chat Completions) + agent loop
js/tools.js           search, read, browser-control and computer-use tools
js/runner.js          runs a routine and saves its chat
js/routines.js        schedule math
js/storage.js         settings, chats, memories, routines
js/share.js           turns a chat into one shareable web page
js/place.js           the user's country from the time zone
js/skills.js          built-in guides for popular sites
js/update.js          Settings → Updates: checks GitHub and installs new versions
js/oauth.js           ChatGPT sign-in
js/compat.js          what differs between Chromium browsers and Firefox
js/markdown.js        safe markdown renderer
js/page.js            scripts run inside web pages: element snapshot, clicks, typing, highlights
js/pdf.js             reads the text of PDFs
lib/pdfjs/            Mozilla's pdf.js, unmodified (Apache 2.0)
store/build.ps1       builds the Chromium and Firefox zips
tests/e2e/            end-to-end tests: the real extension, a real model, local test pages
```

No build step to try changes: edit a file and reload the extension. The Firefox zip gets its own manifest, which `store/build.ps1` writes from `manifest.json`.

The end-to-end tests load Rold in a browser, ask a real model questions about local test pages (an ERP screen, a PDF, a scanned invoice, a chart, a long list, a guide) and check the answers and the tools it used. They need an OpenCode Go key:

```
cd tests
npm install
OPENCODE_API_KEY=... node e2e/run.mjs
```

`MODELS=a,b` compares models, `BROWSER=firefox` runs them in Firefox, `WEB=1` adds everyday tasks on real websites, and a test list (`node e2e/run.mjs guide-follow,grid-all-rows`) runs only those. See the top of `tests/e2e/run.mjs` for the rest.

</details>

## Bugs & feedback

Open an [issue](../../issues/new) with what you asked, what happened, and which provider and model you were using.

---

<sub>MIT License · Not affiliated with Anthropic, OpenAI, OpenCode, Google, Microsoft or Mozilla.</sub>
