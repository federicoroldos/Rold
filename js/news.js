// What's new: the window that opens once after an update, and from Settings → Updates.
// Write it again for every version: store/build.ps1 stops if `version` isn't the one being built.
// It gathers what's new in the big release in use: every 1.5.x keeps the lines of 1.5.0 on and adds
// its own, and 1.6.0 starts again from nothing.
// The arrows go through the items. Each has a screenshot of the real Rold, in both themes:
// icons/news/<shot>-dark.webp and icons/news/<shot>-light.webp (1080 × 588), with the whole subject
// in it, centered.
export const NEWS = {
  version: '1.5.0',
  items: [
    { text: 'Rold can now look in your earlier chats, with any model', shot: 'chats' },
    { text: 'You can now export your chats and import them into another Rold', shot: 'data' },
    { text: 'You now choose whether new tabs open with the cursor in Rold', shot: 'cursor' },
    { text: 'Rold can now find pages in your history without the exact words', shot: 'history' },
  ],
};
