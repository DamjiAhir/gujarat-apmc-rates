import * as cheerio from 'cheerio';
import {
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

export async function fetchDeesa({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  const res = await fetch('https://apmcdeesa.com/', {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const rows = [];
  let activeDate = todayStr;

  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();
    if (cells.length < 3) return;

    // Header row holds date in cell[0] like "04/12/2026 | min. | max."
    if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(cells[0])) {
      activeDate = normalizeDateDDMMYYYY(cells[0], todayStr);
      return;
    }

    const rawName = cells[0];
    const min20 = parseRupeeNumber(cells[1]);
    const max20 = parseRupeeNumber(cells[2]);
    if (!rawName || !Number.isFinite(min20) || !Number.isFinite(max20)) return;

    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog);
    if (!cropKey) {
      unmappedTracker?.commodities?.add(`deesa:${rawName}`);
      return;
    }

    rows.push({
      sourceId: 'deesa',
      sourceKind: 'direct',
      crop_key: cropKey,
      yard_id: 'deesa',
      yard_gu: 'ડીસા APMC',
      district_gu: 'બનાસકાંઠા',
      min_20kg: min20,
      max_20kg: max20,
      date: activeDate,
    });
  });

  return { skipped: false, rows };
}
