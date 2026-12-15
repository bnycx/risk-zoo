// public/js/app-bootstrap.js
//
// 页面初始化 / 首屏示例渲染 / Auth 状态协调（B11-2B）。
// 从 public/index.html 主内联脚本原样迁移；经典脚本，于 modal-ui.js 之后、主内联脚本之前加载。
// 职责：EXAMPLE_OPTIMIZE_RESULT / EXAMPLE_VALUATION_RESULT / EXAMPLE_RISK_RESULT 静态示例数据、
// hasRenderedLanding / renderLandingExample 首屏渲染、
// DOMContentLoaded 协调器（onAuthStateChanged / auth 三态门控 / initModalDismiss 调用）。
// 加载期仅注册 DOMContentLoaded 事件监听；不直接执行 DOM 写入或 Firebase 调用。

// ═════════════════════════════════════
// 0. 预计算示例结果（落地页静态渲染用，无需后端）
//    由后端 server.py（照抄 ygy-portfolio 五优化器方法，含风险贡献）对 8 只全程有历史的
//    ETF（GLD/QQQ/VTI/TLT/HYG/EEM/IWM/DBC）等权计算一次后固化，前端直接渲染全部内容。
//    注意：示例固化为 8 只全程有历史的 ETF，使 5 个优化器权重真实分化；
//    该静态结果在构建时固化，不随当前默认上限变化。
//    用户点击「开始优化」输入自己的组合时，会走真实后端重算。
// ═════════════════════════════════════
const EXAMPLE_OPTIMIZE_RESULT = {"ok": true, "n_merged": 0, "dropped_hist": [], "dropped_crypto": [], "assets": {"DBC": {"name": "DBC", "return": 9.43, "volatility": 16.96, "sharpe": 0.379}, "EEM": {"name": "EEM", "return": 9.85, "volatility": 17.17, "sharpe": 0.399}, "GLD": {"name": "GLD", "return": 11.76, "volatility": 15.04, "sharpe": 0.582}, "HYG": {"name": "HYG", "return": 4.97, "volatility": 7.29, "sharpe": 0.27}, "IWM": {"name": "IWM", "return": 12.81, "volatility": 20.79, "sharpe": 0.472}, "QQQ": {"name": "QQQ", "return": 21.22, "volatility": 18.9, "sharpe": 0.964}, "TLT": {"name": "TLT", "return": -1.29, "volatility": 13.45, "sharpe": -0.319}, "VTI": {"name": "VTI", "return": 15.16, "volatility": 15.72, "sharpe": 0.774}}, "max_sharpe": {"weights": {"QQQ": 25.0, "VTI": 20.67, "GLD": 20.45, "HYG": 2.06, "IWM": 11.93, "DBC": 12.4, "EEM": 7.49}, "return": 14.38, "volatility": 12.59, "sharpe": 0.904, "risk_contrib": {"QQQ": 33.49, "VTI": 24.31, "GLD": 9.37, "HYG": 0.95, "IWM": 16.33, "DBC": 7.43, "EEM": 8.11}}, "min_variance": {"weights": {"QQQ": 9.2, "VTI": 10.3, "GLD": 15.19, "HYG": 15.88, "IWM": 8.45, "DBC": 14.74, "TLT": 16.34, "EEM": 9.89}, "return": 9.33, "volatility": 9.65, "sharpe": 0.655, "risk_contrib": {"QQQ": 14.28, "VTI": 14.45, "GLD": 11.24, "HYG": 10.27, "IWM": 13.98, "DBC": 11.81, "TLT": 9.54, "EEM": 14.43}}, "factor_mv_max_sharpe": {"weights": {"DBC": 4.83, "EEM": 11.17, "GLD": 24.01, "IWM": 15.09, "QQQ": 25.0, "VTI": 19.89}, "return": 14.63, "volatility": 13.11, "sharpe": 0.887, "risk_contrib": {"DBC": 2.2, "EEM": 11.91, "GLD": 11.65, "IWM": 19.76, "QQQ": 32.23, "VTI": 22.25}}, "factor_mv_min_vol": {"weights": {"DBC": 14.48, "EEM": 11.35, "GLD": 15.02, "HYG": 15.44, "IWM": 8.3, "QQQ": 9.48, "TLT": 15.97, "VTI": 9.97}, "return": 9.4, "volatility": 9.76, "sharpe": 0.656, "risk_contrib": {"DBC": 11.41, "EEM": 16.6, "GLD": 10.98, "HYG": 9.85, "IWM": 13.58, "QQQ": 14.6, "TLT": 9.14, "VTI": 13.85}}, "nco": {"weights": {"DBC": 15.18, "GLD": 33.99, "QQQ": 50.82}, "return": 16.21, "volatility": 12.16, "sharpe": 1.087, "risk_contrib": {"DBC": 7.86, "GLD": 22.57, "QQQ": 69.57}, "clusters": [{"members": ["EEM", "HYG", "IWM", "QQQ", "VTI"], "weight": 50.82}, {"members": ["GLD"], "weight": 33.99}, {"members": ["DBC"], "weight": 15.18}, {"members": ["TLT"], "weight": 0.0}]}, "rp": {"weights": {"DBC": 15.1, "EEM": 8.35, "GLD": 15.36, "HYG": 18.36, "IWM": 7.48, "QQQ": 7.93, "TLT": 18.67, "VTI": 8.76}, "return": 8.69, "volatility": 9.2, "sharpe": 0.618, "risk_contrib": {"DBC": 12.5, "EEM": 12.5, "GLD": 12.5, "HYG": 12.5, "IWM": 12.5, "QQQ": 12.5, "TLT": 12.5, "VTI": 12.5}}, "hrp": {"weights": {"DBC": 20.81, "EEM": 8.23, "GLD": 12.75, "HYG": 25.0, "IWM": 3.97, "QQQ": 6.87, "TLT": 15.65, "VTI": 6.73}, "return": 8.3, "volatility": 8.76, "sharpe": 0.605, "risk_contrib": {"DBC": 22.78, "EEM": 12.69, "GLD": 10.15, "HYG": 18.21, "IWM": 6.71, "QQQ": 10.73, "TLT": 9.0, "VTI": 9.74}}, "groups": {"QQQ": "QQQ", "VTI": "VTI", "GLD": "GLD", "HYG": "HYG", "IWM": "IWM", "DBC": "DBC", "TLT": "TLT", "EEM": "EEM"}, "input": {"weights": {"GLD": 12.5, "QQQ": 12.5, "VTI": 12.5, "TLT": 12.5, "HYG": 12.5, "EEM": 12.5, "IWM": 12.5, "DBC": 12.5}, "return": 10.49, "volatility": 10.8, "sharpe": 0.693}, "frontier": [{"volatility": 9.6977, "return": 9.4194}, {"volatility": 9.8056, "return": 9.6475}, {"volatility": 9.9159, "return": 9.8756}, {"volatility": 10.0284, "return": 10.1037}, {"volatility": 10.143, "return": 10.3318}, {"volatility": 10.2597, "return": 10.5599}, {"volatility": 10.3785, "return": 10.788}, {"volatility": 10.4991, "return": 11.0161}, {"volatility": 10.6217, "return": 11.2442}, {"volatility": 10.746, "return": 11.4723}, {"volatility": 10.8721, "return": 11.7004}, {"volatility": 10.9999, "return": 11.9286}, {"volatility": 11.1293, "return": 12.1567}, {"volatility": 11.2603, "return": 12.3848}, {"volatility": 11.3929, "return": 12.6129}, {"volatility": 11.5269, "return": 12.841}, {"volatility": 11.6622, "return": 13.0691}, {"volatility": 11.799, "return": 13.2972}, {"volatility": 11.9371, "return": 13.5253}, {"volatility": 12.0764, "return": 13.7534}, {"volatility": 12.2519, "return": 13.9815}, {"volatility": 12.4443, "return": 14.2096}, {"volatility": 12.6386, "return": 14.4377}, {"volatility": 12.8389, "return": 14.6658}, {"volatility": 13.1097, "return": 14.8939}], "tickers": ["GLD", "QQQ", "VTI", "TLT", "HYG", "EEM", "IWM", "DBC"]};
// 估值 / 风险示例数据（EXAMPLE_VALUATION_RESULT / EXAMPLE_RISK_RESULT）已拆分为独立静态脚本，
// 由 example-valuation-holdings.js / example-valuation-projection.js / example-risk-data.js
// 在 index.html 中先于本文件加载并声明顶层 const；对象形状与真实响应一致，C 类未读字段已删除。


// ═════════════════════════════════════

// ═════════════════════════════════════
// 9. 用户系统（游客 + 登录双系统）— 会话状态 currentUser、登录 / 登出 / 未验证门控与 Login Modal 入口
//    已迁移至 public/js/auth-ui.js；L5 邮箱账户流程已迁移至 public/js/email-auth-ui.js；
//    遮罩点击 + Escape 关闭基础设施已迁移至 public/js/modal-ui.js（三者均为经典脚本，于主体脚本之前加载）。
//    本文件仅保留 DOMContentLoaded 初始化协调（onAuthStateChanged / auth 三态门控 / initModalDismiss 调用）。
// 10. 初始化
// ═════════════════════════════════════
// 落地页即全量静态渲染示例组合：预填输入行 + 用嵌入的预计算 JSON 直接渲染
// treemap / 明细 / 摘要 / 5 优化器卡片 / 有效前沿散点。无需登录、无需后端。
// 用户输入自己的组合并点「开始优化」时，calculatePortfolio() 才走真实后端重算。
// auth 三态（最小门控）：pending（auth 源未决）/ anonymous（已确认游客）/ authenticated（已确认登录）。
// 起点 pending；仅 onAuthStateChanged 裁决无用户、或「无 auth 源」时才置 anonymous，届时才渲染游客示例。
// 严禁用 setTimeout / CSS / 透明度等手段在 pending 期间掩盖示例。
let _authState = 'pending';
let _currentUid = null;               // 账号切换跟踪：仅记录已确认登录用户的可靠 uid（游客/anonymous 为 null）
let hasRenderedLanding = false;
function renderLandingExample() {
  if (hasRenderedLanding) return;
  if (_authState !== 'anonymous') return;        // 仅 anonymous confirmed 路径可触发
  initTable();                                    // 预填示例输入行
  // skipAuth + 静态结果；估值 / 风险使用同一链路真实生成后固化的响应，
  // 在静态优化结果渲染完成后由 doCalculate 一并交给现有应用入口。
  calculatePortfolio(true, false, EXAMPLE_OPTIMIZE_RESULT, {
    valuation: EXAMPLE_VALUATION_RESULT,
    risk: EXAMPLE_RISK_RESULT,
  });
  hasRenderedLanding = true;
}

// 账号切换（onAuthStateChanged 直接从 A 回调到 B）中性清理：同步清空上一用户的所有
// 用户可见组合状态，进入中性恢复态，等待 loadUserPortfolio(B) 用 B 的数据覆盖。
// 刻意不渲染游客示例（不调 resetToExample / renderLandingExample / initTable /
// calculatePortfolio），不发起计算、不写持久化、不改 Snapshot 后端状态、不删除 NAV 数据库记录。
// 与 loadUserPortfolio 既有清理（总额卡片 'none' / 代理草稿 / 折叠 / 因子诊断）互补，
// 覆盖其未清的输入持仓表 / 明细行 / Treemap 状态与 DOM / historical NAV 显示。
// 依赖的下游清理由 typeof 守卫包裹：生产环境（portfolio.js 等已加载）为真实函数，
// 测试沙箱（仅载入 app-bootstrap 及 auth 依赖）为 no-op，但 #inputTbody / #detailTbody
// 的 DOM 清空始终真实发生。
function clearUserVisiblePortfolioForRestore() {
  // 输入持仓表 → 清空为中性空态（不渲染示例行）
  const tbody = document.getElementById('inputTbody');
  if (tbody) tbody.innerHTML = '';
  // 持仓数量摘要 → 回到加载态。清空后不得调用 updatePortfolioInfoSummary()：
  // 那会按空表写出「（共 0 项持仓）」，既不是 A 的真实数量也不是 B 的真实数量。
  const summary = document.getElementById('portfolioInfoSummary');
  const rzLang = (typeof window !== 'undefined' && window.RZLang)
    ? window.RZLang
    : (typeof RZLang !== 'undefined' ? RZLang : null);
  if (summary) summary.textContent = (rzLang && typeof rzLang.t === 'function')
    ? rzLang.t('portfolio.info.loading')
    : '正在加载持仓……';
  // 当前持仓明细表 → 清空
  const detail = document.getElementById('detailTbody');
  if (detail) detail.innerHTML = '';
  clearPortfolioDownstreamForRestore();
}

// 下游清理（行为等价抽出，保持原有调用顺序）：Treemap / Current Valuation / NAV /
// client dirty、override 两张表，以及组合切换复用的三个分析 Tab 可见结果。
// 只清可见 DOM 与会话内存，不删持久化 Draft、不发计算、不触后端。
function clearPortfolioDownstreamForRestore() {
  // Treemap 状态 + DOM：重置为空状态并重绘（仅显示中性「暂未计算」提示，清除上一用户 stale/FX 提示）
  if (typeof resetCurrentTreemapState === 'function') resetCurrentTreemapState();
  if (typeof renderTreemapFromState === 'function') renderTreemapFromState();
  // 当前总额卡片 → '—'（与 loadUserPortfolio 一致，确保切换瞬间即中性）
  if (typeof setCurrentValuationCard === 'function') setCurrentValuationCard('none');
  // historical NAV 显示：清空图表 / 数组 / 未完成请求（clearNav 不删 DB 记录）
  if (typeof clearNav === 'function') clearNav();
  // client dirty 复位（不伪造 server stale 展示）
  if (typeof resetHoldingsClientDirty === 'function') resetHoldingsClientDirty();
  // 账号切换：清除上一账号的 Optimization 有效资产与收益基线（与登出 resetToExample 同语义）。
  // mvLastEffectiveAssets 驱动「按标的调整预期收益」三列表的资产行（renderOverrideRows 唯一
  // 数据来源），mvSystemReturns 提供其「历史数据」列基线；二者若在切换后残留，A 的资产列表与
  // 收益数字会显示在 B 名下，并可经 B 的编辑写入 B 的 Preferences 草稿与保存 payload。
  // 一并清空按标的 / 因子 override 草稿与持仓变更提示（同属本 UI 的派生状态，且直接进入
  // collectPreferencesFromUI 的 payload），随后立即重渲染两张表：不只清内存留 DOM，
  // 也不只清 DOM 留可重新写入 B 的内存状态。B 的正式状态由 loadUserPortfolio →
  // applyPreferencesToUI 覆盖；B 无远端状态时两表保持正式空态（首次计算引导文案）。
  // 仅账号切换（prevUid !== newUid）路径调用；同 uid 重入不触发，不误清当前账号正式状态。
  if (typeof mvLastEffectiveAssets !== 'undefined') mvLastEffectiveAssets = null;
  if (typeof mvSystemReturns !== 'undefined') mvSystemReturns = {};
  if (typeof mvCurrentOverrides !== 'undefined') mvCurrentOverrides = {};
  if (typeof mvFactorOverrides !== 'undefined') mvFactorOverrides = {};
  if (typeof mvHoldingsChangedAfterRun !== 'undefined') mvHoldingsChangedAfterRun = false;
  if (typeof renderOverrideRows === 'function') renderOverrideRows();
  if (typeof renderFactorOverrideRows === 'function') renderFactorOverrideRows();
  if (typeof window !== 'undefined' && window.RZRiskAnalysis
      && typeof window.RZRiskAnalysis.clearForPortfolioSwitch === 'function') {
    window.RZRiskAnalysis.clearForPortfolioSwitch();
  }
  if (typeof clearOptimizationVisibleForPortfolioSwitch === 'function') {
    clearOptimizationVisibleForPortfolioSwitch();
  }
}

// WorkBuddy 境内入口不强制邮箱验证：把 hostname 判定与验证判定收在顶层，
// 避免 onUserAuthenticated 内新增决策分支（approx_cc 已达 warning 线）。
function isWbEntry() {
  return typeof location !== 'undefined' && location.hostname === 'risk-zoo.app.workbuddy.host';
}
function shouldRestoreUserData(u) {
  return isVerifiedUser(u) || isWbEntry();
}

// 身份边界集中清理切换器 metadata；同 uid 重复回调不误清。
function resetSwitcherForIdentity(isAccountSwitch, prevUid) {
  if (!(isAccountSwitch || !prevUid)) return;
  if (typeof RZPortfolioSwitcher !== 'undefined') RZPortfolioSwitcher.reset();
}

function onUserAuthenticated(u, quotaPrevUser, quotaPrevUid) {
  _authState = 'authenticated';
  const prevUid = _currentUid;
  const newUid = (u && typeof u.uid !== 'undefined') ? u.uid : null;
  currentUser = { email: u.email, emailVerified: !!u.emailVerified };
  localStorage.setItem('currentUser', JSON.stringify(currentUser));
  // 身份边界 → 清除组合市值额度的本地 UI 镜像（服务端按 uid / 游客 IP 分别计数，
  // 跨身份的倒计时必然是他人额度的误显）：
  //   A 游客 → 登录：旧 UI 身份不存在；
  //   C 账号切换 A → B：新旧 uid 均非空且不同；
  //   D 启动缓存身份与 Firebase 最终身份不一致：uid 尚不可比，回退比对 email。
  // 同身份刷新 / 同 uid 重复回调 → 不清理，保留仍有效的服务端倒计时。
  if (typeof resetValueQuotaUiState === 'function') {
    const guestToAuth = !quotaPrevUser;
    const uidSwitch = !!(quotaPrevUid && newUid && quotaPrevUid !== newUid);
    const emailMismatch = !!(quotaPrevUser && quotaPrevUser.email && u.email
      && quotaPrevUser.email !== u.email);
    if (guestToAuth || uidSwitch || emailMismatch) resetValueQuotaUiState();
  }
  // 优化隔离：账号切换 / 游客→登录（A→B / anonymous→B 真实直接回调，不经过 null）
  // 使在途优化归属旧账号，主动结束其 loading；迟到响应由 calculation-controller 的
  // identity 守卫丢弃，不显示给新账号。内部按 uid 判断，同 uid 重复回调不误清。
  if (typeof invalidateStaleOptimizeRequest === 'function') invalidateStaleOptimizeRequest();
  if (typeof invalidateStaleValueRequest === 'function') invalidateStaleValueRequest();
  if (typeof invalidateStaleAiExplainRequest === 'function') invalidateStaleAiExplainRequest();
  checkUserStatus();
  // WorkBuddy 境内入口不强制邮箱验证：未验证用户同样进入恢复链。
  if (shouldRestoreUserData(u)) {
    // 账号切换（A → B 直接回调）：在 loadUserPortfolio 之前同步清空上一用户的
    // 全部用户可见组合状态，避免 B 网络数据返回前短暂显示 A 的持仓 / 明细 /
    // Treemap / historical NAV。仅当新旧 uid 真正不同才清理（同 uid 重复回调
    // 不误清、不重复恢复）。不渲染游客示例、不调 resetToExample。
    const isAccountSwitch = !!(prevUid && newUid && prevUid !== newUid);
    if (isAccountSwitch) clearUserVisiblePortfolioForRestore();
    resetSwitcherForIdentity(isAccountSwitch, prevUid);
    // Portfolio Outlook 空状态初始化（B 态：隐藏指标区，仅显示 runOptimization 提示）。
    // 必须早于 loadUserPortfolio 的恢复链：恢复出有效分析（C）／失效（A）／不可生成（E）
    // 时由随后的 applyApiResult 覆盖，本初始化绝不后置，因此不会反向覆盖已恢复的 A/C/E，
    // 也不会覆盖 /optimize 返回的有效分析（该响应必然晚于本回调）。
    // 由此「有效 Current Valuation 快照 + 从未运行 Optimization」不再遗漏提示。
    if (typeof applyCurrentPortfolioOutlook === 'function') applyCurrentPortfolioOutlook(null);
    loadUserPortfolio();          // 已验证：恢复上次持仓/偏好/NAV/旧结果
    wasLoggedIn = true;
    if (window.LP_setReturning) window.LP_setReturning();  // 登录回访 → 紧凑欢迎条
    _currentUid = newUid;
    return;
  }
  // 未验证邮箱：保持登录，但不加载任何远端数据，展示待验证界面
  showVerifyEmailModal();
  _currentUid = newUid;
}

function onUserAnonymous(quotaPrevUser) {
    _authState = 'anonymous';       // 明确 anonymous confirmed
  _currentUid = null;             // 登出：清除当前 uid 跟踪，避免下次登录误判为账号切换
  const hadUser = wasLoggedIn;
  currentUser = null;
  localStorage.removeItem('currentUser');
  // Guest 永久隐藏切换器并清空 metadata；游客路径不调用 /api/portfolios。
  if (typeof RZPortfolioSwitcher !== 'undefined') RZPortfolioSwitcher.reset();
  // B 登录 → 游客：旧 UI 身份存在而 Firebase 会话已消失。组合市值额度在服务端按
  // uid 与游客 HMAC(IP) 分属两个桶，账号的倒计时对游客毫无意义，必须清除。
  // 幂等：doLogoutCleanup() 已主动清过一次时重复调用无副作用。
  if (typeof resetValueQuotaUiState === 'function' && quotaPrevUser) resetValueQuotaUiState();
  // L3-A：登出保持当前语言（固化为浏览器选择），不重新请求地区默认、不改变页面语言
  if (typeof window !== 'undefined' && window.RZLang && typeof window.RZLang.onSignedOut === 'function') {
    window.RZLang.onSignedOut();
  }
  // 优化隔离：登出/会话失效使在途优化归属旧账号，主动结束其 loading，
  // 迟到响应由 calculation-controller 的 identity 守卫丢弃，不会显示给游客会话。
  if (typeof invalidateStaleOptimizeRequest === 'function') invalidateStaleOptimizeRequest();
    if (typeof invalidateStaleValueRequest === 'function') invalidateStaleValueRequest();
    if (typeof invalidateStaleAiExplainRequest === 'function') invalidateStaleAiExplainRequest();
    checkUserStatus();
    if (window.LP_setGuest) window.LP_setGuest();          // 登出 → 回到完整 landing
    if (hadUser) resetToExample();  // 仅真实登出时回退示例（含上账号清理），避免首屏重复渲染
    else renderLandingExample();    // 首屏游客：pending→anonymous 后渲染示例
    wasLoggedIn = false;
}

document.addEventListener('DOMContentLoaded', function() {
  // 启动即进入 auth pending：组合区域保持中性（空输入表 / 空 Treemap / 总额卡片 '—'），
  // 不渲染游客示例、不显示上一用户组合，等待 onAuthStateChanged 裁决。
  _authState = 'pending';
  // 组合切换器：只绑定一次事件委托，身份未确认前容器保持隐藏（HTML 默认 hidden）。
  if (typeof RZPortfolioSwitcher !== 'undefined') RZPortfolioSwitcher.init();

  // 阶段 J1：组合信息折叠初始状态（默认展开，登录恢复后由 initPortfolioInfoCollapseDefault 判定）；
  // 折叠按钮只绑定一次（用户手动选择在整个页面会话内保持）。
  // 刻意不在此处刷新持仓数量摘要：此时 #inputTbody 仍为空，updatePortfolioInfoSummary()
  // 会把「尚未加载」误写成「（共 0 项持仓）」。摘要保持 index.html 的加载文案，
  // 直到游客示例（initTable）或登录恢复（prefillHoldings）产出真实持仓数量。
  setPortfolioInfoCollapsed(false);
  const pToggle = document.getElementById('portfolioInfoToggle');
  if (pToggle && !pToggle.__stageJ1Bound) {
    pToggle.__stageJ1Bound = true;
    pToggle.addEventListener('click', togglePortfolioInfo);
  }

  // 登录态：注册 onAuthStateChanged；pending 期间不渲染游客示例，由 auth 决议驱动后续行为。
  if (window.firebase && firebase.auth) {
    firebase.auth().onAuthStateChanged(function(u) {
      if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('auth:onAuthStateChanged', { signedIn: !!u, uidHash: u ? ProxyDebug.uidHash(u.uid) : 'anon' });
      // 优化计算底稿查看：登录/账号切换/登出统一收口（隐藏按钮 + 关闭弹窗 + 清空状态），
      // 旧账号迟到响应由 openDraftView 的 identity 守卫丢弃，不回填新账号。
      if (typeof resetDraftViewState === 'function') resetDraftViewState();
      // ── 组合市值额度 UI 的身份快照（必须在下方 currentUser 被覆盖之前取值）──
      // 旧 UI 身份 = 页面上已生效的 currentUser（可能来自 localStorage 启动缓存，也可能
      // 来自上一次已确认的 Firebase 会话）；旧 uid = 上一次已确认的 _currentUid（首屏
      // 回调时为 null）。二者**只**用于判断是否跨越 UI quota namespace：不落盘、不建
      // 哈希、不作为授权真源 —— 服务端额度与 capability 一律以可信 uid 为唯一权威。
      const quotaPrevUser = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
      const quotaPrevUid = _currentUid;
      if (u) {
        onUserAuthenticated(u, quotaPrevUser, quotaPrevUid);
      } else {
        onUserAnonymous(quotaPrevUser);
      }
    });
  } else {
    // 无 auth 源（Firebase 未加载）：公共游客落地为 anonymous 等价态，直接渲染示例。
    _authState = 'anonymous';
    renderLandingExample();
  }

  checkUserStatus();

  // 遮罩点击 + Escape 关闭（含游客额度提示）
  initModalDismiss();
});
