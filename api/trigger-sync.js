import crypto from 'node:crypto';

const REPO_OWNER = process.env.GITHUB_REPO_OWNER || 'DamjiAhir';
const REPO_NAME = process.env.GITHUB_REPO_NAME || 'gujarat-apmc-rates';
const WORKFLOW_FILE = 'sync-rates.yml';

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authenticated Vercel endpoint to dispatch the GitHub Actions sync workflow on exact IST times
 * (e.g. from free cron-job.org at 11:15 AM, 2:15 PM, 5:15 PM, 8:45 PM IST) without exposing
 * a GitHub PAT to third-party schedulers.
 *
 * Required Vercel Environment Variables:
 *   - CRON_TRIGGER_SECRET   : random shared secret sent as `?secret=...` or `Authorization: Bearer ...`
 *   - GITHUB_DISPATCH_TOKEN : Fine-grained GitHub PAT with `Actions: Read and Write` on this repo only
 */
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const expectedSecret = (process.env.CRON_TRIGGER_SECRET || '').trim();
  const githubToken = (process.env.GITHUB_DISPATCH_TOKEN || '').trim();

  if (!expectedSecret || !githubToken) {
    res.status(503).json({
      error: 'Trigger not configured (missing CRON_TRIGGER_SECRET or GITHUB_DISPATCH_TOKEN)',
    });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const bearerSecret = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const querySecret = String(
    Array.isArray(req.query?.secret) ? req.query.secret[0] : req.query?.secret || ''
  ).trim();
  const providedSecret = bearerSecret || querySecret;

  if (!safeEqual(providedSecret, expectedSecret)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  const dispatchUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`;
  try {
    const ghRes = await fetch(dispatchUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(12000),
      headers: {
        Authorization: `Bearer ${githubToken}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'JaminHisab-Sync-Trigger/1.0',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });

    if (ghRes.status === 204) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ ok: true, dispatched: true, workflow: WORKFLOW_FILE });
      return;
    }

    const errBody = await ghRes.text();
    res.status(502).json({
      ok: false,
      githubStatus: ghRes.status,
      message: errBody.slice(0, 300),
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: 'GitHub dispatch request failed',
      message: String(err?.message || err),
    });
  }
}
