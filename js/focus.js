// A new tab starts with the cursor in the address bar, and the page can't take it from there.
// Browsers give it to the page once the tab moves to another address by itself. So a new tab goes
// to focus.html, which has the cursor, and that one sends it back to the browser's own new tab
// address: the address bar stays empty and app.js puts the cursor in the message box.
// What is typed on the way is kept for app.js (roldTyped). It waits for `roldLeaving`, so a page about to go away does nothing.
// Settings can turn it off (focusChat): the tab then stays as the browser opened it, cursor in the address bar.
// It also gives the page its colors before anything shows (app.js applies the theme chosen in Settings).
document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
{
  const KEY = 'rold.focus'; // the new tab address to go back to
  // Letters typed before the message box is there.
  const keep = (e) => {
    if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.target.id === 'input') return;
    sessionStorage.setItem(KEY + '.typed', (sessionStorage.getItem(KEY + '.typed') || '') + e.key);
    e.preventDefault();
  };
  const visit = performance.getEntriesByType('navigation')[0]?.type;
  if (location.pathname === '/focus.html') {
    const home = sessionStorage.getItem(KEY);
    if (visit === 'back_forward' || !home) {
      // The back button lands here: there is nothing before a new tab.
      if (history.length > 1 && home) history.forward();
      else location.replace('newtab.html?focus');
    } else {
      sessionStorage.setItem(KEY + '.done', '1');
      addEventListener('keydown', keep);
      chrome.tabs.update({ url: home }).catch(() => location.replace('newtab.html?focus'));
    }
  } else if (!location.search && !location.hash && visit === 'navigate') {
    if (sessionStorage.getItem(KEY + '.done')) { // back from focus.html
      sessionStorage.removeItem(KEY + '.done');
      addEventListener('keydown', keep);
      globalThis.roldTyped = () => {
        removeEventListener('keydown', keep);
        const typed = sessionStorage.getItem(KEY + '.typed') || '';
        sessionStorage.removeItem(KEY + '.typed');
        return typed;
      };
    } else {
      globalThis.roldLeaving = Promise.all([chrome.storage.local.get('settings'), chrome.tabs.getCurrent()]).then(([{ settings }, tab]) => {
        if (settings?.focusChat === false) return false;
        if (location.protocol === 'moz-extension:') { // Firefox can't go back to its new tab address
          location.replace('newtab.html?focus');
          return true;
        }
        // Opened from the toolbar button, the page has the cursor already.
        if (!/^[a-z]+:\/\/(newtab|new-tab-page)\b/.test(tab?.url || tab?.pendingUrl || '')) return false;
        sessionStorage.setItem(KEY, tab.url || tab.pendingUrl);
        location.replace('focus.html');
        return true;
      }).catch(() => false);
    }
  }
}
