import { createServer } from 'node:http';
import { createHmac, createSign, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadEnvFile() {
  const envPath = join(__dirname, '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

loadEnvFile();

const PORT = Number(process.env.PORT ?? 3100);
const HOST = process.env.HOST ?? '127.0.0.1';
const ADMIN_PASSWORD = process.env.LICENSE_ADMIN_PASSWORD ?? 'change-me-license-admin';
const TOKEN_SECRET = process.env.LICENSE_TOKEN_SECRET ?? 'change-me-license-token-secret';
const DATA_DIR = join(__dirname, 'data');
const DATA_FILE = join(DATA_DIR, 'licenses.json');
const PRIVATE_KEY_FILE = join(DATA_DIR, 'license-private.pem');
const PUBLIC_DIR = join(__dirname, 'public');

mkdirSync(DATA_DIR, { recursive: true });

function loadPrivateKey() {
  if (!existsSync(PRIVATE_KEY_FILE)) {
    throw new Error(`缺少签名私钥: ${PRIVATE_KEY_FILE}`);
  }
  return readFileSync(PRIVATE_KEY_FILE, 'utf8');
}

const LICENSE_PRIVATE_KEY = loadPrivateKey();

function canonicalLicensePayload(payload) {
  return JSON.stringify({
    v: payload.v,
    licenseKey: payload.licenseKey,
    machineId: payload.machineId,
    permanent: !!payload.permanent,
    expiresAt: payload.expiresAt ?? null,
    customerName: payload.customerName ?? '',
    issuedAt: payload.issuedAt,
  });
}

function signLicenseFile(license, machineId) {
  const payload = {
    v: 1,
    licenseKey: license.key,
    machineId: formatMachineId(machineId),
    permanent: !!license.permanent,
    expiresAt: license.permanent ? null : license.expiresAt,
    customerName: license.customerName ?? '',
    issuedAt: new Date().toISOString(),
  };
  const signer = createSign('RSA-SHA256');
  signer.update(canonicalLicensePayload(payload));
  signer.end();
  return {
    payload,
    signature: signer.sign(LICENSE_PRIVATE_KEY, 'base64'),
  };
}

function loadStore() {
  if (!existsSync(DATA_FILE)) return { licenses: [] };
  try {
    const parsed = JSON.parse(readFileSync(DATA_FILE, 'utf8'));
    return { licenses: Array.isArray(parsed.licenses) ? parsed.licenses : [] };
  } catch {
    return { licenses: [] };
  }
}

function saveStore(store) {
  writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function signToken() {
  const exp = Date.now() + 12 * 60 * 60 * 1000;
  const nonce = randomBytes(8).toString('hex');
  const payload = `${exp}.${nonce}`;
  const sig = createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token) return false;
  const parts = String(token).split('.');
  if (parts.length !== 3) return false;
  const [exp, nonce, sig] = parts;
  const payload = `${exp}.${nonce}`;
  const expect = createHmac('sha256', TOKEN_SECRET).update(payload).digest('hex');
  if (!safeEqual(sig, expect)) return false;
  return Number(exp) > Date.now();
}

function authHeader(req) {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
}

function normalizeMachineId(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function formatMachineId(value) {
  const raw = normalizeMachineId(value);
  return raw.replace(/(.{4})/g, '$1-').replace(/-$/, '');
}

function normalizeHostname(value) {
  return String(value ?? '')
    .trim()
    .slice(0, 128);
}

function makeLicenseKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const chunk = () =>
    Array.from({ length: 4 }, () => alphabet[randomBytes(1)[0] % alphabet.length]).join('');
  return `PMS-${chunk()}-${chunk()}-${chunk()}-${chunk()}`;
}

function endOfDayIso(dateText) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText ?? '').trim());
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T23:59:59+08:00`;
}

function isExpired(license, now = new Date()) {
  if (license.permanent) return false;
  if (!license.expiresAt) return true;
  return now.getTime() > new Date(license.expiresAt).getTime();
}

function publicLicense(license) {
  return {
    id: license.id,
    key: license.key,
    customerName: license.customerName,
    machineId: formatMachineId(license.machineId),
    hostname: license.hostname ?? '',
    permanent: !!license.permanent,
    expiresAt: license.permanent ? null : license.expiresAt,
    expiresOn: license.permanent || !license.expiresAt ? null : String(license.expiresAt).slice(0, 10),
    revoked: !!license.revoked,
    note: license.note ?? '',
    createdAt: license.createdAt,
    updatedAt: license.updatedAt,
    lastVerifiedAt: license.lastVerifiedAt ?? null,
    status: license.revoked ? 'revoked' : isExpired(license) ? 'expired' : 'active',
  };
}

const verifyHits = new Map();
function allowVerify(ip) {
  const now = Date.now();
  const rec = verifyHits.get(ip) ?? { count: 0, start: now };
  if (now - rec.start > 60_000) {
    rec.count = 0;
    rec.start = now;
  }
  rec.count += 1;
  verifyHits.set(ip, rec);
  return rec.count <= 40;
}

function serveStatic(req, res, pathname) {
  const file = pathname === '/' ? 'index.html' : pathname.replace(/^\//, '');
  if (file.includes('..')) {
    res.writeHead(400);
    res.end('bad request');
    return;
  }
  const full = join(PUBLIC_DIR, file);
  if (!existsSync(full)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  const ext = full.split('.').pop();
  const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css' };
  res.writeHead(200, { 'Content-Type': types[ext] ?? 'application/octet-stream' });
  res.end(readFileSync(full));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const ip = req.socket.remoteAddress ?? '';

  try {
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
      return serveStatic(req, res, '/');
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return json(res, 200, { status: 'up' });
    }

    if (req.method === 'POST' && pathname === '/api/verify') {
      if (!allowVerify(ip)) return json(res, 429, { ok: false, edition: 'trial', reason: '校验过于频繁' });
      const body = await readBody(req);
      const key = String(body.licenseKey ?? '')
        .trim()
        .toUpperCase();
      const machineId = normalizeMachineId(body.machineId);
      if (!key || !machineId) {
        return json(res, 400, { ok: false, edition: 'trial', reason: '缺少 License 或设备标识' });
      }
      const store = loadStore();
      const license = store.licenses.find((item) => item.key === key);
      if (!license) return json(res, 200, { ok: false, edition: 'trial', reason: 'License 无效' });
      if (license.revoked) return json(res, 200, { ok: false, edition: 'trial', reason: 'License 已吊销' });
      if (normalizeMachineId(license.machineId) !== machineId) {
        return json(res, 200, { ok: false, edition: 'trial', reason: 'License 与当前设备不匹配' });
      }
      if (isExpired(license)) return json(res, 200, { ok: false, edition: 'trial', reason: 'License 已过期' });
      license.lastVerifiedAt = new Date().toISOString();
      const reportedHostname = normalizeHostname(body.hostname);
      if (reportedHostname) license.hostname = reportedHostname;
      saveStore(store);
      const licenseFile = signLicenseFile(license, machineId);
      return json(res, 200, {
        ok: true,
        edition: 'official',
        permanent: !!license.permanent,
        expiresAt: license.permanent ? null : license.expiresAt,
        customerName: license.customerName,
        licenseFile,
      });
    }

    if (req.method === 'POST' && pathname === '/api/admin/login') {
      const body = await readBody(req);
      if (!safeEqual(body.password ?? '', ADMIN_PASSWORD)) {
        return json(res, 401, { ok: false, message: '管理密码错误' });
      }
      return json(res, 200, { ok: true, token: signToken() });
    }

    if (pathname.startsWith('/api/admin/')) {
      if (!verifyToken(authHeader(req))) {
        return json(res, 401, { ok: false, message: '请先登录' });
      }
    }

    if (req.method === 'GET' && pathname === '/api/admin/licenses') {
      const store = loadStore();
      return json(res, 200, { ok: true, list: store.licenses.map(publicLicense).reverse() });
    }

    if (req.method === 'POST' && pathname === '/api/admin/licenses') {
      const body = await readBody(req);
      const customerName = String(body.customerName ?? '').trim();
      const machineId = normalizeMachineId(body.machineId);
      const hostname = normalizeHostname(body.hostname);
      const permanent = !!body.permanent;
      const expiresAt = permanent ? null : endOfDayIso(body.expiresOn);
      if (!customerName) return json(res, 400, { ok: false, message: '请填写客户名称' });
      if (machineId.length < 8) return json(res, 400, { ok: false, message: '请填写有效的设备标识' });
      if (!permanent && !expiresAt) return json(res, 400, { ok: false, message: '请选择有效期或设为永久' });
      const store = loadStore();
      const now = new Date().toISOString();
      const license = {
        id: randomBytes(8).toString('hex'),
        key: makeLicenseKey(),
        customerName,
        machineId,
        hostname,
        permanent,
        expiresAt,
        revoked: false,
        note: String(body.note ?? '').trim(),
        createdAt: now,
        updatedAt: now,
        lastVerifiedAt: null,
      };
      store.licenses.push(license);
      saveStore(store);
      return json(res, 200, { ok: true, license: publicLicense(license) });
    }

    const patchMatch = /^\/api\/admin\/licenses\/([a-f0-9]+)$/.exec(pathname);
    if (req.method === 'PATCH' && patchMatch) {
      const body = await readBody(req);
      const store = loadStore();
      const license = store.licenses.find((item) => item.id === patchMatch[1]);
      if (!license) return json(res, 404, { ok: false, message: 'License 不存在' });
      if (body.customerName != null) license.customerName = String(body.customerName).trim() || license.customerName;
      if (body.hostname != null) license.hostname = normalizeHostname(body.hostname);
      if (body.note != null) license.note = String(body.note).trim();
      if (body.revoked != null) license.revoked = !!body.revoked;
      if (body.permanent === true) {
        license.permanent = true;
        license.expiresAt = null;
      } else if (body.permanent === false || body.expiresOn) {
        const expiresAt = endOfDayIso(body.expiresOn);
        if (!expiresAt) return json(res, 400, { ok: false, message: '有效期格式须为 YYYY-MM-DD' });
        license.permanent = false;
        license.expiresAt = expiresAt;
      }
      license.updatedAt = new Date().toISOString();
      saveStore(store);
      return json(res, 200, { ok: true, license: publicLicense(license) });
    }

    json(res, 404, { ok: false, message: 'not found' });
  } catch (err) {
    json(res, 500, { ok: false, message: String(err?.message ?? err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[license] listening on http://${HOST}:${PORT}`);
});
