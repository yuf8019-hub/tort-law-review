const SYNC_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_BODY_CHARS = 512 * 1024;
const MAX_EVENTS_PER_REQUEST = 500;
const MAX_EVENTS_PER_SYNC = 50000;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export function normalizeSyncCode(input) {
  return String(input || '').replace(/[\s-]+/g, '').toUpperCase();
}

export function isValidSyncCode(input) {
  const code = normalizeSyncCode(input);
  return code.length === 16 && [...code].every((ch) => SYNC_ALPHABET.includes(ch));
}

export async function hashSyncCode(input) {
  const code = normalizeSyncCode(input);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function safeText(value, maxLength) {
  return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

export function validateAndNormalizeEvent(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '答题记录不是对象' };
  const id = safeText(raw.id, 80).trim();
  if (id.length < 6) return { ok: false, error: '答题记录缺少有效编号' };

  const article = Number(raw.article);
  if (!Number.isInteger(article) || article < 1164 || article > 1258) {
    return { ok: false, error: '法条编号超出范围' };
  }

  const ts = Number(raw.ts);
  if (!Number.isFinite(ts) || ts <= 0 || ts > 4102444800000) {
    return { ok: false, error: '答题时间无效' };
  }

  if (!Array.isArray(raw.blanks) || raw.blanks.length < 2 || raw.blanks.length > 4) {
    return { ok: false, error: '挖空数量应为 2—4 个' };
  }

  const blanks = [];
  for (const item of raw.blanks) {
    if (!item || typeof item !== 'object') return { ok: false, error: '挖空记录无效' };
    const key = safeText(item.key, 60);
    const answer = safeText(item.answer, 300);
    const chosen = safeText(item.chosen, 300);
    const correct = Boolean(item.correct);
    if (!key || !answer) return { ok: false, error: '挖空记录缺少编号或答案' };
    blanks.push({
      key,
      answer,
      chosen: chosen.slice(0, 300),
      correct,
    });
  }

  const normalized = {
    id,
    v: 1,
    article,
    ts: Math.trunc(ts),
    device: safeText(raw.device, 80),
    session: safeText(raw.session, 80),
    mode: safeText(raw.mode, 40),
    variantKey: safeText(raw.variantKey, 500),
    blanks,
    allCorrect: blanks.every((b) => b.correct),
  };

  if (JSON.stringify(normalized).length > 5000) {
    return { ok: false, error: '单条答题记录过大' };
  }
  return { ok: true, event: normalized };
}

function extractSyncCode(request) {
  const code = normalizeSyncCode(request.headers.get('x-sync-code') || '');
  return isValidSyncCode(code) ? code : null;
}

export async function onRequestGet(context) {
  try {
    const code = extractSyncCode(context.request);
    if (!code) return jsonResponse({ ok: false, error: '同步码无效' }, 400);
    if (!context.env || !context.env.DB) return jsonResponse({ ok: false, error: '服务端数据库未配置' }, 500);

    const syncHash = await hashSyncCode(code);
    const result = await context.env.DB
      .prepare('SELECT payload FROM events WHERE sync_hash = ? ORDER BY received_at ASC, event_id ASC')
      .bind(syncHash)
      .all();

    const rows = Array.isArray(result.results) ? result.results : [];
    const events = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.payload);
        if (parsed && parsed.id) events.push(parsed);
      } catch (_) {
        // Ignore malformed historical rows rather than breaking the whole sync.
      }
    }
    return jsonResponse({ ok: true, events, count: events.length, serverTime: Date.now() });
  } catch (error) {
    return jsonResponse({ ok: false, error: '读取同步数据失败' }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const code = extractSyncCode(context.request);
    if (!code) return jsonResponse({ ok: false, error: '同步码无效' }, 400);
    if (!context.env || !context.env.DB) return jsonResponse({ ok: false, error: '服务端数据库未配置' }, 500);

    const bodyText = await context.request.text();
    if (bodyText.length > MAX_BODY_CHARS) {
      return jsonResponse({ ok: false, error: '本次上传数据过大，请分批同步' }, 413);
    }

    let body;
    try {
      body = JSON.parse(bodyText);
    } catch (_) {
      return jsonResponse({ ok: false, error: '请求数据不是有效 JSON' }, 400);
    }

    if (!body || !Array.isArray(body.events)) {
      return jsonResponse({ ok: false, error: '请求缺少 events 数组' }, 400);
    }
    if (body.events.length > MAX_EVENTS_PER_REQUEST) {
      return jsonResponse({ ok: false, error: '单次最多上传 500 条答题记录' }, 413);
    }

    const normalizedEvents = [];
    for (let i = 0; i < body.events.length; i += 1) {
      const check = validateAndNormalizeEvent(body.events[i]);
      if (!check.ok) {
        return jsonResponse({ ok: false, error: `第 ${i + 1} 条记录无效：${check.error}` }, 400);
      }
      normalizedEvents.push(check.event);
    }

    const syncHash = await hashSyncCode(code);
    if (normalizedEvents.length === 0) {
      return jsonResponse({ ok: true, accepted: 0 });
    }

    const countRow = await context.env.DB
      .prepare('SELECT COUNT(*) AS total FROM events WHERE sync_hash = ?')
      .bind(syncHash)
      .first();
    const currentCount = Number(countRow && countRow.total) || 0;
    if (currentCount + normalizedEvents.length > MAX_EVENTS_PER_SYNC) {
      return jsonResponse({ ok: false, error: '该同步码的答题记录已达上限' }, 413);
    }

    const now = Date.now();
    const statements = normalizedEvents.map((event) => context.env.DB
      .prepare('INSERT OR IGNORE INTO events (sync_hash, event_id, payload, received_at) VALUES (?, ?, ?, ?)')
      .bind(syncHash, event.id, JSON.stringify(event), now));

    await context.env.DB.batch(statements);
    return jsonResponse({ ok: true, accepted: normalizedEvents.length, serverTime: now });
  } catch (error) {
    return jsonResponse({ ok: false, error: '写入同步数据失败' }, 500);
  }
}

export async function onRequest() {
  return jsonResponse({ ok: false, error: '仅支持 GET 和 POST' }, 405);
}
