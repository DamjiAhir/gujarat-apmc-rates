import https from 'node:https';
import * as cheerio from 'cheerio';
import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  parseRupeeNumber,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

function fetchHtmlWithTimeout(urlStr, timeoutMs = 20000, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const req = https.request(
      parsed,
      {
        method: 'GET',
        family: 4,
        timeout: timeoutMs,
        headers: {
          'User-Agent': UA,
          Accept: 'text/html,application/xhtml+xml,*/*',
          Connection: 'close',
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers?.location;
        if (status >= 300 && status < 400 && location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(location, parsed).toString();
          fetchHtmlWithTimeout(nextUrl, timeoutMs, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          if (status < 200 || status >= 300) {
            reject(new Error(`HTTP ${status}`));
            return;
          }
          resolve(Buffer.concat(chunks).toString('utf8'));
        });
      }
    );
    req.on('timeout', () => {
      const err = new Error(`Timeout after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', reject);
    req.end();
  });
}

async function fetchDeesaHtml() {
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return await fetchHtmlWithTimeout('https://www.apmcdeesa.com/', 20000);
    } catch (err) {
      lastErr = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
  throw lastErr;
}

export async function fetchDeesa({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  const html = await fetchDeesaHtml();
  const $ = cheerio.load(html);

  const rows = [];

  // apmcdeesa.com publishes 3 separate tables on its homepage:
  //  - Table 0 ("Deesa"): Deesa Main Grain Yard
  //  - Table 1 ("V.J.Patel"): Deesa Vegetable & Fruit Sub-Yard
  //  - Table 2 ("Bhildi"): Bhildi Sub-Yard APMC (Banaskantha)
  $('table').each((tableIdx, tableEl) => {
    const parentLabel = $(tableEl).parent().children().not('table').text().replace(/\s+/g, ' ').trim();
    const isBhildi = /bhildi/i.test(parentLabel) || tableIdx === 2;
    const isVegYard = /v\.?\s*j\.?\s*patel|veg/i.test(parentLabel) || tableIdx === 1;

    const yardId = isBhildi ? 'bhildi' : 'deesa';
    const yardGu = isBhildi ? 'ભીલડી APMC' : 'ડીસા APMC';
    const marketScope = isVegYard ? 'veg' : 'grain';
    let activeDate = todayStr;

    $(tableEl)
      .find('tr')
      .each((_, tr) => {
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

        const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, { marketScope });
        if (!cropKey) {
          unmappedTracker?.commodities?.add(`deesa:${rawName}`);
          return;
        }

        rows.push({
          sourceId: isBhildi ? 'deesa_bhildi' : 'deesa',
          sourceKind: 'direct',
          crop_key: cropKey,
          variety_gu: extractVarietyGu(cropKey, rawName),
          yard_id: yardId,
          yard_gu: yardGu,
          district_gu: 'બનાસકાંઠા',
          min_20kg: min20,
          max_20kg: max20,
          date: activeDate,
        });
      });
  });

  return { skipped: false, rows };
}
