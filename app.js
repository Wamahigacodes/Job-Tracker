'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { Router } = require('./router');
const { STATUSES, ValidationError, validateApplication } = require('./validate');
const { applyRules } = require('./rules');
const { computeStats } = require('./stats');

const MAX_BODY_BYTES = 100 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/** Today's date in the server's local timezone, as YYYY-MM-DD. */
function localDateIso(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req) {
  if (!(req.headers['content-type'] || '').includes('application/json')) {
    throw new HttpError(415, 'Content-Type must be application/json');
  }
  // Reject early when the client announces a huge body, then also guard the stream.
  if (Number(req.headers['content-length']) > MAX_BODY_BYTES) {
    throw new HttpError(413, 'Request body too large');
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Body is not valid JSON');
  }
}

function buildRouter({ store, today }) {
  const router = new Router();

  router.add('GET', '/api/health', async () => ({ status: 200, body: { ok: true } }));

  router.add('GET', '/api/applications', async ({ url }) => {
    const status = url.searchParams.get('status') || undefined;
    const q = (url.searchParams.get('q') || '').trim() || undefined;
    if (status && !STATUSES.includes(status)) {
      throw new HttpError(400, `Unknown status "${status}"`);
    }
    return { status: 200, body: store.list({ status, q }) };
  });

  router.add('POST', '/api/applications', async ({ req }) => {
    const clean = validateApplication(await readJsonBody(req));
    const data = { ...clean, ...applyRules({}, clean, today()) };
    return { status: 201, body: await store.create(data) };
  });

  router.add('GET', '/api/applications/:id', async ({ params }) => {
    const found = store.get(params.id);
    if (!found) throw new HttpError(404, 'Application not found');
    return { status: 200, body: found };
  });

  router.add('PATCH', '/api/applications/:id', async ({ req, params }) => {
    const existing = store.get(params.id);
    if (!existing) throw new HttpError(404, 'Application not found');

    const changes = validateApplication(await readJsonBody(req), { partial: true });
    if (Object.keys(changes).length === 0) throw new HttpError(400, 'No valid fields to update');

    const final = { ...changes, ...applyRules(existing, changes, today()) };
    return { status: 200, body: await store.update(params.id, final) };
  });

  router.add('DELETE', '/api/applications/:id', async ({ params }) => {
    if (!(await store.remove(params.id))) throw new HttpError(404, 'Application not found');
    return { status: 204 };
  });

  router.add('GET', '/api/stats', async () => ({
    status: 200,
    body: computeStats(store.list(), today()),
  }));

  return router;
}

async function serveStatic(req, res, root, pathname) {
  const relative = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const target = path.normalize(path.join(root, relative));

  // Path traversal guard: the resolved file must stay inside the public folder.
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new HttpError(403, 'Forbidden');
  }

  let data;
  try {
    data = await fs.readFile(target);
  } catch {
    throw new HttpError(404, 'Not found');
  }

  res.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(target)] || 'application/octet-stream',
    'Content-Length': data.length,
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function handleError(err, res) {
  if (res.headersSent) return res.end();

  if (err instanceof ValidationError) {
    return sendJson(res, 400, { error: 'Validation failed', details: err.errors });
  }
  if (err instanceof HttpError) {
    if (err.status === 413) res.setHeader('Connection', 'close');
    return sendJson(res, err.status, { error: err.message });
  }
  if (err instanceof URIError) {
    return sendJson(res, 400, { error: 'Malformed URL' });
  }
  console.error(err);
  return sendJson(res, 500, { error: 'Internal server error' });
}

/**
 * Build the request listener. Dependencies are injected (store, public folder,
 * clock) so tests can run it against a temp file with a fixed date.
 */
function createApp({ store, publicDir, today = localDateIso }) {
  const router = buildRouter({ store, today });
  const root = path.resolve(publicDir);

  return async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'");

    try {
      const url = new URL(req.url, 'http://localhost');

      if (url.pathname.startsWith('/api/')) {
        const match = router.match(req.method, url.pathname);
        if (!match.handler) {
          throw new HttpError(match.methodNotAllowed ? 405 : 404, match.methodNotAllowed ? 'Method not allowed' : 'Not found');
        }
        const result = await match.handler({ req, url, params: match.params });
        if (result.body === undefined) {
          res.writeHead(result.status);
          return res.end();
        }
        return sendJson(res, result.status, result.body);
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return await serveStatic(req, res, root, url.pathname);
    } catch (err) {
      return handleError(err, res);
    }
  };
}

module.exports = { createApp, HttpError, localDateIso };
