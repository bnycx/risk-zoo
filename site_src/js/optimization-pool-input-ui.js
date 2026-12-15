// public/js/optimization-pool-input-ui.js — 本次优化标的（Optimization Pool）输入层职责（B8-2 自 index.html 主内联脚本提取）。
//
// 职责（严格限定，不扩展）：
//   1. 优化池权威状态：optimizationTags / sessionExtraCache / excludedHoldings /
//      poolFirstInit / optTickerSubmitting（页面会话级；不持久化数据库）。
//   2. 归一化与校验：lightNormalize / validateTickerFormat / validateTickerApiUrl / validateTickerApi。
//   3. 派生与作用域：getOptimizationTickers / getEffectiveOptimizationTickers / getProxyFoldCount /
//      effectiveOfRawTicker / isExtraTicker / isAdditionalTicker / getProxyScopeTickers。
//   4. 持久化触发：persistOptimizationTargets / restoreOptimizationTargets（进入 portfolio.js 统一保存机制）。
//   5. 输入与反馈：setOptPoolHint。
//      [已退休] setOptInputStatus / onOptTickerInputChange / showOptSuggest /
//      hideOptSuggest / showOptYahoo / hideOptYahoo：单证券输入验证与建议 UI 已退役，
//      名称仅为退役踪迹保留（守卫据此锁定不复活），现行代码不再定义。
//   6. 渲染与交互：tagNameTicker / renderOptimizationTags / updateOptPoolSummary / closeOptimizationTag。
//   7. 池协调：initOptimizationPool / reconcileOptimizationPoolWithHoldings /
//      syncOptimizationPoolWithHoldings（现行入口，覆盖式同步组合信息持仓）。
//      [已退休] addAllRealHoldings / addOptimizationTickerFromInput /
//      addPoolTickerViaSessionCache / commitVerifiedExtraToPool：自由添加入口已退役，
//      名称仅为退役踪迹保留（守卫据此锁定不复活），现行代码不再定义；
//      新增证券唯一入口是「组合信息」（含虚拟持仓）。
//
// 状态：optimizationTags / sessionExtraCache / excludedHoldings / poolFirstInit / optTickerSubmitting（页面会话级）。
// 依赖（仅调用期）：
//   - 读取 main-inline 中声明的 MAX_ASSET_ROWS / API_URL / currentUser
//     （DEFAULT_ROWS 属输入表职责，仍由 main-inline 声明与使用，本文件不读取）；
//   - 调用 representative-links-ui 能力：读取 mvRepresentativeLinks、调用 syncRepOptions（typeof 守卫）；
//   - 调用 mv-basket-ui 能力：canonicalizeMvStockBasket / renderMvBasket；
//   - 通过 portfolio.js 触发偏好保存队列：mvCanSave / schedulePrefsSave（typeof 守卫调用）。
// 约束：顶层 classic function declarations + 顶层 let；无 IIFE、无严格模式指令、
//       无 import/export；不显式写 window；加载期不访问 DOM / Firebase / 网络；
//       不改文案、验证流程、保存触发顺序与 UI 刷新顺序。
//

// ═════════════════════════════════════
// 阶段 I：本次优化标的 Tag 编辑器（仅当前页面会话；不持久化、不进入持仓/市值/NAV/Treemap/详细持仓）
// ═════════════════════════════════════
// optimizationTags：本次明确参与优化的完整权威池。每项 { ticker: 归一化大写代码,
//   source: 'holding' | 'extra' }。'holding' = 真实持仓身份；'extra' = 仅用于旧偏好/旧会话
//   数据恢复的兼容路径，非现行新增入口（自由添加已退役；新增唯一入口是「组合信息」）。
// 同一规范化 ticker 只能有一个 Tag（无双重 Tag）。本数组即新 POST /optimize 的 optimization_tickers。
let optimizationTags = [];
// 会话级额外标的缓存：归一化代码 → 验证结果元数据（复用，避免重复查询 Yahoo）。
// 仅用于旧偏好/旧会话数据恢复的兼容路径，非现行新增入口；
// 即「当前会话已验证但被删除的额外 ticker」再添加时复用，不进入优化池、不持久化。
let sessionExtraCache = {};
// 当前会话内被用户从优化池排除的真实持仓（增量协调用；页面刷新自然清空）。
let excludedHoldings = (typeof Set !== 'undefined') ? new Set() : {};
// 首次初始化标记：仅页面首次初始化时应用现有篮子默认/偏好（V.13）；会话内重建不重置篮子。
let poolFirstInit = false;
// 最近一次成功优化的权威运行快照（运行时状态，绝不写入 Preferences）：
// { tickers: 后端 effective_tickers, intent: 本次提交的 canonical 意图池, excluded: 是否被筛掉过 }
// 普通 reload / 登出 / 切号后为 null，直到再次成功运行优化。
let lastEffectiveOptimizationRun = null;
// 当前设置是否自上次成功运行后发生变化（true 时列表显示本地意图，不称旧结果为当前有效）。
let optimizationPoolDirty = true;

// 轻量归一化（仅用于前端即时去重/比较，与后端 normalize_symbol 行为尽量一致；
// 真实权威去重与归一化仍由 Oracle 执行）。
function lightNormalize(s) {
  s = (s || '').trim().toUpperCase();
  if (!s) return s;
  if (s.endsWith('.HK')) {
    const code = s.split('.')[0];
    if (/^\d+$/.test(code)) return code.padStart(4, '0') + '.HK';
  }
  if (/^\d+$/.test(s)) {
    if (s.length <= 4) return s.padStart(4, '0') + '.HK';
    if (s.length === 5) return s + '.HK';
    if (s.length === 6) {
      if (s[0] === '0' || s[0] === '3') return s + '.SZ';
      if (s[0] === '6') return s + '.SS';
    }
  }
  return s;
}

// 本次优化标的的归一化代码数组（原始权威池，供 Proxy 作用域 / 原始状态复用）。
function getOptimizationTickers() {
  return optimizationTags.map(function (t) { return t.ticker; });
}

// K4B：有效优化池 = 原始池 × representative_links 派生（member→representative、去重、稳定序）。
// 用于：本次优化标的 Tag pool 展示、经典 MV 篮子可选池、/optimize 的 optimization_tickers。
// 纯派生：不修改 optimizationTags / excludedHoldings / representative_links。
// 运行时 helper 缺失（离线沙箱按需抽取）时安全回退原始池。
// 虚拟持仓批次：派生结果再与组合信息当前全部有效 ticker（含 shares = 0 虚拟持仓）取交集
// ——已从组合信息删除的证券，即使仍留在旧 Preferences / 旧池状态里，也不得进入展示或请求。
function getEffectiveOptimizationTickers() {
  const raw = getOptimizationTickers();
  const derived = (typeof deriveEffectiveOptimizationTickers === 'function')
    ? deriveEffectiveOptimizationTickers(raw, mvRepresentativeLinks || {}) : raw.slice();
  const eff = (typeof restrictPoolToCurrentTickers === 'function') ? restrictPoolToCurrentTickers(derived) : derived;
  // 设置变化（含 representative 映射变化）自动使上一轮权威池失效：
  // 不发后端请求、不扣额度、不改写用户意图，只把显示切回本地 holding / extra。
  if (typeof lastEffectiveOptimizationRun !== 'undefined' && lastEffectiveOptimizationRun
      && typeof optimizationPoolDirty !== 'undefined'
      && JSON.stringify(eff) !== JSON.stringify(lastEffectiveOptimizationRun.intent)) {
    optimizationPoolDirty = true;
  }
  return eff;
}

// 优化池 ∩ 组合信息当前全部有效 ticker（实际持仓 + 虚拟持仓），归一化后比较。
// 只做交集：不重建池、不新增排除列表、不写 Preferences、不改变 shares / 代理关系。
// getCurrentTickers 不可用（离线沙箱按需抽取）或组合信息为空时原样返回：
// 空组合已由上游「请至少输入一个有效证券」门禁拦截，不在此另造第二套空态语义。
function restrictPoolToCurrentTickers(pool) {
  if (typeof getCurrentTickers !== 'function') return pool;
  let current = [];
  try { current = getCurrentTickers().map(function (t) { return lightNormalize(t); }); } catch (e) { return pool; }
  if (!current.length) return pool;
  return pool.filter(function (t) { return current.indexOf(lightNormalize(t)) >= 0; });
}

// 当前显示列表：有未失效的成功运行结果时用后端权威 effective_tickers，否则用本地意图。
function getDisplayedOptimizationTickers() {
  const intent = getEffectiveOptimizationTickers();
  if (typeof lastEffectiveOptimizationRun !== 'undefined' && typeof optimizationPoolDirty !== 'undefined'
      && !optimizationPoolDirty && lastEffectiveOptimizationRun) {
    return lastEffectiveOptimizationRun.tickers.slice();
  }
  return intent;
}

function invalidateOptimizationRun() { if (typeof optimizationPoolDirty !== 'undefined') optimizationPoolDirty = true; }

function getOptimizationPoolState() {
  return {
    dirty: !!optimizationPoolDirty,
    hasRun: !!lastEffectiveOptimizationRun,
    displayed: getDisplayedOptimizationTickers(),
    excluded: !!(lastEffectiveOptimizationRun && lastEffectiveOptimizationRun.excluded),
  };
}

// 正式 /optimize 成功后调用：以响应的权威集合更新显示，绝不写 Preferences，
// 绝不永久删除用户保存的 extra 意图。
function applyEffectiveOptimizationResult(result) {
  const list = result && result.effective_tickers;
  if (!Array.isArray(list)) return false;
  const seen = {}, tickers = [];
  list.forEach(function (t) {
    const u = lightNormalize(t);
    if (u && !seen[u]) { seen[u] = 1; tickers.push(u); }
  });
  const intent = getEffectiveOptimizationTickers();
  lastEffectiveOptimizationRun = {
    tickers: tickers, intent: intent.slice(),
    excluded: intent.some(function (t) { return tickers.indexOf(t) < 0; }),
  };
  optimizationPoolDirty = false;
  renderOptimizationTags();
  return true;
}

// 身份边界（登出 / 同页切换账号）：清空全部本身份会话状态，随后由既有恢复链重建。
function resetOptimizationSessionState() {
  optimizationTags = [];
  sessionExtraCache = {};
  excludedHoldings = (typeof Set !== 'undefined') ? new Set() : {};
  lastEffectiveOptimizationRun = null;
  optimizationPoolDirty = true;
  if (typeof mvBasket !== 'undefined') mvBasket = [];
  if (typeof renderMvBasket === 'function') renderMvBasket();
  renderOptimizationTags();
  if (typeof window !== 'undefined' && window.RZRiskAnalysis
      && typeof window.RZRiskAnalysis.invalidate === 'function') {
    window.RZRiskAnalysis.invalidate();
  }
}

// 行内改 ticker（不增删行）：移除旧 holding、加入新 holding、保留 extra，立即失效旧权威池。
function replaceHoldingInOptimizationPool(oldTicker, newTicker) {
  const oldU = lightNormalize(oldTicker), newU = lightNormalize(newTicker);
  if (!oldU || oldU === newU) return;
  optimizationTags = optimizationTags.filter(function (t) {
    return lightNormalize(t.ticker) !== oldU || t.source === 'extra';
  });
  if (excludedHoldings && excludedHoldings.delete) excludedHoldings.delete(oldU);
  if (newU && !optimizationTags.some(function (t) { return lightNormalize(t.ticker) === newU; })) {
    optimizationTags.push({ ticker: newU, source: 'holding' });
  }
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();
  renderOptimizationTags();
  if (typeof renderMvBasket === 'function') renderMvBasket();
}

// 列表旁的两条说明（动态创建一次，复用现有 optPoolContent 区域，不新增 Card）。
function ensurePoolNoticeEls() {
  const box = document.getElementById('optTagList');
  if (!box || !box.parentNode || typeof box.parentNode.insertBefore !== 'function') return null;
  let note = document.getElementById('optPoolAdmissionNotice');
  let state = document.getElementById('optPoolRunState');
  if (!note) {
    note = document.createElement('span');
    note.id = 'optPoolAdmissionNotice'; note.className = 'opt-pool-sub';
    box.parentNode.insertBefore(note, box);
  }
  if (!state) {
    state = document.createElement('span');
    state.id = 'optPoolRunState'; state.className = 'opt-pool-hint';
    box.parentNode.insertBefore(state, box);
  }
  return { note: note, state: state };
}

function renderOptimizationPoolNotice() {
  const els = ensurePoolNoticeEls();
  if (!els) return;
  els.note.textContent = RZLang.t('optimization.pool.admissionNotice');
  let key = 'optimization.pool.stateNotRun';
  if (lastEffectiveOptimizationRun && optimizationPoolDirty) key = 'optimization.pool.stateDirty';
  else if (lastEffectiveOptimizationRun && lastEffectiveOptimizationRun.excluded) key = 'optimization.pool.runExcluded';
  else if (lastEffectiveOptimizationRun) key = 'optimization.pool.stateUpdated';
  els.state.textContent = RZLang.t(key);
}

// K4B：原始池中被有效 Proxy 折叠的 member 数量（>0 时展示「已按代理关系合并重复标的」）。
function getProxyFoldCount() {
  const links = (mvRepresentativeLinks && typeof mvRepresentativeLinks === 'object') ? mvRepresentativeLinks : {};
  let n = 0;
  getOptimizationTickers().forEach(function (t) {
    const u = String(t).toUpperCase();
    if (links[u] && String(links[u]).toUpperCase() !== u) n++;
  });
  return n;
}

// ── 本次优化标的 持久化（仅登录用户；游客不持久化任何产品状态）──
// 仅保存原始权威池的归一化代码数组（顺序 = UI 顺序）；不保存 source / 有效池 /
// excludedHoldings / Proxy 折叠数。source（holding/extra）在恢复时按当前 holdings 动态派生。
// 有效优化池由 Proxy 关系在渲染时（getEffectiveOptimizationTickers）派生，不读取任何持久化有效池。

// 触发一次持久化：仅登录用户合并进现有 /preferences 保存机制（防抖队列）。
// 仅手动增加 / 删除 / 加入全部持仓后调用，绝不为渲染 / 初始化动作调用。
// 游客不调用（mvCanSave 为 false），不写 localStorage / preferences / 数据库；刷新后回到默认示例。
function persistOptimizationTargets() {
  if (typeof mvCanSave === 'function' && mvCanSave()) {
    if (typeof schedulePrefsSave === 'function') schedulePrefsSave();
  }
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();
}

// 从已登录账号的持久化偏好恢复本次优化标的：
// 取 mvLastSavedPrefs.optimization_targets（server 返回，可能为 null）。
// null / 字段缺失 → 保持 initOptimizationPool 已建立的「全部 holdings」状态，不做任何覆盖。
// 非空数组 → 按保存顺序重建 optimizationTags；source 按当前 holdings 动态派生；
// WorkBuddy 境内入口不强制邮箱验证；判定收顶层，避免 restoreOptimizationTargets 内新增决策分支。
function canRestoreOptimizationTargets() {
  return currentUser && (currentUser.emailVerified || isWbEntryPool());
}
function isWbEntryPool() {
  return typeof location !== 'undefined' && location.hostname === 'risk-zoo.app.workbuddy.host';
}

// 重建 excludedHoldings（池中缺失的真实持仓 = 被排除）；最后重绘。
// 有效优化池由 Proxy 关系在渲染时（getEffectiveOptimizationTickers）派生，不读取任何持久化有效池。
// 仅在 Firebase 登录确认且 preferences 与 holdings 均就绪后调用（prefillHoldings 中）。
function restoreOptimizationTargets() {
  // 仅登录用户；游客不恢复。WorkBuddy 境内入口不强制邮箱验证，未验证用户同样恢复。
  if (!canRestoreOptimizationTargets()) return;
  const src = (typeof mvLastSavedPrefs !== 'undefined' && mvLastSavedPrefs)
    ? mvLastSavedPrefs.optimization_targets : null;
  if (!Array.isArray(src)) return; // null / 缺失 → 保持按 holdings 初始化
  // 归一化 + 去重 + 保序
  const seen = {};
  const ordered = [];
  src.forEach(function (t) {
    const u = lightNormalize(t);
    if (!u || seen[u]) return;
    if (!/^[A-Za-z0-9.\-]+$/.test(u) || u.length > 20) return;
    seen[u] = 1;
    ordered.push(u);
  });
  if (!ordered.length) return;
  // 当前真实持仓（canonical），用于动态派生 source；holding 优先于 extra
  const reals = {};
  if (typeof getCurrentTickers === 'function') {
    getCurrentTickers().forEach(function (t) { reals[lightNormalize(t)] = 1; });
  }
  optimizationTags = ordered.map(function (u) {
    return { ticker: u, source: reals[u] ? 'holding' : 'extra' };
  });
  // 重建 excludedHoldings：池中缺失的真实持仓 = 用户曾排除
  excludedHoldings = (typeof Set !== 'undefined') ? new Set() : {};
  if (typeof getCurrentTickers === 'function') {
    getCurrentTickers().forEach(function (t) {
      const u = lightNormalize(t);
      if (!seen[u] && excludedHoldings.add) excludedHoldings.add(u);
    });
  }
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();                 // 恢复的只是意图，不是上一轮权威池
  if (typeof renderOptimizationTags === 'function') renderOptimizationTags();
  if (typeof renderMvBasket === 'function') renderMvBasket();
  if (typeof syncRepOptions === 'function') syncRepOptions();
}

// K4B：原始 tag → 其有效代表 ticker（member 映射，非 member 保留自身）。
function effectiveOfRawTicker(rawTicker) {
  const u = String(rawTicker == null ? '' : rawTicker).trim().toUpperCase();
  if (!u) return '';
  const links = (mvRepresentativeLinks && typeof mvRepresentativeLinks === 'object') ? mvRepresentativeLinks : {};
  const rep = links[u];
  return (rep && String(rep).toUpperCase() !== u) ? String(rep).trim().toUpperCase() : u;
}

// 某归一化代码是否为「额外」来源 Tag（供 Proxy 下拉区分渲染）。
function isExtraTicker(norm) {
  const u = (norm || '').toUpperCase();
  return optimizationTags.some(function (t) { return t.source === 'extra' && t.ticker === u; });
}

// 兼容别名：Proxy 下拉渲染仍用 isAdditionalTicker。
function isAdditionalTicker(norm) { return isExtraTicker(norm); }

// Proxy 选择器/校验的作用域：真实持仓 + 额外 Tag（归一化大写）。
// 用于让额外标的可作为代理目标/成员，同时与真实持仓区分（渲染时标注「额外」）。
function getProxyScopeTickers() {
  const out = [];
  const seen = {};
  getCurrentTickers().forEach(function (t) {
    const u = (t || '').toUpperCase();
    if (u && !seen[u]) { seen[u] = 1; out.push(u); }
  });
  optimizationTags.forEach(function (t) {
    if (!seen[t.ticker]) { seen[t.ticker] = 1; out.push(t.ticker); }
  });
  return out;
}

function validateTickerFormat(raw) {
  const s = (raw || '').trim();
  if (!s) return { ok: false, message: RZLang.t('optimization.pool.validation.emptyTicker') };
  if (!/^[A-Za-z0-9.\-]+$/.test(s)) return { ok: false, message: RZLang.t('optimization.pool.validation.invalidCharacters') };
  if (s.indexOf('.') !== s.lastIndexOf('.')) return { ok: false, message: RZLang.t('optimization.pool.validation.multiplePeriods') };
  return { ok: true };
}

function validateTickerApiUrl() {
  const base = (typeof API_URL !== 'undefined' && API_URL) ? API_URL : '/optimize';
  return base.replace(/\/optimize$/, '/validate-ticker');
}

// 复用现有单 ticker 验证 + Yahoo 身份确认能力（后端 /validate-ticker 复用
// normalize_and_validate 与 resolve_identity_detailed + 公共身份缓存/单次重试/单飞）。
// 现行用途：正式持仓 / 虚拟持仓 / 代表关系的单证券身份校验（asset-validation-ui.js:241、
// representative-links-ui.js:376）；不查询当前价格或 FX，也不下载历史行情。
async function validateTickerApi(rawTicker, action) {
  const headers = { 'Content-Type': 'application/json' };
  let user = null;
  try {
    if (typeof firebase !== 'undefined' && firebase.auth) user = firebase.auth().currentUser;
    if (user) headers['Authorization'] = 'Bearer ' + (await user.getIdToken());
  } catch (e) { /* 未初始化 Firebase 时忽略 */ }
  // action 缺省时请求体与既有身份验证合同逐字一致；带 action 时复用同一
  // /validate-ticker 端点做单证券准入检查（不新增 endpoint、不运行求解器）。
  const payload = { ticker: rawTicker };
  if (action) payload.action = action;
  const resp = await fetch(validateTickerApiUrl(), {
    method: 'POST', headers: headers,
    body: JSON.stringify(payload), cache: 'no-cache'
  });
  if (!resp.ok) {
    let msg = RZLang.t('optimization.pool.validation.serviceUnavailable');
    try { const j = await resp.json(); if (j && j.error) msg = RZLang.t('optimization.pool.validation.failedPrefix') + j.error + RZLang.t('optimization.pool.validation.failedSuffix'); } catch (e) {}
    return { ok: false, validation_status: 'error', validation_message: msg };
  }
  const data = await resp.json();
  // 单证券准入失败收敛为不可添加状态：不回显具体原因，主链路判定分支保持不变。
  if (action && data && data.admission_status !== 'passed') {
    return Object.assign({}, data, { validation_status: 'admission_rejected' });
  }
  return data;
}

function setOptPoolHint(msg, kind) {
  const el = document.getElementById('optPoolHint');
  if (!el) return;
  el.textContent = msg || '';
  el.className = 'opt-pool-hint' + (kind ? ' ' + kind : '');
}

// K4A：Tag 统一只显示 normalized ticker（不显示证券 short name / long name）。
// tickerDisplayLabel 由 ui-format.js 提供；若运行环境未加载（如离线测试沙箱）则安全回退到 ticker。
function tagNameTicker(ticker) {
  if (typeof tickerDisplayLabel === 'function') return tickerDisplayLabel(ticker);
  return String(ticker == null ? '' : ticker).trim().toUpperCase();
}

// 渲染本次优化标的 Tag（胶囊）：[ ticker  × ]，横向排列自动换行。
// K4B：只显示有效优化池（member→representative 折叠后、去重）；原始池状态不动。
// 不显示「持仓 / 额外标的」徽章（来源信息仍保留在 optimizationTags[].source 状态中，不常驻展示）。
function renderOptimizationTags() {
  const box = document.getElementById('optTagList');
  if (!box) return;
  if (typeof renderOptimizationPoolNotice === 'function') renderOptimizationPoolNotice();
  box.innerHTML = '';
  const noteEl = document.getElementById('optProxyMergeNote');
  if (noteEl) noteEl.hidden = (typeof getProxyFoldCount === 'function') ? getProxyFoldCount() <= 0 : true;
  const effective = (typeof getDisplayedOptimizationTickers === 'function')
    ? getDisplayedOptimizationTickers()
    : ((typeof getEffectiveOptimizationTickers === 'function')
      ? getEffectiveOptimizationTickers() : getOptimizationTickers());
  const held = {};
  if (typeof getCurrentTickers === 'function') {
    getCurrentTickers().forEach(function (t) { held[lightNormalize(t)] = 1; });
  }
  if (!effective.length) {
    const empty = document.createElement('span');
    empty.className = 'opt-tag-empty';
    empty.textContent = RZLang.t('optimization.pool.emptyPool');
    box.appendChild(empty);
    return;
  }
  effective.forEach(function (e) {
    // 来源类别：映射到该有效标的的原始 Tag 中只要有「额外」即按额外着色（与既有语义一致）。
    const covering = (typeof effectiveOfRawTicker === 'function')
      ? optimizationTags.filter(function (t) { return effectiveOfRawTicker(t.ticker) === e; })
      : optimizationTags.filter(function (t) { return t.ticker === e; });
    // 来源优先级 holding > extra：同一 canonical ticker 只显示一次，且当前持有时显示 holding。
    const source = (held[e] || covering.some(function (t) { return t.source === 'holding'; }))
      ? 'holding' : 'extra';
    const tag = document.createElement('span');
    tag.className = 'opt-tag opt-tag-' + source;
    tag.setAttribute('role', 'listitem');
    const label = document.createElement('span');
    label.className = 'opt-tag-label';
    label.textContent = tagNameTicker(e);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'opt-tag-del';
    del.setAttribute('aria-label', RZLang.t('optimization.pool.removeItemAriaPrefix') + e);
    del.title = (typeof isGuestSettings === 'function' && isGuestSettings()) ? RZLang.t('optimization.access.signInToEdit') : (RZLang.t('optimization.pool.removeItemAriaPrefix') + e);
    del.textContent = '×';
    if (typeof setControlLocked === 'function') setControlLocked(del, (typeof isGuestSettings === 'function') ? isGuestSettings() : false);
    del.onclick = function () { closeOptimizationTag(e); };
    tag.appendChild(label);
    tag.appendChild(del);
    box.appendChild(tag);
  });
  updateOptPoolSummary();
}

// L2：本次优化标的 disclosure 摘要（仅用既有有效池派生，不触发请求、不修改状态）
function updateOptPoolSummary() {
  const sum = document.getElementById('optPoolSummary');
  const proxy = document.getElementById('optPoolProxySummary');
  if (sum) {
    const eff = (typeof getDisplayedOptimizationTickers === 'function')
      ? getDisplayedOptimizationTickers()
      : ((typeof getEffectiveOptimizationTickers === 'function')
        ? getEffectiveOptimizationTickers() : getOptimizationTickers());
    sum.textContent = RZLang.t('optimization.pool.summaryOpen')
      + eff.length
      + RZLang.t(eff.length === 1
        ? 'optimization.pool.securityCountSuffixOne'
        : 'optimization.pool.securityCountSuffix')
      + RZLang.t('optimization.pool.summaryClose');
  }
  if (proxy) {
    const n = (typeof getProxyFoldCount === 'function') ? getProxyFoldCount() : 0;
    if (n > 0) { proxy.hidden = false; proxy.textContent = RZLang.t('optimization.pool.proxyFoldPrefix') + n + RZLang.t(n === 1
      ? 'optimization.pool.proxyFoldSuffixOne'
      : 'optimization.pool.proxyFoldSuffix'); }
    else { proxy.hidden = true; }
  }
}

// 关闭（移除）一个「有效优化标的」：
//  - 移除代表自身 + 所有映射到它的 member 的原始 Tag（否则 member 会重新折叠回来）；
//  - holding 来源同时记录到 excludedHoldings（保留用户排除决定，Proxy 删除后不自动恢复）；
//  - extra 来源从优化池移除（sessionExtraCache 保留，可再添加）。
// 两者均同步移出 mv_stock_basket（V.11；K4B：按有效成员规范化）。
function closeOptimizationTag(norm) {
  if (typeof mvCanSave === 'function' && !mvCanSave()) return; // 游客不可编辑本次优化标的
  const u = (norm || '').toUpperCase();
  const affected = optimizationTags.filter(function (t) {
    return t.ticker === u || ((typeof effectiveOfRawTicker === 'function') && effectiveOfRawTicker(t.ticker) === u);
  });
  if (!affected.length) return;
  optimizationTags = optimizationTags.filter(function (t) {
    return affected.indexOf(t) < 0;
  });
  affected.forEach(function (tag) {
    if (tag.source === 'holding' && excludedHoldings && excludedHoldings.add) {
      excludedHoldings.add(tag.ticker);
    }
  });
  mvBasket = canonicalizeMvStockBasket(mvBasket); // V.11 同步移出篮子（K1D：统一规范化入口）
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();                    // 手动移除后旧权威池不再称为当前有效
  renderOptimizationTags();
  renderMvBasket();
  if (typeof syncRepOptions === 'function') syncRepOptions();
  // 手动移除即登录用户明确保存意图：合并进 /preferences 保存；游客不可编辑，不触发保存。
  if (typeof persistOptimizationTargets === 'function') persistOptimizationTargets();
}

// 以当前真实持仓初始化/重建本次优化池（增量协调，不每次全量重建由调用方决定）：
//  - 真实持仓默认进入（holding），已排除的保留排除；
//  - 保留现有额外 Tag（会话内不因持仓重写而丢失）；
//  - 篮子同步移除已离池成员（V.11），恢复 ticker 默认回独立资产（V.12）。
function initOptimizationPool() {
  const reals = getCurrentTickers().map(lightNormalize);
  const seen = {};
  const newTags = [];
  reals.forEach(function (r) {
    if (seen[r]) return;
    seen[r] = 1;
    if (excludedHoldings && excludedHoldings.has && excludedHoldings.has(r)) return; // 保留排除
    newTags.push({ ticker: r, source: 'holding' });
  });
  optimizationTags.forEach(function (tg) {
    if (tg.source === 'extra' && !seen[tg.ticker]) {
      seen[tg.ticker] = 1;
      newTags.push(tg);
    }
  });
  optimizationTags = newTags;
  mvBasket = canonicalizeMvStockBasket(mvBasket); // 篮子同步移除已离池成员（V.11；K1D 统一规范化）
  if (!poolFirstInit) poolFirstInit = true;
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();
  renderOptimizationTags();
  renderMvBasket();
}

// 增量协调：真实持仓变化（新增/删除行）后，使优化池与真实持仓一致，
// 同时不重新加入用户已排除的 ticker、不污染额外 Tag（IV.5/IV.6/IV.7）。
function reconcileOptimizationPoolWithHoldings() {
  const reals = getCurrentTickers().map(lightNormalize);
  const realSet = {};
  reals.forEach(function (r) { realSet[r] = 1; });
  const tagMap = {};
  optimizationTags.forEach(function (t) { tagMap[lightNormalize(t.ticker)] = t; });
  // 清理 excludedHoldings：仅保留仍是真实持仓的排除项；非真实持仓若有额外缓存则转为额外 Tag（IV.7）。
  // 此处 extra 分支仅用于旧偏好/旧会话数据恢复的兼容路径，非现行新增入口（自由添加已退役）。
  if (excludedHoldings && excludedHoldings.forEach) {
    excludedHoldings.forEach(function (r) {
      if (!realSet[r]) {
        if (sessionExtraCache[r]) tagMap[r] = { ticker: r, source: 'extra' };
        if (excludedHoldings.delete) excludedHoldings.delete(r);
      }
    });
  }
  const newTags = [];
  reals.forEach(function (r) {
    if (excludedHoldings && excludedHoldings.has && excludedHoldings.has(r)) return; // 保留排除
    const ex = tagMap[r];
    if (ex) { ex.source = 'holding'; newTags.push(ex); delete tagMap[r]; }
    else { newTags.push({ ticker: r, source: 'holding' }); }
  });
  Object.keys(tagMap).forEach(function (k) {
    const tg = tagMap[k];
    // 卖出后已保存的标的恢复为 extra 意图（用户裁决：不永久删除），
    // 行内改名则由 replaceHoldingInOptimizationPool 显式移除旧 holding。
    if (!realSet[k]) tg.source = 'extra';
    newTags.push(tg);
  });
  optimizationTags = newTags;
  mvBasket = canonicalizeMvStockBasket(mvBasket); // K1D：持仓/池变化后统一规范化篮子成员
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();
  renderOptimizationTags();
  renderMvBasket();
}


// 同步最新持仓：覆盖式重建本次优化池 = 组合信息当前全部有效 ticker（含虚拟持仓）。
// 语义（§15）：恢复此前删除的证券、纳入新增实际 / 虚拟持仓、移除组合信息已删除的证券、
// 覆盖旧的隐藏排除状态；随后持久化 optimization_tickers 并重绘。
// 边界：不自动运行优化、不修改 shares、不修改代理关系、不修改虚拟持仓 checkbox，
// 不新增排除列表 / 第二套池；真实持仓与虚拟持仓的取舍只发生在 getCurrentTickers 内部。
// 收益调整表同步（方案 B）：按本次覆盖后的优化池 ticker 过滤 mvCurrentOverrides 的键，
// 池内标的已填值原样保留、池外键删除；复用 filterMvOverride 同构规则，不整表清空，
// 再经 captureMvSettingsDraft → persistOptimizationTargets 写回，避免刷新旧键复活。
function syncOptimizationPoolWithHoldings() {
  if (typeof mvCanSave === 'function' && !mvCanSave()) return; // 游客不可编辑本次优化标的
  const tickers = (typeof getCurrentTickers === 'function') ? getCurrentTickers() : [];
  const seen = {};
  const tags = [];
  tickers.forEach(function (t) {
    const u = lightNormalize(t);
    if (!u || seen[u]) return;
    seen[u] = 1;
    tags.push({ ticker: u, source: 'holding' });
  });
  const before = JSON.stringify(getOptimizationTickers());
  optimizationTags = tags;
  if (excludedHoldings && excludedHoldings.clear) excludedHoldings.clear(); // 覆盖旧排除状态
  mvBasket = canonicalizeMvStockBasket(mvBasket); // 已离池成员同步移出篮子（沿用既有规范化入口）
  if (typeof invalidateOptimizationRun === 'function') invalidateOptimizationRun();
  renderOptimizationTags();
  renderMvBasket();
  if (typeof syncRepOptions === 'function') syncRepOptions();
  // 按最新优化池 key 过滤收益调整：与请求侧 filterMvOverride 同构（保留原键原值），
  // 只删池外键，不整表清空；typeof 守卫下不可用时保持现状（不改语义）。
  if (typeof filterMvOverride === 'function'
      && typeof mvCurrentOverrides !== 'undefined') {
    const poolTickers = tags.map(function (t) { return t.ticker; });
    mvCurrentOverrides = filterMvOverride(mvCurrentOverrides, poolTickers);
  }
  // 过滤结果立即并入偏好草稿，随后由 persistOptimizationTargets 触发写回，
  // 使刷新后不复活已删 key；captureMvSettingsDraft 自身有 ActorPolicy 游客门禁。
  if (typeof captureMvSettingsDraft === 'function') captureMvSettingsDraft();
  if (typeof persistOptimizationTargets === 'function') persistOptimizationTargets();
  if (before === JSON.stringify(getOptimizationTickers())) {
    setOptPoolHint(RZLang.t('optimization.pool.feedback.allHoldingsIncluded'), '');
  }
}
