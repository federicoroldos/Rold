# Rold Terms of Use

*Last updated: December 5, 2026*

Rold is a free, open source browser extension (MIT License). By installing or using it you agree to these terms. If you don't agree, don't use Rold.

## What Rold is

Rold turns the new tab page into an AI assistant that can also use your browser: it searches the web, reads pages and clicks, types and fills in forms in your tabs. It doesn't answer on its own: it sends your requests to an AI service you choose and connect yourself (OpenCode, OpenAI or Anthropic, directly or through a coding agent CLI installed on your computer). Rold has no servers and no accounts of its own.

## Your AI provider, your account, your responsibility

- **You bring the account.** Every provider in Rold uses an account, key, sign-in or CLI that belongs to you. Rold is not a reseller of any AI service and doesn't give you access to one.
- **Their terms apply to you.** What you send through Rold is governed by your provider's own terms, usage policies and privacy policy. It's up to you to make sure the way you use your account is allowed. Read them before you connect a provider:
  - Anthropic: [Consumer Terms](https://www.anthropic.com/legal/consumer-terms), [Usage Policy](https://www.anthropic.com/legal/aup), and [Claude Code's legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance)
  - OpenAI: [Terms of Use](https://openai.com/policies/terms-of-use/), [Usage Policies](https://openai.com/policies/usage-policies/), and [Codex authentication](https://developers.openai.com/codex/auth)
  - OpenCode: [opencode.ai](https://opencode.ai)
- **Using a subscription plan through Rold may not be allowed.** Rold can use your Claude plan (through Claude Code), your ChatGPT plan (by signing in with ChatGPT, or through Codex CLI) and OpenCode's plans. These plans are made for each provider's own apps, and their terms can limit or forbid using them from other software. In particular, Anthropic's Claude Code documentation says third-party products may not route requests through Claude Free, Pro or Max plan credentials, and asks developers to use API keys instead. Rold doesn't collect, store or pass on your Claude sign-in (the Claude Code CLI you installed signs in and talks to Anthropic itself), but using your Claude plan this way may still go against Anthropic's terms. If you want to stay clearly within them, sign Claude Code in with an API key from the Claude Console instead of a Claude plan, and do the same for Codex CLI with an OpenAI API key.
- **Providers can change or end this.** A provider can change its terms, limit or block this kind of access, or take action on your account (including suspending it) at any time. Rold can't prevent that and isn't responsible for it.
- **Usage counts against your limits.** Everything Rold does with a provider counts toward that account's usage limits or bill, including routines that run in the background.

Rold is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI, OpenCode, Google, Microsoft, Mozilla or any other company it works with. Their names and product names (Claude, Claude Code, ChatGPT, Codex, OpenCode and others) are trademarks of their owners and are used here only to say what Rold works with.

## What the agent does in your browser

- **You're responsible for what it does on your behalf.** Rold acts in your tabs with your logged-in sessions. Messages it sends, forms it submits, purchases it completes and anything else it does are your actions. Choose the permission level that fits (Read only, Guard or Full access), watch what it does, and stop it if needed.
- **AI makes mistakes.** Answers can be wrong, out of date or made up, and the agent can misread a page or click the wrong thing. Check anything important before relying on it, especially prices, legal, medical or financial information.
- **Respect websites' rules.** Don't use Rold to break a website's terms, get around access controls or CAPTCHAs, scrape at a scale that harms a site, or reach accounts or data you aren't allowed to use.
- **Don't use it for harm.** Don't use Rold for anything illegal, to harass or deceive people, to collect other people's personal data without a right to do so, or against your provider's usage policy.
- **Work and school systems.** If you use Rold on your employer's or school's systems, follow their rules about AI tools. What the agent reads there goes to your AI provider. Settings → Privacy lets you block sites Rold must never read.

## The bridge to the coding agent CLIs

The optional bridge (`rold-bridge`, set up with the command in Settings) is a small program that runs on your computer, for your user only. It lets Rold start the coding agent CLIs you installed (Claude Code, OpenCode and Codex CLI) and pass messages to them. With *Files and terminal* on, a CLI can read and change files and run commands in the folder you choose: every command or file change asks you first, and you are responsible for what you approve. You can remove the bridge at any time by running the same command with `--uninstall`.

## Privacy

How Rold handles your data is described in the [Privacy Policy](PRIVACY.md). In short: Rold keeps your data in your browser, sends it only to the services you use, and has no analytics or tracking.

## No warranty

Rold is provided "as is", without warranty of any kind, as stated in its [MIT License](LICENSE). To the extent the law allows, its authors aren't liable for any damage or loss from using it, including actions the agent takes, mistakes in its answers, costs from your AI provider, or action a provider takes on your account.

## Changes

These terms can change. Changes are published in this file in the [Rold repository](https://github.com/federicoroldos/Rold), with the date at the top. Using Rold after a change means you accept the new terms.

## Contact

Open an issue at <https://github.com/federicoroldos/Rold/issues>.
