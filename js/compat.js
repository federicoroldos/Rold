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

// The panel next to the page: Chromium's side panel, or Firefox's sidebar.
export const PANEL_NAME = chrome.sidePanel ? 'side panel' : 'sidebar';

// Opens the panel. Call it straight from a click or menu handler: both browsers need a user gesture.
export function openPanel(tabId) {
  if (chrome.sidePanel?.open) return chrome.sidePanel.open({ tabId }).catch(() => {});
  return globalThis.browser?.sidebarAction?.open().catch(() => {});
}

// "Microsoft Edge 131.0.2903.70", "Firefox 140.0", "Brave 131"…
export async function browserName() {
  if (IS_FIREFOX) {
    try {
      const i = await browser.runtime.getBrowserInfo();
      return `${i.name} ${i.version}`;
    } catch {}
  }
  const ua = navigator.userAgent;
  const brands = navigator.userAgentData?.brands?.map((b) => b.brand) || [];
  const named = brands.find((b) => !/chromium|not.?a.?brand/i.test(b));
  const edge = ua.match(/Edg(?:A|iOS)?\/([\d.]+)/);
  const opera = ua.match(/OPR\/([\d.]+)/);
  const chromeVer = ua.match(/(?:Chrome|CriOS)\/([\d.]+)/);
  const firefox = ua.match(/Firefox\/([\d.]+)/);
  if (edge) return `Microsoft Edge ${edge[1]}`;
  if (opera) return `Opera ${opera[1]}`;
  if (named && chromeVer) return `${named} ${chromeVer[1]}`;
  if (chromeVer) return `Chromium-based browser ${chromeVer[1]}`;
  if (firefox) return `Firefox ${firefox[1]}`;
  return navigator.appVersion;
}

// A short name for prompts and messages, known right away.
export const BROWSER = IS_FIREFOX
  ? 'Firefox'
  : /Edg(A|iOS)?\//.test(navigator.userAgent) ? 'Microsoft Edge'
  : /OPR\//.test(navigator.userAgent) ? 'Opera'
  : navigator.userAgentData?.brands?.map((b) => b.brand).find((b) => !/chromium|not.?a.?brand/i.test(b)) || 'Chromium-based browser';

// Address prefixes of pages that belong to the browser itself, which extensions can't script.
export const INTERNAL_URL = /^(chrome|edge|brave|opera|vivaldi|arc|about|devtools|view-source|resource|chrome-search|chrome-untrusted):/i;
