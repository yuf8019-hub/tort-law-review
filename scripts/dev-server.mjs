import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const publicRoot = path.join(projectRoot, 'public');
const syncModulePath = path.join(projectRoot, 'functions', 'api', 'sync.js');
const port = Number(process.env.PORT || 8788);
const host = process.env.HOST || '127.0.0.1';

async function loadSyncModule() {
  const source = await fs.readFile(syncModulePath, 'utf8');
  const dataUrl = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64');
  return import(dataUrl);
}

function createMockD1() {
  const records = new Map(); // key => {sync_hash, event_id, payload, received_at}
  return {
    prepare(sql) {
      const statement = {
        sql: sql.replace(/\s+/g, ' ').trim(),
        params: [],
        bind(...params) {
          statement.params = params;
          return statement;
        },
        async all() {
          if (statement.sql.startsWith('SELECT payload FROM events WHERE sync_hash = ?')) {
            const hash = statement.params[0];
            const rows = Array.from(records.values())
              .filter((row) => row.sync_hash === hash)
              .sort((a, b) => (a.received_at - b.received_at) || a.event_id.localeCompare(b.event_id))
              .map((row) => ({ payload: row.payload }));
            return { success: true, results: rows };
          }
          throw new Error('Unsupported all() SQL: ' + statement.sql);
        },
        async first() {
          if (statement.sql.startsWith('SELECT COUNT(*) AS total FROM events WHERE sync_hash = ?')) {
            const hash = statement.params[0];
            let total = 0;
            for (const row of records.values()) if (row.sync_hash === hash) total += 1;
            return { total };
          }
          throw new Error('Unsupported first() SQL: ' + statement.sql);
        },
        async run() {
          if (statement.sql.startsWith('INSERT OR IGNORE INTO events')) {
            const [sync_hash, event_id, payload, received_at] = statement.params;
            const key = sync_hash + '|' + event_id;
            if (!records.has(key)) records.set(key, { sync_hash, event_id, payload, received_at });
            return { success: true };
          }
          throw new Error('Unsupported run() SQL: ' + statement.sql);
        },
      };
      return statement;
    },
    async batch(statements) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
  };
}

const syncModule = await loadSyncModule();
const db = createMockD1();
const syncCodePattern = /^\/api\/sync\/?$/;

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function safeJoin(root, requestPath) {
  const clean = decodeURIComponent(requestPath.split('?')[0]);
  const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const full = path.resolve(root, rel);
  if (!full.startsWith(path.resolve(root))) return null;
  return full;
}

const server = http.createServer(async (req, res) => {
  try {
    const requestUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (syncCodePattern.test(requestUrl.pathname)) {
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (value != null) headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
      }
      const request = new Request(requestUrl, { method: req.method, headers });
      if (req.method === 'POST') {
        request.bodyUsed;
        const bodyBuffer = [];
        for await (const chunk of req) bodyBuffer.push(chunk);
        const bodyText = Buffer.concat(bodyBuffer).toString('utf8');
        const withBody = new Request(requestUrl, { method: 'POST', headers, body: bodyText });
        const context = { request: withBody, env: { DB: db } };
        const response = await syncModule.onRequestPost(context);
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(await response.text());
      } else if (req.method === 'GET') {
        const response = await syncModule.onRequestGet({ request, env: { DB: db } });
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(await response.text());
      } else {
        const response = await syncModule.onRequest({ request, env: { DB: db } });
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(await response.text());
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Method Not Allowed');
      return;
    }

    let target = safeJoin(publicRoot, requestUrl.pathname);
    if (!target) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }
    let stat = null;
    try { stat = await fs.stat(target); } catch (_) {}
    if (stat && stat.isDirectory()) target = path.join(target, 'index.html');
    try { stat = await fs.stat(target); } catch (_) { stat = null; }
    if (!stat) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const data = await fs.readFile(target);
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, {
      'content-type': mimeTypes[ext] || 'application/octet-stream',
      'cache-control': ext === '.html' ? 'no-cache' : 'no-cache',
      'service-worker-allowed': '/',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  } catch (error) {
    console.error(error);
    res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
});

server.listen(port, host, () => {
  console.log(`Dev server: http://${host}:${port}`);
});
