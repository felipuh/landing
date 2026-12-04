import 'dotenv/config';
import { createServer } from 'http';
import { createReadStream, existsSync, realpathSync, statSync } from 'fs';
import { pipeline } from 'stream/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'path';
import { cwd, env } from 'process';

const PORT = Number(env.PORT || 4173);
const HOST = env.HOST || '0.0.0.0';
const PROJECT_ROOT = cwd();
const ROOT = join(PROJECT_ROOT, 'dist');
if (!existsSync(ROOT) || !statSync(ROOT).isDirectory()) {
  throw new Error('static_build_not_found');
}
const CANONICAL_ROOT = realpathSync(ROOT);
const ANALYTICS_PROXY_URL = env.ADMINAPPS_ANALYTICS_ENDPOINT || 'http://127.0.0.1:8000/api/integration/landing-analytics/events/';
const ANALYTICS_PROXY_KEY = env.LANDING_ANALYTICS_API_KEY || '';
const DEMO_REQUEST_PROXY_URL = env.ADMINAPPS_DEMO_REQUEST_ENDPOINT || 'http://127.0.0.1:8000/api/integration/demo-requests/';
const DEMO_REQUEST_PROXY_KEY = env.LANDING_DEMO_API_KEY || '';
const DEMO_REQUEST_WINDOW_MS = 15 * 60 * 1000;
const DEMO_REQUEST_LIMIT = 5;
const demoRequestAttempts = new Map();

const SPA_ROUTES = new Set(['/', '/inicio', '/medsupplier', '/medsupplier.html']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function withSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
}

class HttpError extends Error {
  constructor(statusCode) {
    super(`http_${statusCode}`);
    this.statusCode = statusCode;
  }
}

function isWithinRoot(target) {
  const pathFromRoot = relative(CANONICAL_ROOT, target);
  return pathFromRoot === '' || (
    pathFromRoot !== '..' &&
    !pathFromRoot.startsWith(`..${sep}`) &&
    !isAbsolute(pathFromRoot)
  );
}

function resolvePath(urlPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    throw new HttpError(400);
  }

  if (!decodedPath.startsWith('/') || decodedPath.includes('\0') || decodedPath.includes('\\')) {
    throw new HttpError(400);
  }
  if (decodedPath.split('/').some((part) => part.startsWith('.'))) {
    throw new HttpError(403);
  }

  if (/%2f/i.test(urlPath) || decodedPath.includes('//')) throw new HttpError(400);
  const target = resolve(CANONICAL_ROOT, `.${decodedPath}`);
  if (!isWithinRoot(target)) {
    throw new HttpError(403);
  }
  if (existsSync(target) && realpathSync(target) !== target) {
    throw new HttpError(403);
  }
  return target;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('payload_too_large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function canAcceptDemoRequest(req) {
  const client = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (demoRequestAttempts.get(client) || []).filter(
    (timestamp) => now - timestamp < DEMO_REQUEST_WINDOW_MS,
  );
  if (recent.length >= DEMO_REQUEST_LIMIT) return false;
  recent.push(now);
  demoRequestAttempts.set(client, recent);
  return true;
}

async function routeRequest(req, res) {
  withSecurityHeaders(res);

  if (req.method === 'POST' && req.url === '/api/demo-requests/') {
    try {
      const payload = await readJsonBody(req);
      if (String(payload.website || '').trim()) {
        res.statusCode = 201;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: true, accepted: true }));
        return;
      }
      if (!canAcceptDemoRequest(req)) {
        res.statusCode = 429;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: 'rate_limit_exceeded' }));
        return;
      }
      if (!DEMO_REQUEST_PROXY_KEY) {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: 'demo_request_proxy_not_configured' }));
        return;
      }

      const upstream = await fetch(DEMO_REQUEST_PROXY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': DEMO_REQUEST_PROXY_KEY,
        },
        body: JSON.stringify(payload),
      });
      const responseBody = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(responseBody || JSON.stringify({ ok: upstream.ok }));
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'invalid_demo_request' }));
    }
    return;
  }

  if (req.method === 'POST' && req.url === '/api/landing-analytics/events/') {
    try {
      const payload = await readJsonBody(req);
      if (!ANALYTICS_PROXY_KEY) {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, error: 'analytics_proxy_not_configured' }));
        return;
      }

      const upstream = await fetch(ANALYTICS_PROXY_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': ANALYTICS_PROXY_KEY,
        },
        body: JSON.stringify(payload),
      });

      const text = await upstream.text();
      res.statusCode = upstream.status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(text || JSON.stringify({ ok: upstream.ok }));
      return;
    } catch (error) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ ok: false, error: 'proxy_failed' }));
      return;
    }
  }

  const rawPath = req.url.split('?')[0];
  if (rawPath === '/isosmart.html') {
    res.statusCode = 301;
    res.setHeader('Location', '/');
    res.end();
    return;
  }

  const filePath = resolvePath(SPA_ROUTES.has(rawPath) ? '/index.html' : rawPath);
  const publicAsset = filePath === join(CANONICAL_ROOT, 'index.html') ||
    (Object.hasOwn(MIME_TYPES, extname(filePath).toLowerCase()) &&
      !['.html', '.json'].includes(extname(filePath).toLowerCase()));
  if (!publicAsset || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const extension = extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[extension] || 'application/octet-stream');
  if (extension === '.html' || extension === '.css' || extension === '.js') {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }
  await pipeline(createReadStream(filePath), res);
}

function sendError(res, statusCode) {
  if (res.headersSent || res.writableEnded) {
    if (!res.writableEnded) res.destroy();
    return;
  }
  withSecurityHeaders(res);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(statusCode === 400 ? 'Bad Request' : statusCode === 403 ? 'Forbidden' : 'Internal Server Error');
}

createServer((req, res) => {
  routeRequest(req, res).catch((error) => {
    const statusCode = error instanceof HttpError ? error.statusCode : 500;
    if (statusCode === 500) console.error('request_failed');
    sendError(res, statusCode);
  });
}).listen(PORT, HOST, () => {
  console.log(`Landing running on http://${HOST}:${PORT}`);
});
