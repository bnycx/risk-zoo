// treemap-ui.js
//
// B1：从 public/index.html 主内联脚本迁移的 Treemap 职责层（阶段 F / G / 阶段 E）。
// 经典脚本（非 ES module）：以下函数保持全局名称、参数、返回值与副作用不变，
// 函数体与迁移前逐字一致，不新增兼容代理，不新增显式 window 赋值。
//
// 职责：由逐项真实市值 rows 派生 Treemap 展示归组（阶段 F），并按
// representative_links 归组渲染 Treemap 与悬浮提示（阶段 E / K3 / K4A）。
// 只读原始状态：绝不修改 holdings / mvRepresentativeLinks / Total NAV。
// 不调用任何 API；不含 Firebase / localStorage / sessionStorage / 网络依赖。
//
// 运行期仍依赖 index.html 内联脚本中的全局（不迁移，只读 + typeof 守卫）：
//   currentUser / mvRepresentativeLinks
// 以及先加载的外部脚本全局：
//   d3（https://d3js.org/d3.v7.min.js）/ getColor / fmtNum / tickerDisplayLabel（js/ui-format.js）
// 提示层（show/clear note、三容器广播、stale 与 FX 提示、undrawableTreemapNoteKey）
//   已迁至 js/treemap-notice-ui.js（本文件之前加载，11 个函数逐字等价）。
//
// ═════════════════════════════════════
// 3. Treemap (D3)
// ═════════════════════════════════════
// 阶段 F：从「手动 representative_links」派生 Treemap 展示归组映射（只读，绝不修改任何原始状态）。
// 与后端 validate_representative_links 既有口径一致，不另造规则：
//   - 游客忽略 Proxy（返回 {}），始终按真实证券逐项展示；
//   - 自代理（B→B）自动跳过，无归组效果；
//   - 成员/目标有效性由既有 UI 校验（syncRepOptions / validateRepresentativeLinks）保证，
//     此处仅做防御性兜底：链式归并到根代表，遇循环安全降级（每个证券仅计入一次、不丢市值）；
//   - 不读取相关性、rep_map、n_merged 或任何优化结果。
// 返回 {MEMBER_TICKER: ROOT_REPRESENTATIVE_TICKER}（全大写）。
function deriveRepGroupMap() {
  if (typeof currentUser === 'undefined' || !currentUser) return {};   // 游客忽略 Proxy
  if (typeof mvRepresentativeLinks === 'undefined' || !mvRepresentativeLinks
      || typeof mvRepresentativeLinks !== 'object') return {};
  const raw = mvRepresentativeLinks;
  const norm = {};
  for (const k of Object.keys(raw)) {
    const ku = String(k).toUpperCase();
    const vu = String(raw[k]).toUpperCase();
    if (!ku || !vu) continue;
    if (ku === vu) continue;          // 自代理：无归组效果
    norm[ku] = vu;
  }
  if (!Object.keys(norm).length) return {};
  const map = {};
  for (const member of Object.keys(norm)) {
    let cur = member;
    const seen = new Set();
    while (norm[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = norm[cur];
    }
    map[member] = cur;   // cur = 根代表 或 循环节点（安全降级）
  }
  return map;
}

// 由逐项真实市值 rows 派生 Treemap 展示分组（不修改入参 rows / holdings / 任何原始数据）。
// rows: [{ticker, value, weight, unitLabel, ...}]（value 已是真实市值，单位一致）；repMap: deriveRepGroupMap() 结果。
// 返回确定性稳定排序的分组数组：组间按市值降序；组内代表优先、其余按市值降序。
// 每组：{ name, value, pct, unit, isProxy, members:[{ticker,value,pct,unitLabel}] }。
// 关键不变量：所有组 value 之和 === 所有 rows value 之和（Total NAV 守恒；仅展示归并、不重新估值）。
function buildTreemapGroups(rows, repMap) {
  const heldSet = new Set(rows.map(r => String(r.ticker).toUpperCase()));
  const groups = {};   // key(代表) -> {name, value, members:[]}
  for (const r of rows) {
    const t = String(r.ticker).toUpperCase();
    const key = (repMap && repMap[t] && repMap[t] !== t) ? repMap[t] : t;
    if (!groups[key]) groups[key] = { name: key, value: 0, members: [] };
    groups[key].value += r.value;
    groups[key].members.push(r);
  }
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const arr = Object.keys(groups).map(function (k) {
    const g = groups[k];
    // 组内确定性顺序：代表（key）优先，其余按市值降序
    g.members.sort(function (a, b) {
      const ak = String(a.ticker).toUpperCase(), bk = String(b.ticker).toUpperCase();
      const ra = (ak === k) ? 0 : 1, rb = (bk === k) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return b.value - a.value;
    });
    return {
      name: g.name,
      value: g.value,
      isProxy: !heldSet.has(k),                        // 代表本身不在真实持仓：纯展示组标签
      unit: g.members[0] ? g.members[0].unitLabel : 'HK$',
      pct: (g.value / total * 100).toFixed(1),
      members: g.members.map(function (m) {
        return {
          ticker: m.ticker,
          value: m.value,
          pct: (m.value / total * 100).toFixed(1),
          unitLabel: m.unitLabel,
        };
      }),
    };
  });
  arr.sort(function (a, b) { return b.value - a.value; });   // 组间确定性降序
  return arr;
}

// 阶段 G：由逐项真实市值 rows 派生「详细持仓」展示分组（纯函数，不修改入参）。
// 与阶段 F buildTreemapGroups 共用同一套归组语义（确定性顺序 / Total NAV 守恒 / isProxy 标签），
// 但保留每个成员的全部展示字段（ticker/shares/price/currency/fxToUsd/value/weight/unitLabel），
// 以便 breakdown 逐项展示，而非仅 ticker/value。
// repMap: deriveRepGroupMap() 结果（{MEMBER: ROOT_REP}）；空对象 → 不归组（逐项）。
// 返回确定性稳定排序的分组数组；组间按市值降序，组内代表优先、其余按市值降序。
// 不变量：所有组 value 之和 === 所有 rows value 之和（仅展示归并，不重新估值）。
// 不使用相关性 / rep_map / n_merged / 优化权重。
function buildHoldingsGroups(rows, repMap) {
  const heldSet = new Set(rows.map(r => String(r.ticker).toUpperCase()));
  const groups = {};   // key(代表) -> {name, value, members:[]}
  for (const r of rows) {
    const t = String(r.ticker).toUpperCase();
    const key = (repMap && repMap[t] && repMap[t] !== t) ? repMap[t] : t;
    if (!groups[key]) groups[key] = { name: key, value: 0, members: [] };
    groups[key].value += r.value;
    groups[key].members.push(r);
  }
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const arr = Object.keys(groups).map(function (k) {
    const g = groups[k];
    // 组内确定性顺序：代表（key）优先，其余按市值降序
    g.members.sort(function (a, b) {
      const ak = String(a.ticker).toUpperCase(), bk = String(b.ticker).toUpperCase();
      const ra = (ak === k) ? 0 : 1, rb = (bk === k) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return b.value - a.value;
    });
    return {
      name: g.name,
      value: g.value,
      isProxy: !heldSet.has(k),                        // 代表本身不在真实持仓：纯展示组标签
      unit: g.members[0] ? g.members[0].unitLabel : 'HK$',
      pct: g.value / total,                            // 占比（小数，渲染时格式化）
      members: g.members,                              // 保留全部展示字段
    };
  });
  arr.sort(function (a, b) { return b.value - a.value; });   // 组间确定性降序
  return arr;
}

// 阶段 F（Phase 2）：由后端权威代理市值投影直接派生「持仓」Treemap 展示分组。
// 唯一数据源 = representative_projection（6 键契约）：不读取 mvRepresentativeLinks、不解析 mapping、
// 不累加代理市值——组总值直接取 effective_market_values，members 直接取 members_by_effective，
// 本函数只把它们组装成 Treemap 展示节点（name / value / pct / unit / isProxy / members）。
//   - 组 = effective（代表）ticker；组 value = effective_market_values[effective]（后端权威总值，
//     仅做展示货币变换，与逐行 dispValueOf 同口径）；
//   - isProxy = 该 effective 不在 original_to_effective 的键集（即非真实直接持仓，纯展示组标签）；
//   - members = members_by_effective[effective]（后端权威成员列表）；成员展示市值由 rows 按 ticker
//     查表填入——后端投影不携带逐成员市值，该查询只服务悬浮提示展示，不重新归并市值。
// 返回确定性稳定排序的分组数组（组间按市值降序），形状与 buildTreemapGroups 对齐。
// Phase 2：投影内的 USD 金额 → 展示货币（与 renderTreemapFromState 的 dispValueOf 同口径：
// FX 可用时经 usdToDisplay 折算，否则按 USD 原值）。非数值 / 非有限 → 0。
function proxyDisplayValue(usd) {
  const n = (typeof usd === 'number') ? usd : Number(usd);
  if (!isFinite(n)) return 0;
  const useFx = !!(typeof mvFx !== 'undefined' && mvFx && mvFx.available);
  const v = useFx ? (typeof usdToDisplay === 'function' ? usdToDisplay(n) : n) : n;
  return (typeof v === 'number' && isFinite(v)) ? v : 0;
}

// Phase 2：把后端 members_by_effective 的成员列表组装为 Treemap 成员节点。
// 成员市值仅由 dispByTicker（真实逐项展示市值，与后端同源同口径）查表填入，
// 供悬浮提示展示；不参与组总值计算（组总值恒取后端 effective_market_values）。
function buildProxyMemberNodes(memberTickers, dispByTicker, total, sym) {
  return memberTickers.map(function (m) {
    const mu = String(m).toUpperCase();
    const mv = (typeof dispByTicker[mu] === 'number') ? dispByTicker[mu] : 0;
    return {
      ticker: m,
      value: mv,
      pct: (total > 0 ? (mv / total * 100).toFixed(1) : '0.0'),
      unitLabel: sym,
    };
  });
}

// Phase 2：按后端权威代理投影组装「持仓」Treemap 分组（调用方须先保证投影三键齐备）。
// 组总值直接取 effective_market_values，成员直接取 members_by_effective，
// isProxy 由 original_to_effective 键集判定；不解析 links、不累加代理市值。
function buildProxyTreemapGroups(proj, rows, sym) {
  const o2e = proj.original_to_effective;
  const effMv = proj.effective_market_values;
  const membersByEff = proj.members_by_effective;
  const dispByTicker = {};
  const rowsArr = Array.isArray(rows) ? rows : [];
  for (let i = 0; i < rowsArr.length; i++) {
    const r = rowsArr[i];
    if (r && r.ticker != null) dispByTicker[String(r.ticker).toUpperCase()] = r.value;
  }
  const heldSet = new Set(Object.keys(o2e).map(function (k) { return String(k).toUpperCase(); }));
  const effTickers = Object.keys(effMv);
  const total = effTickers.reduce(function (s, t) { return s + proxyDisplayValue(effMv[t]); }, 0) || 1;
  const groups = effTickers.map(function (t) {
    const eff = String(t).toUpperCase();
    const value = proxyDisplayValue(effMv[t]);
    const memberTickers = Array.isArray(membersByEff[t]) ? membersByEff[t] : [];
    return {
      name: eff,
      value: value,
      pct: (value / total * 100).toFixed(1),
      unit: sym,
      isProxy: !heldSet.has(eff),
      members: buildProxyMemberNodes(memberTickers, dispByTicker, total, sym),
    };
  });
  groups.sort(function (a, b) { return b.value - a.value; });
  return groups;
}

// Phase 2：从当前 Treemap 状态取后端权威代理投影并组装展示分组（唯一接线点）。
// 无投影 / 投影缺三键 / 组装结果为空 → null，调用方按原始 rows 逐项展示；
// 绝不回退到 deriveRepGroupMap（不读取 mvRepresentativeLinks、不做本地代理归并）。
function resolveTreemapProxyGroups(state, rows, sym) {
  const proj = (state && state.representativeProjection) ? state.representativeProjection : null;
  if (!proj || !proj.effective_market_values || !proj.members_by_effective
      || !proj.original_to_effective) return null;
  const groups = buildProxyTreemapGroups(proj, rows, sym);
  return groups.length ? groups : null;
}

// Phase 2：持仓 Treemap 的受控渲染入口（唯一数据源 = 状态内的后端权威代理投影）。
// 有投影 → 预建分组（effective_market_values / members_by_effective / original_to_effective）；
// 无投影（旧 publication / 游客）→ 空 group map，按原始 rows 逐项展示。
// 正式路径不回头调用已退役的前端归组映射，也不解析 representative links，无本地代理 fallback。
// basketMembers：Portfolio Analysis 维护的唯一成员名单（可选；仅用于在既有代理组节点之上加一层父 Box）。
function renderHoldingsTreemap(rows, sym, basketMembers) {
  const groups = resolveTreemapProxyGroups(currentTreemapState, rows, sym);
  if (groups) return renderTreemap(rows, null, groups, 'tmExposure', basketMembers);
  renderTreemap(rows, {}, undefined, 'tmExposure', basketMembers);
}

// 渲染 Treemap。groupMap 缺省/为空 → 逐项展示（与阶段 E 行为一致，游客与计算前股数预览走此路径）；
// 传入合法归组映射 → 按 representative_links 归组展示（仅改变展示分组，不改真实证券/市值/Total NAV）。
//
// containerId：目标容器 id（缺省 'tmExposure'）；阶段 2B 三图同屏时分别传入
//   'tmExposure'（持仓）/ 'tmExposure-market'（上市市场）/ 'tmExposure-sector'（行业暴露）。
//   容器缺失（测试沙箱未挂载 / 页面未含该容器）→ 安全跳过，不抛错、不影响其它图。

// Treemap 单元格悬浮提示 HTML 构造（从 .html 回调提取为纯函数，行为逐字守恒）。
function buildTreemapTooltipHtml(nw, name, pct) {
  let hh = `<div style="display:flex;flex-direction:column;justify-content:center;align-items:center;height:100%;color:#f5f3ee;font-size:13px;text-align:center;overflow:hidden">`;
  hh += `<div style="font-weight:600;letter-spacing:0.04em;font-size:${nw > 70 ? 13 : 11}px">${name}</div>`;
  if (parseFloat(pct) >= 3) {
    hh += `<div style="margin-top:2px;font-size:11px;font-weight:600;opacity:0.95;background:rgba(0,0,0,0.22);padding:1px 7px;border-radius:4px">${pct}</div>`;
  }
  hh += '</div>';
  return hh;
}

// 父 Box 标题可用宽度估算（仅用于判断「名称 + 权重」是否放得下，不做像素级排版）。
// CJK / 全角按 1em，其余按 0.6em；再叠加 .tm-basket-title 的 letter-spacing(0.04em)/字。
// 11px 与 .tm-basket-title 的既有字号一致。
function estimateTreemapBasketLabelWidth(str, fontSize) {
  let w = 0;
  for (let i = 0; i < str.length; i++) {
    w += ((str.charCodeAt(i) >= 0x2E80) ? fontSize : fontSize * 0.6) + fontSize * 0.04;
  }
  return w;
}

// 个股篮子父 Box：只画边框 + 标题（面积由子节点聚合；父节点自身不携带 value）。
// 纯展示层新增项，不参与配色分配——叶节点配色仍按原资产在原序列中的序号稳定分配。
// 父 Box 不接收指针事件，子节点 tooltip（成员自己的当前市值与占比）不受影响。
// 标题旁的权重 = 篮子父节点聚合 value / 整张 Treemap 根 value（同一套 d3 层级数值，
// 不重新取数、不重算市值）；父节点自身 value 恒为 0，故不存在父子重复累计。
function renderTreemapBasketBox(svg, node, totalValue) {
  const g = svg.append('g').attr('class', 'tm-basket-box');
  g.append('rect')
    .attr('class', 'tm-basket-frame')
    .attr('x', node.x0)
    .attr('y', node.y0)
    .attr('width', Math.max(0, node.x1 - node.x0))
    .attr('height', Math.max(0, node.y1 - node.y0))
    .attr('rx', 5);
  const name = (node && node.data && node.data.name != null) ? String(node.data.name) : '';
  const basketValue = (node && typeof node.value === 'number' && isFinite(node.value)) ? node.value : NaN;
  const total = (typeof totalValue === 'number' && isFinite(totalValue)) ? totalValue : NaN;
  const avail = Math.max(0, (node.x1 - node.x0) - 12);
  let label = name;
  if (total > 0 && isFinite(basketValue) && basketValue >= 0) {
    // 复用本文件既有数值格式（toFixed），权重沿用产品口径两位小数。
    const withWeight = name + ' ' + (basketValue / total * 100).toFixed(2) + '%';
    if (estimateTreemapBasketLabelWidth(withWeight, 11) <= avail) label = withWeight;
  }
  // 可用宽度不足以容纳名称时退回纯名称，仍放不下则隐藏标题（宁可不显示也不溢出父 Box 边框）。
  if (estimateTreemapBasketLabelWidth(label, 11) > avail) {
    label = (estimateTreemapBasketLabelWidth(name, 11) <= avail) ? name : '';
  }
  if (label) {
    g.append('text')
      .attr('class', 'tm-basket-title')
      .attr('x', node.x0 + 6)
      .attr('y', node.y0 + 12)
      .text(label);
  }
  return g;
}

// 第四张图（个股敞口）的可选接线：模块未加载时静默跳过，绝不阻断前三张图。
// 守卫独立成函数而非内联 if —— renderTreemapFromState 已是登记在案的 warning 级
// 复杂度债务，接线不得推高其近似圈复杂度（changed-metric-regression）。
function renderSingleStockTreemapIfAvailable() { if (typeof renderSingleStockTreemapFromState === 'function') renderSingleStockTreemapFromState(); }

// 个股篮子父节点查找（只取一层，不做递归遍历）。
function findTreemapBasketNode(root) {
  const kids = (root && Array.isArray(root.children)) ? root.children : [];
  for (let i = 0; i < kids.length; i++) if (kids[i] && kids[i].data && kids[i].data.isBasket) return kids[i];
  return null;
}

// 布局：size / padding 与既有完全一致；仅当存在篮子父节点时，追加 paddingTop 访问器，
// 为父 Box 顶部留出标题带（父节点子树 16px，其余节点仍为 3px）。
function layoutTreemap(w, h, root, hasBasket) {
  const layout = d3.treemap().size([w, h]).padding(3);
  if (hasBasket && typeof layout.paddingTop === 'function') layout.paddingTop(function (nd) { return (nd && nd.data && nd.data.isBasket) ? 16 : 3; });
  layout.round(true)(root);
}

// 成员名单读取（Portfolio Analysis 维护的唯一名单；沙箱 / 未加载时返回空 → 单层渲染）。
function resolveTreemapBasketMembers() {
  return (typeof getTreemapBasketMembers === 'function') ? getTreemapBasketMembers() : [];
}

function renderTreemap(data, groupMap, prebuiltGroups, containerId, basketMembers) {
  const cid = (typeof containerId === 'string' && containerId) ? containerId : 'tmExposure';
  const container = (typeof document !== 'undefined') ? document.getElementById(cid) : null;
  if (!container) return;   // 容器缺失 → 安全跳过（2B 三图共享同一渲染入口，单容器缺失不阻断其余）
  container.innerHTML = '';
  const w = container.clientWidth || 800;

  const tmData = buildTreemapDisplayData(data, groupMap, prebuiltGroups, cid, basketMembers);
  const h = Math.max(300, Math.min(500, tmData.length * 14));

  const root = d3.hierarchy({ children: tmData })
    .sum(d => d.value)
    .sort((a, b) => b.value - a.value);

  const basketNode = findTreemapBasketNode(root);
  layoutTreemap(w, h, root, !!basketNode);

  const svg = d3.select(container).append('svg')
    .attr('viewBox', `0 0 ${w} ${h}`)
    .attr('preserveAspectRatio', 'xMidYMid meet');

  // 父 Box 先画（在叶节点之下），只画边框与标题；面积不参与绘制，完全由子节点聚合。
  // 传入 root.value 作为全图占比分母（与父 Box 面积同一套 d3 层级数值）。
  if (basketNode) renderTreemapBasketBox(svg, basketNode, root.value);

  // K3：cell 用「显式 x / y 绝对坐标」定位 rect 与 foreignObject，不再依赖祖先 <g> 的 translate。
  // 原因（移动端零交互叠层的准确根因）：<foreignObject> 内是 HTML 子树，此前它自身没有任何
  // x / y 属性，几何位置 100% 依赖祖先 <g transform="translate(x0,y0)">。在把祖先 transform
  // 作用到 foreignObject HTML 子树上有缺陷的引擎（iOS Safari / WebKit）里，所有 label 会塌缩到
  // SVG 原点 (0,0)，也就是最大矩形（d3 treemap 把最大 leaf 放左上角，即截图中的 QQQ）所在处，
  // 于是「其他各组的深色圆角占比胶囊」在完全没有触摸的初始渲染下就叠在 QQQ 色块里。
  // 修复只改定位写法：坐标、宽高、面积、value、占比、Proxy 关系与 layout 参数全部不变。
  // 篮子父 Box 用独立 class 选择器，避免与叶节点 join 互相污染。
  const cell = svg.selectAll('g.tm-cell').data(root.leaves()).join('g').attr('class', 'tm-cell');

  cell.append('rect')
    .attr('x', d => d.x0)
    .attr('y', d => d.y0)
    .attr('width', d => Math.max(0, d.x1 - d.x0))
    .attr('height', d => Math.max(0, d.y1 - d.y0))
    .attr('fill', d => d.data.color)
    .attr('rx', 3);

  cell.append('foreignObject')
    .attr('x', d => d.x0)
    .attr('y', d => d.y0)
    .attr('width', d => Math.max(0, d.x1 - d.x0))
    .attr('height', d => Math.max(0, d.y1 - d.y0))
    .style('pointer-events', 'none')
    .html(d => buildTreemapTooltipHtml(d.x1 - d.x0, d.data.name, d.data.pct + '%'));

  // 悬浮提示（K4A：标题只显示 ticker / 代表 ticker，不显示 short name / long name）
  const tip = d3.select('#tooltip');
  cell.on('mouseover', function(e, d) {
    const g = d.data;
    let html = `<strong>${g.name}</strong>`;
    html += ` — ${g.pct}% (${g.unit === '股' ? fmtNum(g.value) + ' ' + RZLang.t('portfolio.unit.shares') : (g.unit || 'HK$') + fmtNum(g.value)})`;
    // 估值前股数预览：面积/百分比按股数占比，不是组合市值权重，需显式说明以免误读（估值后为标准市值权重，不重复标注）。
    if (g.unit === '股') {
      html += `<div style="margin-top:4px;font-size:11px;line-height:1.5;opacity:0.92">${RZLang.t('portfolio.treemap.weightBasis.preview')}</div>`;
    }
    if (g.isProxy) html += RZLang.t('portfolio.details.proxyGroup');
    if (g.members && g.members.length > 1) {
      html += '<div style="margin-top:4px;font-size:11px;line-height:1.5;opacity:0.92">';
      g.members.forEach(function (m) {
        html += `${m.ticker} ${m.pct}%<br>`;
      });
      html += '</div>';
    }
    tip.style('display', 'block').html(html);
  }).on('mousemove', function(e) {
    tip.style('left', (e.clientX + 14) + 'px').style('top', (e.clientY - 36) + 'px');
  }).on('mouseout', function() {
    tip.style('display', 'none');
  });
}

// 把 rows / groupMap / prebuiltGroups 归一为 treemap leaf 数据数组（纯数据，不触碰 DOM）。
// 是否采用预建分组按「第三参数是否被显式提供」判断，不按长度：显式 [] 必须渲染空结果，
// 不得回退 buildTreemapGroups / Proxy；未传第三参数时既有 holdings / Proxy 行为不变。
// 行业暴露图（tmExposure-sector）的 prebuiltGroups.name 已由 buildSectorTreemapGroups 经
// sectorLabel（包 sectorDisplay）解析为最终显示串（en 原值 / zh 批准映射 / 空值 Unclassified·未分类）；
// 不得再经 tickerDisplayLabel() 的 uppercase 处理。其余两图（持仓 / 上市市场）保留既有 tickerDisplayLabel。
// 置于 renderTreemap 之后：函数声明提升使命中一致，同时不推移本文件后续匿名回调的稳定键。
// 叶节点稳定身份：分组路径用 name（= representative / effective ticker），逐项路径用 ticker。
// 仅用于「是否属于个股篮子」的判定，不做第二套归并。
function treemapLeafIdentity(n) {
  if (!n) return '';
  const raw = (n.ticker != null && n.ticker !== '') ? n.ticker : n.name;
  return String(raw == null ? '' : raw).trim().toUpperCase();
}

// 个股篮子父层（只作用于第一张持仓 Treemap）：
//   - 成员名单为空 / 无命中 / 命中但全部不可绘制 → 原样返回单层结构（既有行为不变）；
//   - 命中 → 把一个父节点放在最前，命中的顶层节点成为其 children，其余节点保持顶层。
// 父节点 value 恒为 0：d3.hierarchy.sum 以「自身 value + 子节点 value 之和」聚合，
// 父节点自带 value 会重复累计；面积完全由子节点（各自当前 Spot 市值）聚合得出。
// 篮子层建立在既有代理投影节点之上：不重新归并 ticker，也不合并已折叠的代表组。
function nestTreemapBasketNodes(nodes, basketMembers, cid) {
  const list = Array.isArray(nodes) ? nodes : [];
  if (cid !== 'tmExposure') return list;              // 第二、三张图逐字不变
  const members = Array.isArray(basketMembers) ? basketMembers : [];
  if (!members.length) return list;
  const memberSet = {};
  members.forEach(function (t) {
    const u = String(t == null ? '' : t).trim().toUpperCase();
    if (u) memberSet[u] = 1;
  });
  const keep = [];
  const inside = [];
  list.forEach(function (n) {
    const key = treemapLeafIdentity(n);
    if (key && memberSet[key]) inside.push(n);
    else keep.push(n);
  });
  if (!inside.length) return list;                    // 无命中 → 保持单层
  const drawable = inside.some(function (n) {
    return typeof n.value === 'number' && isFinite(n.value) && n.value > 0;
  });
  if (!drawable) return list;                         // 无可绘制命中 → 保持单层
  return [{
    name: RZLang.t('optimization.basket.treemapLabel'),
    value: 0,
    pct: '0.0',
    unit: null,
    color: null,
    isBasket: true,
    children: inside,
  }].concat(keep);
}

function buildTreemapDisplayData(data, groupMap, prebuiltGroups, cid, basketMembers) {
  const hasPrebuilt = (typeof prebuiltGroups !== 'undefined' && prebuiltGroups !== null);
  const useGroups = hasPrebuilt || !!(groupMap && Object.keys(groupMap).length);
  const isSector = (cid === 'tmExposure-sector');
  let nodes;
  if (useGroups) {
    const groups = hasPrebuilt ? prebuiltGroups : buildTreemapGroups(data, groupMap);
    nodes = groups.map(function (g, i) {
      return {
        // K4A 冻结：非行业图组标签一律走 tickerDisplayLabel(g.name)，不引入第二条展示通路。
        // 分类分组把权威 displayValue（中文市场名）放在 g.name 上；中文经 trim + 大写不变。
        // 行业图 g.name 已是显示串，直接采用，避免 English sector 被 uppercase。
        name: isSector ? g.name : tickerDisplayLabel(g.name), value: g.value, pct: g.pct, unit: g.unit,
        // 颜色按「原资产在原序列中的稳定序号」分配：插入父节点不改变任何叶节点的配色。
        color: getColor(i), members: g.members, isProxy: g.isProxy,
      };
    });
  } else {
    // 逐项展示（无 Proxy / 游客 / 计算前股数预览）：与阶段 E 行为完全一致
    nodes = data.map(function (d, i) {
      return {
        name: tickerDisplayLabel(d.ticker), value: d.value,
        pct: (d.weight * 100).toFixed(1), unit: d.unitLabel, color: getColor(i),
        ticker: d.ticker,          // 保留 normalized ticker，供 tooltip / 可访问详情使用
      };
    });
  }
  return nestTreemapBasketNodes(nodes, basketMembers, cid);
}

// ─────────────────────────────────────────────────────────────
// Treemap 状态所有权（阶段 I 第二批）：Treemap 只能从 currentTreemapState 派生。
// 以下三个函数构成「唯一写入入口 + 渲染门控」，禁止任何页面路径用历史优化 result /
// result.input.holdings / mvPortfolioUsdRows 直接驱动 Treemap。
// 依赖（已加载，全局）：buildCurrentTreemapState / replaceCurrentTreemapState
//   （treemap-state.js，本文件之前加载）；resolveTreemapProxyGroups（本文件上方）。
//   Phase 2：Treemap 的代理归组只来自后端 representative_projection，正式路径不再调用
//   deriveRepGroupMap（该函数已退役，仅保留定义与既有单元测试覆盖）。
// ─────────────────────────────────────────────────────────────

// Treemap 唯一写入入口：组合 holdings + currentValuation（或 live 响应经适配后的等价物）
// 经 buildCurrentTreemapState 对齐，整体 replaceCurrentTreemapState。绝不接受
// data.result / result.input.holdings / 历史优化快照。
// source 仅在有效估值（模型判定 source==='current_valuation'）时采用调用方语义标签
// （'refresh_restore' / 'live_value'）；none / stale 由模型决定，不被覆盖。
function applyCurrentTreemapValuation(opts) {
  if (!opts || typeof opts !== 'object') {
    throw new TypeError('applyCurrentTreemapValuation expects an options object { holdings, currentValuation, source }');
  }
  // 成功应用一次估值（live 完整计算 / refresh_restore）→ 当前表单与所展示 Snapshot 已一致，
  // client holdings dirty 复位。restore 路径本就 dirty=false（幂等无害）；partial / empty 不走此函数，
  // 故不会误清 dirty。货币切换不经过本函数（refreshAllCurrencyViews 只重绘，不重建 treemap state）。
  if (typeof resetHoldingsClientDirty === 'function') resetHoldingsClientDirty();
  // Phase 2：透传后端权威代理市值投影（live 直传 representativeProjection；restore 经 cv.representative_projection）。
  // 第四张图（个股敞口）：透传基金前十大持仓（live 直传 fundTopHoldings；restore 经 cv.fund_top_holdings）。
  const state = buildCurrentTreemapState({
    holdings: opts.holdings,
    currentValuation: opts.currentValuation,
    representativeProjection: (opts.representativeProjection != null) ? opts.representativeProjection : null,
    fundTopHoldings: (opts.fundTopHoldings != null) ? opts.fundTopHoldings : null,
  });
  if (state.source === 'current_valuation' && opts.source) state.source = opts.source;
  return replaceCurrentTreemapState(state);
}

// 由 currentTreemapState.treemapRows 派生 listingMarket 分类分组（纯派生，不落状态）。
//
// 位置对应关系：rows 是 currentTreemapState.treemapRows 的 .map() 结果，
// 一对一、同顺序，无排序 / 过滤 / 去重 / 插入；聚合输入就是同一个
// currentTreemapState.treemapRows。因此 member.rowIndex 可直接回查 rows[i] 与源行。
//
// 展示值只取分类模块的权威 displayValue，本文件不复制任何市场映射、不特判任何 code。
//
// 返回值：成功为分组数组；**fail closed 时返回 null**，调用方必须进入不可绘制降级，
// 不得用 0 / 空值 / 跳过成员的方式静默继续。
function buildListingMarketGroups(rows, sym) {
  if (typeof buildTreemapClassificationGroups !== 'function') return null;
  if (!currentTreemapState || !Array.isArray(currentTreemapState.treemapRows)) return null;
  if (!Array.isArray(rows)) return null;

  const srcRows = currentTreemapState.treemapRows;
  const agg = buildTreemapClassificationGroups({
    rows: srcRows,
    dimension: 'listingMarket',
  });
  if (!agg || !Array.isArray(agg.groups) || agg.groups.length === 0) return null;

  const groups = [];
  for (let gi = 0; gi < agg.groups.length; gi++) {
    const g = agg.groups[gi];
    // 展示值缺失绝不退化成机器键：宁可 fail closed，也不把 US / MISSING 显示给用户。
    if (!g || typeof g.displayValue !== 'string' || g.displayValue === '') return null;

    let total = 0;
    const members = [];
    for (let mi = 0; mi < g.members.length; mi++) {
      const m = g.members[mi];
      // (a) rowIndex 必须是合法整数
      if (!m || typeof m.rowIndex !== 'number' || !Number.isInteger(m.rowIndex)) return null;
      // (b) 下标不得越界（展示行与源行两侧都查）
      if (m.rowIndex < 0 || m.rowIndex >= rows.length || m.rowIndex >= srcRows.length) return null;
      // (c) display row 与源 row 必须存在
      const dr = rows[m.rowIndex];
      const sr = srcRows[m.rowIndex];
      if (!dr || !sr) return null;
      // (d) member ticker 与对应 display row ticker 一致
      //     聚合侧用 trim 归一取 ticker，比较必须用同一套归一，否则会把合法行误判为失败。
      const drTicker = (dr.ticker == null) ? null : String(dr.ticker).trim();
      if (drTicker !== m.ticker) return null;
      // (e) 对应源 row 的 valueUsd 与 member.valueUsd 一致
      if (sr.valueUsd !== m.valueUsd) return null;

      const value = (typeof dr.value === 'number' && isFinite(dr.value)) ? dr.value : 0;
      total += value;
      members.push({
        ticker: m.ticker,
        value: value,
        // 组内成员占比沿用既有 Proxy 分组口径：相对组合总值，而非组内总值。
        pct: (agg.totals.marketValue > 0
          ? (m.valueUsd / agg.totals.marketValue * 100) : 0).toFixed(1),
        unitLabel: sym,
      });
    }

    groups.push({
      // 权威展示值来自分类模块；本文件不复制映射、不特判任何 code。
      name: g.displayValue,
      value: total,
      // 组占比取聚合模块的权威值（线性 FX 折算下与展示货币口径一致）。
      pct: g.pct.toFixed(1),
      unit: sym,
      isProxy: false,                 // 市场分组不是 Proxy 代理关系
      members: members,
    });
  }
  return groups;
}

// L4：sector 显示安全封装（唯一授权例外：行业图标签不经 tickerDisplayLabel 的 uppercase）。
// treemap-sector-exposure.js 提供 sectorDisplay（显示层纯函数）；此处仅做缺失降级。
// 不复制任何行业映射、不修改入参、不引入第二条例外组标签通路。
function sectorLabel(raw) {
  if (typeof sectorDisplay === 'function') return sectorDisplay(raw);
  if (raw == null) return 'Unclassified';
  return (typeof raw === 'string') ? raw.trim() : String(raw);
}

// 行业暴露 Treemap 分组（路线 B）：由 currentTreemapState.treemapRows[].sector_breakdown
// 经 buildSectorExposureSlices / buildSectorExposureGroups 聚合，适配为 renderTreemap 的
// prebuiltGroups 形状（每个行业一个矩形，MISSING 桶经 sectorDisplay 展示为 Unclassified / 未分类）。
// 注意：name 在此即显示串（sectorLabel 包 sectorDisplay），渲染层不得再经 tickerDisplayLabel。
//
// valueOf：可选展示货币解析器（缺省 USD 市值）；与 holdings/market 图共用同一口径，
//   保证三图总市值严格一致。返回 null 时调用方进入降级（fail closed，不静默继续）。
function buildSectorTreemapGroups(treemapRows, sym, valueOf) {
  if (typeof buildSectorExposureGroups !== 'function') return null;
  if (!Array.isArray(treemapRows)) return null;
  const groups = buildSectorExposureGroups(treemapRows, valueOf);  // [{machineKey, display, sector, isMissing, value, weight}]
  if (!groups || !groups.length) return null;
  const total = groups.reduce(function (s, g) { return s + g.value; }, 0) || 1;
  return groups.map(function (g) {
    return {
      name: sectorLabel(g.display), // 显示层：en 原值 / zh 批准映射 / 空值 Unclassified·未分类 / 未知透传
      value: g.value,
      pct: (g.value / total * 100).toFixed(1),
      unit: sym,
      isProxy: false,                  // 行业分组非 Proxy 代理关系
      members: [],                     // 行业图不展开成员（按行业聚合）
      isMissing: g.isMissing,
    };
  });
}

// Treemap 渲染门控（阶段 2B：三图同屏）：只从 currentTreemapState 派生展示 rows，
// 一次性渲染三张 Treemap：
//   1) 持仓（#tmExposure）           —— 逐项 / Proxy 归组
//   2) 上市市场（#tmExposure-market） —— buildListingMarketGroups（listingMarket 维度）
//   3) 行业暴露（#tmExposure-sector）  —— buildSectorExposureGroups（路线 B sector_breakdown 切片）
// 三图共享同一份 treemapRows、同一次 refresh/live 更新、同一展示货币口径（总市值严格一致）。
// 不使用模式切换 / 按钮 / 单容器轮换。处理 none / stale / 无正值 等不可绘制态时三图统一降级。
// 绝不读取 mvPortfolioUsdRows 或历史优化 result；与 renderDetailTable 解耦。
//
// 注意：本函数仍为 portfolio.js 刷新 / live 两处调用点的唯一 Treemap 入口（契约不变），
// 因此「一次 refresh/live → 恰好一次 renderTreemapFromState → 三图同步重绘」。
function renderTreemapFromState() {
  // FX / stale 提示生命周期：每次重绘先清旧「暂以 USD 显示」与「持仓已变更」提示；
  // 仅当 fxDependent（fresh-new 行 display 缺失）时由下方各图重新显示 FX 提示；
  // stale 且可绘制时由末尾统一叠加「持仓已变更」提示。两类提示互不混淆。
  ['tmExposure', 'tmExposure-market', 'tmExposure-sector', 'tmExposure-single-stock'].forEach(function (id) {
    clearFxUnavailableNote(id);
    clearStaleHoldingsNote(id);
  });
  // C6A-3A4A 收口（产品裁决）：stale 且旧 Snapshot 可绘制时继续绘制（不再隐藏估值区域）；
  // 仅不可绘制（none / 无有效市值 / stale 且旧 Snapshot 无 Rows）才降级为提示文案。
  if (!currentTreemapState || currentTreemapState.source === 'none' || currentTreemapState.hasDrawableValue === false) {
    // 五种不可绘制提示严格区分（C5B-2）：stale / invalid / none / empty / 无有效市值 不得互相误显。
    // 判别只返回 message key（undrawableTreemapNoteKey，纯判别无副作用）；RZLang.t 仍在本位置调用，
    // 次数与顺序（默认 key 先行、命中覆盖 key 再译一次）与原内联块逐字一致。
    let note = RZLang.t('portfolio.treemap.empty.notCalculated');
    if (undrawableTreemapNoteKey(currentTreemapState) !== 'portfolio.treemap.empty.notCalculated') note = RZLang.t(undrawableTreemapNoteKey(currentTreemapState));
    showTreemapNoteInAll(note);
    return;
  }
  // 仅由 currentTreemapState.treemapRows 派生；FX 可用时折算到展示货币，否则用后端 display。
  // dispValueOf 作为统一展示值解析器，三图共用，保证总市值严格一致。
  const useFx = !!(typeof mvFx !== 'undefined' && mvFx && mvFx.available);
  const sym = (typeof dispSymbol === 'function') ? dispSymbol() : 'HK$';
  // FX 依赖判定（C5B-2）：fresh-new 行的 market_value_display 恒为 null（依赖 FX 折算），
  // 故「FX 不可用且全部行 display 缺失」即判定为 fresh-new 需 FX。此时以真实 valueUsd 绘制、
  // 使用 US$、不修改全局 mvDisplayCurrency、并显示 FX unavailable 提示（不将数值置 0）。
  const fxDependent = (useFx === false)
    && currentTreemapState.treemapRows.length > 0
    && currentTreemapState.treemapRows.every(function (r) { return r.valueDisplay == null; });
  // FX 不可用时 fresh-new 行 display 缺失 → 以真实 valueUsd 绘制，使用明确美元符号 US$（不使用含义模糊的 $）。
  const effSym = fxDependent ? 'US$' : sym;
  function dispValueOf(d) {
    const v = useFx
      ? (typeof usdToDisplay === 'function' ? usdToDisplay(d.valueUsd) : d.valueUsd)
      : (d.valueDisplay != null ? d.valueDisplay : d.valueUsd);
    return (typeof v === 'number' && isFinite(v)) ? v : 0;
  }
  const rows = currentTreemapState.treemapRows.map(function (d) {
    return {
      ticker: d.ticker,
      shares: d.shares,
      value: dispValueOf(d),
      weight: d.weight,
      unitLabel: effSym,
    };
  });

  // 1) 持仓 Treemap（受控单一入口：只读状态内后端权威代理投影）
  //    个股篮子成员来自 Portfolio Analysis 维护的唯一名单（只读，不请求 /optimize）。
  renderHoldingsTreemap(rows, effSym, resolveTreemapBasketMembers());
  if (fxDependent) showFxUnavailableNote('tmExposure');

  // 2) 上市市场 Treemap（listingMarket 维度聚合；fail closed → 该容器降级）
  const marketContainer = (typeof document !== 'undefined') ? document.getElementById('tmExposure-market') : null;
  if (marketContainer) {
    const lmGroups = buildListingMarketGroups(rows, effSym);
    if (lmGroups === null) {
      showTreemapNote(marketContainer, RZLang.t('portfolio.treemap.empty.noMarketValue'));
    } else {
      // 市场视图只由 lmGroups 决定矩形；groupMap 传 null（不涉及任何代理归组）。
      renderTreemap(rows, null, lmGroups, 'tmExposure-market');
      if (fxDependent) showFxUnavailableNote('tmExposure-market');
    }
  }

  // 3) 行业暴露 Treemap（路线 B：读取 treemapRows[].sector_breakdown，切片聚合）
  const sectorContainer = (typeof document !== 'undefined') ? document.getElementById('tmExposure-sector') : null;
  if (sectorContainer) {
    const secGroups = buildSectorTreemapGroups(currentTreemapState.treemapRows, effSym, dispValueOf);
    if (secGroups === null) {
      showTreemapNote(sectorContainer, RZLang.t('portfolio.treemap.empty.noMarketValue'));
    } else {
      // 数据参数（treemapRows）仅用于 renderTreemap 取 tooltip 上下文；矩形由 secGroups 决定。
      renderTreemap(currentTreemapState.treemapRows, null, secGroups, 'tmExposure-sector');
      if (fxDependent) showFxUnavailableNote('tmExposure-sector');
    }
  }

  // 4) 个股敞口 Treemap（第四张，treemap-single-stock.js）：直接持仓 + ETF 前十大穿透。
  //    与前三图共用同一份 rows / 同一展示货币 / 同一次刷新；模块缺失时安全跳过。
  renderSingleStockTreemapIfAvailable();

  // stale 且旧 Snapshot 已绘制：叠加「持仓已变更」持久提示（不覆盖 POST 诊断）。
  // 统一触发条件：server stale（publication.stale）或 client holdings dirty（用户改了表单尚未重算）
  // 任一成立即显示；client dirty 不伪装为 server stale（仅共用同一份提示文案与挂载逻辑）。
  const staleOrDirty = currentTreemapState && (currentTreemapState.stale === true
      || (typeof isHoldingsClientDirty === 'function' && isHoldingsClientDirty()));
  if (staleOrDirty) showStaleHoldingsNoteInAll();
}
// Treemap 不再注册语言即时重绘钩子：用户主动切换不同语言后整页刷新，
// 启动期语言由业务渲染入口（renderTreemapFromState）在正常数据链路上重绘。
