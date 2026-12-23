# rold-bridge

Lets [Rold](https://github.com/federicoroldos/Rold), the AI browsing agent extension, use the coding agent CLIs on your computer: Claude Code, OpenCode and Codex CLI. Rold then runs on your own plan and sign-in, with no API key.

## Set up

1. Install a CLI and sign in once: Claude Code (`claude`), OpenCode (`npm i -g opencode-ai`, then `opencode`) or Codex CLI (`npm i -g @openai/codex`, then `codex`).
2. Run the command Rold shows in Settings, in the CLI's tab, in a terminal. It looks like this, with your Rold's version and id:

   ```
   npx -y https://github.com/federicoroldos/Rold/releases/download/v1.4.0/rold-bridge.tgz mdfkhjpaghpedjknjoeamnfiojokpmee
   ```

3. That's it: with Settings open, Rold notices the bridge within a few seconds and each installed CLI connects on its own.

It finds every CLI you have and works with Edge, Chrome, Brave, Chromium, Vivaldi, Opera and Firefox (run the command shown in that browser's Rold: each has its own id). A CLI you install later is found when you press Connect in its tab. No admin rights needed.

The same command with `--uninstall` in place of the id removes the bridge.

## Your account and its terms

Each CLI uses its own sign-in, and the bridge never stores it or gives it to Rold. It reads only the key OpenCode CLI saved, to ask OpenCode which models your account can use (free, balance or OpenCode Go), and sends it nowhere else. Using a subscription plan (Claude Pro or Max, ChatGPT) from another app like Rold may not be allowed by that provider's terms: Anthropic's [Claude Code legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance), for one, says third-party products may not route requests through Claude plan credentials. Signing the CLI in with an API key avoids that. See Rold's [Terms of Use](https://github.com/federicoroldos/Rold/blob/main/TERMS.md). Rold isn't affiliated with Anthropic, OpenAI or OpenCode.

## How it works

Browsers let an extension talk to a program on the computer only through native messaging, after the program is registered once for the current user. This package (attached as `rold-bridge.tgz` to the Rold releases that change it) copies the bridge (`host.mjs`) to a folder of its own (`%LOCALAPPDATA%\Rold\claude-host` on Windows, `~/Library/Application Support/Rold/bridge` on macOS, `~/.local/share/rold/bridge` on Linux) and registers it for Rold only. When Rold connects, the browser starts the bridge, which starts the CLI you picked and passes messages between them.

## License

MIT
