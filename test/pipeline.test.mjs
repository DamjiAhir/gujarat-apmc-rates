import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  extractVarietyGu,
  isValidRate20Kg,
  mergeAndBuildPayload,
  normalizeDateDDMMYYYY,
  quintalTo20Kg,
  resolveCropKey,
  resolveDistrictGu,
  resolveYard,
  shouldSkipRecentSync,
} from '../lib/normalize.mjs';
import { decodeKanonNumber, resolveKanonCommodity } from '../parsers/amreli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const categoriesConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/categories.json'), 'utf8'));
const cropAliases = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/cropAliases.json'), 'utf8'));
const districtsGu = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/districtsGu.json'), 'utf8'));
const yardsGu = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/yardsGu.json'), 'utf8'));
const yardPriority = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/yardPriority.json'), 'utf8'));

test('converts quintal prices to 20 kg Mann and validates price bounds', () => {
  assert.equal(quintalTo20Kg('25000'), 5000);
  assert.equal(quintalTo20Kg('1500'), 300);
  assert.equal(quintalTo20Kg('0'), 0);

  assert.equal(isValidRate20Kg(4500, 5200), true);
  assert.equal(isValidRate20Kg(0, 500), false);
  assert.equal(isValidRate20Kg(5200, 4500), false);
  assert.equal(isValidRate20Kg(1000, 200000), false);
});

test('normalizes Gujarat districts including Agmarknet typos and yard names strictly to Gujarati', () => {
  const unmapped = { districts: new Set(), yards: new Set() };
  assert.equal(resolveDistrictGu('Banaskanth', districtsGu, unmapped), 'બનાસકાંઠા');
  assert.equal(resolveDistrictGu('Sabarkanth', districtsGu, unmapped), 'સાબરકાંઠા');
  assert.equal(resolveDistrictGu('Dohad', districtsGu, unmapped), 'દાહોદ');
  assert.equal(resolveDistrictGu('Kachchh', districtsGu, unmapped), 'કચ્છ');

  assert.deepEqual(resolveYard('Jamnagar', yardsGu, unmapped), {
    yard_id: 'jamnagar',
    yard_gu: 'જામનગર APMC',
  });
  assert.deepEqual(resolveYard('Rajkot(Gondal)', yardsGu, unmapped), {
    yard_id: 'gondal',
    yard_gu: 'ગોંડલ APMC',
  });
  assert.deepEqual(resolveYard('Ahmedabad(Chimanbhai Patal Market Vasana)', yardsGu, unmapped), {
    yard_id: 'ahmedabad',
    yard_gu: 'અમદાવાદ APMC',
  });
  assert.deepEqual(resolveYard('Tharad APMC', yardsGu, unmapped), {
    yard_id: 'tharad',
    yard_gu: 'થરાદ APMC',
  });
  assert.deepEqual(resolveYard('Navsari APMC', yardsGu, unmapped), {
    yard_id: 'navsari',
    yard_gu: 'નવસારી APMC',
  });
  assert.equal(unmapped.districts.size, 0);
  assert.equal(unmapped.yards.size, 0);
});

test('decodes Amreli Kanon legacy Gujarati digits and crop codes accurately', () => {
  assert.equal(decodeKanonNumber('!#__'), 1300);
  assert.equal(decodeKanonNumber('!5$_'), 1540);
  assert.equal(decodeKanonNumber('!)(5'), 1985);
  assert.equal(decodeKanonNumber('Z5__'), 2500);
  assert.equal(decodeKanonNumber('$!*_'), 4170);

  assert.equal(resolveKanonCommodity('S5F;'), 'cotton');
  assert.equal(resolveKanonCommodity('T, SF/F'), 'black_sesame');
  assert.equal(resolveKanonCommodity('3p ,MSJG'), 'wheat');
  assert.equal(resolveKanonCommodity('lX\\UNF6F OF0F'), 'peanut_kernels');
});

test('resolves English and Gujarati commodity aliases cleanly', () => {
  assert.equal(resolveCropKey('Cummin Seed(Jeera)', cropAliases, categoriesConfig.cropCatalog), 'jeera');
  assert.equal(resolveCropKey('કપાસ બી.ટી.', cropAliases, categoriesConfig.cropCatalog), 'cotton');
  assert.equal(resolveCropKey('મગફળી જીણી', cropAliases, categoriesConfig.cropCatalog), 'groundnut');
  assert.equal(resolveCropKey('POTATO PANJAB', cropAliases, categoriesConfig.cropCatalog), 'potato');
  assert.equal(resolveCropKey('ગવાર શીંગ', cropAliases, categoriesConfig.cropCatalog), 'cluster_beans');
});

test('normalizes mixed date formats to DD/MM/YYYY', () => {
  assert.equal(normalizeDateDDMMYYYY('2026-12-04', '01/01/2026'), '04/12/2026');
  assert.equal(normalizeDateDDMMYYYY('04 December, 2026', '01/01/2026'), '04/12/2026');
  assert.equal(normalizeDateDDMMYYYY('Friday-04-Dec-2026', '01/01/2026'), '04/12/2026');
});

test('enforces silent big-yard ranking, direct-over-agmarknet tiebreak, >10d pruning, and strict latest_date is_top', () => {
  const now = new Date('2026-12-04T12:00:00Z');
  const existingPayload = {
    schema_version: 1,
    crops: {
      jeera: {
        markets: [
          // 6 days old with HUGE price: MUST NOT steal is_top from today's 04/12/2026 peak!
          {
            yard_id: 'sami',
            yard_gu: 'સામી APMC',
            district_gu: 'પાટણ',
            min_20kg: 4800,
            max_20kg: 9999,
            date: '28/11/2026',
          },
          // 12 days old: MUST be pruned (> 10 days)
          {
            yard_id: 'harij',
            yard_gu: 'હારીજ APMC',
            district_gu: 'પાટણ',
            min_20kg: 4100,
            max_20kg: 4900,
            date: '20/11/2026',
          },
        ],
      },
    },
  };

  const incomingRecords = [
    // Agmarknet says Rajkot is 4000-4800 on 04/12/2026
    {
      sourceId: 'agmarknet',
      sourceKind: 'agmarknet',
      crop_key: 'jeera',
      yard_id: 'rajkot',
      yard_gu: 'રાજકોટ APMC',
      district_gu: 'રાજકોટ',
      min_20kg: 4000,
      max_20kg: 4800,
      date: '04/12/2026',
    },
    // Direct Rajkot website says 4501-5061 on same date -> MUST beat Agmarknet!
    {
      sourceId: 'rajkotGrain',
      sourceKind: 'direct',
      crop_key: 'jeera',
      yard_id: 'rajkot',
      yard_gu: 'રાજકોટ APMC',
      district_gu: 'રાજકોટ',
      min_20kg: 4501,
      max_20kg: 5061,
      date: '04/12/2026',
    },
    // Unjha (priority index 3)
    {
      sourceId: 'unjha',
      sourceKind: 'direct',
      crop_key: 'jeera',
      yard_id: 'unjha',
      yard_gu: 'ઊંઝા APMC',
      district_gu: 'મહેસાણા',
      min_20kg: 4500,
      max_20kg: 5200,
      date: '04/12/2026',
    },
    // Non-priority yard Tharad beats everyone on 04/12/2026 -> stays below priority yards, gets is_top=true!
    {
      sourceId: 'agmarknet',
      sourceKind: 'agmarknet',
      crop_key: 'jeera',
      yard_id: 'tharad',
      yard_gu: 'થરાદ APMC',
      district_gu: 'બનાસકાંઠા',
      min_20kg: 3502,
      max_20kg: 5460,
      date: '04/12/2026',
    },
  ];

  const out = mergeAndBuildPayload({
    existingPayload,
    incomingRecords,
    categoriesConfig,
    yardPriority,
    now,
  });

  const jeera = out.crops.jeera;
  assert.equal(jeera.latest_date, '04/12/2026');
  // harij (>10 days) must be pruned -> 4 yards remain: rajkot, unjha, tharad, sami
  assert.deepEqual(
    jeera.markets.map((m) => m.yard_id),
    ['rajkot', 'unjha', 'tharad', 'sami']
  );

  // Direct Rajkot rate won over Agmarknet on date tie
  assert.equal(jeera.markets[0].min_20kg, 4501);
  assert.equal(jeera.markets[0].max_20kg, 5061);

  // Strict latest_date is_top: Tharad (04/12/2026 max 5460) gets is_top=true, NOT stale Sami (28/11/2026 max 9999)!
  assert.equal(jeera.markets.find((m) => m.yard_id === 'tharad')?.is_top, true);
  assert.equal(jeera.markets.find((m) => m.yard_id === 'sami')?.is_top, false);
  assert.equal(jeera.markets.filter((m) => m.is_top).length, 1);
});

test('prevents cross-crop price collisions (tuversing, veg tuver, bunch/pura items, dry vs green chilli, raw fruits)', () => {
  const cat = categoriesConfig.cropCatalog;

  // Tuver dry grain vs Tuversing / Veg Tuver pods
  assert.equal(resolveCropKey('તુવેર', cropAliases, cat, { marketScope: 'grain' }), 'tuver');
  assert.equal(resolveCropKey('તુવેરસીંગ', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('તુવેરસીંગ', cropAliases, cat, { marketScope: 'any' }), null);
  assert.equal(resolveCropKey('તુવેર', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('TUVER', cropAliases, cat, { marketScope: 'veg' }), null);

  // Dry Red Chilli (Grain) vs Green Chilli (Veg)
  assert.equal(resolveCropKey('મરચા', cropAliases, cat, { marketScope: 'grain' }), 'dry_chilli');
  assert.equal(resolveCropKey('મરચા સુકા', cropAliases, cat, { marketScope: 'grain' }), 'dry_chilli');
  assert.equal(resolveCropKey('મરચા', cropAliases, cat, { marketScope: 'veg' }), 'green_chilli');
  assert.equal(resolveCropKey('મરચા લીલા', cropAliases, cat, { marketScope: 'veg' }), 'green_chilli');

  // Gondal per-bunch "પુરા" items (₹1-₹20) must be skipped
  assert.equal(resolveCropKey('મેથી પુરા', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('લસણ પુરા', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('ડુંગળી પુરા', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('સરગવો પુરા', cropAliases, cat, { marketScope: 'veg' }), null);

  // Veg market Methi, Chana, Green Onion, Raw Fruits must NEVER pollute dry/ripe crops;
  // Green Garlic, Fresh Turmeric & Radish map strictly to their own dedicated keys (never per-bunch "પુરા")
  assert.equal(resolveCropKey('મેથી', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('મેથી', cropAliases, cat, { marketScope: 'grain' }), 'fenugreek');
  assert.equal(resolveCropKey('ચણા લીલા', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('હળદર લીલી', cropAliases, cat, { marketScope: 'veg' }), 'green_turmeric');
  assert.equal(resolveCropKey('લસણ લીલું', cropAliases, cat, { marketScope: 'veg' }), 'green_garlic');
  assert.equal(resolveCropKey('LASAN LILU', cropAliases, cat, { marketScope: 'veg' }), 'green_garlic');
  assert.equal(resolveCropKey('LASAN SUKU', cropAliases, cat, { marketScope: 'veg' }), 'dry_garlic');
  assert.equal(resolveCropKey('મુળા', cropAliases, cat, { marketScope: 'veg' }), 'radish');
  assert.equal(resolveCropKey('MULA', cropAliases, cat, { marketScope: 'veg' }), 'radish');
  assert.equal(resolveCropKey('મૂળા પુરા', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('ડુંગળી લીલી', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('કાચા કેળા', cropAliases, cat, { marketScope: 'veg' }), null);
  assert.equal(resolveCropKey('પપૈયા કાચા', cropAliases, cat, { marketScope: 'any' }), null);
  assert.equal(resolveCropKey('ગુવાર', cropAliases, cat, { marketScope: 'veg' }), 'cluster_beans');
  assert.equal(resolveCropKey('ગુવારનું બી', cropAliases, cat, { marketScope: 'grain' }), 'guar');
});

test('keeps distinct varieties separate (Juvar Safed/Lal/Pili, Wheat Lokvan/Tukda) without mixing min/max', () => {
  assert.equal(extractVarietyGu('jowar', 'જુવાર સફેદ'), 'સફેદ');
  assert.equal(extractVarietyGu('jowar', 'જુવાર લાલ'), 'લાલ');
  assert.equal(extractVarietyGu('jowar', 'જુવાર પીળી'), 'પીળી');
  assert.equal(extractVarietyGu('wheat', 'ઘઉં લોકવન'), 'લોકવન');
  assert.equal(extractVarietyGu('wheat', 'ઘઉં ટુકડા'), 'ટુકડા');
  assert.equal(extractVarietyGu('chana', 'સફેદ ચણા'), 'સફેદ (કાબુલી)');

  const now = new Date('2026-12-04T14:00:00Z');
  const out = mergeAndBuildPayload({
    existingPayload: null,
    incomingRecords: [
      {
        sourceId: 'rajkotGrain',
        sourceKind: 'direct',
        crop_key: 'jowar',
        variety_gu: 'સફેદ',
        yard_id: 'rajkot',
        yard_gu: 'રાજકોટ APMC',
        district_gu: 'રાજકોટ',
        min_20kg: 1075,
        max_20kg: 1506,
        date: '04/12/2026',
      },
      {
        sourceId: 'rajkotGrain',
        sourceKind: 'direct',
        crop_key: 'jowar',
        variety_gu: 'લાલ',
        yard_id: 'rajkot',
        yard_gu: 'રાજકોટ APMC',
        district_gu: 'રાજકોટ',
        min_20kg: 1105,
        max_20kg: 1300,
        date: '04/12/2026',
      },
      {
        sourceId: 'rajkotGrain',
        sourceKind: 'direct',
        crop_key: 'jowar',
        variety_gu: 'પીળી',
        yard_id: 'rajkot',
        yard_gu: 'રાજકોટ APMC',
        district_gu: 'રાજકોટ',
        min_20kg: 461,
        max_20kg: 525,
        date: '04/12/2026',
      },
    ],
    categoriesConfig,
    yardPriority,
    now,
  });

  const jowarMarkets = out.crops.jowar.markets;
  assert.equal(jowarMarkets.length, 3);
  assert.deepEqual(
    jowarMarkets.map((m) => [m.variety_gu, m.min_20kg, m.max_20kg, m.is_top]),
    [
      ['સફેદ', 1075, 1506, true],
      ['લાલ', 1105, 1300, false],
      ['પીળી', 461, 525, false],
    ]
  );
});

test('maps live Agmarknet spellings, prefix APMC yards, Black Sesame variety, and stale-site fallback cleanly', () => {
  const cat = categoriesConfig.cropCatalog;

  // Live Agmarknet exact spellings (must NEVER route Red/Black/Green Gram into chana!)
  assert.equal(resolveCropKey('Red gram/Arhar/Tur(whole)', cropAliases, cat), 'tuver');
  assert.equal(extractVarietyGu('tuver', 'Red gram/Arhar/Tur(whole)', 'Other'), '');
  assert.equal(resolveCropKey('Green Gram(Moong)(Whole)', cropAliases, cat), 'moong');
  assert.equal(resolveCropKey('Black Gram(Urd Beans)(Whole)', cropAliases, cat), 'urad');
  assert.equal(resolveCropKey('Black Gram Dal(Urd Dal)', cropAliases, cat), null);
  assert.equal(resolveCropKey('Bengal Gram(Gram)(Whole)', cropAliases, cat), 'chana');
  assert.equal(resolveCropKey('Corriander seed', cropAliases, cat), 'coriander');
  assert.equal(resolveCropKey('Soanf', cropAliases, cat), 'fennel');
  assert.equal(resolveCropKey('Cowpea(Lobia/Karamani)', cropAliases, cat), 'choli');
  assert.equal(resolveCropKey('Cowpea(Veg)', cropAliases, cat), null);
  assert.equal(resolveCropKey('Ground Nut Seed', cropAliases, cat), 'peanut_kernels');
  assert.equal(resolveCropKey('Chikoos(Sapota)', cropAliases, cat), 'chikoo');
  assert.equal(resolveCropKey('Asalia', cropAliases, cat), 'asaliyo');
  assert.equal(resolveCropKey('Rajgir', cropAliases, cat), 'rajgaro');
  assert.equal(resolveCropKey('Seetapal', cropAliases, cat), 'custard_apple');
  assert.equal(
    resolveCropKey('Sesamum(Sesame,Gingelly,Til)', cropAliases, cat, { rawVariety: 'Black' }),
    'black_sesame'
  );
  assert.equal(
    resolveCropKey('Sesamum(Sesame,Gingelly,Til)', cropAliases, cat, { rawVariety: 'White' }),
    'sesame'
  );

  // Prefix APMC yards & Agmarknet typos -> 100% strict Gujarati
  const unmapped = { districts: new Set(), yards: new Set() };
  assert.equal(resolveDistrictGu('Chhota Udaipur', districtsGu, unmapped), 'છોટા ઉદેપુર');
  assert.deepEqual(resolveYard('APMC HALVAD', yardsGu, unmapped), { yard_id: 'halvad', yard_gu: 'હળવદ APMC' });
  assert.deepEqual(resolveYard('APMC ANAND', yardsGu, unmapped), { yard_id: 'anand', yard_gu: 'આણંદ APMC' });
  assert.deepEqual(resolveYard('APMC Bagasara', yardsGu, unmapped), { yard_id: 'bagasara', yard_gu: 'બગસરા APMC' });
  assert.deepEqual(resolveYard('Manavdar APMC', yardsGu, unmapped), { yard_id: 'manavadar', yard_gu: 'માણાવદર APMC' });
  assert.deepEqual(resolveYard('Taleja APMC', yardsGu, unmapped), { yard_id: 'talaja', yard_gu: 'તળાજા APMC' });
  assert.deepEqual(resolveYard('Nadiyad(Piplag) APMC', yardsGu, unmapped), { yard_id: 'nadiad', yard_gu: 'નડિયાદ APMC' });
  assert.equal(unmapped.districts.size, 0);
  assert.equal(unmapped.yards.size, 0);

  // Stale Direct APMC site falls back to fresher Agmarknet; fresh Direct APMC deduplicates Agmarknet
  const now = new Date('2026-12-04T14:00:00Z');
  const out = mergeAndBuildPayload({
    existingPayload: null,
    incomingRecords: [
      // Rajkot Direct (04/12) vs Rajkot Agmarknet (04/12 with different variety "શરબતી") -> Direct wins ONLY!
      { sourceId: 'rajkotGrain', sourceKind: 'direct', crop_key: 'wheat', variety_gu: 'ટુકડા', yard_id: 'rajkot', yard_gu: 'રાજકોટ APMC', district_gu: 'રાજકોટ', min_20kg: 550, max_20kg: 717, date: '04/12/2026' },
      { sourceId: 'rajkotGrain', sourceKind: 'direct', crop_key: 'wheat', variety_gu: 'લોકવન', yard_id: 'rajkot', yard_gu: 'રાજકોટ APMC', district_gu: 'રાજકોટ', min_20kg: 558, max_20kg: 641, date: '04/12/2026' },
      { sourceId: 'agmarknet', sourceKind: 'agmarknet', crop_key: 'wheat', variety_gu: 'શરબતી', yard_id: 'rajkot', yard_gu: 'રાજકોટ APMC', district_gu: 'રાજકોટ', min_20kg: 550, max_20kg: 717, date: '04/12/2026' },
      // Junagadh Direct STALE (01/12) vs Junagadh Agmarknet FRESH (04/12) -> Agmarknet wins cleanly!
      { sourceId: 'junagadh', sourceKind: 'direct', crop_key: 'wheat', variety_gu: 'લોકવન', yard_id: 'junagadh', yard_gu: 'જૂનાગઢ APMC', district_gu: 'જૂનાગઢ', min_20kg: 450, max_20kg: 550, date: '01/12/2026' },
      { sourceId: 'agmarknet', sourceKind: 'agmarknet', crop_key: 'wheat', variety_gu: 'લોકવન', yard_id: 'junagadh', yard_gu: 'જૂનાગઢ APMC', district_gu: 'જૂનાગઢ', min_20kg: 480, max_20kg: 609, date: '04/12/2026' },
    ],
    categoriesConfig,
    yardPriority,
    now,
  });

  const rajkotWheat = out.crops.wheat.markets.filter((m) => m.yard_id === 'rajkot');
  assert.equal(rajkotWheat.length, 2); // No duplicate શરબતી from Agmarknet!
  const junagadhWheat = out.crops.wheat.markets.filter((m) => m.yard_id === 'junagadh');
  assert.equal(junagadhWheat.length, 1);
  assert.equal(junagadhWheat[0].date, '04/12/2026');
  assert.equal(junagadhWheat[0].max_20kg, 609);
});

test('shouldSkipRecentSync skips healthy runs within cooldown and allows stale or failed runs', () => {
  const now = new Date('2026-12-25T06:00:00Z');
  const healthyRecent = {
    last_run_iso: '2026-12-25T05:35:00Z',
    sources: { agmarknet: { status: 'ok', rows: 500 } },
  };
  const healthyOld = {
    last_run_iso: '2026-12-25T04:50:00Z',
    sources: { agmarknet: { status: 'ok', rows: 500 } },
  };
  const allFailedRecent = {
    last_run_iso: '2026-12-25T05:45:00Z',
    sources: { agmarknet: { status: 'error', rows: 0 } },
  };

  assert.equal(shouldSkipRecentSync(healthyRecent, now, 45).skip, true);
  assert.equal(shouldSkipRecentSync(healthyOld, now, 45).skip, false);
  assert.equal(shouldSkipRecentSync(allFailedRecent, now, 45).skip, false);
  assert.equal(shouldSkipRecentSync(healthyRecent, now, 0).skip, false);
});
