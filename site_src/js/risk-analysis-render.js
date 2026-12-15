// public/js/risk-analysis-render.js
//
// 风险分析表格渲染层（从 risk-analysis-ui.js 拆出，逐字行为等价）。
// 纯 DOM 构建：接收注入的文案 / 格式化 / DOM helper，不读共享状态、不发请求。
// 由 risk-analysis-ui.js 以 RZRiskRenderers.createRiskRenderers(deps) 装配。
(function (global) {
  'use strict';
  // 注入依赖（由 createRiskRenderers 一次性设置；渲染函数直接读闭包变量）。
  var t, langIsZh, fmtPct, fmtNum, cell, clear, appendDashes, appendPct,
    appendPlain, appendSigma, sampleStatusLabel, $;

  // 样本子行统一口径：日期是价格起止日，计数是日收益观测数（价格数−1）。
  function sampleSpanParts(row, zh) {
    var seg = [];
    var start = row && (row.sample_start || row.start);
    var asOf = row && row.as_of;
    if (start && asOf) {
      seg.push((zh ? '价格区间 ' : 'Price span ') + start + ' – ' + asOf);
    } else if (asOf) {
      seg.push((zh ? '截至价格日 ' : 'Price as of ') + asOf);
    }
    if (row && typeof row.observations === 'number' && row.observations > 0) {
      seg.push((zh ? '日收益 ' : 'Return obs ') + row.observations + (zh ? ' 个' : ''));
    }
    return seg;
  }

  function sampleCell(row) {
    var td = document.createElement('td');
    var label = document.createElement('span');
    label.className = 'risk-sample-label';
    // 单标的 sample_status=unavailable：显示资产级不可用文案（区别于 insufficient_data，二者不混用）
    label.textContent = (row && row.sample_status === 'unavailable')
      ? t('portfolio.risk.assets.unavailable')
      : sampleStatusLabel(row && row.sample_status);
    td.appendChild(label);
    var seg = sampleSpanParts(row, langIsZh());
    if (seg.length) {
      var sub = document.createElement('span');
      sub.className = 'risk-sample-sub';
      sub.textContent = seg.join(' · ');
      td.appendChild(sub);
    }
    return td;
  }

  // 最大回撤区间单元格：日期区间为主文本，持续天数为次要文本（不重复回撤百分比，
  // 相邻「最大回撤」列已有数值）。缺失（旧 Draft / 无有效回撤 / 该行指标不可用）
  // 一律「—」，不推导、不补默认值。

  function periodCell(metrics) {
    var td = document.createElement('td');
    var peak = metrics && metrics.maximum_drawdown_peak_date;
    var trough = metrics && metrics.maximum_drawdown_trough_date;
    var days = metrics && metrics.maximum_drawdown_duration_days;
    if (!peak || !trough || typeof days !== 'number' || !isFinite(days)) {
      td.textContent = '—';
      return td;
    }
    td.appendChild(document.createTextNode(peak + ' → ' + trough));
    var sub = document.createElement('span');
    sub.className = 'risk-sample-sub';
    sub.textContent = days + (langIsZh() ? ' 天' : ' days');
    td.appendChild(sub);
    return td;
  }

  // ── 渲染：顶部数据说明 ─────────────────────────────────────────────────────
  // 聚合样本口径：最早起点 / 最晚截止 / 最长观测序列 / 最差样本状态。
  // 各行样本口径可能不同，顶部给出「最宽区间 + 最差状态」，逐行精确值留在样本列。
  var STATUS_RANK = { complete_10y: 0, shorter_than_10y: 1, insufficient_data: 2, unavailable: 3 };

  function aggregateSample(data) {
    var rows = [];
    if (data && data.vix) rows.push(data.vix);
    if (data && Array.isArray(data.assets)) rows = rows.concat(data.assets);
    var start = null, asOf = null, obs = 0, worst = null, worstRank = -1;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (!r) continue;
      if (r.sample_start && (!start || r.sample_start < start)) start = r.sample_start;
      if (r.as_of && (!asOf || r.as_of > asOf)) asOf = r.as_of;
      if (typeof r.observations === 'number' && r.observations > obs) obs = r.observations;
      var rk = STATUS_RANK[r.sample_status];
      if (rk !== undefined && rk > worstRank) { worstRank = rk; worst = r.sample_status; }
    }
    return { start: start, as_of: asOf, observations: obs, status: worst };
  }

  // Crypto 范围说明（产品裁决，第二批次）：这是**产品范围说明**而非动态错误
  // 提示——「加密货币暂不参与风险分析」说明本功能的能力边界，因此不依赖
  // excluded_crypto 是否存在：新计算、Draft 恢复（旧 Draft 无该字段）、空数组
  // 一律显示。渲染入口与新计算/Draft 恢复共用（renderSampleInfo），天然不重复；
  // 全 Crypto 错误原因仍由 status 行单独承担（fetchRisk 400 分支）。

  function renderSampleInfo(data) {
    var el = $('riskSampleInfo');
    if (!el) return;
    var parts = [];
    parts.push(t('portfolio.risk.cryptoExcluded'));
    if (data && typeof data.history_years === 'number') {
      parts.push(t('portfolio.risk.factHistory') + '：' + data.history_years + (langIsZh() ? ' 年' : 'y'));
    }
    if (data && data.required_vintage) {
      parts.push(t('portfolio.risk.factCacheVintage') + '：' + data.required_vintage);
    }
    if (data && typeof data.min_observations === 'number') {
      parts.push(t('portfolio.risk.factMinObs') + '：' + data.min_observations + (langIsZh() ? ' 日' : 'd'));
    }
    var agg = aggregateSample(data);
    if (agg.status) parts.push(t('portfolio.risk.assets.colSample') + '：' + sampleStatusLabel(agg.status));
    parts = parts.concat(sampleSpanParts(agg, langIsZh()));
    if (parts.length) {
      el.textContent = parts.join(' · ');
      // 澄清：聚合样本的三项（最早起点 / 最晚截止 / 最长观测）可能来自不同标的，
      // 不代表某一行的真实样本；见 portfolio.risk.historyNote。
      var coverage = document.createElement('div');
      coverage.className = 'risk-sample-coverage';
      coverage.textContent = t('portfolio.risk.historyNote');
      el.appendChild(coverage);
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }

  // ── 渲染：VIX 风险环境（上行冲击，非 VaR / 非回撤） ─────────────────────────

  function renderVix(row) {
    var body = $('riskVixBody');
    var empty = $('riskVixEmpty');
    if (!body || !empty) return;
    clear(body);
    if (!row) { empty.textContent = t('portfolio.risk.empty'); empty.hidden = false; return; }
    if (row.status === 'unavailable') {
      empty.textContent = t('portfolio.risk.vix.unavailable');
      empty.hidden = false;
      return;
    }
    empty.hidden = true;
    var tr = document.createElement('tr');
    // 分析标的（第一列）：数据合同仍是原始 ticker `^VIX`，只在展示层映射为面向用户的
    // `VIX`；精确匹配，不对其他 ticker 普遍剥离前缀。
    tr.appendChild(cell(row.ticker === '^VIX' ? 'VIX' : (row.ticker || '—')));
    var m = row.metrics;
    if (row.status === 'ok' && m) {
      // 典型日涨跌幅 = median(|日收益|)：与普通持仓表同一定义、同一百分比格式
      appendPct(tr, m.typical_daily_move);
      appendPct(tr, m.daily_volatility);
      appendPct(tr, m.annualized_volatility);
      appendPct(tr, m.upward_quantile_95);
      appendPct(tr, m.upward_quantile_99);
      appendPct(tr, m.upper_tail_mean_95);
      appendPct(tr, m.upper_tail_mean_99);
      appendSigma(tr, m.three_sigma_up_count, m.three_sigma_up_frequency);
      appendPct(tr, m.best_daily_return);
      appendPct(tr, m.maximum_drawup);
      appendPlain(tr, m.skewness);
      appendPlain(tr, m.excess_kurtosis);
    } else {
      appendDashes(tr, 12); // insufficient_data：12 个指标占位（标的与样本由两侧固定）
    }
    tr.appendChild(sampleCell(row)); // 样本（最后一列：状态 · 价格区间 · 日收益观测数）
    body.appendChild(tr);
  }

  // ── 渲染：持仓风险分析（下行侧，含 VaR / CVaR / 回撤） ─────────────────────
  // 极端尾部提示元素：不在 index.html 静态写入（避免改动登记文件行数），
  // 由 JS 在持仓盒内、表格 scroll 容器之前动态创建一次（使用现有 risk-box-note 样式）。
  function createRiskRenderers(d) {
    t = d.t; langIsZh = d.langIsZh; fmtPct = d.fmtPct; fmtNum = d.fmtNum;
    cell = d.cell; clear = d.clear; appendDashes = d.appendDashes; appendPct = d.appendPct;
    appendPlain = d.appendPlain; appendSigma = d.appendSigma;
    sampleStatusLabel = d.sampleStatusLabel; $ = d.$;
    return { sampleCell: sampleCell, periodCell: periodCell,
      aggregateSample: aggregateSample, renderSampleInfo: renderSampleInfo,
      renderVix: renderVix };
  }
  global.RZRiskRenderers = { createRiskRenderers: createRiskRenderers };
})(typeof window !== 'undefined' ? window : globalThis);
