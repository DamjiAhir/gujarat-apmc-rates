import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HEALTH_PATH = path.resolve(__dirname, '../data/health.json');

async function main() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    console.log('[notify] TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID not set — skipping.');
    return;
  }

  if (!fs.existsSync(HEALTH_PATH)) return;
  const health = JSON.parse(fs.readFileSync(HEALTH_PATH, 'utf8'));
  const sources = health?.sources || {};

  const failing = [];
  const recovered = [];

  for (const [id, s] of Object.entries(sources)) {
    // Alert only when a source hits 2 consecutive failures (or every 6 failures thereafter)
    if (
      s.status === 'error' &&
      (s.consecutive_failures === 2 ||
        (s.consecutive_failures > 2 && s.consecutive_failures % 6 === 0))
    ) {
      failing.push(
        `• ${id}: ${s.consecutive_failures}x failed (${s.error_code || 'error'}: ${s.error_message || 'unknown'})`
      );
    } else if (s.status === 'ok' && s.recovered_from_failures >= 2) {
      recovered.push(`• ${id}: recovered (${s.rows} rows)`);
    }
  }

  if (failing.length === 0 && recovered.length === 0) {
    console.log('[notify] All sources healthy or below alert threshold.');
    return;
  }

  const lines = [`🌾 Gujarat APMC Sync Alert (${health.last_run_label})`];
  if (failing.length > 0) {
    lines.push('\n❌ Sources failing (2+ runs):', ...failing);
  }
  if (recovered.length > 0) {
    lines.push('\n✅ Recovered sources:', ...recovered);
  }
  lines.push(`\nActive crops: ${health.active_crops} | Rows: ${health.total_crop_yard_rows}`);

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: lines.join('\n'),
      disable_web_page_preview: true,
    }),
  });
  if (!res.ok) {
    console.error(`[notify] Telegram HTTP ${res.status}`);
  } else {
    console.log('[notify] Telegram notification sent.');
  }
}

main().catch((err) => {
  console.error('[notify] Error:', err);
  // Never fail the sync workflow over Telegram notification failure
  process.exit(0);
});
