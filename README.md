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

An AI chat on every new tab that is also a browsing agent, for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers, and Firefox. It searches the web, reads pages, and opens, clicks and types in your tabs. It runs on the coding agent CLIs on your computer, each with your own account: **OpenCode** (free models, your balance or OpenCode Go), **Codex** and **Claude Code**, for Claude, GPT, Gemini, DeepSeek, Kimi, GLM and more.

</div>

<p align="center">
  <img src=".github/assets/agent.png" alt="Rold comparing the MacBook Air M5, ThinkPad X1 Carbon and Dell XPS 13 for programming: the pages it found, its pick, and a table of specs and prices with a link to each store." width="100%">
</p>

## Features

### 🧭 An agent that uses your browser
Ask for something and it does the steps: searches, reads pages, opens tabs, clicks, types and fills in forms, and you see each step as it happens. Longer tasks get a checklist, and it reads several pages at once. The tabs it opens go into their own **Rold** tab group.

### 🛒 Prices from where you are
It works out your country from your time zone, so stores, prices and currencies match where you live.

### 🗺️ Knows popular sites
Built-in guides for Gmail, Outlook, Google Calendar, Docs, Drive, Maps, GitHub, Slack, Notion, Jira, Linear, Trello, Amazon, Mercado Libre, Tiendamia, Skyscanner, YouTube, LinkedIn, X, Reddit, WhatsApp Web and Discord.

### ✉️ Drafts, visuals and files
Emails, posts and events come back as cards you can copy or open in Gmail, Outlook, X or Google Calendar. It draws charts and diagrams in the answer, reads the files you attach, and saves what it makes as a file.

### 🖱️ Sees and uses any page
With **Computer use** on (Settings → Agent, Chromium only), it takes screenshots and uses a real mouse and keyboard, so canvas apps, maps and drag and drop work too. It looks closer when something is too small to read, and it closes what gets in the way (cookie notices, turning them down when it can, offers, app invitations). Age checks, sign-ins and "I'm not a robot" are left to you. Models that see images also read charts, dashboards and scanned PDFs, and it reads long tables, frames and PDFs inside pages.

### 🧑‍🏫 Shows you how
Ask *"how do I…?"* and it points at each button or field on your page, one step at a time, instead of doing it for you.

### 🛡️ You decide how much it can do

| Mode | What the agent can do |
| :-- | :-- |
| **Read only** | Search and read pages and tabs. No clicking or typing. |
| **Ask before acting** *(default)* | Everything, but it asks before sending, buying, deleting, publishing or booking. |
| **Full access** | Everything, without asking. |

Password and card fields are always off-limits.

<p align="center">
  <img src=".github/assets/settings.png" alt="Settings: the three CLIs connected, the model for Claude Code, and the agent options: the chime, computer use, bookmarks, closed tabs, permissions and messages sent while Rold is working." width="100%">
</p>

### 💬 Talk to it while it works
Type while it works to correct it, or queue messages for when it finishes. **⏸ Pause** lets you take over the browser. Tasks keep running in the background and notify you when they need your approval. A short sound tells you when an answer is ready (Settings → Agent).

### 🧠 Facts and instructions
Tell it how to answer in **Settings → Facts and Instructions**, and it follows that in every chat. It remembers facts about you and notes about the sites you use, and you can edit or delete each one.

### 💬 Earlier chats
Ask about something from another chat ("which laptop did you recommend?") and Rold finds it, whichever CLI or model answered it. You can turn it off in **Settings → Privacy**. **Settings → Data** exports all your chats to a file and imports them in another browser.

### ⏰ Routines
Tasks that run on their own, once or on a schedule, and notify you with the result. You can ask it to set one up.

### 🔗 Share a chat
**Share** saves a chat as one web page anyone can open, in your Rold's theme and with no tracking. **Export for Rold** saves it as a file another Rold can import.

<p align="center">
  <img src=".github/assets/share.png" alt="A shared chat opened in the browser: the laptop comparison with its table, as one page that works without Rold." width="100%">
</p>

<a id="installation"></a>

## Installation

Download the zip for your browser from the [latest release](../../releases/latest): `Rold-<version>-chromium.zip` for Chrome, Edge, Brave, Opera, Vivaldi and other Chromium browsers, or `Rold-<version>-firefox.zip` for Firefox.

### Chrome, Edge, Brave, Opera, Vivaldi…

1. Extract the zip to a folder you'll keep (or `git clone` this repo).
2. Open the extensions page (`chrome://extensions`, `edge://extensions`, `brave://extensions`…) and turn on **Developer mode**.
3. Click **Load unpacked** and pick the folder with `manifest.json` in it.
4. Open a new tab. If the browser asks about the changed new tab page, choose **Keep changes** (or **Keep it**).
5. Settings opens by itself: connect a coding agent CLI (see [Accounts](#accounts)), then pick a model.

To update, open **Settings → Updates** and click **Check for updates**, then **Install**: Rold downloads the new version, writes it into its folder (you pick the folder once) and reloads. Or extract the new version over the old folder and click **↻** on Rold in the extensions page. If you cloned the repo, use `git pull` instead. After an update, Rold shows what's new once; **Settings → Updates → What's new** opens it again. The bridge to the CLIs (see [Accounts](#accounts)) is updated there too, in its own row.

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

Rold runs on the coding agent CLIs installed on your computer. You sign in to each one in its own app, and Rold holds no keys or accounts of its own.

| CLI | Install it | Sign in | Models |
| :-- | :-- | :-- | :-- |
| **OpenCode CLI** | `npm i -g opencode-ai` | Nothing for the free models. For more, `opencode auth login` with your [OpenCode](https://opencode.ai) balance or OpenCode Go subscription | The ones your account can use now: the free models always, Go's with a subscription, and the paid ones with balance |
| **Codex CLI** | `npm i -g @openai/codex` | `codex`, with a ChatGPT plan or an OpenAI API key | The GPT models Codex offers you |
| **Claude Code** | [Claude Code](https://claude.com/claude-code) | `claude`, with a Claude plan (Pro, Max…) or a Claude Console API key | Sonnet, Opus, Fable and Haiku |

Usage counts toward each CLI's own plan limits, balance or API bill. OpenCode's free models have their own usage limits, and their providers may use what you send to improve them.

**Setup (once):** you need Node.js. Install a CLI and sign in. Then copy the command from Settings → the CLI's tab (`npx -y` with the bridge package from Rold's GitHub release, and Rold's id) and run it in a terminal; it finds every CLI you have (Windows, macOS and Linux) and works with Chromium browsers and Firefox. While Settings is open, Rold notices the command ran within a few seconds: the command leaves every CLI's tab and each installed CLI connects on its own. A CLI you install later connects when you open the model list or press Connect.

Under the chat box you switch CLI, model and thinking effort. Opening the model list asks every CLI for its models again, so it always has the ones your accounts can use. Another switch there picks:
- **Default**: the browser and web search only. The CLI runs from an empty folder, and its own file and command tools are off or refused.
- **Files and terminal**: adds the CLI's tools for files and commands in one folder (Documents\Rold, or the one you choose in **Settings → Agent**). Every command or file change asks you first, and Read only refuses them all.

> [!NOTE]
> Before 1.4.0, Rold could also sign in with ChatGPT or take an OpenCode Go key. Those moved to Codex CLI and OpenCode CLI: updating deletes the old sign-in and key from Rold, and you connect the CLI instead.

### Using your plan through Rold

Rold can run on the plans you already pay for, but those plans are made for each provider's own apps, and their terms decide whether you may use them from other software. **Check your provider's terms before you connect a plan, and use it at your own risk.**

- **Claude Code:** Anthropic's [Claude Code legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) says third-party products may not route requests through Claude Free, Pro or Max plan credentials. Rold never handles your Claude sign-in (the `claude` command you installed signs in and talks to Anthropic itself), but using your Claude plan through Rold may still go against Anthropic's terms. Signing Claude Code in with a Claude Console API key avoids this.
- **Codex:** Codex CLI runs on your ChatGPT plan. OpenAI's [terms](https://openai.com/policies/terms-of-use/) apply, and OpenAI can change or limit this kind of access. Signing Codex CLI in with an OpenAI API key avoids relying on your plan.
- **OpenCode:** its free models, your balance and OpenCode Go are used through OpenCode's own CLI, under OpenCode's terms. Free models have usage limits, and their providers may use what you send to improve them.

A provider can limit, block or suspend accounts that use their plans this way. Rold isn't affiliated with any of them and can't prevent that. The full terms are in [TERMS.md](TERMS.md).

<details>
<summary><b>Everything the agent can do</b></summary>
<br>

| Tool | What it does |
| :-- | :-- |
| `web_search` | Search the web |
| `read_url`, `read_urls` | Read any page or PDF, or up to 15 at once (falls back to a background tab for sites that need JavaScript) |
| `list_tabs`, `read_tab` | See your open tabs and read them, including pages you're logged into, content inside iframes and PDFs (a PDF tab or one shown in the page), every row of a long list that loads as you scroll, or every mention of something on a long page |
| `browser_info` | Installed Rold version and what's new in it, where its release notes are, browser version, platform and current tab |
| `open_tab`, `navigate_tab`, `scroll_page`, `close_tab` | Drive tabs |
| `point_to` | Guide you: ring a button or field on your page with a short note, and wait for you to do that step before showing the next one |
| `get_page_elements`, `click_element`, `type_text`, `fill_form`, `press_key`, `wait` | Use pages: buttons, links, forms, menus. After an action it shows only what changed |
| `batch_actions` | Several clicks, typing and keys on a page in one step |
| `run_js` | Run a short script on a page to read or change it when clicking is too slow (asks first in Ask before acting) |
| `screenshot` | See a tab (charts, dashboards, scans), optionally with every control boxed and numbered, or a close-up of one part; or show it to you as proof. Background tabs need Computer use |
| `click_at`, `type_keys`, `scroll_at`, `drag`, `computer_batch` | Real mouse and keyboard at screen coordinates or onto elements, one step or several at once (Computer use) |
| `request_approval`, `ask_user` | Ask you before doing something important, or ask a quick question |
| `update_todos` | Keep a checklist for longer tasks |
| `delegate` | Hand research to helpers that work in parallel |
| `read_skill` | Read a built-in guide for a site |
| `save_file`, `download_url` | Save text it made as a file, or download a file |
| `search_chats`, `read_chat` | Find and read your earlier chats (can be turned off) |
| `search_history` | Search your browsing history (only when turned on) |
| `search_bookmarks`, `add_bookmark`, `recently_closed` | Bookmarks and recently closed tabs (only when turned on) |
| `save_memory`, `forget_memory`, `search_memory` | Remember, forget or look up things about you, or notes about how a site works |
| `search_past_reads` | Find pages it read before (only when turned on) |
| `create_routine`, `list_routines`, `update_routine` | Set up, see and change scheduled tasks (asks first) |

</details>

> [!NOTE]
> Browsers don't let extensions read or control their own internal pages (`chrome://`, `edge://`, `about:` and the like) or the add-ons store. For build and browser details, `browser_info` tells the agent which Rold and browser version you're on, and what's new in that Rold.

## Privacy

- Your chats, facts and the list of pages it read stay in this browser profile. They're never synced or sent anywhere else. Each CLI keeps its own sign-in, and Rold never sees it.
- Your messages, and the pages the agent reads (your company's internal systems too), go only to the CLI you picked and its provider. Web searches go to Exa and to DuckDuckGo or Bing.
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
js/focus.js, focus.html put the cursor in the message box of a new tab, with the address bar empty (can be turned off)
js/chime.js           the sound when an answer is finished
js/agent.js           the agent loop, and the coding agent CLIs through the bridge
js/tools.js           the list of tools the agent has, and which ones each task gets
js/tabs.js            opening, finding and waiting for tabs, running code in a page, blocked sites
js/actions.js         clicking, typing and filling in forms, and what needs the user's approval
js/reading.js         reading pages and PDFs, sign-in walls and security checks, reading ahead
js/stores.js          reading the listings of stores
js/search.js          web search: Exa, DuckDuckGo and Bing
js/computer.js        computer use: screenshots, the real mouse and keyboard
js/schema.js          short ways to write a tool's parameters
js/text.js, money.js  comparing words, and recognizing prices
js/runner.js          runs a routine and saves its chat
js/routines.js        schedule math
js/storage.js         settings, chats, memories, routines
js/chats.js           finds and reads earlier chats, exports and imports them
js/share.js           turns a chat into one shareable web page
js/place.js           the user's country from the time zone
js/skills.js          built-in guides for popular sites
js/survey.js          the first sweep of a research request: searches every store and site it finds
js/update.js          Settings → Updates: checks GitHub and installs new versions
js/news.js            What's new, the window shown after an update (its screenshots are in icons/news/)
js/compat.js          what differs between Chromium browsers and Firefox
js/markdown.js        safe markdown renderer
js/page.js            scripts run inside web pages: element snapshot, clicks, typing, highlights
js/pdf.js             reads the text of PDFs
js/timer.js           a worker that keeps short waits on time while Rold's tab is in the background
lib/pdfjs/            Mozilla's pdf.js, unmodified (Apache 2.0)
native/               the bridge to the coding agent CLIs (host.mjs) and its setup (install.mjs), attached as rold-bridge.tgz to the releases that change it
store/build.ps1       builds the Chromium and Firefox zips
tests/lint.mjs        finds names that don't exist and unused code, also in what runs inside web pages
tests/unit/           offline tests of the agent loop, with a scripted bridge
tests/e2e/ui.mjs      the real extension in a real browser, without a model
tests/e2e/run.mjs     end-to-end tests: the real extension, a real model, local test pages
tests/browser.mjs     starts a browser with this folder's Rold and its bridge, for the scripts above
tests/shots.mjs       takes the screenshots of this page and the stores, from the real Rold
```

No build step to try changes: edit a file and reload the extension. The Firefox zip gets its own manifest, which `store/build.ps1` writes from `manifest.json`.

Three checks use no model, and take about a minute in all:

```
cd tests
npm install
node lint.mjs
node unit/loop.mjs
node e2e/ui.mjs
```

The end-to-end tests load Rold in a browser, ask a real model questions about local test pages (an ERP screen, a PDF, a scanned invoice, a chart, a long list, a guide) and check the answers and the tools it used. They run on a coding agent CLI, Claude Code by default, with its own sign-in: `node e2e/run.mjs`.

`PROVIDER=opencodecli` (or `codexcli`) picks another CLI, `MODELS=a,b` compares models, `BROWSER=firefox` runs them in Firefox, `WEB=1` adds everyday tasks on real websites, and a test list (`node e2e/run.mjs guide-follow,grid-all-rows`) runs only those. See the top of `tests/e2e/run.mjs` for the rest.

</details>

## Bugs & feedback

Open an [issue](../../issues/new) with what you asked, what happened, and which provider and model you were using.

---

<sub>MIT License · [Terms of Use](TERMS.md) · [Privacy Policy](PRIVACY.md) · Not affiliated with, or endorsed by, Anthropic, OpenAI, OpenCode, Google, Microsoft or Mozilla. Claude, Claude Code, ChatGPT, Codex and OpenCode are trademarks of their owners.</sub>
