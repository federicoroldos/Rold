// How prices are written, in one place. The functions that run inside a web page can't import anything:
// they get this as an argument (MONEY), so it holds only text.
const SIGNS = 'US\\$|U\\$S|U\\$D|\\$U|R\\$|[$€£]';
const CODES = 'USD|UYU|ARS|MXN|CLP|COP|PEN|BRL|EUR|GBP';

export const MONEY = {
  price: `(?:${SIGNS}|\\b(?:${CODES}))\\s?\\d`, // "U$S 195", "UYU 52.088"
  codes: CODES,
  // What a plain "$" means in a store, by the end of its address.
  local: {
    uy: 'UYU', ar: 'ARS', mx: 'MXN', cl: 'CLP', co: 'COP', pe: 'PEN', br: 'BRL', ve: 'VES', ec: 'USD', bo: 'BOB', py: 'PYG', cr: 'CRC', do: 'DOP', gt: 'GTQ', pa: 'USD', hn: 'HNL', ni: 'NIO', sv: 'USD',
    ca: 'CAD', au: 'AUD', nz: 'NZD', uk: 'GBP', es: 'EUR', de: 'EUR', fr: 'EUR', it: 'EUR', pt: 'EUR', nl: 'EUR', ie: 'EUR',
  },
};

export const PRICE_RE = new RegExp(MONEY.price);
// A price that isn't 0 (a store's empty cart says "$ 0").
export const STORE_PRICE = new RegExp(`(?:${SIGNS}|\\b(?:${CODES}))\\s*(?!0+(?:[.,]0+)?(?![\\d.,]))\\d`);
// The same with the currency on either side ("195 dólares"), whole.
export const PRICE_TEXT = new RegExp(`(?:${SIGNS}|${CODES})\\s*\\d[\\d.,]*|\\d[\\d.,]*\\s*(?:${CODES}|€|d[oó]lares|dollars|pesos|euros)\\b`, 'i');
