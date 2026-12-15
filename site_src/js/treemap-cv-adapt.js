// treemap-cv-adapt.js
// ─────────────────────────────────────────────────────────────
// Treemap 的 Current Valuation 数据适配层（纯转换职责）。
//
// 本文件自 treemap-ui.js 迁出，承载「把外部估值数据适配为 Treemap 模型接受的
// current_valuation 形状」的全部职责，与渲染 / 状态写入 / DOM 彻底解耦。
//
// 形式约束（生产文件，经典 <script>，非 ESM / 非 IIFE）：
//   - 仅顶层 function 声明；不在加载期执行任何代码、不读 DOM / 网络 / localStorage、
//     不写任何全局状态、不向 window 注册命名空间。
//   - 全部为纯函数：相同入参必得相同出参（含入参不可变），零副作用。
//
// 加载顺序（页面契约，见 public/index.html）：
//   current-valuation-apply.js → treemap-cv-adapt.js → treemap-ui.js → draft-view-ui.js
//   本文件必须在 treemap-ui.js 之前加载；current-valuation-apply.js 运行时调用
//   adaptPortfolioValueResponseToCurrentValuation，portfolio.js 运行时调用
//   adaptCurrentValuationPublication，二者均为本文件导出的全局函数。
//
// 函数清单：
//   marketValuePair(h)
//   mapLiveHoldingToTreemapRow(h)
//   adaptPortfolioValueResponseToCurrentValuation(apiResult)
//   buildNewFormatPublicationState(publication)
//   adaptCurrentValuationPublication(publication)
//   mapSnapshotRowsToTreemapRows(rows)
// ─────────────────────────────────────────────────────────────

// 单持仓的 native / USD 市值对（纯转换）。native 仅在为正有限数时取用，否则 null；
// usd 仅在为有限数时取用，否则 null。零副作用、不读任何外部状态。
function marketValuePair(h) { return { nat: (typeof h.market_value_native === 'number' && h.market_value_native > 0) ? h.market_value_native : null, usd: (typeof h.market_value_usd === 'number') ? h.market_value_usd : null }; }

// live /portfolio-value 响应中单个 holding → Treemap 行的纯映射（map 回调本体）。
// 只读 h 自身字段，缺失一律显式 null（与 build_current_valuation._first() 语义一致），
// 绝不按 ticker / 币种 / 名称推断 exchange。fx_to_usd 由 marketValuePair 的 nat/usd 推导。
// valuation_status 统一标 'valued'（仅含有限非负市值、未 dropped 的行进入本映射）。
function mapLiveHoldingToTreemapRow(h) {
  const { nat, usd } = marketValuePair(h);
  return {
    ticker: h.ticker != null ? h.ticker : null,
    raw_ticker: h.raw_ticker != null ? h.raw_ticker : (h.ticker != null ? h.ticker : null),
    shares: h.shares != null ? h.shares : null,
    market_value_usd: h.market_value_usd,
    market_value_display: (typeof h.market_value_display === 'number') ? h.market_value_display : h.market_value_usd,
    price: (typeof h.price === 'number') ? h.price : (typeof h.native_price === 'number' ? h.native_price : null),
    currency: (typeof h.currency === 'string' && h.currency) ? h.currency : null,
    fx_to_usd: (nat && usd != null) ? (usd / nat) : null,
    price_as_of: h.price_as_of != null ? h.price_as_of : null,
    valuation_status: 'valued',
    // 身份字段族：与 build_current_valuation.rows[] 逐字段对齐（live / refresh 同一契约）。
    // 只读透传 input.holdings 已有值，缺失 → 显式 null，不做任何推断。
    normalized_ticker: h.normalized_ticker != null ? h.normalized_ticker : null,
    resolved_ticker: h.resolved_ticker != null ? h.resolved_ticker : null,
    name: h.name != null ? h.name : null,
    exchange: h.exchange != null ? h.exchange : null,
    exchange_label: h.exchange_label != null ? h.exchange_label : null,
    quote_type: h.quote_type != null ? h.quote_type : null,
    native_currency: h.native_currency != null ? h.native_currency : null,
    // 行业暴露切片（路线 B）：live 响应 input.holdings[i].sector_breakdown 透传。
    // 经 makeDisplayRow 进入 currentTreemapState.treemapRows，供阶段 II 切片聚合消费。
    sector_breakdown: (h.sector_breakdown != null ? h.sector_breakdown : null),
  };
}

// 适配 live /portfolio-value 响应为模型接受的 current_valuation 形状。
// 后端 live 响应行（input.holdings）携带 market_value_usd / weight / currency 等，
// 但无 valuation_status 逐行标记；此处统一标 valuation_status='valued'（仅含有限非负市值、
// 未 dropped 的行），并填充模型所需的 raw_ticker / market_value_display / price / currency /
// fx_to_usd / price_as_of 字段。完全失败（incomplete / fx_unavailable）整体返回 null，
// 调用方据此不覆盖既有状态（避免一次失败计算抹掉有效当前估值）。
//
// 身份字段族（normalized_ticker / resolved_ticker / name / exchange / exchange_label /
// quote_type / native_currency）必须来自 input.holdings 已有值，缺失一律显式 null，
// 绝不按 ticker / 币种 / 名称推断 exchange。本适配器此前只挑了 11 个市值字段，
// 导致 live 行丢 exchange，而 refresh 链拿到完整身份 → 同一份估值在 live 后
// listingMarket 全落 MISSING（「缺失/未提供」）、刷新后才正常；此处补齐即修复点。
//
// 形状边界（如实契约，禁止误读为 live / refresh 同形）：本函数产出 18 键，
// mapSnapshotRowsToTreemapRows 产出 14 键——GET 侧不携带身份字段族与 name。
// 当前唯一实际消费者 listingMarket 只读 exchange（两路都有），故无可见分叉；
// 新增消费者若依赖 GET 侧缺失的键，会静默取不到值（不是 null 占位），必须显式
// 扩展 GET 映射，不得假定两路同形。
function adaptPortfolioValueResponseToCurrentValuation(apiResult) {
  if (!apiResult || typeof apiResult !== 'object') return null;
  const input = apiResult.input;
  if (!input || typeof input !== 'object') return null;
  const valStatus = input.valuation_status || 'ok';
  const failStates = ['incomplete', 'fx_unavailable'];
  if (failStates.indexOf(valStatus) >= 0) return null;
  const holdings = Array.isArray(input.holdings) ? input.holdings : [];
  const rows = holdings
    .filter(function (h) {
      return h && !h.dropped && typeof h.market_value_usd === 'number'
             && isFinite(h.market_value_usd) && h.market_value_usd >= 0;
    })
    .map(mapLiveHoldingToTreemapRow);
  if (!rows.length) return null;
  const totalCount = input.total_count != null ? input.total_count : holdings.length;
  let completeness;
  if (valStatus === 'ok') completeness = 'complete';
  else if (valStatus === 'partial') completeness = (rows.length === totalCount ? 'complete' : 'partial');
  else completeness = 'partial';
  return {
    rows: rows,
    stale: false,
    saved_at: null,
    valued_at: null,
    canonical_currency: null,
    total_count: totalCount,
    completeness: completeness,
    // 组合分析第四张 Treemap（个股敞口）：live 响应的顶层 fund_top_holdings 原样透传。
    // 键存在 = 已识别为基金（空数组 = 基金但无数据）；键不存在 = 非基金。
    fund_top_holdings: (apiResult.fund_top_holdings != null) ? apiResult.fund_top_holdings : null,
  };
}

// 把 GET /portfolio 的 current_valuation_publication（C5A/C5B-1 发布层产物）在
// format==='new' 时的分支合成为 applyCurrentTreemapValuation 可消费的 currentValuation。
// 五态语义中的第 1/2 态（fresh new / stale new）在此实现；其余格式分支由
// adaptCurrentValuationPublication 统一收口。纯转换、零副作用。
//
// 字段映射（新 Snapshot Row → 现有 Treemap 输入）见 adaptCurrentValuationPublication 文档。
// 顶层映射：stale / saved_at / valued_at(valuation.calculated_at) / canonical_currency='USD'
//   / total_count(derived.total_count) / completeness(derived.completeness)
//   / rows / unavailableReason=null。
// stale new 且无 valuation（fail-closed）→ 最小不可绘制对象 {stale:true, rows:[], unavailableReason:'stale'}。
// fresh new 要求 valuation + derived 合法；否则（含 stale 但缺 valuation）降级为上述最小对象或回退 legacy。
function buildNewFormatPublicationState(publication) {
  var valuation = (publication.valuation && typeof publication.valuation === 'object')
    ? publication.valuation : null;
  var derived = (publication.derived && typeof publication.derived === 'object')
    ? publication.derived : null;
  // stale new：后端已发布旧成功 Snapshot 数据（指纹不匹配）→ 继续映射 Rows，
  // stale:true 传达「持仓已变更」；无 valuation（fail-closed）→ 不可绘制降级。
  if (publication.stale === true && !valuation) {
    return { stale: true, rows: [], unavailableReason: 'stale' };
  }
  // fresh new 要求 valuation + derived 合法；缺失一律安全空态。
  if (!valuation || !derived) {
    if (publication.stale === true) {
      return { stale: true, rows: [], unavailableReason: 'stale' };
    }
    return null;
  }
  var mappedRows = mapSnapshotRowsToTreemapRows(valuation.rows);
  return {
    stale: publication.stale === true,
    saved_at: (publication.saved_at != null) ? publication.saved_at : null,
    valued_at: (valuation.calculated_at != null) ? valuation.calculated_at : null,
    canonical_currency: 'USD',
    // C6A 消费者统一：透传 Snapshot USD 权威总值（total_market_value_usd），
    // 供 #sumTotal 卡片状态源 setCurrentValuationCardFromValuation 消费；
    // stale new 时 valuation 仍是上一次成功 Snapshot，其 total 同样透传
    // （契约：stale 时卡片继续显示旧成功 Snapshot total）。不改变 Treemap 派生。
    total_usd: Number.isFinite(valuation.total_market_value_usd)
      ? valuation.total_market_value_usd : null,
    total_count: (derived.total_count != null) ? derived.total_count : mappedRows.length,
    completeness: (derived.completeness != null) ? derived.completeness : 'partial',
    // Phase 2：代理市值投影同属 CurrentValuationSnapshot，随 publication.valuation 持久化；
    // 恢复链与 fresh 响应取得同一对象、同一数值（6 键契约），供 tmExposure 持仓视图消费。
    // 旧 publication 缺字段 ⇒ undefined，由状态层 resolveTreemapRepresentativeProjection
    // 统一归一为 null（单一归一化点，本适配器不引入第二个判定分支）。
    representative_projection: valuation.representative_projection,
    // 组合分析第四张 Treemap（个股敞口）：基金前十大持仓随 Snapshot 顶层持久化，
    // 与 representative_projection 同一透传层级。旧 publication 缺字段 ⇒ undefined，
    // 由状态层 resolveTreemapFundTopHoldings 统一归一为 {}；基金身份另由行内 quote_type 判定。
    fund_top_holdings: valuation.fund_top_holdings,
    rows: mappedRows,
    unavailableReason: null,
  };
}

// C5B-2：统一数据编排器 Publication 适配器
// ═════════════════════════════════════
// 把 GET /portfolio 的 current_valuation_publication（C5A/C5B-1 发布层产物）适配为
// applyCurrentTreemapValuation 可消费的 currentValuation 形状。五态语义严格按规格：
//   1. fresh new : format==='new' && stale===false && valuation/derived 合法
//        → 合成为现有 Treemap 输入（ticker 映射见下），market_value_display 一律 null
//          （fresh-new 依赖 FX 折算展示，不使用后端预计算 display）。
//   2. stale new : format==='new' && stale===true
//        → C6A-3A4A 收口（产品裁决）：publication.valuation 携带上一次完整成功
//          Snapshot 原样数据时，继续映射其 Rows（同一映射口径）并保留 stale:true ——
//          旧估值数据照常绘制，绝不与当前 holdings 混算；Snapshot 自带 shares/市值，
//          行 shares 一律取 Snapshot Row 自身。fail-closed（valuation 缺失，无法判定
//          匹配状态）→ 维持最小不可绘制对象 {stale:true, rows:[], unavailableReason:'stale'}。
//   3. legacy    : format==='legacy'
//        → 最小不可绘制对象 {stale:true, rows:[], unavailableReason:'stale'}（要求重估）。
//   4. none      : format==='none'
//        → 返回 null（renderTreemapFromState 显示「暂未计算组合市值」）；
//          不使用历史 optimization result 代替。
//   5. invalid   : format==='invalid'
//        → 最小不可绘制对象 {stale:false, rows:[], unavailableReason:'invalid'}；
//          不暴露内部错误文本。
//   6. 缺失 / 结构非法（无 format、未知 format、fresh new 但 valuation/derived 缺失）：
//        → null（安全空态）；不抛导致页面恢复中断的异常。
//
// 纯转换：零副作用、不读 DOM / 网络 / localStorage、不重算价格 / FX / 市值 / total。
// 字段映射（新 Snapshot Row → 现有 Treemap 输入）：
//   ticker          = normalized_ticker ∥ resolved_ticker ∥ raw_ticker
//   raw_ticker      = raw_ticker
//   shares          = shares
//   market_value_usd= market_value_usd
//   market_value_display = null
//   valuation_status= valuation_status
//   drop_reason     = drop_reason
//   price           = price
//   currency        = settlement_currency
//   fx_to_usd       = fx_to_usd
//   price_as_of     = price_as_of
//   exchange        = exchange
//   sector_breakdown= sector_breakdown
// 顶层映射：stale / saved_at / valued_at(valuation.calculated_at) / canonical_currency='USD'
//   / total_count(derived.total_count) / completeness(derived.completeness)
//   / rows / unavailableReason=null。
function adaptCurrentValuationPublication(publication) {
  // 6. publication 缺失或结构非法 → 安全空态，不抛异常、不中断恢复。
  if (!publication || typeof publication !== 'object' || Array.isArray(publication)
      || typeof publication.format !== 'string') {
    return null;
  }

  var fmt = publication.format;

  // 3. legacy：不发布旧数据，要求重估。
  if (fmt === 'legacy') {
    return { stale: true, rows: [], unavailableReason: 'stale' };
  }
  // 4. none：返回 null（renderTreemapFromState → 「暂未计算组合市值」）。
  if (fmt === 'none') {
    return null;
  }
  // 5. invalid：最小不可绘制对象（不暴露内部错误文本）。
  if (fmt === 'invalid') {
    return { stale: false, rows: [], unavailableReason: 'invalid' };
  }
  // 1. fresh new / stale new（共享同一 Rows 映射口径）→ 委托 buildNewFormatPublicationState。
  if (fmt === 'new') {
    return buildNewFormatPublicationState(publication);
  }
  // 未知 format → 安全空态，不中断恢复。
  return null;
}

// Snapshot Rows → 现有 Treemap 输入行的字段映射（纯转换）：只读行对象自身字段，
// 缺省一律 null；非对象行跳过；非数组入参视为空集；输出顺序与输入严格一致。
// 不读 publication 顶层、不调用 RZLang.t、不计算价格 / FX / 市值。
function mapSnapshotRowsToTreemapRows(rows) {
  var srcRows = Array.isArray(rows) ? rows : [];
  var mappedRows = [];
  for (var i = 0; i < srcRows.length; i++) {
    var r = srcRows[i];
    if (!r || typeof r !== 'object') continue;
    var ticker = (r.normalized_ticker != null) ? r.normalized_ticker
      : ((r.resolved_ticker != null) ? r.resolved_ticker
         : ((r.raw_ticker != null) ? r.raw_ticker : null));
    mappedRows.push({
      ticker: ticker,
      raw_ticker: (r.raw_ticker != null) ? r.raw_ticker : null,
      shares: (r.shares != null) ? r.shares : null,
      market_value_usd: (r.market_value_usd != null) ? r.market_value_usd : null,
      market_value_display: null,
      valuation_status: (r.valuation_status != null) ? r.valuation_status : null,
      drop_reason: (r.drop_reason != null) ? r.drop_reason : null,
      price: (r.price != null) ? r.price : null,
      currency: (r.settlement_currency != null) ? r.settlement_currency : null,
      fx_to_usd: (r.fx_to_usd != null) ? r.fx_to_usd : null,
      price_as_of: (r.price_as_of != null) ? r.price_as_of : null,
      exchange: (r.exchange != null) ? r.exchange : null,
      // 基金类型判定（第四张图「个股敞口」）：Snapshot 行已含 quote_type，只透传不推断。
      quote_type: (r.quote_type != null) ? r.quote_type : null,
      sector_breakdown: (r.sector_breakdown != null) ? r.sector_breakdown : null,
    });
  }
  return mappedRows;
}
