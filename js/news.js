// What's new: the window that opens once after an update, and from Settings → Updates.
// Write it again for every version: store/build.ps1 stops if `version` isn't the one being built.
// It gathers what's new in the big release in use: every 1.4.x keeps the lines of 1.4.0 on and adds
// its own, and 1.5.0 starts again from nothing.
// The arrows go through the items. Each has a screenshot of the real Rold, in both themes:
// icons/news/<shot>-dark.webp and icons/news/<shot>-light.webp (1080 × 588), with the whole subject
// in it, centered.
export const NEWS = {
  version: '1.4.7',
  items: [
    { text: 'New tabs open ready to type, with a clean address bar', shot: 'newtab' },
    { text: 'The list shows what models you can actually use', shot: 'models' },
    { text: 'Rold now runs on OpenCode, Codex and Claude Code only', shot: 'clis' },
    { text: "Shared chats now keep the theme you're using", shot: 'share' },
  ],
};
