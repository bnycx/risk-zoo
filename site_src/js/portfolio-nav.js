// portfolio-nav.js — 登录用户组合总市值曲线（Commit D）+ 多货币展示（USD 中枢改造）
//
// B20B-2：由 portfolio.js 原子迁出的 NAV、FX 与 NavDelete 职责（45 个成员 = 14 状态/常量 + 31 函数）。
//   · 共享词法 binding：portfolio.js 以裸标识符读写本文件的 let/const，无需 window 导出。
//   · 必须早于 portfolio.js 加载（index.html 顺序契约），否则 portfolio.js 顶层执行命中 TDZ。
//   · 经典脚本（非 ES module）；不显式挂 window/globalThis；不触碰保存队列 / owner-uid / monkey-patch。
//   · 网络 URL、请求方法、Firebase 调用、DOM 顺序、mvNavSeq 竞态守卫、双确认、401/404/网络失败
//     行为与删除后刷新顺序均与迁出前完全一致。
//
// 依赖（调用方全局，已在 index.html 就绪）：currentUser / firebase / window.PORTFOLIO_CONFIG /
//   ActorPolicy（nav.read / nav.delete capability 查询，仅下列函数体运行期消费）/
//   d3 / ResizeObserver / fetch / document / showMsg。
//
// ── 登录用户组合总市值曲线（Commit D）──
// 仅登录用户显示；游客不挂载卡片、不请求 /api/nav。
let mvNavHistory = [];   // 全量 NAV 历史（{nav_date, total_value, currency, updated_at}），按 nav_date 升序

// ── 多货币展示（USD 中枢改造）──
const DEFAULT_DISPLAY_CURRENCY = 'HKD';
const DISPLAY_CURRENCIES = ['HKD', 'USD', 'CNY'];
let mvDisplayCurrency = DEFAULT_DISPLAY_CURRENCY;   // 当前展示货币（偏好 + 客户端即时切换）
let mvFx = null;                                     // 最近一次 /fx 快照 {usd_hkd, usd_cny, as_of, source, degraded, available}
let mvPortfolioUsdRows = [];   // 当前组合（USD 基准）：[{ticker, shares, valueUsd, valueDisplay, weight}]
let mvPortfolioUsdTotal = 0;   // 当前组合总市值（USD）
let mvPortfolioTotalDisplay = 0; // 当前组合总市值（后端展示货币，计算时币种）
// 公共显示货币符号映射（无歧义符号规范）：CN¥ / JP¥ 显式区分人民币与日元，
// 不依赖浏览器 locale、不使用 Intl narrowSymbol（两者都可能把 CNY 与 JPY 退化为单独 ¥）。
// selector（DISPLAY_CURRENCIES）仍只支持 HKD/USD/CNY；JPY/EUR/GBP 条目仅用于统一符号
// 规范与一致性测试，无对应 FX 换算路径（_fxPerUsd 不认识它们），不可能被选中展示。
function _dispMeta(cur) {
  if (cur === 'USD') return { sym: 'US$', label: 'USD' };
  if (cur === 'CNY') return { sym: 'CN¥', label: 'CNY' };
  if (cur === 'JPY') return { sym: 'JP¥', label: 'JPY' };
  if (cur === 'EUR') return { sym: '€', label: 'EUR' };
  if (cur === 'GBP') return { sym: '£', label: 'GBP' };
  return { sym: 'HK$', label: 'HKD' };
}
function dispSymbol() { const m = _dispMeta(mvDisplayCurrency); return m.sym; }
function dispLabel() { const m = _dispMeta(mvDisplayCurrency); return m.label; }

// 一单位该货币折合多少 USD 的倒数（即 1 USD = ? 该货币）。USD 恒为 1，其余取自快照。
function _fxPerUsd(cur, fx) {
  if (cur === 'USD') return 1;
  if (!fx || typeof fx !== 'object') return undefined;
  if (cur === 'HKD') return fx.usd_hkd;
  if (cur === 'CNY') return fx.usd_cny;
  return undefined;
}

// 这对货币此刻能否真正完成换算。同币种恒 true（不需要任何汇率）。
// 调用方若不能接受「换算失败时静默返回原值」，必须先问这里，再决定是否显示该数值。
function canConvertCurrency(fromCur, toCur, fx) {
  if (fromCur === toCur) return true;
  const f = _fxPerUsd(fromCur, fx), t = _fxPerUsd(toCur, fx);
  return !!(f && t && isFinite(f) && isFinite(t));
}

// amt(fromCur) → USD → toCur；fx 缺失时退化为原值（仍受 fromCur===toCur 短路保护）
function convertAmount(amt, fromCur, toCur, fx) {
  if (!isFinite(amt)) return amt;
  if (fromCur === toCur) return amt;
  const f = _fxPerUsd(fromCur, fx), t = _fxPerUsd(toCur, fx);
  if (!f || !t) return amt;
  return amt / f * t;
}
function usdToDisplay(amtUsd) {
  return convertAmount(amtUsd, 'USD', mvDisplayCurrency, mvFx);
}

// 拉取公共 FX 快照（USDHKD / USDCNY），供客户端把 USD 基准金额折算到展示货币
async function loadFx() {
  const base = (window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL) || '';
  const url = base.replace(/\/optimize$/, '/fx');
  if (!url) return false;
  try {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) return false;
    const d = await r.json();
    if (d && d.available) {
      mvFx = { usd_hkd: d.usd_hkd, usd_cny: d.usd_cny, as_of: d.as_of,
               source: d.source, degraded: !!d.degraded, available: true };
      return true;
    }
    return false;
  } catch (e) { return false; }
}
function updateNavTitle() {
  const t = document.getElementById('navCardTitle');
  if (t) t.textContent = RZLang.t('portfolio.nav.valueChangePrefix') + dispLabel() + RZLang.t('portfolio.nav.titleSuffix');
}
let mvNavSeq = 0;        // NAV 请求序号：每次加载/登出自增，陈旧响应（迟到）一律丢弃，防 A→B 串号
let mvNavResizeObs = null; // ResizeObserver 单例（去重，避免重复挂载）
const NAV_WINDOW_MONTHS = 3; // 仅展示最新日期向前 3 个自然月
let mvNavSelectedDate = null;  // 当前选中的数据点日期（YYYY-MM-DD）；null=未选中，删除入口隐藏
let mvNavDeletePending = null; // 二次确认中待删除的日期；关闭确认框/登出必须清空
let mvNavDeleteBusy = false;   // 删除请求进行中：确认按钮 disabled，防连点重复提交
// ─────────────────────────────────────────────────────────────────────────
// 登录用户组合总市值曲线（Commit D）
// 数据：GET /api/nav → { nav_history: [{nav_date, total_value, currency, updated_at}] }
// 不修改后端 / 数据库 / schema / 记账日期逻辑；仅读取并绘制最近 3 个自然月。
// ─────────────────────────────────────────────────────────────────────────

function _navUrl() {
  const base = (window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL) || '';
  return base.replace(/\/optimize$/, '/nav');
}

// 纯数据准备（无 D3 依赖，便于测试）：升序排序 + 最近 3 自然月窗口 + 变化百分比。
// parser: (str)=>Date，浏览器中传 d3.utcParse("%Y-%m-%d")，测试传桩。
// dispCurrency: 目标展示货币（HKD/USD/CNY）；fx: /fx 快照（usd_hkd/usd_cny）。
// 每条记录自带 currency（记录时的展示货币），统一折算到 dispCurrency 后绘图。
//
// 折算是纯展示行为：不回写数据库、不新增 NAV 记录、不改动任何历史记账货币。
// 额外返回两个展示元数据（供 renderNavFxNote 决定是否披露）：
//   converted     窗口内至少有一条记录的记账货币 ≠ 当前展示货币，且已被实际换算
//   unconvertible 窗口内因汇率不可用而**无法**换算的条数 —— 这些点被丢弃、绝不以 0 入图
// 后者是关键：convertAmount 在缺汇率时会「原样返回」，若不在这里拦掉，
// 一条 HKD 记录会被当成 USD 直接画上去（比显示 0 更危险，因为看不出错）。
function prepareNavData(history, parser, dispCurrency, fx) {
  const parse = (typeof parser === 'function') ? parser : ((s) => new Date(String(s) + 'T00:00:00Z'));
  const disp = (dispCurrency && DISPLAY_CURRENCIES.indexOf(dispCurrency) >= 0) ? dispCurrency : DEFAULT_DISPLAY_CURRENCY;
  const mapped = (Array.isArray(history) ? history : [])
    .map(function (h) {
      const d = parse(h.nav_date);
      const raw = Number(h.total_value);
      const fromCur = (typeof h.currency === 'string') ? h.currency : 'HKD';
      const needsConv = (fromCur !== disp);
      const ok = !needsConv || canConvertCurrency(fromCur, disp, fx);
      const v = (isFinite(raw) && ok) ? convertAmount(raw, fromCur, disp, fx) : NaN;
      return {
        date: d, dateStr: String(h.nav_date), value: v,
        converted: needsConv && ok,
        unconvertible: isFinite(raw) && needsConv && !ok,
      };
    });
  const dated = mapped.filter(function (r) {
    return r.date instanceof Date && !isNaN(r.date.getTime());
  });
  const rows = dated
    .filter(function (r) { return isFinite(r.value); })
    .sort(function (a, b) { return a.date - b.date; });
  if (rows.length === 0) {
    // 全部无法换算时也要把条数带出去，否则空图会谎称「还没有任何记录」。
    return {
      rows: rows, rows2: [], window: [], first: null, last: null, hasData: false,
      displayCurrency: disp, converted: false,
      unconvertible: dated.filter(function (r) { return r.unconvertible; }).length,
    };
  }
  // 窗口终点 = 最新一条 nav_date（而非浏览器今天）；起点 = 最新日期向前 3 个自然月
  const latest = rows[rows.length - 1].date;
  const start = new Date(latest.getTime());
  start.setUTCMonth(start.getUTCMonth() - NAV_WINDOW_MONTHS);
  const win = rows.filter(function (r) { return r.date >= start; });
  // 每条相对上一条记录的变化百分比
  for (let i = 1; i < win.length; i++) {
    const prev = win[i - 1].value;
    win[i].changePct = prev ? ((win[i].value - prev) / prev) * 100 : null;
  }
  return {
    rows: rows,
    window: win,
    first: win[0],
    last: win[win.length - 1],
    hasData: true,
    displayCurrency: disp,
    // 只看窗口内实际画出来的点：切换货币后本函数重跑，判定随之立刻更新。
    converted: win.some(function (r) { return r.converted; }),
    unconvertible: dated.filter(function (r) {
      return r.unconvertible && r.date >= start;
    }).length,
  };
}

// 组合总市值曲线下方的汇率披露。文案完全由 prepareNavData 的结构化结果推导，
// 不读 DOM 文字、不猜测，切换展示货币时随 renderNavChart 一起重算。
//   · 无跨币种折算且无丢弃点 → 整块隐藏（同币种时不打扰）
//   · 有跨币种折算           → 声明「按最新可用汇率折算、仅用于展示」
//   · 汇率带 as_of           → 一并给出该汇率的时点（用户能自己判断新旧）
//   · 汇率为降级缓存         → 追加降级提示（degraded=true 才说，正常缓存不误报降级）
//   · 有无法换算的点         → 明说被暂不显示，且明说不会以 0 计入
function navFxNoteText(data, fx) {
  const parts = [];
  if (data && data.converted) {
    parts.push(RZLang.t('portfolio.nav.fxConverted'));
    const asOf = (fx && typeof fx.as_of === 'string') ? fx.as_of : '';
    if (asOf) parts.push(RZLang.t('portfolio.nav.asOfPrefix') + asOf + RZLang.t('portfolio.nav.asOfSuffix'));
    if (fx && fx.degraded) {
      parts.push(RZLang.t('portfolio.nav.fxDegraded'));
    }
  }
  if (data && data.unconvertible > 0) {
    parts.push(RZLang.t('portfolio.nav.unconvertiblePrefix') + data.unconvertible + RZLang.t(data.unconvertible === 1 ? 'portfolio.nav.unconvertibleSuffixOne' : 'portfolio.nav.unconvertibleSuffix'));
  }
  return parts.join('');
}

function renderNavFxNote(data) {
  const el = document.getElementById('navFxNote');
  if (!el) return;
  const text = navFxNoteText(data, mvFx);
  el.textContent = text;
  el.style.display = text ? '' : 'none';
}

function fmtNav(v) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  if (Object.is(v, -0)) v = 0;
  return Math.round(v).toLocaleString(currentNumberLocale());
}

// 登录后初次加载（与偏好/持仓并行）；token 由调用方提供。
async function loadNavHistory(token) {
  if (!ActorPolicy.can('nav.read')) return;   // 游客无 nav.read capability，不请求（防御性复核）
  const mySeq = ++mvNavSeq;            // 自增失效此前所有未完成请求（含上一账号迟到响应）
  const baseUrl = _navUrl();
  // 资源型 GET：登录用户必须在 bootstrap 取得合法 portfolio_id 后才能发请求。
  if (!navScopeReady()) return;
  const url = RZPortfolioScope.withQuery(baseUrl);
  if (!url) return;
  try {
    const r = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-cache' });
    if (mySeq !== mvNavSeq || !currentUser) return;   // 期间已切换账号/登出 → 丢弃
    if (!r.ok) { clearNav(); return; }               // 401/其它错误：不残留旧曲线
    const data = await r.json();
    if (mySeq !== mvNavSeq || !currentUser) return;
    // 保存后端原始记录（{nav_date,total_value,currency,...}）；窗口裁剪与派生字段在 renderNavChart 内统一计算
    mvNavHistory = (data && Array.isArray(data.nav_history)) ? data.nav_history : [];
    showNavCardIfNeeded();
    // 直接按当前 mvFx 渲染（默认 HKD）；FX 在登录时一次性加载（loadUserPortfolio），
    // 不在此处触发 /api/fx，避免每次 NAV 刷新都多发一次请求。
    updateNavTitle();
    renderNavChart();
  } catch (e) {
    if (mySeq === mvNavSeq) clearNav();              // 网络错误也不残留旧数据
  }
}

// 成功计算并完成持久化后刷新一次（不重复、不并发）。
async function refreshNav() {
  if (!ActorPolicy.can('nav.read')) return;   // 游客无 nav.read capability，不请求
  const user = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  if (!user) return;
  let token;
  try { token = await user.getIdToken(); } catch (e) { return; }
  await loadNavHistory(token);
}

function showNavCardIfNeeded() {
  const card = document.getElementById('navCard');
  if (!card) return;
  // 仅拥有 nav.read capability 的主体（Authenticated）挂载；游客保持隐藏
  card.style.display = ActorPolicy.can('nav.read') ? '' : 'none';
}

function clearNav() {
  mvNavSeq++;                 // 失效所有未完成请求
  mvNavHistory = [];
  // 登出/切号：先撤掉删除入口，再关闭确认框并清空待删除日期，
  // 绝不把上一账号的日期带进新会话（顺序保证焦点不会落回已隐藏的删除按钮）
  clearNavSelection();
  closeNavDeleteConfirm();
  const card = document.getElementById('navCard');
  if (card) card.style.display = 'none';
  const chart = document.getElementById('navChart');
  if (chart) chart.innerHTML = '';
  renderNavFxNote(null);      // 登出/切号：汇率披露一并清掉，不把上一账号的文案留在页面上
  if (mvNavResizeObs) { mvNavResizeObs.disconnect(); mvNavResizeObs = null; }
}

// ── NAV 记录删除：选点 → 二次确认 → DELETE /api/nav/<date> → 刷新一次 ──
// 只有登录用户可见；游客既不渲染入口也不发请求。
// uid 由 Worker 从已验签 Token 的 payload.sub 注入，前端从不传 uid。

function _navDeleteUrl(navDate) {
  const base = _navUrl();
  if (!base) return '';
  // 资源型 DELETE：query 必须在完整 path 之后追加，不得拼进日期段。
  return (typeof RZPortfolioScope !== 'undefined')
    ? RZPortfolioScope.withQuery(base + '/' + encodeURIComponent(navDate))
    : base + '/' + encodeURIComponent(navDate);
}

function isValidNavDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const p = s.split('-').map(Number);
  const dt = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return dt.getUTCFullYear() === p[0] && dt.getUTCMonth() === p[1] - 1 && dt.getUTCDate() === p[2];
}

// 选中某一天：显示轻量删除入口（不发任何请求）
function selectNavPoint(dateStr) {
  if (!ActorPolicy.can('nav.delete')) return;   // 游客无 nav.delete capability，无删除能力
  if (!isValidNavDateStr(dateStr)) return;
  mvNavSelectedDate = dateStr;
  renderNavDeleteBar();
  markSelectedNavPoint();
}

function clearNavSelection() {
  mvNavSelectedDate = null;
  renderNavDeleteBar();
  markSelectedNavPoint();
}

function renderNavDeleteBar() {
  const bar = document.getElementById('navDeleteBar');
  if (!bar) return;
  // capability（nav.delete）与业务状态（已选中日期）共同决定；capability 不替代日期选中判断
  const show = !!(ActorPolicy.can('nav.delete') && mvNavSelectedDate);
  bar.style.display = show ? '' : 'none';
  const label = document.getElementById('navDeleteTarget');
  if (label) label.textContent = show ? (RZLang.t('portfolio.nav.selectedPrefix') + mvNavSelectedDate) : '';
  const btn = document.getElementById('navDeleteBtn');
  if (btn) btn.disabled = !show || mvNavDeleteBusy;
}

function markSelectedNavPoint() {
  const chart = document.getElementById('navChart');
  if (!chart || typeof chart.querySelectorAll !== 'function') return;
  const pts = chart.querySelectorAll('[data-nav-date]');
  for (let i = 0; i < pts.length; i++) {
    const d = pts[i].getAttribute('data-nav-date');
    const on = !!mvNavSelectedDate && d === mvNavSelectedDate;
    if (pts[i].classList) pts[i].classList.toggle('is-selected', on);
    pts[i].setAttribute('aria-pressed', on ? 'true' : 'false');
  }
}

// 每次重绘后同步选中态：选中的日期若已不在当前数据里（刚被删除 / 滑出 3 个月窗口），
// 就清掉选中，避免删除入口指向一条已经看不见的记录。
function syncNavSelection(win) {
  if (mvNavSelectedDate) {
    const rows = Array.isArray(win) ? win : [];
    let found = false;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].dateStr === mvNavSelectedDate) { found = true; break; }
    }
    if (!found || !currentUser) { clearNavSelection(); return; }
  }
  renderNavDeleteBar();
  markSelectedNavPoint();
}

// 打开二次确认（仍不发请求）
function openNavDeleteConfirm() {
  if (!ActorPolicy.can('nav.delete') || !mvNavSelectedDate) return;
  mvNavDeletePending = mvNavSelectedDate;
  const m = document.getElementById('navDeleteModal');
  if (!m) return;
  const t = document.getElementById('navDeleteText');
  if (t) t.textContent = RZLang.t('portfolio.nav.deleteConfirmTextPrefix') + mvNavDeletePending + RZLang.t('portfolio.nav.deleteConfirmTextSuffix');
  setNavDeleteError('');
  const btn = document.getElementById('navDeleteConfirmBtn');
  if (btn) { btn.disabled = false; btn.textContent = RZLang.t('portfolio.nav.deleteConfirm'); }
  m.style.display = 'flex';
  const box = document.getElementById('navDeleteBox');
  if (box && typeof box.focus === 'function') box.focus();
}

function closeNavDeleteConfirm() {
  mvNavDeletePending = null;
  const m = document.getElementById('navDeleteModal');
  if (m) m.style.display = 'none';
  setNavDeleteError('');
  const back = document.getElementById('navDeleteBtn');
  if (back && back.offsetParent !== null && typeof back.focus === 'function') back.focus();
}

function setNavDeleteError(msg) {
  const el = document.getElementById('navDeleteError');
  if (!el) return;
  // 只写非敏感文案；绝不写 uid / Token / Cookie / 后端细节
  el.textContent = msg || '';
  el.style.display = msg ? '' : 'none';
}

function navScopeReady() {
  if (typeof RZPortfolioScope === 'undefined') return false;
  try { RZPortfolioScope.requireForRead(currentUser && currentUser.uid); return true; }
  catch (e) { return false; }
}

function navDeletePreflight(target) {
  if (!ActorPolicy.can('nav.delete') || !isValidNavDateStr(target)) { closeNavDeleteConfirm(); return false; }
  // 登录用户 DELETE 也必须在 bootstrap scope 就绪后才发，缺 ID 用既有错误文案 fail closed。
  if (!navScopeReady()) { setNavDeleteError(RZLang.t('portfolio.nav.errServiceUnavailable')); return false; }
  return true;
}

// 确认删除：发出唯一一次 DELETE，成功后刷新一次 /api/nav
async function confirmNavDelete() {
  if (mvNavDeleteBusy) return;                    // 连点保护
  const target = mvNavDeletePending;
  if (!navDeletePreflight(target)) return;
  const url = _navDeleteUrl(target);
  if (!url) { setNavDeleteError(RZLang.t('portfolio.nav.errServiceUnavailable')); return; }

  const user = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  if (!user) { closeNavDeleteConfirm(); return; }
  let token;
  try { token = await user.getIdToken(); } catch (e) { setNavDeleteError(RZLang.t('portfolio.nav.errSessionExpired')); return; }
  if (!currentUser || mvNavDeletePending !== target) return;  // 期间登出/切号 → 放弃

  const mySeq = mvNavSeq;                         // 绑定当前会话：切号后 mvNavSeq 变化 → 迟到响应作废
  mvNavDeleteBusy = true;
  const btn = document.getElementById('navDeleteConfirmBtn');
  if (btn) { btn.disabled = true; btn.textContent = RZLang.t('portfolio.nav.deleting'); }
  renderNavDeleteBar();

  let status = 0;
  try {
    const r = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-cache',
    });
    status = r.status;
  } catch (e) {
    status = -1;                                  // 网络错误
  }

  mvNavDeleteBusy = false;
  // A→B 切号：旧账号的删除响应绝不允许更新新账号页面
  if (mySeq !== mvNavSeq || !currentUser) return;
  if (btn) { btn.disabled = false; btn.textContent = RZLang.t('portfolio.nav.deleteConfirm'); }

  if (status === 200) {
    closeNavDeleteConfirm();
    clearNavSelection();
    await refreshNav();                           // 成功后只刷新一次
    return;
  }
  if (status === 404) {
    // 记录已不存在（他处已删 / 数据已变）：关闭确认并重新拉一次，让视图与后端对齐
    closeNavDeleteConfirm();
    clearNavSelection();
    await refreshNav();
    if (typeof showMsg === 'function') showMsg(RZLang.t('portfolio.nav.infoRecordGone'), 'info');
    return;
  }
  // 失败：保留曲线与选中态，只在确认框内提示非敏感文案
  renderNavDeleteBar();
  if (status === 401) { setNavDeleteError(RZLang.t('portfolio.nav.errSessionExpiredRetry')); return; }
  if (status === 400) { setNavDeleteError(RZLang.t('portfolio.nav.errInvalidDate')); return; }
  setNavDeleteError(RZLang.t('portfolio.nav.errDeleteFailed'));
}

function renderNavChart() {
  const chart = document.getElementById('navChart');
  if (!chart) return;
  const empty = document.getElementById('navEmpty');
  updateNavTitle();
  const data = prepareNavData(mvNavHistory, d3.utcParse("%Y-%m-%d"), mvDisplayCurrency, mvFx);
  // 汇率披露与曲线同源同步：每次重绘（含切换展示货币）都重新判定，不留上一次的文案
  renderNavFxNote(data);

  // 0 条：空状态（完成一次计算后开始记录）
  if (!data.hasData) {
    chart.innerHTML = '';
    if (empty) {
      empty.style.display = '';
      empty.textContent = RZLang.t('portfolio.nav.emptyPrefix') + dispLabel() + RZLang.t('portfolio.nav.emptySuffix');
    }
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label', RZLang.t('portfolio.nav.valueChangePrefix') + dispLabel() + RZLang.t('portfolio.nav.emptyAriaSuffix'));
    clearNavSelection();      // 删掉最后一条后：曲线清空，删除入口一并消失
    return;
  }
  if (empty) empty.style.display = 'none';

  const w = data.window;
  const sym = dispSymbol();

  // 1 条：仅单点与数值，不绘制折线
  if (w.length === 1) {
    chart.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'nav-single';
    const v = document.createElement('div');
    v.className = 'v';
    v.textContent = sym + ' ' + fmtNav(w[0].value);
    const d = document.createElement('div');
    d.className = 'd';
    d.textContent = w[0].dateStr;
    box.appendChild(v);
    box.appendChild(d);
    // 仅拥有 nav.delete capability 的主体可选中（游客不渲染该卡片，这里再做一层显式判断）
    if (ActorPolicy.can('nav.delete')) {
      box.setAttribute('data-nav-date', w[0].dateStr);
      box.setAttribute('role', 'button');
      box.setAttribute('tabindex', '0');
      box.setAttribute('aria-label', RZLang.t('portfolio.nav.selectPrefix') + w[0].dateStr + RZLang.t('portfolio.nav.selectSuffix'));
      box.addEventListener('click', function () { selectNavPoint(w[0].dateStr); });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectNavPoint(w[0].dateStr); }
      });
    }
    chart.appendChild(box);
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label',
      RZLang.t('portfolio.nav.valueChangePrefix') + dispLabel() + RZLang.t('portfolio.nav.chartAriaMid1')
      + w[0].dateStr + RZLang.t('portfolio.nav.chartAriaMid2') + sym + ' ' + fmtNav(w[0].value));
    syncNavSelection(w);
    return;
  }

  // 2 条及以上：金色折线 + 轻量面积（D3 v7，响应式）
  drawNavLineArea(chart, w);
  syncNavSelection(w);
}

function buildNavScaleModel(chart, w) {
  const width = Math.max(chart.clientWidth || chart.getBoundingClientRect().width || 600, 280);
  const height = 220;
  const m = { top: 16, right: 16, bottom: 28, left: 66 };
  const iw = width - m.left - m.right;
  const ih = height - m.top - m.bottom;
  const x = d3.scaleUtc().domain([w[0].date, w[w.length - 1].date]).range([0, iw]);
  const vals = w.map(function (d) { return d.value; });
  const vmin = Math.min.apply(null, vals);
  const vmax = Math.max.apply(null, vals);
  const pad = (vmax - vmin) * 0.18 || Math.abs(vmax) * 0.1 || 1;
  const y = d3.scaleLinear().domain([vmin - pad, vmax + pad]).range([ih, 0]);
  const area = d3.area().x(function (d) { return x(d.date); }).y0(ih).y1(function (d) { return y(d.value); });
  const line = d3.line().x(function (d) { return x(d.date); }).y(function (d) { return y(d.value); });
  return { width, height, m, iw, ih, x, y, area, line,
    yTicks: y.ticks(4), xTicks: x.ticks(Math.min(5, w.length)) };
}

function nearestNavAt(w, x, mx) {
  let best = w[0], bestD = Infinity;
  for (let i = 0; i < w.length; i++) {
    const dd = Math.abs(x(w[i].date) - mx);
    if (dd < bestD) { bestD = dd; best = w[i]; }
  }
  return best;
}

function renderNavChartInteraction(g, w, chart, svg, x, y, m, iw, ih) {
  // 数据点（仅拥有 nav.delete capability 的主体可点选，用于删除某一天的错误记录；游客只是普通圆点）
  const pts = g.selectAll('circle.nav-pt').data(w).enter().append('circle')
    .attr('class', 'nav-pt')
    .attr('cx', function (d) { return x(d.date); }).attr('cy', function (d) { return y(d.value); })
    .attr('r', 3).attr('fill', '#c8a25e');
  if (ActorPolicy.can('nav.delete')) {
    pts.attr('data-nav-date', function (d) { return d.dateStr; })
      .attr('role', 'button').attr('tabindex', 0)
      .attr('aria-label', function (d) { return RZLang.t('portfolio.nav.selectPrefix') + d.dateStr + RZLang.t('portfolio.nav.selectSuffix'); })
      .on('click', function (event, d) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        selectNavPoint(d.dateStr);
      })
      .on('keydown', function (event, d) {
        if (!event || (event.key !== 'Enter' && event.key !== ' ')) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        selectNavPoint(d.dateStr);
      });
  }

  // Tooltip（日期 / 展示货币总市值 / 较上一条变化%）；涨红跌绿（中国习惯）
  const tip = chart.querySelector('.nav-tip');
  if (!tip) {
    const t = document.createElement('div');
    t.className = 'nav-tip';
    chart.appendChild(t);
  }
  const tipEl = chart.querySelector('.nav-tip');
  const overlay = svg.append('rect')
    .attr('x', 0).attr('y', 0).attr('width', iw).attr('height', ih)
    .attr('fill', 'transparent');
  overlay.on('mousemove', function (event) {
    const mx = d3.pointer(event, g.node())[0];
    const best = nearestNavAt(w, x, mx);
    let chg = (typeof best.changePct === 'number') ? best.changePct : null;
    const up = chg == null ? '#ece9e2' : (chg >= 0 ? '#c4756a' : '#5fae8c');
    const chgStr = (chg == null) ? '' : ('<div style="color:' + up + '">' + (chg >= 0 ? '▲ +' : '▼ ') + fmtStatPercent(chg / 100) + '</div>');
    tipEl.innerHTML = '<div>' + best.dateStr + '</div>' +
      '<div>' + dispSymbol() + ' ' + fmtNav(best.value) + '</div>' +
      chgStr;
    tipEl.style.opacity = '1';
    const box = chart.getBoundingClientRect();
    tipEl.style.left = (m.left + x(best.date) + 10) + 'px';
    tipEl.style.top = (m.top + y(best.value) - 10) + 'px';
  });
  overlay.on('mouseleave', function () { tipEl.style.opacity = '0'; });
  // overlay 覆盖在数据点之上，会吃掉圆点的 click；这里就近选点，保证点哪一段都能选中
  if (ActorPolicy.can('nav.delete')) {
    overlay.on('click', function (event) {
      selectNavPoint(nearestNavAt(w, x, d3.pointer(event, g.node())[0]).dateStr);
    });
  }
}

function drawNavLineArea(chart, w) {
  // 防止重复 ResizeObserver
  if (mvNavResizeObs) { mvNavResizeObs.disconnect(); mvNavResizeObs = null; }

  const render = function () {
    const { width, height, m, iw, ih, x, y, area, line, yTicks, xTicks } = buildNavScaleModel(chart, w);

    chart.innerHTML = '';
    const svg = d3.select(chart).append('svg')
      .attr('width', '100%').attr('height', height)
      .attr('viewBox', '0 0 ' + width + ' ' + height)
      .attr('preserveAspectRatio', 'xMidYMid meet');
    const g = svg.append('g').attr('transform', 'translate(' + m.left + ',' + m.top + ')');

    // Y 轴网格 + 刻度（HKD，不从 0 起）
    g.selectAll('line.nav-grid').data(yTicks).enter().append('line')
      .attr('class', 'nav-grid')
      .attr('x1', 0).attr('x2', iw)
      .attr('y1', function (d) { return y(d); }).attr('y2', function (d) { return y(d); })
      .attr('stroke', 'rgba(200,162,94,0.12)').attr('stroke-width', 1);
    g.selectAll('text.nav-ytick').data(yTicks).enter().append('text')
      .attr('class', 'nav-ytick')
      .attr('x', -8).attr('y', function (d) { return y(d) + 3; })
      .attr('text-anchor', 'end').attr('fill', '#a3a099').attr('font-size', 10)
      .text(function (d) { return dispSymbol() + ' ' + fmtNav(d); });

    // X 轴日期刻度
    g.selectAll('text.nav-xtick').data(xTicks).enter().append('text')
      .attr('class', 'nav-xtick')
      .attr('x', function (d) { return x(d); }).attr('y', ih + 18)
      .attr('text-anchor', 'middle').attr('fill', '#a3a099').attr('font-size', 10)
      .text(function (d) {
        const dt = (d instanceof Date) ? d : new Date(d);
        return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
      });

    // 面积 + 折线（金色）
    g.append('path').datum(w).attr('fill', 'rgba(200,162,94,0.12)').attr('stroke', 'none').attr('d', area);
    g.append('path').datum(w).attr('fill', 'none').attr('stroke', '#c8a25e').attr('stroke-width', 2).attr('d', line);

    renderNavChartInteraction(g, w, chart, svg, x, y, m, iw, ih);

    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label',
      RZLang.t('portfolio.nav.valueChangePrefix') + dispLabel() + RZLang.t('portfolio.nav.chartAriaMid1')
      + w[0].dateStr + ' ' + dispSymbol() + ' ' + fmtNav(w[0].value)
      + RZLang.t('portfolio.nav.chartAriaTo')
      + w[w.length - 1].dateStr + ' ' + dispSymbol() + ' ' + fmtNav(w[w.length - 1].value));
    markSelectedNavPoint();   // 响应式重绘（ResizeObserver）后恢复选中高亮
  };

  render();
  if (typeof ResizeObserver !== 'undefined') {
    mvNavResizeObs = new ResizeObserver(function () { render(); });
    mvNavResizeObs.observe(chart);
  }
}
