// public/js/risk-analysis-ui.js
//
// 风险分析 Tab 前端控制器（第 3 个并列 Tab）。
//
// 职责（最小）：
//   - 收集真实持仓 tickers（getCurrentTickers）+ 已校验代表关系（buildOptimizeRepLinks）；
//   - 调用 POST /api/risk-analysis；
//   - 渲染「VIX 风险环境」（上行冲击）与「持仓风险分析」（下行侧）两张表；
//   - 本地 idle / loading / success / error 状态机；防重复提交；
//   - 游客 429 走统一 applyGuestLimitReached 机制（guest_quota 一致反映）。
//
// 明确不做：
//   - 不渲染图表；不计算组合 VaR / 风险贡献 / 相关性；不做组合级风险；
//   - 不改写任何后端公式；不发 /api/optimize；不下载 Spot；不写 Preferences；
//   - 不改变代表关系状态；不触碰任何其它 Tab。
//   - 使用独立 .risk-update-btn（不复用 .btn-calc，避免与优化按钮加载态互相干扰）。
//   - 所有单元格经 textContent / DOM API 构建，绝不以 innerHTML 注入未信任数据。

(function () {
  'use strict';

  var RISK_ENDPOINT = '/api/risk-analysis';

  var STATE = { IDLE: 'idle', LOADING: 'loading', SUCCESS: 'success', ERROR: 'error' };
  var state = STATE.IDLE;

  // ── 会话内结果与恢复状态（不是持久化 Draft）───────────────────────────────
  // lastResult：本页会话的展示结果，来源只有两条 —— 本次 POST 成功、或页面初始化时
  // 从 GET /api/portfolio 的 risk_analysis_result 恢复。只保留渲染所需字段（不含
  // guest_quota / 价格 / 收益序列），不落 localStorage / sessionStorage / IndexedDB，
  // 刷新即失效。
  // notice：恢复相关提示（restored / stale / invalid / saved），渲染进现有
  // #riskAnalysisStatus，不新增第三个 Box。
  // restoredUid：恢复幂等键 —— 同一 uid 只消费一次 GET 里的 Draft，避免二次
  // loadUserPortfolio 用旧 Draft 覆盖用户刚算出的新结果。
  var lastResult = null;
  var notice = null;
  var statusText = '';
  var restoredUid = null;
  var RESULT_KEYS = ['status', 'history_years', 'min_observations', 'required_vintage', 'excluded_crypto', 'vix', 'assets'];

  // ── i18n 守卫：RZLang 不可用时回落 key 本身 ───────────────────────────────
  function t(key) {
    try {
      if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
        var v = RZLang.t(key);
        if (v) return v;
      }
    } catch (e) { /* 语言核心不可用：回落 key */ }
    return key;
  }
  function langIsZh() {
    try {
      if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.currentLang === 'function') {
        return RZLang.currentLang() === 'zh';
      }
    } catch (e) { /* 忽略 */ }
    return true; // 默认中文单位
  }
  function $(id) { return document.getElementById(id); }
  // 渲染层拆至 risk-analysis-render.js；注入本模块 helper，调用点不变。
  var _rr = window.RZRiskRenderers.createRiskRenderers({
    t: t, langIsZh: langIsZh, fmtPct: fmtPct, fmtNum: fmtNum,
    cell: cell, clear: clear, appendDashes: appendDashes, appendPct: appendPct,
    appendPlain: appendPlain, appendSigma: appendSigma,
    sampleStatusLabel: sampleStatusLabel, $: $ });
  var sampleCell = _rr.sampleCell, periodCell = _rr.periodCell,
    aggregateSample = _rr.aggregateSample, renderSampleInfo = _rr.renderSampleInfo,
    renderVix = _rr.renderVix;

  // ── 数值格式化 ───────────────────────────────────────────────────────────
  // 百分比字段：小数 → 百分比字符串，固定 2 位（表格纵向对齐）；
  // 非零但 |v| < 0.01% 时放宽到 4 位，避免出现「0.00%」掩盖真实非零值。
  function fmtPct(frac) {
    return fmtStatPercent(frac);
  }
  // 非百分比数值（偏度 / 超额峰度）：最多 2 位小数，尾随零清理；
  // 非零但 |n| < 0.01 时放宽到 4 位。
  function fmtNum(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    if (n !== 0 && Math.abs(n) < 0.01) return n.toFixed(4);
    var s = (Math.round(n * 100) / 100).toFixed(2);
    return s.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  }

  function sampleStatusLabel(s) {
    if (s === 'complete_10y') return t('portfolio.risk.sampleComplete');
    if (s === 'shorter_than_10y') return t('portfolio.risk.sampleShorter');
    if (s === 'insufficient_data') return t('portfolio.risk.sampleInsufficient');
    if (s === 'unavailable') return t('portfolio.risk.sampleUnavailable');
    return t('portfolio.risk.sampleUnavailable');
  }

  // ── DOM 构建（无 innerHTML） ───────────────────────────────────────────────
  function clear(el) {
    if (!el) return;
    while (el.firstChild) el.removeChild(el.firstChild);
  }
  function cell(text) {
    var td = document.createElement('td');
    td.textContent = (text === undefined || text === null) ? '—' : String(text);
    return td;
  }
  function appendDashes(tr, n) {
    for (var i = 0; i < n; i++) tr.appendChild(cell('—'));
  }
  function appendPct(tr, val) { tr.appendChild(cell(fmtPct(val))); }
  function appendPlain(tr, val) { tr.appendChild(cell(fmtNum(val))); }
  // 3σ 突破：次数 · 频率（ZH 带「次」，EN 省去量词）
  function appendSigma(tr, count, freq) {
    var c = (typeof count === 'number' && isFinite(count)) ? String(count) : '—';
    var f = (typeof freq === 'number' && isFinite(freq)) ? fmtPct(freq) : '—';
    tr.appendChild(cell(c + (langIsZh() ? '次 · ' : ' · ') + f));
  }

  // 样本单元格：可见标签 + 子行（价格区间 · 日收益观测数）
  function ensureAssetsNote() {
    var existing = $('riskAssetsNote');
    if (existing) return existing;
    var table = $('riskAssetsTable');
    if (!table) return null;
    var box = table.closest('.risk-box');
    var scroll = table.closest('.risk-scroll');
    if (!box) return null;
    var note = document.createElement('p');
    note.className = 'risk-box-note';
    note.id = 'riskAssetsNote';
    note.hidden = true;
    if (scroll && scroll.parentNode === box) box.insertBefore(note, scroll);
    else box.insertBefore(note, box.firstChild);
    return note;
  }

  // 统一排除说明（动态创建一次，复用现有持仓盒区域，不新增 Card）。
  function ensurePartialNote() {
    var existing = $('riskPartialNote');
    if (existing) return existing;
    var table = $('riskAssetsTable');
    if (!table || typeof table.closest !== 'function') return null;
    var box = table.closest('.risk-box');
    var scroll = table.closest('.risk-scroll');
    if (!box || typeof box.insertBefore !== 'function') return null;
    var note = document.createElement('p');
    note.className = 'risk-box-note';
    note.id = 'riskPartialNote';
    note.hidden = true;
    if (scroll && scroll.parentNode === box) box.insertBefore(note, scroll);
    else box.insertBefore(note, box.firstChild);
    return note;
  }

  // 请求证券数大于实际有结果证券数时，只显示一条统一说明，不逐只解释原因。
  function setPartialNote(note, requestedCount, resultCount) {
    if (!note) return;
    note.hidden = requestedCount <= resultCount;
    if (!note.hidden) note.textContent = t('portfolio.risk.partialHoldings');
  }

  // 只渲染本次实际获得指标的证券；status != ok 的行不插入全为「—」的空行。
  function renderAssets(rows) {
    var body = $('riskAssetsBody');
    var empty = $('riskAssetsEmpty');
    if (!body || !empty) return;
    var tailNote = ensureAssetsNote();
    var partialNote = ensurePartialNote();
    var all = Array.isArray(rows) ? rows : [];
    var okRows = all.filter(function (r) { return r && r.status === 'ok' && r.metrics; });
    clear(body);
    if (!okRows.length) {
      empty.textContent = t('portfolio.risk.empty');
      empty.hidden = false;
      if (tailNote) tailNote.hidden = true; // 无数据时隐藏尾部提示，避免与空态冲突
      setPartialNote(partialNote, all.length, okRows.length);
      return;
    }
    empty.hidden = true;
    for (var i = 0; i < okRows.length; i++) {
      var row = okRows[i];
      var tr = document.createElement('tr');
      // 分析标的（effective ticker）
      tr.appendChild(cell(row && row.ticker ? row.ticker : '—'));
      var m = row && row.metrics;
      if (row && row.status === 'ok' && m) {
        // 年化总回报（百分比）/ 夏普比率（普通数值，无 %）：紧随分析标的之后。
        // 空值 / NaN / Infinity 由 fmtPct / fmtNum 统一显示「—」，不伪装成 0。
        appendPct(tr, m.annualized_total_return);
        appendPlain(tr, m.annualized_sharpe_ratio);
        // 典型日涨跌幅 = median(|日收益|)：分析标的后、日波动率之前
        appendPct(tr, m.typical_daily_move);
        appendPct(tr, m.daily_volatility);
        appendPct(tr, m.annualized_volatility);
        appendPct(tr, m.daily_downside_deviation);
        appendPct(tr, m.annualized_downside_deviation);
        appendPct(tr, m.historical_var_95);
        appendPct(tr, m.historical_var_99);
        // CVaR：正值 = 损失幅度；负值 = 该历史尾部仍在盈利（不裁剪、不取绝对值）
        appendPct(tr, m.cvar_95);
        appendPct(tr, m.cvar_99);
        appendSigma(tr, m.three_sigma_down_count, m.three_sigma_down_frequency);
        appendPct(tr, m.worst_daily_return);
        appendPct(tr, m.maximum_drawdown);
        tr.appendChild(periodCell(m));   // 最大回撤区间（峰值日期 → 谷底日期 · 跨度）
        appendPlain(tr, m.skewness);
        appendPlain(tr, m.excess_kurtosis);
      } else {
        appendDashes(tr, 17); // 单行失败隔离：其它行照常渲染（17 个指标占位）
      }
      // 实际持仓（倒数第 2 列：多成员合并为一格，后端顺序，textContent 防注入）
      var members = (row && Array.isArray(row.members) && row.members.length) ? row.members.join(', ') : '—';
      tr.appendChild(cell(members));
      // 样本（最后一列：状态 · 区间 · 观测数）
      tr.appendChild(sampleCell(row));
      body.appendChild(tr);
    }
    // 极端尾部提示：仅持仓盒、只在有数据时显示一次；不放 VIX 盒、不逐行重复
    if (tailNote) {
      tailNote.textContent = t('portfolio.risk.extremeTailHint');
      tailNote.hidden = false;
    }
    setPartialNote(partialNote, all.length, okRows.length);
  }

  function render(data) {
    if (!data || typeof data !== 'object') return;
    renderSampleInfo(data);
    // VIX 失败不得阻断持仓盒
    renderVix(data.vix);
    renderAssets(data.assets);
  }

  // 新请求开始 / 结果失效：清空上一轮两张表与所有提示，不自动发起请求、不扣额度。
  function clearAssets() {
    var body = $('riskAssetsBody');
    var empty = $('riskAssetsEmpty');
    if (body) clear(body);
    if (empty) { empty.textContent = t('portfolio.risk.empty'); empty.hidden = false; }
    var tail = $('riskAssetsNote'); if (tail) tail.hidden = true;
    var partial = $('riskPartialNote'); if (partial) partial.hidden = true;
    renderVix(null);
  }

  // 持仓 / 账号 / Preferences 改变后由既有事件链调用：上一轮结果不再称为当前结果。
  function invalidate() {
    lastResult = null;
    notice = null;
    statusText = '';
    clearAssets();
    setState(STATE.IDLE);
    renderStatusText();
  }

  // ── Result 恢复（GET /api/portfolio 的 risk_analysis_result 字段）───────────
  // 只消费既有 GET 响应里的字段：不额外发请求、不读第二条恢复源、不重算任何指标、
  // 不重新推导 effective tickers、不把 Draft 内容写回输入表或代表关系设置。
  function projectResult(data) {
    if (!data || typeof data !== 'object') return null;
    var out = {};
    for (var i = 0; i < RESULT_KEYS.length; i++) {
      if (data[RESULT_KEYS[i]] !== undefined) out[RESULT_KEYS[i]] = data[RESULT_KEYS[i]];
    }
    return out;
  }

  // ── stale 判定：集合语义比较（不看顺序 / 不看市值 / 不看股数 / 不比 effective）──
  function normTicker(v) {
    return String(v === null || v === undefined ? '' : v).trim().toUpperCase();
  }
  function tickerList(list) {
    var out = [], seen = {}, i, t;
    if (!Array.isArray(list)) return out;
    for (i = 0; i < list.length; i++) {
      t = normTicker(list[i]);
      if (t && !seen[t]) { seen[t] = 1; out.push(t); }
    }
    return out.sort();
  }
  // links 只比较本次分析相关成员（current ∪ draft）：组合外的历史映射两边都不参与，
  // 与后端 resolve_representative_links 的「按本次 tickers 校验」口径一致。
  function linkList(map, scope) {
    var out = [], k, m, r;
    if (!map || typeof map !== 'object') return out;
    for (k in map) {
      if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
      m = normTicker(k);
      r = normTicker(map[k]);
      if (!m || !r) continue;
      if (scope && !scope[m]) continue;
      out.push(m + '>' + r);
    }
    return out.sort();
  }
  function sameList(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function currentLinks() {
    try {
      if (typeof buildOptimizeRepLinks === 'function' && typeof collectPreferencesFromUI === 'function') {
        var built = buildOptimizeRepLinks(collectPreferencesFromUI());
        if (built && typeof built === 'object') return built;
      }
    } catch (e) { /* 回落内存映射 */ }
    try {
      if (typeof mvRepresentativeLinks !== 'undefined' && mvRepresentativeLinks) return mvRepresentativeLinks;
    } catch (e) { /* 未见声明：按空映射处理 */ }
    return {};
  }
  function inputsChanged(input) {
    var current = tickerList((typeof getCurrentTickers === 'function') ? getCurrentTickers() : []);
    var saved = tickerList(input && input.tickers);
    var scope = {}, i;
    for (i = 0; i < current.length; i++) scope[current[i]] = 1;
    for (i = 0; i < saved.length; i++) scope[saved[i]] = 1;
    if (!sameList(current, saved)) return true;
    return !sameList(linkList(currentLinks(), scope), linkList(input && input.representative_links, scope));
  }

  // Draft 来源门禁：生产链由 portfolio-load-helpers 统一裁决 scope / 身份 / 指纹；
  // 缺失 helper 的裁剪沙箱只能做等价的 publication/context 比较，绝不放宽。
  function draftSourceGateMatches(source, context, uid) {
    if (typeof RZPortfolioLoadHelpers !== 'undefined' && RZPortfolioLoadHelpers
        && typeof RZPortfolioLoadHelpers.draftSourceMatches === 'function') {
      return RZPortfolioLoadHelpers.draftSourceMatches(source, context, uid);
    }
    if (!uid || !source || !context) return false;
    return source.portfolio_id === context.portfolio_id
      && typeof source.holdings_fingerprint === 'string'
      && typeof context.holdings_fingerprint === 'string'
      && source.holdings_fingerprint === context.holdings_fingerprint;
  }

  // 恢复入口：由 portfolio.js 在「持仓已回填 + 代表关系已应用」之后调用一次。
  // valid → 来源匹配才渲染 Draft 结果，并按输入是否变化标记 restored / stale；
  // 来源不匹配 → 清空旧结果，落入当前组合空态；missing / 未知 → 保持初始空态。
  function restoreFromPortfolio(field, uid, source, context) {
    if (!field || typeof field !== 'object') return false;
    if (arguments.length >= 4 && !draftSourceGateMatches(source, context, uid)) {
      invalidate();
      return false;
    }
    var key = (uid === null || uid === undefined) ? '' : String(uid);
    if (source) key += '|' + String(source.portfolio_id || '') + '|' + String(source.holdings_fingerprint || '');
    if (key) {
      if (restoredUid === key) return false;
      restoredUid = key;
    }
    if (field.status === 'valid') {
      var result = projectResult(field.result);
      if (!result) return false;
      lastResult = result;
      render(result);
      notice = {
        kind: inputsChanged(field.input) ? 'stale' : 'restored',
        savedAt: typeof field.saved_at === 'string' ? field.saved_at : ''
      };
      renderStatusText();
      return true;
    }
    if (field.status === 'invalid') {
      notice = { kind: 'invalid', savedAt: '' };
      renderStatusText();
      return true;
    }
    return false;
  }

  // 语言切换后按内存结果重渲染（含提示文案）：监控 documentElement.lang ——
  // applyLanguageToDocument 每次应用语言都会写该属性。不是轮询 / timer / 事件总线。
  function rerender() {
    if (lastResult) render(lastResult);
    renderStatusText();
  }
  function watchLanguage() {
    try {
      if (typeof MutationObserver !== 'function' || !document.documentElement) return;
      var observer = new MutationObserver(function () { rerender(); });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    } catch (e) { /* 观察不可用：语言切换仍由整页刷新重新恢复 */ }
  }

  // ── 请求构建 ───────────────────────────────────────────────────────────────
  function buildBody() {
    var tickers = (typeof getCurrentTickers === 'function') ? getCurrentTickers() : [];
    var repLinks = {};
    // 与 /optimize 同形：仅登录用户附带会话代表关系；游客强制空映射（后端门禁一致）。
    var user = null;
    try {
      if (typeof firebase !== 'undefined' && firebase && firebase.auth) user = firebase.auth().currentUser;
    } catch (e) { user = null; }
    if (user) {
      var prefs = (typeof collectPreferencesFromUI === 'function') ? collectPreferencesFromUI() : null;
      repLinks = (typeof buildOptimizeRepLinks === 'function') ? buildOptimizeRepLinks(prefs) : {};
    }
    var finalLinks = (repLinks && typeof repLinks === 'object' && Object.keys(repLinks).length) ? repLinks : {};
    return { tickers: tickers, representative_links: finalLinks };
  }

  function riskUrl() {
    if (typeof API_URL !== 'undefined' && API_URL) return API_URL.replace(/\/optimize$/, '/risk-analysis');
    return RISK_ENDPOINT;
  }

  // ── 状态机 ─────────────────────────────────────────────────────────────────
  function setState(s) {
    state = s;
    var btn = $('riskAnalysisUpdateBtn');
    if (btn) btn.disabled = (s === STATE.LOADING);
    var st = $('riskAnalysisStatus');
    if (st) st.setAttribute('data-state', s);
  }
  // ── 状态区：临时状态（loading / error）优先，其次恢复提示 ───────────────────
  // 复用 index.html 既有的 #riskAnalysisStatus（不新增 Box / 不改行数预算）。
  function noticeText() {
    if (!notice) return '';
    if (notice.kind === 'invalid') return t('portfolio.risk.restoreInvalid');
    if (notice.kind === 'stale') return t('portfolio.risk.restoredStale');
    if (notice.kind === 'saved') return t('portfolio.risk.saved');
    var base = t('portfolio.risk.restored');
    return notice.savedAt ? base + ' · ' + notice.savedAt : base;
  }
  function renderStatusText() {
    var st = $('riskAnalysisStatus');
    if (!st) return;
    st.textContent = statusText || noticeText();
  }
  function setStatus(msg) {
    statusText = msg || '';
    renderStatusText();
  }

  // 结果应用唯一入口：真实请求成功与示例静态响应共用，避免复制表格渲染逻辑。
  // 不写存储、不重算指标、不派生第二套状态；返回 false 表示响应形状不可用。
  function applyResult(data, note) {
    var projected = projectResult(data);
    if (!projected) return false;
    lastResult = projected;
    render(projected);
    notice = note || null;
    statusText = '';
    setState(STATE.SUCCESS);
    renderStatusText();
    return true;
  }

  function guestQuotaMessage() {
    try {
      if (typeof guestWaitHint === 'function') {
        var msg = guestWaitHint();
        if (msg) return msg;
      }
    } catch (e) { /* 忽略 */ }
    return t('optimization.quota.exhaustedWaitPrefix');
  }

  // ── 网络 ───────────────────────────────────────────────────────────────────
  async function safeJson(resp) {
    try { return await resp.json(); } catch (e) { return null; }
  }

  // 组合作用域写入装配：失败时交给调用方复用既有错误文案，不新增 UI / 不发无归属请求。
  function bodyForRisk(body, user, onFail) {
    if (typeof RZPortfolioScope === 'undefined') return body;
    try {
      return RZPortfolioScope.bodyForWrite(body, user && user.uid);
    } catch (e) {
      onFail();
      return null;
    }
  }

  async function fetchRisk(body) {
    var headers = { 'Content-Type': 'application/json' };
    var user = null;
    try {
      if (typeof firebase !== 'undefined' && firebase && firebase.auth) user = firebase.auth().currentUser;
      if (user && typeof user.getIdToken === 'function') {
        headers['Authorization'] = 'Bearer ' + (await user.getIdToken());
      }
    } catch (e) { /* 未初始化 Firebase：匿名请求 */ }

    // 计算型 POST：登录请求须显式携带当前组合 ID；缺失即 fail closed。
    var scopedBody = bodyForRisk(body, user, function () {
      setState(STATE.ERROR);
      setStatus(t('portfolio.risk.errorGeneric'));
    });
    if (!scopedBody) return;
    body = scopedBody;

    var resp;
    try {
      resp = await fetch(riskUrl(), {
        method: 'POST', headers: headers, body: JSON.stringify(body), cache: 'no-cache'
      });
    } catch (e) {
      setState(STATE.ERROR);
      setStatus(t('portfolio.risk.errorGeneric'));
      return;
    }

    if (resp.status === 429) {
      var j = await safeJson(resp);
      var retry = (j && typeof j.retry_after_seconds === 'number' && isFinite(j.retry_after_seconds))
        ? j.retry_after_seconds : undefined;
      if (typeof applyGuestLimitReached === 'function') applyGuestLimitReached(retry);
      setState(STATE.ERROR);
      setStatus(guestQuotaMessage());
      return;
    }
    if (!resp.ok) {
      setState(STATE.ERROR);
      // 全 Crypto（无合资格资产）：后端 400 no_eligible_assets，必须让用户知道原因，
      // 复用同一条 Crypto 排除文案（不新增第二套说明）。
      if (resp.status === 400) {
        var err = await safeJson(resp);
        if (err && err.error === 'no_eligible_assets') {
          setStatus(t('portfolio.risk.cryptoExcluded'));
          return;
        }
      }
      setStatus(t('portfolio.risk.errorGeneric'));
      return;
    }
    var data = await safeJson(resp);
    // 新成功结果覆盖内存结果与恢复提示。保存事实只按后端 risk_analysis_saved 展示：
    // true → 显示「已保存」；false / 缺失 → 不宣称已保存，但主结果照常渲染。
    applyResult(data, (data && data.risk_analysis_saved === true) ? { kind: 'saved', savedAt: '' } : null);
  }

  // ── 点击：防重复提交 ───────────────────────────────────────────────────────
  function onClick() {
    if (state === STATE.LOADING) return; // 加载中忽略第二次点击
    var tickers = (typeof getCurrentTickers === 'function') ? getCurrentTickers() : [];
    if (!tickers.length) {
      setState(STATE.ERROR);
      setStatus(t('portfolio.risk.errorNoHoldings'));
      return;
    }
    setState(STATE.LOADING);
    clearAssets();                   // 新请求开始即清除上一轮表与提示
    setStatus(t('portfolio.risk.loading'));
    var body = buildBody();
    // 不 await：异步进行；状态机在 fetchRisk 内收敛
    fetchRisk(body);
  }

  var initialized = false;
  function init() {
    if (initialized) return; // 幂等：DOMContentLoaded 重复触发不得重置状态 / 重复绑定
    var btn = $('riskAnalysisUpdateBtn');
    if (!btn) return; // 结构缺失时静默不接管
    initialized = true;
    btn.addEventListener('click', onClick);
    watchLanguage();
    setState(STATE.IDLE);
  }

  // 组合切换专用：清掉上一组合的可见结果，并只重置「当前页面已恢复过此来源」的幂等键，
  // 使切回 A 时正式 restore 可以再次应用 A 的仍有效 Draft。不删持久化 Draft，
  // 不改 invalidate 语义，不放宽 source/fingerprint/stale 门禁。
  function clearForPortfolioSwitch() {
    restoredUid = null;
    invalidate();
  }

  // 唯一对外入口：portfolio.js 在持仓与代表关系恢复完成后调用（同一 uid 只消费一次）。
  // 不暴露状态、不暴露渲染函数、不提供第二个恢复入口。
  if (typeof window !== 'undefined' && window) {
    window.RZRiskAnalysis = {
      restoreFromPortfolio: restoreFromPortfolio,
      applyResult: applyResult,
      invalidate: invalidate,
      clearForPortfolioSwitch: clearForPortfolioSwitch,
    };
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
