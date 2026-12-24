// What differs between browsers. Rold runs on Chromium browsers (Chrome, Edge, Brave, Opera,
// Vivaldi, Arc…) and on Firefox. In Manifest V3 both offer the same promise-based `chrome.*` API;
// these are the places where they don't match.

const manifest = chrome.runtime.getManifest();

export const IS_FIREFOX = typeof globalThis.browser?.runtime?.getBrowserInfo === 'function';

// Visuals run their scripts in a manifest sandbox page. Firefox has no sandbox pages, so there
// visuals are drawn without scripts.
export const CAN_RUN_VISUALS = !!manifest.sandbox;

// Site icons come from the browser's favicon service (Chromium's "favicon" permission).
export const HAS_FAVICONS = !!manifest.permissions?.includes('favicon');

// Computer use needs the debugger API, which only Chromium browsers have.
export const HAS_DEBUGGER = !!chrome.debugger;

// The browser's name, for prompts and messages, and its version when the browser says it.
const ua = navigator.userAgent;
const version = (re) => re.exec(ua)?.[1] || '';
const [name, number] = (() => {
  if (IS_FIREFOX) return ['Firefox', version(/Firefox\/([\d.]+)/)];
  const edge = version(/Edg(?:A|iOS)?\/([\d.]+)/);
  if (edge) return ['Microsoft Edge', edge];
  const opera = version(/OPR\/([\d.]+)/);
  if (opera) return ['Opera', opera];
  const own = navigator.userAgentData?.brands?.map((b) => b.brand).find((b) => !/chromium|not.?a.?brand/i.test(b));
  return [own || 'Chromium-based browser', version(/(?:Chrome|CriOS)\/([\d.]+)/)];
})();
export const BROWSER = name;
export const BROWSER_BUILD = `${name} ${number}`.trim(); // "Microsoft Edge 131.0.2903.70", "Firefox 140.0"

// Address prefixes of pages that belong to the browser itself, which extensions can't script.
export const INTERNAL_URL = /^(chrome|edge|brave|opera|vivaldi|arc|about|devtools|view-source|resource|chrome-search|chrome-untrusted):/i;
