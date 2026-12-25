/**
 * Pure normalization, anti-collision crop resolution, variety extraction,
 * validation, stale-site fallback arbitration, deduplication, and silent
 * yard-ranking engine for Gujarat APMC mandi rates.
 */

const GUJ_DIGITS = '૦૧૨૩૪૫૬૭૮૯';

const DRY_GRAIN_OR_SPICE_CATEGORIES = new Set(['cash_oil', 'spices', 'grains']);
const FRESH_SPICE_KEYS = new Set(['green_garlic', 'green_turmeric']);

// Non-20kg retail/bundle units (e.g. Gondal Veg "મેથી પુરા ₹2-₹6", "લસણ પુરા ₹10-₹15")
const NON_20KG_UNIT_RE = /પુરા|પૂરા|\bbunch\b|\bbundle\b|\bpiece\b|\bdozen\b/i;

// Processed / milled dal products (retail/mill prices, not farmer whole-grain APMC auctions)
const MILLED_DAL_RE = /\bdal\b|દાળ/i;

// Green/fresh/pod markers that distinguish fresh vegetables from dry grains/spices
const GREEN_FRESH_VEG_RE =
  /લીલા|લીલી|લીલું|લીલુ|lila|lili|lilu|\bgreen\b|\bwet\b|\bfresh\b|ડોડા|ભાજી|પાંદડા|\bleaves\b|\bleaf\b|fali|\bpod\b|\(veg\)/i;

// Pod suffix in Gujarati vegetable names ("તુવેરસીંગ", "તુવેર શીંગ", "ચોળાસીંગ")
const VEG_POD_RE = /સીંગ|શીંગ/i;

// Raw/unripe fruit markers ("કાચા કેળા", "પપૈયા કાચા", "કાચી કેરી", "KACHA KELA")
const RAW_FRUIT_RE = /કાચા|કાચી|કાચું|કાચુ|kacha|kache|\braw\b/i;

// Dry red chilli markers ("મરચા સુકા", "સૂકું મરચું", "લાલ મરચા", "dry chillies")
const DRY_CHILLI_RE = /સુકા|સૂકા|સૂકું|સુકું|લાલ|\bdry\b|\bred\b/i;

// Explicit dry markers ("લસણ સુકું", "LASAN SUKU", "ડુંગળી સુકી", "dry garlic")
const EXPLICIT_DRY_RE = /સુકા|સૂકા|સૂકું|સુકું|સુકી|સૂકી|suku|suki|\bdry\b/i;

export function normalizeGujaratiDigits(str) {
  let out = '';
  for (const ch of String(str ?? '')) {
    const idx = GUJ_DIGITS.indexOf(ch);
    out += idx >= 0 ? String(idx) : ch;
  }
  return out;
}

export function parseRupeeNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const normalized = normalizeGujaratiDigits(String(raw ?? ''))
    .replace(/₹|Rs\.?|INR|,|\s+/gi, '')
    .trim();
  if (!normalized) return NaN;
  const match = normalized.match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : NaN;
}

export function quintalTo20Kg(quintalPrice) {
  const n = parseRupeeNumber(quintalPrice);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n / 5);
}

export function isValidRate20Kg(min20, max20) {
  return (
    Number.isFinite(min20) &&
    Number.isFinite(max20) &&
    min20 > 0 &&
    max20 >= min20 &&
    max20 <= 150000
  );
}

/**
 * Formats a JS Date into IST DD/MM/YYYY and label "DD/MM/YYYY • hh:mm AM/PM".
 */
export function formatIstTimestamp(date = new Date()) {
  const istMs = date.getTime() + 5.5 * 60 * 60 * 1000;
  const d = new Date(istMs);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  let hours = d.getUTCHours();
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const hh = String(hours).padStart(2, '0');
  return {
    dateStr: `${dd}/${mm}/${yyyy}`,
    label: `${dd}/${mm}/${yyyy} • ${hh}:${minutes} ${ampm}`,
    iso: date.toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

const MONTH_MAP = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

/**
 * Normalizes various APMC date strings ("04/12/2026", "2026-12-04", "04 December, 2026",
 * "04-Dec-2026") into canonical "DD/MM/YYYY".
 */
export function normalizeDateDDMMYYYY(raw, fallbackDateStr) {
  const text = normalizeGujaratiDigits(String(raw ?? '')).trim();
  if (!text) return fallbackDateStr;

  let m = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) {
    const yyyy = Number(m[1]);
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;
    }
  }

  m = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) {
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    let yyyy = Number(m[3]);
    if (yyyy < 100) yyyy += 2000;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;
    }
  }

  m = text.match(/\b(\d{1,2})[\s-]+([A-Za-z]+),?[\s-]+(\d{4})\b/);
  if (m) {
    const dd = Number(m[1]);
    const mm = MONTH_MAP[m[2].toLowerCase()];
    const yyyy = Number(m[3]);
    if (mm && dd >= 1 && dd <= 31) {
      return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;
    }
  }

  return fallbackDateStr;
}

export function parseDDMMYYYYToUtcMs(dateStr) {
  const m = String(dateStr ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return 0;
  return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
}

export function diffCalendarDays(laterDateStr, earlierDateStr) {
  const laterMs = parseDDMMYYYYToUtcMs(laterDateStr);
  const earlierMs = parseDDMMYYYYToUtcMs(earlierDateStr);
  if (!laterMs || !earlierMs) return 9999;
  return Math.round((laterMs - earlierMs) / (24 * 60 * 60 * 1000));
}

/**
 * Deduplication guard for belt-and-suspenders scheduling (external workflow_dispatch +
 * GitHub Actions fallback crons): skips a scheduled run if a healthy sync already finished
 * within `minAgeMinutes`.
 */
export function shouldSkipRecentSync(healthDoc, now = new Date(), minAgeMinutes = 0) {
  if (!Number.isFinite(minAgeMinutes) || minAgeMinutes <= 0) {
    return { skip: false, ageMins: Infinity };
  }
  const lastIso = healthDoc?.last_run_iso;
  if (!lastIso) return { skip: false, ageMins: Infinity };
  const lastMs = Date.parse(lastIso);
  if (!Number.isFinite(lastMs)) return { skip: false, ageMins: Infinity };

  const sources = healthDoc?.sources || {};
  const hasHealthySource = Object.values(sources).some((s) => s && s.status === 'ok' && (s.rows || 0) > 0);
  if (!hasHealthySource) return { skip: false, ageMins: Infinity };

  const ageMins = (now.getTime() - lastMs) / 60000;
  return {
    skip: ageMins >= 0 && ageMins < minAgeMinutes,
    ageMins: Math.round(ageMins * 10) / 10,
  };
}

export function slugifyYardId(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(apmc|market\s*yard|market|mandi)\b/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Guard verifying a candidate cropKey is compatible with the raw commodity text
 * and marketScope ('grain' | 'veg' | 'fruit' | 'any'). Prevents cross-crop
 * price pollution (e.g. green Tuver pods in dry Tuver, leafy Methi in dry Methi seeds,
 * milled Dal in whole pulses, raw green bananas in ripe bananas, dry red chillies in green chillies).
 */
function isCompatibleCropMatch(cropKey, cleaned, lower, cropCatalog, marketScope) {
  const meta = cropCatalog[cropKey];
  if (!meta) return false;
  const cat = meta.category_id;

  // 0. Exclude milled Dal (e.g. "Black Gram Dal", "Arhar Dal", "Moath Dal") from whole pulses
  if (cat === 'grains' && MILLED_DAL_RE.test(cleaned)) {
    return false;
  }

  // 1. Market-section strict gates
  if (marketScope === 'fruit' && cat !== 'fruits') {
    return false;
  }

  if (marketScope === 'veg') {
    if (cat === 'veg') {
      // ok
    } else if (cropKey === 'amla' || FRESH_SPICE_KEYS.has(cropKey)) {
      // Gondal Veg, Rajkot Veg & Ahmedabad Veg sell fresh Amla, Green Garlic & Fresh Turmeric per 20kg
    } else if (cropKey === 'dry_garlic') {
      // Allow dry garlic in veg market ONLY if explicitly dry ("LASAN SUKU") or plain English "garlic" (Deesa Veg)
      if (GREEN_FRESH_VEG_RE.test(cleaned)) return false;
      if (!EXPLICIT_DRY_RE.test(cleaned) && lower !== 'garlic') return false;
    } else if (cat === 'fruits') {
      // Allow ripe fruits sold in veg markets (e.g. Rajkot Veg Papaya, Deesa Veg Apple/Coconut), never raw/unripe
      if (RAW_FRUIT_RE.test(cleaned)) return false;
    } else {
      // Never map veg-market Tuver, Chana, Methi, Vatana, Val, Choli, Makai, Haldar into dry grains/spices/oilseeds
      return false;
    }
  }

  if (marketScope === 'grain') {
    // Grain yard can list dry onions (Gondal Grain red/white onion) & dry garlic, but not fresh veg/fruits
    if (cat === 'fruits') return false;
    if (cat === 'veg' && cropKey !== 'onion') return false;
  }

  // 2. Dry vs Green / Pod / Raw collision guards (apply across ALL scopes including 'any')
  if (cropKey === 'green_chilli' && DRY_CHILLI_RE.test(cleaned)) return false;
  if (cropKey === 'dry_chilli' && /લીલા|લીલી|green/i.test(cleaned)) return false;

  // Dry onion vs green spring onion ("ડુંગળી લીલી", "DUNGALI LILI", "Onion Green")
  if (cropKey === 'onion' && GREEN_FRESH_VEG_RE.test(cleaned)) return false;

  // Green vegetable pods ("તુવેરસીંગ", "ચોળાસીંગ", "Pegeon Pea(Arhar Fali)") NEVER belong in dry pulses
  if (
    (cropKey === 'tuver' || cropKey === 'choli' || cropKey === 'val' || cropKey === 'chana' || cropKey === 'guar') &&
    VEG_POD_RE.test(cleaned)
  ) {
    return false;
  }

  // Green/fresh/leafy variants NEVER belong in dry grains, spices, or oilseeds
  // (Exceptions: English "Green Gram (Moong)" = dry moong; explicit green_garlic & green_turmeric keys)
  if (DRY_GRAIN_OR_SPICE_CATEGORIES.has(cat) && !FRESH_SPICE_KEYS.has(cropKey)) {
    const isGreenGramMoong = cropKey === 'moong' && /green\s*gram/i.test(lower);
    if (!isGreenGramMoong && GREEN_FRESH_VEG_RE.test(cleaned)) {
      return false;
    }
  }

  // Raw/unripe cooking fruits NEVER belong in ripe fruits ("કાચા કેળા", "પપૈયા કાચા", "કાચી કેરી")
  if (cat === 'fruits' && RAW_FRUIT_RE.test(cleaned)) {
    return false;
  }

  return true;
}

/**
 * Resolves raw commodity string (English or Gujarati) -> canonical crop_key,
 * strictly respecting marketScope ('grain' | 'veg' | 'fruit' | 'any'),
 * rawVariety disambiguation (e.g. Agmarknet Sesamum + variety="Black" -> black_sesame),
 * and non-20kg unit exclusions.
 */
export function resolveCropKey(rawName, cropAliases, cropCatalog, options = {}) {
  const cleaned = String(rawName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;

  // Skip per-bunch / bundle items (not priced per 20kg Mann)
  if (NON_20KG_UNIT_RE.test(cleaned)) return null;

  const lower = cleaned.toLowerCase();
  const marketScope = options.marketScope || 'any';
  const rawVariety = String(options.rawVariety ?? '').trim();

  // Scope-first disambiguation for terms that mean two different crops in Grain vs Veg markets:
  if (marketScope === 'grain') {
    if (/^(મરચા|મરચાં|chilli|chillies)$/i.test(cleaned)) return 'dry_chilli';
    if (/^(ગુવાર|ગવાર|guvar|gavar)$/i.test(cleaned)) return 'guar';
  } else if (marketScope === 'veg') {
    if (/^(મરચા|મરચાં|chilli|chillies)$/i.test(cleaned)) return 'green_chilli';
    if (/^(ગુવાર|ગવાર|guvar|gavar)$/i.test(cleaned)) return 'cluster_beans';
  }

  const finalize = (candidate) => {
    if (!candidate || !isCompatibleCropMatch(candidate, cleaned, lower, cropCatalog, marketScope)) {
      return null;
    }
    // Agmarknet sends Black Sesame as commodity="Sesamum(Sesame,Gingelly,Til)" + variety="Black"
    if (candidate === 'sesame' && /\bblack\b|કાળા/i.test(rawVariety)) {
      return 'black_sesame';
    }
    return candidate;
  };

  const directCatalog = finalize(cropCatalog[lower] ? lower : null);
  if (directCatalog) return directCatalog;

  const exactLower = finalize(cropAliases.exact[lower]);
  if (exactLower) return exactLower;

  const exactClean = finalize(cropAliases.exact[cleaned]);
  if (exactClean) return exactClean;

  // Strip parenthetical variety suffix & retry exact
  const baseOnly = lower.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const exactBase = finalize(cropAliases.exact[baseOnly]);
  if (exactBase) return exactBase;

  // Ordered substring rules (more specific phrases appear first in cropAliases.contains)
  for (const rule of cropAliases.contains) {
    if (lower.includes(rule.match.toLowerCase()) || cleaned.includes(rule.match)) {
      const matched = finalize(rule.key);
      if (matched) return matched;
    }
  }
  return null;
}

/**
 * Extracts a concise canonical Gujarati variety label (e.g. "સફેદ", "લાલ", "પીળી" for Jowar,
 * "લોકવન" / "ટુકડા" for Wheat, "જાડી" / "જીણી" for Groundnut, "સફેદ (કાબુલી)" for Chana)
 * so distinct varieties traded in the same yard keep their exact own min/max prices instead
 * of mixing one variety's min with another variety's max.
 */
export function extractVarietyGu(cropKey, rawName, rawVariety = '') {
  const cleanRaw = String(rawName ?? '').replace(/\s+/g, ' ').trim();
  const cleanVar = String(rawVariety ?? '').replace(/\s+/g, ' ').trim();
  const combined = `${cleanRaw} ${cleanVar}`.trim();
  if (!combined) return '';

  switch (cropKey) {
    case 'jowar':
      if (/સફેદ|\bwhite\b/i.test(combined)) return 'સફેદ';
      if (/લાલ|\bred\b/i.test(combined)) return 'લાલ';
      if (/પીળી|પીળા|\byellow\b/i.test(combined)) return 'પીળી';
      return '';

    case 'wheat':
      if (/લોકવન|lokvan|lokwan/i.test(combined)) return 'લોકવન';
      if (/ટુકડા|ટુકડી|tukda|tukdi/i.test(combined)) return 'ટુકડા';
      if (/શરબતી|sharbati/i.test(combined)) return 'શરબતી';
      if (/૧૪૭|147/i.test(combined)) return '૧૪૭';
      return '';

    case 'chana':
      if (/સફેદ|કાબુલી|kabuli|\bwhite\b/i.test(combined)) return 'સફેદ (કાબુલી)';
      if (/પીળા|\byellow\b/i.test(combined)) return 'પીળા';
      if (/દેશી|\bdesi\b|\bdeshi\b/i.test(combined)) return 'દેશી';
      return '';

    case 'groundnut':
      if (/જાડી|મોટી|\bbold\b|\bbig\b/i.test(combined)) return 'જાડી';
      if (/જીણી|ઝીણી|મઠડી|\bsmall\b|m-?37/i.test(combined)) return 'જીણી';
      if (/ગિરનાર|girnar/i.test(combined)) return 'ગિરનાર';
      if (/\b66\b|૬૬/.test(combined)) return '૬૬ નં.';
      if (/\b20\b|૨૦/.test(combined)) return '૨૦ નં.';
      if (/\b9\b|૯/.test(combined)) return '૯ નં.';
      return '';

    case 'peanut_kernels':
      if (/ફાડા|ફાડીયા|split/i.test(combined)) return 'ફાડા';
      if (/જાડા/i.test(combined)) return 'દાણા (જાડા)';
      if (/જીણા|ઝીણા/i.test(combined)) return 'દાણા (જીણા)';
      return '';

    case 'onion':
      if (/લાલ|\bred\b/i.test(combined)) return 'લાલ';
      if (/સફેદ|\bwhite\b/i.test(combined)) return 'સફેદ';
      if (/મહારાષ્ટ્ર|maharashtra/i.test(combined)) return 'મહારાષ્ટ્ર';
      if (/સૌરાષ્ટ્ર|saurashtra/i.test(combined)) return 'સૌરાષ્ટ્ર';
      if (/નાસિક|nasik|nashik/i.test(combined)) return 'નાસિક';
      return '';

    case 'potato':
      if (/પંજાબ|panjab|punjab/i.test(combined)) return 'પંજાબ';
      if (/દેશી|\bdesi\b/i.test(combined)) return 'દેશી';
      if (/ડીસા|\bdeesa\b/i.test(combined)) return 'ડીસા';
      if (/વેફર|wefer|wafer/i.test(combined)) return 'વેફર';
      if (/લોકર|loker|laukar/i.test(combined)) return 'લોકર';
      return '';

    case 'brinjal':
      if (/રવૈયા|ravaiya/i.test(combined)) return 'રવૈયા';
      if (/ભરતા|bharta/i.test(combined)) return 'ભરતા';
      return '';

    case 'tomato':
      if (/કાચા|kacha/i.test(combined)) return 'કાચા';
      if (/પાકા|paka/i.test(combined)) return 'પાકા';
      return '';

    case 'green_chilli':
      if (/ગોલાર|golar/i.test(combined)) return 'ગોલાર';
      if (/દેશી|\bdesi\b/i.test(combined)) return 'દેશી';
      return '';

    case 'mango':
      if (/કેસર|kesar/i.test(combined)) return 'કેસર';
      if (/લાલબાગ|lalbag/i.test(combined)) return 'લાલબાગ';
      if (/હાફૂસ|alphonso|hafus/i.test(combined)) return 'હાફૂસ';
      if (/તોતાપુરી|totapuri/i.test(combined)) return 'તોતાપુરી';
      if (/રાજાપુરી|rajapuri/i.test(combined)) return 'રાજાપુરી';
      return '';

    case 'orange':
      if (/માલટા|માલ્ટા|malta/i.test(combined)) return 'માલ્ટા';
      if (/નાગપુર|nagpur/i.test(combined)) return 'નાગપુર';
      return '';

    case 'coriander':
      if (/ધાણી/i.test(combined)) return 'ધાણી';
      return '';

    case 'sesame':
      if (/કાશ્મીરી|kashmiri/i.test(combined)) return 'કાશ્મીરી';
      return '';

    case 'maize':
      if (/સફેદ|\bwhite\b|safed/i.test(combined)) return 'સફેદ';
      if (/લાલ|\bred\b/i.test(combined)) return 'લાલ';
      if (/પીળી|પીળા|\byellow\b/i.test(combined)) return 'પીળી';
      return '';

    case 'tuver': {
      // Strip generic English commodity name "Red gram" before checking variety so
      // Agmarknet's "Red gram/Arhar/Tur(whole)" isn't falsely tagged as [લાલ]
      const cleanedForVar = combined.replace(/red\s*gram/gi, '');
      if (/સફેદ|\bwhite\b/i.test(cleanedForVar)) return 'સફેદ';
      if (/લાલ|\bred\b/i.test(cleanedForVar)) return 'લાલ';
      return '';
    }

    case 'cotton':
      if (/દેશી|\bdesi\b|\bdeshi\b/i.test(combined)) return 'દેશી';
      if (/શંકર|shankar|shanker/i.test(combined)) return 'શંકર';
      return '';

    default:
      return '';
  }
}

export function resolveDistrictGu(rawDistrict, districtsGu, unmappedTracker) {
  const cleaned = String(rawDistrict ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (/[\u0A80-\u0AFF]/.test(cleaned)) return cleaned;
  const key = cleaned.toLowerCase().replace(/\s+/g, ' ');
  if (districtsGu[key]) return districtsGu[key];
  if (unmappedTracker) unmappedTracker.districts.add(cleaned);
  return cleaned;
}

const YARD_CANONICAL_ALIASES = {
  morvi: 'morbi',
  vankaner: 'wankaner',
  himmatnagar: 'himatnagar',
  sidhpur: 'siddhpur',
  jamkhambhalia: 'khambhalia',
  kapadwanj: 'kapadvanj',
  bodeliu: 'bodeli',
  chansama: 'chanasma',
  'dasada patadi': 'dasada',
  davgadbaria: 'devgadh baria',
  devgadhbaria: 'devgadh baria',
  dhragradhra: 'dhrangadhra',
  deodar: 'diyodar',
  garudeshwal: 'garudeshwar',
  'jam jodhpur': 'jamjodhpur',
  kalawad: 'kalavad',
  manavdar: 'manavadar',
  modasar: 'modasa',
  'morva hafad': 'morva hadaf',
  nadiyad: 'nadiad',
  sanad: 'sanand',
  sayala: 'sayla',
  talalagir: 'talala',
  taleja: 'talaja',
  vadhvan: 'wadhwan',
  vyra: 'vyara',
  zalod: 'jhalod',
};

export function resolveYard(rawYard, yardsGu, unmappedTracker) {
  const cleaned = String(rawYard ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return { yard_id: '', yard_gu: '' };
  const lower = cleaned.toLowerCase();
  // Strip BOTH leading ("APMC HALVAD", "APMC ANAND") and trailing ("Tharad APMC") labels
  const strippedApmc = lower
    .replace(/^apmc\s+/i, '')
    .replace(/\s+(apmc|market\s*yard|market|mandi)$/i, '')
    .trim();
  const baseLower = strippedApmc.replace(/\s*\([^)]*\)\s*/g, '').trim();

  // Map known sub-yards & Agmarknet typos cleanly to canonical slug
  let canonicalKey = strippedApmc;
  if (strippedApmc === 'rajkot(gondal)' || baseLower === 'gondal') canonicalKey = 'gondal';
  else if (strippedApmc.startsWith('ahmedabad(')) canonicalKey = 'ahmedabad';
  else if (strippedApmc.startsWith('mahuva(') && !strippedApmc.includes('surat')) canonicalKey = 'mahuva';
  else if (strippedApmc.startsWith('deesa(')) canonicalKey = 'deesa';
  else if (strippedApmc.startsWith('botad(')) canonicalKey = 'botad';
  else if (strippedApmc.startsWith('vadodara(')) canonicalKey = 'vadodara';
  else if (strippedApmc.startsWith('dahod(')) canonicalKey = 'dahod';
  else if (strippedApmc.startsWith('mehsana(')) canonicalKey = 'mehsana';
  else if (strippedApmc.startsWith('jetpur(')) canonicalKey = 'jetpur';
  else if (strippedApmc.startsWith('anand(')) canonicalKey = 'anand';
  else if (strippedApmc.startsWith('rajkot(')) canonicalKey = 'rajkot';
  else if (strippedApmc.startsWith('nadiyad(')) canonicalKey = 'nadiad';
  else if (strippedApmc.startsWith('zalod(')) canonicalKey = 'jhalod';
  else if (strippedApmc.startsWith('davgadbaria(')) canonicalKey = 'devgadh baria';
  else if (YARD_CANONICAL_ALIASES[baseLower]) canonicalKey = YARD_CANONICAL_ALIASES[baseLower];
  else if (YARD_CANONICAL_ALIASES[strippedApmc]) canonicalKey = YARD_CANONICAL_ALIASES[strippedApmc];

  const yardGu =
    yardsGu[canonicalKey] || yardsGu[lower] || yardsGu[strippedApmc] || yardsGu[baseLower];
  const matchedKey =
    canonicalKey in yardsGu
      ? canonicalKey
      : strippedApmc in yardsGu
        ? strippedApmc
        : baseLower in yardsGu
          ? baseLower
          : baseLower || strippedApmc || lower;
  const yardId = slugifyYardId(matchedKey);

  if (yardGu) {
    return { yard_id: yardId, yard_gu: yardGu };
  }
  const hasApmc = /\bapmc\b/i.test(cleaned);
  if (/[\u0A80-\u0AFF]/.test(cleaned)) {
    return {
      yard_id: yardId,
      yard_gu: hasApmc ? cleaned : `${cleaned} APMC`,
    };
  }
  if (unmappedTracker) unmappedTracker.yards.add(cleaned);
  return { yard_id: yardId, yard_gu: hasApmc ? cleaned : `${cleaned} APMC` };
}

/**
 * Deduplicates rows for the same (crop_key, yard_id, date) that carry identical
 * (min_20kg, max_20kg) prices (preferring the row with a non-empty variety_gu).
 */
function dedupeIdenticalPriceRows(rows) {
  const byPrice = new Map();
  for (const r of rows) {
    const key = `${r.yard_id}|${r.date}|${r.min_20kg}|${r.max_20kg}`;
    const prev = byPrice.get(key);
    if (!prev) {
      byPrice.set(key, r);
    } else if (!prev.variety_gu && r.variety_gu) {
      byPrice.set(key, r);
    } else if (r._sourceTier > prev._sourceTier) {
      byPrice.set(key, r);
    }
  }
  return [...byPrice.values()];
}

/**
 * Merges incoming normalized records into existing payload state with:
 *  - Validation gate (min > 0, max >= min, max <= 150000)
 *  - Per-(crop_key, yard_id) Freshness & Source Arbitration:
 *      * If Direct APMC site is fresh (directMaxDate >= agmarkMaxDate): keep ONLY Direct APMC rows
 *        for that yard (eliminates duplicate Agmarknet rows with differing variety labels).
 *      * If Direct APMC site is stale (agmarkMaxDate > directMaxDate) or did not report that crop:
 *        discard stale Direct rows and rely 100% on fresher Agmarknet (data.gov.in) rows!
 *  - Per-variety isolation: keyed by (crop_key, yard_id, variety_gu) so distinct varieties
 *    (e.g. જુવાર સફેદ / લાલ / પીળી, ઘઉં લોકવન / ટુકડા, ચણા પીળા / સફેદ) NEVER mix min/max!
 *  - Read-Merge-Write preservation across Sundays/holidays (pruning >10 days old)
 *  - Silent yardPriority ranking (within 3 trading days of crop.latest_date)
 *  - Peak price `is_top: true` strictly restricted to rows matching `crop.latest_date`!
 */
export function mergeAndBuildPayload({
  existingPayload,
  incomingRecords,
  categoriesConfig,
  yardPriority,
  now = new Date(),
}) {
  const { dateStr: todayStr, label: fetchedAtLabel, iso: fetchedAtIso } = formatIstTimestamp(now);
  const priorityMap = new Map(yardPriority.map((slug, idx) => [slug, idx]));
  const cropCatalog = categoriesConfig.cropCatalog;

  // Map<crop_key, Map<`${yard_id}|${variety_gu}`, MarketEntry>>
  const byCrop = new Map();

  const ensureCropMap = (cropKey) => {
    if (!byCrop.has(cropKey)) byCrop.set(cropKey, new Map());
    return byCrop.get(cropKey);
  };

  // 1. Seed from existing disk payload (tier 0 = cached)
  if (existingPayload && existingPayload.crops && typeof existingPayload.crops === 'object') {
    for (const [cropKey, cropObj] of Object.entries(existingPayload.crops)) {
      if (!cropCatalog[cropKey] || !Array.isArray(cropObj?.markets)) continue;
      const cropMap = ensureCropMap(cropKey);
      for (const m of cropObj.markets) {
        if (!m?.yard_id || !isValidRate20Kg(m.min_20kg, m.max_20kg)) continue;
        if (diffCalendarDays(todayStr, m.date) > 10) continue;
        const varietyGu = String(m.variety_gu ?? '').trim();
        const rowKey = `${m.yard_id}|${varietyGu}`;
        cropMap.set(rowKey, {
          yard_id: m.yard_id,
          yard_gu: m.yard_gu,
          district_gu: m.district_gu,
          variety_gu: varietyGu,
          min_20kg: Math.round(m.min_20kg),
          max_20kg: Math.round(m.max_20kg),
          date: m.date,
          _sourceTier: 0,
          _sourceId: 'cached',
        });
      }
    }
  }

  // 2. Group incoming live records by (crop_key, yard_id) and split Direct (2) vs Agmarknet (1)
  //    so each yard uses whichever source has the NEWEST date (Direct wins on same-date tie).
  const incomingByYard = new Map(); // `${crop_key}|${yard_id}` -> { direct: [], agmarknet: [] }

  for (const rec of incomingRecords) {
    if (!rec || !rec.crop_key || !cropCatalog[rec.crop_key]) continue;
    const min20 = Math.round(rec.min_20kg);
    const max20 = Math.round(rec.max_20kg);
    if (!isValidRate20Kg(min20, max20)) continue;
    if (!rec.yard_id || !rec.yard_gu || !rec.date) continue;
    if (diffCalendarDays(todayStr, rec.date) > 10) continue;

    const yardPairKey = `${rec.crop_key}|${rec.yard_id}`;
    if (!incomingByYard.has(yardPairKey)) {
      incomingByYard.set(yardPairKey, { direct: [], agmarknet: [] });
    }
    const bucket = incomingByYard.get(yardPairKey);
    const entry = {
      crop_key: rec.crop_key,
      yard_id: rec.yard_id,
      yard_gu: rec.yard_gu,
      district_gu: rec.district_gu || '',
      variety_gu: String(rec.variety_gu ?? '').trim(),
      min_20kg: min20,
      max_20kg: max20,
      date: rec.date,
      _sourceTier: rec.sourceKind === 'direct' ? 2 : 1,
      _sourceId: rec.sourceId,
    };
    if (rec.sourceKind === 'direct') bucket.direct.push(entry);
    else bucket.agmarknet.push(entry);
  }

  // 3. Arbitrate Direct vs Agmarknet per (crop_key, yard_id), then merge into byCrop
  for (const [yardPairKey, bucket] of incomingByYard.entries()) {
    const [cropKey, yardId] = yardPairKey.split('|');

    const directMaxMs = bucket.direct.reduce(
      (max, r) => Math.max(max, parseDDMMYYYYToUtcMs(r.date)),
      0
    );
    const agmarkMaxMs = bucket.agmarknet.reduce(
      (max, r) => Math.max(max, parseDDMMYYYYToUtcMs(r.date)),
      0
    );

    // Core rule:
    //  - If Direct APMC site has fresh data (directMaxMs >= agmarkMaxMs): use Direct ONLY
    //  - If Direct APMC site has OLDER data (agmarkMaxMs > directMaxMs) or no data: fall back to Agmarknet!
    const winningPool =
      directMaxMs > 0 && directMaxMs >= agmarkMaxMs
        ? bucket.direct.filter((r) => parseDDMMYYYYToUtcMs(r.date) === directMaxMs)
        : bucket.agmarknet.filter((r) => parseDDMMYYYYToUtcMs(r.date) === agmarkMaxMs);

    const winningDateMs = Math.max(directMaxMs, agmarkMaxMs);
    if (winningPool.length === 0 || winningDateMs <= 0) continue;

    // Aggregate identical (sourceId, variety_gu, date) rows inside winningPool
    const varMap = new Map();
    for (const r of winningPool) {
      const k = `${r.variety_gu}|${r.date}`;
      const prev = varMap.get(k);
      if (!prev) {
        varMap.set(k, { ...r });
      } else {
        prev.min_20kg = Math.min(prev.min_20kg, r.min_20kg);
        prev.max_20kg = Math.max(prev.max_20kg, r.max_20kg);
      }
    }
    const dedupedWinning = dedupeIdenticalPriceRows([...varMap.values()]);

    const cropMap = ensureCropMap(cropKey);

    // Check existing cached date for this yard
    let existingMaxMs = 0;
    for (const entry of cropMap.values()) {
      if (entry.yard_id === yardId) {
        existingMaxMs = Math.max(existingMaxMs, parseDDMMYYYYToUtcMs(entry.date));
      }
    }

    // Only overwrite existing rows for this yard if winning live date >= existing cached date
    if (winningDateMs >= existingMaxMs) {
      for (const [rowKey, entry] of cropMap.entries()) {
        if (entry.yard_id === yardId) {
          cropMap.delete(rowKey);
        }
      }
      for (const inc of dedupedWinning) {
        cropMap.set(`${inc.yard_id}|${inc.variety_gu}`, inc);
      }
    }
  }

  // 4. Build final sorted output for EVERY catalog crop (including off-season empty crops)
  const cropsOut = {};
  for (const [cropKey, meta] of Object.entries(cropCatalog)) {
    const cropMap = byCrop.get(cropKey);
    const entries = cropMap ? [...cropMap.values()] : [];

    const freshEntries = entries.filter((e) => diffCalendarDays(todayStr, e.date) <= 10);

    let latestDate = '';
    let latestMs = 0;
    for (const e of freshEntries) {
      const ms = parseDDMMYYYYToUtcMs(e.date);
      if (ms > latestMs) {
        latestMs = ms;
        latestDate = e.date;
      }
    }

    // Track best date & highest price per yard so multi-variety rows of the same yard stay grouped together
    const yardBestMax = new Map();
    const yardBestDateMs = new Map();
    for (const e of freshEntries) {
      const prevMax = yardBestMax.get(e.yard_id) || 0;
      if (e.max_20kg > prevMax) yardBestMax.set(e.yard_id, e.max_20kg);
      const dMs = parseDDMMYYYYToUtcMs(e.date);
      if (dMs > (yardBestDateMs.get(e.yard_id) || 0)) yardBestDateMs.set(e.yard_id, dMs);
    }

    // Deterministic Silent Priority Comparator:
    //  1) Priority yards (index 0..21) first IF their date is within 3 calendar days of latestDate
    //  2) Remaining yards sorted by yard's newest date DESC, then yard's highest max_20kg DESC, then yard_gu ASC
    //  3) Within the same yard, varieties sort by date DESC, then max_20kg DESC, then variety_gu ASC
    freshEntries.sort((a, b) => {
      if (a.yard_id === b.yard_id) {
        const dDiff = parseDDMMYYYYToUtcMs(b.date) - parseDDMMYYYYToUtcMs(a.date);
        if (dDiff !== 0) return dDiff;
        if (b.max_20kg !== a.max_20kg) return b.max_20kg - a.max_20kg;
        return a.variety_gu.localeCompare(b.variety_gu);
      }

      const aPri = priorityMap.has(a.yard_id) ? priorityMap.get(a.yard_id) : 9999;
      const bPri = priorityMap.has(b.yard_id) ? priorityMap.get(b.yard_id) : 9999;
      const aEligiblePri = aPri < 9999 && diffCalendarDays(latestDate, a.date) <= 3;
      const bEligiblePri = bPri < 9999 && diffCalendarDays(latestDate, b.date) <= 3;

      if (aEligiblePri && bEligiblePri) return aPri - bPri;
      if (aEligiblePri) return -1;
      if (bEligiblePri) return 1;

      const yardDateDiff = (yardBestDateMs.get(b.yard_id) || 0) - (yardBestDateMs.get(a.yard_id) || 0);
      if (yardDateDiff !== 0) return yardDateDiff;

      const yardMaxDiff = (yardBestMax.get(b.yard_id) || 0) - (yardBestMax.get(a.yard_id) || 0);
      if (yardMaxDiff !== 0) return yardMaxDiff;

      return a.yard_gu.localeCompare(b.yard_gu);
    });

    // Strict Peak-Price Marker: ONLY among rows matching crop.latest_date!
    let peakRowKey = '';
    let peakMax = -1;
    for (const e of freshEntries) {
      if (e.date === latestDate && e.max_20kg > peakMax) {
        peakMax = e.max_20kg;
        peakRowKey = `${e.yard_id}|${e.variety_gu}`;
      }
    }

    const markets = freshEntries.map((e) => {
      const rowKey = `${e.yard_id}|${e.variety_gu}`;
      const item = {
        yard_id: e.yard_id,
        yard_gu: e.yard_gu,
        district_gu: e.district_gu,
        min_20kg: e.min_20kg,
        max_20kg: e.max_20kg,
        date: e.date,
        is_top: Boolean(peakRowKey && rowKey === peakRowKey),
      };
      if (e.variety_gu) {
        item.variety_gu = e.variety_gu;
      }
      return item;
    });

    cropsOut[cropKey] = {
      name_gu: meta.name_gu,
      name_en: meta.name_en,
      category_id: meta.category_id,
      latest_date: latestDate,
      markets,
    };
  }

  return {
    schema_version: 1,
    fetched_at_iso: fetchedAtIso,
    fetched_at_label: fetchedAtLabel,
    categories: categoriesConfig.categories,
    crops: cropsOut,
  };
}

export function classifyFetchError(err) {
  const msg = String(err?.message || err || '');
  const code = String(err?.cause?.code || err?.code || '');
  if (/timeout|aborted|ETIMEDOUT|CONNECT_TIMEOUT/i.test(`${msg} ${code}`) || code === 'ABORT_ERR') {
    return 'timeout';
  }
  if (/UNABLE_TO_VERIFY|CERT_|SSL|TLS/i.test(`${msg} ${code}`)) return 'ssl_error';
  if (/HTTP\s+\d{3}/i.test(msg)) return 'http_error';
  return 'network_error';
}

export function formatFetchErrorMessage(err) {
  const baseMsg = String(err?.message || err || 'Unknown error');
  const code = err?.code || err?.cause?.code;
  const causeMsg = err?.cause?.message && err.cause.message !== baseMsg ? err.cause.message : '';
  const parts = [baseMsg];
  if (code) parts.push(`[${code}]`);
  if (causeMsg) parts.push(causeMsg);
  return parts.join(' ').slice(0, 240);
}
