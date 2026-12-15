// public/js/treemap-state.js
//
// Treemap 专属状态模型与纯转换函数（阶段 I 第一批，修复轮）。
//
// 职责（严格限定）：
//   - 定义 currentTreemapState 的纯数据结构。
//   - 由当前 holdings + 当前 current_valuation 安全对齐并派生 Treemap rows。
//   - 分类 valued / unavailable / missing / orphan / duplicate / ambiguous / stale 状态。
//   - 提供整体 replace / reset 接口。
//
// 边界（强制）：
//   - 只接受单个 options 对象 { holdings, currentValuation }；绝不接受 data.result /
//     result.input.holdings / optimization result / optimization weights / historical snapshot。
//   - 不调用 renderTreemap / setTotalValueCard / NAV / 任何 DOM 写入 / 网络 / Firebase /
//     localStorage / sessionStorage。
//   - 不重算 holdings fingerprint；stale 完全由后端 current_valuation.stale 决定。
//   - 本批不接入任何页面生产路径（刷新 / 实时计算）。
//
// 兼容性：classic script（无 ES module / 框架 / 构建工具 / 新依赖）。
//   顶层 function / var 声明在浏览器与 vm 沙箱中均成为全局可访问。

var currentTreemapState = null;

function createEmptyTreemapState() {
  return {
    holdings: [],
    valuedRows: [],
    unavailableRows: [],
    orphanRows: [],
    treemapRows: [],
    completeness: 'none',
    valuedCount: 0,
    totalCount: 0,
    valuedAt: null,
    savedAt: null,
    canonicalCurrency: null,
    stale: false,
    hasDrawableValue: false,
    source: 'none',
    // C5B-2：不可绘制原因（stale / invalid / none 三态区分）。由 buildCurrentTreemapState
    // 从 currentValuation.unavailableReason 透传；默认 null（fresh / legacy / 空值沿用既有提示）。
    // 不得使用泛化字段名 reason。
    unavailableReason: null,
    diagnostics: [],
    // Phase 2：后端权威代理市值投影（representative_market_value_projection 6 键契约）。
    // fresh 由 options.representativeProjection 注入，restore 由 currentValuation.representative_projection
    // 透传；缺字段 / 非对象 → 恒为 null（Treemap 走原始 rows 逐项展示，不做代理归并）。
    // 本状态层只持有该对象，绝不解析 representative_links，也绝不重算
    // original_to_effective / effective_market_values / members_by_effective。
    representativeProjection: null,
    // 基金前十大持仓（组合分析「个股敞口」第四张 Treemap 的展示输入）。
    // fresh 由 options.fundTopHoldings 注入，restore 由 currentValuation.fund_top_holdings
    // 透传；缺字段 / 非对象 → 空对象。本状态层只持有该对象，不解析 symbol、不做权重归一、
    // 不计算个股敞口（聚合在展示层），也绝不据此修改 rows / weight / 市值。
    fundTopHoldings: {}
  };
}

// 无业务推断的 ticker 匹配键：仅 String / trim / upper，不做港股补零 / 市场后缀补全 /
// BRK 点号转换等 canonicalization。仅用于把后端已返回的 ticker 做大小写/空白对齐。
function treemapTickerKey(t) {
  if (t == null) return null;
  if (typeof t !== 'string') t = String(t);
  var s = t.trim().toUpperCase();
  return s.length ? s : null;
}

function isFiniteNonNeg(n) {
  return typeof n === 'number' && isFinite(n) && n >= 0;
}

function isValuedRow(row) {
  return !!row && row.valuation_status === 'valued' && isFiniteNonNeg(row.market_value_usd);
}

function shallowHolding(h) {
  if (!h || typeof h !== 'object') return null;
  return {
    ticker: h.ticker != null ? h.ticker : null,
    shares: h.shares != null ? h.shares : null
  };
}

function makeUnavailable(ticker, shares, reason, valuationStatus, holding) {
  return {
    ticker: ticker != null ? ticker : null,
    shares: shares != null ? shares : null,
    reason: reason,
    valuationStatus: valuationStatus != null ? valuationStatus : null,
    holding: holding != null ? shallowHolding(holding) : null
  };
}

function makeDisplayRow(row) {
  return {
    ticker: row.ticker != null ? row.ticker : null,
    rawTicker: row.raw_ticker != null ? row.raw_ticker : (row.ticker != null ? row.ticker : null),
    shares: row.shares != null ? row.shares : null,
    valueUsd: row.market_value_usd != null ? row.market_value_usd : null,
    valueDisplay: row.market_value_display != null ? row.market_value_display : null,
    weight: 0,
    valuationStatus: row.valuation_status != null ? row.valuation_status : null,
    price: row.price != null ? row.price : null,
    currency: row.currency != null ? row.currency : null,
    fxToUsd: row.fx_to_usd != null ? row.fx_to_usd : null,
    priceAsOf: row.price_as_of != null ? row.price_as_of : null,
    // 上市市场分类唯一输入：后端 valuation rows 已下发（portfolio_repository 身份字段）。
    // 只透传 exchange；exchangeLabel 无任何运行时消费点，不得进入 treemapRows。
    exchange: row.exchange != null ? row.exchange : null,
    // 基金类型判定唯一输入（第四张图「个股敞口」）：后端 valuation rows 已下发 quote_type。
    // 只透传、不推断；缺失 → null（该行按普通证券处理，权重直接进入个股节点）。
    quote_type: row.quote_type != null ? row.quote_type : null,
    // 行业暴露切片（路线 B）：后端 current_valuation.rows[].sector_breakdown 透传。
    // 只读透传，不改值；缺失/异常 → null。下游 buildSectorExposureSlices（阶段 II）
    // 消费此字段做临时切片聚合，本状态层不展开、不守恒计算。
    sector_breakdown: row.sector_breakdown != null ? row.sector_breakdown : null,
    source: 'current_valuation'
  };
}

// 由已估值展示行重新派生 weight（不信任历史 weight）：三轮扫描——先求和、再判定可绘制、
// 最后按 total 归一化写回 row.weight。current 与 stale 两条链共用同一规则，避免第二套
// 近似实现：两者对同一组行必须产出完全相同的权重。
//   - total=0 时 drawable 必为 false → 所有 weight=0（不伪报 partial）；
//   - 不四舍五入、不改变行顺序、原地写 row.weight。
// 返回是否可绘制（存在有限非负且 >0 的市值）。
function deriveTreemapRowWeights(rows) {
  var total = 0;
  for (var i = 0; i < rows.length; i++) {
    var mv = rows[i].valueUsd;
    if (isFiniteNonNeg(mv)) total += mv;
  }
  var drawable = false;
  for (var j = 0; j < rows.length; j++) {
    var mv2 = rows[j].valueUsd;
    if (isFiniteNonNeg(mv2) && mv2 > 0) { drawable = true; break; }
  }
  for (var w = 0; w < rows.length; w++) {
    var mw = rows[w].valueUsd;
    rows[w].weight = (drawable && isFiniteNonNeg(mw)) ? (mw / total) : 0;
  }
  return drawable;
}

// 构建 Treemap 状态。唯一允许签名：buildCurrentTreemapState({ holdings, currentValuation })。
//
// 参数形状守卫（纯模型边界，一致选择“抛错”而非静默空状态）：
//   - 顶层参数必须是单个对象；数组 / null / undefined / 基本类型 → TypeError，
//     避免被误当成合法调用后产出看似正常却错误的状态。
//   - 若误把 current_valuation 对象本身当作 options 传入（顶层带 rows/stale/canonical_currency
//     但缺 holdings/currentValuation 键） → TypeError，明确是调用方形状错误。
//   缺失字段采用默认值：holdings 缺省 []，currentValuation 缺省 null（由后续 null 分支处理）。
// C6A-3A4A 收口（产品裁决）：stale 不再隐藏估值区域。上一次完整成功 Snapshot
// 的 Rows 原样映射为展示行——总市值 / Treemap / 权重 / 明细全部来自 Snapshot
// 自身（行 shares 一律取 Snapshot Row 的 shares），绝不与当前 holdings 做
// ticker 对齐、混算或用当前 shares 重算旧 Snapshot。「持仓已变更」由
// state.stale=true 传达，渲染层据此叠加持久提示。
// 独立函数：避免 buildCurrentTreemapState 超 Code Health critical 阈值（256>250）。
function buildStaleTreemapState(state, cv, hs) {
  state.source = 'stale';
  state.completeness = 'stale';
  var staleSrc = Array.isArray(cv.rows) ? cv.rows : [];
  var staleValued = [];
  for (var si = 0; si < staleSrc.length; si++) {
    var srow = staleSrc[si];
    if (isValuedRow(srow)) staleValued.push(makeDisplayRow(srow));
  }
  // 旧 Snapshot 的权重规则与 current 链完全相同（deriveTreemapRowWeights）。
  var staleDrawable = deriveTreemapRowWeights(staleValued);
  state.valuedRows = staleValued;
  state.treemapRows = staleValued;
  state.valuedCount = staleValued.length;
  state.hasDrawableValue = staleDrawable;
  // 旧 Snapshot 本身不可绘制（无 Rows / 全未估值 / 全零市值）→ 维持原不可绘制降级。
  if (!staleDrawable) {
    for (var js = 0; js < hs.length; js++) {
      var h1 = hs[js];
      state.unavailableRows.push(makeUnavailable(h1 && h1.ticker, h1 && h1.shares, 'stale_valuation', null, h1));
    }
    state.treemapRows = [];
    state.valuedRows = [];
    state.valuedCount = 0;
  }
  return state;
}

// (a)+(b)：holding ticker 键收集 + 重复键检测 + 每条 valuation row 的候选 holding 集合。
//   - ticker key 规则不变（treemapTickerKey：仅 String / trim / upper，无 canonicalization）。
//   - 所有同键 holding 均标记 duplicate，均无资格认领 row。
//   - row 的 ticker 与 raw_ticker 两键并集去重；仅非重复 holding 参与。
//   - holdings 与 valuation rows 的遍历顺序、候选去重顺序均与原实现一致。
function buildRowCandidateHoldings(hs, rows) {
  var holdingKeyByIndex = [];
  var keyCount = {};
  for (var hi = 0; hi < hs.length; hi++) {
    var hk = treemapTickerKey(hs[hi] && hs[hi].ticker);
    holdingKeyByIndex.push(hk);
    if (hk != null) keyCount[hk] = (keyCount[hk] || 0) + 1;
  }
  var isDuplicateHolding = [];
  for (var hi2 = 0; hi2 < holdingKeyByIndex.length; hi2++) {
    var k2 = holdingKeyByIndex[hi2];
    isDuplicateHolding.push(k2 != null && keyCount[k2] > 1);
  }
  var rowCandidateHoldings = [];
  for (var r = 0; r < rows.length; r++) {
    var row = rows[r];
    if (!row || typeof row !== 'object') { rowCandidateHoldings.push([]); continue; }
    var ck = treemapTickerKey(row.ticker);
    var rk = treemapTickerKey(row.raw_ticker);
    var cand = [];
    for (var hi3 = 0; hi3 < hs.length; hi3++) {
      if (isDuplicateHolding[hi3]) continue;
      var hkey = holdingKeyByIndex[hi3];
      if (hkey != null && (hkey === ck || hkey === rk)) cand.push(hi3);
    }
    rowCandidateHoldings.push(cand);
  }
  return {
    holdingKeyByIndex: holdingKeyByIndex,
    isDuplicateHolding: isDuplicateHolding,
    rowCandidateHoldings: rowCandidateHoldings
  };
}

// (d) 按 holding 聚合 singleMatch，确定一对一（每个 holding 最多一条 row）：
//   - duplicate holding → duplicate_holding（无资格认领 row）；
//   - 0 条匹配 row → missing_valuation_row；
//   - 多条匹配 row → ambiguous_valuation（fail closed，全部排除，不擅自选第一条）；
//   - 唯一匹配 row 已估值 → valued 展示行；否则 invalid_market_value / unvalued。
// 展示行顺序严格按 holdings 遍历顺序；unavailable / diagnostics 的 push 顺序与原实现一致。
function applyMatchedValuationRows(state, hs, rows, ctx, singleMatch) {
  var holdingToRows = {};
  for (var r3 in singleMatch) {
    if (!Object.prototype.hasOwnProperty.call(singleMatch, r3)) continue;
    var ri = Number(r3);
    var hi4 = singleMatch[ri];
    if (holdingToRows[hi4] == null) holdingToRows[hi4] = [];
    holdingToRows[hi4].push(ri);
  }
  var valuedDisplay = [];
  for (var hi5 = 0; hi5 < hs.length; hi5++) {
    var h = hs[hi5];
    var hk5 = ctx.holdingKeyByIndex[hi5];
    if (ctx.isDuplicateHolding[hi5]) {
      state.unavailableRows.push(makeUnavailable(h && h.ticker, h && h.shares, 'duplicate_holding', null, h));
      state.diagnostics.push({ type: 'duplicate_holding', ticker: hk5 });
      continue;
    }
    var matchedRows = holdingToRows[hi5];
    if (matchedRows == null) {
      state.unavailableRows.push(makeUnavailable(h && h.ticker, h && h.shares, 'missing_valuation_row', null, h));
      state.diagnostics.push({ type: 'missing_valuation_row', ticker: hk5 });
      continue;
    }
    if (matchedRows.length > 1) {
      state.unavailableRows.push(makeUnavailable(h && h.ticker, h && h.shares, 'ambiguous_valuation', null, h));
      state.diagnostics.push({ type: 'ambiguous_valuation', ticker: hk5 });
      continue;
    }
    var rIdx = matchedRows[0];
    var vrow = rows[rIdx];
    if (isValuedRow(vrow)) {
      valuedDisplay.push(makeDisplayRow(vrow));
    } else {
      var reason = (vrow.valuation_status === 'valued') ? 'invalid_market_value' : 'unvalued';
      state.unavailableRows.push(makeUnavailable(h && h.ticker, h && h.shares, reason, vrow.valuation_status, h));
    }
  }
  return valuedDisplay;
}

// (e) orphan 输出（仅 0 候选的 row；ambiguous_cross_key 与 ambiguous_valuation 关联 row 不在此列）。
// 遍历顺序沿用 orphanRowIndexes 的键枚举顺序，与原实现一致。
function pushOrphanValuationRows(state, rows, orphanRowIndexes) {
  for (var ro in orphanRowIndexes) {
    if (!Object.prototype.hasOwnProperty.call(orphanRowIndexes, ro)) continue;
    var oi = Number(ro);
    var orow = rows[oi];
    if (!orow || typeof orow !== 'object') continue;
    state.orphanRows.push({
      ticker: orow.ticker != null ? orow.ticker : (orow.raw_ticker != null ? orow.raw_ticker : null),
      rawTicker: orow.raw_ticker != null ? orow.raw_ticker : null,
      shares: orow.shares != null ? orow.shares : null,
      valueUsd: orow.market_value_usd != null ? orow.market_value_usd : null,
      valuationStatus: orow.valuation_status != null ? orow.valuation_status : null,
      reason: 'orphan_valuation_row'
    });
  }
}

// (g) completeness 以实际对齐结果为主派生；与后端 count / completeness 不一致仅记录诊断。
// 诊断顺序：zero_valued_total → count_mismatch → completeness_mismatch（与原实现一致）。
function finalizeTreemapCompleteness(state, cv, hasDrawableValue) {
  if (state.valuedCount === 0) {
    state.completeness = 'none';
  } else if (state.valuedCount === state.totalCount && state.totalCount > 0) {
    state.completeness = 'complete';
  } else {
    state.completeness = 'partial';
  }
  if (state.valuedCount > 0 && !hasDrawableValue) {
    state.diagnostics.push({ type: 'zero_valued_total' });
  }
  if (cv.total_count != null && cv.total_count !== state.totalCount) {
    state.diagnostics.push({
      type: 'count_mismatch',
      backend_total_count: cv.total_count,
      aligned_total_count: state.totalCount
    });
  }
  if (cv.completeness != null && cv.completeness !== state.completeness) {
    state.diagnostics.push({
      type: 'completeness_mismatch',
      backend_completeness: cv.completeness,
      derived_completeness: state.completeness
    });
  }
}

// options 形状校验（buildCurrentTreemapState 抽取）：在任何 state 构造、副作用或字段
// 读取之前执行；异常类型、完整消息、检查顺序与第一个失败对象逐字保持；不规范化输入、
// 不补默认值。仅完成校验，返回 undefined。
function assertTreemapStateOptions(options) {
  if (options == null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(
      'invalid_arguments: buildCurrentTreemapState expects a single options object { holdings, currentValuation }'
    );
  }
  var looksLikeCv =
    ('rows' in options) || ('stale' in options) || ('canonical_currency' in options);
  var hasOptionsShape = ('holdings' in options) || ('currentValuation' in options);
  if (looksLikeCv && !hasOptionsShape) {
    throw new TypeError(
      'invalid_arguments: passed a current_valuation object instead of options { holdings, currentValuation }'
    );
  }
}

// Phase 2：解析后端权威代理市值投影（唯一来源，单次计算发生在后端）。
//   来源优先级：fresh = options.representativeProjection；restore = currentValuation.representative_projection。
//   缺失 / 非对象 / 数组 → 明确 null（调用方按原始 rows 逐项展示，不做任何代理归并）。
//   本函数不解析 representative_links、不重算 original_to_effective / effective_market_values /
//   members_by_effective：投影只透传，不派生。
function resolveTreemapRepresentativeProjection(options, cv) {
  var raw = (options.representativeProjection != null)
    ? options.representativeProjection
    : ((cv && cv.representative_projection != null) ? cv.representative_projection : null);
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw;
}

// 基金前十大持仓解析（展示输入，唯一来源）。
//   来源优先级：fresh = options.fundTopHoldings；restore = currentValuation.fund_top_holdings。
//   缺失 / 非对象 / 数组 → 空对象（展示层把全部基金权重计入「其他」，不联网补抓）。
//   本函数不解析 symbol、不做权重归一、不计算敞口：只透传后端已归一的数据。
function resolveTreemapFundTopHoldings(options, cv) {
  var raw = (options.fundTopHoldings != null)
    ? options.fundTopHoldings
    : ((cv && cv.fund_top_holdings != null) ? cv.fund_top_holdings : null);
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw;
}

function buildCurrentTreemapState(options) {
  assertTreemapStateOptions(options);

  var state = createEmptyTreemapState();
  var hs = Array.isArray(options.holdings) ? options.holdings : [];
  var cv = (options.currentValuation != null &&
            typeof options.currentValuation === 'object' &&
            !Array.isArray(options.currentValuation))
           ? options.currentValuation : null;
  state.representativeProjection = resolveTreemapRepresentativeProjection(options, cv);
  state.fundTopHoldings = resolveTreemapFundTopHoldings(options, cv);

  // 复制 holdings 身份（浅拷贝，不修改输入）。
  state.holdings = hs.map(function (h) { return shallowHolding(h); });
  state.totalCount = hs.length;

  // 1) current_valuation 为 null：所有 holdings 进入 unavailable，不读取任何历史优化数据。
  if (!cv) {
    state.source = 'none';
    state.stale = false;
    state.completeness = 'none';
    for (var i = 0; i < hs.length; i++) {
      var h0 = hs[i];
      state.unavailableRows.push(makeUnavailable(h0 && h0.ticker, h0 && h0.shares, 'no_current_valuation', null, h0));
    }
    return state;
  }

  // stale 完全由后端字段决定；为 true 时不继续 row 对齐、不使用任何旧市值。
  state.stale = cv.stale === true;
  state.savedAt = cv.saved_at != null ? cv.saved_at : null;
  state.valuedAt = cv.valued_at != null ? cv.valued_at : null;
  state.canonicalCurrency = cv.canonical_currency != null ? cv.canonical_currency : null;
  // C5B-2：透传不可绘制原因（stale / invalid）。stale-new / invalid 适配器在此注入，
  // 渲染门控据此区分 stale / invalid / none 三种提示，不得把 invalid/stale 显示为 none。
  state.unavailableReason = (cv && cv.unavailableReason != null) ? cv.unavailableReason : null;

  if (state.stale) {
    // C6A-3A4A 收口（产品裁决）：stale 不再隐藏估值区域，继续绘制上一次完整成功 Snapshot 的 Rows。
    return buildStaleTreemapState(state, cv, hs);
  }

  state.source = 'current_valuation';

  // 一对一分配：
  //   - 每个 holding 最多认领一个 valuation row
  //   - 每个 valuation row 最多被一个 holding 认领
  //   - 同一 row 不得同时进入 treemapRows 和 orphanRows
  //   - ambiguous row 不得被当成 orphan
  var rows = Array.isArray(cv.rows) ? cv.rows : [];

  var ctx = buildRowCandidateHoldings(hs, rows);

  // (c) 分类 row：0 候选 → orphan；1 候选 → singleMatch；>1 候选 → ambiguous_cross_key（不分配）。
  var singleMatch = {}; // rowIndex -> holdingIndex
  var orphanRowIndexes = {};
  for (var r2 = 0; r2 < rows.length; r2++) {
    var c = ctx.rowCandidateHoldings[r2];
    if (c.length === 0) {
      orphanRowIndexes[r2] = true;
      var orow0 = rows[r2];
      var ot = orow0 && (orow0.ticker != null ? orow0.ticker : orow0.raw_ticker);
      state.diagnostics.push({ type: 'orphan_valuation_row', ticker: treemapTickerKey(ot) });
    } else if (c.length === 1) {
      singleMatch[r2] = c[0];
    } else {
      state.diagnostics.push({ type: 'ambiguous_cross_key', ticker: treemapTickerKey(rows[r2] && rows[r2].ticker) });
    }
  }

  // (d)+(e)：一对一分配与 orphan 输出（契约见两个 helper 的注释）。
  var valuedDisplay = applyMatchedValuationRows(state, hs, rows, ctx, singleMatch);
  pushOrphanValuationRows(state, rows, orphanRowIndexes);

  // (f) weight 由合法 valued rows 重新派生（不信任历史 weight；全零市值 → 所有 weight=0）。
  var hasDrawableValue = deriveTreemapRowWeights(valuedDisplay);

  state.valuedRows = valuedDisplay;
  state.treemapRows = valuedDisplay;
  state.valuedCount = valuedDisplay.length;
  state.hasDrawableValue = hasDrawableValue;

  // (g) completeness 与后端 count / completeness 一致性诊断（仅记录，不改变派生结果）。
  finalizeTreemapCompleteness(state, cv, hasDrawableValue);

  return state;
}

// 整体替换：不原地混合旧状态、不接收 optimization result、不渲染、不触碰 DOM / 网络。
// 不深拷贝 nextState（调用方契约：传入后不得再修改同一对象引用）。
function replaceCurrentTreemapState(nextState) {
  currentTreemapState = (nextState && typeof nextState === 'object') ? nextState : createEmptyTreemapState();
  return currentTreemapState;
}

// 恢复为空状态（语义明确，返回全新空状态）。
function resetCurrentTreemapState() {
  currentTreemapState = createEmptyTreemapState();
  return currentTreemapState;
}

// 初始化（无 DOM / 网络 / 认证副作用：仅构造空状态）。
currentTreemapState = createEmptyTreemapState();
