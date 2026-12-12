const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawn, execFile, spawnSync } = require('child_process');

const PORT = Number(process.env.PORT || 8123);
const HOST = process.env.HOST || '0.0.0.0';
const IS_VERCEL = Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
const IS_PROD = process.env.NODE_ENV === 'production' || IS_VERCEL;
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
const ROOT_DIR = __dirname;
const DATA_DIR = process.env.MMCR_DATA_DIR
  ? path.resolve(process.env.MMCR_DATA_DIR)
  : (IS_VERCEL ? path.join(os.tmpdir(), 'mmcr_uploads_data') : path.join(ROOT_DIR, 'uploads_data'));
const FILES_DIR = path.join(DATA_DIR, 'files');
const MODELS_FILE = path.join(DATA_DIR, 'models.json');
const MMCR_DB_FILE = path.join(DATA_DIR, 'mmcr_db.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit_log.json');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const SECRET_FILE = path.join(DATA_DIR, '.auth_secret');
const CLOUDFLARED_LOCAL = path.join(ROOT_DIR, 'bin', 'cloudflared.exe');
const MAX_UPLOAD_BYTES = 250 * 1024 * 1024; // 250 MB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.stl': 'application/octet-stream',
  '.vxl': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ply': 'application/octet-stream',
  '.obj': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf'
};

const COMPRESSIBLE_EXTS = new Set([
  '.html', '.css', '.js', '.json', '.svg', '.webmanifest',
  '.stl', '.ply', '.obj', '.gltf', '.glb'
]);

let cachedPythonBin = null;
function getPythonBin() {
  if (cachedPythonBin) return cachedPythonBin;
  if (process.env.PYTHON_BIN) {
    cachedPythonBin = process.env.PYTHON_BIN;
    return cachedPythonBin;
  }
  for (const candidate of ['python3', 'python']) {
    try {
      const check = spawnSync(candidate, ['--version'], { stdio: 'ignore', windowsHide: true });
      if (check.status === 0) {
        cachedPythonBin = candidate;
        return cachedPythonBin;
      }
    } catch {
      // try next
    }
  }
  cachedPythonBin = 'python';
  return cachedPythonBin;
}

function ensureDirSafe(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}
ensureDirSafe(FILES_DIR);

function loadOrCreateAuthSecret() {
  if (process.env.MMCR_AUTH_SECRET && process.env.MMCR_AUTH_SECRET.length >= 16) {
    return process.env.MMCR_AUTH_SECRET;
  }
  if (IS_VERCEL) {
    const seed = process.env.VERCEL_PROJECT_ID || process.env.VERCEL_GIT_REPO_ID || 'mmcr-vercel-default-seed';
    return crypto.createHash('sha256').update(`mmcr-auth-v1:${seed}`).digest('hex');
  }
  if (fs.existsSync(SECRET_FILE)) {
    const existing = fs.readFileSync(SECRET_FILE, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(SECRET_FILE, generated, 'utf8');
  return generated;
}
const AUTH_SECRET = loadOrCreateAuthSecret();

function hashPassword(password, saltHex = crypto.randomBytes(16).toString('hex')) {
  const hashHex = crypto.scryptSync(String(password), saltHex, 64).toString('hex');
  return `${saltHex}:${hashHex}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [saltHex, expectedHex] = parts;
  try {
    const actualBuf = crypto.scryptSync(String(password), saltHex, 64);
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

function ensureUsersSeeded() {
  if (fs.existsSync(USERS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) return;
    } catch {
      // fall through and reseed
    }
  }
  const seedUsers = [
    {
      username: 'admin',
      name: 'Dr. Hieu Truong',
      role: 'Admin',
      initials: 'HT',
      passwordHash: hashPassword(process.env.MMCR_ADMIN_PASSWORD || 'Mmcr@2026'),
      createdAt: new Date().toISOString()
    },
    {
      username: 'doctor',
      name: 'BS. Chuyên khoa',
      role: 'Clinician',
      initials: 'BS',
      passwordHash: hashPassword(process.env.MMCR_DOCTOR_PASSWORD || 'Clinic@2026'),
      createdAt: new Date().toISOString()
    },
    {
      username: 'researcher',
      name: 'Nghiên cứu viên',
      role: 'Researcher',
      initials: 'NC',
      passwordHash: hashPassword(process.env.MMCR_RESEARCHER_PASSWORD || 'Research@2026'),
      createdAt: new Date().toISOString()
    },
    {
      username: 'viewer',
      name: 'Khách Hội chẩn',
      role: 'Viewer',
      initials: 'KH',
      passwordHash: hashPassword(process.env.MMCR_VIEWER_PASSWORD || 'Viewer@2026'),
      createdAt: new Date().toISOString()
    }
  ];
  fs.writeFileSync(USERS_FILE, JSON.stringify(seedUsers, null, 2), 'utf8');
}
ensureUsersSeeded();

function readUsersDB() {
  const list = readJSONFile(USERS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function writeUsersDB(list) {
  writeJSONFile(USERS_FILE, list);
}

function publicUserShape(u) {
  return {
    username: u.username,
    name: u.name,
    role: u.role,
    initials: u.initials || String(u.name || u.username || 'U').slice(0, 2).toUpperCase(),
    isGuest: Boolean(u.isGuest)
  };
}

function signSessionToken(userPayload, ttlSeconds = 86400 * 7) {
  const payload = {
    ...publicUserShape(userPayload),
    iat: Date.now(),
    exp: Date.now() + ttlSeconds * 1000
  };
  const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto.createHmac('sha256', AUTH_SECRET).update(bodyB64).digest('base64url');
  return `${bodyB64}.${sigB64}`;
}

function verifySessionToken(token) {
  const raw = String(token || '').trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const bodyB64 = raw.slice(0, dotIdx);
  const sigB64 = raw.slice(dotIdx + 1);
  if (!bodyB64 || !sigB64) return null;
  try {
    const expectedSig = crypto.createHmac('sha256', AUTH_SECRET).update(bodyB64).digest('base64url');
    const a = Buffer.from(sigB64);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
    if (!decoded || !decoded.username || !decoded.exp || decoded.exp <= Date.now()) return null;
    return publicUserShape(decoded);
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

const loginAttempts = new Map();
function getClientIp(req) {
  return String(
    req.headers['cf-connecting-ip'] ||
    req.headers['x-forwarded-for']?.split(',')[0] ||
    req.socket?.remoteAddress ||
    'unknown'
  ).trim();
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) return true;
  return entry.count < 12;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

function clearLoginFailures(ip) {
  loginAttempts.delete(ip);
}

function isValidShareToken(token) {
  if (!token) return false;
  const clean = sanitizeId(token);
  const db = readMmcrDB();
  const record = db.shareTokens.find((s) => s.token === clean);
  if (!record || record.revoked) return false;
  return Date.now() <= Date.parse(record.expiresAt);
}

function getRequestUser(req, parsedUrl = null) {
  const authHdr = String(req.headers.authorization || '');
  if (authHdr.startsWith('Bearer ')) {
    const u = verifySessionToken(authHdr.slice(7));
    if (u) return u;
  }
  const cookies = parseCookies(req);
  if (cookies.mmcr_session) {
    const u = verifySessionToken(cookies.mmcr_session);
    if (u) return u;
  }
  if (req.method === 'GET') {
    const shareTok = req.headers['x-share-token'] || parsedUrl?.searchParams?.get('shareToken');
    if (shareTok && isValidShareToken(shareTok)) {
      return {
        username: 'qr-guest',
        name: 'Khách QR Hội chẩn',
        role: 'Viewer',
        initials: 'QR',
        isGuest: true
      };
    }
  }
  return null;
}

function canUserMutate(user) {
  return Boolean(user && user.role !== 'Viewer' && !user.isGuest);
}

function securityHeadersForReq(req) {
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };
  if (req.headers['x-forwarded-proto'] === 'https') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

function setSessionCookieHeader(req, token, maxAgeSec) {
  const parts = [
    `mmcr_session=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (req.headers['x-forwarded-proto'] === 'https') {
    parts.push('Secure');
  }
  return parts.join('; ');
}
function ensureStorageInitialized() {
  ensureDirSafe(FILES_DIR);
  ensureUsersSeeded();
  if (!fs.existsSync(MODELS_FILE)) fs.writeFileSync(MODELS_FILE, '[]', 'utf8');
  if (!fs.existsSync(MMCR_DB_FILE)) {
    fs.writeFileSync(
      MMCR_DB_FILE,
      JSON.stringify({
        customPatients: [],
        customEncounters: [],
        customAssets: [],
        patientOverrides: {},
        assetOverrides: {},
        shareTokens: []
      }, null, 2),
      'utf8'
    );
  }
  if (!fs.existsSync(AUDIT_FILE)) {
    fs.writeFileSync(
      AUDIT_FILE,
      JSON.stringify(
        [
          {
            id: 'AUD-INIT-01',
            timestamp: new Date().toISOString(),
            actor: 'Dr. Hieu Truong',
            role: 'Clinician / Lead',
            action: 'SYSTEM_BOOT',
            targetId: 'MMCR-SERVER',
            detail: IS_VERCEL
              ? 'Initialized Multimodal Digital Patient Record API on Vercel Serverless.'
              : 'Initialized Multimodal Digital Patient Record server.'
          }
        ],
        null,
        2
      ),
      'utf8'
    );
  }
}
ensureStorageInitialized();

function readJSONFile(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJSONFile(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function readModelsDB() {
  const list = readJSONFile(MODELS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function writeModelsDB(list) {
  writeJSONFile(MODELS_FILE, list);
}

function readMmcrDB() {
  const db = readJSONFile(MMCR_DB_FILE, {});
  return {
    customPatients: Array.isArray(db.customPatients) ? db.customPatients : [],
    customEncounters: Array.isArray(db.customEncounters) ? db.customEncounters : [],
    customAssets: Array.isArray(db.customAssets) ? db.customAssets : [],
    patientOverrides: db.patientOverrides && typeof db.patientOverrides === 'object' ? db.patientOverrides : {},
    assetOverrides: db.assetOverrides && typeof db.assetOverrides === 'object' ? db.assetOverrides : {},
    shareTokens: Array.isArray(db.shareTokens) ? db.shareTokens : []
  };
}

function writeMmcrDB(db) {
  writeJSONFile(MMCR_DB_FILE, db);
}

function appendAudit(actor, role, action, targetId, detail = '') {
  const logs = readJSONFile(AUDIT_FILE, []);
  const entry = {
    id: `AUD-${Date.now().toString(36).toUpperCase()}`,
    timestamp: new Date().toISOString(),
    actor: String(actor || 'Dr. Hieu Truong').slice(0, 80),
    role: String(role || 'Student').slice(0, 40),
    action: String(action || 'EVENT').slice(0, 40),
    targetId: String(targetId || '-').slice(0, 80),
    detail: String(detail || '').slice(0, 240)
  };
  const next = [entry, ...(Array.isArray(logs) ? logs : [])].slice(0, 200);
  writeJSONFile(AUDIT_FILE, next);
  return entry;
}

function sendJSON(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...extraHeaders
  });
  res.end(payload);
}

function readRequestBody(req, maxBytes = 2 * 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    let buf;
    if (Buffer.isBuffer(req.body)) buf = req.body;
    else if (typeof req.body === 'string') buf = Buffer.from(req.body, 'utf8');
    else buf = Buffer.from(JSON.stringify(req.body), 'utf8');
    if (buf.length > maxBytes) return Promise.reject(new Error('Payload too large'));
    return Promise.resolve(buf);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function isLocalAdminRequest(req) {
  if (req.headers['cf-connecting-ip']) return false;
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function sanitizeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9_-]/g, '');
}

function streamFileWithRanges(req, res, filePath, contentType, extraHeaders = {}) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const range = req.headers.range;
  const secHeaders = securityHeadersForReq(req);

  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const parts = range.replace('bytes=', '').split('-');
    const start = parts[0] ? parseInt(parts[0], 10) : 0;
    const end = parts[1] ? Math.min(parseInt(parts[1], 10), total - 1) : total - 1;
    if (start >= total || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}`, ...secHeaders });
      res.end();
      return;
    }
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      ...secHeaders,
      ...extraHeaders
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (COMPRESSIBLE_EXTS.has(ext) && total > 1024 && /\bgzip\b/i.test(acceptEnc)) {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
      ...secHeaders,
      ...extraHeaders
    });
    fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': total,
    'Accept-Ranges': 'bytes',
    ...secHeaders,
    ...extraHeaders
  });
  fs.createReadStream(filePath).pipe(res);
}

/* ==================== CLOUDFLARE QUICK TUNNEL ==================== */
let tunnelProcess = null;
const tunnelState = {
  status: 'offline', // offline | starting | connected | missing | error
  publicUrl: null,
  error: null,
  updatedAt: Date.now()
};

function resolveCloudflaredBin() {
  if (fs.existsSync(CLOUDFLARED_LOCAL)) return CLOUDFLARED_LOCAL;
  return 'cloudflared';
}

function stopCloudflareTunnel() {
  if (tunnelProcess) {
    try {
      tunnelProcess.kill();
    } catch {
      // ignore
    }
    tunnelProcess = null;
  }
  tunnelState.status = 'offline';
  tunnelState.publicUrl = null;
  tunnelState.error = null;
  tunnelState.updatedAt = Date.now();
}

function startCloudflareTunnel() {
  if (tunnelProcess) stopCloudflareTunnel();

  const bin = resolveCloudflaredBin();
  if (bin === CLOUDFLARED_LOCAL && !fs.existsSync(CLOUDFLARED_LOCAL)) {
    tunnelState.status = 'missing';
    tunnelState.error = 'Missing bin/cloudflared.exe';
    return;
  }

  tunnelState.status = 'starting';
  tunnelState.publicUrl = null;
  tunnelState.error = null;
  tunnelState.updatedAt = Date.now();

  try {
    const proc = spawn(
      bin,
      ['tunnel', '--url', `http://127.0.0.1:${PORT}`, '--protocol', 'http2', '--no-autoupdate'],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
    );
    tunnelProcess = proc;

    const handleLog = (chunk) => {
      const text = chunk.toString('utf8');
      const matches = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi) || [];
      const publicMatch = matches.find((u) => !/^https:\/\/api\.trycloudflare\.com$/i.test(u));
      if (publicMatch && tunnelProcess === proc) {
        tunnelState.status = 'connected';
        tunnelState.publicUrl = publicMatch;
        tunnelState.error = null;
        tunnelState.updatedAt = Date.now();
        console.log(`[Cloudflare Tunnel] Online: ${publicMatch}`);
      }
    };

    proc.stdout.on('data', handleLog);
    proc.stderr.on('data', handleLog);

    proc.on('error', (err) => {
      if (tunnelProcess !== proc) return;
      tunnelState.status = err.code === 'ENOENT' ? 'missing' : 'error';
      tunnelState.error = err.message;
      tunnelProcess = null;
    });

    proc.on('exit', (code) => {
      if (tunnelProcess !== proc) return;
      tunnelProcess = null;
      if (tunnelState.status !== 'offline') {
        tunnelState.status = code === 0 ? 'offline' : 'error';
        if (code !== 0) tunnelState.error = `cloudflared exited with code ${code}`;
      }
    });
  } catch (err) {
    tunnelState.status = 'error';
    tunnelState.error = err.message;
  }
}

/* ==================== HTTP REQUEST HANDLER ==================== */
async function handleRequest(req, res) {
  ensureStorageInitialized();
  const parsedUrl = new URL(req.url, `http://${req.headers.host || `127.0.0.1:${PORT}`}`);
  const pathname = decodeURIComponent(parsedUrl.pathname);

  // ---- Health & Network Discovery ----
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJSON(res, 200, {
      status: 'ok',
      service: 'mmcr-digital-patient-twin',
      mode: IS_PROD || PUBLIC_BASE_URL ? 'cloud' : 'local',
      runtime: IS_VERCEL ? 'vercel-serverless' : 'node-server',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString()
    });
  }

  if (pathname === '/api/network' && req.method === 'GET') {
    const ifaces = os.networkInterfaces();
    const ips = [];
    for (const name of Object.keys(ifaces)) {
      for (const info of ifaces[name] || []) {
        if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
          ips.push(info.address);
        }
      }
    }
    ips.sort((a, b) => {
      const score = (ip) => (ip.startsWith('192.168.') ? 3 : ip.startsWith('10.') ? 2 : 1);
      return score(b) - score(a);
    });
    const lanUrls = IS_VERCEL ? [] : ips.map((ip) => `http://${ip}:${PORT}`);
    const reqProto = req.headers['x-forwarded-proto'] || (IS_VERCEL ? 'https' : 'http');
    const inferredPublic = IS_VERCEL && req.headers.host ? `${reqProto}://${req.headers.host}` : null;
    const publicBase = PUBLIC_BASE_URL || inferredPublic || (tunnelState.status === 'connected' ? tunnelState.publicUrl : null);
    return sendJSON(res, 200, {
      port: PORT,
      lanUrls,
      ipadLanUrl: lanUrls[0] ? `${lanUrls[0]}/ipad` : (publicBase ? `${publicBase.replace(/\/+$/, '')}/ipad` : `http://localhost:${PORT}/ipad`),
      publicUrl: publicBase || null,
      ipadPublicUrl: publicBase ? `${publicBase.replace(/\/+$/, '')}/ipad` : null,
      mode: IS_PROD || PUBLIC_BASE_URL ? 'cloud' : 'local'
    });
  }

  // ---- Authentication & RBAC APIs ----
  if (pathname === '/api/auth/me' && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    const extraHeaders = {};
    const authHdr = String(req.headers.authorization || '');
    if (user && !user.isGuest && authHdr.startsWith('Bearer ') && !parseCookies(req).mmcr_session) {
      const bearerToken = authHdr.slice(7).trim();
      if (bearerToken) {
        extraHeaders['Set-Cookie'] = setSessionCookieHeader(req, bearerToken, 86400 * 7);
      }
    }
    return sendJSON(res, 200, {
      authenticated: Boolean(user),
      user: user || null,
      demoHintEnabled: process.env.MMCR_HIDE_DEMO_HINTS !== '1'
    }, extraHeaders);
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    const ip = getClientIp(req);
    if (!checkLoginRateLimit(ip)) {
      return sendJSON(res, 429, { error: 'Quá nhiều lần đăng nhập sai. Vui lòng thử lại sau 5 phút.' });
    }
    try {
      const body = JSON.parse((await readRequestBody(req, 64 * 1024)).toString('utf8'));
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');
      const remember = body.remember !== false;
      const users = readUsersDB();
      const found = users.find((u) => u.username.toLowerCase() === username);
      if (!found || !verifyPassword(password, found.passwordHash)) {
        recordFailedLogin(ip);
        return sendJSON(res, 401, { error: 'Sai tên đăng nhập hoặc mật khẩu.' });
      }
      clearLoginFailures(ip);
      const ttlSec = remember ? 86400 * 7 : 86400;
      const token = signSessionToken(found, ttlSec);
      appendAudit(found.name, found.role, 'AUTH_LOGIN', found.username, `Signed in from ${ip}`);
      return sendJSON(
        res,
        200,
        { ok: true, user: publicUserShape(found), token },
        { 'Set-Cookie': setSessionCookieHeader(req, token, ttlSec) }
      );
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (user) appendAudit(user.name, user.role, 'AUTH_LOGOUT', user.username, 'Signed out');
    return sendJSON(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': setSessionCookieHeader(req, '', 0) }
    );
  }

  if (pathname === '/api/auth/change-password' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user || user.isGuest) return sendJSON(res, 401, { error: 'Authentication required' });
    try {
      const body = JSON.parse((await readRequestBody(req, 64 * 1024)).toString('utf8'));
      const currentPassword = String(body.currentPassword || '');
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 6) {
        return sendJSON(res, 400, { error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' });
      }
      const users = readUsersDB();
      const idx = users.findIndex((u) => u.username === user.username);
      if (idx === -1 || !verifyPassword(currentPassword, users[idx].passwordHash)) {
        return sendJSON(res, 401, { error: 'Mật khẩu hiện tại không đúng.' });
      }
      users[idx].passwordHash = hashPassword(newPassword);
      writeUsersDB(users);
      appendAudit(user.name, user.role, 'AUTH_PASSWORD_CHANGE', user.username, 'Updated password');
      return sendJSON(res, 200, { ok: true });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  if (pathname === '/api/auth/users' && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (user.role !== 'Admin') return sendJSON(res, 403, { error: 'Admin permission required' });
    const list = readUsersDB().map((u) => ({
      ...publicUserShape(u),
      createdAt: u.createdAt || null
    }));
    return sendJSON(res, 200, { users: list });
  }

  if (pathname === '/api/auth/users' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (user.role !== 'Admin') return sendJSON(res, 403, { error: 'Admin permission required' });
    try {
      const body = JSON.parse((await readRequestBody(req, 64 * 1024)).toString('utf8'));
      const username = String(body.username || '').trim().toLowerCase().replace(/[^a-z0-9_.-]/g, '');
      const name = String(body.name || username).trim().slice(0, 60);
      const role = ['Admin', 'Clinician', 'Researcher', 'Viewer'].includes(body.role) ? body.role : 'Clinician';
      const password = String(body.password || '');
      if (username.length < 3) return sendJSON(res, 400, { error: 'Username tối thiểu 3 ký tự (a-z, 0-9, _, .).' });
      if (password.length < 6) return sendJSON(res, 400, { error: 'Mật khẩu tối thiểu 6 ký tự.' });

      const users = readUsersDB();
      const initials = name.split(/\s+/).filter(Boolean).slice(-2).map((s) => s[0]).join('').toUpperCase() || username.slice(0, 2).toUpperCase();
      const existingIdx = users.findIndex((u) => u.username === username);
      const record = {
        username,
        name,
        role,
        initials,
        passwordHash: hashPassword(password),
        createdAt: existingIdx !== -1 ? users[existingIdx].createdAt : new Date().toISOString()
      };
      if (existingIdx !== -1) users[existingIdx] = record;
      else users.push(record);
      writeUsersDB(users);
      appendAudit(user.name, user.role, 'ADMIN_UPSERT_USER', username, `Role: ${role}`);
      return sendJSON(res, 201, { ok: true, user: publicUserShape(record) });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  // ---- Tunnel / Public Deployment URL APIs ----
  const reqProto = req.headers['x-forwarded-proto'] || (IS_VERCEL ? 'https' : 'http');
  const effectivePublicUrl = PUBLIC_BASE_URL || (IS_VERCEL && req.headers.host ? `${reqProto}://${req.headers.host}` : null);
  const effectiveTunnel = effectivePublicUrl
    ? { status: 'connected', publicUrl: effectivePublicUrl, error: null, mode: 'cloud', updatedAt: Date.now() }
    : (IS_PROD
        ? { status: 'connected', publicUrl: null, error: null, mode: 'cloud', updatedAt: Date.now() }
        : { ...tunnelState, mode: 'tunnel' });

  if (pathname === '/api/tunnel' && req.method === 'GET') {
    return sendJSON(res, 200, { ...effectiveTunnel, canControl: !IS_PROD && !PUBLIC_BASE_URL && isLocalAdminRequest(req) });
  }
  if (pathname === '/api/tunnel/start' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!canUserMutate(user) && !isLocalAdminRequest(req)) {
      return sendJSON(res, 403, { error: 'Local host permission required for tunnel control.' });
    }
    if (PUBLIC_BASE_URL || IS_PROD) {
      return sendJSON(res, 200, { ...effectiveTunnel, canControl: false });
    }
    startCloudflareTunnel();
    appendAudit(user?.name || 'Dr. Hieu Truong', user?.role || 'Admin', 'START_TUNNEL', 'CLOUDFLARE', 'Started Cloudflare Quick Tunnel');
    return sendJSON(res, 200, { ...tunnelState, canControl: true });
  }
  if (pathname === '/api/tunnel/stop' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!canUserMutate(user) && !isLocalAdminRequest(req)) {
      return sendJSON(res, 403, { error: 'Local host permission required for tunnel control.' });
    }
    stopCloudflareTunnel();
    appendAudit(user?.name || 'Dr. Hieu Truong', user?.role || 'Admin', 'STOP_TUNNEL', 'CLOUDFLARE', 'Stopped Cloudflare Quick Tunnel');
    return sendJSON(res, 200, { ...tunnelState, canControl: true });
  }

  // ---- MMCR Relational APIs ----
  if (pathname === '/api/mmcr/state' && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    const db = readMmcrDB();
    const legacyModels = readModelsDB();
    return sendJSON(res, 200, {
      ...db,
      legacyModels,
      user,
      tunnel: { ...effectiveTunnel, canControl: !IS_PROD && !PUBLIC_BASE_URL && isLocalAdminRequest(req) }
    });
  }

  if (pathname === '/api/mmcr/patients' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    try {
      const body = JSON.parse((await readRequestBody(req)).toString('utf8'));
      const db = readMmcrDB();
      const seq = 5 + db.customPatients.length;
      const patientId = sanitizeId(body.patientId || `VH-2025-00${seq}`);
      const caseBadge = String(body.caseBadge || `Case #00${seq}`).slice(0, 32);
      const encounterId = `ENC-${patientId}-1`;
      const today = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
      const newPatient = {
        patientId,
        caseBadge,
        status: 'In Progress',
        governanceTag: 'SYNTHETIC / DE-IDENTIFIED DEMO',
        age: Number(body.age || 22),
        gender: String(body.gender || 'Female').slice(0, 20),
        diagnosis: String(body.diagnosis || 'Multimodal Clinical Evaluation').slice(0, 180),
        keyFindings: Array.isArray(body.keyFindings) && body.keyFindings.length
          ? body.keyFindings.slice(0, 6).map((x) => String(x).slice(0, 80))
          : ['Initial digital intake completed'],
        clinicalInfo: {
          chiefComplaint: String(body.chiefComplaint || 'Initial digital patient record creation.').slice(0, 300),
          skeletalPattern: 'Pending multimodal assessment',
          dentalRelation: 'Pending IOS occlusal analysis',
          softTissue: 'Pending 3D facial capture',
          acquisitionDevices: 'MMCR Web Upload Pipeline'
        },
        treatmentPlan: [
          { phase: 'Phase 1', title: 'Initial Consultation', date: today, status: 'Active', summary: 'Baseline case creation & data upload.' }
        ],
        encounters: [
          {
            encounterId,
            patientId,
            date: today,
            isoDate: new Date().toISOString().slice(0, 10),
            title: 'Initial Consultation',
            phase: 'baseline',
            summary: 'Initial patient record intake & multimodal capture.'
          }
        ],
        assets: []
      };
      db.customPatients.push(newPatient);
      writeMmcrDB(db);
      appendAudit(user.name, user.role, 'CREATE_PATIENT', patientId, newPatient.diagnosis);
      return sendJSON(res, 201, { patient: newPatient });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  const mmcrPatientMatch = pathname.match(/^\/api\/mmcr\/patients\/([^/]+)$/);
  if (mmcrPatientMatch && req.method === 'PATCH') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    try {
      const patientId = sanitizeId(mmcrPatientMatch[1]);
      const body = JSON.parse((await readRequestBody(req)).toString('utf8'));
      const db = readMmcrDB();
      const patch = {};
      if (body.caseBadge !== undefined) patch.caseBadge = String(body.caseBadge).slice(0, 32);
      if (body.status !== undefined) patch.status = String(body.status).slice(0, 32);
      if (body.age !== undefined && Number.isFinite(Number(body.age))) patch.age = Number(body.age);
      if (body.gender !== undefined) patch.gender = String(body.gender).slice(0, 20);
      if (body.diagnosis !== undefined) patch.diagnosis = String(body.diagnosis).slice(0, 200);
      if (Array.isArray(body.keyFindings)) {
        patch.keyFindings = body.keyFindings.slice(0, 8).map((x) => String(x).slice(0, 100));
      }
      if (body.clinicalInfo && typeof body.clinicalInfo === 'object') {
        patch.clinicalInfo = body.clinicalInfo;
      }

      const customIdx = db.customPatients.findIndex((p) => p.patientId === patientId);
      if (customIdx !== -1) {
        const cur = db.customPatients[customIdx];
        db.customPatients[customIdx] = {
          ...cur,
          ...patch,
          clinicalInfo: patch.clinicalInfo ? { ...(cur.clinicalInfo || {}), ...patch.clinicalInfo } : cur.clinicalInfo
        };
      } else {
        const curOv = db.patientOverrides[patientId] || {};
        db.patientOverrides[patientId] = {
          ...curOv,
          ...patch,
          clinicalInfo: patch.clinicalInfo ? { ...(curOv.clinicalInfo || {}), ...patch.clinicalInfo } : curOv.clinicalInfo
        };
      }
      writeMmcrDB(db);
      appendAudit(user.name, user.role, 'UPDATE_PATIENT', patientId, patch.diagnosis || patch.status || 'Updated metadata');
      return sendJSON(res, 200, { ok: true, patientId, patch });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  if (mmcrPatientMatch && req.method === 'DELETE') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    const patientId = sanitizeId(mmcrPatientMatch[1]);
    if (['VH-2025-001', 'VH-2025-002', 'VH-2025-003', 'VH-2025-004'].includes(patientId)) {
      return sendJSON(res, 400, { error: 'Cannot delete built-in reference demo case' });
    }
    const db = readMmcrDB();
    const exists = db.customPatients.some((p) => p.patientId === patientId);
    if (!exists) return sendJSON(res, 404, { error: 'Custom patient not found' });

    for (const a of db.customAssets.filter((x) => x.patientId === patientId)) {
      if (a.fileName) {
        const fp = path.join(FILES_DIR, path.basename(a.fileName));
        if (fs.existsSync(fp)) fs.unlinkSync(fp);
      }
    }
    db.customPatients = db.customPatients.filter((p) => p.patientId !== patientId);
    db.customEncounters = db.customEncounters.filter((e) => e.patientId !== patientId);
    db.customAssets = db.customAssets.filter((a) => a.patientId !== patientId);
    delete db.patientOverrides[patientId];
    writeMmcrDB(db);
    appendAudit(user.name, user.role, 'DELETE_PATIENT', patientId, 'Deleted custom patient case and linked files');
    return sendJSON(res, 200, { ok: true, patientId });
  }

  if (pathname === '/api/mmcr/encounters' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    try {
      const body = JSON.parse((await readRequestBody(req)).toString('utf8'));
      const db = readMmcrDB();
      const patientId = sanitizeId(body.patientId);
      const encounterId = sanitizeId(body.encounterId || `ENC-${Date.now().toString(36).toUpperCase()}`);
      const enc = {
        encounterId,
        patientId,
        date: String(body.date || new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' })),
        isoDate: new Date().toISOString().slice(0, 10),
        title: String(body.title || 'Follow-up').slice(0, 80),
        phase: String(body.phase || 'follow_up').slice(0, 30),
        summary: String(body.summary || 'Longitudinal encounter added.').slice(0, 260)
      };
      db.customEncounters.push(enc);
      writeMmcrDB(db);
      appendAudit(user.name, user.role, 'CREATE_ENCOUNTER', encounterId, `${patientId}: ${enc.title}`);
      return sendJSON(res, 201, { encounter: enc });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  const mmcrEncDelMatch = pathname.match(/^\/api\/mmcr\/encounters\/([^/]+)$/);
  if (mmcrEncDelMatch && req.method === 'DELETE') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    const encounterId = sanitizeId(mmcrEncDelMatch[1]);
    const db = readMmcrDB();
    let removed = false;
    const nextCustomEnc = db.customEncounters.filter((e) => e.encounterId !== encounterId);
    if (nextCustomEnc.length !== db.customEncounters.length) {
      db.customEncounters = nextCustomEnc;
      removed = true;
    }
    for (const cp of db.customPatients) {
      if (Array.isArray(cp.encounters) && cp.encounters.length > 1) {
        const filtered = cp.encounters.filter((e) => e.encounterId !== encounterId);
        if (filtered.length !== cp.encounters.length) {
          cp.encounters = filtered;
          removed = true;
        }
      }
    }
    if (!removed) return sendJSON(res, 400, { error: 'Cannot delete baseline seed encounter or last encounter' });
    writeMmcrDB(db);
    appendAudit(user.name, user.role, 'DELETE_ENCOUNTER', encounterId, 'Removed custom encounter');
    return sendJSON(res, 200, { ok: true, encounterId });
  }

  // Upload multimodal asset (3D, image, video, report) linked to Patient + Encounter
  if (pathname === '/api/mmcr/assets' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    const metaHeader = req.headers['x-asset-meta'];
    if (!metaHeader) return sendJSON(res, 400, { error: 'Missing X-Asset-Meta header' });

    let meta;
    try {
      meta = JSON.parse(Buffer.from(String(metaHeader), 'base64').toString('utf8'));
    } catch {
      return sendJSON(res, 400, { error: 'Invalid metadata JSON' });
    }

    try {
      const bodyBuf = await readRequestBody(req, MAX_UPLOAD_BYTES);
      const id = sanitizeId(meta.id || `AST-${Date.now().toString(36).toUpperCase()}`);
      const rawExt = String(meta.ext || meta.previewFormat || 'stl').toLowerCase().replace(/[^a-z0-9]/g, '');
      const allowedExt = ['stl', 'glb', 'gltf', 'ply', 'obj', 'png', 'jpg', 'jpeg', 'webp', 'mp4', 'webm', 'mov', 'pdf'].includes(rawExt)
        ? rawExt
        : 'bin';
      const fileName = `${id}.${allowedExt}`;
      const filePath = path.join(FILES_DIR, fileName);
      fs.writeFileSync(filePath, bodyBuf);

      const sha256 = crypto.createHash('sha256').update(bodyBuf).digest('hex');
      const asset = {
        id,
        patientId: sanitizeId(meta.patientId || 'VH-2025-001'),
        encounterId: sanitizeId(meta.encounterId || 'ENC-001-2'),
        modality: String(meta.modality || 'facial').slice(0, 24),
        type: String(meta.type || '3d').slice(0, 24),
        subCategory: String(meta.subCategory || 'extraoral').slice(0, 32),
        subVariant: meta.subVariant ? String(meta.subVariant).slice(0, 32) : undefined,
        iconSlug: meta.iconSlug ? String(meta.iconSlug).slice(0, 64) : undefined,
        title: String(meta.title || id).slice(0, 140),
        shortLabel: String(meta.shortLabel || meta.title || id).slice(0, 32),
        anatomicalRegion: String(meta.anatomicalRegion || 'Craniofacial Region').slice(0, 120),
        deviceVendor: String(meta.deviceVendor || 'Uploaded User Asset').slice(0, 100),
        originalFormat: String(meta.originalFormat || allowedExt.toUpperCase()).slice(0, 40),
        previewFormat: String(meta.previewFormat || allowedExt.toUpperCase()).slice(0, 40),
        fileName,
        byteLength: bodyBuf.length,
        sha256,
        units: String(meta.units || 'mm (uncalibrated web preview)').slice(0, 64),
        capturedAt: new Date().toISOString(),
        phase: String(meta.phase || 'scan').slice(0, 24),
        status: 'ready',
        isCustomUpload: true,
        url: `/api/mmcr/assets/${id}/file`,
        disclaimer: 'Visualization only – not validated for clinical measurement'
      };

      const db = readMmcrDB();
      db.customAssets = db.customAssets.filter((a) => a.id !== id);
      db.customAssets.unshift(asset);
      writeMmcrDB(db);

      appendAudit(user.name, user.role, 'UPLOAD_ASSET', id, `${asset.patientId}/${asset.encounterId} (${asset.title})`);
      return sendJSON(res, 201, { asset });
    } catch (err) {
      return sendJSON(res, err.message === 'Payload too large' ? 413 : 500, { error: err.message });
    }
  }

  // Downloadable standard folder template as .ZIP (MMCR_Case_Template.zip)
  if (pathname === '/api/mmcr/case-template-zip' && req.method === 'GET') {
    const tplDir = path.resolve(ROOT_DIR, '..', 'MMCR_Case_Template');
    if (!fs.existsSync(tplDir)) {
      return sendJSON(res, 404, { error: 'MMCR_Case_Template directory not found' });
    }
    const tmpOut = path.join(DATA_DIR, `tmp_tpl_${Date.now()}.zip`);
    try {
      await new Promise((resolve, reject) => {
        const pyCode = [
          'import os, sys, zipfile',
          'src, dst = sys.argv[1], sys.argv[2]',
          'with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as z:',
          '    for root, dirs, files in os.walk(src):',
          '        for d in dirs:',
          '            dp = os.path.join(root, d)',
          '            z.write(dp, os.path.join("MMCR_Case_Template", os.path.relpath(dp, src)))',
          '        for f in files:',
          '            fp = os.path.join(root, f)',
          '            z.write(fp, os.path.join("MMCR_Case_Template", os.path.relpath(fp, src)))'
        ].join('\n');
        execFile(getPythonBin(), ['-c', pyCode, tplDir, tmpOut], { maxBuffer: 2 * 1024 * 1024 }, (err, _out, stderr) => {
          if (err) return reject(new Error(stderr || err.message));
          resolve();
        });
      });
      const buf = fs.readFileSync(tmpOut);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="MMCR_Case_Template.zip"',
        'Content-Length': buf.length,
        'Cache-Control': 'no-cache'
      });
      res.end(buf);
      return;
    } catch (err) {
      return sendJSON(res, 500, { error: err.message });
    } finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  }

  // Downloadable mmcr_manifest.json template for 1-click ZIP auto-routing
  if (pathname === '/api/mmcr/zip-manifest-template' && req.method === 'GET') {
    const template = {
      schema: 'mmcr-manifest-v1',
      patient: {
        createNewPatient: true,
        patientId: 'VH-2025-NEW',
        caseBadge: 'Case #003',
        age: 22,
        gender: 'Female',
        diagnosis: 'De-identified Multimodal Dental Case',
        keyFindings: ['3D Facial Scan + IOS + CBCT linked', 'Standard 8-angle clinical photography'],
        clinicalInfo: {
          chiefComplaint: 'Describe chief complaint (de-identified)',
          skeletalPattern: 'e.g., Skeletal Class I / II / III',
          dentalRelation: 'e.g., Overjet / Overbite / Molar relation',
          softTissue: 'e.g., Facial profile & lip competence',
          acquisitionDevices: '3D Facial Scanner, IOS, CBCT, DSLR'
        }
      },
      encounters: [
        { key: 'baseline', date: '12/03/2025', title: 'Initial Consultation', phase: 'baseline', summary: 'Baseline photos & dynamic video' },
        { key: 'scan', date: '12/05/2025', title: 'Scan & Data Collection', phase: 'scan', summary: '3D Facial, IOS Upper/Lower, CBCT & X-rays' },
        { key: 'planning', date: '12/07/2025', title: 'Treatment Planning', phase: 'planning', summary: 'Exocad setup & clinical summary PDF' },
        { key: 'follow_up', date: '12/10/2025', title: 'Follow-up', phase: 'follow_up', summary: 'Post-treatment review' }
      ],
      assets: [
        { path: '3d/facial_scan.glb', slot: 'facial', encounterKey: 'scan', title: '3D Facial Scan' },
        { path: '3d/ios_upper.ply', slot: 'ios-upper', encounterKey: 'scan', title: 'IOS Upper Arch' },
        { path: '3d/ios_lower.ply', slot: 'ios-lower', encounterKey: 'scan', title: 'IOS Lower Arch' },
        { path: '3d/cbct_bone.stl', slot: 'cbct', encounterKey: 'scan', title: 'CBCT 3D Segmentation' },
        { path: '3d/exocad_setup.ply', slot: 'exocad', encounterKey: 'planning', title: 'Exocad / CAD Setup' },
        { path: 'photos/01_front_rest.jpg', slot: 'photo-front', encounterKey: 'baseline', title: 'Ảnh chính diện nghỉ' },
        { path: 'photos/02_front_smile.jpg', slot: 'photo-smile', encounterKey: 'baseline', title: 'Ảnh chính diện cười' },
        { path: 'photos/03_profile_90.jpg', slot: 'photo-profile', encounterKey: 'baseline', title: 'Ảnh mặt bên / Nghiêng 90°' },
        { path: 'photos/04_intra_front.jpg', slot: 'photo-intra-front', encounterKey: 'baseline', title: 'Khớp cắn chính diện' },
        { path: 'photos/05_intra_side.jpg', slot: 'photo-intra-side', encounterKey: 'baseline', title: 'Khớp cắn mặt bên (T/P)' },
        { path: 'photos/06_occlusal_upper.jpg', slot: 'photo-occlusal-upper', encounterKey: 'baseline', title: 'Mặt nhai hàm trên' },
        { path: 'photos/07_occlusal_lower.jpg', slot: 'photo-occlusal-lower', encounterKey: 'baseline', title: 'Mặt nhai hàm dưới' },
        { path: 'photos/08_overjet_detail.jpg', slot: 'photo-detail', encounterKey: 'baseline', title: 'Ảnh cận cảnh / Overjet' },
        { path: 'xray/opg.jpg', slot: 'xray-opg', encounterKey: 'scan', title: 'Phim toàn cảnh (OPG)' },
        { path: 'xray/lateral_ceph.jpg', slot: 'xray-ceph', encounterKey: 'scan', title: 'Phim sọ nghiêng (Lateral Ceph)' },
        { path: 'video/dynamic_smile_jaw.mp4', slot: 'video', encounterKey: 'baseline', title: 'Video động lâm sàng' },
        { path: 'report/case_summary.pdf', slot: 'report', encounterKey: 'planning', title: 'Báo cáo lâm sàng PDF' }
      ]
    };
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="mmcr_manifest.json"',
      'Cache-Control': 'no-cache'
    });
    res.end(JSON.stringify(template, null, 2));
    return;
  }

  // Import entire .ZIP patient bundle -> extract + manifest/auto-classify + link assets & encounters
  if (pathname === '/api/mmcr/import-zip' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    const metaHeader = req.headers['x-import-meta'];
    let meta = {};
    if (metaHeader) {
      try {
        meta = JSON.parse(Buffer.from(String(metaHeader), 'base64').toString('utf8'));
      } catch {
        return sendJSON(res, 400, { error: 'Invalid X-Import-Meta JSON' });
      }
    }

    const tmpZip = path.join(DATA_DIR, `tmp_import_${Date.now()}.zip`);
    try {
      const zipBuf = await readRequestBody(req, MAX_UPLOAD_BYTES);
      fs.writeFileSync(tmpZip, zipBuf);

      const unpacked = await new Promise((resolve, reject) => {
        execFile(
          getPythonBin(),
          [path.join(ROOT_DIR, 'scripts', 'unpack_zip_helper.py'), tmpZip, FILES_DIR],
          { maxBuffer: 8 * 1024 * 1024 },
          (err, stdout, stderr) => {
            if (err) return reject(new Error(stderr || err.message));
            try {
              resolve(JSON.parse(stdout));
            } catch (e) {
              reject(e);
            }
          }
        );
      });

      const manifest = unpacked?.manifest && typeof unpacked.manifest === 'object' ? unpacked.manifest : {};
      const extracted = Array.isArray(unpacked) ? unpacked : (unpacked?.assets || []);
      const mPatient = manifest.patient && typeof manifest.patient === 'object' ? manifest.patient : {};

      const db = readMmcrDB();
      let targetPatientId = sanitizeId(meta.patientId || mPatient.patientId || 'VH-2025-001');
      let targetEncounterId = sanitizeId(meta.encounterId || 'ENC-001-2');
      let createdPatient = null;

      const shouldCreateNew = Boolean(meta.createNewPatient || mPatient.createNewPatient);
      const encounterMap = {}; // key/phase -> encounterId

      if (shouldCreateNew) {
        const seq = 5 + db.customPatients.length;
        targetPatientId = sanitizeId(mPatient.patientId || meta.newPatientId || `VH-2025-00${seq}`);
        const today = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
        const todayIso = new Date().toISOString().slice(0, 10);

        const mEncs = Array.isArray(manifest.encounters) && manifest.encounters.length
          ? manifest.encounters
          : [
              { key: 'baseline', date: today, title: 'Initial Consultation', phase: 'baseline', summary: 'Clinical photography & dynamic video' },
              { key: 'scan', date: today, title: 'Scan & Data Collection', phase: 'scan', summary: '3D Facial, IOS, CBCT & X-rays' },
              { key: 'planning', date: today, title: 'Treatment Planning', phase: 'planning', summary: 'Exocad setup & clinical PDF summary' },
              { key: 'follow_up', date: today, title: 'Follow-up', phase: 'follow_up', summary: 'Follow-up evaluation' }
            ];

        const encounters = mEncs.map((e, i) => {
          const eid = `ENC-${targetPatientId}-${i + 1}`;
          const phase = String(e.phase || e.key || 'scan');
          const key = String(e.key || phase);
          encounterMap[key.toLowerCase()] = eid;
          encounterMap[phase.toLowerCase()] = eid;
          return {
            encounterId: eid,
            patientId: targetPatientId,
            date: String(e.date || today),
            isoDate: String(e.isoDate || todayIso),
            title: String(e.title || `Visit ${i + 1}`),
            phase,
            summary: String(e.summary || `Imported ${phase} records.`)
          };
        });
        targetEncounterId = encounters[0]?.encounterId || `ENC-${targetPatientId}-1`;

        createdPatient = {
          patientId: targetPatientId,
          caseBadge: String(meta.newCaseBadge || mPatient.caseBadge || `Case #00${seq}`).slice(0, 32),
          status: 'Complete',
          governanceTag: 'SYNTHETIC / DE-IDENTIFIED DEMO',
          age: Number(mPatient.age || meta.newAge || 24),
          gender: String(mPatient.gender || meta.newGender || 'Female').slice(0, 20),
          diagnosis: String(meta.newDiagnosis || mPatient.diagnosis || 'ZIP Imported Multimodal Record').slice(0, 180),
          keyFindings: Array.isArray(mPatient.keyFindings) && mPatient.keyFindings.length
            ? mPatient.keyFindings
            : ['Imported from ZIP patient bundle', `${extracted.length} multimodal assets linked`],
          clinicalInfo: {
            chiefComplaint: mPatient.clinicalInfo?.chiefComplaint || 'Batch ZIP case import into MMCR.',
            skeletalPattern: mPatient.clinicalInfo?.skeletalPattern || 'Review imported 3D/CBCT data',
            dentalRelation: mPatient.clinicalInfo?.dentalRelation || 'Review imported IOS/occlusion data',
            softTissue: mPatient.clinicalInfo?.softTissue || 'Review imported facial/media files',
            acquisitionDevices: mPatient.clinicalInfo?.acquisitionDevices || 'MMCR ZIP Metadata Pipeline'
          },
          treatmentPlan: [
            { phase: 'Phase 1', title: 'Imported Diagnostic Records', date: today, status: 'Completed', summary: `Imported ${extracted.length} files from ZIP archive.` }
          ],
          encounters,
          assets: []
        };
        db.customPatients.push(createdPatient);
      } else {
        const existingPat = db.customPatients.find((p) => p.patientId === targetPatientId);
        for (const enc of existingPat?.encounters || []) {
          encounterMap[String(enc.phase || '').toLowerCase()] = enc.encounterId;
          encounterMap[String(enc.encounterId || '').toLowerCase()] = enc.encounterId;
        }
        // Also map standard seed patient encounter IDs (ENC-001-1..4 / ENC-002-1..3)
        if (!existingPat && /^VH-2025-001$/i.test(targetPatientId)) {
          encounterMap.baseline = 'ENC-001-1';
          encounterMap.scan = 'ENC-001-2';
          encounterMap.planning = 'ENC-001-3';
          encounterMap.follow_up = 'ENC-001-4';
        }
      }

      const addedAssets = extracted.map((item) => {
        const encKey = String(item.encounterKey || '').toLowerCase();
        const phaseKey = String(item.phase || 'scan').toLowerCase();
        const resolvedEncounterId = encounterMap[encKey] || encounterMap[phaseKey] || targetEncounterId;
        return {
          id: item.id,
          patientId: targetPatientId,
          encounterId: resolvedEncounterId,
          modality: item.modality,
          type: item.type,
          subCategory: item.subCategory,
          subVariant: item.subVariant || undefined,
          iconSlug: item.iconSlug || undefined,
          title: String(item.title || item.origName).slice(0, 140),
          shortLabel: String(item.title || item.origName).slice(0, 32),
          viewTag: item.viewTag || undefined,
          anatomicalRegion: item.region,
          deviceVendor: item.deviceVendor || (item.matchedBy === 'manifest' ? 'ZIP Metadata Manifest' : 'ZIP Batch Auto-Import'),
          originalFormat: item.originalFormat || item.ext.toUpperCase(),
          previewFormat: item.previewFormat || item.ext.toUpperCase(),
          fileName: item.fileName,
          byteLength: item.byteLength,
          sha256: item.sha256,
          units: item.units || 'mm (uncalibrated web preview)',
          capturedAt: item.capturedAt || new Date().toISOString(),
          phase: item.phase || 'scan',
          status: 'ready',
          isCustomUpload: true,
          url: `/api/mmcr/assets/${item.id}/file`,
          disclaimer: 'Visualization only – not validated for clinical measurement'
        };
      });

      db.customAssets = [...addedAssets, ...db.customAssets];
      writeMmcrDB(db);
      appendAudit(
        user.name,
        user.role,
        'IMPORT_ZIP_BUNDLE',
        targetPatientId,
        `Imported ${addedAssets.length} files from ZIP (${Object.keys(manifest).length ? 'with mmcr_manifest.json' : 'auto-classified'})`
      );

      return sendJSON(res, 201, {
        patient: createdPatient,
        assets: addedAssets,
        manifestUsed: Boolean(Object.keys(manifest).length)
      });
    } catch (err) {
      return sendJSON(res, err.message === 'Payload too large' ? 413 : 500, { error: err.message });
    } finally {
      if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip);
    }
  }

  const mmcrAssetFileMatch = pathname.match(/^\/api\/mmcr\/assets\/([^/]+)\/file$/);
  if (mmcrAssetFileMatch && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    const id = sanitizeId(mmcrAssetFileMatch[1]);
    const db = readMmcrDB();
    const record = db.customAssets.find((a) => a.id === id);
    if (!record || !record.fileName) return sendJSON(res, 404, { error: 'Asset not found' });
    const safeFile = path.join(FILES_DIR, path.basename(record.fileName));
    if (!fs.existsSync(safeFile)) return sendJSON(res, 404, { error: 'Binary missing' });
    const ext = path.extname(safeFile).toLowerCase();
    return streamFileWithRanges(req, res, safeFile, MIME_TYPES[ext] || 'application/octet-stream', {
      'Cache-Control': 'private, max-age=3600'
    });
  }

  const mmcrAssetPatchMatch = pathname.match(/^\/api\/mmcr\/assets\/([^/]+)$/);
  if (mmcrAssetPatchMatch && req.method === 'PATCH') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    try {
      const id = sanitizeId(mmcrAssetPatchMatch[1]);
      const body = JSON.parse((await readRequestBody(req)).toString('utf8'));
      const db = readMmcrDB();
      const patch = {};
      if (body.title !== undefined) {
        patch.title = String(body.title).slice(0, 140);
        patch.shortLabel = String(body.shortLabel || body.title).slice(0, 32);
      }
      if (body.viewTag !== undefined) patch.viewTag = String(body.viewTag).slice(0, 120);
      if (body.deviceVendor !== undefined) patch.deviceVendor = String(body.deviceVendor).slice(0, 100);
      if (body.encounterId !== undefined) patch.encounterId = sanitizeId(body.encounterId);
      if (body.phase !== undefined) patch.phase = String(body.phase).slice(0, 24);
      if (body.modality !== undefined) patch.modality = String(body.modality).slice(0, 24);
      if (body.subCategory !== undefined) patch.subCategory = String(body.subCategory).slice(0, 32);
      if (body.subVariant !== undefined) patch.subVariant = String(body.subVariant).slice(0, 32);

      const record = db.customAssets.find((a) => a.id === id);
      if (record) {
        Object.assign(record, patch);
      } else {
        db.assetOverrides[id] = { ...(db.assetOverrides[id] || {}), ...patch };
      }
      writeMmcrDB(db);
      appendAudit(user.name, user.role, 'UPDATE_ASSET_META', id, patch.title || `Encounter -> ${patch.encounterId || '-'}`);
      return sendJSON(res, 200, { ok: true, asset: record || { id, ...patch } });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  const mmcrAssetDelMatch = pathname.match(/^\/api\/mmcr\/assets\/([^/]+)$/);
  if (mmcrAssetDelMatch && req.method === 'DELETE') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    const id = sanitizeId(mmcrAssetDelMatch[1]);
    const db = readMmcrDB();
    const record = db.customAssets.find((a) => a.id === id);
    if (record?.fileName) {
      const safeFile = path.join(FILES_DIR, path.basename(record.fileName));
      if (fs.existsSync(safeFile)) fs.unlinkSync(safeFile);
    }
    db.customAssets = db.customAssets.filter((a) => a.id !== id);
    writeMmcrDB(db);
    appendAudit(user.name, user.role, 'DELETE_ASSET', id, 'Removed custom uploaded asset');
    return sendJSON(res, 200, { ok: true });
  }

  // ---- QR Share Token Management ----
  if (pathname === '/api/mmcr/share' && req.method === 'POST') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    if (!canUserMutate(user)) return sendJSON(res, 403, { error: 'Viewer role is read-only' });
    try {
      const body = JSON.parse((await readRequestBody(req)).toString('utf8'));
      const db = readMmcrDB();
      if (body.action === 'revoke' && body.token) {
        const t = db.shareTokens.find((s) => s.token === body.token);
        if (t) t.revoked = true;
        writeMmcrDB(db);
        appendAudit(user.name, user.role, 'REVOKE_QR_SHARE', body.token, 'Revoked QR share token');
        return sendJSON(res, 200, { ok: true, shareTokens: db.shareTokens });
      }
      const token = `MMCR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const ttlHours = Math.max(1, Math.min(720, Number(body.ttlHours || 24)));
      const record = {
        token,
        patientId: sanitizeId(body.patientId || 'VH-2025-001'),
        encounterId: sanitizeId(body.encounterId || ''),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + ttlHours * 3600 * 1000).toISOString(),
        revoked: false
      };
      db.shareTokens = [record, ...db.shareTokens].slice(0, 30);
      writeMmcrDB(db);
      appendAudit(user.name, user.role, 'CREATE_QR_SHARE', token, `${record.patientId} (${ttlHours}h TTL)`);
      return sendJSON(res, 201, { share: record });
    } catch (err) {
      return sendJSON(res, 400, { error: err.message });
    }
  }

  const shareLookup = pathname.match(/^\/api\/mmcr\/share\/([^/]+)$/);
  if (shareLookup && req.method === 'GET') {
    const token = sanitizeId(shareLookup[1]);
    const db = readMmcrDB();
    const record = db.shareTokens.find((s) => s.token === token);
    if (!record) return sendJSON(res, 404, { error: 'Share token not found' });
    if (record.revoked || Date.now() > Date.parse(record.expiresAt)) {
      return sendJSON(res, 410, { error: 'Share token expired or revoked' });
    }
    appendAudit('Mobile QR Viewer', 'Viewer', 'OPEN_QR_SHARE', token, `Opened ${record.patientId}`);
    return sendJSON(res, 200, { share: record });
  }

  if (pathname === '/api/mmcr/audit' && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    return sendJSON(res, 200, { logs: readJSONFile(AUDIT_FILE, []) });
  }

  // ---- Legacy /api/models compatibility ----
  if (pathname === '/api/models' && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    return sendJSON(res, 200, { models: readModelsDB() });
  }

  const fileMatch = pathname.match(/^\/api\/models\/([^/]+)\/file$/);
  if (fileMatch && req.method === 'GET') {
    const user = getRequestUser(req, parsedUrl);
    if (!user) return sendJSON(res, 401, { error: 'Authentication required' });
    const id = sanitizeId(fileMatch[1]);
    const record = readModelsDB().find((m) => m.id === id);
    if (!record || !record.fileName) return sendJSON(res, 404, { error: '3D file not found' });
    const safeFile = path.join(FILES_DIR, path.basename(record.fileName));
    if (!fs.existsSync(safeFile)) return sendJSON(res, 404, { error: 'Binary missing' });
    return streamFileWithRanges(req, res, safeFile, 'application/octet-stream', {
      'X-Storage-Format': record.storageFormat || 'STL',
      'Cache-Control': 'private, max-age=3600'
    });
  }

  // ---- Static file server ----
  const relPath =
    pathname === '/'
      ? 'index.html'
      : (pathname === '/ipad' || pathname === '/ipad/' || pathname === '/mobile' || pathname === '/mobile/')
        ? 'ipad.html'
        : pathname === '/favicon.ico'
          ? 'assets/icons/ico/patient-twin-vision.ico'
          : pathname.replace(/^\/+/, '');
  if (
    relPath.startsWith('bin/') ||
    relPath.startsWith('uploads_data/') ||
    relPath.startsWith('scripts/') ||
    relPath === 'server.js' ||
    relPath.includes('..')
  ) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const targetPath = path.resolve(ROOT_DIR, relPath);
  if (!targetPath.startsWith(ROOT_DIR) || !fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = path.extname(targetPath).toLowerCase();
  const cachePolicy = ['.html', '.css', '.js', '.json', '.webmanifest'].includes(ext) ? 'no-cache' : 'public, max-age=3600';
  const extraStaticHeaders = { 'Cache-Control': cachePolicy };
  if (relPath === 'sw.js') {
    extraStaticHeaders['Service-Worker-Allowed'] = '/';
  }
  streamFileWithRanges(req, res, targetPath, MIME_TYPES[ext] || 'application/octet-stream', extraStaticHeaders);
}

async function requestHandler(req, res) {
  try {
    await handleRequest(req, res);
  } catch (err) {
    console.error('[MMCR Server Error]', err);
    if (!res.headersSent) {
      sendJSON(res, 500, { error: err?.message || 'Internal server error' });
    } else {
      res.end();
    }
  }
}

if (!IS_VERCEL && require.main === module) {
  const server = http.createServer(requestHandler);
  server.listen(PORT, HOST, () => {
    console.log(`MMCR Server running at http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'development'})`);
    if (!IS_PROD && process.env.DISABLE_CLOUDFLARED !== '1' && !PUBLIC_BASE_URL) {
      startCloudflareTunnel();
    }
  });

  const cleanup = () => {
    stopCloudflareTunnel();
    process.exit(0);
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', () => stopCloudflareTunnel());
}

module.exports = requestHandler;
module.exports.requestHandler = requestHandler;
