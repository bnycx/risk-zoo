// ── J4A：图表内交互 tooltip（复用 #tooltip，position:fixed 不引发横向滚动）──
function showFrontierTip(html, evt) {
  const tip = d3.select('#tooltip');
  tip.html(html).style('display', 'block');
  const node = tip.node();
  const tw = node.offsetWidth || 160, th = node.offsetHeight || 40;
  let x = (evt && evt.clientX != null) ? evt.clientX + 14 : 20;
  let y = (evt && evt.clientY != null) ? evt.clientY - th - 10 : 20;
  x = Math.max(8, Math.min(x, window.innerWidth - tw - 8));
  y = Math.max(8, Math.min(y, window.innerHeight - th - 8));
  tip.style('left', x + 'px').style('top', y + 'px');
}
function hideFrontierTip() {
  d3.select('#tooltip').style('display', 'none');
}
// Escape 关闭（模块级只绑定一次，避免重绘叠加监听）
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function' && !window.__frontierEscBound) {
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') hideFrontierTip();
  });
  window.__frontierEscBound = true;
}

// ── 图例 / 统一 Note 的展示层在 frontier-legend.js（须先于本文件加载）──
// FRONTIER_SERIES_STYLE 是该文件内的 series 样式唯一权威，本文件只读它作图内绘制。

// ── J4B1：基于跨度的对称外扩 domain（单一 helper，x/y 共用）──
// 负最小值时向外（更负）而非向零收缩，保证所有点落在域内；span<=0 用最小绝对 padding 兜底。
const FRONTIER_PADDING_RATIO = 0.10;
function computeDomain(rawMin, rawMax, ratio) {
  const span = rawMax - rawMin;
  if (!(span > 0) || !isFinite(span)) {
    const pad = Math.max(Math.abs(rawMin), 1e-3);
    return [rawMin - pad * ratio, rawMax + pad * ratio];
  }
  const d = span * ratio;
  return [rawMin - d, rawMax + d];
}

// 纯函数：给定三类点（已转 [vol,ret] 小数）与视图，返回对称外扩后的坐标域。
// 不依赖 d3 / DOM，不修改入参。view='all'：frontier+单资产+优化器；
// view='focus'：frontier+优化器（不含单资产）。
// 已退役的 legacy 当前组合点（原 Optimization 响应的 `input` 字段）不再参与域计算：
// /optimize 与 Draft 投影均不再生产该字段。
function computeViewDomain(frPts, singlePts, optPts, view, ratio) {
  let domX, domY;
  if (view === 'focus') {
    domX = [...frPts.map(p => p[0]), ...optPts.map(p => p[0])];
    domY = [...frPts.map(p => p[1]), ...optPts.map(p => p[1])];
  } else {
    domX = [...frPts.map(p => p[0]), ...singlePts.map(p => p[0]), ...optPts.map(p => p[0])];
    domY = [...frPts.map(p => p[1]), ...singlePts.map(p => p[1]), ...optPts.map(p => p[1])];
  }
  const x = computeDomain(Math.min(...domX), Math.max(...domX), ratio);
  const y = computeDomain(Math.min(...domY), Math.max(...domY), ratio);
  return { xMin: x[0], xMax: x[1], yMin: y[0], yMax: y[1] };
}

// ── Current Portfolio 参考点（对照 marker，非优化结果）的数据来源 ──
// 唯一来源：Optimisation 的 current_portfolio_analysis（fresh = /optimize 响应同名字段，
// restore = Optimization Draft 投影的同名字段）。指标区与 marker 读同一个对象
// ⇒ 同源同值，不会出现「指标有值而 marker 无点」或反向不一致。
// 旧 fallback 已退役，不再参与：apiResult.current_portfolio_point（旧参考点字段）与
// window.__currentPortfolioPoint（旧 Snapshot Outlook 摘要投影）。旧 Snapshot 的
// current_portfolio_outlook 字段仅保留后端兼容读取能力，前端不再消费。
// restore 指纹不一致时上游置位现有 mvHoldingsChangedAfterRun（见 portfolio.js
// applyRestoreCurrentPortfolioAnalysis）；该标记为 true 时分析结果已失效，
// 不绘制旧点。fresh 计算在 applyApiResult 入口即复位该标记，故新结果不受影响。
// 纯读取：不重算、不调优化器、不补 0；无效 → null（不显示、不插 0、原图保持不变）。
function frontierCurrentPortfolioPoint(apiResult) {
  if (typeof mvHoldingsChangedAfterRun !== 'undefined' && mvHoldingsChangedAfterRun) return null;
  const cp = (apiResult && typeof apiResult === 'object') ? apiResult.current_portfolio_analysis : null;
  if (!cp || typeof cp !== 'object' || Array.isArray(cp)) return null;
  const x = cp.model_volatility;
  const y = cp.expected_annual_return;
  if (typeof x !== 'number' || !isFinite(x) || x < 0) return null;
  if (typeof y !== 'number' || !isFinite(y)) return null;
  return cp;
}

// 把 current_portfolio_point 转换为与 frPts / optPts 同单位的图表坐标；
// 无效（缺失 / 字段非法）时返回 []，不显示、不插 0、不重算、不参与任何优化器结果。
function frontierCurrentPortfolioCoords(apiResult) {
  const cp = frontierCurrentPortfolioPoint(apiResult);
  return cp ? [[cp.model_volatility, cp.expected_annual_return]] : [];
}

// ── Current Portfolio 参考点（对照 marker）绘制 ──
// 契约（与 §十 默认合同一致）：
//   - 独立 <g>，仅画「同心环」标记 + 一行标签 + tooltip；
//   - 不进有效前沿折线（fr 数据未改动）、不进 optDefs / optSections、
//     不进优化器结果列表 / 权重表、不参与排名、不可应用、不参与求解或插值；
//   - 不改变 Classic MV / NCO / RP / HRP 的任何既有结果。
// 坐标单位：入参已是年化小数比率（与 frPts / optPts 一致），显示时 ×100 成百分比。
function renderCurrentPortfolioMarker(g, xS, yS, cpPoint, el) {
  if (!cpPoint) return;
  const cx = xS(cpPoint.model_volatility);
  const cy = yS(cpPoint.expected_annual_return);
  const name = RZLang.t('optimization.frontier.currentPortfolio');
  const sep = RZLang.t('optimization.frontier.tooltipSeparator');
  const retPct = fmtStatPercent(cpPoint.expected_annual_return);
  const volPct = fmtStatPercent(cpPoint.model_volatility);
  const cov = cpPoint.portfolio_coverage;
  let tipHtml = `<strong>${name}</strong><br>${RZLang.t('optimization.frontier.metric.expectedReturnPrefix')}${retPct}${sep}${RZLang.t('optimization.frontier.metric.volatilityPrefix')}${volPct}`;
  // 覆盖率 < 100% 时仍如实展示（不隐藏、不重算、不换算）。
  if (typeof cov === 'number' && isFinite(cov)) {
    tipHtml += `${sep}${RZLang.t('optimization.frontier.metric.coveragePrefix')}${(cov * 100).toFixed(2)}%`;
  }
  const ariaSep = RZLang.t('optimization.frontier.ariaSeparator');
  const marker = g.append('g')
    .attr('transform', `translate(${cx},${cy})`)
    .attr('role', 'img')
    .attr('aria-label', `${name}${ariaSep}${RZLang.t('optimization.frontier.metric.expectedReturnPrefix')}${retPct}${ariaSep}${RZLang.t('optimization.frontier.metric.volatilityPrefix')}${volPct}`)
    .style('cursor', 'default');
  marker.append('circle').attr('r', FRONTIER_SERIES_STYLE.current.radius).attr('fill', 'none')
    .attr('stroke', FRONTIER_SERIES_STYLE.current.stroke)
    .attr('stroke-width', FRONTIER_SERIES_STYLE.current.strokeWidth);
  marker.append('circle').attr('r', FRONTIER_SERIES_STYLE.current.innerRadius)
    .attr('fill', FRONTIER_SERIES_STYLE.current.fill);
  marker.append('text').attr('x', 11).attr('y', 4)
    .attr('font-size', '10px').attr('fill', FRONTIER_SERIES_STYLE.current.fill).attr('font-weight', 'bold')
    .text(`${name} (${retPct}, ${volPct})`);
  marker
    .on('mouseenter', e => showFrontierTip(tipHtml, e))
    .on('mousemove', e => showFrontierTip(tipHtml, e))
    .on('mouseleave', hideFrontierTip)
    .on('click', e => { e.stopPropagation(); showFrontierTip(tipHtml, e); })
    .on('focus', e => showFrontierTip(tipHtml, e))
    .on('blur', hideFrontierTip)
    .on('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showFrontierTip(tipHtml, e); } });
}

// ── J4B1：同步视图切换按钮状态（aria-pressed + active 类 + 紧凑说明）──
function syncFrontierViewButtons() {
  const view = (window.__frontierView === 'focus') ? 'focus' : 'all';
  const allBtn = document.getElementById('viewAllAssetsBtn');
  const focusBtn = document.getElementById('viewFocusBtn');
  const hint = document.getElementById('frontierViewHint');
  if (allBtn && focusBtn) {
    allBtn.setAttribute('aria-pressed', String(view === 'all'));
    focusBtn.setAttribute('aria-pressed', String(view === 'focus'));
    allBtn.classList.toggle('fv-btn-active', view === 'all');
    focusBtn.classList.toggle('fv-btn-active', view === 'focus');
  }
  if (hint) {
    hint.textContent = (view === 'all')
      ? RZLang.t('optimization.frontier.hintAll')
      : RZLang.t('optimization.frontier.hintFocus');
  }
}

// ── J4B1：视图切换（'all' 默认 / 'focus'）。仅改变显示域，不重算、不调用 API、不消耗额度。──
window.setFrontierView = function (v) {
  window.__frontierView = (v === 'focus') ? 'focus' : 'all';
  if (window.__frontierData && window.__frontierApi) {
    renderFrontierChart(window.__frontierData, window.__frontierApi);
  } else {
    syncFrontierViewButtons();
  }
};

// 图级说明取值优先级：本次「已显示结果」回显的实际使用值 > 结果输入快照 > 当前输入 > 默认 25。
// 图表说明解释「这轮结果用了什么上限」，不是「输入框现在填了什么」；故用户改了输入但
// 未重新优化时，旧图仍标注该轮结果的快照值，绝不被当前输入错误重标。只读、不写任何状态。
function frontierMaxWeightPct(apiResult) {
  const r = apiResult || {};
  const mv = r.mv || {};
  const snap = r.input_snapshot || r.inputs || {};
  const params = snap.parameters || {};
  const candidates = [mv.selected_max_weight, params.mv_max_weight, snap.mv_max_weight, r.mv_max_weight];
  for (let i = 0; i < candidates.length; i++) {
    const n = Number(candidates[i]);
    if (Number.isFinite(n) && n > 0 && n <= 1) return String(Math.round(n * 100));
  }
  return currentMaxWeightPct();
}

// ── L2.15：图例与统一 Note 由 frontier-legend.js 渲染，本文件只保留接线（切换器 → 图表 → 图例 → Note → 优化组合）。

// ② 资产 × 因子暴露表：标题、折叠与表格同生共灭（缺数据一律不渲染空标题/空区域）；折叠复用无状态 toggleModelFold + .mv-collapse（默认收起、不持久、无登录门禁）；只读后端 factor_exposures（不拟合/不转置/不加百分号/-0→0.000/无效→—），横向滚动复用 .opt-wt-inner，sticky 首列由 .factor-exposure-table 专属承担。
function factorExposureTableHtml(x) {
  const ex = x || {}, A = Array.isArray(ex.assets) ? ex.assets : [], F = Array.isArray(ex.factors) ? ex.factors : [], V = Array.isArray(ex.values) ? ex.values : [];
  if (!A.length || !F.length || !V.length) return '';
  const fmt = (v) => (typeof v === 'number' && isFinite(v)) ? (Object.is(v, -0) ? 0 : v).toFixed(3) : '—';
  const th = F.map((f) => '<th class="num">' + (typeof FACTOR_LABELS !== 'undefined' && FACTOR_LABELS[f] ? RZLang.t(FACTOR_LABELS[f]) : f) + '</th>').join('');
  const body = A.map((a, i) => '<tr><td>' + weightKeyDisplayName(a) + '</td>' + F.map((_, j) => '<td class="num">' + fmt(V[i] && V[i][j]) + '</td>').join('') + '</tr>').join('');
  return '<h4 class="optimization-subsection-heading" data-i18n="optimization.factorExposures.title">' + RZLang.t('optimization.factorExposures.title') + '</h4><div class="mv-collapse factor-exposure-fold"><button type="button" class="mv-collapse-head" id="factorExposureFoldToggle" aria-expanded="false" aria-controls="factorExposureFoldPanel" onclick="toggleModelFold(\'factorExposureFoldToggle\',\'factorExposureFoldPanel\')"><span class="mv-caret" aria-hidden="true">▶</span><span class="mv-collapse-label" data-i18n="optimization.factorExposures.foldTitle">' + RZLang.t('optimization.factorExposures.foldTitle') + '</span></button><div class="mv-collapse-body" id="factorExposureFoldPanel" hidden><div class="opt-wt-inner"><table class="opt-wt-table factor-exposure-table"><thead><tr><th>' + RZLang.t('optimization.card.column.security') + '</th>' + th + '</tr></thead><tbody>' + body + '</tbody></table></div></div></div>';
}

// 早退守卫：无响应 / 错误响应时渲染提示并报告应停止绘制。
function frontierGuard(el, apiResult) {
  if (!apiResult) {
    el.innerHTML = '<p style="text-align:center;color:#a3a099;padding:80px 0">' + RZLang.t('optimization.frontier.connecting') + '</p>';
    return true;
  }
  if (apiResult.error) {
    el.innerHTML = '';
    const errP = document.createElement('p');
    errP.style.cssText = 'text-align:center;color:#c4756a;padding:80px 0';
    errP.textContent = apiResult.error;
    el.appendChild(errP);
    return true;
  }
  return false;
}

function renderFrontierSeries(g, pH, fr, opts, apiResult, OPT_FULL_NAMES, xS, yS) {
  // 经典马科维茨有效前沿曲线（与 ① MV 同历史样本均值先验 + Ledoit-Wolf 协方差先验 / max_weight / L2 约束）
  if (fr && fr.length >= 2) {
    const fl = d3.line()
      .x(p => xS(p.volatility / 100)).y(p => yS(p.return / 100))
      .curve(d3.curveMonotoneX);
    const fa = d3.area()
      .x(p => xS(p.volatility / 100)).y0(pH).y1(p => yS(p.return / 100))
      .curve(d3.curveMonotoneX);
    g.append("path").datum(fr).attr("d", fa)
      .attr("fill", FRONTIER_SERIES_STYLE.frontier.fill).attr("opacity", FRONTIER_SERIES_STYLE.frontier.fillOpacity);
    g.append("path").datum(fr).attr("d", fl)
      .attr("fill", "none").attr("stroke", FRONTIER_SERIES_STYLE.frontier.stroke)
      .attr("stroke-width", FRONTIER_SERIES_STYLE.frontier.strokeWidth).attr("opacity", FRONTIER_SERIES_STYLE.frontier.opacity);
    g.append("text").attr("x", xS(fr[fr.length - 1].volatility / 100) - 4)
      .attr("y", yS(fr[fr.length - 1].return / 100) - 8)
      .attr("text-anchor", "end").attr("font-size", "10px")
      .attr("fill", "#dcbc7f").attr("font-weight", "bold").text(RZLang.t('optimization.frontier.title'));
  }

  // 优化器点（一级默认显示形状+简短标签；二级默认仅形状，交互后由 tooltip 显示详情）
  opts.forEach(o => {
    const oj = apiResult[o.key];
    const ox = xS(oj.volatility / 100), oy = yS(oj.return / 100);
    const isPrimary = o.level === 'primary';
    const gpt = g.append('g')
      .attr('transform', `translate(${ox},${oy})`)
      .attr('tabindex', 0).attr('role', 'button')
      .attr('aria-label', `${OPT_FULL_NAMES[o.key]}${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.frontier.metric.expectedReturnPrefix')}${oj.return}%${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.frontier.metric.volatilityPrefix')}${oj.volatility}%${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.frontier.metric.sharpeRatioPrefix')}${oj.sharpe}`)
      .style('cursor', 'pointer').style('outline', 'none');
    gpt.append('text').attr('text-anchor', 'middle').attr('dy', '0.35em')
      .attr('font-size', '16px').attr('fill', o.color).text(o.tag);
    if (isPrimary) {
      gpt.append('text').attr('x', 12).attr('y', 4)
        .attr('font-size', '10px').attr('fill', o.color).attr('font-weight', 'bold')
        .text(`${o.label} (${oj.return}%, ${oj.volatility}%)`);
    }
    const optTipHtml = `<strong>${OPT_FULL_NAMES[o.key]}</strong><br>${RZLang.t('optimization.frontier.metric.expectedReturnPrefix')}${oj.return}%${RZLang.t('optimization.frontier.tooltipSeparator')}${RZLang.t('optimization.frontier.metric.volatilityPrefix')}${oj.volatility}%${RZLang.t('optimization.frontier.tooltipSeparator')}${RZLang.t('optimization.frontier.metric.sharpeRatioPrefix')}${oj.sharpe == null ? '—' : oj.sharpe}`;
    gpt
      .on('mouseenter', e => showFrontierTip(optTipHtml, e))
      .on('mousemove', e => showFrontierTip(optTipHtml, e))
      .on('mouseleave', hideFrontierTip)
      .on('click', e => { e.stopPropagation(); showFrontierTip(optTipHtml, e); })
      .on('focus', e => showFrontierTip(optTipHtml, e))
      .on('blur', hideFrontierTip)
      .on('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showFrontierTip(optTipHtml, e); } });
  });

}

function renderFrontierAssetDots(g, svg, assets, xS, yS, frontierView) {
  function assetTipHtml(p) {
    return `<strong>${tickerDisplayLabel(p.name)}</strong><br>${RZLang.t('optimization.frontier.metric.expectedReturnPrefix')}${p.info.return}%${RZLang.t('optimization.frontier.tooltipSeparator')}${RZLang.t('optimization.frontier.metric.volatilityPrefix')}${p.info.volatility}%`;
  }
  // J4B1：聚焦模式下单资产点落在域外，保留 DOM 与数据但置为不可见（不删除、不重算）。
  const assetHidden = (frontierView === 'focus');
  const assetG = g.selectAll('.ad-g').data(assets).join('g')
    .attr('class', 'ad-g')
    .attr('transform', p => `translate(${xS(p.info.volatility / 100)},${yS(p.info.return / 100)})`)
    .attr('tabindex', assetHidden ? -1 : 0).attr('role', 'button')
    .attr('aria-label', p => `${RZLang.t('optimization.frontier.singleSecurityAriaPrefix')}${tickerDisplayLabel(p.name)}${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.frontier.metric.expectedReturnPrefix')}${p.info.return}%${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.frontier.metric.volatilityPrefix')}${p.info.volatility}%`)
    .attr('aria-hidden', assetHidden ? 'true' : null)
    .style('cursor', 'pointer').style('outline', 'none')
    .style('pointer-events', assetHidden ? 'none' : 'auto');
  assetG.append('circle').attr('r', FRONTIER_SERIES_STYLE.security.radius).attr('fill', FRONTIER_SERIES_STYLE.security.fill)
    .attr('opacity', assetHidden ? 0 : FRONTIER_SERIES_STYLE.security.opacity);
  // 透明大命中区（移动端 tap 命中 > 视觉圆点）
  assetG.append('circle').attr('r', 11).attr('fill', 'transparent');
  assetG
    .on('mouseenter', (e, p) => showFrontierTip(assetTipHtml(p), e))
    .on('mousemove', (e, p) => showFrontierTip(assetTipHtml(p), e))
    .on('mouseleave', hideFrontierTip)
    .on('click', (e, p) => { e.stopPropagation(); showFrontierTip(assetTipHtml(p), e); })
    .on('focus', (e, p) => showFrontierTip(assetTipHtml(p), e))
    .on('blur', hideFrontierTip)
    .on('keydown', (e, p) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showFrontierTip(assetTipHtml(p), e); }
    });
  // 点击图表空白关闭 tip（资产/优化器点已 stopPropagation）
  svg.on('click', hideFrontierTip);
}

function buildOptSections(apiResult) {
  const optSections = [
    {
      title: '① ' + RZLang.t('optimization.method.title.classicalMv'), overviewClass: 'opt-brief',
      method: `<p class="opt-method-para">${RZLang.t('optimization.method.classicalMv.principlePrefix')}<b>${RZLang.t('optimization.method.classicalMv.maxSharpe')}</b>${RZLang.t('optimization.method.classicalMv.or')}<b>${RZLang.t('optimization.method.classicalMv.minVolatility')}</b>${RZLang.t('optimization.method.classicalMv.principleSuffix')}</p><p class="opt-method-para">${RZLang.t('optimization.method.classicalMv.overviewPaths')}${RZLang.t('optimization.method.classicalMv.limitationBody')}</p>`,
      settingsHtml: MV_SETTINGS_HTML(), analysisHtml: '',
      cards: [
        { obj: apiResult.max_sharpe,   title: '📈 ' + RZLang.t('optimization.card.title.classicalMaxSharpe'),   color: '#c4756a' },
        { obj: apiResult.min_variance, title: '📉 ' + RZLang.t('optimization.card.title.classicalMinVolatility'),   color: '#7ba05b' },
      ]
    },
    {
      title: '② ' + RZLang.t('optimization.method.title.factorMv'), overviewClass: 'opt-brief factor-overview',
      method: `<p class="opt-method-para">${RZLang.t('optimization.method.factorMv.overviewIntro')}${RZLang.t('optimization.method.factorMv.assetOptimization')}${RZLang.t('optimization.method.factorMv.principleSuffix')}</p><p class="opt-method-para">${RZLang.t('optimization.method.factorMv.overviewBoundary')}</p>`,
      settingsHtml: FACTOR_SETTINGS_HTML(), analysisHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.analysis.title">${RZLang.t('optimization.analysis.title')}</h4>${factorExposureTableHtml(apiResult.factor_exposures)}<h4 class="optimization-subsection-heading" data-i18n="optimization.portfolios.title">${RZLang.t('optimization.portfolios.title')}</h4>`,
      cards: [
        { obj: apiResult.factor_mv_max_sharpe, title: '📈 ' + RZLang.t('optimization.card.title.factorMaxSharpe'), color: '#c9974f' },
        { obj: apiResult.factor_mv_min_vol,    title: '📉 ' + RZLang.t('optimization.card.title.factorMinVolatility'), color: '#a8823f' },
      ]
    },
    {
      title: '③ ' + RZLang.t('optimization.method.title.nco'), overviewClass: 'opt-brief',
      method: `<p class="opt-method-para">${RZLang.t('optimization.method.nco.principlePrefix')}</p>`,
      settingsHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.params.title">${RZLang.t('optimization.params.title')}</h4><div class="opt-model-settings"><div class="mv-collapse"><button type="button" class="mv-collapse-head" id="modelFold_nco_toggle" aria-expanded="false" aria-controls="modelFold_nco_body" onclick="toggleModelFold('modelFold_nco_toggle','modelFold_nco_body')"><span class="mv-caret" aria-hidden="true">▶</span><span class="mv-collapse-label" data-i18n="optimization.modelSettings.ncoTitle">${RZLang.t('optimization.modelSettings.ncoTitle')}</span></button><div class="mv-collapse-body" id="modelFold_nco_body" hidden><div class="opt-model-body" data-i18n="optimization.modelSettings.ncoBody">${RZLang.t('optimization.modelSettings.ncoBody')}</div></div></div></div>`, analysisHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.analysis.title">${RZLang.t('optimization.analysis.title')}</h4>${ncoClusterSectionHtml(apiResult)}<h4 class="optimization-subsection-heading" data-i18n="optimization.portfolios.title">${RZLang.t('optimization.portfolios.title')}</h4>`,
      cards: [
        { obj: apiResult.nco, title: RZLang.t('optimization.card.title.ncoOptimizedPortfolio'), color: '#6f97c4' },
      ]
    },
    {
      title: '④ ' + RZLang.t('optimization.method.title.riskBudgeting'), overviewClass: 'opt-brief',
      method: `<p class="opt-method-para">${RZLang.t('optimization.method.riskBudgeting.principlePrefix')}</p>`,
      settingsHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.params.title">${RZLang.t('optimization.params.title')}</h4><div class="opt-model-settings"><div class="mv-collapse"><button type="button" class="mv-collapse-head" id="modelFold_rp_toggle" aria-expanded="false" aria-controls="modelFold_rp_body" onclick="toggleModelFold('modelFold_rp_toggle','modelFold_rp_body')"><span class="mv-caret" aria-hidden="true">▶</span><span class="mv-collapse-label" data-i18n="optimization.modelSettings.riskBudgetingTitle">${RZLang.t('optimization.modelSettings.riskBudgetingTitle')}</span></button><div class="mv-collapse-body" id="modelFold_rp_body" hidden><div class="opt-model-body" data-i18n="optimization.modelSettings.riskBudgetingBody">${RZLang.t('optimization.modelSettings.riskBudgetingBody')}</div><div class="mv-global-cap-hint" id="globalCapHint_rp" data-opt="rp">${RZLang.t('optimization.params.globalCapPrefix')}${currentMaxWeightPct()}%</div></div></div></div>`, analysisHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.analysis.title">${RZLang.t('optimization.analysis.title')}</h4><h4 class="optimization-subsection-heading" data-i18n="optimization.portfolios.title">${RZLang.t('optimization.portfolios.title')}</h4>`,
      cards: [
        { obj: apiResult.rp, title: '④ ' + RZLang.t('optimization.card.title.riskBudgeting'), color: '#9d8ac7' },
      ]
    },
    {
      title: '⑤ ' + RZLang.t('optimization.method.title.hrp'), overviewClass: 'opt-brief',
      method: `<p class="opt-method-para">${RZLang.t('optimization.method.hrp.principleIntro')}</p>`,
      settingsHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.params.title">${RZLang.t('optimization.params.title')}</h4><div class="opt-model-settings"><div class="mv-collapse"><button type="button" class="mv-collapse-head" id="modelFold_hrp_toggle" aria-expanded="false" aria-controls="modelFold_hrp_body" onclick="toggleModelFold('modelFold_hrp_toggle','modelFold_hrp_body')"><span class="mv-caret" aria-hidden="true">▶</span><span class="mv-collapse-label" data-i18n="optimization.modelSettings.hrpTitle">${RZLang.t('optimization.modelSettings.hrpTitle')}</span></button><div class="mv-collapse-body" id="modelFold_hrp_body" hidden><div class="opt-model-body" data-i18n="optimization.modelSettings.hrpBody">${RZLang.t('optimization.modelSettings.hrpBody')}</div><div class="mv-global-cap-hint" id="globalCapHint_hrp" data-opt="hrp">${RZLang.t('optimization.params.globalCapPrefix')}${currentMaxWeightPct()}%</div></div></div></div>`, analysisHtml: `<h4 class="optimization-section-heading" data-i18n="optimization.analysis.title">${RZLang.t('optimization.analysis.title')}</h4>${hrpHierarchyHtml(apiResult.hrp?.hierarchy)}<h4 class="optimization-subsection-heading" data-i18n="optimization.portfolios.title">${RZLang.t('optimization.portfolios.title')}</h4>`,
      cards: [
        { obj: apiResult.hrp, title: '⑤ ' + RZLang.t('optimization.card.title.hrp'), color: '#5fae9f' },
      ]
    },
  ];
  return optSections;
}

// 5 个优化器（含 MV/Factor MV 的最大夏普与最小波动）的紧凑 label / 形状 / 完整名称，
// 及本次响应中实际可绘的优化器点。从 renderFrontierChart 抽出（行为等价，无新增状态）。
function frontierOptDefs(apiResult) {
  // level: 'primary' 默认显示形状+简短标签；'secondary' 默认仅形状，交互后显示详情（J4A）。
  // 形状互异、不仅靠颜色区分（J4A）：★①经典MV最大夏普 / ◆①经典MV最小波动 / ▲②因子MV最大夏普 /
  // ■②因子MV最小波动 / ◉③NCO / ⬢④风险预算 / ⬡⑤HRP。
  const optDefs = [
    { key: 'max_sharpe',          label: RZLang.t('optimization.frontier.optimizerShort.classicalMaxSharpe'),     color: '#c4756a', tag: '★', level: 'primary' },
    { key: 'min_variance',         label: RZLang.t('optimization.frontier.optimizerShort.classicalMinVolatility'), color: '#7ba05b', tag: '◆', level: 'primary' },
    { key: 'factor_mv_max_sharpe', label: RZLang.t('optimization.frontier.optimizerShort.factorMaxSharpe'), color: '#c9974f', tag: '▲', level: 'secondary' },
    { key: 'factor_mv_min_vol',    label: RZLang.t('optimization.frontier.optimizerShort.factorMinVolatility'), color: '#a8823f', tag: '■', level: 'secondary' },
    { key: 'nco',                label: RZLang.t('optimization.frontier.optimizerShort.nco'),            color: '#6f97c4', tag: '◉', level: 'secondary' },
    { key: 'rp',                 label: RZLang.t('optimization.frontier.optimizerShort.riskBudgeting'),    color: '#9d8ac7', tag: '⬢', level: 'secondary' },
    { key: 'hrp',                label: RZLang.t('optimization.frontier.optimizerShort.hrp'), color: '#5fae9f', tag: '⬡', level: 'secondary' },
  ];
  // K4A：五个优化器正式名称（完整版，用于 tooltip / aria-label）。
  const OPT_FULL_NAMES = {
    max_sharpe: RZLang.t('optimization.frontier.optimizerFull.classicalMaxSharpe'),
    min_variance: RZLang.t('optimization.frontier.optimizerFull.classicalMinVolatility'),
    factor_mv_max_sharpe: RZLang.t('optimization.frontier.optimizerFull.factorMaxSharpe'),
    factor_mv_min_vol: RZLang.t('optimization.frontier.optimizerFull.factorMinVolatility'),
    nco: RZLang.t('optimization.frontier.optimizerFull.nco'),
    rp: RZLang.t('optimization.frontier.optimizerFull.riskBudgeting'),
    hrp: RZLang.t('optimization.frontier.optimizerFull.hrp'),
  };
  const opts = optDefs.filter(o => {
    const oj = apiResult[o.key];
    // 与 optCard 同一判据：空 weights = 本次未求解，不得画成 (0%, 0%) 有效点。
    return oj && oj.return != null && !isNaN(oj.return)
      && !(oj.weights && Object.keys(oj.weights).length === 0);
  });
  return { opts, OPT_FULL_NAMES };
}

// 画网格 / 坐标轴 / 轴标题。从 renderFrontierChart 抽出；只写传入的 g，不改外部状态。
function paintFrontierAxes(g, xS, yS, pW, pH) {
  const xT = xS.ticks(6), yT = yS.ticks(6);
  g.selectAll(".gx").data(xT).join("line")
    .attr("x1", d => xS(d)).attr("x2", d => xS(d)).attr("y1", 0).attr("y2", pH)
    .attr("stroke", "rgba(236,233,226,0.07)").attr("stroke-width", 1);
  g.selectAll(".gy").data(yT).join("line")
    .attr("x1", 0).attr("x2", pW).attr("y1", d => yS(d)).attr("y2", d => yS(d))
    .attr("stroke", "rgba(236,233,226,0.07)").attr("stroke-width", 1);
  const xA = d3.axisBottom(xS).ticks(6).tickFormat(d => (d * 100).toFixed(0) + '%');
  const yA = d3.axisLeft(yS).ticks(6).tickFormat(d => (d * 100).toFixed(1) + '%');
  g.append("g").attr("transform", `translate(0,${pH})`).call(xA)
    .attr("color", "#8f8b81").attr("font-size", "11px");
  g.append("g").call(yA).attr("color", "#8f8b81").attr("font-size", "11px");
  g.append("text").attr("x", pW / 2).attr("y", pH + 28)
    .attr("text-anchor", "middle").attr("fill", "#8f8b81").attr("font-size", "11px").text(RZLang.t('optimization.frontier.axisVolatility'));
  g.append("text").attr("x", -pH / 2).attr("y", -42)
    .attr("text-anchor", "middle").attr("fill", "#8f8b81").attr("font-size", "11px")
    .attr("transform", "rotate(-90)").text(RZLang.t('optimization.frontier.axisExpectedReturn'));
}

// 把 5 类优化器的文字 + 结果卡注入各自 DOM 槽位；rcScale 固定全域 ±100%。
// 从 renderFrontierChart 抽出；注入目标与顺序逐字不变。
function injectFrontierOptSections(optSections, apiResult, rcScale) {
  // L2.8：① 经典 MV 注入 #mvOptBrief / #mvDynamicSettings / #mvOptCards；
  // ②③④⑤ 注入 #optGridCompare。五个方法平级，无主次分区。
  let mvBriefHtml = '', mvSettingsHtml = '', mvCardsHtml = '', compareHtml = '';
  optSections.forEach((sec, si) => {
    const cardsHtml = sec.cards.map(c => {
      return optCard(c.obj, c.title, c.color, rcScale);
    }).join('');
    const titleHtml = `<h3 class="opt-sec-title optimization-method-header">${sec.title}</h3>`, overviewTitleHtml = `<h4 class="optimization-section-heading" data-i18n="optimization.overview.methodTitle">${RZLang.t('optimization.overview.methodTitle')}</h4>`;
    const methodHtml = `<div class="${sec.overviewClass}"><div class="methodology">${sec.method}</div></div>`;
    if (si === 0) {
      mvBriefHtml = titleHtml + overviewTitleHtml + methodHtml;
      mvSettingsHtml = sec.settingsHtml || '';
      mvCardsHtml = `<div class="opt-row">${cardsHtml}</div>`;
    } else {
      compareHtml += `<section class="card"><div class="opt-sec">${titleHtml}${overviewTitleHtml}${methodHtml}${sec.settingsHtml || ''}${sec.analysisHtml}<div class="opt-row">${cardsHtml}</div></div></section>`;
    }
  });
  const mvBrief = document.getElementById("mvOptBrief");
  if (mvBrief) mvBrief.innerHTML = mvBriefHtml;
  const mvSettings = document.getElementById("mvDynamicSettings");
  if (mvSettings) mvSettings.innerHTML = mvSettingsHtml;
  const mvCards = document.getElementById("mvOptCards");
  if (mvCards) mvCards.innerHTML = mvCardsHtml;
  const cmpGrid = document.getElementById("optGridCompare");
  if (cmpGrid) cmpGrid.innerHTML = compareHtml;
  document.getElementById("optTableWrap").innerHTML = "";
  // 设置块随图表每次重建：先填充诊断区（内部设置 mvLastEffectiveAssets），
  // 再初始化动态设置块（事件重绑 + 登录/游客态）。
  if (typeof renderMvDiagnostics === 'function') renderMvDiagnostics(apiResult);
  if (typeof initMvSettingsBlock === 'function') initMvSettingsBlock();
  // J4B1：重绘后同步视图切换按钮状态（新优化结果到达也保持当前视图选择）。
  syncFrontierViewButtons();
  // L2.1：重建后恢复「经典 MV 设置与诊断」整体 disclosure 的会话折叠选择。
  if (typeof restoreMvDiagExpansion === 'function') restoreMvDiagExpansion();
}

function renderFrontierChart(data, apiResult) {
  const el = document.getElementById("frontierChart");
  el.innerHTML = ""; renderFrontierLegend(null, false);
  if (frontierGuard(el, apiResult)) return;

  // 暂存 groups 映射（优化器权重键 → 展示名）
  window.__groups = apiResult.groups || {};

  // J4B1：缓存本轮数据与响应，供视图切换时同图重绘（不重算、不调用 API、不消耗额度）。
  window.__frontierData = data;
  window.__frontierApi = apiResult;

  const W = Math.max(400, Math.min(el.clientWidth || 800, 1100));
  const H = 380;
  const m = { top: 20, right: 20, bottom: 34, left: 55 };
  const pW = W - m.left - m.right, pH = H - m.top - m.bottom;

  // 单资产散点（用后端返回的 assets 年化收益/波动；assets 的 key 是规范化后的资产码，
  // 故优先经 input_map 把用户原始输入码映射到规范化资产码，避免 600900/0700.HK/QQQM 等非规范输入丢点）
  const im = apiResult.input_map || {};
  const assets = data.map(d => ({ name: d.ticker, value: d.value, info: apiResult.assets[im[d.ticker] || d.ticker] })).filter(a => a.info);
  const n = assets.length;
  if (n < 2) { el.innerHTML = '<p style="text-align:center;color:#a3a099;padding:80px 0">' + RZLang.t('optimization.frontier.minimumAssets') + '</p>'; return; }

  const { opts, OPT_FULL_NAMES } = frontierOptDefs(apiResult);

  // J4B1：视图（'all' 默认查看全部资产 / 'focus' 聚焦前沿）。
  // 两种视图 frontier 均参与域，避免被单资产/优化器点裁切。
  const frontierView = (window.__frontierView === 'focus') ? 'focus' : 'all';

  const fr = apiResult.frontier;
  const frPts = (fr && fr.length) ? fr.map(p => [p.volatility / 100, p.return / 100]) : [];
  const singlePts = assets.map(a => [a.info.volatility / 100, a.info.return / 100]);
  const optPts = opts.map(o => { const oj = apiResult[o.key]; return [oj.volatility / 100, oj.return / 100]; });

  const { xMin: rMin, xMax: rMax, yMin: retMin, yMax: retMax } = computeViewDomain(frPts, singlePts, optPts.concat(frontierCurrentPortfolioCoords(apiResult)), frontierView, FRONTIER_PADDING_RATIO);

  const xS = d3.scaleLinear().domain([rMin, rMax]).range([0, pW]);
  const yS = d3.scaleLinear().domain([retMin, retMax]).range([pH, 0]);

  const svg = d3.select("#frontierChart").append("svg")
    .attr("width", "100%").attr("height", H)
    .attr("viewBox", `0 0 ${W} ${H}`)
    .attr("preserveAspectRatio", "xMidYMid meet");
  const g = svg.append("g").attr("transform", `translate(${m.left},${m.top})`);
  paintFrontierAxes(g, xS, yS, pW, pH);

  // 单资产散点（默认仅圆点；文字隐藏。hover/click/tap/键盘 显示详情，详见 §9/§10/§11）
  // K4A：tooltip / aria 只显示 normalized ticker，不播报证券 long/short name。
  renderFrontierAssetDots(g, svg, assets, xS, yS, frontierView);

  renderFrontierSeries(g, pH, fr, opts, apiResult, OPT_FULL_NAMES, xS, yS);

  renderCurrentPortfolioMarker(g, xS, yS, frontierCurrentPortfolioPoint(apiResult), el);
  paintFrontierLegendAndNote(opts, apiResult, el, W, m);

  // ── 5 类优化器：每个优化器独立分区，先文字（原理+参数）再卡片，每行最多 2 张（flex:1 自然实现）──
  // 参数设置块以 .opt-settings 内联在所在分区的「原理与参数」块（.opt-brief）内部。
  // 重绘前先采集合法当前值到草稿（保护防抖尚未保存的输入），随后 innerHTML 销毁旧 DOM。
  if (typeof captureMvSettingsDraft === 'function') captureMvSettingsDraft();
  const rcScale = RC_SPECTRUM_DOMAIN; // 固定全域 ±100%，所有 Card 共用（不按当次数据范围归一化）
  injectFrontierOptSections(buildOptSections(apiResult), apiResult, rcScale);
}

// ③④⑤ 系统固定模型设置折叠：零状态变量的纯 DOM 切换（无登录门禁，固定参数无需登录即可查看）。
// 由模板 onclick 传入 head/body id；不持久化、不触发请求、不参与 Preferences/snapshot。
function toggleModelFold(headId, bodyId) {
  const head = document.getElementById(headId);
  const body = document.getElementById(bodyId);
  if (!head || !body) return;
  body.hidden = !body.hidden;
  head.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
}

function ncoClusterCard(nco, title, color) {
  if (!nco || !nco.clusters || !nco.clusters.length) {
    return `<div class="opt-card"><h4>${title}</h4><p class="muted">⚠️ ${RZLang.t('optimization.card.empty.clusterDataUnavailable')}</p></div>`;
  }
  const cls = nco.clusters;
  // 数量 + 可数名词后缀：1 用单数版，0/2/N 用复数版（复用既有 count === 1 选择方式）。
  const clusterSuffix = RZLang.t(cls.length === 1
    ? 'optimization.card.clusterCountSuffixOne'
    : 'optimization.card.clusterCountSuffix');
  let rows = "";
  cls.forEach(c => {
    const members = c.members.map(m => weightKeyDisplayName(m)).join(', ');
    const barW = Math.round(Math.min(c.weight, 40) * 2);
    const rcVal = (c.weight != null) ? c.weight.toFixed(1) + '%' : '—';
    // 簇行没有风险贡献（只有簇权重）→ 用既有中性灰，不参与色谱、不伪造风险含义。
    rows += `<tr><td>${members}</td><td class="num">${rcVal}</td><td><span class="opt-bar" style="width:${barW}px;background:${RC_SPECTRUM_MISSING}"></span></td></tr>`;
  });
  return `<div class="opt-card" style="border-top:2px solid ${color}"><h4>${title}${RZLang.t('optimization.card.clusterCountOpen')}${cls.length}${clusterSuffix}</h4>
    <div class="opt-stats"><span>${RZLang.t('optimization.card.metric.annualizedReturn')} <b>${nco.return}%</b></span><span>${RZLang.t('optimization.card.metric.volatility')} <b>${nco.volatility}%</b></span><span>${RZLang.t('optimization.card.metric.sharpeRatio')} <b>${nco.sharpe == null ? '—' : nco.sharpe}</b></span></div>
    <div class="opt-wt-inner"><table class="opt-wt-table"><thead><tr><th>${RZLang.t('optimization.card.column.clusterMembers')}</th><th style="text-align:right">${RZLang.t('optimization.card.column.clusterWeight')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

// NCO 聚类结果区：仅当后端返回有效 clusters 时才渲染，独立成区、不进入「优化组合」共享 grid。
function ncoClusterSectionHtml(apiResult) {
  if (apiResult.nco && Array.isArray(apiResult.nco.clusters) && apiResult.nco.clusters.length > 0) {
    return '<h4 class="optimization-subsection-heading" data-i18n="optimization.nco.clusterResults.title">' + RZLang.t('optimization.nco.clusterResults.title') + '</h4><div class="opt-row">' + ncoClusterCard(apiResult.nco, '③ ' + RZLang.t('optimization.card.title.ncoClusterAllocation'), '#6f97c4') + '</div>';
  }
  return '';
}

function optCard(optObj, title, color, rcScale) {
  // 失败 / 未运行的 run 由后端以空 weights + 零值占位（_wt 空卡）。空 weights 才判空；
  // return === 0 但权重非空是合法的零收益组合，仍按正常卡片显示。
  if (!optObj || optObj.return == null
      || (optObj.weights && Object.keys(optObj.weights).length === 0)) {
    return `<div class="opt-card"><h4>${title}</h4><p class="muted">⚠️ ${RZLang.t('optimization.card.empty.failedOrNoData')}</p></div>`;
  }
  const rc = optObj.risk_contrib || {};
  const entries = Object.entries(optObj.weights || {}).sort((a, b) => b[1] - a[1]);
  let rows = "";
  entries.forEach(([t, w]) => {
    const nm = weightKeyDisplayName(t);
    const barW = Math.round(Math.min(w, 40) * 2);
    const rcVal = (rc[t] != null) ? ((rc[t] < 0 ? '−' : '') + Math.abs(rc[t]).toFixed(1) + '%') : '—';
    // Bar：长度仍只由组合权重决定（算法不变），填充色来自风险贡献固定五档色标（全域 ±100%，全优化器共用）；列序为 证券 → 权重 → Bar → 风险贡献。
    const rcColor = riskContributionColor(rc[t], rcScale) || RC_SPECTRUM_MISSING;
    const barAria = `${nm}${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.card.column.portfolioWeight')} ${w.toFixed(1)}%${RZLang.t('optimization.frontier.ariaSeparator')}${RZLang.t('optimization.card.column.riskContribution')} ${rcVal}`;
    rows += `<tr><td>${nm}</td><td class="num">${w.toFixed(1)}%</td><td><span class="opt-bar" role="img" aria-label="${barAria}" style="width:${barW}px;background:${rcColor}"></span></td><td class="num">${rcVal}</td></tr>`;
  });
  return `<div class="opt-card" style="border-top:2px solid ${color}"><h4>${title}</h4>
    <div class="opt-stats"><span>${RZLang.t('optimization.card.metric.annualizedReturn')} <b>${optObj.return}%</b></span><span>${RZLang.t('optimization.card.metric.volatility')} <b>${optObj.volatility}%</b></span><span>${RZLang.t('optimization.card.metric.sharpeRatio')} <b>${optObj.sharpe == null ? '—' : optObj.sharpe}</b></span></div>
    <div class="opt-wt-inner"><table class="opt-wt-table"><thead><tr><th>${RZLang.t('optimization.card.column.security')}</th><th style="text-align:right">${RZLang.t('optimization.card.column.portfolioWeight')}</th><th></th><th style="text-align:right">${RZLang.t('optimization.card.column.riskContribution')}</th></tr></thead><tbody>${rows}</tbody></table></div>${riskSpectrumLegendHtml()}</div>`;
}
