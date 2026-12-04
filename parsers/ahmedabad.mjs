import {
  extractVarietyGu,
  normalizeDateDDMMYYYY,
  quintalTo20Kg,
  resolveCropKey,
} from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

export async function fetchAhmedabad({ todayStr, cropAliases, cropCatalog, unmappedTracker }) {
  // Read homepage inputDate default (guaranteed latest trading day on Ahmedabad APMC)
  let queryDate = todayStr;
  try {
    const pageRes = await fetch('https://apmcahmedabad.com/', {
      signal: AbortSignal.timeout(10000),
      headers: { 'User-Agent': UA },
    });
    if (pageRes.ok) {
      const html = await pageRes.text();
      const match = html.match(/id=["']inputDate["'][^>]*value=["']([^"']+)["']/i);
      if (match?.[1]) queryDate = match[1].trim();
    }
  } catch {
    // proceed with todayStr
  }

  const res = await fetch('https://apmcahmedabad.com/fetchCommodityData.php', {
    method: 'POST',
    signal: AbortSignal.timeout(12000),
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: `inputDate=${encodeURIComponent(queryDate)}&onLoad=1`,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const json = await res.json();
  const items = Array.isArray(json?.CommodityData) ? json.CommodityData : [];
  const rows = [];

  for (const item of items) {
    const rawName = String(item.CommodityName || '').trim();
    if (!rawName || /^commodity name$/i.test(rawName)) continue;

    const min20 = quintalTo20Kg(item.MinRate);
    const max20 = quintalTo20Kg(item.MaxRate);
    if (min20 <= 0 || max20 <= 0) continue;

    // apmcahmedabad.com publishes Ahmedabad Sardar Patel Vegetable & Fruit Market rates
    const cropKey = resolveCropKey(rawName, cropAliases, cropCatalog, { marketScope: 'veg' });
    if (!cropKey) {
      unmappedTracker?.commodities?.add(`ahmedabad:${rawName}`);
      continue;
    }

    const rateDate = normalizeDateDDMMYYYY(item.RateDate || queryDate, todayStr);
    rows.push({
      sourceId: 'ahmedabad',
      sourceKind: 'direct',
      crop_key: cropKey,
      variety_gu: extractVarietyGu(cropKey, rawName),
      yard_id: 'ahmedabad',
      yard_gu: 'અમદાવાદ APMC',
      district_gu: 'અમદાવાદ',
      min_20kg: min20,
      max_20kg: max20,
      date: rateDate,
    });
  }

  return { skipped: false, rows };
}
