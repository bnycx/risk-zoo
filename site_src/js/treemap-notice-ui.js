// treemap-notice-ui.js
//
// Treemap 提示与降级显示层（自 treemap-ui.js 整体迁出）：Treemap 容器
// （tmExposure / tmExposure-market / tmExposure-sector / tmExposure-single-stock）的空态、
// 不可绘制、stale holdings 与 FX 不可用提示的显示、清除与全容器广播，以及不可绘制
// 状态到现有 i18n key 的判定（undrawableTreemapNoteKey）。
// 生产调用方：renderTreemapFromState（js/treemap-ui.js，本文件之后加载）与
// portfolio.js 的 client dirty 路径（show/clearStaleHoldingsNoteInAll）。
// 11 个函数逐字迁出：函数名、参数、返回值与全局调用合同不变。
//
// 经典脚本（非 ES module）：顶层 function 声明，不使用 ESM / IIFE / window 注册。
// 无加载期执行、无模块级状态；document 与 RZLang 均为运行期依赖（typeof 守卫）。
// 只操作提示节点的 DOM class / data 属性 / hook 文本；不读写 Treemap 数据、
// 不读写 currentTreemapState、不调用任何 API、不含 Firebase / localStorage。
// i18n 契约：经 RZLang.t(key) 消费既有 key，不硬编码文案、不增删 key。

// 分类渲染失败（分组为空或行对应关系校验不通过）时的统一降级。
// 与 renderTreemapFromState 中既有的不可绘制降级文案保持一致。
function showTreemapNote(container, note) {
  container.innerHTML = '';
  container.textContent = note;
}

// 全图共享降级：对所有已挂载容器统一写入降级文案（容器缺失则跳过）。
function showTreemapNoteInAll(note) {
  ['tmExposure', 'tmExposure-market', 'tmExposure-sector', 'tmExposure-single-stock'].forEach(function (id) {
    const c = (typeof document !== 'undefined') ? document.getElementById(id) : null;
    if (c) showTreemapNote(c, note);
  });
}

// Treemap 提示节点「清除/显示」的唯一实现（FX 与 stale 共用）：主路径 querySelectorAll 按类名移除，
// 退化路径遍历 childNodes，其匹配方式由 allowClassContains 显式选择（false=className 全等，
// true=classList.contains）以保持两条调用链原语义；hookSuffix 非空时同步钩子文本（文案惰性解析、不缓存）。
function clearTreemapNoteIn(containerId, noteClass, hookSuffix, allowClassContains) {
  if (typeof document === 'undefined') return;
  const cid = (typeof containerId === 'string' && containerId) ? containerId : 'tmExposure';
  const c = document.getElementById(cid);
  if (c) {
    if (typeof c.querySelectorAll === 'function') {
      const old = c.querySelectorAll('.' + noteClass);
      for (let i = 0; i < old.length; i++) {
        if (typeof c.removeChild === 'function' && old[i] && old[i].parentNode === c) c.removeChild(old[i]);
      }
    } else if (Array.isArray(c.childNodes)) {
      const toRemove = [];
      for (let i = 0; i < c.childNodes.length; i++) {
        const n = c.childNodes[i];
        if (n && (allowClassContains ? (n.classList && n.classList.contains(noteClass)) : n.className === noteClass)) toRemove.push(n);
      }
      for (let i = 0; i < toRemove.length; i++) {
        if (typeof c.removeChild === 'function') c.removeChild(toRemove[i]);
      }
    }
  }
  if (hookSuffix) {
    const hook = document.getElementById(cid + hookSuffix);
    if (hook) hook.textContent = '';
  }
}

function showTreemapNoteIn(containerId, noteClass, noteClassName, resolveText, hookSuffix, dataAttr, allowClassContains) {
  if (typeof document === 'undefined') return;
  clearTreemapNoteIn(containerId, noteClass, hookSuffix, allowClassContains);
  const cid = (typeof containerId === 'string' && containerId) ? containerId : 'tmExposure';
  const c = document.getElementById(cid);
  if (c && typeof c.appendChild === 'function') {
    const note = document.createElement('div');
    if (note) {
      note.textContent = resolveText();
      note.className = noteClassName;
      if (dataAttr) note.setAttribute(dataAttr, 'true');
      c.appendChild(note);
    }
  }
  if (hookSuffix) {
    const hook = document.getElementById(cid + hookSuffix);
    if (hook) hook.textContent = resolveText();
  }
}

// FX 不可用提示（仅 fresh-new + FX 未就绪时出现）：图照常绘制真实 USD 数值、使用 US$，
// 并在各 Treemap 容器内追加提示。专用 -fx-note 钩子元素在生产 HTML 不存在时静默 no-op
// （C5B-2 不新增生产 fixture / debug 路径；可见横幅由 C6 真实 Snapshot 后接入目视验收）。
// 提示生命周期：clearFxUnavailableNote 清除旧提示（含追加节点与 -fx-note 钩子文本），
// showFxUnavailableNote 先清后加（幂等）。每次 renderTreemapFromState 顶部先清，
// 仅当 fxDependent 时由下方各图重新显示；FX 恢复后旧提示自动消失，不与 stale/invalid/none/empty 提示混淆。
// 薄委派：统一实现见本文件上方 clearTreemapNoteIn / showTreemapNoteIn（FX：className 全等 + -fx-note 钩子，无 data 属性）。
// i18n 文案经惰性 resolver 在调用点用 RZLang.t(key) 解析（契约：经 RZLang.t 消费 key，不硬编码中文）。
function clearFxUnavailableNote(containerId) { clearTreemapNoteIn(containerId, 'treemap-fx-unavailable-note', '-fx-note', false); }

function showFxUnavailableNote(containerId) { if (typeof document === 'undefined') return; showTreemapNoteIn(containerId, 'treemap-fx-unavailable-note', 'treemap-fx-unavailable-note', () => RZLang.t('portfolio.treemap.fxUnavailable'), '-fx-note', null, false); }

// ── stale 持仓变更持久提示（C6A-3A4A 收口：产品裁决）────────────────────────
// stale 且旧 Snapshot 可绘制时不再隐藏估值区域，改为在估值区域上方叠加持久提示。
// 提示与 POST partial / all-unvalued 诊断（showMsg 通道）相互独立、互不覆盖。
// 薄委派：统一实现见本文件上方 clearTreemapNoteIn / showTreemapNoteIn（stale：classList.contains + 无钩子 + data 属性）。
function clearStaleHoldingsNote(containerId) { clearTreemapNoteIn(containerId, 'treemap-stale-holdings-note', null, true); }

// 复用既有行内 warning 文字样式（.rv-msg 12px / .rv-msg-warn #d8b15a），与主区提示视觉一致；
// 不改变文案/触发/清除逻辑，亦不引入第三套黄色常量。
function showStaleHoldingsNote(containerId) { if (typeof document === 'undefined') return; showTreemapNoteIn(containerId, 'treemap-stale-holdings-note', 'treemap-stale-holdings-note rv-msg rv-msg-warn', () => RZLang.t('portfolio.valuation.staleHoldings'), null, 'data-stale-holdings-note', true); }

function showStaleHoldingsNoteInAll() {
  ['tmExposure', 'tmExposure-market', 'tmExposure-sector', 'tmExposure-single-stock'].forEach(function (id) {
    showStaleHoldingsNote(id);
  });
}

function clearStaleHoldingsNoteInAll() {
  ['tmExposure', 'tmExposure-market', 'tmExposure-sector', 'tmExposure-single-stock'].forEach(function (id) {
    clearStaleHoldingsNote(id);
  });
}

// 不可绘制提示判别（renderTreemapFromState 抽取）：只判定 message key，不执行 DOM 更新、
// 不调用 showStaleHoldingsNoteInAll、不修改 state、不缓存翻译；五种状态的判断顺序、优先级
// 与 key 逐字保持，RZLang.t 仍由调用方在原执行位置调用（次数与时机不变）。
function undrawableTreemapNoteKey(state) {
  if (state && state.unavailableReason === 'stale') {
    return 'portfolio.treemap.empty.staleValuation';
  } else if (state && state.stale === true) {
    return 'portfolio.treemap.empty.staleValuation';
  } else if (state && state.unavailableReason === 'invalid') {
    return 'portfolio.treemap.empty.invalidValuation';
  } else if (state && state.source !== 'none' && state.totalCount === 0) {
    // 空组合：holdings 输入为空（total_market_value_usd=0）；区别于 none / stale / invalid / all-unvalued / FX unavailable。
    return 'portfolio.treemap.empty.noHoldings';
  } else if (state && state.source !== 'none' && state.hasDrawableValue === false) {
    // 有持仓但全未估值 / partial 全未估值等：区别于 empty 的专属提示。
    return 'portfolio.treemap.empty.noMarketValue';
  }
  return 'portfolio.treemap.empty.notCalculated';
}
