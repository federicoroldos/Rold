// What's new: the window that opens once after an update, and from Settings → Updates.
// `version` is the one being built (store/build.ps1 stops if it isn't) and `from` the one these lines
// are about. A small release (1.6.1) keeps the lines of the one before it (1.6.0) and only changes
// `version`; any other gets new ones, with only what is new in it.
// The arrows go through the items. Each has a screenshot of the real Rold, in both themes:
// icons/news/<shot>-dark.webp and icons/news/<shot>-light.webp (1080 × 588), with the whole subject
// in it, centered.
export const NEWS = {
  version: '1.6.1',
  from: '1.6.0',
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
