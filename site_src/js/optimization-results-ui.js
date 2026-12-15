// optimization-results-ui.js
//
// Phase 5C：结果渲染流程（经典 MV 诊断 / 优化结果落地 / 设置对比）。
// 自 public/index.html 内联脚本原样迁出，函数名、参数、返回值、副作用、
// DOM 写入与调用顺序一字未改；仍为经典脚本（非 module），全局函数供
// index.html 内联脚本、charts-frontier.js 与 portfolio.js 在运行期调用。
//
// 运行期依赖（均在调用时解析，不在本文件加载时求值）：
//   全局函数：setTotalValueCard / renderAssetValidations / applyRowValidationClasses /
//             applyFactorDiagnostics / renderFrontierChart /
//             showAiExplainPrompt / refreshAllCurrencyViews / refreshNav /
//             collectPreferencesFromUI
//   全局状态：mvPortfolioUsdRows / mvPortfolioUsdTotal / mvPortfolioTotalDisplay /
//             mvLastEffectiveAssets / mvSystemReturns / mvHoldingsChangedAfterRun /
//             mvLastSuccessful / mvLastSuccessfulSavedAt（均声明于 js/portfolio.js）
//   DOM：#mvDiagnostics / #factorModelStatusBanner / #mvResultCompare /
//        #sumCount / #sumMaxWt

// 把一次优化结果渲染到页面（计算成功 / 登录恢复共用）
// 经典 MV 诊断渲染（P9 方案 B 第二阶段）：正式 optimization_status + 合并/上限/有效资产 +
// 总上限/最小所需上限 + 提示文案 + 收益调整计数摘要。
// 每资产收益明细不在此重复展示——统一由 ①「按标的调整预期收益」的
// 「资产 / 历史数据 / 调整后数据」三列表承担（旧四列+来源表已退役）。
// 不依赖 innerHTML 拼接用户输入；所有动态文本走 textContent。

// ── 集中式文案 helper（经典 MV 状态 / 失败原因）──
// 所有渲染函数共用同一份映射，禁止各自维护不同映射，禁止把机器码 reason 原样拼接上屏。
const MV_STATUS_TEXT = {
  success: RZLang.t('optimization.status.success'),
  constraint_boundary: RZLang.t('optimization.status.constraintBoundary'),
  precheck_infeasible: RZLang.t('optimization.status.weightLimitInsufficient'),
  solver_infeasible: RZLang.t('optimization.status.infeasible'),
  solver_error: RZLang.t('optimization.status.solverError'),
  insufficient_data: RZLang.t('optimization.status.insufficientData'),
  insufficient_common_history: RZLang.t('optimization.status.insufficientCommonHistory'),
  partial_success: RZLang.t('optimization.status.partialSuccess'),
  failed: RZLang.t('optimization.status.failed'),
};
function mvStatusText(status) {
  return MV_STATUS_TEXT[status] || RZLang.t('optimization.status.unknown');
}

// 阶段 G：逐项真实持仓的展示字段缓存（仅前端、非持久化、不构成新 DB schema）。
// 来自后端 holdings 的「当前价 / 币种 / 原生→USD FX」，用于详细持仓逐项展示与分组 breakdown。
// 不修改 mvPortfolioUsdRows / 原始 holdings / API 响应：仅平行缓存展示所需字段。
// 仅在有效估值（hasHoldings）分支重建；失败分支不覆盖上一次成功结果（保留旧明细）。
let mvHoldingDetailByTicker = {};
const MV_REASON_TEXT = {
  unique_feasible_portfolio: RZLang.t('optimization.reason.uniqueFeasiblePortfolio'),
  insufficient_capacity_under_weight_caps: RZLang.t('optimization.reason.maxWeightConstraintTooRestrictive'),
  no_effective_assets: RZLang.t('optimization.reason.noEffectiveAssets'),
  solver_primal_infeasible: RZLang.t('optimization.status.infeasible'),
  min_variance_failed: RZLang.t('optimization.reason.minVarianceFailed'),
  frontier_failed: RZLang.t('optimization.reason.frontierFailed'),
  valuation_failed: RZLang.t('optimization.reason.valuationIncomplete'),
  persistence_failed: RZLang.t('optimization.reason.persistenceFailed'),
  request_error: RZLang.t('optimization.reason.requestIncomplete'),
};
function mvReasonText(reason) {
  if (!reason || reason === 'ok') return '';            // ok / 空 → 不追加原因
  return MV_REASON_TEXT[reason] || RZLang.t('optimization.reason.unknown');     // 未知原因：通用中文，不暴露机器码/异常
}
// 结果保存时间的跨层兼容读取（P5-3）。
// 优先规范字段 result_saved_at；旧别名 last_successful_optimization_at 仅作兼容；
// 绝不把 holdings 保存时间（holdings_saved_at）当作结果保存时间。
function mvResultSavedAt(apiResult) {
  if (apiResult && apiResult.result_saved_at != null) return apiResult.result_saved_at;
  if (apiResult && apiResult.last_successful_optimization_at != null) return apiResult.last_successful_optimization_at;
  return null;
}
// 本次失败对比横幅前缀（不含结尾「。以下为上一次成功优化结果。」）
function mvFailureBannerText(status, reason) {
  if (status === 'partial_success') {
    return RZLang.t('optimization.failure.partialPrefix') + mvReasonText(reason) + RZLang.t('optimization.failure.reasonClose');
  }
  if (status === 'precheck_infeasible') {
    return RZLang.t('optimization.failure.precheckInfeasible');
  }
  if (status === 'solver_infeasible') {
    return RZLang.t('optimization.failure.solverInfeasible');
  }
  const s = mvStatusText(status);
  const r = mvReasonText(reason);
  return RZLang.t('optimization.failure.genericPrefix') + s + (r ? RZLang.t('optimization.failure.reasonOpen') + r + RZLang.t('optimization.failure.reasonClose') : '');
}
// 游客失败原因：写入结果区 #mvOptBrief（不在折叠门禁内），不打开诊断折叠区。
function showGuestFailureNotice(status, reason) {
  const box = document.getElementById('mvOptBrief');
  if (!box) return;
  const p = document.createElement('p');
  p.className = 'mv-compare-fail';
  p.textContent = mvFailureBannerText(status, reason);
  box.appendChild(p);
}

function _buildMvDiagnosticsViewModel(apiResult, factorBannerPresent) {
  const mv = apiResult.mv || {};
  const status = apiResult.optimization_status || '';
  const reason = apiResult.optimization_reason || '';

  // 因子横幅展示数据：只在 banner 存在时求值，保持 i18n 调用顺序与次数不变。
  const fStatus = apiResult.factor_model_status || null;
  const fMsg = apiResult.factor_model_message || null;
  let factorHidden = true;
  let factorText = null;
  let factorCls = 'mv-factor-status';
  if (factorBannerPresent && fStatus && fStatus !== 'success') {
    factorHidden = false;
    factorCls = 'mv-factor-status warn';
    const fText = {
      insufficient_history: RZLang.t('optimization.factor.insufficientHistory'),
      factor_data_unavailable: RZLang.t('optimization.factor.dataUnavailable'),
      optimization_failed: RZLang.t('optimization.factor.estimationFailed'),
    }[fStatus] || fStatus;
    factorText = fText + (fMsg ? '\uff1a' + fMsg : RZLang.t('optimization.factor.otherMethodsUnaffected'));
  }

  // 徽章档位：原 if/else-if 等价的多键映射（ok=成功/边界，bad=错误/数据不足/失败，其余 warn）。
  const badgeCls = {
    success: 'ok', constraint_boundary: 'ok',
    solver_error: 'bad', insufficient_data: 'bad', failed: 'bad',
  }[status] || 'warn';
  const statusText = mvStatusText(status);
  const reasonText = mvReasonText(reason);

  const basketTxt = mv.stock_basket === false
    ? RZLang.t('optimization.settingsComparison.value.individualSecurities')
    : RZLang.t('optimization.settingsComparison.value.stockBasket');

  const usr = apiResult.user_expected_returns_override || {};
  const eff = apiResult.effective_expected_returns || {};
  const assets = (mv.effective_assets && mv.effective_assets.length) ? mv.effective_assets : Object.keys(eff);
  return {
    mv, statusText, reasonText, badgeCls, factorHidden, factorText, factorCls, basketTxt,
    assetsForGlobal: assets.length ? assets.slice() : null,
    usrCount: Object.keys(usr).length,
    message: mv.message,
  };
}

function _renderMvDiagnosticsDetails(vm, box, banner) {
  const pct = (x) => (typeof x === 'number' && isFinite(x)) ? (x * 100).toFixed(0) + '%' : '\u2014';
  if (banner) {
    if (vm.factorHidden) {
      banner.hidden = true; banner.innerHTML = ''; banner.className = 'mv-factor-status';
    } else {
      banner.hidden = false; banner.className = 'mv-factor-status warn'; banner.textContent = vm.factorText;
    }
  }

  box.hidden = false;
  box.innerHTML = '';
  const h = document.createElement('h4');
  h.textContent = RZLang.t('optimization.diagnostics.title');
  box.appendChild(h);

  const badge = document.createElement('span');
  badge.className = 'mv-diag-status ' + vm.badgeCls;
  badge.textContent = vm.statusText + (vm.reasonText ? '\uff08' + vm.reasonText + '\uff09' : '');
  box.appendChild(badge);

  const grid = document.createElement('dl');
  grid.className = 'mv-diag-grid';
  const addRow = (k, v) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    grid.appendChild(dt); grid.appendChild(dd);
  };
  addRow(RZLang.t('optimization.diagnostics.consolidationSettings'), vm.basketTxt);
  addRow(RZLang.t('optimization.diagnostics.maxWeight'), pct(vm.mv.selected_max_weight));
  addRow(RZLang.t('optimization.diagnostics.eligibleCount'),
    String(vm.mv.effective_asset_count != null ? vm.mv.effective_asset_count : '\u2014'));
  const effAssets = Array.isArray(vm.mv.effective_assets)
    ? vm.mv.effective_assets.map((x) => (typeof weightKeyDisplayName === 'function' ? weightKeyDisplayName(x) : x)).join(', ')
    : '\u2014';
  addRow(RZLang.t('optimization.diagnostics.eligibleSecurities'), effAssets);
  addRow(RZLang.t('optimization.diagnostics.totalAllocationCapacity'), pct(vm.mv.upper_bounds_sum));
  addRow(RZLang.t('optimization.diagnostics.minimumRequiredMaxWeight'), pct(vm.mv.minimum_required_max_weight));
  addRow(RZLang.t('optimization.diagnostics.expectedReturnOverrides'), vm.usrCount
    ? vm.usrCount + RZLang.t(vm.usrCount === 1
      ? 'optimization.diagnostics.overrideCountSuffixOne'
      : 'optimization.diagnostics.overrideCountSuffix')
    : RZLang.t('optimization.diagnostics.overrideNone'));
  box.appendChild(grid);

  if (vm.message) {
    const msg = document.createElement('p');
    msg.className = 'mv-diag-msg';
    msg.textContent = vm.message;
    box.appendChild(msg);
  }
}

function renderMvDiagnostics(apiResult) {
  const box = document.getElementById('mvDiagnostics');
  if (!box) return;
  if (!apiResult || typeof apiResult !== 'object'
      || (!apiResult.mv && !apiResult.optimization_status && !apiResult.system_expected_returns)) {
    box.hidden = true; box.innerHTML = '';
    const _fb = document.getElementById('factorModelStatusBanner');
    if (_fb) { _fb.hidden = true; _fb.innerHTML = ''; _fb.className = 'mv-factor-status'; }
    if (typeof mvLastEffectiveAssets !== 'undefined') mvLastEffectiveAssets = null;
    if (typeof mvSystemReturns !== 'undefined') mvSystemReturns = {};
    if (typeof updateMvDiagSummary === 'function') updateMvDiagSummary(apiResult);
    return;
  }
  const factorBanner = document.getElementById('factorModelStatusBanner');
  const vm = _buildMvDiagnosticsViewModel(apiResult, !!factorBanner);
  if (typeof mvLastEffectiveAssets !== 'undefined') mvLastEffectiveAssets = vm.assetsForGlobal;
  if (typeof mvSystemReturns !== 'undefined') {
    const base = {};
    const sys = apiResult.system_expected_returns || {};
    for (const k of Object.keys(sys)) {
      const v = sys[k];
      if (typeof v === 'number' && isFinite(v)) base[k] = v;
    }
    mvSystemReturns = base;
  }
  _renderMvDiagnosticsDetails(vm, box, factorBanner);
  if (typeof updateMvDiagSummary === 'function') updateMvDiagSummary(apiResult);
  if (typeof autoExpandMvDiagIfBlocking === 'function') autoExpandMvDiagIfBlocking(apiResult);
}

function applyApiResult(apiResult, localSorted, savedAt, diagState, publication) {
  // 注：renderMvDiagnostics 现于 renderFrontierChart 注入设置块之后调用，
  // 以保证 #mvDiagnostics 已存在于 DOM 且 mvLastEffectiveAssets 先于「按标的调整」渲染被设置。
  // J4A：建立身份名称映射（幂等合并，不清空既有有效映射）。
  // 供 identityDisplayName / weightKeyDisplayName 统一展示。仅读取响应，不改契约。
  updateAssetIdentityMap(apiResult);
  // Current Portfolio 时间序列收益 / 风险：指标区与 frontier marker 读同一个
  // current_portfolio_analysis 对象（fresh = /optimize 响应字段，restore = Draft 投影），
  // 不二次请求、不二次计算、不写 Current Valuation Snapshot / publication。
  // 旧 CurrentValuationSnapshot.current_portfolio_outlook 不再作为 fallback。
  // restore（diagState='old'）先做指纹裁决：不一致则置位现有 mvHoldingsChangedAfterRun，
  // 供下面的指标区与 renderFrontierChart 内的 marker 取到同一结论（fresh 无需裁决）。
  // 该标记由 fresh 成功分支或有效 restore（快照匹配且无真实 dirty）清除；
  // renderMvDiagnostics 等渲染路径一律不清除。
  // 两个入口定义于后加载的 current-valuation-apply.js；typeof 守护只服务裁剪加载 / 测试沙箱。
  if (diagState === 'old' && typeof applyRestoreCurrentPortfolioAnalysis === 'function') applyRestoreCurrentPortfolioAnalysis(apiResult, publication);
  if (typeof syncApiResultCurrentPortfolioAnalysis === 'function') syncApiResultCurrentPortfolioAnalysis(apiResult, diagState);
  // 优化链不再回显 current valuation 输入（input 已自 /optimize 响应退役，见分支
  // refactor/remove-optimization-valuation）：逐项持仓 / 总市值 / 身份核对高亮 /
  // stale_price 诊断由 portfolio-value 链（current-valuation-apply.js）独立负责，
  // optimization 结果只渲染优化自身数据（前沿 / 诊断 / 因子 / 设置对比 / AI 解释）。
  // 因子收益基准诊断：先设置全局，再渲染图表（renderFactorOverrideRows→renderFactorDiagnostics
  // 在 renderFrontierChart 内部被调用，须在此之前就位）。diagState='fresh' 为本轮实时计算，
  // 'old' 为恢复上次成功结果；本轮失败时自动回退到 mvFactorLastGoodDiag 并标记「最近成功计算」。
  if (typeof applyFactorDiagnostics === 'function') {
    applyFactorDiagnostics(apiResult, diagState === 'fresh', savedAt);
  }
  renderFrontierChart(localSorted, apiResult);
  // 查看计算底稿入口：主体导出 capability（ActorPolicy.can('optimization_draft.export')，仅
  // Authenticated 拥有）与本次/上次结果已持久化（optimization_saved）**共同决定**才显示；
  // 游客（无导出 capability）/ 未持久化结果一律隐藏并复位（避免跨账号 / 跨轮次旧状态残留，
  // 旧 Report 已退役）。capability 只表达主体可导出，不替代 optimization_saved 判断——
  // 已登录但没有已持久化结果同样不给入口。运行期才查询 Policy（actor-policy.js 为页面级经典脚本）。
  if (apiResult.optimization_saved === true && ActorPolicy.can('optimization_draft.export') && typeof showDraftViewButton === 'function') {
    showDraftViewButton();
  } else if (typeof resetDraftViewButton === 'function') {
    resetDraftViewButton();
  }
  showAiExplainPrompt(apiResult);   // 优化成功后展示 AI 解释入口（不覆盖原结果）

  // 记录「上一次成功结果」设置快照：仅 success / constraint_boundary 可覆盖（P9 最终修正 四）。
  // partial_success / failed 等不覆盖——它们仍由下方对比块以「上一次成功优化结果」展示。
  const st = apiResult.optimization_status || '';
  if (st === 'success' || st === 'constraint_boundary') {
    mvLastSuccessful = {
      mv: apiResult.mv || {},
      system_expected_returns: apiResult.system_expected_returns || {},
      user_expected_returns_override: apiResult.user_expected_returns_override || {},
      effective_expected_returns: apiResult.effective_expected_returns || {},
      optimization_status: st,
    };
    mvLastSuccessfulSavedAt = (savedAt != null) ? savedAt : null;
    // Commit D：有效计算并完成持久化后，仅 fresh 计算刷新一次 NAV（restore 的 'old' 不触发）
    if (diagState === 'fresh' && typeof refreshNav === 'function') refreshNav();
  }
  renderSettingsComparison();
}

// ── GET /portfolio 刷新恢复：Optimization Draft 三态判定（纯判定 + 单一安全提示）──
// 读取 data.optimization_draft_status：
//   invalid → 显示安全双语提示（optimization.draft.restoreInvalid），不恢复损坏结果、
//             不调用成功恢复、不伪造 optimization_saved、不覆盖已有有效页面结果、
//             不改 Portfolio 输入、不自动优化、不泄漏内部错误；返回 false。
//   missing → 静默（不提示、不恢复），返回 false。
//   valid   → 仅在 data.result 为对象时返回 true（成功渲染仍由调用方 applyApiResult 负责）。
//   旧响应（无 status）→ 保持既有恢复行为：data.result 为对象即返回 true。
// 只读 data、只做判定与 invalid 提示；不调用 applyApiResult、不改任何 Portfolio 输入、不触碰 Risk Draft。
function restoreOptimizationDraftIfApplicable(data) {
  const status = data && data.optimization_draft_status;
  if (status === 'invalid') {
    showMsg(RZLang.t('optimization.draft.restoreInvalid'), 'warn');
    return false;
  }
  if (status === 'missing') return false;
  return !!(data && data.result && typeof data.result === 'object');
}

// 阶段 C 的 /portfolio-value 当前估值结果应用（applyValuationResult）已按 C6A 职责
// 边界原样迁至 js/current-valuation-apply.js（中立职责：只应用当前估值，不触碰
// 优化结果区域）。调用方 calculation-controller.js 不变；本文件保留 optimization
// result UI 自身职责（applyApiResult 的估值字段消费属优化链输入回显，不经该入口）。

// 当前设置 vs 上一次成功结果 对比（P9 最终修正 四）。
// failure: 可选 {status, reason}——本次计算未成功时传入，展示「以下为上一次成功优化结果」。
// 所有文本走 textContent / createElement，绝不 innerHTML 注入用户输入。
function mvSettingsDiffer(cur, last) {
  if (!last) return false;
  const lastMv = last.mv || {};
  if (!!cur.mv_stock_basket !== !!lastMv.stock_basket) return true;
  const lastMw = (typeof lastMv.selected_max_weight === 'number') ? lastMv.selected_max_weight
    : ((typeof window !== 'undefined' && window.PORTFOLIO_CONFIG && Number.isFinite(window.PORTFOLIO_CONFIG.DEFAULT_MV_MAX_WEIGHT_PCT))
        ? window.PORTFOLIO_CONFIG.DEFAULT_MV_MAX_WEIGHT_PCT / 100 : 0.8);
  if (Math.abs(cur.mv_max_weight - lastMw) > 1e-6) return true;
  const a = cur.mv_expected_returns_override || {};
  const b = last.user_expected_returns_override || {};
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return true;
  for (const k of ka) {
    if (!(k in b) || Math.abs((a[k] || 0) - (b[k] || 0)) > 1e-6) return true;
  }
  return false;
}

// 设置对比的数量表达：1 用单数版，0 用传入的零值文案，2/N 用复数版。
// 仅服务本卡片的 securityCountSuffix 一组 key（不建通用复数框架）。
function securityCountText(obj, zeroKey) {
  const n = Object.keys(obj || {}).length;
  if (!n) return RZLang.t(zeroKey);
  return n + RZLang.t(n === 1
    ? 'optimization.settingsComparison.value.securityCountSuffixOne'
    : 'optimization.settingsComparison.value.securityCountSuffix');
}

function renderSettingsComparison(failure) {
  const box = document.getElementById('mvResultCompare');
  if (!box) return;
  if (!mvLastSuccessful) { box.hidden = true; box.innerHTML = ''; return; }
  const cur = collectPreferencesFromUI();
  const last = mvLastSuccessful;
  const lastMv = last.mv || {};
  const differs = mvSettingsDiffer(cur, last);
  const pct = (x) => (typeof x === 'number' && isFinite(x)) ? (x * 100).toFixed(0) + '%' : '—';
  const fmtSaved = (iso) => fmtSavedAt(iso);
  const statusTxt = mvStatusText(last.optimization_status);

  box.hidden = false;
  box.innerHTML = '';

  if (differs) {
    const ban = document.createElement('p');
    ban.className = 'mv-compare-banner';
    ban.textContent = RZLang.t('optimization.settingsComparison.changedNotice');
    box.appendChild(ban);
  }
  if (failure && failure.status) {
    const fban = document.createElement('p');
    fban.className = 'mv-compare-fail';
    fban.textContent = mvFailureBannerText(failure.status, failure.reason) + RZLang.t('optimization.settingsComparison.previousResultSuffix');
    box.appendChild(fban);
  }

  const curH = document.createElement('h5'); curH.textContent = RZLang.t('optimization.settingsComparison.currentTitle'); box.appendChild(curH);
  const curDl = document.createElement('dl'); curDl.className = 'mv-compare-grid';
  const addCur = (k, v) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    curDl.appendChild(dt); curDl.appendChild(dd);
  };
  addCur(RZLang.t('optimization.settingsComparison.consolidationSettings'), cur.mv_stock_basket ? RZLang.t('optimization.settingsComparison.value.stockBasket') : RZLang.t('optimization.settingsComparison.value.individualSecurities'));
  addCur(RZLang.t('optimization.settingsComparison.maxWeight'), pct(cur.mv_max_weight));
  const curOv = cur.mv_expected_returns_override || {};
  addCur(RZLang.t('optimization.settingsComparison.expectedReturnOverrides'), securityCountText(curOv, 'optimization.settingsComparison.value.noOverrides'));
  box.appendChild(curDl);

  const lastH = document.createElement('h5'); lastH.textContent = RZLang.t('optimization.settingsComparison.previousTitle'); box.appendChild(lastH);
  const lastDl = document.createElement('dl'); lastDl.className = 'mv-compare-grid';
  const addLast = (k, v) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    lastDl.appendChild(dt); lastDl.appendChild(dd);
  };
  addLast(RZLang.t('optimization.settingsComparison.savedAt'), fmtSaved(mvLastSuccessfulSavedAt));
  addLast(RZLang.t('optimization.settingsComparison.consolidationSettings'), lastMv.stock_basket === false ? RZLang.t('optimization.settingsComparison.value.individualSecurities') : RZLang.t('optimization.settingsComparison.value.stockBasket'));
  addLast(RZLang.t('optimization.settingsComparison.maxWeight'), pct(lastMv.selected_max_weight));
  const lastOv = last.user_expected_returns_override || {};
  addLast(RZLang.t('optimization.settingsComparison.expectedReturnOverrides'), securityCountText(lastOv, 'optimization.settingsComparison.value.none'));
  const sysR = last.system_expected_returns || {};
  addLast(RZLang.t('optimization.settingsComparison.historicalData'), securityCountText(sysR, 'optimization.settingsComparison.value.none'));
  const effR = last.effective_expected_returns || {};
  addLast(RZLang.t('optimization.settingsComparison.adjustedData'), securityCountText(effR, 'optimization.settingsComparison.value.none'));
  addLast(RZLang.t('optimization.settingsComparison.previousStatus'), statusTxt);
  box.appendChild(lastDl);
}

// 组合切换专用中性清理：只清当前可见结果与会话内成功结果引用，不删持久化
// Optimization Draft、不改 source/fingerprint/marker 合同、不复制 render/restore 逻辑。
// B 无 Draft 时保持空态；B→A 由正式 restore 链按既有门禁重新恢复 A。
function clearOptimizationVisibleForPortfolioSwitch() {
  const resultIds = ['mvOptBrief', 'mvOptCards', 'frontierChart', 'frontierLegend',
    'mvDiagnostics', 'mvResultCompare', 'mvDynamicSettings', 'optGridCompare', 'optTableWrap'];
  for (const id of resultIds) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '';
  }
  const draftText = document.getElementById('draftViewText');
  if (draftText) draftText.value = '';
  const compare = document.getElementById('mvResultCompare');
  if (compare) compare.hidden = true;
  const aiCard = document.getElementById('aiExplainCard');
  if (aiCard) aiCard.style.display = 'none';
  const aiBody = document.getElementById('aiExplainBody');
  if (aiBody) aiBody.textContent = '';
  mvLastSuccessful = null;
  mvLastSuccessfulSavedAt = null;
  // 图表模块级缓存：renderFrontierChart 会把本轮 data/apiResult 缓存在 window 上，
  // 供 portfolio-tabs.js 的 redrawFrontierIfNeeded 与 setFrontierView 同图重绘。
  // 切换组合后若不清，激活 Optimization Tab / 切换图表视图会用旧组合缓存重绘旧结果。
  // 只清这两份结果缓存；__frontierView 是用户视图偏好、__groups 不独立触发重绘，均保留。
  window.__frontierData = null;
  window.__frontierApi = null;
  // 正式收口优先：resetDraftViewState = 隐藏入口 + 收起预览 + 清空正文 / 在途请求。
  if (typeof resetDraftViewState === 'function') resetDraftViewState();
  else if (typeof resetDraftViewButton === 'function') resetDraftViewButton();
  if (typeof applyCurrentPortfolioOutlook === 'function') applyCurrentPortfolioOutlook(null);
  // missing / source / fingerprint / marker 不匹配时恢复链只 return false，不写任何结果区。
  // 这里落回统一的 rerun/empty 文案，避免隐藏面板里残留上一组合的结果。
  const brief = document.getElementById('mvOptBrief');
  if (brief) brief.textContent = RZLang.t('optimization.pool.stateNotRun', '尚未运行优化。');
}
