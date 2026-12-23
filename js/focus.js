// A new tab starts with the cursor in the address bar, and the page can't take it from there.
// Browsers give it to the page once it moves to another address by itself, so a new tab reloads
// itself once as newtab.html?focus, before anything is drawn. app.js then focuses the message box.
if (!location.search && !location.hash) location.replace('newtab.html?focus');
