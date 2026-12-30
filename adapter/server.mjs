#!/usr/bin/env node
// HC Companion adapter server: serves the PWA shell and the /api/v1 façade.
//
//   node adapter/server.mjs        -> http://localhost:4173
//   PORT=8080 node adapter/server.mjs
//
// Environment:
//   HC_EMAIL / HC_PASSWORD   optional: auto sign-in when nobody has signed in yet
//   ADAPTER_TOKEN            optional static bearer token for the PWA
//   ADAPTER_ALLOW_ANON=1     optional: no bearer token required (local use only)
//   ADAPTER_SECRET           optional encryption secret for adapter/data/state.enc
//   HC_BASE_URL              optional upstream override (default https://www.hackchinese.com)
//   VAPID_SUBJECT            optional contact mailto: for Web Push

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { EncryptedStore } from './state.mjs';
import { HackChineseUpstream } from './upstream.mjs';
import { createFacade } from './facade.mjs';
import { createReminderScheduler, sendWebPush, DEFAULT_VAPID_SUBJECT } from './push.mjs';
import { ApiError } from './errors.mjs';

const ADAPTER_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(ADAPTER_DIR);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
};

const SHELL_FILES = new Set(['/', '/index.html', '/manifest.webmanifest', '/sw.js']);

function isShellPath(pathname) {
  if (SHELL_FILES.has(pathname)) return true;
  return /^\/(?:css|js|icons)\//.test(pathname) && !pathname.includes('..');
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new ApiError('upstream_rejected', 'Request body is too large.', { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function createAdapterServer({
  env = process.env,
  fetchImpl = (...args) => fetch(...args),
  dataDir = env.ADAPTER_DATA_DIR || path.join(ADAPTER_DIR, 'data'),
  sendPush = sendWebPush,
  logger = console,
  startScheduler = true,
} = {}) {
  const store = new EncryptedStore({ dataDir, secret: env.ADAPTER_SECRET || '' });
  const upstream = new HackChineseUpstream({
    baseUrl: env.HC_BASE_URL || 'https://www.hackchinese.com',
    fetchImpl,
    getCookies: () => store.getCookies(),
    setCookies: (cookies) => store.setCookies(cookies),
  });
  const facade = createFacade({ store, upstream, env, sendPush, logger });
  const scheduler = createReminderScheduler({
    store,
    upstream,
    sendPush,
    subject: env.VAPID_SUBJECT || DEFAULT_VAPID_SUBJECT,
    logger,
  });

  const corsOrigin = env.ADAPTER_CORS_ORIGIN || '';

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Bad Request');
        return;
      }

      if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) {
        const origin = req.headers.origin;
        const allowOrigin = corsOrigin || origin || '*';
        const cors = {
          'Access-Control-Allow-Origin': allowOrigin,
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
          'Access-Control-Max-Age': '600',
          Vary: 'Origin',
        };
        if (req.method === 'OPTIONS') {
          res.writeHead(204, cors);
          res.end();
          return;
        }
        let body = null;
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          try {
            const raw = await readBody(req);
            body = raw ? JSON.parse(raw) : {};
          } catch (e) {
            if (e instanceof ApiError) {
              res.writeHead(e.status, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify(e.toJSON()));
              return;
            }
            res.writeHead(400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: { code: 'upstream_rejected', message: 'Invalid JSON body.', retryable: false } }));
            return;
          }
        }
        const query = Object.fromEntries(url.searchParams.entries());
        const out = await facade({
          method: req.method,
          pathname: url.pathname,
          query,
          headers: req.headers,
          body,
        });
        const payload = JSON.stringify(out.body ?? {});
        res.writeHead(out.status, {
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Length': Buffer.byteLength(payload),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(req.method === 'HEAD' ? undefined : payload);
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      // Only serve the PWA shell. Docs, HAR captures and adapter/data are never exposed.
      if (!isShellPath(pathname)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const relative = pathname === '/' ? '/index.html' : pathname;
      const filePath = path.normalize(path.join(ROOT, relative));
      if (!filePath.startsWith(ROOT + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      let info;
      try {
        info = await stat(filePath);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      if (!info.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const data = await readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': data.length,
        'Cache-Control': 'no-cache',
        'Service-Worker-Allowed': '/',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: { code: 'upstream_unavailable', message: 'Server error.', retryable: false } }));
      } else {
        try { res.end(); } catch { /* ignore */ }
      }
      logger.error?.('[adapter] request failed', e?.message || e);
    }
  });

  let stopScheduler = null;
  if (startScheduler) stopScheduler = scheduler.start();

  return { server, store, upstream, facade, scheduler, stopScheduler };
}

export function startServer({ port = Number(process.env.PORT || 4173), host = process.env.HOST || '127.0.0.1' } = {}) {
  const bundle = createAdapterServer();
  bundle.server.listen(port, host, () => {
    console.log(`HC Companion running at http://localhost:${port}/`);
    console.log('Adapter routes: /api/v1/*  |  state: adapter/data/state.enc');
  });
  const shutdown = () => {
    bundle.stopScheduler?.();
    bundle.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return bundle;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) startServer();
