// public/js/portfolio-tabs.js
//
// Portfolio 五 Tab 轻量控制器（阶段 2A）。
//
// 职责（最小）：
//   - 初始化并校验 Tab DOM；
//   - 当前页面会话内保存 active tab：用户激活即写入 rzActivePortfolioTab（sessionStorage，
//     读取不删），普通浏览器刷新据此恢复；语言切换另有一次性交接
//     rzActiveTabAfterLanguageReload（见下条）；
//   - 切换 aria-selected 与各 panel 的 hidden；
//   - 暴露最小公共入口 activatePortfolioTab / getActivePortfolioTab，
//     供输入校验错误路径（portfolio-info-ui.js）激活 Tab 1；
//   - Tab 3（组合优化）从隐藏变显示时，按需重绘已有 frontier（不重新请求 /optimize）；
//   - Tab 2（组合分析）从隐藏变显示时，在布局稳定的下一帧按真实容器尺寸重绘 Treemap。
//
// 不重新请求 Optimization / NAV，不重新初始化 Auth，不重新绑定业务事件，
// 不清除 Optimization 临时状态，不引入新的全局状态框架。
//
// ── sessionStorage 的唯一用途（严格限定，不得扩散）──────────────────────────
// 语言切换必然整页刷新（i18n-core.js selectLanguage → reloadPage），刷新会销毁本闭包中的
// activeTab。为满足「切换语言后仍停留在原 Tab」，用 key rzActiveTabAfterLanguageReload 做
// 一次性的跨导航交接，限定为：
//   - 仅语言 reload：只在 RZLang 的 before-reload 钩子内写入（真正调用 location.reload() 前）；
//   - 一次性：initPortfolioTabs 读取后立即删除，普通首次加载与之后的普通刷新一律回默认 Tab；
//   - 只存 Tab ID，不存任何业务结果（Optimization / Risk Analysis 的临时结果不保存、不恢复）；
//   - 只写 sessionStorage：不写 localStorage / Preferences / 后端 / URL hash / query；
//   - 仅同浏览器标签页内有效，关闭标签页即消失，不跨会话。
// 本文件是该 key 的唯一读写方；不使用 localStorage，不新增第二处页面态持久化。
//
// ── sessionStorage 的第二处用途（普通刷新持久 key）────────────────────────────
// rzActivePortfolioTab：用户每次成功激活 Tab（点击 / 键盘 / 业务程序化，含默认 analysis）
// 即写入当前 Tab ID；init 恢复时读取但不删除，因此同一标签页内的多次普通刷新持续恢复。
// 与一次性语言 key 的区别：① 生命周期贯穿标签页（非一次性）；② 由 activatePortfolioTab
// 而非 before-reload 钩子写入；③ 读取不删。两者共存：恢复优先级语言一次性 > 普通持久 > 默认。
// 同样只写 sessionStorage、只存 Tab ID、不写 localStorage / Preferences / 后端 / hash。
//
// 默认 Tab 2（组合分析）。HTML 初始状态已直接表达该默认（tab-analysis aria-selected=true，
// 其余 panel hidden）；本脚本在 DOM 就绪后再显式同步一次，保证状态一致。

(function () {
  'use strict';

  var TAB_IDS = ['info', 'analysis', 'risk', 'optimization', 'details'];
  var DEFAULT_TAB = 'analysis';
  var activeTab = DEFAULT_TAB;
  // 语言切换刷新后的一次性交接 key（读取即删，见文件头用途限定）。
  var RELOAD_TAB_KEY = 'rzActiveTabAfterLanguageReload';
  // 普通浏览器刷新持久 key：当前标签页会话内长期存在，读取不删（本文件唯一读写方）。
  var PERSISTENT_TAB_KEY = 'rzActivePortfolioTab';

  function getTabButton(id) {
    return document.getElementById('tab-' + id);
  }
  function getPanel(id) {
    return document.getElementById('panel-' + id);
  }

  // 内部：仅应用 DOM 状态（aria-selected / tabindex / panel hidden / frontier 重绘），
  // 不写任何 storage。init 恢复与用户激活共用，保证「恢复过程不会再次写 storage」。
  function applyPortfolioTab(id) {
    if (TAB_IDS.indexOf(id) < 0) return activeTab;
    if (!getTabButton(id) || !getPanel(id)) return activeTab;
    var prevTab = activeTab;
    activeTab = id;
    for (var i = 0; i < TAB_IDS.length; i++) {
      var tid = TAB_IDS[i];
      var btn = getTabButton(tid);
      var panel = getPanel(tid);
      var isActive = (tid === id);
      if (btn) {
        btn.setAttribute('aria-selected', String(isActive));
        btn.tabIndex = isActive ? 0 : -1;
      }
      if (panel) {
        if (isActive) panel.removeAttribute('hidden');
        else panel.setAttribute('hidden', '');
      }
    }
    if (id === 'optimization') redrawFrontierIfNeeded();
    // 仅在「从别的 Tab 切回组合分析」时重绘；init 默认 Tab 不触发，避免干扰首绘链路。
    if (id === 'analysis' && prevTab !== 'analysis') redrawTreemapAfterLayout();
    return activeTab;
  }

  // 最小公共入口：供点击 / 键盘 / 业务程序化激活（含默认 analysis）。
  // 成功激活后把当前 Tab ID 持久化到 rzActivePortfolioTab（普通刷新恢复用）；
  // 未成功（非法 ID / DOM 缺失）则不写。
  function activatePortfolioTab(id) {
    var applied = applyPortfolioTab(id);
    if (applied === id) persistActiveTab(applied);
    return applied;
  }

  function getActivePortfolioTab() {
    return activeTab;
  }

  // ── 普通刷新持久 key（写入侧）─────────────────────────────────────────────
  // 由 activatePortfolioTab 在成功激活后调用：只记 Tab ID，不触碰业务状态。
  // 白名单外的值不落盘；存储不可用（隐私模式 / 配额 / 抛异常）时静默放弃，绝不阻断激活。
  function persistActiveTab(id) {
    if (TAB_IDS.indexOf(id) < 0) return;
    try {
      var store = window.sessionStorage;
      if (!store) return;
      store.setItem(PERSISTENT_TAB_KEY, id);
    } catch (e) { /* 存储不可用：放弃持久化，不影响激活 */ }
  }

  // ── 普通刷新持久 key（读取侧）─────────────────────────────────────────────
  // 长期存在：读取不删，因此跨多次普通刷新持续生效；仅同标签页有效，关闭即清。
  // 返回值只在「属于 TAB_IDS 且目标按钮与面板都存在」时有效，否则返回 null，
  // 由调用方回退到一次性语言 key 或 DEFAULT_TAB。
  function readPersistentTab() {
    var saved = null;
    try {
      var store = window.sessionStorage;
      if (store) saved = store.getItem(PERSISTENT_TAB_KEY);
    } catch (e) { saved = null; }
    if (!saved || TAB_IDS.indexOf(saved) < 0) return null;
    if (!getTabButton(saved) || !getPanel(saved)) return null;
    return saved;
  }

  // ── 语言刷新的一次性 Tab 交接（写入侧）────────────────────────────────────
  // 由 RZLang 的 before-reload 钩子调用：只记当前 Tab ID，不触碰任何业务状态。
  // 白名单外的值不落盘；存储不可用（隐私模式 / 配额 / 抛异常）时静默放弃，
  // 绝不阻断语言切换本身。
  function persistActiveTabForReload() {
    if (TAB_IDS.indexOf(activeTab) < 0) return;
    try {
      var store = window.sessionStorage;
      if (!store) return;
      store.setItem(RELOAD_TAB_KEY, activeTab);
    } catch (e) { /* 存储不可用：放弃交接，刷新照常发生 */ }
  }

  // ── 语言刷新的一次性 Tab 交接（读取侧）────────────────────────────────────
  // 一次性语义：读到即删（无论值是否合法），因此后续普通刷新 / 重新初始化不再恢复。
  // 返回值只在「属于 TAB_IDS 且目标按钮与面板都存在」时有效，否则返回 null，
  // 由调用方回退到 DEFAULT_TAB（不建立额外回退状态机）。
  function takeRestoredTab() {
    var saved = null;
    try {
      var store = window.sessionStorage;
      if (store) {
        saved = store.getItem(RELOAD_TAB_KEY);
        store.removeItem(RELOAD_TAB_KEY);
      }
    } catch (e) { saved = null; }
    if (!saved || TAB_IDS.indexOf(saved) < 0) return null;
    if (!getTabButton(saved) || !getPanel(saved)) return null;
    return saved;
  }

  // Tab 3 激活时按需重绘已有 frontier（复用现有公开重绘函数，不重新请求）。
  function redrawFrontierIfNeeded() {
    if (typeof window.renderFrontierChart === 'function' &&
        window.__frontierData && window.__frontierApi) {
      try {
        window.renderFrontierChart(window.__frontierData, window.__frontierApi);
      } catch (e) {
        /* 重绘失败不影响 Tab 切换；业务数据已保留 */
      }
    }
  }

  // Tab 2（组合分析）可见后按真实尺寸重绘 Treemap。
  // 根因：panel 处于 hidden（display:none）时 #tmExposure 的 clientWidth 为 0，而
  // renderTreemap 测量宽度时对 0 会回退到内置兜底宽度，于是优化流程在 Optimization
  // Tab 内触发的重绘（renderLocalPortfolioPreview 复绘正式快照）会把 viewBox 写成兜底宽度；
  // 容器真实宽度更大，SVG 按 preserveAspectRatio 等比拉伸，字号与占比胶囊整体放大。
  // 该错误 viewBox 之后不会再被任何路径纠正（Treemap 只在数据变更时重绘），故只有刷新能恢复。
  // 修复：切回组合分析后，在布局稳定的下一帧（rAF，早于下一次 paint）按当前真实宽度重绘一次。
  // 只重绘既有状态、不取数、不重建任何业务状态；依赖缺失（测试沙箱 / 裁剪加载）时静默跳过。
  function redrawTreemapAfterLayout() {
    if (typeof window.renderTreemapFromState !== 'function') return;
    var raf = (typeof window.requestAnimationFrame === 'function')
      ? window.requestAnimationFrame
      : function (fn) { return setTimeout(fn, 0); };
    raf(function () {
      try {
        window.renderTreemapFromState();
      } catch (e) {
        /* 重绘失败不影响 Tab 切换；业务数据已保留 */
      }
    });
  }

  function initPortfolioTabs() {
    // 校验 DOM：五个 tab 按钮与五个 panel 必须成对存在。
    var ok = true;
    for (var i = 0; i < TAB_IDS.length; i++) {
      if (!getTabButton(TAB_IDS[i]) || !getPanel(TAB_IDS[i])) { ok = false; break; }
    }
    if (!ok) { takeRestoredTab(); return; } // 结构缺失时静默不接管；顺手丢弃一次性标记，避免泄漏到后续加载

    for (var j = 0; j < TAB_IDS.length; j++) {
      (function (tid) {
        var btn = getTabButton(tid);
        // 点击 / 原生 button 的 Enter / Space 均触发 click → 此处统一处理。
        btn.addEventListener('click', function () { activatePortfolioTab(tid); });
        // 显式键盘处理（Enter / Space），保证测试与无障碍一致；Space 阻止页面滚动。
        btn.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
            e.preventDefault();
            activatePortfolioTab(tid);
          }
        });
      })(TAB_IDS[j]);
    }

    // 默认 Tab 2（组合分析）：HTML 初始状态已表达，此处再次对齐，防御动态增删。
    // 语言切换刷新后若存在一次性交接标记，则恢复原 Tab（同一入口，不复制 DOM 更新逻辑）；
    // 标记缺失 / 非法 / DOM 缺失 / 已被消费时一律回退默认。
    // 恢复优先级：语言一次性（读取即删）→ 普通持久（读取不删）→ 默认。
    // 仅用 applyPortfolioTab，避免 init 把 fallback 默认值写回持久 key。
    applyPortfolioTab(takeRestoredTab() || readPersistentTab() || DEFAULT_TAB);
  }

  // 注册「刷新前保存当前 Tab」钩子：语言切换是唯一会整页刷新的路径。
  // 逐级能力守卫以兼容测试沙箱（无 RZLang / RZLang 只有部分方法）；不做 polyfill。
  if (window.RZLang && typeof window.RZLang.setBeforeReloadHandler === 'function') {
    window.RZLang.setBeforeReloadHandler(persistActiveTabForReload);
  }

  // 暴露公共入口（最小，仅两个）。
  window.activatePortfolioTab = activatePortfolioTab;
  window.getActivePortfolioTab = getActivePortfolioTab;

  // tab 脚本已置于五个 tab/panel 之后：DOM 就绪则同步初始化，首屏即拿到恢复态，
  // 不等 DOMContentLoaded（后者要等 d3 / firebase CDN）。其余场景保留原回退。
  var domReady = true;
  for (var k = 0; k < TAB_IDS.length; k++) {
    if (!getTabButton(TAB_IDS[k]) || !getPanel(TAB_IDS[k])) { domReady = false; break; }
  }
  if (domReady) {
    initPortfolioTabs();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPortfolioTabs);
  } else {
    initPortfolioTabs();
  }
})();
