// treemap-single-stock.js
//
// 组合分析 Tab 第四张 Treemap「个股敞口 / Single-Stock Exposure」的计算 + 渲染入口。
//
// 公式（唯一口径，与现有三张 Treemap 共用同一组合权重来源）：
//   exposure(stock) = direct_weight(stock) + Σ_ETF [ etf_weight × top10_weight(stock) ]
//   other_weight    = 组合总权重 − Σ 全部个股节点权重        （残差倒算，不做重新归一化）
//
// 数据来源（只读，绝不新建第二套状态）：
//   - 权重：currentTreemapState.treemapRows[].weight（与第一/二/三张图同源同口径）
//   - 展示货币：currentTreemapState.treemapRows[].valueUsd + usdToDisplay（与三图一致）
//   - 基金前十大持仓：currentTreemapState.fundTopHoldings（Snapshot 顶层可选字段透传）
//
// 边界（强制）：
//   - 不复制 renderTreemap、不复制色板、不读 optimization result / risk analysis /
//     mvRepresentativeLinks / mvPortfolioUsdRows。
//   - 不修改金融模型：不重算价格 / FX / 市值；只用既有 weight 与市值做线性加权。
//   - 不递归穿透：ETF 前十大中出现的基金按普通 symbol 处理（第一版无二次 quote_type 查询）。
//   - 无网络、无 DOM 写入（除 render 入口对目标容器的一次调用）。
//
// 经典脚本（非 ES module）：顶层 function 声明，无加载期执行。

// ── 归一 ──────────────────────────────────────────────────────────────────
// ticker / symbol 归一：仅 String / trim / upper。
// 刻意不做港股补零、不补市场后缀、不做 BRK 点号转换 —— 与 treemapTickerKey 完全一致，
// 因此 '0700.HK' 与 '700.HK' 不会被合并（不同市场书写法不擅自猜测等价）。
function singleStockKey(raw) {
  if (raw == null) return null;
  var s = String(raw).trim().toUpperCase();
  return s.length ? s : null;
}

// 有限正数判定（权重 / 市值共用；非数值、NaN、Inf、<=0 一律视为不可用）。
function singleStockPositive(n) {
  return (typeof n === 'number') && isFinite(n) && n > 0;
}

// i18n 标签解析（唯一通路）：经 RZLang.t 消费既有 key，不硬编码中英文案。
// RZLang 尚未可用（加载早期 / 隔离沙箱）时返回 key 本身 —— 仍是 key 字面量而非文案，
// 生产环境 i18n-core 先于本模块加载，该降级不会出现在界面上。
function singleStockLabel(key) {
  if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') return RZLang.t(key);
  return key;
}

// 基金类型判定（与后端 sector_metadata.SECTOR_BREAKDOWN_ETF_QUOTE_TYPES 同一口径）。
// 只读既有 quote_type，不按名称 / category / exchange 推断，不发起任何二次身份查询。
function singleStockIsFund(quoteType) {
  if (typeof quoteType !== 'string') return false;
  var u = quoteType.trim().toUpperCase();
  return u === 'ETF' || u === 'MUTUALFUND';
}

// 单个 ETF 的前十大持仓归一：丢弃非法条目、合并重复 symbol、合计钳制到 1。
// 输入为后端 [{symbol, name, weight}]（已归一）；此处做第二道防御（后端缓存可能来自旧版本）。
// 返回 [{symbol, name, weight}]；空数组表示无可穿透数据。
function normalizeFundTopHoldings(list) {
  if (!Array.isArray(list) || !list.length) return [];
  var merged = {};
  var order = [];
  for (var i = 0; i < list.length; i++) {
    var item = list[i];
    if (!item || typeof item !== 'object') continue;
    var sym = singleStockKey(item.symbol);
    if (!sym) continue;
    if (!singleStockPositive(item.weight)) continue;
    if (merged[sym]) { merged[sym].weight += item.weight; continue; }
    merged[sym] = {
      symbol: sym,
      name: (typeof item.name === 'string' && item.name.trim()) ? item.name.trim() : null,
      weight: item.weight,
    };
    order.push(sym);
  }
  var out = [];
  var total = 0;
  for (var j = 0; j < order.length; j++) {
    out.push(merged[order[j]]);
    total += merged[order[j]].weight;
  }
  // 合计 > 1 时等比缩放：保持相对结构，且保证残差非负（不产生负的「其他」）。
  if (total > 1) {
    for (var k = 0; k < out.length; k++) out[k].weight = out[k].weight / total;
  }
  return out;
}

// ── 核心计算 ──────────────────────────────────────────────────────────────
// rows: currentTreemapState.treemapRows（含 ticker / valueUsd / valueDisplay / weight / quote_type）
// fundTopHoldings: {TICKER: [{symbol, name, weight}]}（键存在 = 已识别为基金）
// valueOf: 展示值解析器（与三图共用 dispValueOf，保证货币口径一致）
//
// 返回 prebuiltGroups 形状数组（供 renderTreemap 第四参数），按 value 降序：
//   { name, value, pct(字符串), unit, isProxy:false, members:[{ticker,pct,value,unitLabel}] }
// 不变量：Σ 全部节点 value === Σ rows value（浮点容差），Other 恒为非负残差。
//
// 结构：本文件的聚合被拆为若干单一职责小函数（每个近似圈复杂度 ≤ 20，
// 满足新 JS 函数 zero-debt 门禁）；buildSingleStockExposureGroups 只做编排，
// 不含任何循环与分支聚合逻辑。拆分不改变任何计算结果。

// 默认展示值解析器（调用方未提供 valueOf 时使用）。
function singleStockRowValue(r) { return r && r.value; }

// 单个个股节点的累积容器（value = 总敞口；direct = 直接持仓部分；sources = 各 ETF 来源金额）。
function ensureSingleStockNode(bySymbol, order, key) {
  if (!bySymbol[key]) {
    bySymbol[key] = { value: 0, direct: 0, sources: {} };
    order.push(key);
  }
  return bySymbol[key];
}

// 组合总额（展示货币口径）：占比分母与残差基准。
// 只累加有限正值（0 相加无影响、负值与 NaN/Inf 一律排除）—— 与拆分前逐字等价。
function sumSingleStockTotal(rows, resolve) {
  var total = 0;
  for (var i = 0; i < rows.length; i++) {
    var v = resolve(rows[i]);
    if (singleStockPositive(v)) total += v;
  }
  return total;
}

// 基金可穿透部分：按 top10 权重把该 ETF 的市值分摊到个股节点。
function addSingleStockFundSlices(bySymbol, order, ticker, rowValue, rawList) {
  var holdings = normalizeFundTopHoldings(rawList);
  for (var h = 0; h < holdings.length; h++) {
    var part = rowValue * holdings[h].weight;
    if (!singleStockPositive(part)) continue;
    var node = ensureSingleStockNode(bySymbol, order, holdings[h].symbol);
    node.value += part;
    node.sources[ticker] = (node.sources[ticker] || 0) + part;
  }
}

// 逐持仓累积：普通股票 → 直接节点；基金 → 按 top holdings 分摊；不可穿透部分留作残差。
function accumulateSingleStockNodes(rows, funds, resolve, bySymbol, order) {
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (!row) continue;
    var ticker = singleStockKey(row.ticker);
    var rowValue = resolve(row);
    if (!singleStockPositive(rowValue)) continue;
    if (!ticker) continue;                        // ticker 缺失 → 权重落入残差（不按名称猜）
    // 基金判定：后端已按 quote_type 决定是否下发键（键存在即基金）；quote_type 亦可独立确认。
    // 两者任一成立即按基金处理 —— 旧 Snapshot 缺 fund_top_holdings 时，ETF 仍不会被误当成
    // 个股节点，而是整笔权重落入「其他」（产品合同：无数据即降级，不猜成分）。
    if (Object.prototype.hasOwnProperty.call(funds, ticker) || singleStockIsFund(row.quote_type)) {
      addSingleStockFundSlices(bySymbol, order, ticker, rowValue, funds[ticker]);
      continue;
    }
    var direct = ensureSingleStockNode(bySymbol, order, ticker);
    direct.value += rowValue;
    direct.direct += rowValue;
  }
}

// 已识别个股总额。
function sumSingleStockIdentified(bySymbol, order) {
  var identified = 0;
  for (var i = 0; i < order.length; i++) identified += bySymbol[order[i]].value;
  return identified;
}

// 单个节点按比例回缩（仅在已识别超总额时使用）。
function scaleSingleStockNode(node, scale) {
  node.value = node.value * scale;
  node.direct = node.direct * scale;
  var keys = Object.keys(node.sources);
  for (var i = 0; i < keys.length; i++) node.sources[keys[i]] *= scale;
}

// Other 残差：组合总额 − 已识别个股。上游异常时钳制为 0；已识别超总额时整体回缩。
// 返回 {other, identified}：回缩后 identified 必须同步为 total，否则占比分母会偏大。
function resolveSingleStockResidual(bySymbol, order, total, identified) {
  var otherValue = total - identified;
  if (!isFinite(otherValue) || otherValue < 0) otherValue = 0;   // 上游异常：钳制，不抛错
  if (otherValue > 0) return { other: otherValue, identified: identified };
  if (!(total > 0) || !(identified > total)) return { other: otherValue, identified: identified };
  var scale = total / identified;
  for (var i = 0; i < order.length; i++) scaleSingleStockNode(bySymbol[order[i]], scale);
  return { other: 0, identified: total };
}

// prebuiltGroups 组装（name 用 ticker；色板由 renderTreemap 按序号分配）。
function buildSingleStockGroupList(bySymbol, order, denom, unit) {
  var groups = [];
  var sorted = order.slice().sort(function (a, b) { return bySymbol[b].value - bySymbol[a].value; });
  for (var i = 0; i < sorted.length; i++) {
    var node = bySymbol[sorted[i]];
    if (!singleStockPositive(node.value)) continue;
    groups.push({
      name: sorted[i],
      value: node.value,
      pct: (node.value / denom * 100).toFixed(1),
      unit: unit,
      isProxy: false,
      members: buildSingleStockMembers(node, denom, unit),
    });
  }
  return groups;
}

// Other 节点（不展开构成：只显示名称与总权重，产品合同第四节 C）。
function makeSingleStockOtherGroup(otherValue, denom, unit) {
  return {
    name: singleStockLabel('portfolio.treemap.other'),
    value: otherValue,
    pct: (otherValue / denom * 100).toFixed(1),
    unit: unit,
    isProxy: false,
    members: [],
  };
}

function bySingleStockValueDesc(a, b) { return b.value - a.value; }

function buildSingleStockExposureGroups(rows, fundTopHoldings, valueOf, sym) {
  var srcRows = Array.isArray(rows) ? rows : [];
  var funds = (fundTopHoldings && typeof fundTopHoldings === 'object') ? fundTopHoldings : {};
  var resolve = (typeof valueOf === 'function') ? valueOf : singleStockRowValue;
  var unit = sym || 'US$';
  var total = sumSingleStockTotal(srcRows, resolve);
  var bySymbol = {};   // key -> {value, direct, sources: {ETF: value}}
  var order = [];
  accumulateSingleStockNodes(srcRows, funds, resolve, bySymbol, order);
  var residual = resolveSingleStockResidual(
    bySymbol, order, total, sumSingleStockIdentified(bySymbol, order));
  var grand = residual.identified + residual.other;
  var denom = grand > 0 ? grand : (total > 0 ? total : 1);
  var groups = buildSingleStockGroupList(bySymbol, order, denom, unit);
  if (residual.other > 0) groups.push(makeSingleStockOtherGroup(residual.other, denom, unit));
  groups.sort(bySingleStockValueDesc);
  return groups;
}

// 单个个股节点的来源分解（供现有 Tooltip 的 members 多行展开）。
// 行格式由既有 renderTreemap 的 members 分支决定（`{ticker} {pct}%`），不加说明性文字：
//   - 有直接持仓时，首行 ticker 位使用「直接持仓 / Direct Holding」这一本地化来源标签；
//   - 其后按贡献降序追加各 ETF 的实际 ticker；
//   - 单一来源时 members 只含 1 项（既有 Tooltip 仅 members.length > 1 才展开，
//     故单来源节点只显示总敞口 —— 该行为刻意不修改 renderer）。
function buildSingleStockMembers(node, denom, unit) {
  var out = [];
  if (node.direct > 0) {
    out.push({
      ticker: singleStockLabel('portfolio.treemap.direct'),
      value: node.direct,
      pct: (node.direct / denom * 100).toFixed(1),
      unitLabel: unit,
    });
  }
  var etfs = Object.keys(node.sources);
  etfs.sort(function (a, b) { return node.sources[b] - node.sources[a]; });
  for (var i = 0; i < etfs.length; i++) {
    out.push({
      ticker: etfs[i],
      value: node.sources[etfs[i]],
      pct: (node.sources[etfs[i]] / denom * 100).toFixed(1),
      unitLabel: unit,
    });
  }
  return out;
}

// ── 渲染入口（由 renderTreemapFromState 调用，唯一刷新链）────────────────────
// 与前三张图共用同一份 rows / 同一展示货币 / 同一次刷新；无 loading、无异步、无网络。
// 不可绘制（无 rows / 无正值）时与三图一致降级为提示文案，绝不显示半成品。
// 同样按单一职责拆分（display context / value resolver / paint），保持每个函数
// 近似圈复杂度 ≤ 20：新 JS 函数没有逐函数 grandfather，只能靠等价抽取达标。

// 展示上下文（货币符号 / FX 是否就绪 / 是否需要 USD 兜底），与前三图取数口径一致。
function singleStockDisplayContext(rows) {
  var useFx = !!(typeof mvFx !== 'undefined' && mvFx && mvFx.available);
  var sym = (typeof dispSymbol === 'function') ? dispSymbol() : 'HK$';
  var fxDependent = (useFx === false) && rows.every(function (r) { return r.valueDisplay == null; });
  return { useFx: useFx, fxDependent: fxDependent, unit: fxDependent ? 'US$' : sym };
}

// 展示值解析器：FX 就绪用 usdToDisplay，否则用后端展示值（与三图 dispValueOf 同口径）。
function makeSingleStockValueResolver(useFx) {
  return function (d) {
    var v = useFx
      ? (typeof usdToDisplay === 'function' ? usdToDisplay(d.valueUsd) : d.valueUsd)
      : (d.valueDisplay != null ? d.valueDisplay : d.valueUsd);
    return (typeof v === 'number' && isFinite(v)) ? v : 0;
  };
}

// 实际绘制（计算 + renderTreemap + 提示）：无 rows 可绘制时与三图一致降级为文案。
function paintSingleStockTreemap(container, state, rows) {
  var ctx = singleStockDisplayContext(rows);
  var groups = buildSingleStockExposureGroups(
    rows, state.fundTopHoldings, makeSingleStockValueResolver(ctx.useFx), ctx.unit);
  if (!groups.length) {
    if (typeof showTreemapNote === 'function') {
      showTreemapNote(container, singleStockLabel('portfolio.treemap.empty.noMarketValue'));
    }
    return;
  }
  renderTreemap(rows, null, groups, 'tmExposure-single-stock');
  if (ctx.fxDependent && typeof showFxUnavailableNote === 'function') {
    showFxUnavailableNote('tmExposure-single-stock');
  }
}

function renderSingleStockTreemapFromState() {
  var container = (typeof document !== 'undefined')
    ? document.getElementById('tmExposure-single-stock') : null;
  if (!container) return;   // 容器缺失 → 安全跳过，不影响其余三图
  var state = (typeof currentTreemapState !== 'undefined') ? currentTreemapState : null;
  if (!state || state.source === 'none' || state.hasDrawableValue === false) {
    return;   // 不可绘制提示已由 renderTreemapFromState 的四容器广播统一写入
  }
  var rows = Array.isArray(state.treemapRows) ? state.treemapRows : [];
  if (!rows.length) return;
  // 失败隔离：本图任何异常（含 i18n 运行时缺失 / 数据形状异常）只放弃本图，
  // 绝不冒泡到 renderTreemapFromState 而影响前三张图。
  try {
    paintSingleStockTreemap(container, state, rows);
  } catch (e) {
    return;   // 静默放弃本图（不重试、不提示全页错误）
  }
}
