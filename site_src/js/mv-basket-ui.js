// public/js/mv-basket-ui.js — 个股篮子职责（B7 自 index.html 主内联脚本提取；成员定义归属已迁 Portfolio Analysis）。
//
// 职责（严格限定，不扩展）：
//   1. 篮子成员状态：mvBasket / mvStockBasketEnabled / mvBasketToggleManuallySet。
//      mvBasket = **唯一成员名单**（组合信息 Tab 内编辑，与 ticker / shares / 代理同属组合输入配置）；
//      mvStockBasketEnabled = 「本次优化是否使用个股篮子」开关（组合优化 Tab 内，仅会话级）。
//   2. 成员规范化：canonicalizeMvStockBasket（单一入口：member→representative 映射、去重、保序、
//      过滤域 = 当前持仓 ticker 集合）/ getOptimizationBasket（仅供 /optimize：定义 ∩ 有效优化池，
//      只读消费，绝不回写定义）/ getTreemapBasketMembers（仅供第一张 Treemap：读定义本身）。
//   3. 双区渲染与摘要：renderMvBasket / updateMvBasketSummary / buildMvItem。
//   4. 交互：moveToBasket / moveFromBasket / reorderMvBasket / bindMvDropZones（_bound 防重复绑定）。
//   5. 认证默认开关：applyMvBasketDefaultByAuth / setMvBasketEnabled / syncMvBasketToggleUI
//      （手动操作后认证回调不覆盖）。
//   6. 持久化触发：persistMvBasketMembers / restoreMvBasketMembers（进入 portfolio.js 统一保存机制）。
//
// 状态：mvBasket / mvStockBasketEnabled / mvBasketToggleManuallySet（页面会话级）。
// 依赖（仅调用期）：mvRepresentativeLinks（representative-links-ui.js）、getInputData（持仓，主内联脚本）、
//       getOptimizationTickers / getEffectiveOptimizationTickers（主内联脚本，typeof 守卫）、
//       currentUser（主内联脚本登录态）、tagNameTicker / isAdditionalTicker（主内联脚本）、
//       isGuestSettings / setControlLocked / promptLoginForSettings / mvCanSave / schedulePrefsSave
//       （portfolio.js，typeof 守卫调用）、renderTreemapFromState（treemap-ui.js，typeof 守卫）。
// 约束：顶层 classic function declarations + 顶层 let；无 IIFE、无 use strict、
//       无 import/export；不显式写 window；不直接访问 localStorage / sessionStorage /
//       Firebase / 网络 / timer；不改文案、拖放事件顺序、_bound 守卫与保存触发顺序。

// 个股篮子成员名单（唯一一份；组合信息 Tab 编辑，Optimisation 与 Treemap 共用读取）。
let mvBasket = [];
// 阶段 I（补充）：「本次优化是否使用个股篮子」开关（仅当前页面会话 / 本地 UI 状态；不持久化、不新增数据库字段）。
// 语义严格限定为「本次优化是否把成员合并为一个篮子」——不控制成员定义，也不隐藏成员编辑器。
let mvStockBasketEnabled = false;
// 当前会话内是否已被用户手动操作过开关：手动后认证状态回调不得覆盖默认选择（IV.4）。
let mvBasketToggleManuallySet = false;

// ── 个股篮子成员 持久化（仅登录用户；游客不持久化任何篮子状态）──
// 仅保存规范化后的成员 ticker 数组（顺序 = UI 顺序）；不保存 DOM / 拖动状态 / source。
// mv_stock_basket 布尔开关只控制本次优化是否使用篮子，与成员数组职责分离、互不覆盖。

// 当前持仓 ticker 集合（成员定义的过滤域唯一来源）。
// getInputData() 为持仓输入表当前值（空白行返回 []）；不可用 / 空组合 → 返回空数组。
function mvBasketHoldingTickers() {
  const out = [];
  if (typeof getInputData !== 'function') return out;
  let rows = [];
  try { rows = getInputData() || []; } catch (e) { rows = []; }
  const seen = {};
  rows.forEach(function (d) {
    const u = String(d && d.ticker != null ? d.ticker : '').trim().toUpperCase();
    if (!u || seen[u]) return;
    seen[u] = 1;
    out.push(u);
  });
  return out;
}

// 候选合同（renderMvBasket 显示与 moveToBasket 准入共用的唯一计算）：
// 当前持仓 → canonicalizeMvStockBasket 同一折叠/去重/持仓过滤 → **effective ticker 集合**。
// 代表投影后的 effective 节点是篮子的唯一选择单位：C 代理 A/B → 候选只出现 C，不出现 A/B；
// 不在此引入第二套映射、不读优化结果、不调用优化器。
// 持仓尚不可用（未恢复 / 离线沙箱）时退回「本次有效优化池」——它同样以 effective ticker
// 为单位（deriveEffectiveOptimizationTickers 折叠）；仅影响候选来源，不改变成员定义的过滤域。
function mvBasketEffectivePool() {
  const effective = canonicalizeMvStockBasket(mvBasketHoldingTickers());
  if (effective.length) return effective;
  return (typeof getEffectiveOptimizationTickers === 'function')
    ? (getEffectiveOptimizationTickers() || [])
    : ((typeof getOptimizationTickers === 'function') ? (getOptimizationTickers() || []) : []);
}

// 触发一次持久化：仅登录用户合并进现有 /preferences 保存机制（防抖队列）。
// 仅添加 / 删除 / 拖动排序结束等真实改变成员数组后调用，绝不为渲染 / 初始化动作调用。
// 游客不调用（mvCanSave 为 false），不写 localStorage / preferences / 数据库；刷新后回到默认空篮子。
function persistMvBasketMembers() {
  if (typeof mvCanSave === 'function' && mvCanSave()) {
    if (typeof schedulePrefsSave === 'function') schedulePrefsSave();
  }
}

// WorkBuddy 境内入口不强制邮箱验证；判定收顶层，避免 restoreMvBasketMembers 内新增决策分支。
function canRestoreMvBasket() {
  return currentUser && (currentUser.emailVerified || isWbEntryBasket());
}
function isWbEntryBasket() {
  return typeof location !== 'undefined' && location.hostname === 'risk-zoo.app.workbuddy.host';
}

// 从已登录账号的持久化偏好恢复篮子成员：
// 取 mvLastSavedPrefs.mv_stock_basket_members（server 返回，可能为 null）。
// null / 字段缺失 → 保持旧版默认（空数组，由 mv_stock_basket 布尔开关控制开/关），不覆盖。
// 空数组 → 恢复为空（不按默认成员填充）。非空数组 → 按保存顺序重建 mvBasket；
// 恢复经 canonicalizeMvStockBasket（映射 / 去重 / 仅保留有效优化池成员）进入真实渲染链路。
// 成员数组不得反向修改 mv_stock_basket 布尔开关，也不得修改 holdings / shares /
// optimization_targets / Proxy。仅在 Firebase 登录确认且 preferences 与 holdings 均就绪后调用。
function restoreMvBasketMembers() {
  // 仅登录用户；游客不恢复。WorkBuddy 境内入口不强制邮箱验证，未验证用户同样恢复。
  if (!canRestoreMvBasket()) return;
  const src = (typeof mvLastSavedPrefs !== 'undefined' && mvLastSavedPrefs)
    ? mvLastSavedPrefs.mv_stock_basket_members : null;
  if (!Array.isArray(src)) {
    // null / 缺失 / 非数组 → 保持旧版默认（mvBasket 已为空，由开关控制）
    if (typeof renderMvBasket === 'function') renderMvBasket();
    return;
  }
  // 归一化 + 去重 + 保序（与 store 端契约一致：仅保留合法字符串 ticker）
  const seen = {};
  const ordered = [];
  src.forEach(function (t) {
    const u = String(t == null ? '' : t).trim().toUpperCase();
    if (!u || seen[u]) return;
    if (!/^[A-Za-z0-9.\-]+$/.test(u) || u.length > 20) return;
    seen[u] = 1;
    ordered.push(u);
  });
  mvBasket = ordered; // 经 renderMvBasket → canonicalizeMvStockBasket 进入真实渲染链路
  // 恢复即按「当前持仓」收敛定义：已不在持仓中的 ticker 从成员定义移除（不按优化池裁剪）。
  if (typeof canonicalizeMvStockBasket === 'function') { mvBasket = canonicalizeMvStockBasket(mvBasket); }
  // 恢复顺序：override 先于成员加载；此处按恢复出的最终成员清掉历史残留独立值。
  if (typeof dropOverridesForBasketMembers === 'function') dropOverridesForBasketMembers(mvBasket);
  if (typeof renderMvBasket === 'function') renderMvBasket();
}

// ── 个股篮子（V） ──
// 两个**只读消费口**，方向单一（定义 → 消费者），无第二份名单、无双向同步：
//   getTreemapBasketMembers：消费「定义本身」（当前持仓过滤 + representative 折叠），供第一张 Treemap；
//   getOptimizationBasket  ：消费「定义 ∩ 本次有效优化池」，供 /optimize 请求体。
// 两者都不回写 mvBasket / preferences。
function getTreemapBasketMembers() { return canonicalizeMvStockBasket(mvBasket); }

function getOptimizationBasket() {
  const defined = canonicalizeMvStockBasket(mvBasket);
  const pool = (typeof getEffectiveOptimizationTickers === 'function')
    ? getEffectiveOptimizationTickers()
    : ((typeof getOptimizationTickers === 'function') ? getOptimizationTickers() : []);
  const poolSet = {};
  (pool || []).forEach(function (t) { poolSet[String(t).toUpperCase()] = 1; });
  // 交集仅在本次请求的消费点成立：暂时不在有效优化池中的成员仍保留在定义里。
  return defined.filter(function (t) { return poolSet[String(t).toUpperCase()] === 1; });
}

// K1D：个股篮子成员规范化（单一入口；禁止在不同函数复制多套清理规则）。
// K4B：先按 representative_links 映射（QQQI→QQQ）、去重并保持稳定顺序（首次出现序）。
// 本轮（职责迁移）：过滤域由「有效优化池」改为**当前持仓 ticker 集合**——
//   - 已不在持仓中的 ticker 从成员定义移除；
//   - 仍在持仓、但暂时不在有效优化池中的 ticker 保留（优化侧自行取交集，不回写）。
// 持仓集合为空（尚未恢复 / 用户清空表单）时不裁剪，避免把已保存的定义一次清空。
// 不修改 optimization_tickers / holdings；不自动新增成员。
// 注：/preferences 的 mv_stock_basket 按服务端既有契约发送「开关布尔」
// （见 portfolio.js collectPreferencesFromUI），本函数负责成员数组形态。
function canonicalizeMvStockBasket(list) {
  const links = (mvRepresentativeLinks && typeof mvRepresentativeLinks === 'object') ? mvRepresentativeLinks : {};
  const seen = {};
  const next = [];
  (Array.isArray(list) ? list : []).forEach(function (t) {
    const u = String(t == null ? '' : t).trim().toUpperCase();
    if (!u) return;              // 删除空字符串
    const rep = (links[u] && String(links[u]).toUpperCase() !== u)
      ? String(links[u]).trim().toUpperCase() : u;
    if (!rep) return;
    if (seen[rep]) return;       // 去重
    seen[rep] = 1;
    next.push(rep);              // 稳定顺序
  });
  const held = mvBasketHoldingTickers();
  if (!held.length) return next; // 持仓未知 → 不裁剪（非「成员全部失效」）
  const heldSet = {};
  held.forEach(function (t) { heldSet[t] = 1; });
  // member 仍必须源于有效持仓；representative 可以是已验证的组合外证券。
  // 折叠产生的代表即使不在持仓也必须保留，否则组合外代理会让已入篮成员静默消失，
  // 且保存 / reload 前后篮子定义不一致。
  Object.keys(links).forEach(function (k) {
    const ku = String(k).trim().toUpperCase();
    const vu = String(links[k] == null ? '' : links[k]).trim().toUpperCase();
    if (heldSet[ku] && ku !== vu && vu) heldSet[vu] = 1;
  });
  return next.filter(function (t) { return heldSet[t] === 1; });
}

// 组合信息 Tab 成员块的游客标记（与「本次优化标的 / 个股篮子开关」复用同一 .is-guest 机制）。
// 由 renderMvBasket 统一调用：登录恢复、登出、成员变更都会经过它，不设第二处同步点。
function paintBasketMembersGuestFlag() {
  const el = document.getElementById('basketMembersBlock');
  if (!el) return;
  const guest = (typeof isGuestSettings === 'function') ? isGuestSettings() : false;
  if (guest) el.classList.add('is-guest');
  else el.classList.remove('is-guest');
}

// 成员定义变更后重绘第一张 Treemap（纯读状态重绘，不请求 /optimize、不触发估值）。
function refreshTreemapForBasket() {
  if (typeof renderTreemapFromState !== 'function') return;
  try { renderTreemapFromState(); } catch (e) {}
}

// 以偏好/列表设置篮子（映射 + 去重 + 持仓过滤）；会话级，不持久化（V.15）。
function setMvBasket(list) {
  mvBasket = canonicalizeMvStockBasket(list);
  renderMvBasket();
}

// 阶段 I（补充）：按认证状态设置默认开关——仅当用户尚未手动操作过开关时生效。
// 游客默认关闭；登录用户默认打开；无论哪种，首次初始化篮子成员都为空（不自动填充）。
function applyMvBasketDefaultByAuth() {
  if (mvBasketToggleManuallySet) return;
  mvStockBasketEnabled = !!(typeof currentUser !== 'undefined' && currentUser);
  renderMvBasket();
  syncMvBasketToggleUI();
}

// 用户手动切换开关（IV：手动后认证状态回调不得覆盖其选择）。
function setMvBasketEnabled(on) {
  if (typeof isGuestSettings === 'function' && isGuestSettings()) return; // 游客不可切换篮子开关
  mvStockBasketEnabled = !!on;
  mvBasketToggleManuallySet = true;
  renderMvBasket();
  syncMvBasketToggleUI();
}

// 同步开关 UI 勾选态（不触发 onchange，避免递归）。
function syncMvBasketToggleUI() {
  const cb = document.getElementById('mvBasketEnabled');
  if (cb) cb.checked = !!mvStockBasketEnabled;
}

// 渲染两个区域：可加入篮子的证券（当前持仓内未入篮）与当前篮子成员。
// 成员定义的过滤域是**当前持仓**（不是本次有效优化池）：暂时被排除出优化池的持仓仍可留在篮子里。
// 成员编辑器不再受「本次优化使用个股篮子」开关控制——开关只决定优化是否消费该名单。
function renderMvBasket() {
  const stand = document.getElementById('mvStandaloneList');
  const bask = document.getElementById('mvBasketList');
  const baskZone = document.getElementById('mvBasketZone');
  const msg = document.getElementById('mvBasketMsg');
  const enabled = (typeof mvStockBasketEnabled !== 'undefined') ? !!mvStockBasketEnabled : false;
  if (baskZone) baskZone.style.display = '';
  const basket = canonicalizeMvStockBasket(mvBasket); // 成员定义（映射 + 去重 + 持仓过滤）
  const basketSet = {};
  basket.forEach(function (t) { basketSet[t] = 1; });
  // 左侧候选 = effective ticker 集合（与准入共用 mvBasketEffectivePool）− 已入篮成员。
  const candidates = mvBasketEffectivePool().filter(function (t) { return !basketSet[t]; });
  if (stand) {
    stand.innerHTML = '';
    candidates.forEach(function (t) {
      if (basketSet[t]) return; // 已在篮
      stand.appendChild(buildMvItem(t, false, true));
    });
    if (!stand.children.length) {
      const e = document.createElement('span'); e.className = 'mv-zone-empty'; e.textContent = RZLang.t('optimization.basket.allTargetsInBasket');
      stand.appendChild(e);
    }
  }
  if (bask) {
    bask.innerHTML = '';
    basket.forEach(function (t) { bask.appendChild(buildMvItem(t, true, true)); });
    if (!bask.children.length) {
      const e = document.createElement('span'); e.className = 'mv-zone-empty'; e.textContent = RZLang.t('optimization.basket.emptyBasket');
      bask.appendChild(e);
    }
  }
  // 提示文案（组合优化 Tab）：开关关闭 / 打开且无成员 / 打开且有成员（III.1–III.3）。
  if (msg) {
    if (!enabled) {
      msg.textContent = RZLang.t('optimization.basket.disabledScopeNote');
      msg.className = 'mv-basket-msg mv-basket-msg-off';
    } else if (!basket.length) {
      msg.textContent = RZLang.t('optimization.basket.emptyBasketHint');
      msg.className = 'mv-basket-msg mv-basket-msg-hint';
    } else {
      msg.textContent = RZLang.t('optimization.basket.selectedPrefix')
        + basket.length
        + RZLang.t(basket.length === 1
          ? 'optimization.basket.memberCountSuffixOne'
          : 'optimization.basket.memberCountSuffix')
        + RZLang.t('optimization.basket.selectedClassicalMvOnlySuffix');
      msg.className = 'mv-basket-msg mv-basket-msg-on';
    }
  }
  if (typeof paintBasketMembersGuestFlag === 'function') paintBasketMembersGuestFlag();
  updateMvBasketSummary();
  if (typeof refreshTreemapForBasket === 'function') refreshTreemapForBasket();
}

// L2：个股篮子 disclosure 摘要（成员定义计数：映射 + 去重 + 去失效；不改成员）。
// L2.12：摘要与「仅影响经典 MV」同行合并（删除原独立副标题行，不重复、不留空白）。
// 本轮：组合优化 Tab 的摘要保留「仅影响经典 MV」语境；组合信息 Tab 的同源摘要只报成员数。
function updateMvBasketSummary() {
  const basket = canonicalizeMvStockBasket(mvBasket);
  const sum = document.getElementById('mvBasketSummary');
  if (sum) {
    sum.textContent = RZLang.t('optimization.basket.summaryOpen')
      + basket.length
      + RZLang.t(basket.length === 1
        ? 'optimization.basket.memberCountSuffixOne'
        : 'optimization.basket.memberCountSuffix')
      + RZLang.t('optimization.basket.classicalMvOnlySuffix')
      + RZLang.t('optimization.basket.summaryClose');
  }
  const membersSum = document.getElementById('basketMembersSummary');
  if (membersSum) {
    membersSum.textContent = RZLang.t('optimization.basket.summaryOpen')
      + basket.length
      + RZLang.t(basket.length === 1
        ? 'optimization.basket.memberCountSuffixOne'
        : 'optimization.basket.memberCountSuffix')
      + RZLang.t('optimization.basket.summaryClose');
  }
}

function buildMvItem(ticker, inBasket, enabled) {
  const display = tagNameTicker(ticker);
  const guest = (typeof isGuestSettings === 'function') ? isGuestSettings() : false;
  if (inBasket) {
    // 右侧成员：ticker ×（点击 × 移出篮子；拖动也可移出）
    const item = document.createElement('span');
    item.className = 'mv-item mv-item-in';
    item.setAttribute('role', 'listitem');
    item.dataset.ticker = ticker;
    item.setAttribute('draggable', guest ? 'false' : 'true');
    const label = document.createElement('span');
    label.className = 'mv-item-label';
    label.textContent = display;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mv-item-x';
    btn.setAttribute('aria-label', RZLang.t('optimization.basket.removeItemAriaPrefix') + ticker);
    btn.title = guest ? RZLang.t('optimization.access.signInToEdit') : (RZLang.t('optimization.basket.removeItemAriaPrefix') + ticker);
    btn.textContent = '×';
    btn.onclick = function () { moveFromBasket(ticker); };
    if (typeof setControlLocked === 'function') setControlLocked(btn, guest); // 游客：aria-disabled + 点击弹登录
    item.appendChild(label);
    item.appendChild(btn);
    item.addEventListener('dragstart', function (e) {
      if (e.dataTransfer) { e.dataTransfer.setData('text/plain', ticker); e.dataTransfer.effectAllowed = 'move'; }
    });
    // 篮内拖动排序落点：拖到某成员上 → 将拖拽源重排到该成员之前（src 在篮中）；
    // src 不在篮中（从独立区拖来）→ reorderMvBasket 退化为加入。stopPropagation 避免容器 dropzone 重复处理。
    item.addEventListener('dragover', function (e) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; });
    item.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation();
      const t = e.dataTransfer && e.dataTransfer.getData('text/plain');
      if (!t) return;
      if (typeof isGuestSettings === 'function' && isGuestSettings()) { if (typeof promptLoginForSettings === 'function') promptLoginForSettings(); return; }
      reorderMvBasket(t, ticker);
    });
    return item;
  }
  // 左侧可选：整枚 Tag 即按钮，点击 / Enter / Space 均可加入篮子（无「加入篮子」常驻文字）。
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mv-item mv-item-add';
  btn.dataset.ticker = ticker;
  btn.setAttribute('draggable', (enabled && !guest) ? 'true' : 'false');
  btn.setAttribute('aria-label', RZLang.t('optimization.basket.addItemAriaPrefix') + ticker + RZLang.t('optimization.basket.addItemAriaSuffix'));
  const plus = document.createElement('span');
  plus.className = 'mv-item-plus';
  plus.setAttribute('aria-hidden', 'true');
  plus.textContent = '+';
  const label = document.createElement('span');
  label.className = 'mv-item-label';
  label.textContent = display;
  btn.appendChild(plus);
  btn.appendChild(label);
  btn.onclick = function () { moveToBasket(ticker); };
  if (typeof setControlLocked === 'function') setControlLocked(btn, guest); // 游客：aria-disabled + 点击弹登录
  // 非游客且篮子关闭时按原逻辑禁用；游客走「锁定 + 登录提示」而非原生 disabled（disabled 不派发 click，无法弹提示）
  if (!guest && !enabled) { btn.disabled = true; btn.classList.add('mv-item-disabled'); }
  btn.addEventListener('dragstart', function (e) {
    if (e.dataTransfer) { e.dataTransfer.setData('text/plain', ticker); e.dataTransfer.effectAllowed = 'move'; }
  });
  return btn;
}

// 加入篮子：只改变类别，不离开 holdings / optimization_tickers（V.10）。
// 准入合同与 renderMvBasket 显示完全一致（同一 mvBasketEffectivePool）：
//   - 输入先经 canonicalizeMvStockBasket 折叠为 effective ticker（输入 A、effective 为 C → 按 C 判定并入篮 C）；
//   - 只接受当前 effective 候选集合内的目标，不存在可点击但静默无效的原始 ticker 假候选；
//   - 目标已在篮 → 幂等返回，不产生重复。
function moveToBasket(norm) {
  if (typeof isGuestSettings === 'function' && isGuestSettings()) return; // 游客不可编辑篮子成员
  const u = (norm || '').toUpperCase();
  const folded = canonicalizeMvStockBasket([u]);
  const target = folded.length ? folded[0] : u;
  if (mvBasketEffectivePool().indexOf(target) < 0) return; // 不在候选合同集合 → 拒绝
  if (mvBasket.indexOf(target) >= 0) return;               // 幂等：已在篮
  mvBasket.push(target);                                   // 存 effective ticker，而非被代理前的原始 ticker
  // 加入即真实删除该 ticker 的独立 override（内存 + UI），不隐藏、不保留历史值。
  if (typeof dropOverridesForBasketMembers === 'function') dropOverridesForBasketMembers([target]);
  renderMvBasket();
  if (typeof persistMvBasketMembers === 'function') persistMvBasketMembers(); // 登录用户明确保存意图
}

// 移出篮子（V.7）：避免与「排除优化」混淆。
function moveFromBasket(norm) {
  if (typeof isGuestSettings === 'function' && isGuestSettings()) return; // 游客不可编辑篮子成员
  const u = (norm || '').toUpperCase();
  mvBasket = mvBasket.filter(function (t) { return t !== u; });
  // 旧 override 不因移出而复活：清掉内存中该 ticker 的任意变体，输入回到空/系统默认。
  if (typeof dropOverridesForTicker === 'function') dropOverridesForTicker(u);
  renderMvBasket();
  if (typeof persistMvBasketMembers === 'function') persistMvBasketMembers(); // 登录用户明确保存意图
}

// 篮内拖动排序：把 src 移到 target 之前（src 已在篮中）；src 不在篮中则视为从独立区加入。
// 仅登录用户触发；游客拖动已在 buildMvItem 中禁用，此处再兜一道门禁。
function reorderMvBasket(src, target) {
  if (typeof isGuestSettings === 'function' && isGuestSettings()) return;
  const u = String(src == null ? '' : src).toUpperCase();
  const tu = String(target == null ? '' : target).toUpperCase();
  if (!u || u === tu) return;
  if (mvBasket.indexOf(u) < 0) { moveToBasket(u); return; } // 跨区加入
  mvBasket = mvBasket.filter(function (t) { return t !== u; });
  const idx = mvBasket.indexOf(tu);
  if (idx < 0) mvBasket.push(u); else mvBasket.splice(idx, 0, u);
  renderMvBasket();
  if (typeof persistMvBasketMembers === 'function') persistMvBasketMembers(); // 排序结束即保存
}

// 区域拖放目标：拖入 → 加入篮子；拖出 → 移出篮子（V.5/V.8）。
// 仅绑定一次（initTable 可能在重绘时多次调用）。
function bindMvDropZones() {
  if (bindMvDropZones._bound) return;
  bindMvDropZones._bound = true;
  const stand = document.getElementById('mvStandaloneList');
  const bask = document.getElementById('mvBasketList');
  if (stand) {
    stand.addEventListener('dragover', function (e) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; });
    stand.addEventListener('drop', function (e) {
      e.preventDefault();
      const t = e.dataTransfer && e.dataTransfer.getData('text/plain');
      if (t) moveFromBasket(t.toUpperCase());
    });
  }
  if (bask) {
    bask.addEventListener('dragover', function (e) { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; });
    bask.addEventListener('drop', function (e) {
      e.preventDefault();
      const t = e.dataTransfer && e.dataTransfer.getData('text/plain');
      if (t) moveToBasket(t.toUpperCase());
    });
  }
}
