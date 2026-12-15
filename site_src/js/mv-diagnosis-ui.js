// public/js/mv-diagnosis-ui.js — 经典 MV 设置与诊断整体 disclosure UI（B3 自 index.html 主内联脚本提取）。
//
// 职责（严格限定，不扩展）：
//   1. mvDiagStateLabel —— 诊断状态归并（仅映射既有 optimization_status，不新增诊断规则）。
//   2. updateMvDiagSummary —— 用当前真实设置 + 既有诊断状态生成折叠摘要（不重算）。
//   3. setMvDiagExpanded —— 统一设置整体 disclosure 折叠态（content hidden + 头部 aria/label 同步）。
//   4. toggleMvDiag —— 头部 button 点击切换并记住用户选择（含游客折叠门禁）。
//   5. autoExpandMvDiagIfBlocking —— 仅既有诊断明确为阻断性问题时自动展开。
//   6. restoreMvDiagExpansion —— 每次重绘后恢复用户折叠选择（游客恒收起）。
//   7. resetMvDiagState —— 仅供测试重置页面会话折叠状态（不影响任何业务数据）。
//
// 状态：mvDiagUserExpanded（纯页面会话 UI 状态；不持久化、不写 localStorage）。
// 常量：MV_L2_COEF（诊断摘要展示的实际求解器 L2 系数 0.01；后端 gamma 当前=1，关系 l2_coef=gamma×0.01；生产 Classical/Factor MV 显式传 l2=0.01）；MV_DIAG_BLOCKING（阻断性诊断状态集）。
// 依赖：仅调用期以 typeof 守卫读取全局 collectPreferencesFromUI / isGuestSettings /
//       promptLoginForSettings（均在 public/js/portfolio.js 定义）；DOM 元素
//       #mvDiagToggle / #mvDiagContent / #mvDiagSummary 由 charts-frontier.js 运行时生成。
// 无网络 / Firebase / 保存 / storage / timer 副作用。
// 约束：顶层 classic function declarations + 顶层 let/const；无 IIFE、无 use strict、无 import/export。

// ── L2.1：经典 MV 设置与诊断 整体 disclosure ──
// 将「当前/上一次设置对比」(mvResultCompare) 与「经典 MV 诊断」(mvDiagnostics) 两张卡片
// 封装进同一个默认折叠区域，共用标题「经典 MV 设置与诊断」与一个折叠控制；
// 不为两张卡片分别增加独立折叠按钮。纯页面会话 UI：不持久化、不写 localStorage / sessionStorage /
// preferences、不触发 API、不改变优化请求、不重算诊断。
let mvDiagUserExpanded = null;          // null=未选择→默认折叠；true/false=用户最近一次选择（跨重绘保持）
const MV_L2_COEF = 0.01;                // 诊断摘要展示的实际 L2 系数（skfolio MeanRisk l2_coef）；后端 gamma 当前=1，l2_coef=gamma×0.01，生产 ①② MV 显式传 l2=0.01；非用户参数、不入请求/Preferences

// 严重（阻断性）诊断状态：严格复用既有 optimization_status 取值，不新增第二套判断体系。
// 仅以下状态视为「阻断性」：预检不可行 / 求解器不可行 / 求解器错误 / 数据不足 / 失败。
// success、constraint_boundary（边界可行、唯一可行组合）、partial_success 均不视为阻断。
const MV_DIAG_BLOCKING = {
  precheck_infeasible: true, solver_infeasible: true,
  solver_error: true, insufficient_data: true, failed: true,
  insufficient_common_history: true,
};

// 折叠摘要：诊断状态归并（仅映射既有状态，不新增诊断规则、不读模拟值）
function mvDiagStateLabel(apiResult) {
  if (!apiResult) return RZLang.t('optimization.diagnostics.state.notRun');
  const status = apiResult.optimization_status || '';
  if (status === 'success') return RZLang.t('optimization.diagnostics.state.ok');
  if (MV_DIAG_BLOCKING[status]) return RZLang.t('optimization.diagnostics.state.infeasible');
  // constraint_boundary / partial_success / 其他 warn → 需关注计数（复用既有真实结果）
  let n = (status === 'constraint_boundary') ? 1 : 0;
  if (status === 'partial_success') {
    const keys = ['max_sharpe', 'min_variance', 'factor_mv_max_sharpe', 'factor_mv_min_vol', 'nco', 'rp', 'hrp'];
    for (const k of keys) { const o = apiResult[k]; if (!o || o.return == null) n++; }
  }
  if (n > 0) {
    const attentionSuffixKey = n === 1
      ? 'optimization.diagnostics.state.attentionSuffixSingular'
      : 'optimization.diagnostics.state.attentionSuffix';
    const attentionPrefix = RZLang.currentLang() === 'zh'
      ? RZLang.t('optimization.diagnostics.state.attentionPrefix')
      : '';
    return attentionPrefix + n + RZLang.t(attentionSuffixKey);
  }
  return RZLang.t('optimization.diagnostics.state.ok');
}

// 折叠摘要：仅用当前真实设置 + 既有诊断状态；不新增 API 字段 / 不读模拟值 / 不重算
function updateMvDiagSummary(apiResult) {
  const el = document.getElementById('mvDiagSummary');
  if (!el) return;
  const prefs = (typeof collectPreferencesFromUI === 'function') ? collectPreferencesFromUI() : {};
  const mw = (typeof prefs.mv_max_weight === 'number' && isFinite(prefs.mv_max_weight))
    ? Math.round(prefs.mv_max_weight * 100) + '%' : '—';
  const l2 = 'L2 ' + (typeof MV_L2_COEF === 'number' ? MV_L2_COEF.toFixed(2) : '—');
  const diag = mvDiagStateLabel(apiResult);
  el.textContent = RZLang.t('optimization.params.summaryOpen') +
    RZLang.t('optimization.diagnostics.summary.maxWeightPrefix') + mw +
    ' · ' + l2 + ' · ' + diag + RZLang.t('optimization.params.summaryClose');
}

// 统一设置该整体 disclosure 折叠态（content hidden + 头部 aria/text/label 同步）；不触发 API
function setMvDiagExpanded(open) {
  const head = document.getElementById('mvDiagToggle');
  const body = document.getElementById('mvDiagContent');
  if (body) { if (open) body.removeAttribute('hidden'); else body.setAttribute('hidden', ''); }
  if (head) {
    head.setAttribute('aria-expanded', String(!!open));
    const title = RZLang.t('optimization.mvFold.diagTitle');
    head.setAttribute('aria-label',
      (open ? RZLang.t('optimization.mvFold.ariaCollapsePrefix') : RZLang.t('optimization.mvFold.ariaExpandPrefix')) + title);
  }
}

// 头部 button 点击：切换并记住用户选择（跨普通重绘保持，不自动收起）
function toggleMvDiag() {
  // 游客折叠门禁：禁止展开「经典 MV 设置与诊断」，弹统一登录提示，不改变展开状态。
  if (typeof isGuestSettings === 'function' && isGuestSettings()) {
    const head = document.getElementById('mvDiagToggle');
    if (head) head.title = RZLang.t('optimization.access.signInToEdit');
    if (typeof promptLoginForSettings === 'function') promptLoginForSettings(RZLang.t('optimization.access.signInToEdit'));
    return;
  }
  const body = document.getElementById('mvDiagContent');
  if (!body) return;
  const open = body.hasAttribute('hidden');
  setMvDiagExpanded(open);
  mvDiagUserExpanded = open;
}

// 严重诊断自动展开：仅当既有诊断明确为阻断性问题时展开；不自动修改设置 / 不自动运行优化 /
// 不新增弹窗 / 不把普通提醒当成阻断错误。复用 renderMvDiagnostics 的既有 status 语义。
function autoExpandMvDiagIfBlocking(apiResult) {
  if (!apiResult) return;
  // 游客折叠门禁：游客禁止自动展开「经典 MV 设置与诊断」（游客按默认参数计算，不得因诊断展开）
  if (typeof isGuestSettings === 'function' && isGuestSettings()) return;
  const status = apiResult.optimization_status || '';
  if (!MV_DIAG_BLOCKING[status]) return;       // 仅阻断性问题自动展开；success / 边界 / 部分成功均不展开
  mvDiagUserExpanded = true;                   // 记住展开态，跨普通重绘保持（不强制收起）
  setMvDiagExpanded(true);
  const content = document.getElementById('mvDiagContent');
  if (content && typeof content.scrollIntoView === 'function') {
    try { content.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
  }
}

// 每次重绘后恢复用户折叠选择（默认折叠 / 用户展开保持；不强制展开成功或部分成功结果）。
// 游客恒收起：即便会话状态残留展开，游客也强制折叠。
function restoreMvDiagExpansion() {
  const guest = (typeof isGuestSettings === 'function') ? isGuestSettings() : false;
  const open = !guest && mvDiagUserExpanded === true;
  setMvDiagExpanded(open);
}

// 仅供测试重置页面会话折叠状态（不影响任何业务数据）
function resetMvDiagState() {
  mvDiagUserExpanded = null;
  setMvDiagExpanded(false);
}

// MV 诊断不再注册语言即时重绘钩子，也不再缓存最近一次结果：
// 用户主动切换不同语言后整页刷新，动态摘要由正常业务入口
// （updateMvDiagSummary / restoreMvDiagExpansion）按当前语言重新生成。
