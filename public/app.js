(function () {
  'use strict';

  const BANK = window.TORT_QUESTION_BANK;
  const Core = window.TortCore;
  if (!BANK || !Core) {
    document.body.innerHTML = '<div style="padding:32px;font-family:sans-serif">程序数据加载失败，请刷新重试。</div>';
    return;
  }

  const SETTINGS_KEY = 'tort_review_v1_settings';
  const EVENTS_PREFIX = 'tort_review_v1_events_';
  const SYNCED_PREFIX = 'tort_review_v1_synced_';
  const MODE_META = {
    random20: { title: '20 题训练', desc: '从 95 条中随机抽取 20 条，不重复。' },
    all95: { title: '95 题全练', desc: '95 条全部出现，随机打乱顺序。' },
    infinite: { title: '无限模式', desc: '按错题次数和最近练习时间优先抽题，避免连续重复。' },
    wrong: { title: '错题重练', desc: '只练有历史错题记录的法条，优先高错题次数。' },
  };

  const mainContent = document.getElementById('mainContent');
  const modalRoot = document.getElementById('modalRoot');
  const syncPill = document.getElementById('syncPill');
  const syncPillText = document.getElementById('syncPillText');
  const mainNav = document.getElementById('mainNav');
  const brandHome = document.getElementById('brandHome');
  const toastEl = document.getElementById('toast');

  const state = {
    settings: loadSettings(),
    events: [],
    syncedIds: new Set(),
    stats: Core.deriveStats(BANK, []),
    view: 'home',
    practice: null,
    sync: { status: 'idle', message: '' },
    syncInFlight: false,
    lastSyncAttempt: 0,
    toastTimer: null,
    modal: null,
    profileShowCode: false,
    recite: { search: '', chapter: 'all' },
  };

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (_) {
      showToast('本地存储空间不足，请导出备份后清理浏览器数据');
      return false;
    }
  }

  function loadSettings() {
    const saved = readJson(SETTINGS_KEY, {});
    return {
      syncCode: typeof saved.syncCode === 'string' ? saved.syncCode : '',
      deviceId: typeof saved.deviceId === 'string' ? saved.deviceId : '',
      lastSyncAt: Number(saved.lastSyncAt) || 0,
    };
  }

  function saveSettings() {
    writeJson(SETTINGS_KEY, state.settings);
  }

  function profileEventsKey(code) {
    return EVENTS_PREFIX + Core.normalizeSyncCode(code);
  }

  function profileSyncedKey(code) {
    return SYNCED_PREFIX + Core.normalizeSyncCode(code);
  }

  function loadProfile() {
    const code = state.settings.syncCode;
    if (!code) {
      state.events = [];
      state.syncedIds = new Set();
      return;
    }
    const rawEvents = readJson(profileEventsKey(code), []);
    state.events = Array.isArray(rawEvents) ? rawEvents.filter((e) => e && e.id && Number.isFinite(Number(e.ts))) : [];
    const rawSynced = readJson(profileSyncedKey(code), []);
    state.syncedIds = new Set(Array.isArray(rawSynced) ? rawSynced : []);
  }

  function saveProfile() {
    const code = state.settings.syncCode;
    if (!code) return;
    writeJson(profileEventsKey(code), state.events);
    writeJson(profileSyncedKey(code), Array.from(state.syncedIds));
  }

  function recomputeStats() {
    state.stats = Core.deriveStats(BANK, state.events);
  }

  function pendingCount() {
    let count = 0;
    for (const event of state.events) {
      if (!state.syncedIds.has(event.id)) count += 1;
    }
    return count;
  }

  function articleByNumber(number) {
    return BANK.articles.find((a) => a.number === Number(number));
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDateTime(ts) {
    if (!ts) return '尚未同步';
    try {
      return new Intl.DateTimeFormat('zh-CN', {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(new Date(ts));
    } catch (_) {
      return new Date(ts).toLocaleString();
    }
  }

  function formatShortTime(ts) {
    if (!ts) return '';
    try {
      return new Intl.DateTimeFormat('zh-CN', {
        hour: '2-digit', minute: '2-digit', hour12: false,
      }).format(new Date(ts));
    } catch (_) {
      return '';
    }
  }

  function showToast(message, duration = 2200) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add('show');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toastEl.classList.remove('show'), duration);
  }

  function masteryBadge(articleNumber, compact = false) {
    const s = state.stats.byArticle[articleNumber];
    if (!s || !s.mastered) return '';
    return `<span class="badge badge-mastered">${compact ? '熟练' : '熟练 · 连续答对 2 次'}</span>`;
  }

  function wrongBadge(articleNumber) {
    const s = state.stats.byArticle[articleNumber];
    if (!s || s.wrongBlankTotal <= 0) return '';
    return `<span class="badge badge-wrong">错 ${s.wrongBlankTotal} 次</span>`;
  }

  function allArticleNumbers() {
    return BANK.articles.map((a) => a.number);
  }

  function syncStatusLabel() {
    if (!state.settings.syncCode) return '未设置同步码';
    if (state.sync.status === 'syncing') return '同步中…';
    if (state.sync.status === 'ok') return `已同步 ${formatShortTime(state.settings.lastSyncAt)}`;
    if (state.sync.status === 'offline') return '离线 · 已保存';
    if (state.sync.status === 'local') return '本地模式';
    if (state.sync.status === 'error') return '同步异常';
    const pending = pendingCount();
    return pending > 0 ? `待同步 ${pending}` : '已保存本机';
  }

  function renderSyncPill() {
    if (!syncPill || !syncPillText) return;
    const label = syncStatusLabel();
    syncPillText.textContent = label;
    const cls = state.sync.status === 'ok' ? 'sync-ok'
      : state.sync.status === 'syncing' ? 'sync-syncing'
        : state.sync.status === 'offline' ? 'sync-offline'
          : state.sync.status === 'error' ? 'sync-error'
            : state.sync.status === 'local' ? 'sync-local' : 'sync-pending';
    syncPill.className = 'sync-pill ' + cls;
    syncPill.setAttribute('aria-label', '同步状态：' + label);
  }

  function setSyncStatus(status, message) {
    state.sync.status = status;
    state.sync.message = message || '';
    renderSyncPill();
  }

  function apiEndpoint() {
    try {
      return new URL('api/sync', window.location.href).href;
    } catch (_) {
      return '/api/sync';
    }
  }

  function isFileMode() {
    return window.location.protocol === 'file:';
  }

  async function syncNow(options = {}) {
    const silent = Boolean(options.silent);
    const force = Boolean(options.force);
    if (!state.settings.syncCode || !Core.isValidSyncCode(state.settings.syncCode)) return;
    if (isFileMode()) {
      setSyncStatus('local', '本地模式');
      return;
    }
    if (!navigator.onLine) {
      setSyncStatus('offline', '当前离线');
      if (!silent) showToast('当前离线，进度已保存在本机，联网后会自动同步');
      return;
    }
    const now = Date.now();
    if (!force && now - state.lastSyncAttempt < 1200) return;
    if (state.syncInFlight) return;

    state.syncInFlight = true;
    state.lastSyncAttempt = now;
    setSyncStatus('syncing', '');
    const code = Core.normalizeSyncCode(state.settings.syncCode);
    let gotServer = false;

    try {
      const headers = { 'X-Sync-Code': code };
      const getResp = await fetch(apiEndpoint(), { method: 'GET', headers, cache: 'no-store' });
      if (getResp.status === 404) {
        setSyncStatus('local', '本地模式');
        if (!silent) showToast('云同步服务尚未部署，当前按本地模式使用');
        return;
      }
      if (!getResp.ok) throw new Error('GET ' + getResp.status);
      const getData = await getResp.json();
      if (!getData || !getData.ok) throw new Error(getData && getData.error ? getData.error : '同步服务返回异常');
      gotServer = true;

      const localSnapshot = state.events.slice();
      const serverEvents = Array.isArray(getData.events) ? getData.events : [];
      const serverIds = new Set(serverEvents.map((e) => e.id));
      const mergedForUpload = Core.mergeEvents(localSnapshot, serverEvents);
      const toUpload = mergedForUpload.filter((e) => !serverIds.has(e.id));
      const uploadedIds = new Set();

      for (let i = 0; i < toUpload.length; i += 200) {
        const chunk = toUpload.slice(i, i + 200);
        const postResp = await fetch(apiEndpoint(), {
          method: 'POST',
          headers: { 'X-Sync-Code': code, 'Content-Type': 'application/json' },
          body: JSON.stringify({ events: chunk }),
        });
        if (!postResp.ok) {
          let msg = 'POST ' + postResp.status;
          try {
            const err = await postResp.json();
            if (err && err.error) msg = err.error;
          } catch (_) {}
          throw new Error(msg);
        }
        chunk.forEach((e) => uploadedIds.add(e.id));
      }

      state.events = Core.mergeEvents(state.events, serverEvents);
      for (const id of serverIds) state.syncedIds.add(id);
      for (const id of uploadedIds) state.syncedIds.add(id);
      state.settings.lastSyncAt = Date.now();
      saveSettings();
      saveProfile();
      recomputeStats();
      setSyncStatus('ok', '');
      if (!silent) showToast('已同步到云端，多端进度已合并');

      if (state.view !== 'practice' && state.view !== 'recite') {
        renderApp();
      }
      if (pendingCount() > 0) {
        setTimeout(() => syncNow({ silent: true, force: true }), 900);
      }
    } catch (error) {
      if (navigator.onLine === false) {
        setSyncStatus('offline', '');
      } else if (!gotServer) {
        setSyncStatus('error', error.message || '无法连接同步服务');
      } else {
        setSyncStatus('error', error.message || '同步失败');
      }
      if (!silent) showToast('同步暂未完成：' + (error.message || '请稍后重试'));
    } finally {
      state.syncInFlight = false;
    }
  }

  let syncSchedule = null;
  function scheduleSync() {
    if (syncSchedule) clearTimeout(syncSchedule);
    syncSchedule = setTimeout(() => syncNow({ silent: true }), 650);
  }

  async function copyText(text, successMessage = '已复制') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.focus();
        area.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(area);
        if (!ok) throw new Error('copy failed');
      }
      showToast(successMessage);
    } catch (_) {
      showToast('复制失败，请手动选择文本复制');
    }
  }

  function paragraphsHtml(article) {
    return article.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('');
  }

  function currentMasteryBadgeForPractice(article) {
    return masteryBadge(article.number);
  }

  function renderHome() {
    const s = state.stats;
    const practicedPct = Math.round((s.practicedCount / BANK.meta.articleCount) * 100);
    const wrongCount = s.wrongArticleCount;
    const pending = pendingCount();
    const syncNote = isFileMode() || state.sync.status === 'local'
      ? '本机记录'
      : pending > 0 ? '联网后自动合并' : '本机进度已保存';

    const chapterRows = s.chapters.map((ch) => {
      const pct = ch.total ? Math.round((ch.practiced / ch.total) * 100) : 0;
      return `
        <div class="chapter-progress-row">
          <div class="chapter-name">${escapeHtml(ch.no)}　${escapeHtml(ch.title)}</div>
          <div class="chapter-numbers">已练 ${ch.practiced}/${ch.total} · 熟练 ${ch.mastered}</div>
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>`;
    }).join('');

    return `
      <section class="home-view">
        <div class="hero-card">
          <div class="hero-kicker">民法典 · 第七编 侵权责任</div>
          <h1 class="hero-title">把 95 条法条真正记下来</h1>
          <p class="hero-text">每条法条随机挖空 2—4 处，每空四选一；错题按法条合并，手机、电脑、平板自动同步。</p>
          <div class="hero-chips">
            <span class="hero-chip">共 95 条</span>
            <span class="hero-chip">每次 2—4 空</span>
            <span class="hero-chip">连续 2 次全对标熟练</span>
            <span class="hero-chip">多端自动合并</span>
          </div>
        </div>

        <div class="stats-grid">
          <div class="stat-card">
            <div class="stat-label">已练法条</div>
            <div class="stat-value">${s.practicedCount}<span style="font-size:15px;color:var(--muted)"> / 95</span></div>
            <div class="stat-note">完成度 ${practicedPct}%</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">熟练法条</div>
            <div class="stat-value">${s.masteredCount}</div>
            <div class="stat-note">连续全部答对 2 次</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">累计错空</div>
            <div class="stat-value">${s.totalWrongBlank}</div>
            <div class="stat-note">${wrongCount} 条法条有错题</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">答题记录</div>
            <div class="stat-value">${s.totalAttempts}</div>
            <div class="stat-note">${escapeHtml(syncNote)}</div>
          </div>
        </div>

        <div class="section-heading">
          <h2>开始练习</h2>
          <span class="hint">一条法条一张卡 · 2—4 个空</span>
        </div>
        <div class="mode-grid">
          <button type="button" class="mode-card" data-action="start-mode" data-mode="random20">
            <div class="mode-icon">20</div>
            <div><div class="mode-title">20 题训练</div><div class="mode-desc">从 95 条中随机抽取 20 条，不重复。</div></div>
          </button>
          <button type="button" class="mode-card blue" data-action="start-mode" data-mode="all95">
            <div class="mode-icon">95</div>
            <div><div class="mode-title">95 题全练</div><div class="mode-desc">95 条全部出现，随机打乱顺序。</div></div>
          </button>
          <button type="button" class="mode-card green" data-action="start-mode" data-mode="infinite">
            <div class="mode-icon">∞</div>
            <div><div class="mode-title">无限模式</div><div class="mode-desc">优先抽错题较多、较久没练的法条，避免连续重复。</div></div>
          </button>
          <button type="button" class="mode-card amber" data-action="start-mode" data-mode="wrong">
            <div class="mode-icon">!</div>
            <div><div class="mode-title">错题重练</div><div class="mode-desc">${wrongCount ? `当前有 ${wrongCount} 条法条有错题记录。` : '还没有错题记录，先去练一组吧。'}</div></div>
          </button>
        </div>

        <div class="section-heading">
          <h2>章节进度</h2>
          <span class="hint">已练 / 熟练</span>
        </div>
        <div class="chapter-list">${chapterRows}</div>
      </section>
    `;
  }

  function renderRecite() {
    const chapterOptions = ['<option value="all">全部章节</option>']
      .concat(BANK.chapters.map((c) => `<option value="${c.index}">${escapeHtml(c.no)}　${escapeHtml(c.title)}</option>`))
      .join('');

    const chapterHtml = BANK.chapters.map((chapter) => {
      const articles = BANK.articles.filter((a) => a.chapterIndex === chapter.index);
      const articleHtml = articles.map((a) => {
        const badges = [masteryBadge(a.number, true), wrongBadge(a.number)].filter(Boolean).join(' ');
        return `
          <article class="recite-article" data-article="${a.number}">
            <div class="recite-article-head">
              <div class="recite-num">${escapeHtml(a.numberCn)} ${badges}</div>
              <div class="article-actions">
                <button type="button" class="icon-btn" data-action="copy-article" data-article="${a.number}">复制</button>
              </div>
            </div>
            <div class="recite-text">${paragraphsHtml(a)}</div>
          </article>`;
      }).join('');
      return `
        <details class="chapter-block" data-chapter="${chapter.index}" ${chapter.index === 1 ? 'open' : ''}>
          <summary>
            <span class="chapter-title-wrap">${escapeHtml(chapter.no)}　${escapeHtml(chapter.title)} <span class="chapter-badge">${articles.length} 条</span></span>
          </summary>
          <div class="recite-list">${articleHtml}</div>
        </details>`;
    }).join('');

    return `
      <section class="recite-view">
        <div class="page-title-row">
          <div>
            <div class="page-eyebrow">法条原文</div>
            <h1 class="page-title">背诵模式</h1>
            <p class="page-description">查看全部 95 条法条原文，可搜索法条编号或关键词，也可复制单条或全部法条。</p>
          </div>
        </div>
        <div class="recite-controls">
          <input id="reciteSearch" class="search-box" type="search" placeholder="搜索条号或关键词，例如：过错、连带责任、1254" autocomplete="off">
          <select id="reciteChapter" class="select-box" aria-label="按章筛选">${chapterOptions}</select>
        </div>
        <div class="recite-actions">
          <div class="recite-count" id="reciteCount">显示 95 / 95 条</div>
          <div class="btn-row">
            <button type="button" class="btn btn-secondary btn-small" data-action="expand-all">展开全部</button>
            <button type="button" class="btn btn-secondary btn-small" data-action="collapse-all">收起全部</button>
            <button type="button" class="btn btn-primary btn-small" data-action="copy-all">复制全部法条</button>
          </div>
        </div>
        <div id="reciteChapters">${chapterHtml}</div>
      </section>
    `;
  }

  function applyReciteFilter() {
    const searchEl = document.getElementById('reciteSearch');
    const chapterEl = document.getElementById('reciteChapter');
    const countEl = document.getElementById('reciteCount');
    if (!searchEl || !chapterEl || !countEl) return;
    const q = searchEl.value.trim().toLowerCase();
    const chapterFilter = chapterEl.value;
    let visibleCount = 0;
    document.querySelectorAll('#reciteChapters .chapter-block').forEach((details) => {
      const chapterIndex = Number(details.dataset.chapter);
      let chapterVisible = 0;
      details.querySelectorAll('.recite-article').forEach((card) => {
        const article = articleByNumber(card.dataset.article);
        const haystack = `${article.number} ${article.numberCn} ${article.chapterNo} ${article.chapterTitle} ${article.text}`.toLowerCase();
        const chapterOk = chapterFilter === 'all' || chapterIndex === Number(chapterFilter);
        const textOk = !q || haystack.includes(q);
        const show = chapterOk && textOk;
        card.classList.toggle('hidden', !show);
        if (show) chapterVisible += 1;
      });
      details.classList.toggle('hidden', chapterVisible === 0);
      if (q || chapterFilter !== 'all') details.open = chapterVisible > 0;
      visibleCount += chapterVisible;
    });
    countEl.textContent = `显示 ${visibleCount} / ${BANK.meta.articleCount} 条`;
  }

  function renderWrong() {
    const s = state.stats;
    if (!s.wrongNumbers.length) {
      return `
        <section class="wrong-view">
          <div class="page-title-row">
            <div>
              <div class="page-eyebrow">错题本</div>
              <h1 class="page-title">错题本</h1>
            </div>
          </div>
          <div class="card empty-state">
            <div class="empty-mark">✓</div>
            <h2 class="empty-title">还没有错题记录</h2>
            <p class="empty-text">完成任意一组练习后，答错的法条会自动出现在这里。同一条法条始终只保留一张错题卡。</p>
            <div class="btn-row" style="justify-content:center;margin-top:18px">
              <button type="button" class="btn btn-primary" data-action="go-home">去练习</button>
            </div>
          </div>
        </section>`;
    }

    const cards = s.wrongNumbers.map((number, index) => {
      const article = articleByNumber(number);
      const stats = s.byArticle[number];
      const points = stats.wrongPoints.map((point) =>
        `<span class="wrong-point">${escapeHtml(point.answer)} <span class="wrong-point-count">×${point.count}</span></span>`
      ).join('');
      return `
        <article class="wrong-card">
          <div class="wrong-card-head">
            <div class="wrong-title-wrap">
              <span class="wrong-rank">${index + 1}</span>
              <div>
                <div class="wrong-title">${escapeHtml(article.numberCn)}</div>
                <div class="small-muted">${escapeHtml(article.chapterNo)}　${escapeHtml(article.chapterTitle)}</div>
              </div>
            </div>
            <div class="article-badges">${masteryBadge(number, true)}</div>
          </div>
          <div class="wrong-metrics">
            <span class="badge badge-wrong">累计错空 ${stats.wrongBlankTotal} 次</span>
            <span class="badge badge-neutral">答错 ${stats.wrongAttempts} 次</span>
            <span class="badge badge-neutral">练过 ${stats.attempts} 次</span>
          </div>
          <div class="wrong-points">${points || '<span class="small-muted">暂无具体错空信息</span>'}</div>
          <details class="wrong-details">
            <summary>查看法条原文</summary>
            <div class="wrong-detail-text">${paragraphsHtml(article)}</div>
          </details>
        </article>`;
    }).join('');

    return `
      <section class="wrong-view">
        <div class="page-title-row">
          <div>
            <div class="page-eyebrow">错题本</div>
            <h1 class="page-title">错题本</h1>
            <p class="page-description">按法条合并，同一法条只有一张卡；默认按累计错空次数从高到低排列。</p>
          </div>
        </div>
        <div class="wrong-toolbar">
          <div class="wrong-summary">有错法条 ${s.wrongArticleCount} 条 · 累计错空 ${s.totalWrongBlank} 次</div>
          <button type="button" class="btn btn-primary btn-small" data-action="start-wrong">开始错题重练</button>
        </div>
        ${cards}
      </section>
    `;
  }

  function renderProfile() {
    const code = state.settings.syncCode;
    const formatted = code ? Core.formatSyncCode(code) : '未设置';
    const masked = code ? '••••-••••-••••-••••' : '未设置';
    const pending = pendingCount();
    const statusText = !code ? '未设置同步码'
      : state.sync.status === 'syncing' ? '正在同步…'
        : state.sync.status === 'ok' ? `已同步（上次：${formatDateTime(state.settings.lastSyncAt)}）`
          : state.sync.status === 'offline' ? '当前离线，答题记录已保存在本机'
            : state.sync.status === 'local' ? '本地模式：当前网页未连接云同步服务'
              : state.sync.status === 'error' ? `同步异常：${state.sync.message || '请检查网络或重新部署'}`
                : `等待同步（待同步 ${pending} 条）`;

    return `
      <section class="profile-view">
        <div class="page-title-row">
          <div>
            <div class="page-eyebrow">同步与备份</div>
            <h1 class="page-title">我的</h1>
            <p class="page-description">同一个同步码在手机、电脑、平板之间自动合并进度；朋友请使用她自己的同步码。</p>
          </div>
        </div>
        <div class="profile-grid">
          <div class="card profile-card">
            <h3>我的同步码</h3>
            <div class="code-display">
              <div class="code-value" id="profileCodeValue">${escapeHtml(state.profileShowCode ? formatted : masked)}</div>
              <div class="btn-row">
                <button type="button" class="btn btn-secondary btn-small" data-action="toggle-code">${state.profileShowCode ? '隐藏' : '显示'}</button>
                <button type="button" class="btn btn-primary btn-small" data-action="copy-code">复制</button>
              </div>
            </div>
            <p class="code-note">同步码是读取你答题进度的凭证。请妥善保存，不要发到公开群聊中。朋友打开同一个网址后，点击“新建我的进度”生成她自己的同步码即可。</p>
            <div class="kv-list">
              <div class="kv-row"><span class="kv-key">同步状态</span><span class="kv-val">${escapeHtml(statusText)}</span></div>
              <div class="kv-row"><span class="kv-key">待同步记录</span><span class="kv-val">${pending} 条</span></div>
              <div class="kv-row"><span class="kv-key">本机答题记录</span><span class="kv-val">${state.events.length} 条</span></div>
              <div class="kv-row"><span class="kv-key">已练法条</span><span class="kv-val">${state.stats.practicedCount} / 95</span></div>
            </div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary" data-action="sync-now">立即同步</button>
              <button type="button" class="btn btn-secondary" data-action="switch-code">切换 / 输入同步码</button>
            </div>
          </div>

          <div class="card profile-card">
            <h3>多端使用</h3>
            <ol class="guide-steps">
              <li>把本网页网址发到手机、电脑或平板浏览器。</li>
              <li>选择“输入已有同步码”，输入上面这 16 位同步码。</li>
              <li>每次联网打开或答题后，进度会自动上传并合并。</li>
              <li>断网也能刷题，恢复网络后会自动补传。</li>
            </ol>
            <div class="notice green" style="margin-top:14px">你的朋友不需要 GitHub 或 Cloudflare 账号，只需要打开同一个网址，并生成她自己的同步码。</div>
            <h3 style="margin-top:20px">备份与恢复</h3>
            <p class="code-note" style="margin-bottom:11px">导出文件包含全部答题事件，可在另一台设备导入合并。</p>
            <div class="btn-row">
              <button type="button" class="btn btn-secondary" data-action="export-data">导出进度 JSON</button>
              <button type="button" class="btn btn-secondary" data-action="import-data">导入进度 JSON</button>
              <input id="importFile" type="file" accept=".json,application/json" class="hidden">
            </div>
            <div class="notice" style="margin-top:14px">同步码遗失后无法从服务器找回，只能通过已同步设备或导出的备份文件恢复。建议首次使用时先保存同步码。</div>
          </div>
        </div>
      </section>
    `;
  }

  function renderPracticeSummary() {
    const p = state.practice;
    const events = p.sessionEvents || [];
    const total = events.length;
    const correct = events.filter((e) => e.allCorrect).length;
    const wrong = total - correct;
    const accuracy = total ? Math.round((correct / total) * 100) : 0;
    const mode = MODE_META[p.mode] || { title: '练习' };
    return `
      <section class="practice-view">
        <div class="practice-toolbar">
          <button type="button" class="btn btn-secondary btn-small" data-action="exit-practice">← 退出</button>
          <div class="practice-progress">${escapeHtml(mode.title)} · 本组完成</div>
          <span></span>
        </div>
        <div class="card session-summary">
          <div class="summary-mark">${accuracy >= 80 ? '✓' : '法'}</div>
          <h1 class="summary-title">本组完成</h1>
          <p class="summary-text">已提交的答题记录已经保存${navigator.onLine ? '，并会同步到其他设备' : '到本机，联网后会自动同步'}。</p>
          <div class="summary-grid">
            <div class="summary-stat"><strong>${total}</strong><span>完成法条</span></div>
            <div class="summary-stat"><strong>${correct}</strong><span>全部答对</span></div>
            <div class="summary-stat"><strong>${accuracy}%</strong><span>整题正确率</span></div>
          </div>
          <p class="summary-text">有 ${wrong} 道法条至少错了一个空；错题已按法条自动合并到错题本。</p>
          <div class="btn-row" style="justify-content:center;margin-top:19px">
            <button type="button" class="btn btn-primary" data-action="restart-session">再来一组</button>
            <button type="button" class="btn btn-secondary" data-action="go-home">返回首页</button>
          </div>
        </div>
      </section>`;
  }

  function renderArticleBlanks(article, variant, practice) {
    const resultMap = practice.result
      ? Object.fromEntries(practice.result.blanks.map((b) => [b.key, b]))
      : null;
    let globalCursor = 0;
    const parts = [];
    article.paragraphs.forEach((paragraph, paragraphIndex) => {
      const pStart = globalCursor;
      const pEnd = pStart + paragraph.length;
      const blanks = variant.blanks
        .map((b, index) => ({ ...b, index }))
        .filter((b) => b.start >= pStart && b.end <= pEnd)
        .sort((a, b) => a.start - b.start);
      let localCursor = 0;
      let html = '';
      for (const blank of blanks) {
        const start = blank.start - pStart;
        const end = blank.end - pStart;
        html += escapeHtml(paragraph.slice(localCursor, start));
        const chosen = practice.selections[blank.key];
        const result = resultMap ? resultMap[blank.key] : null;
        let className = 'inline-blank';
        let label = '';
        if (practice.submitted && result) {
          if (result.correct) {
            className += ' correct';
            label = `<span class="blank-num">${blank.index + 1}</span><span class="blank-value">${escapeHtml(blank.answer)}</span>`;
          } else {
            className += ' wrong';
            label = `<span class="blank-num">${blank.index + 1}</span><span class="blank-value">✗ ${escapeHtml(chosen || '未选')}</span>`;
          }
        } else {
          if (chosen) {
            className += ' answered';
            label = `<span class="blank-num">${blank.index + 1}</span><span class="blank-value">${escapeHtml(chosen)}</span>`;
          } else {
            label = `<span class="blank-num">${blank.index + 1}</span><span class="blank-value">选择</span>`;
          }
          if (blank.index === practice.activeBlankIndex) className += ' active';
        }
        html += `<button type="button" class="${className}" data-action="select-blank" data-index="${blank.index}" ${practice.submitted ? 'disabled' : ''}>${label}</button>`;
        localCursor = end;
      }
      html += escapeHtml(paragraph.slice(localCursor));
      parts.push(`<p>${html}</p>`);
      globalCursor = pEnd + (paragraphIndex < article.paragraphs.length - 1 ? 1 : 0);
    });
    return parts.join('');
  }

  function renderPractice() {
    if (!state.practice) return '';
    if (state.practice.phase === 'summary') return renderPracticeSummary();
    const p = state.practice;
    const article = p.currentArticle;
    const variant = p.currentVariant;
    const stats = state.stats.byArticle[article.number];
    const isFixed = p.mode === 'random20' || p.mode === 'all95';
    const totalText = isFixed ? `第 <strong>${p.queueIndex + 1}</strong> / ${p.queue.length} 题`
      : p.mode === 'wrong' ? `错题重练 · 已答 <strong>${p.answered}</strong> 题`
        : `无限模式 · 已答 <strong>${p.answered}</strong> 题`;
    const articleHtml = `<div class="article-text">${renderArticleBlanks(article, variant, p)}</div>`;

    let answerArea = '';
    if (!p.submitted) {
      const active = variant.blanks[p.activeBlankIndex] || variant.blanks[0];
      const selected = p.selections[active.key];
      const answeredCount = variant.blanks.filter((b) => p.selections[b.key] != null).length;
      const stepper = variant.blanks.map((b, index) => {
        const done = p.selections[b.key] != null;
        const cls = `step-dot${index === p.activeBlankIndex ? ' active' : ''}${done ? ' done' : ''}`;
        return `<button type="button" class="${cls}" data-action="select-blank" data-index="${index}">空${index + 1}</button>`;
      }).join('');
      const options = active.options.map((option, index) => {
        const letter = String.fromCharCode(65 + index);
        const isSelected = selected === option;
        return `<button type="button" class="option-btn${isSelected ? ' selected' : ''}" data-action="select-option" data-key="${escapeHtml(active.key)}" data-value="${escapeHtml(option)}">
          <span class="option-letter">${letter}</span><span>${escapeHtml(option)}</span>
        </button>`;
      }).join('');
      answerArea = `
        <div class="answer-panel card">
          <div class="blank-stepper">${stepper}</div>
          <p class="answer-prompt">正在作答 <strong>空 ${p.activeBlankIndex + 1}</strong>：从 4 个选项中选择最符合法条原文的一项。</p>
          <div class="option-grid">${options}</div>
          <div class="submit-row">
            <span class="submit-hint">已选 ${answeredCount} / ${variant.blanks.length} 空</span>
            <button type="button" class="btn btn-primary" data-action="submit-answer" ${answeredCount === variant.blanks.length ? '' : 'disabled'}>提交答案</button>
          </div>
        </div>`;
    } else {
      const result = p.result;
      const rows = result.blanks.map((b, index) => {
        const chosen = p.selections[b.key] || b.chosen || '未选';
        return `<div class="result-row ${b.correct ? 'correct' : 'wrong'}">
          <span class="mark">${b.correct ? '✓' : '✗'}</span>
          <div>
            <div><strong>空 ${index + 1}</strong> · 你的答案：${escapeHtml(chosen)}</div>
            <div class="result-answer">正确答案：<strong>${escapeHtml(b.answer)}</strong></div>
          </div>
        </div>`;
      }).join('');
      const isLast = isFixed && p.queueIndex + 1 >= p.queue.length;
      answerArea = `
        <div class="result-box card">
          <div class="result-head">
            <div class="result-title ${result.allCorrect ? 'correct' : 'wrong'}">${result.allCorrect ? '全部答对' : `答错 ${result.blanks.filter((b) => !b.correct).length} 个空`}</div>
            <span class="badge badge-neutral">已记录</span>
          </div>
          <div class="result-list">${rows}</div>
          <div class="original-article">
            <div class="original-label">法条原文</div>
            ${paragraphsHtml(article)}
          </div>
          <div class="submit-row">
            <span class="submit-hint">已计入错题本和熟练度统计</span>
            <button type="button" class="btn btn-primary" data-action="next-question">${isLast ? '查看本组总结' : '下一题'}</button>
          </div>
        </div>`;
    }

    return `
      <section class="practice-view">
        <div class="practice-toolbar">
          <button type="button" class="btn btn-secondary btn-small" data-action="exit-practice">← 退出</button>
          <div class="practice-progress">${totalText}</div>
          <span></span>
        </div>
        <article class="article-card card">
          <div class="article-meta">
            <div>
              <div class="article-chapter">${escapeHtml(article.chapterNo)}　${escapeHtml(article.chapterTitle)}</div>
              <div class="article-number">${escapeHtml(article.numberCn)}</div>
            </div>
            <div class="article-badges">
              ${currentMasteryBadgeForPractice(article)}
              ${stats.wrongBlankTotal > 0 ? `<span class="badge badge-wrong">累计错空 ${stats.wrongBlankTotal}</span>` : ''}
            </div>
          </div>
          ${articleHtml}
        </article>
        ${answerArea}
      </section>
    `;
  }

  function renderApp() {
    document.body.classList.toggle('in-practice', state.view === 'practice');
    mainNav.classList.toggle('hidden', state.view === 'practice');
    mainNav.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.view);
    });
    renderSyncPill();
    if (state.view === 'home') mainContent.innerHTML = renderHome();
    else if (state.view === 'recite') mainContent.innerHTML = renderRecite();
    else if (state.view === 'wrong') mainContent.innerHTML = renderWrong();
    else if (state.view === 'profile') mainContent.innerHTML = renderProfile();
    else if (state.view === 'practice') mainContent.innerHTML = renderPractice();
    if (state.view === 'recite') applyReciteFilter();
  }

  function startPractice(mode) {
    if (!state.settings.syncCode) {
      openOnboarding({ first: true });
      return;
    }
    if (mode === 'wrong' && state.stats.wrongNumbers.length === 0) {
      showToast('还没有错题记录，先去练习一组吧');
      return;
    }
    const allNumbers = allArticleNumbers();
    let queue = null;
    let total = null;
    if (mode === 'random20') {
      queue = Core.createSampleQueue(allNumbers, 20);
      total = queue.length;
    } else if (mode === 'all95') {
      queue = Core.shuffled(allNumbers);
      total = queue.length;
    }
    state.practice = {
      mode,
      sessionId: Core.uuid(),
      queue,
      queueIndex: 0,
      total,
      answered: 0,
      correct: 0,
      sessionEvents: [],
      currentArticle: null,
      currentVariant: null,
      selections: {},
      activeBlankIndex: 0,
      submitted: false,
      result: null,
      phase: 'question',
      lastAsked: null,
    };
    state.view = 'practice';
    loadNextQuestionIntoPractice(queue ? queue[0] : chooseNextNumberForMode(mode, null));
    renderApp();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function chooseNextNumberForMode(mode, lastArticle) {
    const now = Date.now();
    if (mode === 'wrong') {
      return Core.chooseWrongArticle(BANK, state.stats, lastArticle, now);
    }
    return Core.chooseInfiniteArticle(BANK, state.stats, lastArticle, now);
  }

  function loadNextQuestionIntoPractice(number) {
    const p = state.practice;
    if (!number) {
      p.phase = 'summary';
      return;
    }
    const article = articleByNumber(number);
    if (!article) throw new Error('找不到法条：' + number);
    const previous = state.stats.byArticle[number] ? state.stats.byArticle[number].lastVariant : null;
    p.currentArticle = article;
    p.currentVariant = Core.chooseVariant(article, previous);
    p.selections = {};
    p.activeBlankIndex = 0;
    p.submitted = false;
    p.result = null;
    p.lastAsked = number;
    p.phase = 'question';
  }

  function renderPracticeIntoMain() {
    if (state.view !== 'practice') return;
    mainContent.innerHTML = renderPractice();
    renderSyncPill();
  }

  function chooseOption(key, value) {
    const p = state.practice;
    if (!p || p.submitted) return;
    p.selections[key] = value;
    const nextUnanswered = p.currentVariant.blanks.findIndex((b) => p.selections[b.key] == null);
    if (nextUnanswered >= 0) p.activeBlankIndex = nextUnanswered;
    renderPracticeIntoMain();
  }

  function setActiveBlank(index) {
    const p = state.practice;
    if (!p || p.submitted) return;
    if (index >= 0 && index < p.currentVariant.blanks.length) {
      p.activeBlankIndex = index;
      renderPracticeIntoMain();
    }
  }

  function submitCurrentQuestion() {
    const p = state.practice;
    if (!p || p.submitted) return;
    if (p.currentVariant.blanks.some((b) => p.selections[b.key] == null)) {
      showToast('请先完成全部挖空');
      return;
    }
    const event = Core.createAnswerEvent({
      article: p.currentArticle,
      variant: p.currentVariant,
      selections: p.selections,
      mode: p.mode,
      sessionId: p.sessionId,
      deviceId: state.settings.deviceId,
    });
    p.submitted = true;
    p.result = event;
    p.answered += 1;
    if (event.allCorrect) p.correct += 1;
    p.sessionEvents.push(event);
    state.events = Core.mergeEvents(state.events, [event]);
    saveProfile();
    recomputeStats();
    renderPracticeIntoMain();
    scheduleSync();
  }

  function goNextQuestion() {
    const p = state.practice;
    if (!p || !p.submitted) return;
    const fixed = p.mode === 'random20' || p.mode === 'all95';
    if (fixed) {
      if (p.queueIndex + 1 >= p.queue.length) {
        p.phase = 'summary';
        renderPracticeIntoMain();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      p.queueIndex += 1;
      loadNextQuestionIntoPractice(p.queue[p.queueIndex]);
    } else {
      const previousNumber = p.currentArticle ? p.currentArticle.number : null;
      const nextNumber = chooseNextNumberForMode(p.mode, previousNumber);
      if (!nextNumber) {
        p.phase = 'summary';
      } else {
        loadNextQuestionIntoPractice(nextNumber);
      }
    }
    renderPracticeIntoMain();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function exitPractice() {
    const p = state.practice;
    if (p && p.answered > 0) {
      if (!window.confirm('退出当前练习？已经提交的答题记录会保留。')) return;
    }
    state.practice = null;
    state.view = 'home';
    renderApp();
  }

  function copyAllArticles() {
    const lines = [];
    for (const chapter of BANK.chapters) {
      lines.push(`${chapter.no}　${chapter.title}`);
      for (const article of BANK.articles.filter((a) => a.chapterIndex === chapter.index)) {
        lines.push(`${article.numberCn}　${article.text}`);
        lines.push('');
      }
    }
    copyText(lines.join('\n'), '全部 95 条法条已复制');
  }

  function copySingleArticle(number) {
    const article = articleByNumber(number);
    if (!article) return;
    copyText(`${article.numberCn}　${article.text}`, `${article.numberCn} 已复制`);
  }

  function exportData() {
    const payload = {
      format: 'tort-review-backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      events: state.events,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const date = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `侵权法复习进度-${date}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('备份文件已导出');
  }

  async function handleImportFile(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const payload = JSON.parse(text);
      const check = Core.validateBackupPayload(payload);
      if (!check.ok) {
        showToast('导入失败：' + check.error);
        return;
      }
      const merged = Core.mergeEvents(state.events, check.events);
      const added = merged.length - state.events.length;
      state.events = merged;
      saveProfile();
      recomputeStats();
      renderApp();
      showToast(`导入完成，新增 ${added} 条答题记录`);
      scheduleSync();
    } catch (_) {
      showToast('导入失败：文件无法读取或不是有效 JSON');
    }
  }

  function openOnboarding(options = {}) {
    state.modal = {
      type: 'onboarding',
      step: 'choose',
      generatedCode: '',
      error: '',
      canClose: !options.first && Boolean(state.settings.syncCode),
    };
    renderModal();
  }

  function closeModal() {
    state.modal = null;
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
  }

  function renderModal() {
    if (!state.modal) {
      modalRoot.innerHTML = '';
      return;
    }
    document.body.style.overflow = 'hidden';
    const m = state.modal;
    let body = '';
    if (m.step === 'choose') {
      body = `
        <div class="modal-head">
          <h2 class="modal-title">先设置你的同步码</h2>
          ${m.canClose ? '<button type="button" class="modal-close" data-modal-action="close" aria-label="关闭">×</button>' : ''}
        </div>
        <p class="modal-text">同步码相当于你的学习进度钥匙。同一人的手机、电脑、平板输入同一个同步码，进度会自动合并；不同人请各自新建。</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" data-modal-action="new-code">新建我的进度（生成同步码）</button>
          <button type="button" class="btn btn-secondary" data-modal-action="existing-code">输入已有同步码</button>
        </div>
        <p class="modal-note">这一步不需要登录 GitHub 或云平台账号。朋友打开同一个网址后，新建她自己的同步码即可。</p>`;
    } else if (m.step === 'existing') {
      body = `
        <div class="modal-head">
          <h2 class="modal-title">输入已有同步码</h2>
          ${m.canClose ? '<button type="button" class="modal-close" data-modal-action="close" aria-label="关闭">×</button>' : ''}
        </div>
        <p class="modal-text">输入另一台设备上已经生成的 16 位同步码。同步码不区分大小写，可带空格或短横线。</p>
        <input id="syncCodeInput" class="code-input" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="24" placeholder="XXXX-XXXX-XXXX-XXXX">
        <div id="modalError" class="notice hidden" style="margin-top:10px"></div>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" data-modal-action="enter-existing">进入</button>
          <button type="button" class="btn btn-ghost" data-modal-action="back">返回</button>
        </div>`;
    } else if (m.step === 'generated') {
      const formatted = Core.formatSyncCode(m.generatedCode);
      body = `
        <div class="modal-head">
          <h2 class="modal-title">你的同步码已生成</h2>
          ${m.canClose ? '<button type="button" class="modal-close" data-modal-action="close" aria-label="关闭">×</button>' : ''}
        </div>
        <p class="modal-text">请先复制保存。以后在手机、电脑、平板输入同一个同步码，就会自动合并进度。</p>
        <div class="code-box">
          <div class="code-value">${escapeHtml(formatted)}</div>
          <button type="button" class="btn btn-secondary btn-small" data-modal-action="copy-generated" style="margin-top:11px">复制同步码</button>
        </div>
        <p class="modal-note">同步码遗失后无法从服务器找回；如果其他设备已经同步，或你导出了备份文件，仍可恢复进度。</p>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" data-modal-action="use-generated">我已保存，开始使用</button>
          <button type="button" class="btn btn-ghost" data-modal-action="back">返回</button>
        </div>`;
    }
    modalRoot.innerHTML = `<div class="modal-backdrop" id="modalBackdrop"><div class="modal-card" role="dialog" aria-modal="true">${body}</div></div>`;
    if (m.step === 'existing') {
      const input = document.getElementById('syncCodeInput');
      if (input) setTimeout(() => input.focus(), 40);
    }
  }

  function showModalError(message) {
    if (!state.modal) return;
    state.modal.error = message;
    const el = document.getElementById('modalError');
    if (el) {
      el.textContent = message;
      el.classList.remove('hidden');
    }
  }

  function enterSyncCode(code) {
    const normalized = Core.normalizeSyncCode(code);
    if (!Core.isValidSyncCode(normalized)) {
      showModalError('同步码应为 16 位大写字母和数字，且不含 0、1、I、O');
      return;
    }
    state.settings.syncCode = normalized;
    state.settings.lastSyncAt = 0;
    saveSettings();
    loadProfile();
    recomputeStats();
    closeModal();
    state.view = 'home';
    state.practice = null;
    document.body.classList.remove('in-practice');
    renderApp();
    showToast('已进入同步进度');
    syncNow({ silent: true, force: true });
  }

  function handleModalClick(event) {
    if (!state.modal) return;
    const target = event.target;
    if (target && target.id === 'modalBackdrop') {
      if (state.modal.canClose) closeModal();
      return;
    }
    const btn = target.closest ? target.closest('[data-modal-action]') : null;
    if (!btn) return;
    const action = btn.dataset.modalAction;
    if (action === 'close') {
      if (state.modal.canClose) closeModal();
    } else if (action === 'new-code') {
      state.modal.generatedCode = Core.generateSyncCode(16);
      state.modal.step = 'generated';
      state.modal.error = '';
      renderModal();
    } else if (action === 'existing-code') {
      state.modal.step = 'existing';
      state.modal.error = '';
      renderModal();
    } else if (action === 'back') {
      state.modal.step = 'choose';
      state.modal.error = '';
      renderModal();
    } else if (action === 'copy-generated') {
      copyText(Core.formatSyncCode(state.modal.generatedCode), '同步码已复制');
    } else if (action === 'use-generated') {
      enterSyncCode(state.modal.generatedCode);
    } else if (action === 'enter-existing') {
      const input = document.getElementById('syncCodeInput');
      const code = input ? input.value : '';
      const normalized = Core.normalizeSyncCode(code);
      if (!Core.isValidSyncCode(normalized)) {
        showModalError('同步码应为 16 位大写字母和数字，且不含 0、1、I、O');
        if (input) input.focus();
        return;
      }
      enterSyncCode(normalized);
    }
  }

  function handleModalKeydown(event) {
    if (!state.modal) return;
    if (event.key === 'Enter' && state.modal.step === 'existing') {
      const active = document.activeElement;
      if (active && active.id === 'syncCodeInput') {
        event.preventDefault();
        const normalized = Core.normalizeSyncCode(active.value);
        if (!Core.isValidSyncCode(normalized)) {
          showModalError('同步码应为 16 位大写字母和数字，且不含 0、1、I、O');
          return;
        }
        enterSyncCode(normalized);
      }
    }
  }

  function handleMainClick(event) {
    const btn = event.target.closest ? event.target.closest('button') : null;
    if (!btn) return;
    const action = btn.dataset.action;
    if (!action) return;

    if (action === 'start-mode') {
      startPractice(btn.dataset.mode);
    } else if (action === 'start-wrong') {
      startPractice('wrong');
    } else if (action === 'exit-practice') {
      exitPractice();
    } else if (action === 'select-blank') {
      setActiveBlank(Number(btn.dataset.index));
    } else if (action === 'select-option') {
      chooseOption(btn.dataset.key, btn.dataset.value);
    } else if (action === 'submit-answer') {
      submitCurrentQuestion();
    } else if (action === 'next-question') {
      goNextQuestion();
    } else if (action === 'restart-session') {
      const mode = state.practice ? state.practice.mode : 'random20';
      startPractice(mode);
    } else if (action === 'go-home') {
      state.practice = null;
      state.view = 'home';
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (action === 'expand-all') {
      document.querySelectorAll('#reciteChapters details').forEach((d) => {
        if (!d.classList.contains('hidden')) d.open = true;
      });
    } else if (action === 'collapse-all') {
      document.querySelectorAll('#reciteChapters details').forEach((d) => { d.open = false; });
    } else if (action === 'copy-all') {
      copyAllArticles();
    } else if (action === 'copy-article') {
      copySingleArticle(Number(btn.dataset.article));
    } else if (action === 'toggle-code') {
      state.profileShowCode = !state.profileShowCode;
      renderApp();
    } else if (action === 'copy-code') {
      if (state.settings.syncCode) copyText(Core.formatSyncCode(state.settings.syncCode), '同步码已复制');
    } else if (action === 'sync-now') {
      syncNow({ silent: false, force: true });
    } else if (action === 'export-data') {
      exportData();
    } else if (action === 'import-data') {
      const input = document.getElementById('importFile');
      if (input) input.click();
    } else if (action === 'switch-code') {
      openOnboarding({ first: false });
    }
  }

  function handleMainInput(event) {
    if (event.target && (event.target.id === 'reciteSearch' || event.target.id === 'reciteChapter')) {
      applyReciteFilter();
    }
  }

  function handleMainChange(event) {
    if (event.target && event.target.id === 'importFile') {
      const file = event.target.files && event.target.files[0];
      handleImportFile(file);
      event.target.value = '';
    } else if (event.target && event.target.id === 'reciteChapter') {
      applyReciteFilter();
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (!window.location.protocol.startsWith('http')) return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  function bindGlobalEvents() {
    mainContent.addEventListener('click', handleMainClick);
    mainContent.addEventListener('input', handleMainInput);
    mainContent.addEventListener('change', handleMainChange);
    modalRoot.addEventListener('click', handleModalClick);
    modalRoot.addEventListener('keydown', handleModalKeydown);
    mainNav.addEventListener('click', (event) => {
      const btn = event.target.closest ? event.target.closest('.nav-item') : null;
      if (!btn) return;
      const view = btn.dataset.view;
      if (view === state.view && !state.practice) return;
      if (state.view === 'practice' && state.practice && state.practice.answered > 0) {
        if (!window.confirm('退出当前练习？已经提交的答题记录会保留。')) return;
      }
      state.practice = null;
      state.view = view;
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    brandHome.addEventListener('click', () => {
      if (state.view === 'practice' && state.practice && state.practice.answered > 0) {
        if (!window.confirm('退出当前练习？已经提交的答题记录会保留。')) return;
      }
      state.practice = null;
      state.view = 'home';
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    brandHome.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        brandHome.click();
      }
    });
    syncPill.addEventListener('click', () => {
      if (state.view === 'practice') {
        if (!window.confirm('退出当前练习并打开同步设置？已经提交的答题记录会保留。')) return;
        state.practice = null;
      }
      state.view = 'profile';
      renderApp();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    window.addEventListener('online', () => {
      if (state.settings.syncCode) syncNow({ silent: true, force: true });
      else renderSyncPill();
    });
    window.addEventListener('offline', () => {
      if (state.settings.syncCode) setSyncStatus('offline', '');
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.settings.syncCode && navigator.onLine) {
        syncNow({ silent: true });
      }
    });
  }

  function init() {
    if (!state.settings.deviceId) {
      state.settings.deviceId = Core.uuid();
      saveSettings();
    }
    if (state.settings.syncCode && Core.isValidSyncCode(state.settings.syncCode)) {
      state.settings.syncCode = Core.normalizeSyncCode(state.settings.syncCode);
      loadProfile();
    } else {
      state.settings.syncCode = '';
      state.events = [];
      state.syncedIds = new Set();
    }
    recomputeStats();
    bindGlobalEvents();
    registerServiceWorker();
    if (isFileMode()) state.sync.status = 'local';
    state.view = 'home';
    renderApp();
    if (!state.settings.syncCode) {
      openOnboarding({ first: true });
    } else {
      syncNow({ silent: true, force: true });
    }
  }

  init();
})();
