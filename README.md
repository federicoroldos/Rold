<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.png">
  <img src=".github/assets/banner-light.png" alt="Rold: an AI agent in your browser" width="100%">
</picture>

<br>

[![Chromium](https://img.shields.io/badge/Chromium-116%2B-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)](#installation)
[![Firefox](https://img.shields.io/badge/Firefox-142%2B-FF7139?style=for-the-badge&logo=firefoxbrowser&logoColor=white)](#installation)
[![Manifest V3](https://img.shields.io/badge/Manifest-V3-8b7bff?style=for-the-badge)](manifest.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-ff8a4c?style=for-the-badge)](LICENSE)

An AI chat on every new tab that is also a browsing agent, for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers, and Firefox. It searches the web, reads pages, and opens, clicks and types in your tabs, with OpenCode's **free models** through OpenCode CLI, **OpenCode Go** (subscription), your **ChatGPT** account (directly or through Codex CLI) or **Claude Code**, for Claude, GPT, DeepSeek, Kimi, GLM and more.

</div>

<p align="center">
  <img src=".github/assets/agent.png" alt="Rold comparing the MacBook Air M4, ThinkPad X1 Carbon and Dell XPS 13 for programming: it searched twice, read three store and spec pages, and answered with a table of prices in US$ and specs." width="100%">
</p>

## Features

### 🧭 An agent that uses your browser
Ask for something and it does the steps: searches, reads pages, opens tabs, clicks, types and fills in forms, and you see each step as it happens. Longer tasks get a checklist, and it reads several pages at once. The tabs it opens go into their own **Rold** tab group.

### 🛒 Prices from where you are
It works out your country from your time zone, so stores, prices and currencies match where you live.

### 🗺️ Knows popular sites
Built-in guides for Gmail, Outlook, Google Calendar, Docs, Drive, Maps, GitHub, Slack, Notion, Jira, Linear, Trello, Amazon, YouTube, LinkedIn, X, Reddit, WhatsApp Web and Discord.

### ✉️ Drafts, visuals and files
Emails, posts and events come back as cards you can copy or open in Gmail, Outlook, X or Google Calendar. It draws charts and diagrams in the answer, reads the files you attach, and saves what it makes as a file.

### 🖱️ Sees and uses any page
With **Computer use** on (Settings → Agent, Chromium only), it takes screenshots and uses a real mouse and keyboard, so canvas apps, maps and drag and drop work too. Models that see images also read charts, dashboards and scanned PDFs, and it reads long tables, frames and PDFs inside pages.

### 🧑‍🏫 Shows you how
Ask *"how do I…?"* and it points at each button or field on your page, one step at a time, instead of doing it for you.

### 🛡️ You decide how much it can do

| Mode | What the agent can do |
| :-- | :-- |
| **Read only** | Search and read pages and tabs. No clicking or typing. |
| **Guard** *(default)* | Everything, but it asks before sending, buying, deleting, publishing or booking. |
| **Full access** | Everything, without asking. |

Password and card fields are always off-limits.

<p align="center">
  <img src=".github/assets/settings.png" alt="Settings: an account with its model, and the agent options: permissions, messages sent while it works, Computer use and web search." width="100%">
</p>

### 💬 Talk to it while it works
Type while it works to correct it, or queue messages for when it finishes. **⏸ Pause** lets you take over the browser. Tasks keep running in the background and notify you when they need your approval.

### 🧠 Instructions and facts
Tell it how to answer in **Settings → Instructions and Facts**, and it follows that in every chat. It remembers facts about you and notes about the sites you use, and you can edit or delete each one.

### ⏰ Routines
Tasks that run on their own, once or on a schedule, and notify you with the result. You can ask it to set one up.

### 🔗 Share a chat
**Share** saves a chat as one web page anyone can open, with no tracking.

<p align="center">
  <img src=".github/assets/share.png" alt="A shared chat opened in the browser: the laptop comparison with its sources and table, as one page that works without Rold." width="100%">
</p>

<a id="installation"></a>

## Installation

Download the zip for your browser from the [latest release](../../releases/latest): `Rold-<version>-chromium.zip` for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers, or `Rold-<version>-firefox.zip` for Firefox.

### Chrome, Edge, Brave, Opera, Vivaldi…

1. Extract the zip to a folder you'll keep (or `git clone` this repo).
2. Open the extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions`…) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder with `manifest.json` in it.
4. Open a new tab. If the browser asks about the changed new tab page, choose **Keep changes** (or **Keep it**).
5. Settings opens by itself: connect a coding agent CLI (see below), paste an OpenCode Go key or sign in with ChatGPT, then pick a model.

To update, open **Settings → Updates** and click **Check for updates**, then **Install**: Rold downloads the new version, writes it into its folder (you pick the folder once) and reloads. Or extract the new version over the old folder and click **↻** on Rold in the extensions page. If you cloned the repo, use `git pull` instead.

### Firefox (142 or later)

1. Open `about:debugging#/runtime/this-firefox` and click **Load Temporary Add-on…**.
2. Pick `Rold-<version>-firefox.zip` (or the `manifest.json` inside it, once extracted).
3. Open a new tab, then follow step 5 above.

To update, **Settings → Updates** downloads the new zip; load it the same way.

A temporary add-on stays until Firefox restarts.

<details>
<summary>Keep it installed</summary>
<br>

In Firefox Developer Edition or Nightly, set `xpinstall.signatures.required` to `false` in `about:config`, then install the zip from `about:addons` (⚙ → **Install Add-on From File…**). Or wait until Rold is listed on Firefox Add-ons.

</details>

To build both zips from the source, run `store/build.ps1` (they land in `dist/`).

## Accounts

| Provider | Plan | What you need | Models |
| :-- | :-- | :-- | :-- |
| **OpenCode CLI** | Free | [OpenCode](https://opencode.ai) on this computer (`npm i -g opencode-ai`), Node.js, and a one-time setup. No API key | OpenCode's free models (DeepSeek, Big Pickle…) and its other models |
| **OpenCode Go** | Subscription | Key from your [OpenCode Go](https://opencode.ai/console/go) subscription | Everything in Go, including its free models |
| **ChatGPT** | Subscription | Sign in with a paid ChatGPT account (Plus, Pro, Business…). No API key | The GPT models your plan offers in Codex |
| **Codex** | Subscription or API key | [Codex CLI](https://github.com/openai/codex) on this computer (`npm i -g @openai/codex`), signed in with your ChatGPT plan or an OpenAI API key, Node.js, and a one-time setup | The GPT models Codex offers you |
| **Claude Code** | Subscription or API key | [Claude Code](https://claude.com/claude-code) on this computer, signed in with your Claude plan (Pro, Max…) or a Claude Console API key, Node.js, and a one-time setup | Sonnet, Opus, Fable and Haiku |

ChatGPT and Codex usage counts toward your plan's Codex limits (or your API bill), and Claude Code usage toward your Claude plan's limits (or your API bill). OpenCode's free models have their own usage limits, and their providers may use what you send to improve them. Under the chat box you switch provider, model and thinking effort.

**Coding agent CLIs: Claude Code, OpenCode CLI, Codex CLI (setup once):** install the CLI and run it once to sign in (`claude`, `opencode` or `codex`). Then copy the command from Settings → the CLI's tab (`npx -y` with the bridge package from Rold's GitHub release, and Rold's id) and run it in a terminal; it finds every CLI you have (Windows, macOS and Linux). While Settings is open, Rold notices the command ran within a few seconds: the command leaves every CLI's tab and each installed CLI connects on its own. The CLIs work in Chromium browsers, not in Firefox yet. Rold sends your messages to the CLI, which works with Rold's browser tools. A CLI you install later is found when you press Connect. With a CLI, a switch under the chat box picks:
- **Default**: the browser and web search only. The CLI runs from an empty folder, and its own file and command tools are off or refused.
- **Files and terminal**: adds the CLI's tools for files and commands in one folder (Documents\Rold, or the one you set). Every command or file change asks you first, and Read only refuses them all.

> [!NOTE]
> Rold doesn't take OpenAI or Anthropic API keys itself. To use one, sign Codex CLI or Claude Code in with it, and pick that CLI in Rold.

### Using your plan through Rold

Rold can run on the plans you already pay for, but those plans are made for each provider's own apps, and their terms decide whether you may use them from other software. **Check your provider's terms before you connect a plan, and use it at your own risk.**

- **Claude Code:** Anthropic's [Claude Code legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) says third-party products may not route requests through Claude Free, Pro or Max plan credentials. Rold never handles your Claude sign-in (the `claude` command you installed signs in and talks to Anthropic itself), but using your Claude plan through Rold may still go against Anthropic's terms. Signing Claude Code in with a Claude Console API key avoids this.
- **ChatGPT and Codex:** Rold's ChatGPT sign-in uses the same sign-in and backend as OpenAI's Codex CLI, and Codex CLI runs on your ChatGPT plan. OpenAI's [terms](https://openai.com/policies/terms-of-use/) apply, and OpenAI can change or limit this kind of access. Signing Codex CLI in with an OpenAI API key avoids relying on your plan.
- **OpenCode:** OpenCode Go and OpenCode's free models are used with OpenCode's own key or CLI, under OpenCode's terms. Free models have usage limits, and their providers may use what you send to improve them.

A provider can limit, block or suspend accounts that use their plans this way. Rold isn't affiliated with any of them and can't prevent that. The full terms are in [TERMS.md](TERMS.md).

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
> Browsers don't let extensions read or control their own internal pages (`chrome://`, `edge://`, `about:` and the like) or the add-ons store. For build and browser details, `browser_info` tells the agent which Rold and browser version you're on.

## Privacy

- Your API keys, ChatGPT sign-in, chats, facts and the list of pages it read stay in this browser profile. They're never synced or sent anywhere else.
- Your messages, and the pages the agent reads (your company's internal systems too), go only to the provider you picked. Web searches go to Exa and to DuckDuckGo or Bing.
- **Settings → Privacy** lists sites Rold never reads, scans, captures or acts on (your bank, HR, anything you shouldn't share).
- No analytics, no tracking, no servers of its own.

The [Privacy Policy](PRIVACY.md) has the details, and the [Terms of Use](TERMS.md) cover using your AI accounts through Rold.

<details>
<summary><b>Project structure</b></summary>
<br>

```
manifest.json         MV3 manifest: new tab override
background.js         toolbar button, routine alarms
newtab.html           new tab page
routine.html          background runner for routines
visual.html           sandboxed page that runs visuals and the share preview (Chromium)
css/app.css
js/app.js             UI: chats, composer, settings, approvals
js/focus.js           puts the cursor in the message box of a new tab
js/chime.js           the sound when an answer is finished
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
js/timer.js           a worker that keeps short waits on time while Rold's tab is in the background
lib/pdfjs/            Mozilla's pdf.js, unmodified (Apache 2.0)
native/               the bridge to the coding agent CLIs (host.mjs) and its setup (install.mjs), attached as rold-bridge.tgz to the releases that change it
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

<sub>MIT License · [Terms of Use](TERMS.md) · [Privacy Policy](PRIVACY.md) · Not affiliated with, or endorsed by, Anthropic, OpenAI, OpenCode, Google, Microsoft or Mozilla. Claude, Claude Code, ChatGPT, Codex and OpenCode are trademarks of their owners.</sub>
