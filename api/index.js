process.env.VERCEL = process.env.VERCEL || '1';

const requestHandler = require('../server.js');

function normalizeApiUrl(req) {
  const host = req.headers.host || 'localhost';
  const parsed = new URL(req.url || '/', `http://${host}`);
  const rewrittenPath = parsed.searchParams.get('__mmcr_api_path');
  if (rewrittenPath !== null) {
    parsed.searchParams.delete('__mmcr_api_path');
    const cleanSub = String(rewrittenPath).replace(/^\/+/, '');
    const qs = parsed.searchParams.toString();
    req.url = `/api/${cleanSub}${qs ? `?${qs}` : ''}`;
  } else if (parsed.pathname === '/api/index' || parsed.pathname === '/api/index.js') {
    const qs = parsed.searchParams.toString();
    req.url = `/api/health${qs ? `?${qs}` : ''}`;
  }
}

module.exports = async (req, res) => {
  normalizeApiUrl(req);
  return requestHandler(req, res);
};

module.exports.config = {
  api: {
    bodyParser: false
  }
};
