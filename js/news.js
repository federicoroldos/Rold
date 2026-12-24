// What's new: the window that opens once after an update, and from Settings → Updates.
// Write it again for every version: store/build.ps1 stops if `version` isn't the one being built.
// It shows only what is new in this very version: 1.5.1 has nothing from 1.5.0, and so on.
// The arrows go through the items. Each has a screenshot of the real Rold, in both themes:
// icons/news/<shot>-dark.webp and icons/news/<shot>-light.webp (1080 × 588), with the whole subject
// in it, centered.
export const NEWS = {
  version: '1.5.1',
  items: [
    { text: 'Rold now closes cookie notices and popups by itself, and goes on with your task', shot: 'popups' },
    { text: 'Rold now clicks with a real mouse, so it can press buttons it used to miss', shot: 'mouse' },
    { text: 'Follow-up answers now stick to exactly what you said', shot: 'setup' },
    { text: 'Messages you send while Rold is working now actually change its thinking process', shot: 'steer' },
  ],
};
