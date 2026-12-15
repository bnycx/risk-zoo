// current-valuation-apply.js
//
// C6A 消费者统一：/portfolio-value 当前估值结果应用（中立职责模块）。
// 自 optimization-results-ui.js 原样迁出：函数名、参数、返回值、副作用、
// DOM 写入与调用顺序一字未改；仍为经典脚本（非 module），全局函数供
// calculation-controller.js 在运行期调用。
//
// 职责边界：只做「当前估值结果 → 页面估值状态」的应用，绝不触碰优化结果区域
// （mvLastSuccessful / 优化卡片 / 有效前沿 / 报告 / AI 解释 / 设置对比）。
// 三态判据只用后端机器字段：
//   complete : valStatus==='ok' 且 total_value_usd 为有限数字 → 应用为新估值状态。
//   empty    : valStatus==='empty' → 清除状态（不触碰 historical NAV）。
//   failure  : partial / incomplete / fx_unavailable → 不更新任何估值状态，
//              保留旧成功展示（请求回显 holdings 不被当作估值 rows）。
// 本模块不形成新的业务状态或第二估值真源：rows / total / 明细缓存 /
// Treemap / 卡片状态源均为既有受控入口，本模块只协调它们。
//
// 运行期依赖（均在调用时解析，不在本文件加载时求值）：
//   全局函数：updateAssetIdentityMap / renderAssetValidations / applyRowValidationClasses /
//             setCurrentValuationCard / resetCurrentTreemapState / renderTreemapFromState /
//             applyCurrentTreemapValuation / adaptPortfolioValueResponseToCurrentValuation /
//             refreshAllCurrencyViews / resetHoldingsClientDirty /
//             applyCurrentValuationSummary（fresh / refresh 共用摘要更新函数，本文件定义）/
//             applyCurrentValuationDetail（fresh / refresh 共用详细持仓恢复函数，本文件定义）/
//             buildCurrentValuationDetailRows（fresh / refresh 共用行投影，本文件定义，与 applyCurrentValuationDetail 紧邻）/
//             renderDetailTable（详细持仓唯一渲染入口，声明于 js/holdings-detail-ui.js）/
//             dispSymbol / usdToDisplay
//             （Phase 2 起不再依赖 deriveRepGroupMap：Treemap 只消费后端 representative_projection，
//              持仓明细始终逐项显示原始 rows，正式路径不产生前端代理归并）
//   全局状态：mvHoldingDetailByTicker（声明于 js/optimization-results-ui.js，两链共享明细缓存）/
//             mvPortfolioUsdRows / mvPortfolioUsdTotal / mvPortfolioTotalDisplay /
//             window.__mvPortfolioMeta（均声明于 js/portfolio.js）
//   DOM：#sumCount（fresh 与 refresh 恢复均由 applyCurrentValuationSummary 写入，
//        与 #sumTotal 卡片、Treemap 同源同一份合法 CurrentValuationSnapshot）/
//        #outlookExpectedReturn / #outlookModelVolatility / #outlookCoverage / #outlookNote
//        （组合预期与风险 Outlook Box）**不在本文件的数据链内**：职责迁移后其唯一权威
//        来源是 Optimization 的 current_portfolio_analysis，由 optimization-results-ui.js
//        的 applyApiResult 与 portfolio.js 的 restore 失效分支调用
//        applyCurrentPortfolioOutlook 渲染；旧 Snapshot.current_portfolio_outlook 仅保留
//        兼容读取能力，更新市值成功不触碰该区域）/
//        #detailTbody（页面底部「详细持仓」表体，fresh 与 refresh 恢复均由 renderDetailTable 写入，
//        与 Treemap / 卡片 / 摘要同源同一份合法 CurrentValuationSnapshot）
// 装配顺序：必须晚于 js/optimization-results-ui.js（mvHoldingDetailByTicker 声明处），
// 早于任何运行期调用（首个调用方 calculation-controller.js 的运行期调用发生在全部
// 经典脚本加载完成后）。

// 市值展示行投影（fresh complete 分支专用）：过滤 dropped / 无 market_value_usd 的回显行，
// 产出 {ticker, shares, valueUsd, valueDisplay, weight}；顺序严格按 input.holdings。
// 不读 DOM、不重算价格 / FX、不修改入参。
function buildValuationDisplayRows(holdings) {
  return holdings
    .filter(h => h && !h.dropped && typeof h.market_value_usd === 'number')
    .map(h => ({
      ticker: h.ticker,
      shares: h.shares,
      valueUsd: h.market_value_usd,
      valueDisplay: (typeof h.market_value_display === 'number') ? h.market_value_display : h.market_value_usd,
      weight: (h.weight || 0) / 100,
    }));
}

// 逐项持仓展示字段缓存（fresh complete 分支专用）：当前价 / 币种 / 原生→USD FX。
// 键为大写 ticker；跳过 dropped / 无 ticker 的行；不修改入参。
function buildHoldingDetailMap(holdings) {
  const det = {};
  holdings.forEach(function (h) {
    if (!h || h.dropped || !h.ticker) return;
    const nat = (typeof h.market_value_native === 'number' && h.market_value_native > 0) ? h.market_value_native : null;
    const usd = (typeof h.market_value_usd === 'number') ? h.market_value_usd : null;
    det[String(h.ticker).toUpperCase()] = {
      price: (typeof h.price === 'number') ? h.price : (typeof h.native_price === 'number' ? h.native_price : null),
      currency: (typeof h.currency === 'string' && h.currency) ? h.currency : null,
      fxToUsd: (nat && usd != null) ? (usd / nat) : null,
    };
  });
  return det;
}

// empty 成功分支（自 applyValuationResult 原样移出，动作逐条未变、不新增业务判断）：
// 清除当前总额 / rows / Treemap 状态 / 卡片状态源 / client dirty，并让摘要（持仓数量与
// Outlook）与详细持仓复用 restore 链同一组函数 fail-close 为 '—' / 清空。
// 不删除、不伪造 historical NAV（NAV 域零触达，保留历史）。
function applyEmptyValuationResult() {
  mvHoldingDetailByTicker = {};
  mvPortfolioUsdRows = [];
  mvPortfolioUsdTotal = 0;
  mvPortfolioTotalDisplay = 0;
  window.__mvPortfolioMeta = { completeness: 'none', valuedCount: 0, totalCount: 0, valuationStatus: 'empty' };
  if (typeof resetCurrentTreemapState === 'function') resetCurrentTreemapState();
  if (typeof renderTreemapFromState === 'function') renderTreemapFromState();
  // 落入状态源 none（kind 仅 'snapshot' / 清除）→ 卡片 '—'；副作用（client dirty 复位）在此显式保持。
  if (typeof setCurrentValuationCard === 'function') setCurrentValuationCard('none');
  if (typeof resetHoldingsClientDirty === 'function') resetHoldingsClientDirty();
  // 摘要（持仓数量 / 组合预期与风险 Outlook）与详细持仓复用 restore 链同一组函数：
  // empty 不产生 Snapshot（后端清 CV 三列，读取侧为 format=none），无 total_count 可展示，
  // 故两者均 fail-close 为 '—' / 清空——使 fresh empty 与 restore empty 的数据型摘要与
  // 明细最终状态一致。不新增 reset 函数 / 状态机，NAV 域零触达（保留历史）。
  if (typeof applyCurrentValuationSummary === 'function') applyCurrentValuationSummary(null);
  if (typeof applyCurrentValuationDetail === 'function') applyCurrentValuationDetail(null);
}

// 阶段 C：仅计算组合市值（POST /portfolio-value）——只更新估值相关状态。
// 与 applyApiResult 的区别：绝不触碰优化结果区域（mvLastSuccessful / 优化卡片 /
// 有效前沿 / 报告 / AI 解释 / 设置对比），因此不会把「本次纯估值」伪装成「优化成功」，
// 也不会覆盖最近一次成功优化结果。
// 返回 input.valuation_status（'ok' / 'partial' / 'incomplete' / 'fx_unavailable' 等）。
// live 完整估值成功分支的 Treemap 状态应用（自 applyValuationResult 抽取，控制主函数规模）。
// Phase 2：把后端权威代理市值投影（6 键契约，同一 Snapshot 字段）一并注入 Treemap 状态，
// 供 tmExposure 持仓视图消费；适配返回 null（不完整 / FX 不可用）时不覆盖既有 state。
function applyLiveTreemapState(apiResult, holdings) {
  if (typeof applyCurrentTreemapValuation !== 'function') return;
  const cv = adaptPortfolioValueResponseToCurrentValuation(apiResult);
  if (!cv) return;
  applyCurrentTreemapValuation({
    holdings: holdings,
    currentValuation: cv,
    representativeProjection: (apiResult.representative_projection != null)
      ? apiResult.representative_projection : null,
    source: 'live_value',
  });
}

function applyValuationResult(apiResult) {
  const input = apiResult.input;
  const hasHoldings = !!(input && Array.isArray(input.holdings) && input.holdings.length);
  const valStatus = input ? (input.valuation_status || 'ok') : null;
  // J4A：纯市值路径也建立身份名称映射（幂等合并），与 /optimize 共用同一入口。
  updateAssetIdentityMap(apiResult);
  // C6A 消费者统一：三态显式分流，判据只用后端机器字段。
  //   complete : valStatus==='ok' 且 total_value_usd 为有限数字（正式 POST DTO 投影的
  //              同一个 persisted Snapshot）→ 应用为新估值状态。
  //   empty    : valStatus==='empty'（holdings 已清空、当前估值已清除、NAV 不变）→ 清除状态。
  //   failure  : partial / incomplete / fx_unavailable（failure DTO 的 input.holdings 是
  //              请求回显，无任何市值字段）→ 不更新任何估值状态，保留旧成功展示。
  const completeTotal = (input && typeof input.total_value_usd === 'number' && isFinite(input.total_value_usd))
    ? input.total_value_usd : null;
  const isComplete = (valStatus === 'ok' && hasHoldings && completeTotal != null);

  if (valStatus === 'empty') {
    // empty 成功：清除当前总额 / rows / Treemap；不删除、不伪造 historical NAV。
    applyEmptyValuationResult();
  } else if (isComplete) {
    const rows = buildValuationDisplayRows(input.holdings);
    const det = buildHoldingDetailMap(input.holdings);
    mvHoldingDetailByTicker = det;
    // C6A：明细表缓存仍来自本 DTO（与 Snapshot 同源），但不再承担 #sumTotal 真源（卡片唯一来源 = setCurrentValuationCard 的状态源）。
    mvPortfolioUsdRows = rows;
    mvPortfolioUsdTotal = completeTotal;
    mvPortfolioTotalDisplay = (typeof input.total_value === 'number') ? input.total_value : completeTotal;
    const _meta = {
      completeness: input.valuation_completeness || 'complete',
      valuedCount: input.valued_count || rows.length,
      totalCount: input.total_count || rows.length,
      valuationStatus: valStatus,
      // FX 降级时后端把 total_value_currency 明确降为 USD；明细行必须沿用该币种
      // 而不是用户选择的展示币种，避免「USD 数值 + HK$ 符号」错标。
      // 所有 DTO 路径（complete / failure / empty）均携带该键，无需 fallback。
      displayCurrency: input.total_value_currency,
    };
    window.__mvPortfolioMeta = _meta;
    // 当前总额卡片：唯一受控写入（Snapshot total USD 权威值）。
    if (typeof setCurrentValuationCard === 'function') {
      setCurrentValuationCard('snapshot', {
        totalUsd: completeTotal,
        completeness: _meta.completeness,
        valuedCount: _meta.valuedCount,
        totalCount: _meta.totalCount,
      });
    }
    // Treemap 状态必须先于 refreshAllCurrencyViews 设好：后者会同步重绘 Treemap，
    // 晚设则新 state 永不生效（原时序缺陷）。适配返回 null 时不覆盖既有 state。
    applyLiveTreemapState(apiResult, input.holdings);
    refreshAllCurrencyViews();
    // NAV 图表同日更新（fix/nav-chart-same-day-update）：complete 估值成功并已由服务端
    // 原子写入 nav_history 后，立即重新加载 NAV history 并重绘 navChart。旧实现只在页面
    // 载入（loadNavHistory）或优化成功（applyApiResult → refreshNav）时刷新，导致仅算市值、
    // 未跑优化的用户要等到次日重新载入页面才看到当天已存在的点。此处与优化成功路径对称，
    // 不阻塞、不 await（依赖 refreshNav 内部 mvNavSeq 竞态守卫），不在 failure / empty 路径触发。
    if (typeof refreshNav === 'function') {
      refreshNav();
    }
  }
  // failure（partial / incomplete / fx_unavailable）：请求回显 input.holdings 不被当作
  // 估值 rows；不清空上一份成功 currentTreemapState，不把 #sumTotal 改成 '—'，
  // 不覆盖旧成功 rows / 明细 / 卡片状态源。文案与持久化提示由 calculation-controller
  // 依据 valStatus + holdings_saved / current_valuation_saved 表达。

  // 逐项证券身份核对渲染 + 输入行高亮（与 applyApiResult 同一链路）
  renderAssetValidations(apiResult);
  applyRowValidationClasses(apiResult);

  // 持仓数量：完整估值（complete）后从后端口径更新；failure 请求回显数量不得覆盖旧显示，
  // empty 已随上方分支清空。统一交由 shared summary 函数（见 applyCurrentValuationSummary）
  // ——它与恢复链同一入口、同一份 Snapshot，因此 fresh 与 restore 显示同一合同。
  // 组合预期与风险不在本路径更新：其权威来源已迁至 Optimization 的
  // current_portfolio_analysis，更新市值成功不得恢复 / 覆盖上一次优化指标。
  if (isComplete) {
    applyCurrentValuationSummary({
      rows: input.holdings,
      total_usd: completeTotal,
      total_count: (input.total_count != null) ? input.total_count : input.holdings.length,
    });
  }
  return valStatus;
}

// 持仓数量的「fresh 与 restore 共用」摘要更新函数（C6A 消费者统一）。
//
// 正式数据语义（与产品裁决一致）：
//   - 持仓数量 / Treemap / 详细持仓来自同一份合法 CurrentValuationSnapshot；
//     本函数消费的 cv 形状与 applyCurrentTreemapValuation /
//     setCurrentValuationCardFromValuation 同源，不建立第二套近似算法、不读 DOM 文字、
//     不读用户输入 shares、不读 Optimization Draft / 历史 NAV、不调新 API。
//   - 持仓数量：按 total_count（fresh=input.total_count；refresh=derived.total_count /
//     legacy 同名字段）显示；缺字段时回退 rows.length（与既有行为一致）。
//   - 组合预期与风险（预期年化收益 / 模型波动率 / 组合覆盖率）**不属于本函数**：
//     职责迁移后其权威来源为 Optimization 的 current_portfolio_analysis，由
//     applyApiResult / restore 失效分支渲染；更新市值成功不得覆盖该区域。
//     #sumMaxWt（最大权重）已退役，由 Outlook Box 取代。
//   - total_usd 优先取权威值；legacy / 缺字段时由 valued rows 的 market_value_usd 求和
//     （与 #sumTotal 卡片 setCurrentValuationCardFromValuation 同源，不重算价格 / FX）。
//   - 缺失 / 损坏 Snapshot（cv 为 null 或不可绘制最小对象 rows:[]）→ 安全空态
//     '—'：不写部分损坏数据、不残留旧账号数据（missing / invalid / stale-failclosed 同处理）。
//
// 调用方：fresh → applyValuationResult（仅 isComplete 分支）；refresh → loadUserPortfolio
// 恢复链（与 applyCurrentTreemapValuation / setCurrentValuationCardFromValation 同处）。
// 两条链各自恰好调用一次，持仓数量与 Treemap、详细持仓同步更新、同源同值。
function applyCurrentValuationSummary(cv) {
  const elCount = document.getElementById('sumCount');
  // 不可绘制 / 缺失 / 损坏：保持安全空态（'—'），不写部分损坏数据、不残留旧账号数据。
  // 与「刷新恢复链适配」的 fail-closed 契约一致：最小对象 rows:[] 即不可绘制。
  if (!cv || typeof cv !== 'object' || !Array.isArray(cv.rows) || cv.rows.length === 0) {
    if (elCount) elCount.textContent = '—';
    applyCurrentPortfolioOutlook(null);
    return;
  }
  const rows = Array.isArray(cv.rows) ? cv.rows : [];
  // total_usd 优先取权威值；legacy / 缺字段时由 valued rows 的 market_value_usd 求和。
  let totalUsd = (typeof cv.total_usd === 'number' && isFinite(cv.total_usd) && cv.total_usd > 0) ? cv.total_usd : null;
  if (totalUsd == null) {
    let s = 0, any = false;
    for (let i = 0; i < rows.length; i++) {
      const mv = _summaryRowMarketValueUsd(rows[i]);
      if (mv != null) { s += mv; any = true; }
    }
    totalUsd = any ? s : null;
  }
  const tc = (cv.total_count != null) ? cv.total_count : rows.length;
  // i18n：#sumCount 只承载动态数字；标签由 index.html 的 .sum-label（
  // data-i18n="portfolio.summary.holdingCount"）在页面加载时按当前语言渲染。
  // 本模块绝不拼接语言相关前缀 / 量词（中文「项」不得泄漏到英文）。
  if (elCount) elCount.textContent = String(tc);
}

// restore 链的 Current Portfolio 分析恢复入口（restore 专用）。
//
// 严格复用 Current Valuation 已有的指纹语义，不新增 fingerprint 算法、不拆解指纹、
// 不比较 ticker / shares / 权重 / 价格 / 市值 / FX、不设容差：
//   publication.stale —— 后端唯一的持仓指纹比较结论（仅 format='new' 时是真源）；
//   publication.valuation.holdings_fingerprint —— 该快照自身的指纹。
// 判定「未失效」当且仅当：format='new'、stale===false、快照指纹与 Draft 分析的
// holdings_fingerprint 均为字符串且严格相等（===）。
// 其余（stale=true / stale fail-closed / 无 valuation / legacy / none / invalid /
// 指纹缺失）一律保守判为失效：宁可不显示旧数值，也不把过期分析冒充当前组合。
//
// 指纹一致性判定（纯函数，无副作用）：未失效当且仅当 format='new'、stale===false、
// 快照指纹与 Draft 分析的 holdings_fingerprint 均为字符串且严格相等（===）。
// 不新增 fingerprint 算法、不拆解指纹、不比较 ticker / shares / 权重 / 价格 / 市值 / FX、不设容差。
function currentPortfolioAnalysisMatchesSnapshot(analysis, publication) {
  const pub = (publication && typeof publication === 'object' && !Array.isArray(publication))
    ? publication : null;
  if (!pub || pub.format !== 'new' || pub.stale !== false) return false;
  const valuation = (pub.valuation && typeof pub.valuation === 'object') ? pub.valuation : null;
  const snapshotFp = (valuation && typeof valuation.holdings_fingerprint === 'string')
    ? valuation.holdings_fingerprint : null;
  const draftFp = (typeof analysis.holdings_fingerprint === 'string')
    ? analysis.holdings_fingerprint : null;
  return snapshotFp !== null && draftFp !== null && draftFp === snapshotFp;
}

// 失效 → 置位现有 mvHoldingsChangedAfterRun（不新增 restore 专用 dirty 变量），
// 由 applyCurrentPortfolioOutlook 与 frontierCurrentPortfolioPoint 消费同一状态。
// 无分析结果（旧 Draft / 首次使用）不置位任何状态，只把指标区落回「运行优化获取」。
// 有效恢复（匹配且当前页面无真实未保存编辑）→ 复位由旧组合切换留下的失效标记，
// 使切回匹配组合时指标区与 Current Portfolio marker 一并重建；不匹配 / 真实 dirty
// 一律保留或置位标记，维持 fail-closed。source / basis marker 门禁已在更上游
// （plDraftSourceMatches / 后端 _project_frontier）通过，此处只复用现有两个门禁。
function applyRestoreCurrentPortfolioAnalysis(draftResult, publication) {
  const analysis = (draftResult && typeof draftResult === 'object'
    && draftResult.current_portfolio_analysis
    && typeof draftResult.current_portfolio_analysis === 'object')
    ? draftResult.current_portfolio_analysis : null;
  if (!analysis) {
    applyCurrentPortfolioOutlook(null);
    return false;
  }
  if (currentPortfolioAnalysisMatchesSnapshot(analysis, publication)) {
    const noClientDirty = (typeof isHoldingsClientDirty === 'function') && !isHoldingsClientDirty();
    if (noClientDirty && typeof mvHoldingsChangedAfterRun !== 'undefined') {
      mvHoldingsChangedAfterRun = false;
    }
    return false;
  }
  if (typeof mvHoldingsChangedAfterRun !== 'undefined') mvHoldingsChangedAfterRun = true;
  return true;
}

// applyApiResult 入口的 Current Portfolio 分析同步（fresh / restore 共用，唯一接线点）。
//
// 指标区与 frontier marker 读同一个 current_portfolio_analysis 对象（fresh = /optimize
// 响应字段，restore = Optimization Draft 投影），不二次请求、不二次计算、不写
// Current Valuation Snapshot / publication；旧 current_portfolio_outlook 不作 fallback。
// 调用时机只需早于指标区与 marker 取值：下游 renderMvDiagnostics 只负责渲染、不改变
// 分析有效性；mvHoldingsChangedAfterRun 的清除点为：本函数的 fresh 成功分支，以及
// applyRestoreCurrentPortfolioAnalysis 的「快照匹配且无真实 dirty」有效恢复分支。
// 图表重绘、view 切换与 Tab 切换均不清除（'old' 的指纹裁决结果由 restore 入口给出）。
// 无分析字段（旧 Draft / 本次分析不可用）→ 指标区落入「运行优化获取」。
function syncApiResultCurrentPortfolioAnalysis(apiResult, diagState) {
  const st = (apiResult && apiResult.optimization_status) || '';
  const ok = (st === 'success' || st === 'constraint_boundary');
  if (diagState === 'fresh' && ok && typeof mvHoldingsChangedAfterRun !== 'undefined') {
    mvHoldingsChangedAfterRun = false;
  }
  if (ok && typeof applyCurrentPortfolioOutlook === 'function') {
    // 本轮 /optimize 成功响应：analysis 缺失时按「是否跑过组合分析」分派提示。
    // 现成信号 = currentTreemapState.hasDrawableValue（calculation-controller.js 已用同判据），
    // 不新增后端字段 / 状态机。首次加载 / 刷新仍由各自的 applyCurrentPortfolioOutlook(null)
    // 落回原「运行优化获取」（无 context，见下）。
    const hasValuation = !!(typeof currentTreemapState !== 'undefined'
      && currentTreemapState && currentTreemapState.hasDrawableValue === true);
    applyCurrentPortfolioOutlook(apiResult.current_portfolio_analysis,
      { afterOptimize: diagState === 'fresh', hasValuation: hasValuation });
  }
}

// 组合分析 Tab「组合预期与风险」三指标 Box（Portfolio Outlook）渲染。
//
// 数据来源（职责迁移后唯一权威）：Optimisation 的 current_portfolio_analysis——
// fresh 取自 /optimize 响应同名字段，restore 取自 Optimization Draft 投影的同名字段。
// 两者都由 build_current_portfolio_analysis 在优化链内调 compute_current_portfolio_outlook
// 恰好一次产出；本区域只做格式化，不重算、不调优化器 / 有效前沿 / max-sharpe。
// 旧 CurrentValuationSnapshot.current_portfolio_outlook 仅保留兼容读取能力，
// 不再是本区域的新展示来源。
//
// 四态（判据只用现有状态：mvHoldingsChangedAfterRun + analysis 是否存在，
// 不新增状态变量 / 提示机制 / 变更检测）。显示合同：只有 C 显示三行指标；
// A / B / E 一律隐藏整个指标区，只留一行说明，不保留 '—' 或部分指标。
//   A. mvHoldingsChangedAfterRun === true → 指标区隐藏 + holdingsChanged 提示（不显示旧值）。
//   B. 未失效但无 analysis（旧 Draft / 尚未运行优化）→ 指标区隐藏，按 context 分派：
//      非本轮优化响应（首次加载 / 刷新 / restore）仍为 runOptimization；本轮优化后且
//      未跑过组合分析 → runValuationFirst；本轮优化后且跑过但计算失败 → computationFailed。
//   C. 未失效且 analysis 状态为 ok（无说明文案）→ 按下方既有百分比格式显示三指标，说明行隐藏。
//   E. analysis 状态为具体不可生成原因（共同历史不足 / 无可计算持仓 / 历史不可用 /
//      计算失败）→ 指标区隐藏 + 对应原因说明行（不显示部分指标）。
//
// 三指标口径（与后端 compute_current_portfolio_outlook 契约一致）：
//   - 预期年化收益 expected_annual_return：无 override 时为历史月度收益样本均值 ×12；
//     本次 /optimize 带收益 override 时取与求解器共用的 mu_effective_annual（小数比率）。
//   - 模型波动率 model_volatility：Ledoit-Wolf 月度协方差 ×12 后年化、取根号（小数比率）。
//   - 组合覆盖率 portfolio_coverage：合格市值 / 成功估值市值（市值加权，小数比率）。
// fail-closed：不建立第二套近似算法、不读 DOM 文字、不读用户输入、不调优化 / 历史 API。

// B 态说明 key 分派（顶层纯函数，抽自 applyCurrentPortfolioOutlook 以控制其圈复杂度）：
// 失效态最优先；本轮优化后按「是否跑过组合分析」分二态，其余保持原「运行优化获取」。
function outlookMissingNoteKey(invalidated, context) {
  if (invalidated) return 'portfolio.outlook.holdingsChanged';
  if (context && context.afterOptimize) {
    return context.hasValuation
      ? 'portfolio.outlook.computationFailed'
      : 'portfolio.outlook.runValuationFirst';
  }
  return 'portfolio.outlook.runOptimization';
}

function applyCurrentPortfolioOutlook(analysis, context) {
  const elExp = document.getElementById('outlookExpectedReturn');
  const elVol = document.getElementById('outlookModelVolatility');
  const elCov = document.getElementById('outlookCoverage');
  const elNote = document.getElementById('outlookNote');
  // 指标区整块显隐：只有 C（完整有效结果）显示三行指标；A / B / E 整块隐藏，
  // 只留一行说明，避免三行 '—' 或部分指标被误读为「已获得有效 Portfolio Outlook」。
  // 指标容器无 id，沿用卡片容器 #portfolioOutlook 的稳定类名定位；无 querySelector
  // 的裁剪环境返回 null，此时不切换（不新建节点、不加 id）。
  const elMetrics = (typeof document.querySelector === 'function')
    ? document.querySelector('.portfolio-outlook .outlook-metrics')
    : null;
  const invalidated = (typeof mvHoldingsChangedAfterRun !== 'undefined')
    && mvHoldingsChangedAfterRun === true;
  const setNote = (key) => {
    if (!elNote) return;
    elNote.textContent = RZLang.t(key);
    elNote.hidden = false;
  };
  // A / B：没有可信数值 → 指标区整块隐藏，说明行给出唯一原因（失效优先于「未运行」）。
  if (invalidated || !analysis || typeof analysis !== 'object' || Array.isArray(analysis)) {
    if (elMetrics) elMetrics.hidden = true;
    if (elExp) elExp.textContent = '—';
    if (elVol) elVol.textContent = '—';
    if (elCov) elCov.textContent = '—';
    // B 态三态分派交由 outlookMissingNoteKey（失效优先 → 本轮优化后二态 → 原文案）。
    setNote(outlookMissingNoteKey(invalidated, context));
    return;
  }
  // C：百分比格式化（小数比率 → 百分比，2 位小数）；非有限 / null → '—'。
  const pct = (v) => fmtStatPercent(v);
  // 状态说明（仅 null 状态给出解释；ok / 未知状态隐藏）：文案由 outlookNoteText 产出，
  // 有说明即为 E（结果不完整）→ 指标区整块隐藏，只显示一行原因，不残留部分指标。
  const note = outlookNoteText(analysis);
  if (elMetrics) elMetrics.hidden = note != null;
  if (elExp) elExp.textContent = pct(analysis.expected_annual_return);
  if (elVol) elVol.textContent = pct(analysis.model_volatility);
  if (elCov) elCov.textContent = pct(analysis.portfolio_coverage);
  if (elNote) {
    elNote.textContent = note || '';
    elNote.hidden = note == null;
  }
}

// Outlook 说明行文案（自 applyCurrentPortfolioOutlook 抽取的纯状态文案函数）：
// 只按 status 选择既有 i18n 文案，并在「共同历史不足」时附实际共同月份数（语言中立后缀）；
// 无对应状态（ok / 未知）→ 返回 null，由调用方据此置空并隐藏说明行。
// 不触碰 DOM、不新增状态、不改文案、不改百分比格式、不改 null 显示 '—' 的合同。
function outlookNoteText(ol) {
  const status = ol.status;
  let key = null;
  if (status === 'insufficient_common_history') key = 'portfolio.outlook.insufficientCommonHistory';
  else if (status === 'no_eligible_holdings') key = 'portfolio.outlook.noEligibleHoldings';
  else if (status === 'data_unavailable' || status === 'computation_failed') key = 'portfolio.outlook.dataUnavailable';
  if (!key) return null;
  let txt = RZLang.t(key);
  if (status === 'insufficient_common_history' && typeof ol.common_months === 'number') {
    txt += ' (' + ol.common_months + ' / 120)';
  }
  return txt;
}

// 详细持仓（页面底部「详细持仓」表）的「fresh 与 refresh 共用」恢复函数（C6A 消费者统一）。
//
// 正式数据语义（与 applyCurrentValuationSummary / applyCurrentTreemapValuation 同源）：
//   - 详细持仓必须来自当前页面实际展示的同一份合法 CurrentValuationSnapshot；
//     refresh 经 current valuation publication 的 read-adapter 产出的 adaptedCv（rows 形状与 fresh POST DTO
//     投影一致：ticker / shares / market_value_usd / price / currency(=settlement_currency) /
//     fx_to_usd 均被 adapter 透传），不建立第二套近似渲染逻辑、不读输入持仓表、不读
//     Optimization Draft、不读 DOM 文字。
//   - 行投影（buildCurrentValuationDetailRows）与 fresh 完全共用：本函数只把 adaptedCv.rows
//     投影回 mvPortfolioUsdRows / mvHoldingDetailByTicker 状态（与 fresh applyValuationResult
//     同形状），再由 renderDetailTable 渲染——不复制行构造（appendHoldingsMemberRow 仍是
//     唯一渲染入口）。该状态回填也使 refresh 后的币种切换（refreshAllCurrencyViews →
//     renderPortfolioDisplay）能正确重绘明细。
//   - Snapshot 不持久化 weight（与 fresh POST DTO 一致）→ 必须派生
//     weight = market_value_usd / total_usd（fresh 同源：h.weight/100 即 mv/total）。
//   - 市值展示值：优先取 market_value_display（legacy 携带）；否则回退 market_value_usd
//     （= USD 原值，new-format adapter 恒置 display 为 null，与 fresh valueDisplay 回退一致）；
//     FX 就绪后由 refreshAllCurrencyViews → renderPortfolioDisplay 统一按展示币种重绘。
//   - total_usd 优先取权威值；legacy / 缺字段时由 valued rows 的 market_value_usd 求和
//     （与 applyCurrentValuationSummary 同源回退），不重算价格 / FX。
//   - fail-closed：adaptedCv 为 null / 无 drawable rows / 无权威 total → 安全空态
//     （detailTbody 清空，估值状态归零），不残留旧账号 / 旧成功 Snapshot 的明细（与摘要、
//     Treemap 同处理）。stale new（指纹不匹配但旧 Snapshot 可绘制）→ 渲染旧 Snapshot 行，
//     不混入当前输入表新持仓（契约：旧成功 Snapshot 继续展示）。
//
// 调用方：fresh → applyValuationResult（isComplete 分支经 refreshAllCurrencyViews →
//         renderPortfolioDisplay 渲染，状态由本文件同形状填充）；refresh → loadUserPortfolio
//         恢复链（与 applyCurrentTreemapValuation / setCurrentValuationCardFromValuation /
//         applyCurrentValuationSummary 同处）。
// total_usd 解析（applyCurrentValuationDetail 抽取）：优先取权威值；legacy / 缺字段时
// 由 valued rows 的 market_value_usd 求和（同源回退）。纯函数：无 DOM / 日志 / 网络 /
// 全局可变状态，不修改输入；缺失值、零值、非有限值处理、求和顺序与字段优先级逐字不变。
function resolveCurrentValuationTotalUsd(cv) {
  const authoritative = (cv && typeof cv.total_usd === 'number' && isFinite(cv.total_usd) && cv.total_usd > 0) ? cv.total_usd : null;
  if (authoritative != null) return authoritative;
  let s = 0, any = false;
  const rs = (cv && Array.isArray(cv.rows)) ? cv.rows : [];
  for (let i = 0; i < rs.length; i++) {
    const mv = (rs[i] && typeof rs[i].market_value_usd === 'number') ? rs[i].market_value_usd : null;
    if (mv != null) { s += mv; any = true; }
  }
  return any ? s : null;
}

// FX 未就绪暂缓首绘后的补绘触发：rows 就绪后必须主动补一次，否则 FX 极速失败时
// portfolio.js:413 的 refreshAllCurrencyViews 已在 rows 填充前跑完，明细永久空白。
function triggerDeferredRepaint() {
  if (typeof refreshAllCurrencyViews === 'function') refreshAllCurrencyViews();
}

function applyCurrentValuationDetail(cv, deferFirstRender) {
  const elTbody = (typeof document !== 'undefined') ? document.getElementById('detailTbody') : null;
  const totalUsd = resolveCurrentValuationTotalUsd(cv);
  const drawable = !!(cv && Array.isArray(cv.rows) && cv.rows.length > 0 && totalUsd != null);
  // 不可绘制 / 缺失 / 损坏 / stale-without-valuation：清空明细表，进入安全空态，不残留旧内容。
  if (!drawable) {
    mvPortfolioUsdRows = [];
    mvHoldingDetailByTicker = {};
    mvPortfolioUsdTotal = 0;
    mvPortfolioTotalDisplay = 0;
    if (typeof window !== 'undefined') {
      window.__mvPortfolioMeta = { completeness: 'none', valuedCount: 0, totalCount: 0, valuationStatus: 'empty' };
    }
    if (elTbody) elTbody.innerHTML = '';
    return;
  }
  // 投影 adaptedCv.rows → 与 fresh applyValuationResult 同形状的估值状态（mvPortfolioUsdRows / 明细缓存）。
  const snapRows = cv.rows;
  const drows = snapRows
    .filter(function (r) { return r && typeof r.market_value_usd === 'number'; })
    .map(function (r) {
      return {
        ticker: r.ticker,
        shares: r.shares,
        valueUsd: r.market_value_usd,
        valueDisplay: (typeof r.market_value_display === 'number') ? r.market_value_display
                      : (typeof r.market_value_usd === 'number' ? r.market_value_usd : 0),
        weight: (totalUsd && r.market_value_usd != null) ? (r.market_value_usd / totalUsd) : 0,
      };
    });
  const det = {};
  snapRows.forEach(function (r) {
    if (!r || !r.ticker) return;
    det[String(r.ticker).toUpperCase()] = {
      price: (typeof r.price === 'number') ? r.price : null,
      currency: (typeof r.currency === 'string' && r.currency) ? r.currency : null,
      fxToUsd: (typeof r.fx_to_usd === 'number') ? r.fx_to_usd : null,
    };
  });
  mvPortfolioUsdRows = drows;
  mvHoldingDetailByTicker = det;
  mvPortfolioUsdTotal = totalUsd;
  mvPortfolioTotalDisplay = totalUsd;
  if (typeof window !== 'undefined') {
    window.__mvPortfolioMeta = {
      completeness: cv.completeness || 'complete',
      valuedCount: drows.length,
      totalCount: (cv.total_count != null) ? cv.total_count : drows.length,
      valuationStatus: 'ok',
      // Snapshot 是 USD 权威值，new-format adapter 的 display 恒为 null；
      // 客户端 FX 不可用时行值就是 USD，绝不标成用户选择的展示币种。
      displayCurrency: 'USD',
    };
  }
  // 详细持仓的实际渲染：本函数把 adaptedCv.rows 投影回填为 mvPortfolioUsdRows /
  // mvHoldingDetailByTicker 状态（与 fresh applyValuationResult 同形状），并直接调用
  // renderDetailTable 完成页面底部「详细持仓」表渲染（与 fresh 共用同一投影
  // buildCurrentValuationDetailRows / 同一渲染入口 renderDetailTable），从而修复
  // 「刷新后详细持仓消失」。refreshAllCurrencyViews → renderPortfolioDisplay 在 FX 就绪后
  // 沿既有链路按展示币种重绘同一份状态（renderPortfolioDisplay 读取已就绪的
  // mvPortfolioUsdRows，不重复投影），二者同源同入口、无第二套近似逻辑。
  if (deferFirstRender) return triggerDeferredRepaint();
  if (typeof renderDetailTable === 'function') {
    const rows = (typeof buildCurrentValuationDetailRows === 'function') ? buildCurrentValuationDetailRows() : [];
    const useFx = !!(typeof mvFx !== 'undefined' && mvFx && mvFx.available);
    const tot = useFx ? usdToDisplay(mvPortfolioUsdTotal)
                      : (isFinite(mvPortfolioTotalDisplay) ? mvPortfolioTotalDisplay : mvPortfolioUsdTotal);
    // Phase 2：持仓明细始终逐项显示原始 rows（原始 ticker / 原始市值），不按代理关系合并行。
    renderDetailTable(rows, tot, {});
  }
}

// 用 USD 基准重算当前组合展示（明细 / Treemap），由当前估值状态投影详细持仓表行
// （fresh 与 refresh 恢复共用同一投影，保证同源同序）。读取 mvPortfolioUsdRows（每行
// {ticker, shares, valueUsd, valueDisplay, weight}）+ mvHoldingDetailByTicker（price /
// currency / fxToUsd 缓存）+ 当前展示货币上下文。不复制行渲染逻辑（renderDetailTable /
// appendHoldingsMemberRow 仍是唯一渲染入口）。本函数自 portfolio.js 迁来，与
// applyCurrentValuationDetail 紧邻（两链共用同一投影来源）。
function buildCurrentValuationDetailRows() {
  if (!mvPortfolioUsdRows || !mvPortfolioUsdRows.length) return [];
  const useFx = !!(mvFx && mvFx.available);
  // FX 不可用时：行值不是客户端折算结果，币种必须以状态源记录的后端有效币种为准。
  // 后端降级为 USD 时明确用 US$，后端仍以展示币种给值时沿用 dispSymbol()。
  const meta = (typeof window !== 'undefined' && window.__mvPortfolioMeta) ? window.__mvPortfolioMeta : null;
  const targetCur = (typeof mvDisplayCurrency !== 'undefined') ? mvDisplayCurrency : 'USD';
  const sym = (!useFx && meta && meta.displayCurrency === 'USD' && targetCur !== 'USD')
    ? 'US$' : dispSymbol();
  const detCache = (typeof mvHoldingDetailByTicker !== 'undefined' && mvHoldingDetailByTicker) ? mvHoldingDetailByTicker : null;
  return mvPortfolioUsdRows.map(function (d) {
    const v = useFx ? usdToDisplay(d.valueUsd) : d.valueDisplay;
    const det = detCache ? detCache[String(d.ticker).toUpperCase()] : null;
    return {
      ticker: d.ticker,
      shares: d.shares,
      price: det ? det.price : null,
      currency: det ? det.currency : null,
      fxToUsd: det ? det.fxToUsd : null,
      value: v,
      weight: d.weight,
      unitLabel: sym,
    };
  }).sort(function (a, b) { return b.value - a.value; });
}

// 仅纳入「已估值」行的市值（有限非负 market_value_usd 且非 dropped）；
// 与 fresh 路径既有正式过滤规则（!h.dropped && typeof h.market_value_usd==='number'）一致。
function _summaryRowMarketValueUsd(r) {
  if (!r || typeof r !== 'object' || r.dropped) return null;
  const mv = r.market_value_usd;
  if (typeof mv === 'number' && isFinite(mv) && mv >= 0) return mv;
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// 当前组合年初至今表现（#portfolioYtd）渲染：只负责把 /portfolio-ytd 响应映射到
// 三个指标节点 + 说明节点，不重算、不触碰估值卡片 / Treemap / #sumNote。
// 百分比统一走 fmtStatPercent（null/NaN/Infinity → '—'，不伪造 0）；
// 状态按 complete / partial / insufficient_data / data_unavailable / invalid_request 分流。
// ═══════════════════════════════════════════════════════════════════════════
function applyPortfolioYtd(result) {
  const elRet = document.getElementById('ytdReturn');
  const elVol = document.getElementById('ytdVolatility');
  const elCov = document.getElementById('ytdCoverage');
  const elNote = document.getElementById('ytdNote');
  const unavailable = (typeof result === 'object' && result != null)
    ? result.status === 'data_unavailable' || result.status === 'invalid_request'
    : true;
  // 不可用：三个指标回落 '—'，说明行给出「暂时无法获取数据」；不影响估值。
  if (unavailable) {
    if (elRet) elRet.textContent = '—';
    if (elVol) elVol.textContent = '—';
    if (elCov) elCov.textContent = '—';
    if (elNote) { elNote.textContent = RZLang.t('portfolio.ytd.unavailable'); elNote.hidden = false; }
    return;
  }
  const insufficient = result.status === 'insufficient_data';
  const text = (v) => (typeof v === 'number' && isFinite(v)) ? fmtStatPercent(v) : RZLang.t('portfolio.ytd.insufficientData');
  // insufficient_data：缺失指标显示「数据不足」；后端仍提供的覆盖率按百分比正常显示。
  if (elRet) elRet.textContent = insufficient ? RZLang.t('portfolio.ytd.insufficientData') : text(result.ytd_return);
  if (elVol) elVol.textContent = insufficient ? RZLang.t('portfolio.ytd.insufficientData') : text(result.ytd_annualized_volatility);
  if (elCov) elCov.textContent = text(result.coverage);
  if (elNote) {
    const cov = (typeof result.coverage === 'number' && isFinite(result.coverage)) ? fmtStatPercent(result.coverage) : '';
    elNote.textContent = insufficient && cov ? cov : '';
    elNote.hidden = elNote.textContent === '';
  }
}
