# Gujarat APMC Rates — Zero-Cost GitHub Data Pipeline

Automated 6×/day IST scraper and normalizer for Gujarat APMC daily mandi prices (`data.gov.in` Agmarknet statewide backbone + 8 direct benchmark Gujarat APMC websites), published as a single minified JSON file over **GitHub Pages** (primary) and **jsDelivr CDN** (fallback).

## Quick Setup (5 Minutes)

1. **Create a Public GitHub Repository** named `gujarat-apmc-rates`.
2. **Push this directory** as the root of that repo:
   ```bash
   cd gujarat-apmc-rates
   git init
   git add .
   git commit -m "Initial Gujarat APMC rates pipeline"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/gujarat-apmc-rates.git
   git push -u origin main
   ```
3. **Add Repository Secrets** (`Settings → Secrets and variables → Actions`):
   - `DATA_GOV_API_KEY` *(Required for full 33-district / ~190-yard statewide Gujarat coverage from data.gov.in)*
   - `TELEGRAM_BOT_TOKEN` *(Optional — alerts when any source fails 2 consecutive runs)*
   - `TELEGRAM_CHAT_ID` *(Optional)*
4. **Enable GitHub Pages** (`Settings → Pages → Deploy from a branch → main / (root)`).
5. **Run a manual `workflow_dispatch`** (`Actions → Sync Gujarat APMC Rates → Run workflow`) right away to confirm which direct Indian APMC portals are reachable from GitHub's US Azure runners and inspect `data/health.json`.
6. **Point the Expo app to your repo** by setting `EXPO_PUBLIC_RATES_GITHUB_USER=<YOUR_USERNAME>` (or editing `DEFAULT_GITHUB_USER` in `src/features/bajar-bhav/api/syncRates.ts`).

## Local Development

```bash
npm install
npm test
DATA_GOV_API_KEY=your_key_here npm run sync
```
