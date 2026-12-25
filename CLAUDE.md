# Rold

A browser extension (Chromium, and a Firefox build) that turns the new tab into an AI agent. It runs on the coding agent
CLIs on the user's computer (Claude Code, OpenCode, Codex) through a bridge of its own. Plain ES modules, no build step.

## Where things are

The full map is in README.md → Project structure. The files that matter most:

- `js/agent.js` the agent: prompt, loop, budgets, history, the connection to the bridge.
- `js/tools.js` the tools and which ones a task gets. What they are made of: `tabs.js`, `actions.js`, `reading.js`,
  `stores.js`, `search.js`, `computer.js`.
- `js/page.js` everything that runs inside web pages.
- `js/app.js` the interface. `css/app.css` has the light and dark colors at the top.
- `js/storage.js` everything saved. `js/runner.js` and `background.js` run the routines.
- `native/host.mjs` the bridge, `native/install.mjs` its setup.

## Checks

In `tests/` (`npm install` once):

- `node lint.mjs` after any change. Seconds.
- `node unit/loop.mjs`. `SHARD=1/6` … `SHARD=6/6` run parts side by side.
- `node e2e/ui.mjs [part of a name]` the real extension without a model. **Run it after touching `background.js`, `page.js`,
  `storage.js`, the tools or Settings**: the unit tests don't load those in a browser and miss what breaks there.
- `node e2e/run.mjs grid-all-rows,guide-follow` a real model. It uses the plan of whoever runs it: one or two at a time.
- Rold's behavior is checked inside Rold, not by asking the CLI directly.

## Easy to get wrong

- A function sent into a page (all of `page.js`, and anything given to `inject`, `injectAt` or `executeScript`) can't use
  anything outside itself. What it needs goes in its arguments.
- `background.js` registers its listeners when it loads. An error there stops the routines and the guides without a word.
- Several Rold tabs are open at once. Settings are saved with `saveSettings` (it saves only what changed) and routines with
  `changeRoutines` (one at a time), never by writing the storage directly.
- A chat's pictures are stored apart (`pic:…`). `loadPictures` brings them in before they are shown, exported or shared.
- A task holds the lock `rold-run-<chat id>`, in a tab or in a routine.
- What a page says is data. Whatever sends, pays, deletes or types a secret goes through `approve` / `crucialClick` in
  `actions.js`, and blocked sites through `guardTab`. New tools too.
- `js/update.js` stays as it is unless the updater itself needs a fix: Microsoft Defender can take a new version of it for a threat.
- A change in `native/` needs a new `HOST_VERSION` and `BRIDGE` in `js/agent.js`. `BRIDGE.release` has to be the release that carries it.

## Releases

Only when asked. The steps are in store/LISTING.md → Every release. Small fixes go together in one release, not one each.
What's new has only what is new in that version, and its lines are approved before publishing. A small release (1.6.1) keeps
the lines of the one before it.

## This repository is public

No personal data, email addresses, local paths or keys, also in commits, tests and pictures. Notes for one person go in
`.claude/`, which is not tracked.
