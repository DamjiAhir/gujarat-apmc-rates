import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  classifyFetchError,
  formatFetchErrorMessage,
  formatIstTimestamp,
  mergeAndBuildPayload,
  shouldSkipRecentSync,
} from '../lib/normalize.mjs';
import { fetchAgmarknet } from '../parsers/agmarknet.mjs';
import { fetchAhmedabad } from '../parsers/ahmedabad.mjs';
import { fetchAmreli } from '../parsers/amreli.mjs';
import { fetchDeesa } from '../parsers/deesa.mjs';
import { fetchGondal } from '../parsers/gondal.mjs';
import { fetchJunagadh } from '../parsers/junagadh.mjs';
import { fetchRajkotGrain } from '../parsers/rajkotGrain.mjs';
import { fetchRajkotVeg } from '../parsers/rajkotVeg.mjs';
import { fetchUnjha } from '../parsers/unjha.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const RATES_PATH = path.join(DATA_DIR, 'gujarat-rates.json');
const HEALTH_PATH = path.join(DATA_DIR, 'health.json');

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

const SOURCES = [
  { id: 'agmarknet', fn: fetchAgmarknet },
  { id: 'rajkotGrain', fn: fetchRajkotGrain },
  { id: 'rajkotVeg', fn: fetchRajkotVeg },
  { id: 'gondal', fn: fetchGondal },
  { id: 'junagadh', fn: fetchJunagadh },
  { id: 'unjha', fn: fetchUnjha },
  { id: 'amreli', fn: fetchAmreli },
  { id: 'deesa', fn: fetchDeesa },
  { id: 'ahmedabad', fn: fetchAhmedabad },
];

async function main() {
  const now = new Date();
  const { dateStr: todayStr, iso: runIso, label: runLabel } = formatIstTimestamp(now);

  const categoriesConfig = readJsonSafe(path.join(ROOT, 'config/categories.json'));
  const cropAliases = readJsonSafe(path.join(ROOT, 'config/cropAliases.json'));
  const districtsGu = readJsonSafe(path.join(ROOT, 'config/districtsGu.json'));
  const yardsGu = readJsonSafe(path.join(ROOT, 'config/yardsGu.json'));
  const yardPriority = readJsonSafe(path.join(ROOT, 'config/yardPriority.json'), []);

  const freshRun = process.argv.includes('--fresh');
  const existingPayload = freshRun ? null : readJsonSafe(RATES_PATH, null);
  const existingHealth = readJsonSafe(HEALTH_PATH, { sources: {} });

  const skipIdx = process.argv.indexOf('--skip-if-recent-mins');
  const skipMins = skipIdx >= 0 ? Number(process.argv[skipIdx + 1]) : 0;
  if (!freshRun && Number.isFinite(skipMins) && skipMins > 0) {
    const check = shouldSkipRecentSync(existingHealth, now, skipMins);
    if (check.skip) {
      console.log(
        `[sync] Skipped: last healthy sync was ${check.ageMins} min ago (${existingHealth.last_run_label}) < ${skipMins} min cooldown.`
      );
      return;
    }
  }

  const unmappedTracker = {
    districts: new Set(),
    yards: new Set(),
    commodities: new Set(),
  };

  const ctx = {
    todayStr,
    cropAliases,
    cropCatalog: categoriesConfig.cropCatalog,
    districtsGu,
    yardsGu,
    unmappedTracker,
  };

  const settled = await Promise.allSettled(
    SOURCES.map(async (src) => {
      const started = Date.now();
      const result = await src.fn(ctx);
      return { id: src.id, ms: Date.now() - started, ...result };
    })
  );

  const incomingRecords = [];
  const nextSourcesHealth = {};

  for (let i = 0; i < SOURCES.length; i++) {
    const srcId = SOURCES[i].id;
    const prev = existingHealth?.sources?.[srcId] || { consecutive_failures: 0 };
    const outcome = settled[i];

    if (outcome.status === 'fulfilled') {
      const val = outcome.value;
      if (val.skipped) {
        nextSourcesHealth[srcId] = {
          status: 'skipped',
          reason: val.reason || 'skipped',
          rows: 0,
          ms: val.ms,
          consecutive_failures: 0,
          last_run_iso: runIso,
        };
      } else {
        incomingRecords.push(...val.rows);
        nextSourcesHealth[srcId] = {
          status: val.rows.length > 0 ? 'ok' : 'empty',
          rows: val.rows.length,
          ms: val.ms,
          consecutive_failures: 0,
          recovered_from_failures: prev.consecutive_failures >= 2 ? prev.consecutive_failures : 0,
          last_ok_iso: runIso,
          last_run_iso: runIso,
        };
      }
    } else {
      const err = outcome.reason;
      const errCode = classifyFetchError(err);
      nextSourcesHealth[srcId] = {
        status: 'error',
        error_code: errCode,
        error_message: formatFetchErrorMessage(err),
        rows: 0,
        consecutive_failures: (prev.consecutive_failures || 0) + 1,
        last_ok_iso: prev.last_ok_iso || null,
        last_run_iso: runIso,
      };
    }
  }

  const payload = mergeAndBuildPayload({
    existingPayload,
    incomingRecords,
    categoriesConfig,
    yardPriority,
    now,
  });

  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Strictly minified production JSON to keep CDN payload small & git diffs minimal
  const minified = JSON.stringify(payload);
  fs.writeFileSync(RATES_PATH, minified, 'utf8');

  const totalMarkets = Object.values(payload.crops).reduce(
    (sum, c) => sum + c.markets.length,
    0
  );
  const activeCrops = Object.values(payload.crops).filter((c) => c.markets.length > 0).length;

  const healthDoc = {
    last_run_iso: runIso,
    last_run_label: runLabel,
    agmarknet_enabled: Boolean(process.env.DATA_GOV_API_KEY),
    active_crops: activeCrops,
    total_crop_yard_rows: totalMarkets,
    payload_bytes: Buffer.byteLength(minified, 'utf8'),
    sources: nextSourcesHealth,
    unmapped: {
      districts: [...unmappedTracker.districts].sort().slice(0, 50),
      yards: [...unmappedTracker.yards].sort().slice(0, 80),
      commodities: [...unmappedTracker.commodities].sort().slice(0, 80),
    },
  };
  fs.writeFileSync(HEALTH_PATH, JSON.stringify(healthDoc, null, 2) + '\n', 'utf8');

  // Optional --seed-out <file> copy for bundling into Expo app
  const seedArgIdx = process.argv.indexOf('--seed-out');
  if (seedArgIdx >= 0 && process.argv[seedArgIdx + 1]) {
    const outPath = path.resolve(process.argv[seedArgIdx + 1]);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, minified, 'utf8');
    console.log(`Seed snapshot written to ${outPath}`);
  }

  console.log(
    `[sync] Done at ${runLabel} | active_crops=${activeCrops} | rows=${totalMarkets} | size=${(
      healthDoc.payload_bytes / 1024
    ).toFixed(1)} KB`
  );
  for (const [id, info] of Object.entries(nextSourcesHealth)) {
    console.log(
      `  - ${id}: ${info.status} (rows=${info.rows}${info.error_code ? `, err=${info.error_code}: ${info.error_message}` : ''}${info.reason ? `, ${info.reason}` : ''})`
    );
  }
}

main().catch((err) => {
  console.error('[sync] Fatal error:', err);
  process.exit(1);
});
