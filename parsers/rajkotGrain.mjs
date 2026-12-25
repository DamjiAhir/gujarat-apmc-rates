import * as cheerio from 'cheerio';
import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

async function fetchRajkotHtmlWithRetry(url, maxAttempts = 2) {
  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(15000),
        headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }
  throw lastErr;
}

export async function fetchRajkotErp({
  jansiType,
  sourceId,
  todayStr,
  cropAliases,
  cropCatalog,
  unmappedTracker,
}) {
  const url = `https://erp.apmcrajkot.com/daily-rates-ajax-list?date=&jansi_type=${jansiType}`;
  const html = await fetchRajkotHtmlWithRetry(url, 2);
  const $ = cheerio.load(html);
  const dateMatch = html.match(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/);
  const rateDate = normalizeDateDDMMYYYY(dateMatch?.[0], todayStr);

  const rows = [];
  $('.rate-block').each((_, el) => {
    const $block = $(el);
    const nameClone = $block.find('.name-block').clone();
    nameClone.find('span').remove();
    const rawName = nameClone.text().trim();

    const lowClone = $block.find('.low-text').clone();
    lowClone.find('span').remove();
    const min20 = parseRupeeNumber(lowClone.text());

    const highClone = $block.find('.high-text').clone();
    highClone.find('span').remove();
    const max20 = parseRupeeNumber(highClone.text());

    const marketScope = jansiType === 2 ? 'veg' : 'grain';
    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, { marketScope });
    if (!cropKey) {
      if (rawName) unmappedTracker?.commodities?.add(`rajkot:${rawName}`);
      return;
    }

    rows.push({
      sourceId,
      sourceKind: 'direct',
      crop_key: cropKey,
      variety_gu: extractVarietyGu(cropKey, rawName),
      yard_id: 'rajkot',
      yard_gu: 'રાજકોટ APMC',
      district_gu: 'રાજકોટ',
      min_20kg: min20,
      max_20kg: max20,
      date: rateDate,
    });
  });

  return { skipped: false, rows };
}

export async function fetchRajkotGrain(ctx) {
  return fetchRajkotErp({ ...ctx, jansiType: 1, sourceId: 'rajkotGrain' });
}
