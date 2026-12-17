const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../public/core.js');
const BANK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'question_bank.json'), 'utf8'));

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('题库完整：95条、每条的答案都能定位且至少有3个可挖点', () => {
  assert.equal(BANK.articles.length, 95);
  assert.equal(BANK.chapters.length, 10);
  for (const article of BANK.articles) {
    assert.ok(article.candidates.length >= 3, `法条 ${article.number} 可挖点不足`);
    assert.ok(article.maxNonOverlapping >= 2, `法条 ${article.number} 不重叠挖空不足`);
    for (const c of article.candidates) {
      assert.equal(c.options.length, 4);
      assert.equal(new Set(c.options).size, 4);
      assert.ok(c.options.includes(c.answer));
      assert.equal(article.text.slice(c.start, c.end), c.answer);
    }
  }
});

test('同一法条反复出题：每次2—4空、四选一、不重叠，且与上一次组合不同', () => {
  const rng = mulberry32(20261217);
  for (const article of BANK.articles) {
    let previous = null;
    for (let n = 0; n < 24; n += 1) {
      const variant = Core.chooseVariant(article, previous, rng);
      assert.ok(variant.blanks.length >= 2 && variant.blanks.length <= 4);
      assert.notEqual(variant.variantKey, previous ? previous.variantKey : null);
      assert.equal(new Set(variant.blanks.map((b) => b.key)).size, variant.blanks.length);
      for (let i = 0; i < variant.blanks.length; i += 1) {
        const b = variant.blanks[i];
        assert.equal(b.options.length, 4);
        assert.equal(new Set(b.options).size, 4);
        assert.ok(b.options.includes(b.answer));
        assert.equal(article.text.slice(b.start, b.end), b.answer);
        for (let j = i + 1; j < variant.blanks.length; j += 1) {
          const other = variant.blanks[j];
          assert.ok(b.end <= other.start || other.end <= b.start, `法条 ${article.number} 挖空重叠`);
        }
      }
      previous = { variantKey: variant.variantKey, blankCount: variant.blanks.length };
    }
  }
});

test('同步码生成、校验与格式化', () => {
  const codes = new Set();
  for (let i = 0; i < 100; i += 1) {
    const code = Core.generateSyncCode(16);
    assert.ok(Core.isValidSyncCode(code));
    assert.equal(Core.normalizeSyncCode(Core.formatSyncCode(code)), code);
    codes.add(code);
  }
  assert.ok(codes.size >= 99);
  assert.equal(Core.isValidSyncCode('0000-0000-0000-0000'), false);
  assert.equal(Core.normalizeSyncCode('ab2d-efgh-jklm-npqr'), 'AB2DEFGHJKLMNPQR');
});

test('错题库聚合：同一法条一张卡，按累计错空次数排序并保留具体错点', () => {
  const mk = (id, article, ts, allCorrect, blanks) => ({
    id, v: 1, article, ts, device: 'd', session: 's', mode: 'infinite', variantKey: 'v', blanks, allCorrect,
  });
  const events = [
    mk('e1', 1165, 1000, false, [
      { key: '1165-1', answer: '过错', chosen: '故意', correct: false },
      { key: '1165-2', answer: '推定', chosen: '认定', correct: false },
    ]),
    mk('e2', 1165, 2000, false, [
      { key: '1165-1', answer: '过错', chosen: '无过错', correct: false },
      { key: '1165-3', answer: '应当承担侵权责任', chosen: '应当承担侵权责任', correct: true },
    ]),
    mk('e3', 1165, 3000, true, [
      { key: '1165-1', answer: '过错', chosen: '过错', correct: true },
      { key: '1165-3', answer: '应当承担侵权责任', chosen: '应当承担侵权责任', correct: true },
    ]),
    mk('e4', 1165, 4000, true, [
      { key: '1165-1', answer: '过错', chosen: '过错', correct: true },
      { key: '1165-3', answer: '应当承担侵权责任', chosen: '应当承担侵权责任', correct: true },
    ]),
    mk('e5', 1164, 1500, false, [
      { key: '1164-1', answer: '本编', chosen: '本法', correct: false },
      { key: '1164-2', answer: '调整', chosen: '调整', correct: true },
    ]),
    mk('e6', 1170, 5000, false, [
      { key: '1170-1', answer: '危及他人人身、财产安全', chosen: '侵害他人民事权益', correct: false },
      { key: '1170-2', answer: '能够确定具体侵权人', chosen: '能够确定具体侵权人', correct: true },
    ]),
    // 重复事件不得重复计数
    mk('e5', 1164, 1500, false, [
      { key: '1164-1', answer: '本编', chosen: '本法', correct: false },
      { key: '1164-2', answer: '调整', chosen: '调整', correct: true },
    ]),
  ];
  const stats = Core.deriveStats(BANK, events);
  assert.equal(stats.totalAttempts, 6);
  assert.equal(stats.wrongArticleCount, 3);
  assert.equal(stats.totalWrongBlank, 5);
  assert.deepEqual(stats.wrongNumbers, [1165, 1170, 1164]);
  const s1165 = stats.byArticle[1165];
  assert.equal(s1165.wrongBlankTotal, 3);
  assert.equal(s1165.wrongAttempts, 2);
  assert.equal(s1165.consecutiveCorrect, 2);
  assert.equal(s1165.mastered, true);
  assert.deepEqual(s1165.wrongPoints.map((p) => [p.answer, p.count]), [['过错', 2], ['推定', 1]]);
});

test('一次答错会重置连续答对；连续答对两次才熟练', () => {
  const good = (id, ts) => ({ id, article: 1164, ts, allCorrect: true, blanks: [
    { key: '1164-1', answer: '本编', chosen: '本编', correct: true },
    { key: '1164-2', answer: '调整', chosen: '调整', correct: true },
  ]});
  const bad = (id, ts) => ({ id, article: 1164, ts, allCorrect: false, blanks: [
    { key: '1164-1', answer: '本编', chosen: '本法', correct: false },
    { key: '1164-2', answer: '调整', chosen: '调整', correct: true },
  ]});
  let stats = Core.deriveStats(BANK, [good('1', 1), good('2', 2)]);
  assert.equal(stats.byArticle[1164].mastered, true);
  stats = Core.deriveStats(BANK, [good('1', 1), good('2', 2), bad('3', 3)]);
  assert.equal(stats.byArticle[1164].consecutiveCorrect, 0);
  assert.equal(stats.byArticle[1164].mastered, false);
  stats = Core.deriveStats(BANK, [good('1', 1), bad('3', 3), good('4', 4)]);
  assert.equal(stats.byArticle[1164].consecutiveCorrect, 1);
  assert.equal(stats.byArticle[1164].mastered, false);
});

test('20题与95题队列以及无限模式不连续重复', () => {
  const rng = mulberry32(99);
  const nums = BANK.articles.map((a) => a.number);
  const q20 = Core.createSampleQueue(nums, 20, rng);
  assert.equal(q20.length, 20);
  assert.equal(new Set(q20).size, 20);
  const q95 = Core.shuffled(nums, rng);
  assert.equal(q95.length, 95);
  assert.equal(new Set(q95).size, 95);
  const stats = Core.deriveStats(BANK, []);
  let last = null;
  for (let i = 0; i < 100; i += 1) {
    const next = Core.chooseInfiniteArticle(BANK, stats, last, Date.now(), rng);
    assert.ok(nums.includes(next));
    if (last != null) assert.notEqual(next, last);
    last = next;
  }
  assert.equal(Core.chooseWrongArticle(BANK, stats, null, Date.now(), rng), null);
});

test('答题事件与备份格式校验', () => {
  const article = BANK.articles[0];
  const variant = Core.chooseVariant(article, null, mulberry32(7));
  const selections = {};
  variant.blanks.forEach((b) => { selections[b.key] = b.answer; });
  const event = Core.createAnswerEvent({ article, variant, selections, mode: 'random20', sessionId: 's', deviceId: 'd' });
  assert.equal(event.allCorrect, true);
  assert.ok(event.blanks.length >= 2 && event.blanks.length <= 4);
  const check = Core.validateBackupPayload({ format: 'tort-review-backup', events: [event] });
  assert.equal(check.ok, true);
  assert.equal(Core.validateBackupPayload({ format: 'bad', events: [] }).ok, false);
});

