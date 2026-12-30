import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DIST_DIR = path.resolve(__dirname, 'dist');
const INDEX_FILE = path.join(DIST_DIR, 'index.html');
const PORT = Number(process.env.PORT || 4173);
const HOST = '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
]);

if (!fs.existsSync(INDEX_FILE)) {
  console.error(
    `[enrutador-codizulca] Error: no existe ${INDEX_FILE}. Ejecuta "npm run build" en el Build Command de Render.`
  );
  process.exit(1);
}

// Small in-memory buffer cache for static assets (avoids repeated disk reads under load)
const fileCache = new Map();

function readStaticFile(filePath) {
  let cached = fileCache.get(filePath);
  if (!cached) {
    const raw = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const gzip = COMPRESSIBLE_EXTS.has(ext) && raw.length >= 1024 ? zlib.gzipSync(raw) : null;
    cached = { raw, gzip, ext };
    if (fileCache.size < 120) {
      fileCache.set(filePath, cached);
    }
  }
  return cached;
}

function setCommonHeaders(res, urlPath, ext) {
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (urlPath === '/sw.js') {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
  } else if (urlPath === '/manifest.webmanifest') {
    res.setHeader('Cache-Control', 'public, max-age=3600');
  } else if (urlPath.startsWith('/assets/')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (ext === '.html') {
    res.setHeader('Cache-Control', 'no-cache');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}

function sendFile(req, res, filePath, urlPath, statusCode = 200) {
  const { raw, gzip, ext } = readStaticFile(filePath);
  setCommonHeaders(res, urlPath, ext);
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const useGzip = Boolean(gzip && /\bgzip\b/i.test(acceptEncoding));
  const payload = useGzip ? gzip : raw;

  if (useGzip) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.setHeader('Content-Length', payload.length);
  res.writeHead(statusCode);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(payload);
}

const server = http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    if (pathname === '/healthz') {
      const body = Buffer.from(JSON.stringify({ ok: true, service: 'enrutador-codizulca' }));
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': body.length,
      });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }

    const relativePath = pathname.replace(/^\/+/, '');
    const candidate = path.resolve(DIST_DIR, relativePath);

    // Block path traversal outside dist/ (enforce separator boundary to avoid sibling prefixes like dist-*)
    if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (relativePath && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      sendFile(req, res, candidate, pathname, 200);
      return;
    }

    // Missing hashed asset should return 404 (not HTML) so stale SW/tabs never parse HTML as JS
    if (pathname.startsWith('/assets/')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Asset Not Found');
      return;
    }

    // SPA fallback to index.html for all client routes (?chofer=app, etc.)
    sendFile(req, res, INDEX_FILE, '/index.html', 200);
  } catch (err) {
    console.error('[enrutador-codizulca] Request error:', err);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[enrutador-codizulca] Production server listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
