/**
 * Pure normalization, validation, merge, and silent yard-ranking engine
 * for Gujarat APMC mandi rates.
 */

const GUJ_DIGITS = '૦૧૨૩૪૫૬૭૮૯';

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

  // YYYY-MM-DD or YYYY/MM/DD
  let m = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (m) {
    const yyyy = Number(m[1]);
    const mm = Number(m[2]);
    const dd = Number(m[3]);
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return `${String(dd).padStart(2, '0')}/${String(mm).padStart(2, '0')}/${yyyy}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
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

  // "04 December, 2026" or "04-Dec-2026"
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

/**
 * Converts "DD/MM/YYYY" -> UTC day epoch number for exact date diff/sorting.
 */
export function parseDDMMYYYYToUtcMs(dateStr) {
  const m = String(dateStr ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return 0;
  return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
}

export function diffCalendarDays(newerDDMMYYYY, olderDDMMYYYY) {
  const a = parseDDMMYYYYToUtcMs(newerDDMMYYYY);
  const b = parseDDMMYYYYToUtcMs(olderDDMMYYYY);
  if (!a || !b) return 999;
  return Math.round((a - b) / (24 * 60 * 60 * 1000));
}

export function slugifyYardId(raw) {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/\bapmc\b/g, '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'unknown_yard';
}

/**
 * Resolves raw commodity string (English or Gujarati) -> canonical crop_key.
 */
export function resolveCropKey(rawName, cropAliases, cropCatalog) {
  const cleaned = String(rawName ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();

  if (cropCatalog[lower]) return lower;
  if (cropAliases.exact[lower]) return cropAliases.exact[lower];
  if (cropAliases.exact[cleaned]) return cropAliases.exact[cleaned];

  // Strip parenthetical variety suffix & retry exact
  const baseOnly = lower.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (cropAliases.exact[baseOnly]) return cropAliases.exact[baseOnly];

  // Ordered substring rules (more specific phrases appear first in cropAliases.contains)
  for (const rule of cropAliases.contains) {
    if (lower.includes(rule.match.toLowerCase()) || cleaned.includes(rule.match)) {
      return rule.key;
    }
  }
  return null;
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

export function resolveYard(rawYard, yardsGu, unmappedTracker) {
  const cleaned = String(rawYard ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return { yard_id: '', yard_gu: '' };
  const lower = cleaned.toLowerCase();
  const baseLower = lower.replace(/\s*\([^)]*\)\s*/g, '').trim();

  // Map known sub-yards cleanly to canonical slug (e.g. "Rajkot(Gondal)" -> "gondal")
  let canonicalKey = lower;
  if (lower === 'rajkot(gondal)' || baseLower === 'gondal') canonicalKey = 'gondal';
  else if (lower.startsWith('ahmedabad(')) canonicalKey = 'ahmedabad';
  else if (lower.startsWith('mahuva(') && !lower.includes('surat')) canonicalKey = 'mahuva';
  else if (lower.startsWith('deesa(')) canonicalKey = 'deesa';
  else if (lower.startsWith('botad(')) canonicalKey = 'botad';
  else if (lower.startsWith('vadodara(')) canonicalKey = 'vadodara';
  else if (lower.startsWith('dahod(')) canonicalKey = 'dahod';
  else if (lower.startsWith('mehsana(')) canonicalKey = 'mehsana';
  else if (lower.startsWith('jetpur(')) canonicalKey = 'jetpur';
  else if (lower.startsWith('anand(')) canonicalKey = 'anand';
  else if (lower === 'morvi') canonicalKey = 'morbi';
  else if (lower === 'vankaner') canonicalKey = 'wankaner';
  else if (lower === 'himmatnagar') canonicalKey = 'himatnagar';
  else if (lower === 'sidhpur') canonicalKey = 'siddhpur';
  else if (lower === 'jamkhambhalia') canonicalKey = 'khambhalia';
  else if (lower === 'kapadwanj') canonicalKey = 'kapadvanj';

  const yardGu = yardsGu[lower] || yardsGu[canonicalKey] || yardsGu[baseLower];
  const yardId = slugifyYardId(canonicalKey in yardsGu ? canonicalKey : baseLower || lower);

  if (yardGu) {
    return { yard_id: yardId, yard_gu: yardGu };
  }
  if (/[\u0A80-\u0AFF]/.test(cleaned)) {
    return {
      yard_id: yardId,
      yard_gu: cleaned.includes('APMC') ? cleaned : `${cleaned} APMC`,
    };
  }
  if (unmappedTracker) unmappedTracker.yards.add(cleaned);
  return { yard_id: yardId, yard_gu: `${cleaned} APMC` };
}

/**
 * Merges incoming normalized records into existing payload state with:
 *  - Validation gate (min > 0, max >= min, max <= 150000)
 *  - Read-Merge-Write preservation across Sundays/holidays
 *  - Upsert by (crop_key, yard_id): newer date wins; on same date, direct APMC beats Agmarknet;
 *    multiple varieties from the same source+yard+date widen [min, max] cleanly.
 *  - 10-day stale pruning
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

  // Map<crop_key, Map<yard_id, MarketEntry>>
  const byCrop = new Map();

  const ensureCropMap = (cropKey) => {
    if (!byCrop.has(cropKey)) byCrop.set(cropKey, new Map());
    return byCrop.get(cropKey);
  };

  // 1. Seed from existing disk payload (marked as source='cached' so live direct/agmarknet updates win on tie)
  if (existingPayload && existingPayload.crops && typeof existingPayload.crops === 'object') {
    for (const [cropKey, cropObj] of Object.entries(existingPayload.crops)) {
      if (!cropCatalog[cropKey] || !Array.isArray(cropObj?.markets)) continue;
      const cropMap = ensureCropMap(cropKey);
      for (const m of cropObj.markets) {
        if (!m?.yard_id || !isValidRate20Kg(m.min_20kg, m.max_20kg)) continue;
        if (diffCalendarDays(todayStr, m.date) > 10) continue;
        cropMap.set(m.yard_id, {
          yard_id: m.yard_id,
          yard_gu: m.yard_gu,
          district_gu: m.district_gu,
          min_20kg: Math.round(m.min_20kg),
          max_20kg: Math.round(m.max_20kg),
          date: m.date,
          _sourceTier: 0, // cached
          _sourceId: 'cached',
        });
      }
    }
  }

  // 2. Group incoming batch by (sourceId, crop_key, yard_id, date) first so varieties
  //    (e.g. Wheat Lokvan + Wheat Tukda at Rajkot) aggregate into a clean auction range
  const batchGrouped = new Map();
  for (const rec of incomingRecords) {
    if (!rec || !rec.crop_key || !cropCatalog[rec.crop_key]) continue;
    const min20 = Math.round(rec.min_20kg);
    const max20 = Math.round(rec.max_20kg);
    if (!isValidRate20Kg(min20, max20)) continue;
    if (!rec.yard_id || !rec.yard_gu || !rec.date) continue;
    if (diffCalendarDays(todayStr, rec.date) > 10) continue;

    const groupKey = `${rec.sourceId}|${rec.crop_key}|${rec.yard_id}|${rec.date}`;
    const prev = batchGrouped.get(groupKey);
    if (!prev) {
      batchGrouped.set(groupKey, {
        crop_key: rec.crop_key,
        yard_id: rec.yard_id,
        yard_gu: rec.yard_gu,
        district_gu: rec.district_gu,
        min_20kg: min20,
        max_20kg: max20,
        date: rec.date,
        _sourceTier: rec.sourceKind === 'direct' ? 2 : 1,
        _sourceId: rec.sourceId,
      });
    } else {
      prev.min_20kg = Math.min(prev.min_20kg, min20);
      prev.max_20kg = Math.max(prev.max_20kg, max20);
    }
  }

  // 3. Upsert grouped live rows into byCrop
  for (const row of batchGrouped.values()) {
    const cropMap = ensureCropMap(row.crop_key);
    const existing = cropMap.get(row.yard_id);
    if (!existing) {
      cropMap.set(row.yard_id, row);
      continue;
    }

    const rowMs = parseDDMMYYYYToUtcMs(row.date);
    const exMs = parseDDMMYYYYToUtcMs(existing.date);

    if (rowMs > exMs) {
      cropMap.set(row.yard_id, row);
    } else if (rowMs === exMs) {
      if (row._sourceTier > existing._sourceTier) {
        cropMap.set(row.yard_id, row);
      } else if (row._sourceTier === existing._sourceTier) {
        // Same date & tier (e.g. Rajkot Grain + Rajkot Veg overlap): merge range
        existing.min_20kg = Math.min(existing.min_20kg, row.min_20kg);
        existing.max_20kg = Math.max(existing.max_20kg, row.max_20kg);
        if (row.district_gu) existing.district_gu = row.district_gu;
      }
    }
  }

  // 4. Build final sorted crops map with silent priority ranking & strict latest_date is_top
  const cropsOut = {};
  for (const [cropKey, meta] of Object.entries(cropCatalog)) {
    const cropMap = byCrop.get(cropKey);
    const entries = cropMap ? [...cropMap.values()] : [];

    // Prune anything older than 10 days from todayStr
    const freshEntries = entries.filter((e) => diffCalendarDays(todayStr, e.date) <= 10);

    // Find newest date for this crop
    let latestDate = '';
    let latestMs = 0;
    for (const e of freshEntries) {
      const ms = parseDDMMYYYYToUtcMs(e.date);
      if (ms > latestMs) {
        latestMs = ms;
        latestDate = e.date;
      }
    }

    // Deterministic Silent Priority Comparator:
    //  1) Priority yards (index 0..21) first IF their date is within 3 calendar days of latestDate
    //  2) Remaining yards sorted by newest date DESC, then max_20kg DESC, then yard_gu ASC
    freshEntries.sort((a, b) => {
      const aPri = priorityMap.has(a.yard_id) ? priorityMap.get(a.yard_id) : 9999;
      const bPri = priorityMap.has(b.yard_id) ? priorityMap.get(b.yard_id) : 9999;
      const aEligiblePri = aPri < 9999 && diffCalendarDays(latestDate, a.date) <= 3;
      const bEligiblePri = bPri < 9999 && diffCalendarDays(latestDate, b.date) <= 3;

      if (aEligiblePri && bEligiblePri) return aPri - bPri;
      if (aEligiblePri) return -1;
      if (bEligiblePri) return 1;

      const dateDiff = parseDDMMYYYYToUtcMs(b.date) - parseDDMMYYYYToUtcMs(a.date);
      if (dateDiff !== 0) return dateDiff;

      if (b.max_20kg !== a.max_20kg) return b.max_20kg - a.max_20kg;
      return a.yard_gu.localeCompare(b.yard_gu);
    });

    // Strict Peak-Price Marker: ONLY among yards matching crop.latest_date!
    let peakYardId = '';
    let peakMax = -1;
    for (const e of freshEntries) {
      if (e.date === latestDate && e.max_20kg > peakMax) {
        peakMax = e.max_20kg;
        peakYardId = e.yard_id;
      }
    }

    const markets = freshEntries.map((e) => ({
      yard_id: e.yard_id,
      yard_gu: e.yard_gu,
      district_gu: e.district_gu,
      min_20kg: e.min_20kg,
      max_20kg: e.max_20kg,
      date: e.date,
      is_top: Boolean(peakYardId && e.yard_id === peakYardId),
    }));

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
