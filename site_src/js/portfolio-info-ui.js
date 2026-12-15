// public/js/portfolio-info-ui.js — 组合信息（持仓输入区）折叠与摘要 UI（B4 自 index.html 主内联脚本提取）。
//
// 职责（严格限定，不扩展）：
//   1. setPortfolioInfoCollapsed —— 统一设置折叠态（panel hidden + 头部 aria/label 同步）。
//   2. togglePortfolioInfo —— 折叠头按钮点击切换（记录用户手动操作，默认/重绘不得再覆盖）。
//   3. initPortfolioInfoCollapseDefault —— 默认规则仅初始化一次（游客展开 / 登录用户恢复出已保存持仓则折叠）。
//   4. resetPortfolioInfoCollapse —— 登出 / 回游客：折叠回到默认展开并清空保存状态标记。
//   5. updatePortfolioInfoSummary —— 折叠摘要（共 N 项持仓 + 登录用户最近保存结果）。
//   6. setPortfolioInfoSaveState —— 记录最近一次持仓保存结果并刷新摘要。
//   7. expandPortfolioInfoForError —— 输入校验错误自动展开组合信息并聚焦首个错误输入。
//   8. focusFirstPortfolioError —— 定位首个错误/警告行 ticker 输入并聚焦。
//
// 状态：portfolioInfoCollapsed / portfolioInfoDefaultSet / portfolioInfoManualToggled /
//       portfolioInfoSaveState（纯页面会话 UI 状态；不落库、不进偏好、不写 localStorage）。
// 依赖：仅调用期以 typeof 守卫读取全局 getInputData（主内联脚本定义）与 currentUser
//       （主内联脚本顶层登录态对象）。无网络 / Firebase / 保存队列 / storage / timer 副作用。
// 约束：顶层 classic function declarations + 顶层 let；无 IIFE、无 use strict、无 import/export。
//
// ── 阶段 J1：组合信息折叠（页面会话级 UI 状态；不落库、不进偏好、不写 localStorage）──
let portfolioInfoCollapsed = false;      // 当前折叠态（默认展开）
let portfolioInfoDefaultSet = false;     // 默认规则只初始化一次
let portfolioInfoManualToggled = false;  // 用户手动操作后，默认/重绘不得再覆盖
let portfolioInfoSaveState = null;       // 'saved' | 'failed' | null（登录用户最近一次持仓保存结果）

// ═════════════════════════════════════
// 阶段 J1：组合信息折叠与摘要（页面会话级 UI；不落库、不进偏好、不写 localStorage）
// ═════════════════════════════════════
function setPortfolioInfoCollapsed(collapsed) {
  portfolioInfoCollapsed = !!collapsed;
  const body = document.getElementById('portfolioInfoBody');
  const toggle = document.getElementById('portfolioInfoToggle');
  const label = document.getElementById('portfolioInfoToggleLabel');
  if (body) body.hidden = portfolioInfoCollapsed;
  if (toggle) toggle.setAttribute('aria-expanded', String(!portfolioInfoCollapsed));
  if (label) {
    const key = portfolioInfoCollapsed ? 'portfolio.info.expand' : 'portfolio.info.collapse';
    label.setAttribute('data-i18n', key);
    label.textContent = RZLang.t(key);
  }
}

function togglePortfolioInfo() {
  portfolioInfoManualToggled = true;
  setPortfolioInfoCollapsed(!portfolioInfoCollapsed);
}

// 默认规则（仅初始化一次，且绝不覆盖用户手动操作）：
//   游客 → 展开；登录用户无已保存持仓 → 展开；登录用户恢复出非空已保存持仓 → 折叠。
function initPortfolioInfoCollapseDefault(hasSavedHoldings) {
  if (portfolioInfoManualToggled || portfolioInfoDefaultSet) return;
  portfolioInfoDefaultSet = true;
  setPortfolioInfoCollapsed(!!hasSavedHoldings);
}

// 登出 / 回游客：折叠回到默认展开，下次登录按真实恢复结果重新判定。
function resetPortfolioInfoCollapse() {
  portfolioInfoManualToggled = false;
  portfolioInfoDefaultSet = false;
  portfolioInfoSaveState = null;
  setPortfolioInfoCollapsed(false);
  updatePortfolioInfoSummary();
}

// 摘要：共 N 项持仓（当前有效真实持仓）+ 登录用户最近保存结果。括号格式与「按标的调整预期收益」等折叠摘要一致。
// 不使用 holdings_saved_at 冒充市值更新时间，也不使用 result_saved_at 冒充持仓保存时间。
// 数量摘要由显式 DOM 节点组合，count 保持原始数字文本节点（不翻译、不插值）；保存状态为独立翻译 span。
function updatePortfolioInfoSummary() {
  const el = document.getElementById('portfolioInfoSummary');
  if (!el) return;
  let count = 0;
  try { if (typeof getInputData === 'function') count = getInputData().length; } catch (e) {}
  el.textContent = '';

  const spanOpen = document.createElement('span');
  spanOpen.setAttribute('data-i18n', 'portfolio.info.summary.openParen');
  spanOpen.textContent = RZLang.t('portfolio.info.summary.openParen');
  el.appendChild(spanOpen);

  const spanPrefix = document.createElement('span');
  spanPrefix.setAttribute('data-i18n', 'portfolio.info.summary.countPrefix');
  spanPrefix.textContent = RZLang.t('portfolio.info.summary.countPrefix');
  el.appendChild(spanPrefix);

  el.appendChild(document.createTextNode(String(count)));

  const suffixKey = count === 1
    ? 'portfolio.info.summary.countSuffixOne'
    : 'portfolio.info.summary.countSuffix';
  const spanSuffix = document.createElement('span');
  spanSuffix.setAttribute('data-i18n', suffixKey);
  spanSuffix.textContent = RZLang.t(suffixKey);
  el.appendChild(spanSuffix);

  const spanClose = document.createElement('span');
  spanClose.setAttribute('data-i18n', 'portfolio.info.summary.closeParen');
  spanClose.textContent = RZLang.t('portfolio.info.summary.closeParen');
  el.appendChild(spanClose);

  if (currentUser) {
    if (portfolioInfoSaveState === 'saved' || portfolioInfoSaveState === 'failed') {
      el.appendChild(document.createTextNode(' · '));
      const spanState = document.createElement('span');
      const stateKey = portfolioInfoSaveState === 'saved'
        ? 'portfolio.info.summary.saved'
        : 'portfolio.info.summary.saveFailed';
      spanState.setAttribute('data-i18n', stateKey);
      spanState.textContent = RZLang.t(stateKey);
      el.appendChild(spanState);
    }
  }
}

function setPortfolioInfoSaveState(state) {
  portfolioInfoSaveState = state;
  updatePortfolioInfoSummary();
}

// 输入校验错误：自动展开组合信息并聚焦第一个错误输入（保留用户输入与 aria-invalid；
// 不自动删除内容、不自动替换 ticker；尊重 prefers-reduced-motion）。
function expandPortfolioInfoForError() {
  // 阶段 2A：若「组合信息」Tab 当前隐藏，先激活它，再执行现有展开 / 滚动 / 聚焦。
  if (typeof window.activatePortfolioTab === 'function') window.activatePortfolioTab('info');
  if (portfolioInfoCollapsed) setPortfolioInfoCollapsed(false);
  const section = document.getElementById('inputSection');
  if (section && typeof section.scrollIntoView === 'function') {
    const reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    try { section.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); }
    catch (e) { section.scrollIntoView(); }
  }
  focusFirstPortfolioError();
}

function focusFirstPortfolioError() {
  const err = document.querySelector('#inputTbody tr.row-error .inp-ticker, #inputTbody tr.row-warning .inp-ticker');
  const target = err || document.querySelector('#inputTbody .inp-ticker');
  if (target && typeof target.focus === 'function') target.focus();
}
