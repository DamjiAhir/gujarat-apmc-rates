import * as cheerio from 'cheerio';
import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

export async function fetchJunagadh({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  const res = await fetch('https://apmcjunagadh.org/', {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const dateText = $('.date-box').first().text().replace(/\s+/g, ' ').trim();
  const rateDate = normalizeDateDDMMYYYY(dateText, todayStr);

  const rows = [];
  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();
    if (cells.length < 3) return;

    const rawName = cells[0];
    const min20 = parseRupeeNumber(cells[1]);
    const max20 = parseRupeeNumber(cells[2]);
    if (!rawName || !Number.isFinite(min20) || !Number.isFinite(max20) || min20 <= 0 || max20 <= 0) {
      return;
    }

    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, { marketScope: 'any' });
    if (!cropKey) {
      unmappedTracker?.commodities?.add(`junagadh:${rawName}`);
      return;
    }

    rows.push({
      sourceId: 'junagadh',
      sourceKind: 'direct',
      crop_key: cropKey,
      variety_gu: extractVarietyGu(cropKey, rawName),
      yard_id: 'junagadh',
      yard_gu: 'જૂનાગઢ APMC',
      district_gu: 'જૂનાગઢ',
      min_20kg: min20,
      max_20kg: max20,
      date: rateDate,
    });
  });

  return { skipped: false, rows };
}
