// Where the user is, from the browser's time zone. A UTC offset like GMT-3 is shared by
// several countries and so is a language, but an IANA zone (America/Montevideo) names a place.
// Used to tell the model the user's country and to localize web searches.

// IANA zone → ISO country code. Zones not listed fall back to the browser language's region.
const ZONES = {
  // South America
  'America/Montevideo': 'UY', 'America/Buenos_Aires': 'AR', 'America/Cordoba': 'AR', 'America/Mendoza': 'AR', 'America/Rosario': 'AR', 'America/Catamarca': 'AR', 'America/Jujuy': 'AR', 'America/Asuncion': 'PY', 'America/Santiago': 'CL', 'America/Punta_Arenas': 'CL', 'America/Coyhaique': 'CL', 'Pacific/Easter': 'CL',
  'America/Sao_Paulo': 'BR', 'America/Bahia': 'BR', 'America/Fortaleza': 'BR', 'America/Recife': 'BR', 'America/Belem': 'BR', 'America/Manaus': 'BR',
  'America/Cuiaba': 'BR', 'America/Campo_Grande': 'BR', 'America/Porto_Velho': 'BR', 'America/Rio_Branco': 'BR', 'America/Maceio': 'BR', 'America/Araguaina': 'BR', 'America/Noronha': 'BR',
  'America/La_Paz': 'BO', 'America/Lima': 'PE', 'America/Guayaquil': 'EC', 'Pacific/Galapagos': 'EC', 'America/Bogota': 'CO', 'America/Caracas': 'VE',
  'America/Guyana': 'GY', 'America/Paramaribo': 'SR', 'America/Cayenne': 'GF',
  // Central America, Mexico and the Caribbean
  'America/Mexico_City': 'MX', 'America/Monterrey': 'MX', 'America/Merida': 'MX', 'America/Cancun': 'MX', 'America/Chihuahua': 'MX', 'America/Hermosillo': 'MX',
  'America/Mazatlan': 'MX', 'America/Tijuana': 'MX', 'America/Matamoros': 'MX', 'America/Ojinaga': 'MX', 'America/Bahia_Banderas': 'MX',
  'America/Guatemala': 'GT', 'America/El_Salvador': 'SV', 'America/Tegucigalpa': 'HN', 'America/Managua': 'NI', 'America/Costa_Rica': 'CR',
  'America/Panama': 'PA', 'America/Belize': 'BZ', 'America/Havana': 'CU', 'America/Santo_Domingo': 'DO', 'America/Puerto_Rico': 'PR',
  'America/Port-au-Prince': 'HT', 'America/Jamaica': 'JM', 'America/Port_of_Spain': 'TT', 'America/Barbados': 'BB', 'America/Nassau': 'BS',
  // North America
  'America/New_York': 'US', 'America/Chicago': 'US', 'America/Denver': 'US', 'America/Phoenix': 'US', 'America/Los_Angeles': 'US', 'America/Anchorage': 'US',
  'America/Detroit': 'US', 'America/Boise': 'US', 'America/Juneau': 'US', 'Pacific/Honolulu': 'US',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Edmonton': 'CA', 'America/Winnipeg': 'CA', 'America/Halifax': 'CA', 'America/St_Johns': 'CA', 'America/Regina': 'CA',
  // Europe
  'Europe/Madrid': 'ES', 'Atlantic/Canary': 'ES', 'Europe/Lisbon': 'PT', 'Atlantic/Azores': 'PT', 'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Paris': 'FR',
  'Europe/Brussels': 'BE', 'Europe/Amsterdam': 'NL', 'Europe/Luxembourg': 'LU', 'Europe/Berlin': 'DE', 'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT',
  'Europe/Rome': 'IT', 'Europe/Malta': 'MT', 'Europe/Copenhagen': 'DK', 'Europe/Oslo': 'NO', 'Europe/Stockholm': 'SE', 'Europe/Helsinki': 'FI',
  'Europe/Warsaw': 'PL', 'Europe/Prague': 'CZ', 'Europe/Bratislava': 'SK', 'Europe/Budapest': 'HU', 'Europe/Ljubljana': 'SI', 'Europe/Zagreb': 'HR',
  'Europe/Belgrade': 'RS', 'Europe/Bucharest': 'RO', 'Europe/Sofia': 'BG', 'Europe/Athens': 'GR', 'Europe/Istanbul': 'TR', 'Europe/Kyiv': 'UA', 'Europe/Kiev': 'UA',
  'Europe/Vilnius': 'LT', 'Europe/Riga': 'LV', 'Europe/Tallinn': 'EE', 'Europe/Moscow': 'RU', 'Europe/Minsk': 'BY', 'Europe/Chisinau': 'MD', 'Atlantic/Reykjavik': 'IS',
  // Africa and the Middle East
  'Africa/Johannesburg': 'ZA', 'Africa/Lagos': 'NG', 'Africa/Nairobi': 'KE', 'Africa/Cairo': 'EG', 'Africa/Casablanca': 'MA', 'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN',
  'Africa/Accra': 'GH', 'Africa/Luanda': 'AO', 'Africa/Maputo': 'MZ', 'Asia/Jerusalem': 'IL', 'Asia/Tel_Aviv': 'IL', 'Asia/Dubai': 'AE', 'Asia/Riyadh': 'SA',
  'Asia/Qatar': 'QA', 'Asia/Kuwait': 'KW', 'Asia/Amman': 'JO', 'Asia/Beirut': 'LB', 'Asia/Tehran': 'IR', 'Asia/Baghdad': 'IQ',
  // Asia and Oceania
  'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN', 'Asia/Karachi': 'PK', 'Asia/Dhaka': 'BD', 'Asia/Colombo': 'LK', 'Asia/Kathmandu': 'NP',
  'Asia/Bangkok': 'TH', 'Asia/Ho_Chi_Minh': 'VN', 'Asia/Saigon': 'VN', 'Asia/Jakarta': 'ID', 'Asia/Makassar': 'ID', 'Asia/Kuala_Lumpur': 'MY', 'Asia/Singapore': 'SG',
  'Asia/Manila': 'PH', 'Asia/Hong_Kong': 'HK', 'Asia/Taipei': 'TW', 'Asia/Shanghai': 'CN', 'Asia/Seoul': 'KR', 'Asia/Tokyo': 'JP',
  'Asia/Almaty': 'KZ', 'Asia/Tashkent': 'UZ', 'Asia/Tbilisi': 'GE', 'Asia/Yerevan': 'AM', 'Asia/Baku': 'AZ',
  'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Australia/Brisbane': 'AU', 'Australia/Perth': 'AU', 'Australia/Adelaide': 'AU', 'Australia/Hobart': 'AU', 'Australia/Darwin': 'AU',
  'Pacific/Auckland': 'NZ',
};

// DuckDuckGo regions (kl). Spanish-speaking Latin American countries without their own share "xl-es".
const DDG = {
  AR: 'ar-es', AT: 'at-de', AU: 'au-en', BE: 'be-fr', BR: 'br-pt', BG: 'bg-bg', CA: 'ca-en', CL: 'cl-es', CN: 'cn-zh', CO: 'co-es', HR: 'hr-hr',
  CZ: 'cz-cs', DK: 'dk-da', EE: 'ee-et', FI: 'fi-fi', FR: 'fr-fr', DE: 'de-de', GR: 'gr-el', HK: 'hk-tzh', HU: 'hu-hu', IN: 'in-en', ID: 'id-id',
  IE: 'ie-en', IL: 'il-he', IT: 'it-it', JP: 'jp-jp', KR: 'kr-kr', LV: 'lv-lv', LT: 'lt-lt', MY: 'my-en', MX: 'mx-es', NL: 'nl-nl', NZ: 'nz-en',
  NO: 'no-no', PE: 'pe-es', PH: 'ph-en', PL: 'pl-pl', PT: 'pt-pt', RO: 'ro-ro', RU: 'ru-ru', SG: 'sg-en', SK: 'sk-sk', SI: 'sl-sl', ZA: 'za-en',
  ES: 'es-es', SE: 'se-sv', CH: 'ch-de', TW: 'tw-tzh', TH: 'th-th', TR: 'tr-tr', UA: 'ua-uk', GB: 'uk-en', US: 'us-en', VE: 've-es', VN: 'vn-vi',
};
const LATAM = new Set(['UY', 'PY', 'BO', 'EC', 'GT', 'SV', 'HN', 'NI', 'CR', 'PA', 'CU', 'DO', 'PR']);

export function userPlace() {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch {}
  const langs = (navigator.languages?.length ? navigator.languages : [navigator.language]).filter(Boolean).slice(0, 4);
  let country = ZONES[zone] || (/^America\/Argentina\//.test(zone) ? 'AR' : /^America\/(Indiana|Kentucky|North_Dakota)\//.test(zone) ? 'US' : '');
  if (!country) {
    for (const l of langs) {
      const m = /^[a-z]{2,3}-([A-Z]{2})$/i.exec(l);
      if (m) { country = m[1].toUpperCase(); break; }
    }
  }
  let name = '';
  try { if (country) name = new Intl.DisplayNames(['en'], { type: 'region' }).of(country) || ''; } catch {}
  return { zone, country, name, langs };
}

// Search region parameters for the user's country.
export function searchRegion() {
  const { country } = userPlace();
  return {
    country,
    ddg: DDG[country] || (LATAM.has(country) ? 'xl-es' : 'wt-wt'),
  };
}
