// hrp-dendrogram.js — HRP 真实层级树（原生 SVG，零新增依赖）。
//
// 只消费 apiResult.hrp.hierarchy 的 labels / linkage：不重新聚类、不重算距离、
// 不运行 optimal leaf ordering、不改变叶序、不从前端相关矩阵推导树，
// 也不用前端计算结果覆盖后端真实数据。后端已给出同次 HRP 求解的 ordered linkage，
// 本文件只把 (n-1)×4 合并记录转换为绘图坐标，绘制连线、叶标签与距离轴。
//
// 展示合同：
// - 层级结构是普通二级标题；折叠入口是它下面独立的「树状图」，复用既有
//   .mv-collapse / .mv-collapse-head / toggleModelFold（与「资产因子载荷」同款），
//   默认隐藏、无新组件、无脚本状态机、无持久化。
// - 方向：ticker 沿纵轴自上而下排在左侧（独立 HTML 标签层，字号不随图形缩放），
//   树从左向右展开，merge distance 映射到横轴。
// - 横轴范围取自本次 linkage 的真实 d_min / d_max，前后各留 5% buffer（下限不低于 0）；
//   0 → d_min 这段没有分叉的长臂不绘入 → 有效绘图区落在真实合并层级上，距离值不缩放、不重算。
// - 取消一切滚动容器：横轴用百分比坐标归一化到 tree 图层当前可用宽度，图层不设
//   min-width、不设 max-height、不设 overflow；页面自然向下延伸。
// - 方向与响应式适配只是坐标变换：拓扑、叶序、每次合并的距离全部沿用后端原值。
//
// 无合法 hierarchy 时 hrpHierarchyHtml 返回空串：标题、折叠入口、图同时不出现。

var HRP_DENDRO_TOP = 26;         // 首叶中心相对图层顶部的偏移
var HRP_DENDRO_ROW_H = 30;       // 每叶纵向槽位高度（标签行高与叶节点间距同源）
var HRP_DENDRO_AXIS_GAP = 14;    // 末叶 → 距离轴
var HRP_DENDRO_AXIS_H = 18;      // 距离轴刻度文字高度
var HRP_DENDRO_MIN_H = 320;      // 少资产时的最小图高

// 逐字符替换（不用正则字面量）：含引号的正则会让 Code Health 的字符 / 注释区间
// 扫描把其后整段代码误判为字符串，从而漏测（或错并入）本文件的函数边界。
function hrpEscapeText(value) {
  return String(value).split('&').join('&amp;').split('<').join('&lt;')
    .split('>').join('&gt;').split('"').join('&quot;').split("'").join('&#39;');
}

function hrpFiniteNumber(value) {
  return typeof value === 'number' && isFinite(value);
}

function hrpNum(value) {
  return String(Math.round(value * 100) / 100);
}

// 横向坐标一律用百分比：相对 tree 图层当前可用宽度归一化，不依赖任何像素设计宽。
function hrpPct(value) {
  return hrpNum(value) + '%';
}

// 单行 linkage 合法性（前两列按 cluster index 语义，不是连续数值）；非法 → null。
function hrpLinkageRow(row, n, index) {
  if (!Array.isArray(row) || row.length !== 4) return null;
  for (var j = 0; j < 4; j++) {
    if (!hrpFiniteNumber(row[j])) return null;
  }
  var a = row[0], b = row[1], d = row[2], size = row[3];
  if (d < 0 || size < 2) return null;
  if (a !== Math.floor(a) || b !== Math.floor(b)) return null;
  if (size !== Math.floor(size)) return null;
  if (a < 0 || b < 0 || a >= n + index || b >= n + index) return null;
  return [a, b, d, size];
}

// 验证并归一 hierarchy → {labels, rows, maxDistance, leafCount}；任何非法输入 → null。
function hrpDendrogramData(hierarchy) {
  if (!hierarchy || typeof hierarchy !== 'object') return null;
  var labels = hierarchy.labels, rows = hierarchy.linkage;
  if (!Array.isArray(labels) || !Array.isArray(rows)) return null;
  if (labels.length < 2) return null;
  if (rows.length !== labels.length - 1) return null;
  for (var k = 0; k < labels.length; k++) {
    if (typeof labels[k] !== 'string' || !labels[k]) return null;
  }
  var clean = [], maxDistance = 0;
  for (var i = 0; i < rows.length; i++) {
    var row = hrpLinkageRow(rows[i], labels.length, i);
    if (row === null) return null;
    clean.push(row);
    if (row[2] > maxDistance) maxDistance = row[2];
  }
  return { labels: labels.slice(), rows: clean, maxDistance: maxDistance,
           leafCount: labels.length };
}

// 从根节点递归展开 ordered linkage → 视觉叶序（自上而下）；仅读坐标，不重排数据。
function hrpLeafOrder(rows, n) {
  var order = [];
  (function expand(node) {
    if (node < n) { order.push(node); return; }
    var pair = rows[node - n];
    expand(pair[0]);
    expand(pair[1]);
  })(2 * n - 2);
  return order;
}

// 叶索引 → 纵向槽位；必须 0..n-1 各一次，否则返回 null（不绘制错误树）。
function hrpLeafSlots(order, n) {
  if (order.length !== n) return null;
  var slot = [];
  for (var p = 0; p < n; p++) slot.push(-1);
  for (var q = 0; q < n; q++) {
    var leaf = order[q];
    if (leaf < 0 || leaf >= n || slot[leaf] !== -1) return null;
    slot[leaf] = q;
  }
  return slot;
}

// 槽位 → 纵坐标：叶 q 的中心落在图层顶部之下第 q 个 30px 槽位的正中。
function hrpSlotY(offset, slot) {
  return offset + HRP_DENDRO_TOP + (slot + 0.5) * HRP_DENDRO_ROW_H;
}

// merge distance → 横轴百分比：0 落在图层左缘，maxDistance 落在右缘；线性、不改原始值。
function hrpDistancePct(distance, maxDistance) {
  if (!(maxDistance > 0)) return 0;
  return (distance / maxDistance) * 100;
}

// 坐标：叶沿纵轴按 ordered linkage 的递归叶序排布、横坐标统一为 0；
// 横轴可视范围：取本次 linkage 的真实 d_min / d_max，前后各留 5% buffer，下限不低于 0。
// d_min == d_max（全部合并同距）时用最小安全 buffer，避免跨度为 0；只影响展示范围。
function hrpDistanceRange(data) {
  var dMin = Infinity, dMax = -Infinity;
  for (var r = 0; r < data.rows.length; r++) {
    var d = data.rows[r][2];
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }
  if (!hrpFiniteNumber(dMin) || !hrpFiniteNumber(dMax)) return null;
  var span = dMax - dMin;
  var pad = span > 0 ? span * 0.05 : (dMax > 0 ? dMax * 0.05 : 0.05);
  var xMin = dMin - pad;
  if (xMin < 0) xMin = 0;
  var xMax = dMax + pad;
  if (!(xMax > xMin)) xMax = xMin + 0.05;
  return { dMin: dMin, dMax: dMax, xMin: xMin, xMax: xMax };
}

// merge distance → 横轴百分比：xMin 落在图层左缘、xMax 落在右缘；距离本身不改、不归一化。
function hrpDistancePct(distance, range) {
  var width = range.xMax - range.xMin;
  if (!(width > 0)) return 0;
  var pct = ((distance - range.xMin) / width) * 100;
  if (pct < 0) return 0;
  return pct > 100 ? 100 : pct;
}

// 内部节点的 x 由合并距离线性映射、y 取两子节点的纵向中点。
function hrpDendrogramGeometry(data) {
  var n = data.leafCount, rows = data.rows;
  var order = hrpLeafOrder(rows, n);
  var slot = hrpLeafSlots(order, n);
  if (slot === null) return null;
  var range = hrpDistanceRange(data);
  if (range === null) return null;
  var contentH = HRP_DENDRO_TOP + n * HRP_DENDRO_ROW_H +
    HRP_DENDRO_AXIS_GAP + HRP_DENDRO_AXIS_H;
  var height = contentH < HRP_DENDRO_MIN_H ? HRP_DENDRO_MIN_H : contentH;
  var offset = (height - contentH) / 2;
  var nodes = [], leafYs = [];
  for (var i = 0; i < n; i++) {
    leafYs.push(hrpSlotY(offset, slot[i]));
    // 叶臂起点一律落在横轴左缘（xMin）：0 → d_min 无分叉的长水平段不绘入。
    nodes.push({ pct: 0, y: leafYs[i] });
  }
  var segments = [];
  for (var r = 0; r < rows.length; r++) {
    var row = rows[r], a = nodes[row[0]], b = nodes[row[1]];
    var pct = hrpDistancePct(row[2], range);
    // 两条横向合并段（子 → 父的 x）+ 一条纵向连接段（在父的 x 上）。
    segments.push([a.pct, a.y, pct, a.y], [b.pct, b.y, pct, b.y], [pct, a.y, pct, b.y]);
    nodes.push({ pct: pct, y: (a.y + b.y) / 2 });
  }
  return { nodes: nodes, segments: segments, leafYs: leafYs, order: order, height: height,
           range: range, labelPad: offset + HRP_DENDRO_TOP,
           axisY: offset + HRP_DENDRO_TOP + n * HRP_DENDRO_ROW_H + HRP_DENDRO_AXIS_GAP };
}

// 横轴：一条真实距离轴，自左向右递增；刻度标 d_min 与 d_max 的真实 linkage distance。
function hrpDendrogramAxis(data, geo) {
  var y = hrpNum(geo.axisY), textY = hrpNum(geo.axisY + HRP_DENDRO_AXIS_H - 5);
  var range = geo.range;
  var head = '<line class="hrp-axis-line" x1="0%" y1="' + y + '" x2="100%" y2="' + y + '"/>' +
    '<text class="hrp-axis-text" x="' + hrpPct(hrpDistancePct(range.dMin, range)) + '" y="' +
    textY + '" text-anchor="start">' + range.dMin.toFixed(2) + '</text>';
  // d_min == d_max 时两点重合，只保留一个刻度，避免文字叠印。
  if (range.dMax === range.dMin) return head;
  return head + '<text class="hrp-axis-text" x="' +
    hrpPct(hrpDistancePct(range.dMax, range)) + '" y="' + textY +
    '" text-anchor="end">' + range.dMax.toFixed(2) + '</text>';
}

// 标签层：独立 HTML 列，按视觉叶序逐行输出；行高与叶槽位同源 → 逐项 y 对齐。
function hrpTickerColumn(data, geo) {
  var rows = '';
  for (var q = 0; q < geo.order.length; q++) {
    rows += '<span class="hrp-leaf-ticker" style="height:' + HRP_DENDRO_ROW_H + 'px">' +
      hrpEscapeText(data.labels[geo.order[q]]) + '</span>';
  }
  return '<div class="hrp-dendrogram-labels" style="padding-top:' + hrpNum(geo.labelPad) +
    'px">' + rows + '</div>';
}

// 树图层：SVG 宽度 100%，横坐标百分比 → 距离轴自动贴合当前可用宽度，无缩放、无滚动。
function hrpDendrogramSvg(data, geo, title) {
  var lines = '';
  for (var i = 0; i < geo.segments.length; i++) {
    var s = geo.segments[i];
    lines += '<line class="hrp-tree-line" x1="' + hrpPct(s[0]) + '" y1="' + hrpNum(s[1]) +
      '" x2="' + hrpPct(s[2]) + '" y2="' + hrpNum(s[3]) + '"/>';
  }
  return '<div class="hrp-dendrogram-tree"><svg class="hrp-dendrogram" width="100%" height="' +
    hrpNum(geo.height) + '" role="img" aria-label="' + hrpEscapeText(title) + '">' +
    hrpDendrogramAxis(data, geo) + '<g>' + lines + '</g></svg></div>';
}

// 唯一对外入口：有合法 hierarchy 才输出「层级结构」标题 + 「树状图」折叠入口 + 真实树。
// 折叠复用既有 .mv-collapse 结构与全局 toggleModelFold（与「资产因子载荷」同款）：
// 无新组件、无状态机、无持久化；每次渲染都是 hidden 折叠态。
function hrpHierarchyHtml(hierarchy) {
  var data = hrpDendrogramData(hierarchy);
  if (data === null) return '';
  var title = RZLang.t('optimization.hierarchy.title');
  var geo = hrpDendrogramGeometry(data);
  if (geo === null) return '';
  var foldLabel = RZLang.t('optimization.hierarchy.treeFold');
  return '<h4 class="optimization-subsection-heading" data-i18n="optimization.hierarchy.title">' +
    hrpEscapeText(title) + '</h4>' +
    '<div class="mv-collapse factor-exposure-fold">' +
    '<button type="button" class="mv-collapse-head" id="hrpTreeFoldToggle" aria-expanded="false"' +
    ' aria-controls="hrpTreeFoldPanel"' +
    ' onclick="toggleModelFold(\'hrpTreeFoldToggle\',\'hrpTreeFoldPanel\')">' +
    '<span class="mv-caret" aria-hidden="true">▶</span>' +
    '<span class="mv-collapse-label" data-i18n="optimization.hierarchy.treeFold">' +
    hrpEscapeText(foldLabel) + '</span></button>' +
    '<div class="mv-collapse-body" id="hrpTreeFoldPanel" hidden>' +
    '<div class="hrp-dendrogram-layout">' + hrpTickerColumn(data, geo) +
    hrpDendrogramSvg(data, geo, title) + '</div></div></div>';
}
