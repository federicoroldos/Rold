// What's new: the window that opens once after an update, and from Settings → Updates.
// Write it again for every version: store/build.ps1 stops if `version` isn't the one being built.
// The arrows go through the items. Each has a screenshot of the real Rold, in both themes:
// icons/news/<shot>-dark.webp and icons/news/<shot>-light.webp (1080 × 588), with the whole subject
// in it, centered.
export const NEWS = {
  version: '1.4.4',
  items: [
    { text: 'New tabs open with a clean address bar', shot: 'newtab' },
    { text: 'The list shows what your account can use', shot: 'models' },
    { text: 'Rold runs on OpenCode, Codex and Claude Code', shot: 'clis' },
    { text: 'Shared chats keep your theme', shot: 'share' },
  ],
};
