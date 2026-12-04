import {
  normalizeDateDDMMYYYY,
  quintalTo20Kg,
  resolveCropKey,
  resolveDistrictGu,
  resolveYard,
} from '../lib/normalize.mjs';

const RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
const BASE_URL = `https://api.data.gov.in/resource/${RESOURCE_ID}`;
const PAGE_SIZE = 500;
const MAX_PAGES = 6;

export async function fetchAgmarknet({
  apiKey = process.env.DATA_GOV_API_KEY,
  todayStr,
  cropAliases,
  cropCatalog,
  districtsGu,
  yardsGu,
  unmappedTracker,
}) {
  if (!apiKey) {
    return { skipped: true, reason: 'DATA_GOV_API_KEY not configured', rows: [] };
  }

  const rows = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_SIZE;
    const url =
      `${BASE_URL}?api-key=${encodeURIComponent(apiKey)}` +
      `&format=json&limit=${PAGE_SIZE}&offset=${offset}&filters%5Bstate%5D=Gujarat`;

    const res = await fetch(url, {
      signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const json = await res.json();
    const records = Array.isArray(json?.records) ? json.records : [];
    for (const r of records) {
      const cropKey = resolveCropKey(r.commodity, cropAliases, cropCatalog);
      if (!cropKey) {
        if (r.commodity) unmappedTracker?.commodities?.add(String(r.commodity));
        continue;
      }
      const min20 = quintalTo20Kg(r.min_price);
      const max20 = quintalTo20Kg(r.max_price);
      const { yard_id, yard_gu } = resolveYard(r.market, yardsGu, unmappedTracker);
      const district_gu = resolveDistrictGu(r.district, districtsGu, unmappedTracker);
      const date = normalizeDateDDMMYYYY(r.arrival_date, todayStr);

      rows.push({
        sourceId: 'agmarknet',
        sourceKind: 'agmarknet',
        crop_key: cropKey,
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
