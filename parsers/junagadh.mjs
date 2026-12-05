import * as cheerio from 'cheerio';
import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

const JUNAGADH_TABS = [
  { jansiType: 1, marketScope: 'grain' },
  { jansiType: 2, marketScope: 'veg' },
  { jansiType: 3, marketScope: 'fruit' },
];

async function fetchActiveJunagadhDate(todayStr) {
  try {
    const res = await fetch('https://apmcjunagadh.org/daily-rates', {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': UA },
    });
    if (!res.ok) return todayStr;
    const html = await res.text();
    const $ = cheerio.load(html);
    const valDate =
      $('.date_value').first().attr('value') ||
      $('input[name*="date"]').first().attr('value') ||
      '';
    if (valDate) return normalizeDateDDMMYYYY(valDate, todayStr);
    const match = html.match(/\b\d{1,2}[-/]\d{1,2}[-/]202\d\b/);
    return normalizeDateDDMMYYYY(match?.[0], todayStr);
  } catch {
    return todayStr;
  }
}

async function fetchJunagadhTab(tab, rateDate, cropAliases, cropCatalog, unmappedTracker) {
  const url = `https://apmcjunagadh.org/daily-rates-ajax-list?date=&jansi_type=${tab.jansiType}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const fragment = await res.text();
  // AJAX returns bare <tr>...</tr> fragments; wrap in <table> so cheerio parses cleanly
  const $ = cheerio.load(`<table><tbody>${fragment}</tbody></table>`);
  const rows = [];

  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();
    // Columns: [ક્રમ, જણસી, નીચો ભાવ, ઉંચો ભાવ, સામાન્ય ભાવ]
    if (cells.length < 4) return;

    const rawName = cells[1];
    const min20 = parseRupeeNumber(cells[2]);
    const max20 = parseRupeeNumber(cells[3]);
    if (!rawName || !Number.isFinite(min20) || !Number.isFinite(max20) || min20 <= 0 || max20 <= 0) {
      return;
    }

    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, {
      marketScope: tab.marketScope,
    });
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

  return rows;
}

export async function fetchJunagadh({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  const rateDate = await fetchActiveJunagadhDate(todayStr);

  const settled = await Promise.allSettled(
    JUNAGADH_TABS.map((tab) =>
      fetchJunagadhTab(tab, rateDate, cropAliases, cropCatalog, unmappedTracker)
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
