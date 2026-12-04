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
  { match: 'lX\\UNF6F', key: 'peanut_kernels' }, // શિંગદાણા ફાડા
  { match: 'lX\\U', key: 'groundnut' }, // શિંગ મઠડી / શિંગ મોટી
  { match: 'XL\\U', key: 'groundnut' }, // ગિરનાર શિંગ
  { match: 'T, SF/F', key: 'black_sesame' }, // તલ કાળા
  { match: 'T, ;O[N', key: 'sesame' }, // તલ સફેદ
  { match: 'H]JFZ', key: 'jowar' }, // જુવાર
  { match: '3p', key: 'wheat' }, // ઘઉં ટુકડા / ઘઉં લોકવન
  { match: 'DU', key: 'moong' }, // મગ
  { match: 'V0N', key: 'urad' }, // અડદ
  { match: 'R6F', key: 'chana' }, // ચણા / ચણા દેશી / સફેદ ચણા
  { match: 'J8F6F', key: 'dry_peas' }, // વટાણા
  { match: 'T]J[Z', key: 'tuver' }, // તુવેર
  { match: 'S5F;', key: 'cotton' }, // કપાસ
  { match: 'V[Z\\0F', key: 'castor' }, // એરંડા
  { match: 'WF6', key: 'coriander' }, // ધાણા / ધાણી
  { match: 'D[YL', key: 'fenugreek' }, // મેથી
  { match: ';MIFALG', key: 'soybean' }, // સોયાબીન
  { match: 'AFHZL', key: 'bajra' }, // બાજરી
  { match: '0]\\U/L', key: 'onion' }, // ડુંગળી
  { match: ',;6', key: 'dry_garlic' }, // લસણ
  { match: 'ZFI0M', key: 'mustard' }, // રાયડો
  { match: 'U]JFZ', key: 'guar' }, // ગુવાર
];

export function decodeKanonNumber(raw) {
  let out = '';
  for (const ch of String(raw ?? '').trim()) {
    if (KANON_DIGITS[ch] !== undefined) out += KANON_DIGITS[ch];
    else if (ch >= '0' && ch <= '9') out += ch;
  }
  return out ? Number(out) : NaN;
}

export function resolveKanonCommodity(rawName) {
  const text = String(rawName ?? '').trim();
  if (!text) return null;
  for (const rule of KANON_COMMODITY_RULES) {
    if (text.includes(rule.match)) return rule.key;
  }
  // Kanon "જીરૂ" uses Windows-1252 high byte (0x9C / 0x99 + ~)
  if (text.includes('~') && text.length <= 5) return 'jeera';
  return null;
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

    const cropKey = resolveKanonCommodity(cells[1]);
    if (!cropKey) return;

    const min20 = decodeKanonNumber(cells[2]);
    const max20 = decodeKanonNumber(cells[3]);
    if (!Number.isFinite(min20) || !Number.isFinite(max20)) return;

    rows.push({
      sourceId: 'amreli',
      sourceKind: 'direct',
      crop_key: cropKey,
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
