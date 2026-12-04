import * as cheerio from 'cheerio';
import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';
const GONDAL_PAGES = [
  { url: 'https://apmcgondal.scmsolution.in/Daily_Rate.aspx', marketScope: 'grain' },
  { url: 'https://apmcgondal.scmsolution.in/Daily_Rates_Veg.aspx', marketScope: 'veg' },
  { url: 'https://apmcgondal.scmsolution.in/Daily_Rates_Fruits.aspx', marketScope: 'fruit' },
];

async function parseSinglePage(pageCfg, todayStr, cropAliases, cropCatalog, unmappedTracker) {
  const { url, marketScope } = pageCfg;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const rawDate = $('input[type="date"]').first().attr('value') || '';
  const rateDate = normalizeDateDDMMYYYY(rawDate, todayStr);
  const rows = [];

  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();
    if (cells.length < 4) return;

    const rawName = cells[1];
    const min20 = parseRupeeNumber(cells[2]);
    const max20 = parseRupeeNumber(cells[3]);
    if (!rawName || !Number.isFinite(min20) || !Number.isFinite(max20)) return;

    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, { marketScope });
    if (!cropKey) {
      unmappedTracker?.commodities?.add(`gondal:${rawName}`);
      return;
    }

    rows.push({
      sourceId: 'gondal',
      sourceKind: 'direct',
      crop_key: cropKey,
      variety_gu: extractVarietyGu(cropKey, rawName),
      yard_id: 'gondal',
      yard_gu: 'ગોંડલ APMC',
      district_gu: 'રાજકોટ',
      min_20kg: min20,
      max_20kg: max20,
      date: rateDate,
    });
  });

  return rows;
}

export async function fetchGondal({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  const settled = await Promise.allSettled(
    GONDAL_PAGES.map((url) =>
      parseSinglePage(url, todayStr, cropAliases, cropCatalog, unmappedTracker)
    )
  );
  const rows = [];
  let succeeded = 0;
  let lastErr = null;
  for (const s of settled) {
    if (s.status === 'fulfilled') {
      succeeded++;
      rows.push(...s.value);
    } else {
      lastErr = s.reason;
    }
  }
  if (succeeded === 0 && lastErr) throw lastErr;
  return { skipped: false, rows };
}
