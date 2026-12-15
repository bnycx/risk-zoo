// frontier-legend.js
//
// Frontier legend and note presentation.
// 有效前沿「图例 + 统一 Note」的展示层（外科抽离自 charts-frontier.js，仅为缩减其体积）。
//
// 职责边界（只允许做这些）：
//   · 把已有 series 配置渲染成图例项（符号 / 填充色 / 线色 / 描边 / 线型同源）；
//   · 把统一 Note 的动态数值（当前最大权重）写进 DOM、把 Note 左缘对齐到绘图区左缘。
//
// 明确不做：
//   · 不计算 series 数据、不碰有效前沿折线 / 坐标域 / zoom / range；
//   · 不碰 renderFrontierChart 主流程、chart options 主体、按钮与视图状态（状态仍在 charts-frontier.js）；
//   · 不碰 Preferences / 请求 / 金融计算 / 其他优化器结果卡；
//   · 不保存全局视图状态，不接管 DOM 结构所有权（容器由 index.html 声明）。
//
// 单一权威来源：
//   FRONTIER_SERIES_STYLE 是有效前沿 series 的唯一样式权威对象——图内绘制（frontier area/line、
//   security circle、current portfolio rings）与图例 mark 共用同一份值；
//   优化器项的符号（tag）与颜色取 charts-frontier.js 的 optDefs（图内 <text> 同字符同色）。
//   本文件不得维护第二套颜色 / 形状映射，也不得猜测颜色：缺字段就取序列实际使用的最终配置。
//
// 加载顺序：frontier-legend.js 必须先于 charts-frontier.js（见 index.html）。

// ── 有效前沿 series 样式唯一权威（图内绘制与图例同源）──
const FRONTIER_SERIES_STYLE = {
  frontier: { stroke: '#c8a25e', strokeWidth: 2, fill: '#c8a25e', fillOpacity: 0.07, opacity: 0.9 },
  security: { fill: '#9aa0a8', radius: 5, opacity: 0.6 },
  current: { stroke: '#d9d2c3', fill: '#d9d2c3', strokeWidth: 2, radius: 4.5, innerRadius: 1.8 },
};

// ── 图例 mark：每个图形直接由上面的 series 样式对象拼出（不另设颜色/形状表）──
//   frontier → 面积填充 + 折线；security → 散点圆；current → 现有组合同心环。
function frontierLegendMarkSvg(kind) {
  const S = FRONTIER_SERIES_STYLE;
  if (kind === 'frontier') {
    return `<svg viewBox="0 0 26 12" width="26" height="12" focusable="false"><rect x="0" y="0" width="26" height="12" rx="1" fill="${S.frontier.fill}" fill-opacity="${S.frontier.fillOpacity}"></rect><line x1="1.5" y1="9.5" x2="24.5" y2="2.5" stroke="${S.frontier.stroke}" stroke-width="${S.frontier.strokeWidth}" opacity="${S.frontier.opacity}"></line></svg>`;
  }
  if (kind === 'security') {
    return `<svg viewBox="0 0 12 12" width="12" height="12" focusable="false"><circle cx="6" cy="6" r="${S.security.radius}" fill="${S.security.fill}" opacity="${S.security.opacity}"></circle></svg>`;
  }
  return `<svg viewBox="0 0 12 12" width="12" height="12" focusable="false"><circle cx="6" cy="6" r="${S.current.radius}" fill="none" stroke="${S.current.stroke}" stroke-width="${S.current.strokeWidth}"></circle><circle cx="6" cy="6" r="${S.current.innerRadius}" fill="${S.current.fill}"></circle></svg>`;
}

function frontierLegendItem(markHtml, label) {
  return `<li class="fl-item"><span class="fl-mark" aria-hidden="true">${markHtml}</span><span class="fl-label">${label}</span></li>`;
}

// 图例项集合 = 前沿曲线 + 单只证券 + 全部优化组合（符号/颜色取自 optDefs）+ 现有组合（若绘制）。
function buildFrontierLegendHtml(opts, hasCurrent) {
  let items = frontierLegendItem(frontierLegendMarkSvg('frontier'), RZLang.t('optimization.frontier.title'))
    + frontierLegendItem(frontierLegendMarkSvg('security'), RZLang.t('optimization.frontier.legendIndividual'));
  opts.forEach((o) => {
    items += frontierLegendItem(`<span class="fl-glyph" style="color:${o.color}">${o.tag}</span>`, o.label);
  });
  if (hasCurrent) items += frontierLegendItem(frontierLegendMarkSvg('current'), RZLang.t('optimization.frontier.currentPortfolioLegend'));
  return `<ul class="fl-list">${items}</ul>`;
}

// 图例容器独立于 #frontierChart：空/错/数据不足分支一律清空，避免残留上一轮图例。
function renderFrontierLegend(opts, hasCurrent) {
  const box = document.getElementById('frontierLegend');
  if (!box) return;
  box.innerHTML = (opts && opts.length) ? buildFrontierLegendHtml(opts, hasCurrent) : '';
}

// 统一 Note 的动态数值：取值仍只走 charts-frontier.js 的 frontierMaxWeightPct（结果快照优先），仅写 textContent。
function paintFrontierMaxWeight(apiResult) {
  const node = document.getElementById('frontierMaxWeightValue');
  if (node) node.textContent = frontierMaxWeightPct(apiResult) + '%';
}

// 图例 + 统一 Note 的一次成稿（图例 → 动态数值 → 左缘对齐）。
// 顺序契约：图表先画（当前组合 marker 已就位）→ 图例 → Note 数值 → Note 对齐；
// 由 charts-frontier.js 按此顺序各调用一次，charts 侧只保留最小接线。
function paintFrontierLegendAndNote(opts, apiResult, el, W, m) {
  renderFrontierLegend(opts, !!frontierCurrentPortfolioPoint(apiResult));
  paintFrontierMaxWeight(apiResult);
  alignFrontierNote(el, W, m);
}

// Note 左缘对齐绘图区左缘：按 SVG 实际缩放（viewBox → 容器宽）与居中偏移换算，
// 不引入第二套布局常量（m.left 为绘图区左边距的唯一来源）。
function alignFrontierNote(el, W, m) {
  const note = document.getElementById('frontierSemanticsNote');
  if (!note) return;
  const cw = el.clientWidth || 0;
  const scale = (cw > 0 && W > 0) ? Math.min(cw / W, 1) : 1;
  const offset = (cw > W) ? (cw - W) / 2 : 0;
  note.style.paddingLeft = Math.round(offset + m.left * scale) + 'px';
}
