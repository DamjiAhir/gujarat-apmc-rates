import * as cheerio from 'cheerio';
import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

export async function fetchUnjha({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  const indexRes = await fetch('https://apmcunjha.com/index.php/rates', {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA },
  });
  if (!indexRes.ok) throw new Error(`HTTP ${indexRes.status}`);
  const indexHtml = await indexRes.text();
  const $idx = cheerio.load(indexHtml);

  let latestHref = '';
  let latestLabel = '';
  $idx('table a[href]').each((_, a) => {
    if (latestHref) return;
    const href = $idx(a).attr('href') || '';
    const text = $idx(a).text().trim();
    if (/202\d/.test(text) && href.includes('/index.php/')) {
      latestHref = href;
      latestLabel = text;
    }
  });

  if (!latestHref) {
    throw new Error('Unjha latest daily rate link not found');
  }

  const fullUrl = latestHref.startsWith('http')
    ? latestHref
    : `https://apmcunjha.com${latestHref.startsWith('/') ? '' : '/'}${latestHref}`;

  const artRes = await fetch(fullUrl, {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA },
  });
  if (!artRes.ok) throw new Error(`HTTP ${artRes.status}`);
  const artHtml = await artRes.text();
  const $ = cheerio.load(artHtml);

  const pageText = $('body').text().replace(/\s+/g, ' ');
  const dateMatch = pageText.match(/Last update Date\s*:\s*([0-9]{1,2}\s+[A-Za-z]+,?\s+[0-9]{4})/i);
  const rateDate = normalizeDateDDMMYYYY(dateMatch?.[1] || latestLabel, todayStr);

  const rows = [];
  $('table tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();
    if (cells.length < 4) return;
    if (!/^\d+$/.test(cells[0])) return;

    const rawName = cells[1];
    const min20 = parseRupeeNumber(cells[2]);
    const max20 = parseRupeeNumber(cells[3]);
    if (!rawName || !Number.isFinite(min20) || !Number.isFinite(max20)) return;
    if (min20 <= 0 || max20 <= 0) return;

    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, { marketScope: 'grain' });
    if (!cropKey) {
      unmappedTracker?.commodities?.add(`unjha:${rawName}`);
      return;
    }

    rows.push({
      sourceId: 'unjha',
      sourceKind: 'direct',
      crop_key: cropKey,
      variety_gu: extractVarietyGu(cropKey, rawName),
      yard_id: 'unjha',
      yard_gu: 'ઊંઝા APMC',
      district_gu: 'મહેસાણા',
      min_20kg: min20,
      max_20kg: max20,
      date: rateDate,
    });
  });

  return { skipped: false, rows };
}
