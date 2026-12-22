# Rold Privacy Policy

*Last updated: December 22, 2026*

Rold is a browser extension that turns the new tab page into an AI assistant and browsing agent. It has no servers of its own, and its developer does not collect, receive, store or sell any of your data. Using Rold is also subject to its [Terms of Use](TERMS.md).

## What stays on your device

These are saved only in your browser profile, with `chrome.storage.local`. They are never synced, and they are never sent to the developer:

- the API keys you enter, and your ChatGPT sign-in tokens if you sign in with ChatGPT
- your chats, instructions, facts, routines and settings
- the pages the agent read (address, title and opening text), while *Remember pages it reads* is on in Settings → Privacy. Turning it off deletes that list.

Uninstalling the extension deletes all of it.

When you share a chat, Rold saves it as a file on your computer. It isn't uploaded anywhere: who gets it is up to you.

## What is sent to third parties, and when

Apart from the update check below, Rold only sends data when you ask it to do something, or when one of your routines runs. Each request goes directly from your browser (or, for a CLI, from your computer) to these services:

| Service | What is sent | Why |
| :-- | :-- | :-- |
| The AI provider you choose: OpenCode (OpenCode Go, or OpenCode CLI on your computer), OpenAI (ChatGPT, or Codex CLI on your computer), or Anthropic through Claude Code on your computer | Your messages; the text of pages and tabs the agent reads; screenshots of tabs when a page shows something that isn't text (a chart, a scan), when Computer use is on, or when you ask it to read a browser-internal page; your instructions and saved facts; your API key or ChatGPT sign-in token | To generate answers and decide on the agent's next steps |
| A coding agent CLI on your computer (Claude Code, OpenCode CLI or Codex CLI), only if you use it | The same as for any provider; it goes to Rold's bridge on your computer, then from the CLI to its provider (Anthropic, OpenCode and the model's provider, or OpenAI) with the CLI's own sign-in or API key. Rold never sees, stores or passes on that sign-in. OpenCode's free models may use what you send to improve them | To use the CLI's account (a plan or an API key), or OpenCode's free models |
| OpenAI sign-in (auth.openai.com), only if you sign in with ChatGPT | The sign-in itself, which happens on OpenAI's page, and later requests to keep the sign-in fresh. The resulting tokens are stored in your browser profile and sent only to OpenAI | To use your ChatGPT plan without an API key |
| GitHub (api.github.com and github.com), unless Rold was installed from a store | A request for the latest release's version, at most every 30 minutes while a Rold tab is open (nothing about you is in it, beyond what any web request shows), and the update zip when you install one. The bridge's setup command, and its Update button when you press it, also download the bridge package from Rold's GitHub release | To tell you about updates and install them, and to set up the bridge |
| Exa (mcp.exa.ai), plus DuckDuckGo or Bing | Search queries, with no sign-in. For a question about what's near you ("pizzería cerca"), the city and country of your time zone are added to the query sent to Exa. When you ask for shopping research, the country the offers must be in is added to the searches. Your Exa key, only if you add one in Settings. Exa returns text from the result pages, DuckDuckGo or Bing results for your country (from your time zone) | Web search |
| ExchangeRate-API (open.er-api.com) | Only during shopping research with a budget: a request for the day's exchange rates of the budget's currency. Nothing about you or your search is included | To convert store prices |
| The websites the agent opens | Normal page requests, like any visit from your browser | To read pages and act on them |

How each AI provider handles what it receives is governed by that provider's own terms and privacy policy. Whether your plan may be used through Rold is up to those terms too: see the [Terms of Use](TERMS.md).

- [OpenCode](https://opencode.ai)
- [OpenAI](https://openai.com/policies/privacy-policy/)
- [Anthropic](https://www.anthropic.com/legal/privacy)

## Permissions and data access

- **Pages and tabs:** Rold reads a page only when it needs to for a task you started, or for one of your routines. It acts on pages (clicks, typing, screenshots) only for those tasks too.
- **Browser-internal pages:** Browsers block extensions from their own internal pages (`chrome://`, `edge://`, `about:` and the like). If you open Rold on one of those pages, it can capture the visible area and send that screenshot to your AI provider so it can read the page for your request.
- **PDFs:** to read a PDF you have open or one shown inside a page, Rold downloads it again with your browser session (so PDFs behind a login work) and extracts its text on your device with the bundled pdf.js library. Only the text the agent needs goes to your AI provider, like any other page.
- **Screenshots:** when a page shows something that isn't text (a chart, a dashboard, a scanned PDF), Rold can capture the visible part of the tab in front and send that image to your AI provider, for a task you started. With Computer use on, it can also capture background tabs.
- **Blocked sites:** sites you list in Settings → Privacy are never read, captured or acted on, and their addresses are hidden from the agent's tab list.
- **Internal systems:** the first time you use Rold on a page that looks like part of a company network (an intranet name, a private address), it reminds you that what it reads there goes to your AI provider, and offers to block that site.
- **Browsing history:** read only if you turn on *Use browsing history* in Settings. You can turn it off at any time.
- **Debugger:** used only while a task is running, to take screenshots and send mouse and keyboard input. The browser shows a bar while it's active, and Rold detaches when the task ends. This is only in Chromium browsers: Firefox has no debugger for extensions, so Rold doesn't use one there.
- **Sensitive fields:** the agent never types into password, one-time-code or payment card fields.
- **Apps on this computer (native messaging):** used only for the coding agent CLIs. Rold talks only to its own bridge (`com.rold.claude`), which you install yourself with the command shown in Settings. The bridge is copied to a folder for your user (`%LOCALAPPDATA%Roldclaude-host` on Windows, `~/Library/Application Support/Rold/bridge` on macOS, `~/.local/share/rold/bridge` on Linux), along with a list of where your CLIs are installed. Rold contacts it to check which CLIs are installed when Settings is open, and to run a task with a CLI. In the Default mode the CLI's file and command tools are off or refused; with *Files and terminal* on, every command or file change asks you first. In both, the MCP servers you set up in OpenCode or Codex stay off. Running the setup command with `--uninstall` removes the bridge.

## Analytics and tracking

None. Rold has no analytics, telemetry, ads or tracking.

## Children

Rold is not directed at children under 13.

## Changes

Changes to this policy are published in this file in the [Rold repository](https://github.com/federicoroldos/Rold).

## Contact

Open an issue at <https://github.com/federicoroldos/Rold/issues>.
