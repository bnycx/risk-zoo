// public/js/holdings-detail-ui.js — 详细持仓表 UI（B9-2 自 index.html 主内联脚本物理迁移）。
//
// 职责（仅详细持仓状态、成员行构造、分组渲染与折叠）：
//   - 状态：mvHoldingsCollapsedGroups / mvLastDetailArgs；
//   - appendHoldingsMemberRow（B9-1 提升的顶层成员行构造 helper）；
//   - renderDetailTable / toggleHoldingsGroup（B9-1 已审查函数体，逐字迁移）。
//
// classic 全局脚本：与主内联脚本同一全局词法环境。buildHoldingsGroups 继续来自
// treemap-ui.js，fmtNum / tickerDisplayLabel 继续来自 ui-format.js，二者均先于本
// 文件加载，调用发生在页面运行阶段。不引入模块机制或严格模式，无网络 / Firebase
// / storage / 保存副作用，加载期不写入 DOM。

// 阶段 G：详细持仓分组 breakdown 的展开/收起状态（仅前端 UI，不写入数据库、不构成新持久化字段）。
// 默认全部展开（最自然：始终展示全部真实证券）；点击组标题切换。
let mvHoldingsCollapsedGroups = (typeof Set !== 'undefined') ? new Set() : null;
// renderDetailTable 最近一次入参快照，供展开/收起后仅重渲染明细表使用（不触发 Treemap/重算）。
let mvLastDetailArgs = null;

// ═════════════════════════════════════
// 5. 详细持仓表
// ═════════════════════════════════════
// 5. 详细持仓表（阶段 G：支持按 representative_links 分组 + 组内 breakdown 展开/收起）
// 分组依据仅取手动 representative_links（由 deriveRepGroupMap 解析）；空映射 → 逐项展示。
// 真实证券永远逐项出现；组总市值 = 组内成员真实市值之和；全部组之和 = Total NAV。
// 展开/收起只改前端 UI 状态（mvHoldingsCollapsedGroups），不写库、不重算、不改动任何数据。

// 统一构造一行「真实证券」明细（B9-1：自 renderDetailTable 内嵌函数提升为顶层 helper）。
// cumRef: {v} 累计占比引用（跨全表真实证券递增）。仅负责单个成员行 DOM 构造与插入；
// 不涉及分组 / 折叠状态 / mvLastDetailArgs，不改变调用顺序、参数值与 DOM 插入顺序。
function appendHoldingsMemberRow(tbody, d, cumRef, isGrouped) {
  cumRef.v += (d.weight || 0);
  const tr = document.createElement('tr');
  tr.className = isGrouped ? 'member-row' : '';
  // 用 DOM API 构造单元格，避免 innerHTML 注入风险（ticker 来自后端）
  const tdTicker = document.createElement('td');
  const strong = document.createElement('strong');
  // K4A：详细持仓主行只显示 normalized ticker（证券名称仅在「查看身份」详情中保留）。
  strong.textContent = tickerDisplayLabel(d.ticker);
  tdTicker.appendChild(strong);
  tr.appendChild(tdTicker);

  const tdShares = document.createElement('td');
  tdShares.className = 'num';
  tdShares.textContent = (typeof d.shares === 'number') ? fmtNum(d.shares) : '—';
  tr.appendChild(tdShares);

  const tdPrice = document.createElement('td');
  tdPrice.className = 'num';
  tdPrice.textContent = (d.price != null && d.currency) ? (fmtPrice(d.price) + ' ' + d.currency)
    : (d.price != null ? fmtPrice(d.price) : '—');
  tr.appendChild(tdPrice);

  const tdFx = document.createElement('td');
  tdFx.className = 'num';
  tdFx.textContent = (d.fxToUsd != null) ? d.fxToUsd.toFixed(4) : '—';
  tr.appendChild(tdFx);

  const tdValue = document.createElement('td');
  tdValue.className = 'num';
  tdValue.textContent = (d.unitLabel === '股' ? fmtNum(d.value) + ' ' + RZLang.t('portfolio.unit.shares') : d.unitLabel + fmtNum(d.value));
  tr.appendChild(tdValue);

  const tdWeight = document.createElement('td');
  tdWeight.className = 'num';
  tdWeight.textContent = ((d.weight || 0) * 100).toFixed(1) + '%';
  tr.appendChild(tdWeight);

  const tdCum = document.createElement('td');
  tdCum.className = 'num';
  tdCum.style.color = '#9a978f';
  tdCum.textContent = (cumRef.v * 100).toFixed(1) + '%';
  tr.appendChild(tdCum);
  tbody.appendChild(tr);
}

function renderDetailTable(data, total, groupMap) {
  const tbody = document.getElementById('detailTbody');
  if (!tbody) return;
  tbody.innerHTML = '';
  // 记录最近一次入参，供展开/收起后仅重渲染明细表（不触发 Treemap / 不重算）。
  mvLastDetailArgs = { data: data, total: total, groupMap: groupMap };

  const repMap = (groupMap && typeof groupMap === 'object') ? groupMap : {};
  const useGroups = !!Object.keys(repMap).length;
  const collapsed = (mvHoldingsCollapsedGroups && typeof mvHoldingsCollapsedGroups.has === 'function')
    ? mvHoldingsCollapsedGroups : null;

  const cumRef = { v: 0 };

  if (!useGroups) {
    data.forEach(function (d) { appendHoldingsMemberRow(tbody, d, cumRef, false); });
    return;
  }

  const groups = buildHoldingsGroups(data, repMap);
  groups.forEach(function (g) {
    // 仅多成员组或纯代理标签组才显示组头；独立证券直接平铺（不增加多余层级）。
    const grouped = (g.members.length > 1) || g.isProxy;
    if (!grouped) { appendHoldingsMemberRow(tbody, g.members[0], cumRef, false); return; }

    const isCollapsed = !!collapsed && collapsed.has(g.name);
    const tr = document.createElement('tr');
    tr.className = 'group-row';
    const td = document.createElement('td');
    td.colSpan = 7;
    td.style.cursor = 'pointer';
    const arrow = document.createElement('span');
    arrow.textContent = isCollapsed ? '▸ ' : '▾ ';
    arrow.style.marginRight = '6px';
    td.appendChild(arrow);
    const tag = document.createElement('strong');
    tag.textContent = g.name + (g.isProxy ? RZLang.t('portfolio.details.proxyGroup') : '');
    td.appendChild(tag);
    const meta = document.createElement('span');
    meta.style.marginLeft = '10px';
    meta.style.color = '#9a978f';
    meta.style.fontWeight = '400';
    meta.textContent = g.members.length + RZLang.t(g.members.length === 1 ? 'portfolio.details.groupItemSuffixOne' : 'portfolio.details.groupItemsSuffix') + ' · ' + g.unit + fmtNum(g.value)
      + ' · ' + (g.pct * 100).toFixed(1) + '%';
    td.appendChild(meta);
    tr.appendChild(td);
    tr.onclick = function () { toggleHoldingsGroup(g.name); };
    tbody.appendChild(tr);

    if (!isCollapsed) {
      g.members.forEach(function (m) { appendHoldingsMemberRow(tbody, m, cumRef, true); });
    }
  });
}

// 展开/收起某个详细持仓分组；仅切换前端 UI 状态并重渲染明细表，不写库、不重算、不改数据。
function toggleHoldingsGroup(key) {
  if (!mvHoldingsCollapsedGroups || typeof mvHoldingsCollapsedGroups.has !== 'function') return;
  if (mvHoldingsCollapsedGroups.has(key)) mvHoldingsCollapsedGroups.delete(key);
  else mvHoldingsCollapsedGroups.add(key);
  if (mvLastDetailArgs) {
    renderDetailTable(mvLastDetailArgs.data, mvLastDetailArgs.total, mvLastDetailArgs.groupMap);
  }
}
