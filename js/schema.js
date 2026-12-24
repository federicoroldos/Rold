// The parameters of the tools (JSON schema): short ways to write them, and the ones several share.

export const str = (description) => ({ type: 'string', description });
export const int = (description) => ({ type: 'integer', description });
export const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const TAB_ID = int("Tab id (omit, or 0, for the user's current tab).");
export const EL_ID = str('Element id from get_page_elements, e.g. "12", or "f3:7" for an element inside a frame.');

export const COORD = (axis) => int(`${axis} in screenshot pixels.`);

export const CONSEQUENTIAL = {
  type: 'boolean',
  description: 'true if it sends, posts, pays, buys, books, deletes, submits or changes settings; not for cart adds, filters, searches or next steps.',
};

// Native dialogs and new windows around one of the agent's own actions (see armDialogs in page.js).
export const DIALOG = {
  dialog: { type: 'string', enum: ['accept', 'dismiss'], description: 'Answer to an alert/confirm/prompt this action opens: dismiss (default; OK after a click the user approved) or accept (counts as consequential).' },
  dialog_text: { type: 'string', description: 'Text to type into a prompt dialog (optional).' },
};
