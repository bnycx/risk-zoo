// public/js/factor-diagnostics-ui.js — 因子预期收益诊断（Factor Diagnostics）的专用状态、
// 陈旧判定与渲染（F4 职责自 portfolio.js 迁出）。
//
// 职责（严格限定，不扩展）：
//   1. 专用状态   —— mvFactorDiag（结构化多维状态）与 mvFactorLastGood*（最近一次成功诊断快照）；
//   2. 专用常量   —— FACTOR_POOL_VERSION / VALUATION_CURRENCY_VERSION / RETIRED_FACTOR_KEYS；
//   3. 陈旧判定   —— isStaleFactorPool / isStaleValuationCurrency（两条互不相干的独立维度）；
//   4. 状态派生   —— factorDiagMap / hasPendingOverride / setFactorDiagState；
//   5. 状态应用   —— setFactorDiagnostics / resetFactorDiagnosticsState / applyFactorDiagnostics；
//   6. DOM 渲染   —— factorDiagStatusChips / renderFactorDiagnostics（含 fmtFactorDiagTime）。
// 这是一条完整流水线：陈旧判定 → 写状态 → 派生 → 渲染。状态与它的唯一写入者一起迁出，
// 拆分会让状态留在 portfolio.js、写入者搬走，形成双向耦合。
// 不建立通用诊断框架 / class / controller / registry / 事件总线 / getter-setter。
//
// 共享数据（所有权不变，仍在 portfolio.js；本文件只在调用期读取，不复制、不改语义）：
//   FACTOR_LABELS      因子标签与回退因子序；mvFactorNames 后端返回的因子名；
//   mvFactorRowEls     因子行元素缓存（renderFactorOverrideRows 建行时写入）；
//   mvFactorOverrides  用户当前的因子 override（百分比）。
//   这些变量由 portfolio.js 声明且排在本文件之后加载，故本文件顶层绝不读取它们——顶层只有
//   function 声明与自身状态/常量的字面量，无 TDZ、无 ReferenceError、无加载期 DOM 副作用。
// 依赖：RZLang.t（i18n-core.js）、document、原生 Object / Array / Set / Date / isFinite。
// 约束：顶层 classic function declarations；无 IIFE、无 use strict、无 import/export、不挂 window；
//   不触发保存 / dirty / stale / 网络请求 / 事件。
// 迁移说明：除 isStaleFactorPool 外，五个状态、三个常量与其余十个函数与迁出前逐字一致，仅更换
//   所属文件；调用方（portfolio.js / return-override-ui.js / optimization-results-ui.js）仍按原
//   全局名解析，参数与返回不变。
//   isStaleFactorPool 是唯一例外：其「因子名集合比对」在迁出前是内联两段循环，此处抽为顶层
//   factorNamesAreStale（本文件私有工具，非对外 API）。原因不是风格偏好——新文件的每个函数在
//   diff 作用域门禁里都被视为「全新函数」，approx_cc 硬线为 warning.cc(20)
//   （scripts/code_health_change_scope.py::collect_zero_debt_js_approx），而该函数在 portfolio.js
//   里本来就是 21（既有文件只需过 critical cc=50）。逐字迁入会让 PR 门禁必红；抽取后父函数
//   21→16、helper 6。判定语义、输入规范化、比较顺序、RETIRED_FACTOR_KEYS 处理与两个版本号判定
//   均未变，并已用确定性差分样本证明抽取前后结果一致。

// 当前因子池版本（与 optimize.py FACTOR_POOL_VERSION 一致）。历史结果版本不符 → 提示重新计算。
const FACTOR_POOL_VERSION = 'china_hk_us_v1';
// 当前估值货币口径版本（与 optimize.py VALUATION_CURRENCY_VERSION 一致）。
// 与因子池版本是两条互不相干的线：一份结果可以「因子池新、货币口径旧」，也可以反过来，
// 两个提示各判各的、可同时出现。缺失或不符 → 提示重新计算（只提示，不改写历史结果）。
const VALUATION_CURRENCY_VERSION = 'usd_hub_v1';
// 已退役因子键：仅用于识别旧结果/旧草稿，绝不映射到任何新因子（口径不同）。
const RETIRED_FACTOR_KEYS = ['BIOTECH', 'HK_MARKET'];

// 因子预期收益诊断（历史数据 → 调整后数据）：来自本次计算或上次成功结果。
// ── 结构化状态：三个维度正交，必须可组合显示，禁止互斥单行分支、禁止从 DOM 文字反推 ──
//   data               当前展示的诊断对象（可为 null）
//   source             'fresh' | 'old' | 'none'  —— 数据来源维度；不会被 pending 覆盖
//   currentUnavailable 本次计算未产生可用因子收益基准 —— 计算状态维度；不会被 old 覆盖
//   unavailableReason  'no_diagnostics'（本次成功但缺诊断）| 'run_failed'（本次整体失败）| null
//   pending            用户已改因子假设、尚未重算 —— 草稿维度；不清除 source / savedAt
//   savedAt            source='old' 时旧成功结果的真实保存时间；无可靠时间为 null（绝不伪造）
//   hasDiagnostics     当前是否有可展示的诊断数据（由 data 派生，setFactorDiagState 统一维护）
//   staleFactorPool    当前展示的结果使用的是旧版因子池（无版本号或因子集不匹配）—— 独立维度，
//                      与 source / currentUnavailable / pending 均不互斥，只提示、不自动迁移数据
//   staleValuationCurrency
//                      当前展示的结果使用的是旧版估值货币口径（无 valuation_currency_version
//                      或值不符）—— 又一个独立维度，与 staleFactorPool 各判各的、可同时出现
let mvFactorDiag = {
  data: null,
  source: 'none',
  currentUnavailable: false,
  unavailableReason: null,
  pending: false,
  savedAt: null,
  hasDiagnostics: false,
  staleFactorPool: false,
  staleValuationCurrency: false,
};
// 最近一次成功诊断：仅作为「旧成功结果」展示来源，绝不冒充本次计算（使用时 source 必须为 old）。
let mvFactorLastGoodDiag = null;
let mvFactorLastGoodSavedAt = null;
let mvFactorLastGoodStale = false;  // 该份 last-good 诊断是否来自旧版因子池
// 该份 last-good 结果是否来自旧版估值货币口径。本次计算失败时沿用它，
// 保证「新计算失败不覆盖旧成功结果」——提示跟着屏幕上真正展示的那份结果走。
let mvFactorLastGoodStaleCurrency = false;
// 将诊断对象转为 key→factor 映射（忽略非法/缺失项）。
function factorDiagMap() {
  const m = {};
  if (mvFactorDiag.data && Array.isArray(mvFactorDiag.data.factors)) {
    mvFactorDiag.data.factors.forEach(function (f) { m[f.key] = f; });
  }
  return m;
}

// 用户是否已在「上次成功诊断」之后修改了因子假设（尚未重新计算）。
// 任一因子的当前输入（小数年化）与诊断中记录的上次 override 不一致即视为待应用。
function hasPendingOverride() {
  const diag = mvFactorDiag.data;
  const diagOv = {};
  if (diag && Array.isArray(diag.factors)) {
    diag.factors.forEach(function (f) { if (f.override != null) diagOv[String(f.key)] = f.override; });
  }
  const userOv = {};
  for (const k of Object.keys(mvFactorOverrides)) {
    const v = mvFactorOverrides[k];   // 百分比
    if (typeof v === 'number' && isFinite(v)) userOv[String(k)] = v / 100;
  }
  const keys = new Set(Object.keys(diagOv).concat(Object.keys(userOv)));
  for (const k of keys) {
    const a = diagOv[k], b = userOv[k];
    if (a == null || b == null) { if (a !== b) return true; }
    else if (Math.abs(a - b) > 1e-9) return true;
  }
  return false;
}

// 旧成功结果时间：委托共享 fmtSavedAt（统一 locale 来源、无效值合同与非法日期处理）。
function fmtFactorDiagTime(iso) {
  return fmtSavedAt(iso);
}

// 由结构化状态组合状态文案（每个维度一枚 chip，可同时出现）。纯函数，不读 DOM。
//   source=old            → 「最近成功计算（时间）；当前表格显示该次历史基准」
//   currentUnavailable    → 「本次因子收益数据不可用」/「本次计算未产生可用因子收益基准」
//   pending               → 「已修改因子假设，重新计算后应用于结果」
// old 不隐藏 unavailable，pending 不隐藏 old —— 三者互不覆盖。
function factorDiagStatusChips(s) {
  const chips = [];
  // 旧因子池提示是独立维度：无论有无诊断、无论 fresh/old，只要展示的是旧版结果都置顶提示。
  if (s.staleFactorPool) {
    chips.push({
      cls: 'mv-diag-stale-pool',
      text: RZLang.t('optimization.factorDiagnostics.status.stalePool'),
    });
  }
  // 旧货币口径提示：与上面的旧因子池提示互相独立，各判各的，可同时出现（两枚 chip 并列）。
  if (s.staleValuationCurrency) {
    chips.push({
      cls: 'mv-diag-stale-currency',
      text: RZLang.t('optimization.factorDiagnostics.status.staleCurrency'),
    });
  }
  if (!s.hasDiagnostics) {
    // 无任何可展示诊断：仅三种互斥情形（本次不可用 / 旧结果缺字段 / 从未计算）
    if (s.currentUnavailable) {
      // 状态 2：已计算但本次因子数据不可用
      chips.push({ cls: 'mv-diag-unavailable', text: RZLang.t('optimization.factorDiagnostics.status.unavailable') });
    } else if (s.source === 'old') {
      // 状态 4：旧结果没有 diagnostics
      chips.push({ cls: 'mv-diag-old', text: RZLang.t('optimization.factorDiagnostics.status.oldNoData') });
    } else {
      // 状态 1：从未计算 —— 状态区显示清晰引导（不含「请先计算」）
      chips.push({ cls: '', text: RZLang.t('optimization.factorDiagnostics.status.firstRunGuide') });
    }
    return chips;
  }
  if (s.currentUnavailable) {
    chips.push({
      cls: 'mv-diag-unavailable',
      text: (s.unavailableReason === 'run_failed')
        ? RZLang.t('optimization.factorDiagnostics.status.unavailableRunFailed')
        : RZLang.t('optimization.factorDiagnostics.status.unavailable'),
    });
  }
  if (s.source === 'old') {
    const t = fmtFactorDiagTime(s.savedAt);
    chips.push({
      cls: 'mv-diag-old',
      text: RZLang.t('optimization.factorDiagnostics.status.recentSuccessPrefix') + (t ? ('（' + t + '）') : '') + RZLang.t('optimization.factorDiagnostics.status.recentSuccessSuffix'),
    });
  } else if (s.source === 'fresh' && !s.currentUnavailable) {
    chips.push({ cls: 'mv-diag-fresh', text: RZLang.t('optimization.factorDiagnostics.status.fresh') });
  }
  if (s.pending) {
    chips.push({ cls: 'mv-diag-pending', text: RZLang.t('optimization.factorDiagnostics.status.pending') });
  } else if (s.source === 'fresh' && !s.currentUnavailable) {
    chips.push({ cls: 'mv-diag-ok', text: RZLang.t('optimization.factorDiagnostics.status.applied') });
  }
  return chips;
}

// 填充三列表的「历史数据」列 + 「调整后数据」输入占位，以及状态区。
// 文案完全由结构化状态推导，绝不从 DOM 文字反推；
// 无数据时显示「完成首次计算后显示」/「暂无可用数据」，绝不显示 0 或伪造基准。
function renderFactorDiagnostics() {
  const s = mvFactorDiag;
  const map = factorDiagMap();
  const names = (mvFactorNames && mvFactorNames.length) ? mvFactorNames : Object.keys(FACTOR_LABELS);
  const pct = function (x) {
    return fmtStatPercent(x);
  };
  // pending 是状态的一部分（唯一真源在此计算并写回），render 只负责组合展示。
  s.pending = !!(s.hasDiagnostics && hasPendingOverride());
  // 无任何可展示诊断时的回退占位（仅当某单元格确实没有数值时落到此处）：
  //  · 仅「从未计算」（source=none 且从未尝试）→ 「完成首次计算后显示」；
  //  · 其余无诊断情形（本次不可用 / 旧结果缺诊断字段）→ 「暂无可用数据」。
  //  即：只要「没有任何旧成功 diagnostics」就显示「暂无可用数据」（用户规则 3 / 本消息原话）。
  //  关键：有旧成功诊断（source=old 且 hasDiagnostics=true）时「历史数据」列必渲染旧 baseline，
  //        根本不会走到此处回退，因此不会与状态栏「当前表格显示该次历史基准」自相矛盾（rule 2/4）。
  const neverCalc = (s.source === 'none' && !s.currentUnavailable);
  const emptyCell = neverCalc ? RZLang.t('optimization.factorDiagnostics.availableAfterFirstRun') : RZLang.t('optimization.factorDiagnostics.noData');
  names.forEach(function (f) {
    const d = map[f];
    const baseEl = document.getElementById('fdiagBaseline_' + f);
    const base = (d && typeof d.baseline === 'number' && isFinite(d.baseline)) ? d.baseline : null;
    if (baseEl) baseEl.textContent = (base != null) ? pct(base) : emptyCell;
    // 「调整后数据」输入框：未调整时用历史数据做视觉占位（不写入 value，不进 override）；
    // 无历史数据时：从未计算 → 「完成首次计算后显示」，其余 → 中性示例占位，绝不填 0 冒充基准。
    const row = mvFactorRowEls[f];
    if (row && row.input) {
      const bp = (base != null) ? (base * 100).toFixed(2) : '';
      row.input.placeholder = bp || (neverCalc ? RZLang.t('optimization.factorDiagnostics.availableAfterFirstRun') : RZLang.t('optimization.factorDiagnostics.inputExample'));
      row.input.dataset.baseline = bp;
      if (typeof row.sync === 'function') row.sync();
    }
  });
  const st = document.getElementById('factorDiagStatus');
  if (!st) return;
  st.innerHTML = '';
  st.className = 'mv-diag-status-row';
  factorDiagStatusChips(s).forEach(function (c) {
    const sp = document.createElement('span');
    sp.className = 'mv-diag-chip' + (c.cls ? ' ' + c.cls : '');
    sp.textContent = c.text;
    st.appendChild(sp);
  });
}

// 合并式状态写入：未指定的维度保持原值；hasDiagnostics 始终由 data 派生。
function setFactorDiagState(patch) {
  const next = Object.assign({}, mvFactorDiag, patch || {});
  const d = next.data;
  next.hasDiagnostics = !!(d && Array.isArray(d.factors) && d.factors.length);
  if (!next.hasDiagnostics) next.data = d || null;
  if (next.source !== 'old') next.savedAt = null;   // 只有旧成功结果才带时间，fresh 绝不显示旧时间
  mvFactorDiag = next;
  renderFactorDiagnostics();
}

// 因子名集合是否已陈旧：数量不符、缺少当前任一因子、或出现已退役键（BIOTECH / HK_MARKET）。
// 只做集合比对——不读版本号、不改写数据、不做键映射。"没有任何因子信息"与版本号判定仍在
// isStaleFactorPool 内，口径与迁出前一致。
function factorNamesAreStale(names) {
  const cur = Object.keys(FACTOR_LABELS);
  if (names.length !== cur.length) return true;
  for (let i = 0; i < cur.length; i++) {
    if (names.indexOf(cur[i]) === -1) return true;
  }
  for (let i = 0; i < RETIRED_FACTOR_KEYS.length; i++) {
    if (names.indexOf(RETIRED_FACTOR_KEYS[i]) !== -1) return true;
  }
  return false;
}

// 判定一份结果/诊断是否来自旧版因子池。判定只读、不改写任何历史数据、不做键映射。
// 命中任一即为「旧」：
//   1. 结果与诊断都没有 factor_pool_version（旧版本根本没写过这个字段）；
//   2. 记录的版本号与当前 FACTOR_POOL_VERSION 不一致；
//   3. 因子名集合与当前 9 因子不一致（含出现已退役键 BIOTECH / HK_MARKET）。
function isStaleFactorPool(apiResult, diag) {
  const r = apiResult || {};
  const d = diag || r.factor_expected_returns_diagnostics || null;
  const ver = r.factor_pool_version || (d && d.factor_pool_version) || null;
  let names = Array.isArray(r.factor_names) ? r.factor_names.slice() : null;
  if (!names && d && Array.isArray(d.factors)) {
    names = d.factors.map(function (f) { return f && f.key; });
  }
  // 完全没有任何因子信息（例如从未计算 / 结果里没有因子段）→ 不算「旧因子池」，不误报。
  if (!ver && !names) return false;
  if (!ver) return true;
  if (ver !== FACTOR_POOL_VERSION) return true;
  if (names) return factorNamesAreStale(names);
  return false;
}

// 判定一份结果是否来自旧版估值货币口径。只读判定，不改写任何历史 result_json、不做迁移。
// 命中任一即为「旧」：
//   1. 结果里根本没有 valuation_currency_version（旧后端从未写过这个字段）；
//   2. 记录的版本号与当前 VALUATION_CURRENCY_VERSION 不一致。
// 与 isStaleFactorPool 完全独立：两者各读各的字段，互不参考、互不覆盖。
// 传入的东西不像一份结果（如 null / 空对象 / 从未计算）→ 一律返回 false，避免空状态误报。
function isStaleValuationCurrency(apiResult) {
  const r = apiResult || {};
  const looksLikeResult = !!(r.optimization_status || r.mv || r.input
    || r.valuation_currency_version || r.canonical_valuation_currency);
  if (!looksLikeResult) return false;
  return r.valuation_currency_version !== VALUATION_CURRENCY_VERSION;
}

// 直接设置当前展示的诊断来源（页面恢复/重绘等）：source ∈ fresh | old | none。
// 只拿得到 diagnostics、拿不到整份结果，无法判定货币口径 → 该维度显式置 false（宁可不提示，
// 也不能靠 Object.assign 合并把上一份结果的货币标记残留下来）。
function setFactorDiagnostics(diag, source, savedAt) {
  setFactorDiagState({
    data: diag || null,
    source: source || 'none',
    savedAt: (savedAt != null) ? savedAt : null,
    currentUnavailable: false,
    unavailableReason: null,
    staleFactorPool: diag ? isStaleFactorPool(null, diag) : false,
    staleValuationCurrency: false,
  });
}

// 认证边界复位（登录 / 切换账号 / 登出）：清空 last-good，避免 A 账号旧诊断泄漏到 B 账号。
function resetFactorDiagnosticsState() {
  mvFactorLastGoodDiag = null;
  mvFactorLastGoodSavedAt = null;
  mvFactorLastGoodStale = false;
  mvFactorLastGoodStaleCurrency = false;
  setFactorDiagState({
    data: null, source: 'none', savedAt: null,
    currentUnavailable: false, unavailableReason: null, pending: false,
    staleFactorPool: false, staleValuationCurrency: false,
  });
}

// 由一次计算结果应用诊断。isFresh=true 为本次实时计算，false 为恢复的上次成功结果。
// 关键语义：本次没算出诊断时，source 必须落到 old（若有历史）并同时置 currentUnavailable，
// 两个维度并存 —— 旧 baseline 绝不被标成本次估计。
function applyFactorDiagnostics(apiResult, isFresh, savedAt) {
  const diag = (apiResult && apiResult.factor_expected_returns_diagnostics) || null;
  const status = (apiResult && apiResult.optimization_status) || '';
  const succeeded = (status === 'success' || status === 'constraint_boundary');
  // 因子池版本判定与「诊断是否可用」正交：即使本次失败/无诊断，只要展示的是旧结果就要提示。
  const stale = isStaleFactorPool(apiResult, diag);
  // 货币口径判定又是一条独立的线：只读 valuation_currency_version，不参考因子池结论。
  const staleCcy = isStaleValuationCurrency(apiResult);

  if (!isFresh) {
    // 恢复上次成功结果：source 恒为 old；旧 result_json 缺 diagnostics 时兼容降级，不抛异常
    mvFactorLastGoodDiag = diag;
    mvFactorLastGoodSavedAt = diag ? ((savedAt != null) ? savedAt : null) : null;
    mvFactorLastGoodStale = stale;
    mvFactorLastGoodStaleCurrency = staleCcy;
    setFactorDiagState({
      data: diag, source: 'old', savedAt: diag ? savedAt : null,
      currentUnavailable: false, unavailableReason: null,
      staleFactorPool: stale, staleValuationCurrency: staleCcy,
    });
    return;
  }

  if (succeeded && diag) {
    // 本次成功且有诊断：更新 last-good，按「本次计算」展示（不带任何旧时间）
    mvFactorLastGoodDiag = diag;
    mvFactorLastGoodSavedAt = (savedAt != null) ? savedAt : null;
    mvFactorLastGoodStale = stale;
    mvFactorLastGoodStaleCurrency = staleCcy;
    setFactorDiagState({
      data: diag, source: 'fresh', savedAt: null,
      currentUnavailable: false, unavailableReason: null,
      staleFactorPool: stale, staleValuationCurrency: staleCcy,
    });
    return;
  }

  // 本次未产生可用诊断：区分「成功但缺诊断」与「整体失败」，两种文案不同。
  // 本次失败绝不覆盖旧成功结果 —— 旧诊断继续展示，其「旧因子池」标记也随之保留。
  const reason = succeeded ? 'no_diagnostics' : 'run_failed';
  if (mvFactorLastGoodDiag) {
    // 保留旧成功诊断继续展示，但必须同时标为 old + 本次不可用（不静默冒充 fresh）
    // 货币口径同理沿用 last-good：屏幕上是哪份结果，提示就描述哪份，
    // 本次失败既不清掉旧提示、也不让失败结果的字段冒充"已升级"。
    setFactorDiagState({
      data: mvFactorLastGoodDiag, source: 'old', savedAt: mvFactorLastGoodSavedAt,
      currentUnavailable: true, unavailableReason: reason,
      staleFactorPool: !!mvFactorLastGoodStale,
      staleValuationCurrency: !!mvFactorLastGoodStaleCurrency,
    });
  } else {
    // 没有任何可展示的旧结果：屏幕上不存在"某份结果"，两个版本提示都无从谈起。
    setFactorDiagState({
      data: null, source: 'none', savedAt: null,
      currentUnavailable: true, unavailableReason: reason,
      staleFactorPool: false, staleValuationCurrency: false,
    });
  }
}
