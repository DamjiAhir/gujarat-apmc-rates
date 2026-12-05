import http from 'node:http';
import https from 'node:https';

import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  quintalTo20Kg,
  resolveCropKey,
  resolveDistrictGu,
  resolveYard,
} from '../lib/normalize.mjs';

const RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
const DEFAULT_BASE_URL = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
const PAGE_SIZE = 500;
const MAX_PAGES = 6;
const REQUEST_TIMEOUT_MS = 25000;
const MAX_ATTEMPTS = 3;

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'en-IN,en;q=0.9',
  Connection: 'close',
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches JSON using Node's native HTTP/1.1 client with IPv4 (`family: 4`) and explicit
 * socket timeout. Avoids undici's 10s default connectTimeout and IPv6 blackholing against
 * NIC India (`api.data.gov.in`) from cloud runners.
 */
function getJsonHttp1(urlStr, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const transport = parsed.protocol === 'http:' ? http : https;
    const req = transport.request(
      parsed,
      {
        method: 'GET',
        family: 4,
        headers: DEFAULT_HEADERS,
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (status < 200 || status >= 300) {
            const err = new Error(`HTTP ${status}: ${body.slice(0, 120).replace(/\s+/g, ' ')}`);
            err.status = status;
            reject(err);
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (parseErr) {
            reject(new Error(`Invalid JSON (${parseErr.message})`));
          }
        });
      }
    );

    req.on('timeout', () => {
      const err = new Error(`Timeout after ${timeoutMs}ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.end();
  });
}

async function fetchPageWithRetry(urlStr) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await getJsonHttp1(urlStr, REQUEST_TIMEOUT_MS);
    } catch (err) {
      lastErr = err;
      // Do not retry 401/403/404 client errors
      if (err?.status && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (attempt < MAX_ATTEMPTS) {
        await sleep(1500 * attempt);
      }
    }
  }
  throw lastErr;
}

export async function fetchAgmarknet({
  apiKey = process.env.DATA_GOV_API_KEY,
  baseUrl = process.env.AGMARKNET_BASE_URL || DEFAULT_BASE_URL,
  todayStr,
  cropAliases,
  cropCatalog,
  districtsGu,
  yardsGu,
  unmappedTracker,
}) {
  const cleanKey = String(apiKey ?? '').trim();
  if (!cleanKey) {
    return { skipped: true, reason: 'DATA_GOV_API_KEY not configured', rows: [] };
  }

  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_SIZE;
    const sep = cleanBase.includes('?') ? '&' : '?';
    const url =
      `${cleanBase}${sep}api-key=${encodeURIComponent(cleanKey)}` +
      `&format=json&limit=${PAGE_SIZE}&offset=${offset}&filters%5Bstate%5D=Gujarat`;

    const json = await fetchPageWithRetry(url);
    const records = Array.isArray(json?.records) ? json.records : [];
    for (const r of records) {
      const cropKey = resolveCropKey(r.commodity, cropAliases, cropCatalog, {
        marketScope: 'any',
        rawVariety: r.variety,
      });
      if (!cropKey) {
        if (r.commodity) unmappedTracker?.commodities?.add(String(r.commodity));
        continue;
      }
      const min20 = quintalTo20Kg(r.min_price);
      const max20 = quintalTo20Kg(r.max_price);
      const { yard_id, yard_gu } = resolveYard(r.market, yardsGu, unmappedTracker);
      const district_gu = resolveDistrictGu(r.district, districtsGu, unmappedTracker);
      const date = normalizeDateDDMMYYYY(r.arrival_date, todayStr);
      const variety_gu = extractVarietyGu(cropKey, r.commodity, r.variety);

      rows.push({
        sourceId: 'agmarknet',
        sourceKind: 'agmarknet',
        crop_key: cropKey,
        variety_gu,
        yard_id,
        yard_gu,
        district_gu,
        min_20kg: min20,
        max_20kg: max20,
        date,
      });
    }

    if (records.length < PAGE_SIZE) break;
  }

  return { skipped: false, rows };
}
