(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TortCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SYNC_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const DAY_MS = 24 * 60 * 60 * 1000;

  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto) return globalThis.crypto;
    throw new Error('当前环境缺少安全随机数支持');
  }

  function randomBytes(length) {
    const out = new Uint8Array(length);
    getCrypto().getRandomValues(out);
    return out;
  }

  function uuid() {
    const c = getCrypto();
    if (typeof c.randomUUID === 'function') return c.randomUUID();
    const b = randomBytes(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function randomInt(min, max, rng) {
    if (max < min) throw new Error('randomInt range invalid');
    const r = rng ? rng() : Math.random();
    return min + Math.floor(r * (max - min + 1));
  }

  function shuffleInPlace(items, rng) {
    const rand = rng || Math.random;
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  function shuffled(items, rng) {
    return shuffleInPlace(items.slice(), rng);
  }

  function normalizeSyncCode(input) {
    return String(input || '').replace(/[\s-]+/g, '').toUpperCase();
  }

  function isValidSyncCode(input) {
    const code = normalizeSyncCode(input);
    return code.length === 16 && [...code].every((ch) => SYNC_ALPHABET.includes(ch));
  }

  function formatSyncCode(input) {
    const code = normalizeSyncCode(input);
    return code.replace(/(.{4})(?=.)/g, '$1-');
  }

  function generateSyncCode(length) {
    const target = length || 16;
    let code = '';
    while (code.length < target) {
      const bytes = randomBytes(target * 2);
      for (const byte of bytes) {
        if (byte < 256 - (256 % SYNC_ALPHABET.length)) {
          code += SYNC_ALPHABET[byte % SYNC_ALPHABET.length];
          if (code.length === target) break;
        }
      }
    }
    return code;
  }

  function combinations(items, k) {
    const result = [];
    const current = [];
    function walk(start) {
      if (current.length === k) {
        result.push(current.slice());
        return;
      }
      for (let i = start; i <= items.length - (k - current.length); i += 1) {
        current.push(items[i]);
        walk(i + 1);
        current.pop();
      }
    }
    walk(0);
    return result;
  }

  function intervalsOverlap(a, b) {
    return !(a.end <= b.start || b.end <= a.start);
  }

  function blankVariantKey(combo) {
    return combo.slice().sort((a, b) => a.start - b.start).map((c) => c.key).join('|');
  }

  function chooseVariant(article, previous, rng) {
    const rand = rng || Math.random;
    const candidates = article.candidates || [];
    if (candidates.length < 2) throw new Error(`法条 ${article.number} 可挖空点不足`);
    const maxK = Math.min(4, candidates.length);

    const allOptions = [];
    for (let k = 2; k <= maxK; k += 1) {
      for (const combo of combinations(candidates, k)) {
        let overlap = false;
        for (let i = 0; i < combo.length; i += 1) {
          for (let j = i + 1; j < combo.length; j += 1) {
            if (intervalsOverlap(combo[i], combo[j])) {
              overlap = true;
              break;
            }
          }
          if (overlap) break;
        }
        if (!overlap) {
          allOptions.push({ k, combo, key: blankVariantKey(combo) });
        }
      }
    }

    if (!allOptions.length) throw new Error(`法条 ${article.number} 无法生成题目`);

    const previousKey = previous ? previous.variantKey : null;
    const fresh = allOptions.filter((item) => item.key !== previousKey);
    let pool = fresh.length ? fresh : allOptions;

    if (previous && previous.blankCount && rand() < 0.65) {
      const varied = pool.filter((item) => item.k !== previous.blankCount);
      if (varied.length) pool = varied;
    }

    const picked = pool[randomInt(0, pool.length - 1, rand)];
    const chosen = picked.combo.slice().sort((a, b) => a.start - b.start);
    const blanks = chosen.map((c) => ({
      key: c.key,
      answer: c.answer,
      options: shuffled(c.options || [c.answer], rand),
      start: c.start,
      end: c.end,
    }));

    return {
      variantKey: blankVariantKey(chosen),
      blankCount: blanks.length,
      blanks,
    };
  }

  function compareEvents(a, b) {
    if (a.ts !== b.ts) return (Number(a.ts) || 0) - (Number(b.ts) || 0);
    return String(a.id || '').localeCompare(String(b.id || ''));
  }

  function mergeEvents(existing, incoming) {
    const map = new Map();
    for (const event of existing || []) {
      if (event && event.id) map.set(event.id, event);
    }
    for (const event of incoming || []) {
      if (event && event.id && !map.has(event.id)) map.set(event.id, event);
    }
    return Array.from(map.values()).sort(compareEvents);
  }

  function emptyArticleStats() {
    return {
      attempts: 0,
      correctAttempts: 0,
      wrongAttempts: 0,
      wrongBlankTotal: 0,
      consecutiveCorrect: 0,
      mastered: false,
      practiced: false,
      lastAttemptTs: 0,
      lastWrongTs: 0,
      blankErrors: {},
      lastVariant: null,
    };
  }

  function deriveStats(bank, events) {
    const articles = (bank && bank.articles) || [];
    const validNumbers = new Set(articles.map((a) => a.number));
    const sorted = mergeEvents([], (events || []).filter((e) => e && validNumbers.has(Number(e.article))));
    const byArticle = {};
    for (const article of articles) byArticle[article.number] = emptyArticleStats();

    let totalWrongBlank = 0;
    for (const event of sorted) {
      const number = Number(event.article);
      const stats = byArticle[number];
      const blanks = Array.isArray(event.blanks) ? event.blanks : [];
      const allCorrect = typeof event.allCorrect === 'boolean'
        ? event.allCorrect
        : blanks.length > 0 && blanks.every((b) => b.correct === true);
      const ts = Number(event.ts) || 0;

      stats.attempts += 1;
      stats.practiced = true;
      if (ts > stats.lastAttemptTs) stats.lastAttemptTs = ts;

      if (allCorrect) {
        stats.correctAttempts += 1;
        stats.consecutiveCorrect += 1;
      } else {
        stats.wrongAttempts += 1;
        stats.consecutiveCorrect = 0;
        if (ts > stats.lastWrongTs) stats.lastWrongTs = ts;
      }

      for (const blank of blanks) {
        if (!blank || blank.correct === true) continue;
        const key = String(blank.key || 'unknown');
        const answer = String(blank.answer || '');
        if (!stats.blankErrors[key]) {
          stats.blankErrors[key] = { key, answer, count: 0, lastWrongTs: 0 };
        }
        stats.blankErrors[key].count += 1;
        if (ts > stats.blankErrors[key].lastWrongTs) stats.blankErrors[key].lastWrongTs = ts;
        stats.wrongBlankTotal += 1;
        totalWrongBlank += 1;
      }

      stats.mastered = stats.consecutiveCorrect >= 2;
      stats.lastVariant = {
        variantKey: event.variantKey || '',
        blankCount: blanks.length,
      };
    }

    let practicedCount = 0;
    let masteredCount = 0;
    const wrongNumbers = [];
    const chapterMap = new Map();
    for (const chapter of (bank && bank.chapters) || []) {
      chapterMap.set(chapter.index, {
        index: chapter.index,
        no: chapter.no,
        title: chapter.title,
        total: 0,
        practiced: 0,
        mastered: 0,
        wrongArticles: 0,
      });
    }

    for (const article of articles) {
      const stats = byArticle[article.number];
      if (stats.attempts > 0) practicedCount += 1;
      if (stats.mastered) masteredCount += 1;
      if (stats.wrongBlankTotal > 0) wrongNumbers.push(article.number);

      stats.wrongPoints = Object.values(stats.blankErrors).sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        if (b.lastWrongTs !== a.lastWrongTs) return b.lastWrongTs - a.lastWrongTs;
        return a.key.localeCompare(b.key);
      });

      const chapter = chapterMap.get(article.chapterIndex);
      if (chapter) {
        chapter.total += 1;
        if (stats.practiced) chapter.practiced += 1;
        if (stats.mastered) chapter.mastered += 1;
        if (stats.wrongBlankTotal > 0) chapter.wrongArticles += 1;
      }
    }

    wrongNumbers.sort((na, nb) => {
      const a = byArticle[na];
      const b = byArticle[nb];
      if (b.wrongBlankTotal !== a.wrongBlankTotal) return b.wrongBlankTotal - a.wrongBlankTotal;
      if (b.wrongAttempts !== a.wrongAttempts) return b.wrongAttempts - a.wrongAttempts;
      if (b.lastWrongTs !== a.lastWrongTs) return b.lastWrongTs - a.lastWrongTs;
      return na - nb;
    });

    return {
      byArticle,
      totalAttempts: sorted.length,
      practicedCount,
      masteredCount,
      totalWrongBlank,
      wrongArticleCount: wrongNumbers.length,
      wrongNumbers,
      chapters: Array.from(chapterMap.values()),
      sortedEvents: sorted,
    };
  }

  function weightedPick(numbers, weightFn, rng) {
    if (!numbers.length) return null;
    const rand = rng || Math.random;
    const weights = numbers.map((n) => Math.max(0.0001, Number(weightFn(n)) || 0));
    const total = weights.reduce((a, b) => a + b, 0);
    let roll = rand() * total;
    for (let i = 0; i < numbers.length; i += 1) {
      roll -= weights[i];
      if (roll <= 0) return numbers[i];
    }
    return numbers[numbers.length - 1];
  }

  function chooseInfiniteArticle(bank, stats, lastArticle, now, rng) {
    const all = bank.articles.map((a) => a.number);
    const pool = all.length > 1 ? all.filter((n) => n !== lastArticle) : all;
    return weightedPick(pool, (n) => {
      const s = stats.byArticle[n];
      const days = s.lastAttemptTs ? Math.min(30, Math.max(0, (now - s.lastAttemptTs) / DAY_MS)) : 30;
      return 1 + s.wrongBlankTotal * 3 + (s.mastered ? 0.2 : 1) + days * 0.5;
    }, rng);
  }

  function chooseWrongArticle(bank, stats, lastArticle, now, rng) {
    const all = stats.wrongNumbers.slice();
    if (!all.length) return null;
    const pool = all.length > 1 ? all.filter((n) => n !== lastArticle) : all;
    return weightedPick(pool, (n) => {
      const s = stats.byArticle[n];
      const days = s.lastAttemptTs ? Math.min(30, Math.max(0, (now - s.lastAttemptTs) / DAY_MS)) : 30;
      return 1 + s.wrongBlankTotal * 4 + s.wrongAttempts + days * 0.4;
    }, rng);
  }

  function createSampleQueue(articleNumbers, count, rng) {
    return shuffled(articleNumbers, rng).slice(0, count);
  }

  function createAnswerEvent(options) {
    const article = options.article;
    const variant = options.variant;
    const selections = options.selections || {};
    const blanks = variant.blanks.map((blank) => {
      const chosen = selections[blank.key] == null ? '' : String(selections[blank.key]);
      return {
        key: blank.key,
        answer: blank.answer,
        chosen,
        correct: chosen === blank.answer,
      };
    });
    return {
      id: uuid(),
      v: 1,
      article: article.number,
      ts: options.ts || Date.now(),
      device: options.deviceId || 'unknown',
      session: options.sessionId || 'single',
      mode: options.mode || 'infinite',
      variantKey: variant.variantKey,
      blanks,
      allCorrect: blanks.length > 0 && blanks.every((b) => b.correct),
    };
  }

  function validateBackupPayload(payload) {
    if (!payload || typeof payload !== 'object') return { ok: false, error: '备份文件格式不正确' };
    if (payload.format !== 'tort-review-backup') return { ok: false, error: '不是本程序的备份文件' };
    if (!Array.isArray(payload.events)) return { ok: false, error: '备份文件缺少答题记录' };
    const events = payload.events.filter((e) => {
      if (!e || typeof e.id !== 'string' || e.id.length < 6) return false;
      const n = Number(e.article);
      if (!Number.isInteger(n) || n < 1164 || n > 1258) return false;
      if (!Number.isFinite(Number(e.ts))) return false;
      if (!Array.isArray(e.blanks) || e.blanks.length < 2 || e.blanks.length > 4) return false;
      return e.blanks.every((b) => b && typeof b.key === 'string' && typeof b.answer === 'string');
    });
    if (events.length !== payload.events.length) {
      return { ok: false, error: '备份文件中包含无法识别的答题记录' };
    }
    return { ok: true, events };
  }

  return {
    SYNC_ALPHABET,
    DAY_MS,
    uuid,
    randomInt,
    shuffleInPlace,
    shuffled,
    normalizeSyncCode,
    isValidSyncCode,
    formatSyncCode,
    generateSyncCode,
    combinations,
    intervalsOverlap,
    chooseVariant,
    compareEvents,
    mergeEvents,
    deriveStats,
    weightedPick,
    chooseInfiniteArticle,
    chooseWrongArticle,
    createSampleQueue,
    createAnswerEvent,
    validateBackupPayload,
  };
});
