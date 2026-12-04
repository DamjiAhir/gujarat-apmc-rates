import * as cheerio from 'cheerio';
import { normalizeDateDDMMYYYY } from '../lib/normalize.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36';

/**
 * Amreli's embedded `amrdata.in/bhav/mbhav.html` table uses the legacy Gujarati "Kanon" font:
 * Digits: ! -> 1, Z -> 2, # -> 3, $ -> 4, 5 -> 5, & -> 6, * -> 7, ( -> 8, ) -> 9, _ -> 0
 */
const KANON_DIGITS = {
  '!': '1',
  Z: '2',
  '#': '3',
  $: '4',
  '5': '5',
  '&': '6',
  '*': '7',
  '(': '8',
  ')': '9',
  _: '0',
};

const KANON_COMMODITY_RULES = [
  { match: 'lX\\UNF6F OF0F', key: 'peanut_kernels', varietyGu: 'ફાડા' }, // શિંગદાણા ફાડા
  { match: 'lX\\UNF6F', key: 'peanut_kernels', varietyGu: '' }, // શિંગદાણા
  { match: 'lX\\U D90L', key: 'groundnut', varietyGu: 'જીણી' }, // શિંગ મઠડી
  { match: 'lX\\U DM8L', key: 'groundnut', varietyGu: 'જાડી' }, // શિંગ મોટી
  { match: 'ULZGFZ XL\\U', key: 'groundnut', varietyGu: 'ગિરનાર' }, // ગિરનાર શિંગ
  { match: 'lX\\U', key: 'groundnut', varietyGu: '' },
  { match: 'XL\\U', key: 'groundnut', varietyGu: '' },
  { match: 'T, SF/F', key: 'black_sesame', varietyGu: '' }, // તલ કાળા
  { match: 'T, SFxDLZL', key: 'sesame', varietyGu: 'કાશ્મીરી' }, // તલ કાશ્મીરી
  { match: 'T, ;O[N', key: 'sesame', varietyGu: '' }, // તલ સફેદ
  { match: 'H]JFZ', key: 'jowar', varietyGu: '' }, // જુવાર
  { match: '3p 8]S0F', key: 'wheat', varietyGu: 'ટુકડા' }, // ઘઉં ટુકડા
  { match: '3p ,MSJG', key: 'wheat', varietyGu: 'લોકવન' }, // ઘઉં લોકવન
  { match: '3p', key: 'wheat', varietyGu: '' },
  { match: 'DU', key: 'moong', varietyGu: '' }, // મગ
  { match: 'V0N', key: 'urad', varietyGu: '' }, // અડદ
  { match: ';O[N R6F', key: 'chana', varietyGu: 'સફેદ (કાબુલી)' }, // સફેદ ચણા
  { match: 'R6F N[XL', key: 'chana', varietyGu: 'દેશી' }, // ચણા દેશી
  { match: 'R6F', key: 'chana', varietyGu: '' }, // ચણા
  { match: 'J8F6F', key: 'dry_peas', varietyGu: '' }, // વટાણા
  { match: 'T]J[Z', key: 'tuver', varietyGu: '' }, // તુવેર
  { match: 'S5F;', key: 'cotton', varietyGu: '' }, // કપાસ
  { match: 'V[Z\\0F', key: 'castor', varietyGu: '' }, // એરંડા
  { match: 'WF6L', key: 'coriander', varietyGu: 'ધાણી' }, // ધાણી
  { match: 'WF6', key: 'coriander', varietyGu: '' }, // ધાણા
  { match: 'D[YL', key: 'fenugreek', varietyGu: '' }, // મેથી
  { match: ';MIFALG', key: 'soybean', varietyGu: '' }, // સોયાબીન
  { match: 'AFHZL', key: 'bajra', varietyGu: '' }, // બાજરી
  { match: '0]\\U/L', key: 'onion', varietyGu: '' }, // ડુંગળી
  { match: ',;6', key: 'dry_garlic', varietyGu: '' }, // લસણ
  { match: 'ZFI0M', key: 'mustard', varietyGu: '' }, // રાયડો
  { match: 'U]JFZ', key: 'guar', varietyGu: '' }, // ગુવાર
];

export function decodeKanonNumber(raw) {
  let out = '';
  for (const ch of String(raw ?? '').trim()) {
    if (KANON_DIGITS[ch] !== undefined) out += KANON_DIGITS[ch];
    else if (ch >= '0' && ch <= '9') out += ch;
  }
  return out ? Number(out) : NaN;
}

export function resolveKanonEntry(rawName) {
  const text = String(rawName ?? '').trim();
  if (!text) return null;
  for (const rule of KANON_COMMODITY_RULES) {
    if (text.includes(rule.match)) {
      return { key: rule.key, varietyGu: rule.varietyGu || '' };
    }
  }
  // Kanon "જીરૂ" uses Windows-1252 high byte (0x9C / 0x99 + ~)
  if (text.includes('~') && text.length <= 5) return { key: 'jeera', varietyGu: '' };
  return null;
}

export function resolveKanonCommodity(rawName) {
  return resolveKanonEntry(rawName)?.key || null;
}

export async function fetchAmreli({ todayStr }) {
  const res = await fetch('http://amrdata.in/bhav/mbhav.html', {
    signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': UA },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const $ = cheerio.load(html);

  const heading = $('h2, h3').text();
  const dateMatch = heading.match(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/);
  const rateDate = normalizeDateDDMMYYYY(dateMatch?.[0], todayStr);

  const rows = [];
  $('table tr').each((idx, tr) => {
    if (idx === 0) return;
    const cells = $(tr)
      .find('td')
      .map((__, td) => $(td).text().replace(/\s+/g, ' ').trim())
      .get();
    if (cells.length < 4) return;

    const entry = resolveKanonEntry(cells[1]);
    if (!entry) return;

    const min20 = decodeKanonNumber(cells[2]);
    const max20 = decodeKanonNumber(cells[3]);
    if (!Number.isFinite(min20) || !Number.isFinite(max20)) return;

    rows.push({
      sourceId: 'amreli',
      sourceKind: 'direct',
      crop_key: entry.key,
      variety_gu: entry.varietyGu,
      yard_id: 'amreli',
      yard_gu: 'અમરેલી APMC',
      district_gu: 'અમરેલી',
      min_20kg: min20,
      max_20kg: max20,
      date: rateDate,
    });
  });

  return { skipped: false, rows };
}
