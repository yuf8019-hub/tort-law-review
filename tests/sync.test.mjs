import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const Core = require('../public/core.js');
const BANK = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'question_bank.json'), 'utf8'));

async function loadSyncModule() {
  const source = fs.readFileSync(path.join(projectRoot, 'functions', 'api', 'sync.js'), 'utf8');
  const dataUrl = 'data:text/javascript;base64,' + Buffer.from(source, 'utf8').toString('base64');
  return import(dataUrl);
}

function createMockD1() {
  const records = new Map();
  return {
    prepare(sql) {
      const statement = {
        sql: sql.replace(/\s+/g, ' ').trim(),
        params: [],
        bind(...params) { statement.params = params; return statement; },
        async all() {
          if (statement.sql.startsWith('SELECT payload FROM events WHERE sync_hash = ?')) {
            const hash = statement.params[0];
            const rows = Array.from(records.values())
              .filter((r) => r.sync_hash === hash)
              .sort((a, b) => (a.received_at - b.received_at) || a.event_id.localeCompare(b.event_id))
              .map((r) => ({ payload: r.payload }));
            return { success: true, results: rows };
          }
          throw new Error('Unsupported all SQL: ' + statement.sql);
        },
        async first() {
          if (statement.sql.startsWith('SELECT COUNT(*) AS total FROM events WHERE sync_hash = ?')) {
            const hash = statement.params[0];
            let total = 0;
            for (const r of records.values()) if (r.sync_hash === hash) total += 1;
            return { total };
          }
          throw new Error('Unsupported first SQL: ' + statement.sql);
        },
        async run() {
          if (statement.sql.startsWith('INSERT OR IGNORE INTO events')) {
            const [sync_hash, event_id, payload, received_at] = statement.params;
            const key = sync_hash + '|' + event_id;
            if (!records.has(key)) records.set(key, { sync_hash, event_id, payload, received_at });
            return { success: true };
          }
          throw new Error('Unsupported run SQL: ' + statement.sql);
        },
      };
      return statement;
    },
    async batch(statements) {
      const out = [];
      for (const s of statements) out.push(await s.run());
      return out;
    },
  };
}

function makeEvent(id, article, ts, blankKey, answer, correct) {
  return {
    id,
    v: 1,
    article,
    ts,
    device: 'device-' + id,
    session: 'session-' + id,
    mode: 'random20',
    variantKey: `${article}-1|${article}-2`,
    blanks: [
      { key: blankKey, answer, chosen: correct ? answer : '错误选项', correct },
      { key: `${article}-other`, answer: '占位答案', chosen: '占位答案', correct: true },
    ],
    allCorrect: correct,
  };
}

function req(method, code, body) {
  const headers = { 'X-Sync-Code': code };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  return new Request('https://example.test/api/sync', {
    method,
    headers,
    body: body == null ? undefined : JSON.stringify(body),
  });
}

test('Cloudflare同步接口：多端上传、拉取、去重与账号隔离', async () => {
  const sync = await loadSyncModule();
  const db = createMockD1();
  const env = { DB: db };
  const codeA = Core.generateSyncCode(16);
  const codeB = Core.generateSyncCode(16);

  const e1 = makeEvent('event-a-1', 1165, 1000, '1165-1', '过错', false);
  const e2 = makeEvent('event-a-2', 1165, 2000, '1165-1', '过错', false);
  const e3 = makeEvent('event-b-1', 1170, 1500, '1170-1', '危及他人人身、财产安全', true);

  // 设备A上传两条
  let resp = await sync.onRequestPost({ request: req('POST', codeA, { events: [e1, e2] }), env });
  assert.equal(resp.status, 200);
  let data = await resp.json();
  assert.equal(data.ok, true);
  assert.equal(data.accepted, 2);

  // 设备B上传另一条，模拟离线后上传
  resp = await sync.onRequestPost({ request: req('POST', codeA, { events: [e3] }), env });
  assert.equal(resp.status, 200);

  // 重复上传相同事件，服务端去重
  resp = await sync.onRequestPost({ request: req('POST', codeA, { events: [e1] }), env });
  assert.equal(resp.status, 200);

  // 任一设备拉取，得到全部3条
  resp = await sync.onRequestGet({ request: req('GET', codeA), env });
  assert.equal(resp.status, 200);
  data = await resp.json();
  assert.equal(data.ok, true);
  assert.equal(data.events.length, 3);
  assert.deepEqual(new Set(data.events.map((e) => e.id)), new Set(['event-a-1', 'event-a-2', 'event-b-1']));

  // 另一个同步码看不到A的数据
  resp = await sync.onRequestGet({ request: req('GET', codeB), env });
  data = await resp.json();
  assert.equal(data.events.length, 0);

  // 用两台设备各自拿到的数据合并后，错误次数：1165-1错2次，只生成一条错题卡
  const merged = Core.mergeEvents(data.events, data.events);
  const stats = Core.deriveStats(BANK, merged);
  assert.equal(stats.byArticle[1165].wrongBlankTotal, 0);
  const combined = Core.deriveStats(BANK, [e1, e2, e3]);
  assert.equal(combined.wrongNumbers.length, 1);
  assert.equal(combined.byArticle[1165].wrongBlankTotal, 2);
  assert.equal(combined.byArticle[1165].wrongAttempts, 2);
  assert.equal(combined.byArticle[1165].wrongPoints[0].count, 2);
});

test('Cloudflare同步接口：拒绝无效同步码和无效事件', async () => {
  const sync = await loadSyncModule();
  const db = createMockD1();
  const env = { DB: db };

  let resp = await sync.onRequestGet({ request: req('GET', '0000-0000-0000-0000'), env });
  assert.equal(resp.status, 400);

  const code = Core.generateSyncCode(16);
  const invalid = { id: 'bad', article: 9999, ts: 123, blanks: [] };
  resp = await sync.onRequestPost({ request: req('POST', code, { events: [invalid] }), env });
  assert.equal(resp.status, 400);
});
