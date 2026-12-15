// public/js/settings-panel-lifecycle.js — 设置卡生命周期、折叠状态与 Guest 默认设置（F4 职责自 portfolio.js 迁出）。
//
// 职责（严格限定，不扩展）：
//   1. 设置卡初始化（initMvSettings）—— 绑定事件 + 初始游客态（登录后由 onAuthStateChanged → loadUserPortfolio 覆盖）；
//   2. 设置块重建后的重新绑定与状态恢复（initMvSettingsBlock）—— 登录/游客态应用 + 事件绑定 + 折叠/上限摘要重绘；
//   3. 设置草稿捕获（captureMvSettingsDraft）—— 重绘前采集当前合并/上限/override 到草稿；
//   4. Guest 默认设置应用（applyGuestPreferences）—— 游客态 DOM 锁定 + 折叠门禁 + 清空草稿；
//   5. 四个折叠布尔的状态保存、重置与写回 DOM（mvOverrideOpen / mvFactorOverrideOpen /
//      mvFactorProxyHelpOpen / mvFactorConstructOpen + resetCollapseState / collapseGuestRegions /
//      paintCollapseState）；
//   6. max-weight 变化后的全局上限只读摘要（paintGlobalCapHints）；
//   7. 设置卡事件绑定（bindCollapse / bindMvCardEvents）；
//   8. 设置状态文案应用（setMvStatus / isGuestSettings）。
// 不扩展：Preferences 持久化、Portfolio 请求、API 保存、Override 行构建、Optimization Draft、
//   Current Valuation、Risk Draft、Guest 权限后端合同、通用页面生命周期。
//
// 状态：本文件声明四个折叠布尔（mvOverrideOpen / mvFactorOverrideOpen / mvFactorProxyHelpOpen /
//   mvFactorConstructOpen），均为本文件私有、默认 false；其余共享状态继续留在原所有者文件
//   （mvDraftPrefs / mvLastSavedPrefs / mvCurrentOverrides / mvFactorOverrides 属 portfolio.js；
//   mvDisplayCurrency / DEFAULT_DISPLAY_CURRENCY 属 portfolio-nav.js），本文件仅在调用期按既有全局
//   词法 binding 读写，不复制、不迁移、不新增同步机制、不改为参数注入。
//
// 依赖（调用期裸引用；同文件定义，或更早脚本 / 其他已迁出职责模块声明）：
//   document（DOM：mvSettingsCard / factorSettingsCard / globalConstraint / optPoolBlock / mvMaxWeight /
//     displayCurrency / mvSaveStatus / mvParamsSummary / factorOverrideCount / globalCapHint_rp·hrp·nco /
//     mvOverride* / factorOverride* / factorProxyHelp* / factorConstruct* / optPool* / basketMembers*）；
//   ActorPolicy（actor-policy.js）；RZLang.t（i18n-core.js）；
//   normalizePrefs / applyPreferencesToUI（preferences-apply.js）；
//   getClientDefaultPreferences / onDisplayCurrencyChange（portfolio.js）；
//   getOptimizationBasket（mv-basket-ui.js）；
//   lockConfigRegionEntries / setControlLocked / promptLoginForSettings（guest-control-lock.js）；
//   schedulePrefsSave（portfolio-save-coordinator.js）；
//   updateFactorOverrideCount / renderOverrideRows / renderFactorOverrideRows（return-override-ui.js）；
//   resetMvDiagState（mv-diagnosis-ui.js）。
//
// 加载期：本文件在 portfolio.js 之后加载（portfolio.js 的 let 状态须先初始化，避免 TDZ）；
//   顶层 initMvSettings() 调用只执行一次（初始游客态 + 事件绑定），不引入其他加载期副作用。
// 约束：顶层 classic function declarations；无 IIFE、无 use strict、无 import/export、不挂 window；
//   无网络 / Firebase / storage / timer 副作用。

// 收益调整折叠区的展开状态：默认折叠；随 optGrid 重绘保持，仅在登录/登出/账号切换时复位。
let mvOverrideOpen = false;        // ① 按标的调整预期收益
let mvFactorOverrideOpen = false;  // ② 因子预期收益调整
let mvFactorProxyHelpOpen = false;  // ② 因子构造与论文对比帮助区
let mvFactorConstructOpen = false;  // ② 因子构造（L2.12：默认折叠）

// 折叠状态复位（仅真实认证变化时调用：登录 / 登出 / 账号切换），重绘不调用。
function resetCollapseState() {
  mvOverrideOpen = false;
  mvFactorOverrideOpen = false;
  mvFactorProxyHelpOpen = false;
  mvFactorConstructOpen = false;
}
// 游客进入/退出登录：登录后配置区域强制收起（不改变已保存配置，仅折叠 UI）。
// optPool / basketMembers 走静态 aria-expanded+hidden；mvDiag 走会话折叠复位；
// 按标的调整收益 / 因子构造 / 研究口径说明 / 因子预期收益调整 复位会话态并重绘收起。
function collapseGuestRegions() {
  [['optPoolToggle', 'optPoolContent'], ['basketMembersToggle', 'basketMembersContent']].forEach(function (pair) {
    const btn = document.getElementById(pair[0]);
    const panel = document.getElementById(pair[1]);
    if (btn) btn.setAttribute('aria-expanded', 'false');
    if (panel) panel.setAttribute('hidden', '');
  });
  mvOverrideOpen = false;
  mvFactorOverrideOpen = false;
  mvFactorProxyHelpOpen = false;
  mvFactorConstructOpen = false;
  if (typeof paintCollapseState === 'function') paintCollapseState();
  if (typeof resetMvDiagState === 'function') { try { resetMvDiagState(); } catch (e) {} }
}
// 把折叠状态写回 DOM（重绘后恢复用户当前展开/收起状态；收起不清空值）
function paintCollapseState() {
  // 游客折叠门禁：四个因子/收益折叠区（按标的调整收益 / 因子构造 / 研究口径说明 /
  // 因子预期收益调整）游客恒收起——即使会话残留展开态或重绘，游客也强制折叠。
  const guest = (typeof isGuestSettings === 'function') ? isGuestSettings() : false;
  const apply = function (toggleId, panelId, open) {
    const btn = document.getElementById(toggleId);
    const panel = document.getElementById(panelId);
    if (btn && btn.setAttribute) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (panel) panel.hidden = !open;
  };
  apply('mvOverrideToggle', 'mvOverridePanel', !guest && mvOverrideOpen);
  apply('factorOverrideToggle', 'factorOverridePanel', !guest && mvFactorOverrideOpen);
  apply('factorProxyHelpToggle', 'factorProxyHelpPanel', !guest && mvFactorProxyHelpOpen);
  apply('factorConstructToggle', 'factorConstructPanel', !guest && mvFactorConstructOpen);
}
function setMvStatus(text, type) {
  const el = document.getElementById('mvSaveStatus');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'mv-status' + (type ? ' ' + type : '');
}
// 同步「全局单资产权重上限」只读摘要：
// ① 参数与设置父标题摘要（#mvParamsSummary，静态节点）与 ② 因子预期收益调整折叠摘要
// （#factorOverrideCount，随重绘重建）同行展示「使用全局单资产上限：当前值%」；
// ③④⑤ 各区独立只读上限说明（②④⑤ 显示「使用全局单资产上限：当前值%」，③ NCO 显示豁免说明）。
// 全局上限输入框（#mvMaxWeight，位于 optGrid 之外、持久不销毁）改变时即时刷新。
function paintGlobalCapHints() {
  const v = currentMaxWeightPct();
  // ① 参数与设置父标题摘要（静态节点，跨重绘存在）
  const paramsSum = document.getElementById('mvParamsSummary');
  if (paramsSum) paramsSum.textContent = RZLang.t('optimization.params.summaryOpen')
    + RZLang.t('optimization.params.globalCapPrefix') + v + '%' + RZLang.t('optimization.params.summaryClose');
  // ② 因子预期收益调整折叠摘要（含调整数量 + 全局上限）
  if (typeof updateFactorOverrideCount === 'function') updateFactorOverrideCount();
  // ③④⑤ 各区独立只读上限说明
  const ids = ['globalCapHint_rp', 'globalCapHint_hrp', 'globalCapHint_nco'];
  ids.forEach(function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    const opt = el.dataset ? el.dataset.opt : undefined;
    el.textContent = (opt === 'nco')
      ? RZLang.t('optimization.params.ncoCapExemption')
      : (RZLang.t('optimization.params.globalCapPrefix') + v + '%');
  });
}
// 是否处于游客态（两张设置块任一带 is-guest 即视为游客）
function isGuestSettings() {
  const card = document.getElementById('mvSettingsCard');
  const fcard = document.getElementById('factorSettingsCard');
  return !!((card && card.classList && card.classList.contains('is-guest'))
    || (fcard && fcard.classList && fcard.classList.contains('is-guest')));
}
// 重绘前采集合法当前值到草稿（保护防抖尚未保存的输入）。
// 读取当前旧 DOM（innerHTML 销毁前）的合并/上限，外加内存中的 override 映射。
function captureMvSettingsDraft() {
  if (!ActorPolicy.can('preferences.write')) return; // 游客无草稿（主体判断经 ActorPolicy，等价既有判定）
  if (!mvDraftPrefs) mvDraftPrefs = normalizePrefs(mvLastSavedPrefs || getClientDefaultPreferences());
  const mwEl = document.getElementById('mvMaxWeight');
  // 阶段 I：经典 MV 个股篮子由上方「经典 MV 个股篮子」区管理（mvBasket 为权威状态），
  // 不再依赖已移除的布尔复选框。
  if (typeof getOptimizationBasket === 'function') {
    mvDraftPrefs.mv_stock_basket = getOptimizationBasket();
  }
  if (mwEl) {
    const v = parseFloat(mwEl.value);
    if (isFinite(v) && v > 0 && v <= 100) mvDraftPrefs.mv_max_weight = v / 100;
  }
  const ov = {};
  for (const k of Object.keys(mvCurrentOverrides)) {
    const val = mvCurrentOverrides[k];
    if (typeof val === 'number' && isFinite(val)) ov[String(k).toUpperCase()] = val / 100; // 百分 → 小数
  }
  mvDraftPrefs.mv_expected_returns_override = ov;
  const fov = {};
  for (const k of Object.keys(mvFactorOverrides)) {
    const val = mvFactorOverrides[k];
    if (typeof val === 'number' && isFinite(val)) fov[String(k).toUpperCase()] = val / 100;
  }
  mvDraftPrefs.factor_expected_returns_override = fov;
}
// 游客默认态：文字保持清晰可读（不降整块透明度），控件只读锁定 + 固定显示
// （合并开启 / 上限 80% / 调整留空）。游客仍可用系统默认参数计算。
function applyGuestPreferences() {
  // 游客无账号：清空草稿与已保存（登录用户草稿不得被游客继承）
  mvDraftPrefs = null;
  mvLastSavedPrefs = null;
  const card = document.getElementById('mvSettingsCard');
  if (card) card.classList.add('is-guest'); document.getElementById('mvOptSettings')?.classList.add('is-guest');
  const fcard = document.getElementById('factorSettingsCard');
  if (fcard) fcard.classList.add('is-guest');
  const gc = document.getElementById('globalConstraint');
  if (gc) gc.classList.add('is-guest');
  // 本次优化标的块标记 is-guest，使内部 .mv-lock 小锁与游客拦截生效
  // （个股篮子成员块在组合信息 Tab，其 is-guest 由 mv-basket-ui.js renderMvBasket 统一同步；
  //   Optimisation 个股篮子开关已并入参数与设置，其游客锁定由 lockConfigRegionEntries 单独处理）
  const opb = document.getElementById('optPoolBlock');
  if (opb) opb.classList.add('is-guest');
  const mw = document.getElementById('mvMaxWeight');
  if (mw) { mw.value = '80'; setControlLocked(mw, true, false); }
  // 游客：展示货币回到默认（HKD），下拉框复位（不持久化）
  mvDisplayCurrency = DEFAULT_DISPLAY_CURRENCY;
  const dcEl = document.getElementById('displayCurrency');
  if (dcEl) dcEl.value = DEFAULT_DISPLAY_CURRENCY;
  // 本次优化标的编辑入口：只读锁定 + 点击/键盘弹登录提示（不静默 return，不修改 optimizationTags）
  lockConfigRegionEntries(true);
  // 游客折叠门禁：三个任务区域强制收起（不修改已保存配置，仅折叠 UI）
  if (typeof collapseGuestRegions === 'function') collapseGuestRegions();
  mvCurrentOverrides = {};
  renderOverrideRows();
  mvFactorOverrides = {};
  renderFactorOverrideRows();
  paintCollapseState();
  setMvStatus('', '');
  // 游客默认 25 落 DOM 后立即刷新全部动态上限摘要（首次加载 / 登出 / 账号切换）。
  if (typeof paintGlobalCapHints === 'function') paintGlobalCapHints();
}
// 绑定折叠区开合（游客也可展开查看，只是不能改值）。
// __collapseBound 防止同一节点被重复绑定（多次重绘 / init 与 bind 同时调用）。
function bindCollapse(toggleId, panelId, setOpen) {
  const btn = document.getElementById(toggleId);
  const panel = document.getElementById(panelId);
  if (!btn || btn.__collapseBound) return;
  btn.__collapseBound = true;
  btn.addEventListener('click', function (e) {
    // 游客折叠门禁：按标的调整收益 / 因子构造 / 研究口径说明 / 因子预期收益调整
    // 禁止游客展开；不改变 aria-expanded / caret / panel，弹统一登录提示（含既有登录入口）。
    if (typeof isGuestSettings === 'function' && isGuestSettings()) {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      btn.title = RZLang.t('optimization.access.signInToEdit');
      if (typeof promptLoginForSettings === 'function') promptLoginForSettings(RZLang.t('optimization.access.signInToEdit'));
      return;
    }
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const open = !(btn.getAttribute && btn.getAttribute('aria-expanded') === 'true');
    setOpen(open);
    if (btn.setAttribute) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (panel) panel.hidden = !open;   // 收起只隐藏，不清空任何输入值
  });
}
function bindMvCardEvents() {
  const mw = document.getElementById('mvMaxWeight');
  if (mw && !mw.__saveBound) { mw.__saveBound = true; mw.addEventListener('input', schedulePrefsSave); }
  // 全局上限摘要即时刷新（仅绑定一次：#mvMaxWeight 位于 optGrid 之外，重绘不销毁）
  if (mw && !mw.__capHintBound) { mw.__capHintBound = true; mw.addEventListener('input', paintGlobalCapHints); }
  // 展示货币下拉：绑定一次（带幂等标记）。仅登录用户会在 onDisplayCurrencyChange 内持久化偏好。
  const dc = document.getElementById('displayCurrency');
  if (dc && !dc.__saveBound) { dc.__saveBound = true; dc.addEventListener('change', onDisplayCurrencyChange); }
  bindCollapse('mvOverrideToggle', 'mvOverridePanel', function (o) { mvOverrideOpen = o; });
  bindCollapse('factorOverrideToggle', 'factorOverridePanel', function (o) { mvFactorOverrideOpen = o; });
  bindCollapse('factorProxyHelpToggle', 'factorProxyHelpPanel', function (o) { mvFactorProxyHelpOpen = o; });
  bindCollapse('factorConstructToggle', 'factorConstructPanel', function (o) { mvFactorConstructOpen = o; });
}
function initMvSettingsBlock() {
  if (ActorPolicy.can('preferences.read')) { // 初始化来源主体判断经 ActorPolicy（等价既有「currentUser 存在」判定；emailVerified 入口门禁属身份生命周期，不属于 capability）
    // 重绘后重建：保留当前草稿（optGrid.innerHTML 销毁前已由 captureMvSettingsDraft 采集）
    applyPreferencesToUI(mvLastSavedPrefs || getClientDefaultPreferences(), { preserveDraft: true });
  } else {
    applyGuestPreferences();
  }
  bindMvCardEvents();
  paintGlobalCapHints();  // 重绘后刷新各区只读上限摘要（optGrid 内元素已重建）
  paintCollapseState();   // 重绘后恢复用户当前展开/收起状态
}
function initMvSettings() {
  bindMvCardEvents();
  applyGuestPreferences(); // 初始游客态（登录后由 onAuthStateChanged → loadUserPortfolio 覆盖）
}

// 面板在 body 末尾脚本中初始化（DOM 已就绪）
initMvSettings();
