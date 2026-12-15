// public/js/preferences-apply.js — 已存 Portfolio preferences 的规范化与恢复应用（F4 职责自 portfolio.js 迁出）。
//
// 职责（严格限定，不扩展）：
//   1. normalizePrefs        —— 把任意偏好对象归一化为「小数年化 / 有限值」的安全结构；
//   2. applyPreferencesToUI  —— 恢复编排：写入 mvLastSavedPrefs，按 preserveDraft 决定是否重置
//      草稿、恢复 representative links，绘制设置控件，再按条件刷新优化池与标签；
//   3. paintSettingsFromDraft —— 把「草稿优先」的偏好绘制到设置控件（max weight / 展示货币 /
//      资产与因子 override / 折叠态）。
// 三者同属「已存偏好 → 本地草稿 → 设置控件」这一条恢复流水线：normalizePrefs 是唯一数据入口，
// applyPreferencesToUI 是唯一编排者，paintSettingsFromDraft 的唯一调用点就在编排者内部。
// 不建立通用 settings 框架 / class / controller / registry / 状态机。
//
// 状态：本文件不声明任何状态（无顶层 let/const 状态、无模块级缓存）。
//   读写的既有词法变量均由其他 classic 脚本声明：
//     mvLastSavedPrefs / mvDraftPrefs / mvCurrentOverrides / mvFactorOverrides → portfolio.js；
//     mvDisplayCurrency / DISPLAY_CURRENCIES / DEFAULT_DISPLAY_CURRENCY → portfolio-nav.js；
//     mvRepresentativeLinks → representative-links-ui.js；mvBasket → mv-basket-ui.js。
// 依赖（调用期裸引用，均在更早的 classic 脚本声明）：document / ProxyDebug（typeof 守卫）；
//   renderOverrideRows / renderFactorOverrideRows（return-override-ui.js）；
//   getClientDefaultPreferences / restoreRepLinksFromPrefs / paintCollapseState / setMvStatus（portfolio.js）；
//   setControlLocked / lockConfigRegionEntries（guest-control-lock.js）；
//   可选 canonicalizeMvStockBasket / renderOptimizationTags / renderMvBasket（typeof 守卫）。
// 约束：顶层 classic function declarations；无 IIFE、无 use strict、无 import/export、不挂 window；
//   无加载期副作用；不触发保存 / dirty / stale / 网络请求 / 事件。
// 迁移说明：normalizePrefs / applyPreferencesToUI 与迁出前逐字一致，仅更换所属文件；调用方
//   （portfolio.js / portfolio-save-coordinator.js / charts-frontier.js 经 captureMvSettingsDraft
//   链路）仍按原全局名解析。
//   paintSettingsFromDraft 是唯一例外：其「资产 override」与「因子 override」两段循环在迁出前
//   即为逐字同构，此处抽为顶层 overridePrefsToPercent（本文件私有工具，非对外 API）。原因不是
//   风格偏好——新文件的每个函数在 diff 作用域门禁里都被视为「全新函数」，approx_cc 硬线为
//   warning.cc(20)（scripts/code_health_change_scope.py::collect_zero_debt_js_approx），
//   而该函数在 portfolio.js 时期已是 21（既有文件不适用该线），原样搬入会直接阻断 CI。
//   抽取后 21→13；赋值目标、重绘/解锁调用顺序、`src || {}` 语义均逐项保持，行为不变。

// 把任意偏好对象归一化为「小数年化 / 有限有限值」的安全结构（override 统一大写键）。
function normalizePrefs(p) {
  p = p || {};
  const mk = function (src) {
    const out = {};
    const s = (src && typeof src === 'object') ? src : {};
    for (const k of Object.keys(s)) {
      const v = s[k];
      if (typeof v === 'number' && isFinite(v)) out[String(k).toUpperCase()] = v;
    }
    return out;
  };
  const mw = (typeof p.mv_max_weight === 'number' && isFinite(p.mv_max_weight) && p.mv_max_weight > 0 && p.mv_max_weight <= 1)
    ? p.mv_max_weight
    : ((typeof window !== 'undefined' && window.PORTFOLIO_CONFIG && Number.isFinite(window.PORTFOLIO_CONFIG.DEFAULT_MV_MAX_WEIGHT_PCT))
        ? window.PORTFOLIO_CONFIG.DEFAULT_MV_MAX_WEIGHT_PCT / 100 : 0.8);
  const dc = (typeof p.display_currency === 'string' && DISPLAY_CURRENCIES.indexOf(p.display_currency) >= 0)
    ? p.display_currency : DEFAULT_DISPLAY_CURRENCY;
  return {
    mv_stock_basket: Array.isArray(p.mv_stock_basket) ? p.mv_stock_basket
                    : [],
    mv_max_weight: mw,
    mv_expected_returns_override: mk(p.mv_expected_returns_override),
    factor_expected_returns_override: mk(p.factor_expected_returns_override),
    display_currency: dc,
  };
}

// 应用偏好到 UI（登录用户）。
// opts.preserveDraft=true：保留当前编辑草稿（重绘时用，避免回退到上次保存值）；
// 否则（登录恢复 / 重新加载）：以服务端返回值为基准重置草稿。
// 草稿与已保存值分离：mvDraftPrefs 反映用户当前编辑，mvLastSavedPrefs 反映已落库值。
function applyPreferencesToUI(prefs, opts) {
  opts = opts || {};
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:applyBefore', { preserveDraft: !!opts.preserveDraft, rawLinks: ProxyDebug.snapshot(prefs && prefs.representative_links), linksBefore: ProxyDebug.snapshot(mvRepresentativeLinks) });
  if (!prefs) prefs = getClientDefaultPreferences();
  mvLastSavedPrefs = prefs;
  if (!opts.preserveDraft) {
    mvDraftPrefs = normalizePrefs(prefs);        // 恢复/登录：草稿以已保存为基准（丢弃陈旧编辑）
    // 代表关系草稿以已保存为基准（登录恢复）；preserveDraft（重绘）时保留当前编辑。
    // 恢复逻辑（重置草稿 + 种子化「外部已验证代表」集合）收口到 representative-links-ui.js
    // 的 restoreRepLinksFromPrefs，保持本函数最短调用、不复制分支。
    restoreRepLinksFromPrefs(prefs.representative_links);
  } else if (!mvRepresentativeLinks || typeof mvRepresentativeLinks !== 'object') {
    mvRepresentativeLinks = {};
  }
  // 阶段 I（补充）：新界面不读取旧 mv_stock_basket 偏好来自动填充成员（V.1）。
  // 篮子成员始终为空的会话状态，由认证状态决定默认开关（见 index.html applyMvBasketDefaultByAuth）。
  paintSettingsFromDraft();
  // K4B：代表关系恢复/切换后重新派生并渲染有效优化池（本地派生，不触发 API）。
  // 纯 DOM 重绘 + mvBasket 规范化，无状态回路。
  if (!opts.preserveDraft && typeof window !== 'undefined') {
    if (typeof canonicalizeMvStockBasket === 'function') {
      try { mvBasket = canonicalizeMvStockBasket(mvBasket); } catch (e) {}
    }
    if (typeof renderOptimizationTags === 'function') { try { renderOptimizationTags(); } catch (e) {} }
    if (typeof renderMvBasket === 'function') { try { renderMvBasket(); } catch (e) {} }
  }
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:applyAfter', { preserveDraft: !!opts.preserveDraft, linksAfter: ProxyDebug.snapshot(mvRepresentativeLinks) });
}

// 把已存 override（小数年化）转成百分比展示映射（与 collectPreferencesFromUI 的 ÷100 对称）。
// 仅本文件使用的私有工具：资产与因子两条完全同构的循环共用此实现。
function overridePrefsToPercent(src) {
  const out = {};
  const s = src || {};
  for (const k of Object.keys(s)) {
    const v = s[k];
    if (typeof v === 'number' && isFinite(v)) out[String(k).toUpperCase()] = v * 100;
  }
  return out;
}

// 用「草稿优先」渲染控件：草稿存在则用草稿，否则用已保存值。
// 重绘（optGrid.innerHTML 重建）后调用，确保未保存输入从草稿恢复而非回退到上次保存值。
function paintSettingsFromDraft() {
  const dp = mvDraftPrefs || normalizePrefs(mvLastSavedPrefs || getClientDefaultPreferences());
  const card = document.getElementById('mvSettingsCard');
  const fcard = document.getElementById('factorSettingsCard');
  if (card) card.classList.remove('is-guest'); document.getElementById('mvOptSettings')?.classList.remove('is-guest');
  if (fcard) fcard.classList.remove('is-guest');
  const gc = document.getElementById('globalConstraint');
  if (gc) gc.classList.remove('is-guest');
  // 登录恢复：移除本次优化标的块的 is-guest，并解锁其静态编辑入口
  // （个股篮子开关已并入参数与设置，其解锁由 lockConfigRegionEntries 统一处理）
  const opb = document.getElementById('optPoolBlock');
  if (opb) opb.classList.remove('is-guest');
  if (typeof lockConfigRegionEntries === 'function') lockConfigRegionEntries(false);
  const mw = document.getElementById('mvMaxWeight');
  if (mw) { mw.value = String(Math.round(dp.mv_max_weight * 100)); setControlLocked(mw, false, false); }
  // 展示货币：草稿优先 → 已保存值；同步到全局展示货币与下拉框
  const dcEl = document.getElementById('displayCurrency');
  const cur = (typeof dp.display_currency === 'string' && DISPLAY_CURRENCIES.indexOf(dp.display_currency) >= 0)
    ? dp.display_currency : DEFAULT_DISPLAY_CURRENCY;
  mvDisplayCurrency = cur;
  if (dcEl) dcEl.value = cur;
  // 资产 override：小数年化 → 百分比展示（与 collectPreferencesFromUI 的 ÷100 对称）
  mvCurrentOverrides = overridePrefsToPercent(dp.mv_expected_returns_override);
  renderOverrideRows();
  const list = document.getElementById('mvOverrideList');
  if (list) Array.prototype.forEach.call(list.querySelectorAll('input'), function (inp) { setControlLocked(inp, false, false); });
  // 因子 override：同样小数年化 → 百分比展示
  mvFactorOverrides = overridePrefsToPercent(dp.factor_expected_returns_override);
  renderFactorOverrideRows();
  const flist = document.getElementById('factorOverrideList');
  if (flist) Array.prototype.forEach.call(flist.querySelectorAll('input'), function (inp) { setControlLocked(inp, false, false); });
  paintCollapseState();
  setMvStatus('', '');
  // 恢复（登录 / 刷新 / 草稿重绘）写入输入框后立即同步全部动态上限摘要，
  // 避免「输入框 30%、说明仍停在静态 25%」。只刷新展示，不触碰保存链与请求字段。
  if (typeof paintGlobalCapHints === 'function') paintGlobalCapHints();
}
