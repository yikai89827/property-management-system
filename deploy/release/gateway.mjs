import { createServer, request as httpRequest } from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const WWW = resolve(process.env.WWW_ROOT || join(ROOT, 'app', 'www'));
const API_HOST = process.env.API_HOST || '127.0.0.1';
const API_PORT = Number(process.env.API_PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PREFERRED_PORT = Number(process.env.PUBLIC_PORT || 80);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function safeJoin(root, urlPath) {
  const decoded = decodeURIComponent((urlPath || '/').split('?')[0]);
  const cleaned = normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = resolve(root, `.${cleaned.startsWith('/') ? cleaned : `/${cleaned}`}`);
  if (full !== root && !full.startsWith(root + sep)) return null;
  return full;
}

function sendFile(res, filePath) {
  const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type });
  createReadStream(filePath).pipe(res);
}

function serveStatic(req, res) {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/h5') {
    res.writeHead(302, { Location: '/h5/' });
    res.end();
    return;
  }

  const h5 = urlPath === '/h5/' || urlPath.startsWith('/h5/');
  const root = h5 ? join(WWW, 'h5') : WWW;
  const relative = h5 ? urlPath.slice(3) || '/' : urlPath;
  let filePath = safeJoin(root, relative === '/' ? '/index.html' : relative);
  if (filePath && existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html');
  }
  if (filePath && existsSync(filePath) && statSync(filePath).isFile()) {
    sendFile(res, filePath);
    return;
  }
  const fallback = join(root, 'index.html');
  if (existsSync(fallback)) {
    sendFile(res, fallback);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
}

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function copyHeaders(source) {
  const headers = {};
  for (const [key, value] of Object.entries(source || {})) {
    if (value === undefined || HOP_BY_HOP.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  return headers;
}

function failProxy(res) {
  if (!res.headersSent) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ code: 'PMS-9000', message: '后端服务不可用' }));
    return;
  }
  res.destroy();
}

function proxyApi(req, res) {
  const headers = copyHeaders(req.headers);
  headers.host = `${API_HOST}:${API_PORT}`;
  const upstream = httpRequest(
    {
      hostname: API_HOST,
      port: API_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (up) => {
      up.on('error', () => failProxy(res));
      res.writeHead(up.statusCode || 502, copyHeaders(up.headers));
      up.pipe(res);
    },
  );
  upstream.on('error', () => failProxy(res));
  req.on('error', () => upstream.destroy());
  req.pipe(upstream);
}

const server = createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api' || urlPath.startsWith('/api/')) {
    proxyApi(req, res);
    return;
  }
  serveStatic(req, res);
});
// 浏览器会复用空闲连接。超时放宽到 65 秒，避免编辑停留后再保存时连接已被关掉。
server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;

function listen(port) {
  return new Promise((resolveListen, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolveListen(port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

const ports = PREFERRED_PORT === 80 ? [80, 8080] : [PREFERRED_PORT];
let bound = 0;
for (const port of ports) {
  try {
    bound = await listen(port);
    break;
  } catch (err) {
    if (port === ports[ports.length - 1]) throw err;
    console.warn(`[gateway] 端口 ${port} 不可用（${err.code || err.message}），改用 ${ports[ports.length - 1]}`);
  }
}

mkdirSync(join(ROOT, 'run'), { recursive: true });
writeFileSync(join(ROOT, 'run', 'gateway.port'), String(bound));
console.log(`[gateway] http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${bound}/`);
console.log(`[gateway] owner  http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${bound}/h5/`);
