// What's new: the window that opens once after an update, and from Settings → Updates.
// Write it again for every version: store/build.ps1 stops if `version` isn't the one being built.
// It shows only what is new in this very version: 1.5.1 has nothing from 1.5.0, and so on.
// The arrows go through the items. Each has a screenshot of the real Rold, in both themes:
// icons/news/<shot>-dark.webp and icons/news/<shot>-light.webp (1080 × 588), with the whole subject
// in it, centered.
export const NEWS = {
  version: '1.6.0',
  items: [
    { text: 'Rold now stays completely out of the sites you block', shot: 'blocked' },
    { text: 'Rold now recognizes more buttons that buy, send or delete, and asks you first', shot: 'ask' },
    { text: 'Rold now always leaves card numbers and security codes for you to type', shot: 'card' },
    { text: 'Rold now opens faster when you have many chats', shot: 'fast' },
    { text: 'Routines set for the same time now run only once each', shot: 'routines' },
    { text: 'You can now choose the folder for Files and terminal with a button', shot: 'folder' },
    { text: 'Icons and text now line up in Settings and the rest of Rold', shot: 'aligned' },
    { text: 'Check for updates now finds updates for the bridge too', shot: 'updates' },
  ],
};
