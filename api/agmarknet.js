import https from 'node:https';

const RESOURCE_ID = '9ef84268-d588-465a-a308-a864a43d0070';
const UPSTREAM_BASE = `https://api.data.gov.in/resource/${RESOURCE_ID}`;

function fetchUpstream(urlStr) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      new URL(urlStr),
      {
        method: 'GET',
        family: 4,
        timeout: 22000,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-IN,en;q=0.9',
          Connection: 'close',
        },
      },
      (upstreamRes) => {
        const chunks = [];
        upstreamRes.on('data', (c) => chunks.push(c));
        upstreamRes.on('end', () => {
          resolve({
            status: upstreamRes.statusCode || 502,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );

    req.on('timeout', () => {
      const err = new Error('Upstream timeout');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Narrow Mumbai (bom1) serverless relay strictly for Gujarat Agmarknet resource 9ef84268.
 * Exists solely because NIC India (api.data.gov.in) refuses TCP connections from
 * GitHub Actions US Azure runner IP ranges.
 */
export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const rawKey = req.query?.['api-key'] || process.env.DATA_GOV_API_KEY || '';
  const apiKey = String(Array.isArray(rawKey) ? rawKey[0] : rawKey).trim();
  if (!apiKey) {
    res.status(400).json({ error: 'Missing api-key' });
    return;
  }

  const limitNum = Math.min(Math.max(Number(req.query?.limit) || 500, 1), 1000);
  const offsetNum = Math.min(Math.max(Number(req.query?.offset) || 0, 0), 10000);

  const upstreamUrl =
    `${UPSTREAM_BASE}?api-key=${encodeURIComponent(apiKey)}` +
    `&format=json&limit=${limitNum}&offset=${offsetNum}&filters%5Bstate%5D=Gujarat`;

  try {
    const result = await fetchUpstream(upstreamUrl);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(result.status).send(result.body);
  } catch (err) {
    res.status(502).json({
      error: 'Upstream Agmarknet fetch failed',
      code: err?.code || 'NETWORK_ERROR',
      message: String(err?.message || err),
    });
  }
}
