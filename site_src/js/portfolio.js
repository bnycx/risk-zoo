// portfolio.js — 用户持久化相关前端逻辑（P9 方案 B）
//   登录恢复序列(8步) + authLoadSeq 防竞态；偏好 500-800ms 防抖保存；
//   游客控件全 disabled 固定默认值；登出恢复游客示例。
//
// 本文件为「经典脚本」（非 ES module），由 public/index.html 在主体脚本之后加载，
// 确保以下已在 index.html / config.js 中定义的全局在调用时已就绪：
//   依赖（调用方全局）：
//     currentUser              — index.html 用户状态对象（本文件只读，不重新声明）
//     firebase                 — config.js 注入的 Firebase 全局
//     window.PORTFOLIO_CONFIG  — config.js 注入，含 API_URL
//     EXAMPLE_OPTIMIZE_RESULT  — index.html 内嵌的示例计算结果
//     initTable / addRow / removeRow / getInputData — index.html 输入表操作
//     applyApiResult           — index.html 结果渲染（恢复与实时计算共用，不移动）
//     calculatePortfolio       — index.html 触发计算
//     showMsg                  — index.html 轻量提示
//
// 不引入 React/Vue/构建工具/新依赖；不移动任何原有渲染逻辑。

// 追踪上一次是否为登录态，用于区分「首屏无用户」与「真实登出」
let wasLoggedIn = false;
// 账号切换防竞态：每次 auth 变化自增，陈旧结果/保存丢弃
let authLoadSeq = 0;
// 批量恢复持仓时的代表同步抑制开关：prefillHoldings 逐行 addRow 时，
// addRow 钩子中的 syncRepOptions 会在「行尚未全部就绪」时误清已恢复的
// representative_links（scope 不全 → 关系被当作失效清除）。恢复期抑制逐行同步，
// 仅在全部行就绪后由 prefillHoldings 末尾的 syncRepOptions() 统一重建一次。
let mvPrefillSuppressRepSync = false;
// 批量恢复持仓 / 首屏初始化时的 client-dirty 抑制开关：prefillHoldings、initTable 逐行 addRow
// 期间抑制「用户编辑」语义的 dirty 置位，避免恢复/默认示例被误判为「用户改了持仓」。
// 仅当用户真正从 UI 增删/改 ticker/shares 时才置位（见 input-table-ui.js addRow/removeRow 监听）。
let mvPrefillSuppressDirty = false;

// ── 客户端 holdings dirty 状态（与 server stale 严格分离）──
// client holdings dirty = 用户在当前页面修改 ticker / shares / 增删 holding，但尚未重新计算。
// 不写数据库、不进入 publication、不伪装为 server stale；刷新后若 holdings 未保存可自然消失。
let mvHoldingsClientDirty = false;

function isHoldingsClientDirty() { return mvHoldingsClientDirty; }

// 幂等置位：用户真实编辑表单 → true，并刷新统一提示（主估值区 + Treemap 区）。
// 同一事件亦置位「优化结果已失效」mvHoldingsChangedAfterRun（清除点＝fresh 优化成功 / 有效 restore）；
// 该标记驱动组合分析指标区失效提示与前沿 Current Portfolio marker 隐藏。置位必须先于幂等早退：
// valuation dirty 已为 true 时再次编辑仍须重新置位；不复制 ticker / shares / 权重 / 价格比较逻辑。
function markHoldingsClientDirty() {
  if (typeof mvLastEffectiveAssets !== 'undefined' && mvLastEffectiveAssets) mvHoldingsChangedAfterRun = true;
  // 股数/ticker 的真实编辑必须立即清掉旧风险结果；与既有 ticker 事件的失效入口同源。
  if (typeof invalidateRiskAnalysisResult === 'function') invalidateRiskAnalysisResult();
  if (mvHoldingsClientDirty) return;
  mvHoldingsClientDirty = true;
  updateHoldingsStaleNotice();
}

// 幂等清除：restore 完成 / complete persisted 成功 / empty 成功 → false，并刷新统一提示。
function resetHoldingsClientDirty() {
  if (!mvHoldingsClientDirty) return;
  mvHoldingsClientDirty = false;
  updateHoldingsStaleNotice();
}

// server stale = 当前展示的 publication.stale（由 Treemap 状态 derive，不在此处伪造）。
// 仅读取既有 currentTreemapState，避免重复声明 server 维度。
function isHoldingsServerStale() {
  return !!(typeof currentTreemapState !== 'undefined' && currentTreemapState
    && currentTreemapState.stale === true);
}

// 显示时延迟求值：避免在模块加载期硬依赖 RZLang（sandbox / 降级环境会 ReferenceError），
// 同时修复"加载期冻结语言"缺陷——切换语言后下次刷新 stale 提示即使用新语言。
function getHoldingsStaleNoteText() {
  const rzLang =
    (typeof window !== 'undefined' && window.RZLang)
      ? window.RZLang
      : (typeof RZLang !== 'undefined' ? RZLang : null);

  if (rzLang && typeof rzLang.t === 'function') {
    return rzLang.t('portfolio.valuation.staleHoldings');
  }

  // 降级兜底：RZLang 不可用时仍展示批准的中文文案，不静默隐藏 stale 提示。
  return '持仓已变更，当前仍显示上次成功估值，请重新计算组合市值。';
}

// 主估值区提示的单独更新入口：只负责 #holdingsStaleNote，不触碰 Treemap 提示节点。
// Treemap 提示由 renderTreemapFromState 独占挂载；恢复链调用本函数避免重复堆叠。
function updateMainHoldingsStaleNotice(show) {
  if (typeof document === 'undefined') return;
  const mainEl = ensureMainStaleNoteEl();
  if (mainEl) mainEl.hidden = !show;
}

// 统一提示入口：client dirty 或 server stale 任一成立即显示；主估值区 + Treemap 区各自独立挂载
// （不重复堆叠），fresh / empty / 成功重置时移除。复用既有 showStaleHoldingsNoteInAll 保证 Treemap
// 文案与 server stale 完全一致（复用同一份 getHoldingsStaleNoteText() 延迟求值）。
function updateHoldingsStaleNotice() {
  if (typeof document === 'undefined') return;
  const show = mvHoldingsClientDirty || isHoldingsServerStale();
  updateMainHoldingsStaleNotice(show);
  if (typeof showStaleHoldingsNoteInAll === 'function'
      && typeof clearStaleHoldingsNoteInAll === 'function') {
    if (show) showStaleHoldingsNoteInAll(); else clearStaleHoldingsNoteInAll();
  }
}

// 主估值区提示节点（靠近 #sumTotal，无需切换 Treemap 页签即可见）。动态创建并复用单一节点，
// 通过 hidden 切换而非反复增删，杜绝重复堆叠。
function ensureMainStaleNoteEl() {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById('holdingsStaleNote');
  if (!el) {
    el = document.createElement('div');
    el.id = 'holdingsStaleNote';
    // 复用既有行内 warning 文字样式（.rv-msg 12px / .rv-msg-warn #d8b15a），与主估值区普通正文区分；
    // 不改变文案/role/aria，亦不引入第三套黄色常量。.rv-msg 无表格布局副作用，安全复用。
    el.className = 'holdings-stale-note rv-msg rv-msg-warn';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.hidden = true;
    el.textContent = getHoldingsStaleNoteText();
    // 插入主估值区：紧跟 #summaryRow 之后（#sumTotal 所在摘要卡片行下方），保证用户无需切页签即可见。
    const ref = document.getElementById('summaryRow');
    if (ref && ref.parentNode) ref.parentNode.insertBefore(el, ref.nextSibling);
    else {
      const noteRow = document.getElementById('sumNoteRow');
      if (noteRow && noteRow.parentNode) noteRow.parentNode.insertBefore(el, noteRow);
    }
  }
  const staleNoteText = getHoldingsStaleNoteText();
  if (el.textContent !== staleNoteText) el.textContent = staleNoteText;
  return el;
}

// NAV 末值（USD 中枢）按当前展示货币做 FX-aware 换算，复用既有 usdToDisplay / dispSymbol /
// canConvertCurrency，不复制第二套 FX 公式。
//   display=USD            → 直接 US$ 展示（同币种短路）。
//   display≠USD 且 FX 可用 → usdToDisplay 折算 + dispSymbol() 符号。
//   display≠USD 且 FX 不可用 → 明确降级 USD：数值与符号都用 USD，绝不把 USD 数值标成非 USD。
function fxAwareNavTotalArgs(usdTotal) {
  const dc = (typeof mvDisplayCurrency !== 'undefined') ? mvDisplayCurrency : 'USD';
  const sym = (typeof dispSymbol === 'function') ? dispSymbol() : 'US$';
  const fx = (typeof mvFx !== 'undefined') ? mvFx : null;
  const convertible = (typeof canConvertCurrency === 'function')
    ? canConvertCurrency('USD', dc, fx) : (dc === 'USD');
  if (convertible) {
    const v = (typeof usdToDisplay === 'function') ? usdToDisplay(usdTotal) : usdTotal;
    return { total: (typeof v === 'number' && isFinite(v)) ? v : usdTotal, currency: sym };
  }
  // 降级：FX 不可用 / 不可转换 → 明确以 USD 展示（数值 + 符号均为 USD）。
  return { total: usdTotal, currency: 'US$' };
}


function renderPortfolioDisplay() {
  if (!mvPortfolioUsdRows || !mvPortfolioUsdRows.length) {
    // 无 rows：立即返回，不触碰卡片与 Treemap（G40/J1 契约）。restore 早期
    // （rows 尚未由估值填充）与 FX-pending 暂缓窗口都会经过本分支，任何提前
    // 重绘都会打破 fresh-new「FX 就绪前不首绘」契约并虚增明细表调用计数；
    // empty 清空路径的明细/Treemap 清理由 applyValuationResult('empty') 显式完成。
    return;
  }
  const useFx = !!(mvFx && mvFx.available);
  const tot = useFx ? usdToDisplay(mvPortfolioUsdTotal)
                    : (isFinite(mvPortfolioTotalDisplay) ? mvPortfolioTotalDisplay : mvPortfolioUsdTotal);
  if (typeof renderTreemapFromState === 'function') {
    // Treemap 已解耦：只从 currentTreemapState 派生，不再直接用本函数的 mvPortfolioUsdRows。
    renderTreemapFromState();
  }
  if (typeof renderDetailTable === 'function') {
    // Phase 2：持仓明细始终逐项显示原始 rows（原始 ticker / 原始市值），不按代理关系合并行。
    // 空 group map ⇒ renderDetailTable 走 useGroups=false 逐项渲染，不产生任何前端代理归并。
    // rows 投影统一由 buildCurrentValuationDetailRows（声明于 current-valuation-apply.js，fresh / refresh 共用）完成。
    const rows = (typeof buildCurrentValuationDetailRows === 'function') ? buildCurrentValuationDetailRows() : [];
    renderDetailTable(rows, tot, {});
  }
}


// 确保 /fx 已加载后，统一刷新所有货币相关视图（当前组合 + NAV 曲线）
function refreshAllCurrencyViews() {
  // C6A：卡片属币种相关视图——币种切换 / FX 到达后必须按状态源（USD 权威值）
  // 以新币种上下文重绘 #sumTotal，否则卡片停留在旧币种金额。
  const done = function () {
    renderPortfolioDisplay();
    if (typeof repaintTotalValueCard === 'function') repaintTotalValueCard();
    updateNavTitle();
    renderNavChart();
  };
  if (mvFx && mvFx.available) { done(); }
  else { loadFx().then(done, done); }
}

function onDisplayCurrencyChange() {
  const sel = document.getElementById('displayCurrency');
  const cur = sel ? sel.value : DEFAULT_DISPLAY_CURRENCY;
  if (DISPLAY_CURRENCIES.indexOf(cur) < 0) return;
  mvDisplayCurrency = cur;
  refreshAllCurrencyViews();
  // 仅登录用户持久化偏好（与 mv_max_weight 同机制；游客只影响客户端展示）；主体判断经 ActorPolicy（preferences.write）
  if (ActorPolicy.can('preferences.write')) schedulePrefsSave();
}

// ── 偏好状态 ──
let mvCurrentOverrides = {};   // 当前内存中的「按标的收益调整」{TICKER: 数值(百分比)}
let mvPendingSeq = 0;          // 保存请求序号（兼容遗留账号切换语义；实际串行锁见 mvSaveInFlight）
let mvLastEffectiveAssets = null; // 最近一次优化得到的经典 MV 最终资产（用于对齐「按标的调整」UI）
// 历史数据基线：最近一次计算返回的 system_expected_returns（小数年化），键与 mvLastEffectiveAssets 同源。
// 只读展示用；绝不因为它有值就写入 override。由 renderMvDiagnostics（index.html）统一填充/清空。
let mvSystemReturns = {};
let mvFactorOverrides = {};   // 当前内存中的「因子收益预期调整」{FACTOR: 数值(百分比)}
let mvDraftPrefs = null;       // 当前编辑草稿（未保存；重绘前从 DOM 采集，保护防抖尚未保存的输入）
let mvLastSavedPrefs = null;   // 最近一次拉取/保存成功的有效偏好（已落库）

// ── K1B：统一串行「偏好保存协调器」已整体迁出至 portfolio-save-coordinator.js ──
// 本文件仅保留语言保存编排入口（requestLanguagePreferenceSave / applyAccountLanguagePreference）
// 与登出复位入口（resetToExample），其对 G9 私有状态的写入统一经两个 seam 收敛：
//   - mvCancelPendingSave()          （resetToExample 复位）
//   - mvMarkLanguageSaveAwaiting()   （语言 handshake 记账）
// 语言核心入口注入：语言点击只调用此函数，由既有完整 preferences 保存链负责实际保存。
if (typeof window !== 'undefined' && window.RZLang && typeof window.RZLang.setPersistHandler === 'function') {
  window.RZLang.setPersistHandler(requestLanguagePreferenceSave);
}

// 语言点击的保存请求（唯一入口）。返回值即「本次语言偏好保存完成信号」：
//   - 游客 / 游客态卡片（mvCanSave() false）→ 返回 null：无账户保存可等待、不提示失败；
//   - 已登录 → 返回 Promise：仅当本次语言偏好对应的 PUT /preferences 成功完成后 resolve，
//     明确失败时 reject（失败提示仍由下方归因处保证恰好一次）。
// 成功判据是「PUT 已成功完成」，不是「debounce 已排队 / 已 enqueue / fetch 已启动」。
// 绝不建立第二套 PUT 通道，也不在此处伪造账户初始化。
function requestLanguagePreferenceSave() {
  if (!mvCanSave()) return null;
  let settle = null;
  const waiter = new Promise(function (resolve, reject) {
    settle = { resolve: resolve, reject: reject };
  });
  // K1B：语言点击只标记「由语言变更触发」并登记等待者，私有状态写入收敛到保存协调器。
  mvMarkLanguageSaveAwaiting(settle);   // 置 _langSaveWaiter + _langSaveAwaiting
  schedulePrefsSave();        // 既有 600ms 防抖 + 串行队列（不取消防抖、不绕过 mvRunSaveLoop）
  return waiter;
}

// 账户显示语言恢复与首次保存编排（GET /preferences **成功**分支唯一入口；不得 await 阻塞业务恢复）。
//   - 账户已有 zh/en 且用户未点击 → 只应用语言，不写入
//   - 用户已点击 → 不应用迟到的账户旧值，但把点击结果通过既有保存链补写一次
//   - 账户为 null → 先等「初始语言」就绪（浏览器选择 / 地区默认 / en），再首次写入，
//     避免把首屏 fallback en 写库；等待期间账号变化则放弃（陈旧账户不得污染新账号）
async function applyAccountLanguagePreference(prefs, user) {
  if (typeof window === 'undefined' || !window.RZLang) return;
  var RZL = window.RZLang;
  var lpUid = (user && user.uid) ? user.uid : null;
  var lp = prefs ? prefs.language_preference : null;
  var userClicked = (typeof RZL.hasUserClickedLanguage === 'function') && RZL.hasUserClickedLanguage();
  var lpApplied = RZL.applyAccountPreference(lp);   // 用户已点击时内部直接拒绝，不改变页面语言
  // 语言即时重绘槽位已删除：账户偏好启动落地后，Header 账户文案与 NAV 曲线必须显式重绘一次，
  // 否则二者会停留在「本地语言先渲染」的状态。只在账户偏好**实际应用**的分支执行：
  //   - 用户已点击 → applyAccountPreference 返回 false，随后由整页刷新收敛，此处不重绘；
  //   - 账户值无效（null / 非法）→ 页面语言未变，不做无意义重绘。
  // 不触网、不 DELETE、不改 navSelectedDate、不写持久化、不弹 toast、不触发 reload。
  if (lpApplied === true && (lp === 'zh' || lp === 'en')) {
    if (typeof renderAccountText === 'function') renderAccountText();
    if (typeof renderNavChart === 'function') renderNavChart();
  }
  if (!lpUid) return;
  if (lp !== null && !userClicked) return; // 账户已有值且用户未点击：无需写入
  try {
    if (_langInitDoneUid === lpUid || _langInitPendingUid === lpUid) return;  // 同 uid 防重复入队
    mvMarkLanguageSaveAwaiting(null, lpUid);   // 等待期间也持有 pending，防止并发重复编排（seam 同时置 _langSaveAwaiting）
    if (typeof RZL.whenInitialLanguageReady === 'function') {
      await RZL.whenInitialLanguageReady();
    }
    const fbOwner = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
    if (!lpUid || !currentUser || !fbOwner || fbOwner.uid !== lpUid) { // await 后复核 Firebase 可信 uid 所有权：切换/登出 → 放弃（currentUser 形状不含 uid）
      if (_langInitPendingUid === lpUid) mvMarkLanguageSaveAwaiting(null, null);
      return;
    }
    schedulePrefsSave();                   // 既有完整快照保存链（含 language_preference）
  } catch (e) {
    // 语言编排失败不得影响业务恢复；不标记完成，后续登录/点击可重试
    if (_langInitPendingUid === lpUid) mvMarkLanguageSaveAwaiting(null, null);
  }
}
let mvHoldingsChangedAfterRun = false; // 上次成功计算后持仓表是否变更（用于提示复核收益调整）
// 中美港固定 9 因子（与 optimize.py FACTOR_DEFS 严格同名同序），仅作 UI 标签与回退；
// 优先采用后端返回的 factor_names。
const FACTOR_LABELS = {
  US_MARKET: 'optimization.factorName.usMarket', CHINA_US: 'optimization.factorName.chinaUs', HK_CHINA: 'optimization.factorName.hkChina',
  VALUE: 'optimization.factorName.valueGrowth', MOMENTUM: 'optimization.factorName.momentum', TERM: 'optimization.factorName.term',
  CREDIT_PROXY: 'optimization.factorName.creditProxy', COMMODITY: 'optimization.factorName.broadCommodities', GOLD: 'optimization.factorName.gold',
};
// 9 因子的 ETF 代理构造（与 optimize.py FACTOR_DEFS 完全一致），仅作 UI「构造」列展示，
// 不参与任何计算。全部为「多腿 − 空腿」价差，已无单腿绝对收益因子。
const FACTOR_CONSTRUCTIONS = {
  US_MARKET: 'VTI − BIL', CHINA_US: 'MCHI − VTI', HK_CHINA: 'EWH − MCHI',
  VALUE: 'IWD − IWF', MOMENTUM: 'MTUM − VTI', TERM: 'TLT − BIL',
  CREDIT_PROXY: 'HYG − IEI', COMMODITY: 'DBC − BIL', GOLD: 'GLD − BIL',
};
let mvFactorNames = Object.keys(FACTOR_LABELS);
// 因子行元素缓存 {FACTOR: {input, reset}}：renderFactorOverrideRows 建行时写入，
// renderFactorDiagnostics 据此回填「调整后数据」输入框的历史占位与显式状态。
// 每次重绘整体替换；resetToExample（登出）清空，避免跨账号残留已卸载节点。
let mvFactorRowEls = {};
let mvLastSuccessful = null;      // 上一次「成功/约束边界」结果的经典 MV 设置快照（供与当前设置对比，P9 最终修正 四）
let mvLastSuccessfulSavedAt = null; // 上一次成功结果的保存时间（ISO，来自 /portfolio；实时计算成功时为 null）


// 用已保存的 holdings 回填输入表
function prefillHoldings(holdings) {
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('holdings:prefillStart', { holdings: ProxyDebug.snapshot((holdings || []).map(function (h) { return h && h.ticker; })) });
  const tbody = document.getElementById('inputTbody');
  tbody.innerHTML = '';
  // 阶段 J3：批量恢复期间抑制 addRow 钩子里的逐行 syncRepOptions，
  // 避免「行未全部就绪」时误清已恢复的 representative_links；末尾统一重建一次。
  mvPrefillSuppressRepSync = true;
  mvPrefillSuppressDirty = true;
  try {
    (holdings || []).forEach(function (h) {
      if (h && h.ticker) addRow(h.ticker, h.shares != null ? h.shares : '');
    });
    // 登录用户恢复 holdings=[]：已确认的真实空组合，绝不回填游客示例 ETF。
    // 仅重置行计数并提供 1 行可编辑空白行；getInputData 对空白行返回 []，
    // 不影响空语义、不触发保存 / 估值 / 游客示例计算（游客示例仅由 initTable 在 anonymous 路径负责）。
    if (!(holdings && holdings.length)) {
      rowCount = 0;
      addRow();
    }
  } finally {
    mvPrefillSuppressRepSync = false;
    mvPrefillSuppressDirty = false;
  }
  // 持仓行就绪后，按当前持仓重建代表下拉，并把已保存（applyPreferencesToUI 已写入
  // mvRepresentativeLinks）且仍有效的映射套用到下拉；失效关系自动解除。
  if (typeof syncRepOptions === 'function') { try { syncRepOptions(); } catch (e) {} }
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('rep:finalState', { links: ProxyDebug.snapshot(mvRepresentativeLinks), selects: ProxyDebug.snapshot((function () { var o = []; try { document.querySelectorAll('#inputTbody tr').forEach(function (tr) { var s = tr.querySelector('.rep-select'); if (s) o.push({ row: s.dataset.ticker, value: s.value }); }); } catch (e) {} return o; })()) });
  // 同步「代理」列与每行代理下拉的可见性（登录显示 / 游客隐藏）
  if (typeof applyRepColumnVisibility === 'function') { try { applyRepColumnVisibility(); } catch (e) {} }
  // 阶段 I：持仓恢复后重新初始化本次优化池（保留会话排除状态；额外 Tag 跨会话清空）。
  if (typeof initOptimizationPool === 'function') { try { initOptimizationPool(); } catch (e) {} }
  // 阶段 I（持久化）：持仓就绪后，从「已保存偏好 / 游客 localStorage」恢复用户明确保存的优化标的。
  // 字段为 null / 缺失 → 保持按 holdings 初始化的状态；非空数组 → 按保存顺序重建（source 动态派生）。
  if (typeof restoreOptimizationTargets === 'function') { try { restoreOptimizationTargets(); } catch (e) {} }
  // 阶段 I（持久化）：持仓与优化池就绪后，恢复经典 MV 个股篮子成员（null / 空数组 / 顺序数组语义）。
  // 与 optimization_targets 恢复并列，均在 Firebase 登录 + 偏好 + 持仓就绪后执行。
  if (typeof restoreMvBasketMembers === 'function') { try { restoreMvBasketMembers(); } catch (e) {} }
  // 阶段 J1：登录恢复完成后按真实恢复结果设置组合信息折叠默认（仅一次；用户手动选择不被覆盖），
  // 并刷新摘要持仓数量。判定依据是本次实际恢复的已保存 holdings，而非 landing 示例持仓。
  if (typeof initPortfolioInfoCollapseDefault === 'function') {
    try { initPortfolioInfoCollapseDefault(!!(holdings && holdings.length)); } catch (e) {}
  }
  if (typeof updatePortfolioInfoSummary === 'function') {
    try { updatePortfolioInfoSummary(); } catch (e) {}
  }
  // K1B：登录恢复（GET /portfolio 成功）即把已落库持仓写入 savedHoldingsTickerSet，
  // 供后续 Proxy 保存的「是否在已保存持仓内」合法性判断（仅保存判断用，不影响数学）。
  try { mvSetSavedHoldings(holdings); } catch (e) {}
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('holdings:prefillEnd', { links: ProxyDebug.snapshot(mvRepresentativeLinks), savedHoldings: ProxyDebug.snapshot(savedHoldingsTickerSet) });
}

// 由 holdings 构造本地排序数据（与首屏示例渲染共用结构）
function buildLocalSorted(holdings) {
  const data = (holdings || [])
    .filter(function (h) { return h && h.ticker && h.shares > 0; })
    .map(function (h) { return { ticker: h.ticker, shares: h.shares, value: h.shares, weight: 0, unitLabel: '股' }; });
  const total = data.reduce(function (s, d) { return s + d.shares; }, 0) || 1;
  data.forEach(function (d) { d.weight = d.shares / total; });
  data.sort(function (a, b) { return b.weight - a.weight; });
  return data;
}

function _prefsUrl() {
  const base = (window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL) || '';
  return base.replace(/\/optimize$/, '/preferences');
}

// 系统默认上限（小数）：config.js 常量为唯一业务来源；沙箱未注入时回退 0.8。
function defaultMaxWeightFromConfig() {
  const cfg = (typeof window !== 'undefined' && window.PORTFOLIO_CONFIG) ? window.PORTFOLIO_CONFIG : null;
  return (cfg && Number.isFinite(cfg.DEFAULT_MV_MAX_WEIGHT_PCT)) ? cfg.DEFAULT_MV_MAX_WEIGHT_PCT / 100 : 0.8;
}

function getClientDefaultPreferences() {
  return { mv_stock_basket: [], mv_max_weight: defaultMaxWeightFromConfig(), mv_expected_returns_override: {},
           factor_expected_returns_override: {}, display_currency: DEFAULT_DISPLAY_CURRENCY,
           representative_links: {}, optimization_targets: null,
           mv_stock_basket_members: null, updated_at: null };
}

// 登录恢复序列：① Firebase 登录+token ② GET /portfolio bootstrap 采纳内存 scope
// ③ scope 就绪后并行 prefs / NAV / FX ④ 偏好先于持仓回填 ⑤ 恢复上次成功结果 ⑥ authLoadSeq 防竞态
// WorkBuddy 境内入口不强制邮箱验证；判定收顶层，避免 loadUserPortfolio 内新增决策分支。
function isWbEntryPortfolio() {
  return typeof location !== 'undefined' && location.hostname === 'risk-zoo.app.workbuddy.host';
}
function shouldBlockPortfolioLoad() {
  return currentUser.emailVerified === false && !isWbEntryPortfolio();
}

// 当前组合作用域的薄装配层：集中 typeof 守卫，避免恢复链路因组合级接线膨胀。
function rzScopeClear() {
  if (typeof RZPortfolioScope !== 'undefined') RZPortfolioScope.clear();
}

async function loadUserPortfolio() {
  const H = RZPortfolioLoadHelpers;
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
    H.logLoadStart(authLoadSeq + 1);
  }
  if (!currentUser) return;
  // L5：未验证邮箱禁止加载任何远端数据（持仓/偏好/NAV/旧结果），由待验证界面接管；
  // WorkBuddy 境内入口不强制验证，未验证用户同样恢复数据。
  if (shouldBlockPortfolioLoad()) return;
  // 身份切换：立即作废上一账号的当前组合 ID，迟到响应不得把它写回新会话。
  rzScopeClear();
  // 切换账号：进入即清空上一账号遗留的代理草稿，确保新账号绝不继承旧映射
  if (typeof mvRepresentativeLinks !== 'undefined') mvRepresentativeLinks = {}; if (typeof resetOptimizationSessionState === 'function') resetOptimizationSessionState();
  mvRepConfirmedSession = false; // 无条件重置：减少一个分支，抵消身份边界清理的新增守卫
  const user = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  if (!user) return;
  const seq = ++authLoadSeq;
  mvPendingSeq++; // 切换账号：取消旧账号挂起保存
  // C6A 消费者统一：切换/进入账号先清当前总额卡片状态源（'—'），
  // 防止上一账号估值残留到新账号 restore 完成（不触达 historical NAV）。
  if (typeof setCurrentValuationCard === 'function') setCurrentValuationCard('none');
  resetCollapseState(); // 登录/切换账号：折叠区回到默认收起，避免沿用上一身份的展开状态
  resetFactorDiagnosticsState(); // 同上：清空上一身份的因子诊断，A 账号旧诊断不得带入 B 账号
  let token;
  try { token = await user.getIdToken(); } catch (e) { return; }
  const baseUrl = (window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL) || '';
  const pfUrl = baseUrl.replace(/\/optimize$/, '/portfolio');
  let navRestorePromise = Promise.resolve();
  let fxLoadPromise = Promise.resolve();
  if (pfUrl) {
    try {
      const applyLanguage = (typeof applyAccountLanguagePreference === 'function') ? applyAccountLanguagePreference : undefined;
      // 新前端先取列表并以服务器 active ID bootstrap；列表失败返回 null → fail closed，
      // 不发组合级 scoped 请求、不猜测 ID。旧测试沙箱未装载切换器时保持无 ID 兼容路径。
      const hasSwitcher = (typeof RZPortfolioSwitcher !== 'undefined'
        && typeof RZPortfolioSwitcher.bootstrap === 'function');
      const activeId = hasSwitcher ? await RZPortfolioSwitcher.bootstrap(token, user, seq) : undefined;
      if (activeId !== null) {
        // FX 与组合归属无关，但在 portfolio GET 返回后启动（保留既有首阶段顺序）。
        const startFx = function () {
          fxLoadPromise = loadFx().then(function () { refreshAllCurrencyViews(); }, function () {});
        };
        const restore = await H.loadScoped(token, seq, user, pfUrl, activeId,
          _prefsUrl(), applyLanguage, loadNavHistory, buildLocalSorted, startFx);
        if (restore) navRestorePromise = restore.navRestorePromise;
      }
    } catch (e) { /* 静默：恢复失败不影响正常使用 */ }
  }
  H.log('auth:loadComplete', function () {
    return { seq: seq, links: ProxyDebug.snapshot(mvRepresentativeLinks) };
  });

  // C6A 消费者统一：historical NAV 不再覆盖 #sumTotal；恢复链路尾部仅复位 client dirty。
  // bootstrap 失败时两条 promise 均为已 resolve，仍复位 dirty，不留上一账号状态。
  await H.finishRestore(currentUser, navRestorePromise, fxLoadPromise);
}

// 组合切换 / 创建 / 删除后的 scoped 恢复：复用与 bootstrap 完全相同的加载链，
// 但不重新取 token、不发 FX / 估值 / YTD / 风险 / 优化请求，不消耗 quota。
// 组合级 YTD 恢复：与父级 CV publication 同源，additive 读取 valuation.ytd。
// 有 ytd → applyPortfolioYtd(ytd)；无 ytd → 同一不可用路径（rerun/empty）。
// 不新增请求、不复制状态机；迟到响应由调用方 switch guard 隔离。
function applyRestoredYtd(publication) {
  if (typeof applyPortfolioYtd !== 'function') return;
  const valuation = publication && publication.format === 'new'
    ? publication.valuation : null;
  const ytd = valuation && typeof valuation.ytd === 'object' && valuation.ytd
    ? valuation.ytd : { status: 'data_unavailable' };
  applyPortfolioYtd(ytd);
}

async function reloadPortfolioForSwitch(user, seq, token, portfolioId, switchGuard) {
  // 组合级 YTD：切换开始即与下游分析 Tab 同批清除，复用同一不可用路径（无专用 clear helper）。
  // 不在切换时调 /portfolio-ytd；迟到响应仍由既有 switch guard 隔离。
  if (typeof applyPortfolioYtd === 'function') {
    applyPortfolioYtd({ status: 'data_unavailable' });
  }
  const H = RZPortfolioLoadHelpers;
  const baseUrl = (window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.API_URL) || '';
  const pfUrl = baseUrl.replace(/\/optimize$/, '/portfolio');
  const applyLanguage = (typeof applyAccountLanguagePreference === 'function') ? applyAccountLanguagePreference : undefined;
  // 只协调并下传：expected ID 用显式 portfolioId，不用 active 指针；guard 交给
  // 加载链做五项匹配，本函数不复制 load/apply/restore 逻辑。
  const restore = await H.loadScoped(token, seq, user, pfUrl, portfolioId,
    _prefsUrl(), applyLanguage, loadNavHistory, buildLocalSorted, null, switchGuard);
  if (restore) await H.finishRestore(currentUser, restore.navRestorePromise, Promise.resolve());
}

// ── Current Valuation publication 恢复（自 loadUserPortfolio 原样抽出）────────────
// 职责单一：把本次 GET 响应里的 current_valuation_publication 发布到 Treemap / 总额卡片 /
// 摘要 / 详细持仓。不重估、不写库、不读历史 NAV、不触碰 Optimization Draft，也不承担风险分析 Draft 恢复。
// 调用点在 loadUserPortfolio 内、applyApiResult('old') 之后（原位置），因此「Treemap 只反映
// 当前组合、不被历史优化结果的过期市值覆盖」这一时序保证不变。
function applyRestoredCurrentValuation(data) {
  // C5B-2：只消费统一编排器发布的 current_valuation_publication；缺失或不可用时为 null。
  // stale / invalid / none / legacy 不产生错误绘制数据。账号切换后的陈旧 GET 响应已由
  // 调用方 seq 守卫丢弃，此处不受影响。
  const publication = (data.current_valuation_publication && typeof data.current_valuation_publication === 'object')
    ? data.current_valuation_publication : null;
  // YTD 与父级 CV 同源恢复：有 ytd section 才恢复，否则 data_unavailable（rerun/empty）。
  if (typeof applyRestoredYtd === 'function') applyRestoredYtd(publication);
  if (typeof applyCurrentTreemapValuation === 'function') {
    const adaptedCv = (typeof adaptCurrentValuationPublication === 'function')
      ? adaptCurrentValuationPublication(publication)
      : null;
    applyCurrentTreemapValuation({
      holdings: Array.isArray(data.holdings) ? data.holdings : [],
      currentValuation: adaptedCv,
      source: 'refresh_restore',
    });
    // C6A：stale 恢复也必须在主估值区显示重估引导。放在 applyCurrentTreemapValuation
    // 之后，此时 currentTreemapState.stale 才是后端 publication 的结论。只更新主区节点，
    // Treemap 提示仍由 renderTreemapFromState 独占挂载，避免同一次恢复堆叠两份提示。
    updateMainHoldingsStaleNotice(isHoldingsServerStale() || mvHoldingsClientDirty);
    // C6A 消费者统一：restore 卡片真源 = publication 发布的 Snapshot，
    // 不再用 historical NAV 末值覆盖（裁决：NAV 不反向决定当前总额）。stale 时
    // adaptedCv 仍携带旧成功 Snapshot total（继续显示旧值）；无 Snapshot → '—'，
    // 不用 NAV 末点冒充当前估值。
    if (typeof setCurrentValuationCardFromValuation === 'function') {
      setCurrentValuationCardFromValuation(adaptedCv);
    }
    // C6A 消费者统一：恢复链路须与 fresh 共用同一摘要更新函数，使 #sumCount 与
    // Treemap / #sumTotal 卡片同源于同一合法 Snapshot；缺失 / 损坏 → 安全空态（'—'）。
    // 组合预期与风险不在此摘要内：其权威来源是 Optimization 的
    // current_portfolio_analysis，由 applyApiResult 统一渲染，更新市值成功不得覆盖。
    if (typeof applyCurrentValuationSummary === 'function') {
      applyCurrentValuationSummary(adaptedCv);
    }
    // 仅 fresh-new + 非 USD 显示货币 + FX 未就绪 时暂缓首次 Treemap 重绘
    // （不闪现错误币种）；FX 成功/失败后由 loadFx().then(refreshAllCurrencyViews) 沿既有
    // 链路自动重绘。其余情况（legacy / none / stale / invalid / USD / FX 已就绪）立即同步重绘，
    // 保持既有行为，不依赖 loadFx() Promise 完成顺序。
    const fxAvailable = !!(typeof mvFx !== 'undefined' && mvFx && mvFx.available);
    const displaySym = (typeof dispSymbol === 'function') ? dispSymbol() : 'HK$';
    const isFreshNew = !!publication && publication.format === 'new'
      && publication.stale !== true && !!adaptedCv;
    const deferFirstRender = isFreshNew && !fxAvailable && displaySym !== '$';
    if (!deferFirstRender && typeof renderTreemapFromState === 'function') renderTreemapFromState();
    // C6A 消费者统一：详细持仓（页面底部「详细持仓」表）恢复链须与 fresh 共用同一投影 +
    // 渲染入口（buildCurrentValuationDetailRows / renderDetailTable），使详细持仓与 Treemap /
    // 卡片 / 摘要同源于同一份合法 Snapshot（修复刷新后详细持仓消失缺口）。缺失 / 损坏 /
    // stale-without-valuation → 安全空态（detailTbody 清空），不残留旧内容（与摘要、Treemap 同处理）。
    // deferFirstRender 与 Treemap 同源：fresh-new + 非 USD + FX 未就绪时暂缓首次明细渲染，
    // FX 就绪后由 refreshAllCurrencyViews → renderPortfolioDisplay 沿既有链路重绘。
    if (typeof applyCurrentValuationDetail === 'function') {
      applyCurrentValuationDetail(adaptedCv, deferFirstRender);
    }
  }
}

// 从 UI 收集偏好（override 仅含当前 UI 中有效输入；清空/NaN 的 key 已在输入时删除）
// API 约定：mv_max_weight 为小数（默认 0.8）；mv_expected_returns_override 为小数年化（0.09 = 9%）。
// UI 输入框以百分比展示/录入（9 → 9%），故此处统一 ÷100 转回小数发给后端。
function collectPreferencesFromUI() {
  const mwEl = document.getElementById('mvMaxWeight');
  const mwPct = mwEl ? parseFloat(mwEl.value) : NaN;
  const mw = (isFinite(mwPct) && mwPct > 0 && mwPct <= 100) ? mwPct / 100 : defaultMaxWeightFromConfig();
  const ov = {};
  for (const k of Object.keys(mvCurrentOverrides)) {
    const v = mvCurrentOverrides[k];
    // 极端值仅软提示、不自动截断（后端亦只做有限性校验）；此处仅排除非有限值。
    if (typeof v === 'number' && isFinite(v)) ov[k] = v / 100;
  }
  const fov = {};
  for (const k of Object.keys(mvFactorOverrides)) {
    const v = mvFactorOverrides[k];
    if (typeof v === 'number' && isFinite(v)) fov[k] = v / 100; // 百分比 → 小数年化
  }
  // 证券代表关系草稿：仅发送仍合法的条目（成员/代表均须在持仓中、非自环）。
  // 为空对象 {} 时后端按「无代表关系」处理；Oracle 仍是权威校验层。
  const rep = {};
  if (typeof mvRepresentativeLinks !== 'undefined' && mvRepresentativeLinks && typeof mvRepresentativeLinks === 'object') {
    // 合法成员范围 = 完整持仓（含 shares = 0 的虚拟持仓）：只放宽 ticker 范围，代理结构与算法不变。
    // 缺席时（离线沙箱 / 旧加载顺序）回退估值子集；用 fromEntries 装配，保持既有复杂度登记值。
    const tick = (typeof getHoldingsTickerSet === 'function') ? getHoldingsTickerSet() : Object.fromEntries((typeof getInputData === 'function' ? getInputData() : []).map(function (d) { return [d.ticker, 1]; }));
    for (const k of Object.keys(mvRepresentativeLinks)) {
      const v = mvRepresentativeLinks[k];
      // K1B 补丁：与 getInputData() 同标准规范化（trim+大写）后再与持仓交集比较，
      // 保证 member key 与 getInputData 的 Set value 使用同一 normalization，杜绝 raw/空格 ticker
      // 导致合法 holding-to-holding 关系被过滤、发送空 representative_links 覆盖已保存关系。
      const ku = String(k).trim().toUpperCase(), vu = String(v).trim().toUpperCase();
      // 组合外代理：representative 在作用域外但为「外部已验证代表」→ 放行（member 仍必须在持仓）。
      // 外部已验证判定收口到 representative-links-ui.js 的 repValueAllowed，避免本函数复制分支。
      if (tick[ku] && repValueAllowed(tick, vu) && ku !== vu) rep[ku] = vu;
    }
  }
  // 本次优化标的：以原始权威池（optimizationTags，未折叠 Proxy）的归一化代码数组保存，
  // 顺序保留 UI 顺序。不保存 source / 有效池 / excludedHoldings / Proxy 折叠数——
  // 这些均可由「原始池 + 当前 holdings + representative_links」在恢复时确定性派生。
  const otRaw = (typeof getOptimizationTickers === 'function') ? getOptimizationTickers() : [];
  const otSeen = {};
  const optimization_targets = [];
  otRaw.forEach(function (t) {
    const u = String(t == null ? '' : t).trim().toUpperCase();
    if (!u || otSeen[u]) return;
    if (!/^[A-Za-z0-9.\-]+$/.test(u) || u.length > 20) return;
    otSeen[u] = 1;
    optimization_targets.push(u);
  });
  // 个股篮子成员：保存「成员定义本身」（映射 + 去重 + 持仓过滤），不保存与有效优化池的交集。
  // 交集只在 /optimize 请求体内成立（见 getOptimizationBasket），绝不回写定义。
  const mbRaw = (typeof getTreemapBasketMembers === 'function')
    ? getTreemapBasketMembers() : (typeof mvBasket !== 'undefined' && mvBasket ? mvBasket : []);
  const mv_stock_basket_members = Array.isArray(mbRaw) ? mbRaw.slice() : [];
  const result = { mv_stock_basket: (typeof mvStockBasketEnabled !== 'undefined') ? !!mvStockBasketEnabled : true,
                   mv_max_weight: mw,
                   mv_expected_returns_override: ov, factor_expected_returns_override: fov,
                   display_currency: mvDisplayCurrency, representative_links: rep,
                   optimization_targets: optimization_targets,
                   mv_stock_basket_members: mv_stock_basket_members };
  // L3-A：语言偏好随完整快照提交（PUT /preferences 按字段保留语义，绝不可只发语言一项；
  // 仅当语言核心存在时才带此字段，避免旧客户端语义下写入被拒绝的 null）。
  if (typeof window !== 'undefined' && window.RZLang && typeof window.RZLang.currentLang === 'function') {
    result.language_preference = window.RZLang.currentLang();
  }
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
    let inputTickers = null;
    try { inputTickers = (getInputData() || []).map(function (d) { return d.ticker; }); } catch (e) {}
    ProxyDebug.log('prefs:collectSnapshot', { seq: (typeof mvSaveSeq !== 'undefined') ? mvSaveSeq : null, links: ProxyDebug.snapshot(rep), inputTickers: ProxyDebug.snapshot(inputTickers) });
  }
  return result;
}


// K1B 代理关系保存状态：使用独立 id（mvProxySaveStatus），与优化器自有的
// mvSaveStatus（charts-frontier.js 内）隔离，避免重复 id 导致 getElementById 命中错误元素。
function mvSetProxyStatus(text, type) {
  const el = document.getElementById('mvProxySaveStatus');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'mv-status' + (type ? ' ' + type : '');
}


// K1B：统一串行偏好保存协调器
// ─────────────────────────────────────────────────────────────────────────
// 设计：
//  • 同一时刻最多一个 PUT /preferences 在途（mvSaveInFlight 串行锁）。
//  • 每次 enqueue 都以「最新完整快照」为准（collectPreferencesFromUI 始终返回全量）。
//  • 请求在途期间又发生修改 → 记录 mvSaveAgain，当前请求结束后立即再发最新快照。
//  • 普通设置经 600ms 防抖；Proxy 修改绕过防抖立即入队（scheduleRepSave 调本函数）。
//  • 旧响应（mySeq 已被更新的 enqueue 覆盖）不得显示「已保存」覆盖新快照的「正在保存」。
//  • 游客 / 游客态卡片不保存；切换账号时 mvSaveOwnerUid 不符则放弃在途请求。
//  • 不改变 PUT 请求结构（body 仍为完整 preferences）。

// 仅登录用户且非游客态卡片才允许保存；主体判断经 ActorPolicy（preferences.write，等价既有「currentUser 存在」判定；emailVerified/owner/额度不参与 capability）；is-guest 为独立 UI 状态，绝不由此替代
function mvCanSave() {
  if (!ActorPolicy.can('preferences.write')) return false;
  const card = document.getElementById('mvSettingsCard');
  const fcard = document.getElementById('factorSettingsCard');
  if ((card && card.classList.contains('is-guest')) ||
      (fcard && fcard.classList.contains('is-guest'))) return false;
  return true;
}

// 已落库持仓集合辅助（仅保存合法性判断）
function mvIsInSavedHoldings(t) {
  return !!(savedHoldingsTickerSet && savedHoldingsTickerSet[String(t).toUpperCase()]);
}
// 代理关系保存前置判定（只在发出 PUT 前做本地预检，绝不替代服务端校验）：
//   - member 必须在已落库持仓内（绝不放宽）；
//   - representative 必须在已落库持仓内，或命中「组合外已验证代表」会话集合
//     mvRepExternalVerified —— 判定收口到 repValueAllowed（与 collectPreferencesFromUI
//     同一 predicate），不新建第二套 verified registry，也不复制外部验证状态；
//   - 未验证的组合外代表仍在此被拦截（不发送必然 400 的 PUT）；服务端保存时仍会
//     逐一做 provider 身份验证（server.py::_prepare_representative_links_for_save）。
function mvRepLinksAllSaved(links) {
  if (!links || typeof links !== 'object') return true;
  for (const k of Object.keys(links)) {
    const v = links[k];
    if (!mvIsInSavedHoldings(k) || !repValueAllowed(savedHoldingsTickerSet, String(v).toUpperCase())) {
      if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:scopeCheck', { ok: false, links: ProxyDebug.snapshot(links), missingMember: k, missingRep: v, savedHoldings: ProxyDebug.snapshot(savedHoldingsTickerSet) });
      return false;
    }
  }
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled && Object.keys(links).length) ProxyDebug.log('prefs:scopeCheck', { ok: true, links: ProxyDebug.snapshot(links), savedHoldings: ProxyDebug.snapshot(savedHoldingsTickerSet) });
  return true;
}


// 绑定「经典 MV 参数」卡内控件事件（设置块随图表每次重建，旧监听器随 innerHTML 销毁，故重建后重绑）。
// 每个元素均带 __*Bound 标记，重复调用不会叠加监听器。

// 设置块重建后初始化：应用登录/游客态 + 绑定事件。
// 经典 MV 参数卡（mvSettingsCard）与因子收益预期卡（factorSettingsCard）均由
// renderFrontierChart 在 ①/② 优化器区内动态生成，故每次渲染后必须重初始化。

// 偏好保存失败的结构化 reason → 中文提示（阶段 J3）。
// 只读后端结构化 reason/error 字段，不做英文 message 全文匹配；未知/缺失 → null，
// 由调用方回退为「临时网络或服务错误」通用消息。不静默删除服务端拒绝的关系。
const PREF_SAVE_ERROR_MAP = {
  representative_not_in_holdings: 'optimization.preferences.error.representativeNotInHoldings',
  invalid_representative_links: 'optimization.preferences.error.representativeInvalid',
  representative_self_link: 'optimization.preferences.error.representativeInvalid',
  representative_cycle: 'optimization.preferences.error.representativeInvalid',
  representative_chain: 'optimization.preferences.error.representativeInvalid',
  representative_not_found: 'optimization.preferences.error.representativeNotFound',
  representative_validation_unavailable: 'optimization.preferences.error.representativeValidationUnavailable',
  representative_links_too_large: 'optimization.preferences.error.representativeInvalid',
  invalid_stock_basket: 'optimization.preferences.error.stockBasketInvalid',
  invalid_max_weight: 'optimization.preferences.error.maxWeightInvalid',
  invalid_override_value: 'optimization.preferences.error.overrideValueInvalid',
  invalid_factor_override_value: 'optimization.preferences.error.factorOverrideValueInvalid',
  invalid_display_currency: 'optimization.preferences.error.displayCurrencyInvalid',
};
function prefSaveErrorMessage(reason) {
  if (reason && typeof reason === 'string' && Object.prototype.hasOwnProperty.call(PREF_SAVE_ERROR_MAP, reason)) {
    return PREF_SAVE_ERROR_MAP[reason];
  }
  return null;
}

// 初始化偏好面板：绑定事件 + 初始游客态
// 绑定统一走 bindMvCardEvents（带 __*Bound 幂等标记）；此处不得再直接 addEventListener，
// 否则设置块若已存在于 DOM 中，会与重绘后的 bindMvCardEvents 叠加成两个 change/input 监听。

// 钩住 addRow/removeRow：输入表结构变化时同步收益调整 UI（不破坏原有渲染逻辑）
if (typeof addRow === 'function') {
  const _origAddRow = addRow;
  addRow = function (t, s) {
    _origAddRow(t, s);          // 统一入口 markHoldingsClientDirty 已置位优化失效标记
    try { renderOverrideRows(); } catch (e) {}
    // 新行加入后重建代表下拉选项（并解除失效映射）。
    // 阶段 J3：批量恢复（prefillHoldings）期间抑制，避免 scope 不全时误清已恢复关系。
    try { if (typeof syncRepOptions === 'function' && !mvPrefillSuppressRepSync) syncRepOptions(); } catch (e) {}
    // 阶段 J1：行数变化后刷新组合信息摘要持仓数量。
    try { if (typeof updatePortfolioInfoSummary === 'function') updatePortfolioInfoSummary(); } catch (e) {}
  };
}
if (typeof removeRow === 'function') {
  const _origRemoveRow = removeRow;
  removeRow = function (btn) {
    _origRemoveRow(btn);        // 统一入口 markHoldingsClientDirty 已置位优化失效标记
    try { renderOverrideRows(); } catch (e) {}
    // 删除某证券后：所有指向它的代表关系随之解除（改回「自身」）
    try { if (typeof syncRepOptions === 'function') syncRepOptions(); } catch (e) {}
    // 阶段 J1：行数变化后刷新组合信息摘要持仓数量。
    try { if (typeof updatePortfolioInfoSummary === 'function') updatePortfolioInfoSummary(); } catch (e) {}
  };
}

// 持久化失败时的固定横幅提示
function showPersistenceWarning() {
  let b = document.getElementById('persistWarn');
  if (!b) {
    b = document.createElement('div');
    b.id = 'persistWarn';
    b.setAttribute('role', 'alert');
    b.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:rgba(196,117,106,0.96);'
      + 'color:#fff;font-size:13px;font-weight:600;text-align:center;padding:9px 12px;box-shadow:0 2px 8px rgba(0,0,0,.3)';
    document.body.appendChild(b);
  }
  b.textContent = RZLang.t('optimization.persistence.holdingsNavUnsaved');
}

function clearPersistenceWarning() {
  const b = document.getElementById('persistWarn');
  if (b) b.remove();
}

// 真实登出后回退到游客示例（含偏好面板复位 + 取消挂起保存）
function resetToExample() {
  // 阶段 J1：登出回游客 → 组合信息折叠回默认展开，下次登录按真实恢复结果重新判定。
  if (typeof resetPortfolioInfoCollapse === 'function') { try { resetPortfolioInfoCollapse(); } catch (e) {} }
  clearPersistenceWarning();
  // C6A 消费者统一：登出清当前总额卡片状态源（'—'）；示例结果属于 optimization
  // result 形状，不再驱动当前总额卡片（契约 8）。
  if (typeof setCurrentValuationCard === 'function') setCurrentValuationCard('none');
  clearNav();   // 登出/切换账号：彻底移除 NAV 卡、清空数组与 SVG、失效未完成请求
  rzScopeClear(); // 登出：内存组合 ID 立即失效
  // K1B：登出只在保存等待完成（mvWaitForSave）之后才进入此处；不再于保存进行中取消队列。
  // 保存协调器私有状态复位统一收敛到 mvCancelPendingSave（不在此直接写 G9 状态）。
  mvCancelPendingSave();
  mvPendingSeq++;  // （遗留序号占位，保留以兼容账号切换语义）
  mvDraftPrefs = null; if (typeof resetOptimizationSessionState === 'function') resetOptimizationSessionState(); // 登出：清空草稿与本身份候选池会话状态
  mvLastSavedPrefs = null;    // 登出：清空已保存（游客无账号）
  mvSystemReturns = {};       // 登出：清空历史数据基线（上一账号的资产收益不得残留）
  mvFactorRowEls = {};        // 登出：丢弃已卸载的因子行节点引用（避免跨账号写入旧 DOM）
  resetCollapseState();       // 登出：折叠区回到默认收起
  resetFactorDiagnosticsState(); // 登出：清空已登录身份的因子诊断，回到初次计算引导
  applyGuestPreferences();
  initTable();
  calculatePortfolio(true, false, EXAMPLE_OPTIMIZE_RESULT, { valuation: EXAMPLE_VALUATION_RESULT, risk: EXAMPLE_RISK_RESULT });
}
