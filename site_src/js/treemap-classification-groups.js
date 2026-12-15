// public/js/treemap-classification-groups.js
//
// Treemap 分类视图扩展 —— 分类聚合模型（listingMarket 单维度；sector 分类已删除，D1）。
//
// 职责（严格限定）：
//   - 在纯分类模型（treemap-classification.js）之上，把资产行按指定分类维度
//     聚合成 Treemap 分组结构与占比。
//
// 边界（强制）：
//   - 只接受单个命名对象参数 { rows, dimension, ruleVersion }。
//   - rows 的唯一来源：currentTreemapState.treemapRows。本模块不创建 Treemap state、
//     不调用 renderTreemap / renderTreemapFromState、不读 optimization result、
//     不读 result.input.holdings、不请求网络、不写任何存储。
//   - 市值唯一权威字段：row.valueUsd。不读取 valueDisplay / weight / shares / FX /
//     price / currency，不接受任何平行市值字段。
//   - 分类判定一律委托 classifyTreemapAsset；本模块不复制任何分类规则
//     （交易所映射表、市场展示值、缺失归组规则都只存在于分类模块；
//     行业归一器 treemapSectorCodeOf 保留给阶段 II 切片聚合复用）。
//   - 展示值只做透传与确定性选择，不构造、不翻译、不映射。
//   - 市值只做求和与占比换算；不重新估值、不修改单资产市值、不做汇率换算。
//   - 纯函数：不修改输入、返回新对象、确定性、无时间戳、无随机数、无计时器。
//   - 不读取 DOM / localStorage / sessionStorage / 网络 / Firebase。
//   - 不渲染、不实现按钮、不做视图切换、不接入生产页面。
//
// 依赖：classic script 加载顺序上必须晚于 treemap-classification.js。
// 兼容性：classic script（无 ES module / 框架 / 构建工具 / 新依赖）。

// 聚合模型版本。输出中同时回带分类规则版本，便于跨版本追溯。
var TREEMAP_CLASSIFICATION_GROUP_RULE_VERSION = 'treemap-classification-groups-v4';

// 允许的聚合维度（白名单，fail closed）。
//   listingMarket → classification.listingMarket.code
// （sector 维度已删除：路线 A 残骸；行业暴露由路线 B 的 sector_breakdown 切片承载。）
var TREEMAP_CLASSIFICATION_DIMENSIONS = ['listingMarket'];

// 维度白名单校验：命中返回维度本身，未命中返回 null。
function treemapGroupDimensionOf(value) {
  for (var i = 0; i < TREEMAP_CLASSIFICATION_DIMENSIONS.length; i++) {
    if (TREEMAP_CLASSIFICATION_DIMENSIONS[i] === value) return value;
  }
  return null;
}

// 由分类结果取出该维度下的分组键。只取机器分组键，不用展示值分组。
function treemapGroupKeyOf(dimension, classification) {
  if (dimension === 'listingMarket') return classification.listingMarket.code;
  return null; // fail closed：未知维度不分组
}

// 由分类结果取出该维度下的展示值。原样透传分类模块的权威展示值，
// 本模块不构造、不翻译、不建立第二份映射。
function treemapGroupDisplayOf(dimension, classification) {
  if (dimension === 'listingMarket') return classification.listingMarket.displayValue;
  return null; // fail closed：未知维度无展示值
}

// 规范展示值选择：多个成员落在同一个分组键时，展示值必须确定且与输入顺序无关。
// 规则：在所有非空展示值中取字典序最小者；全为空则为 null。
// 不使用「输入中第一个出现的值」，避免行顺序变化改变渲染结果。
function treemapGroupCanonicalDisplay(current, candidate) {
  if (candidate == null) return current;
  if (current == null) return candidate;
  return candidate < current ? candidate : current;
}

// 市值有效性：必须是有限的非负 number。字符串 / null / NaN / Infinity / 负数一律无效。
function treemapGroupIsValidValue(v) {
  return typeof v === 'number' && isFinite(v) && v >= 0;
}

// 行 ticker：trim 后非空即有效。不做 uppercase（显示保留原样；分组键不用它）。
function treemapGroupTickerOf(row) {
  if (row == null || typeof row !== 'object') return null;
  var t = row.ticker;
  if (t == null) return null;
  var s = (typeof t === 'string') ? t : String(t);
  s = s.trim();
  return s.length ? s : null;
}

// 单行分类 + 展平为 member。分类完全委托分类模型。
//
// rowIndex 是输入 rows 中的原始下标，供调用方回查同一份权威行（例如取展示货币金额）。
// 它只是位置溯源，不参与分组、排序或守恒；调用方使用前必须自行校验。
function treemapGroupClassifyRow(row, dimension, ticker, rowIndex) {
  var classification = classifyTreemapAsset({
    exchange: row.exchange
  });
  return {
    key: treemapGroupKeyOf(dimension, classification),
    displayValue: treemapGroupDisplayOf(dimension, classification),
    member: {
      ticker: ticker,
      valueUsd: row.valueUsd,
      rowIndex: rowIndex,
      pctWithinGroup: 0,
      listingMarket: classification.listingMarket.code
    }
  };
}

// 组排序：市值降序；同市值按 key 升序（字符串序）。全序，保证确定性。
function treemapGroupKeyCompare(a, b, buckets) {
  var ta = buckets[a].totalValue;
  var tb = buckets[b].totalValue;
  if (ta !== tb) return tb - ta;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

// 成员排序：市值降序；同市值按 ticker 升序。
function treemapGroupMemberCompare(a, b) {
  if (a.valueUsd !== b.valueUsd) return b.valueUsd - a.valueUsd;
  if (a.ticker < b.ticker) return -1;
  if (a.ticker > b.ticker) return 1;
  return 0;
}

// 唯一公开聚合入口。
//
// 入参（单个命名对象）：
//   rows       currentTreemapState.treemapRows
//              [{ ticker, valueUsd, exchange, sector, ... }, ...]
//   dimension  'listingMarket' | 'sector'（必填，非法即抛错）
//   ruleVersion 可选；传入则必须与 TREEMAP_CLASSIFICATION_RULE_VERSION 一致，否则抛错
//
// 出参（全新对象，无共享引用，无时间戳）：
//   {
//     ruleVersion, classificationRuleVersion, dimension,
//     groups: [{ key, displayValue,
//                members: [{ ticker, valueUsd, rowIndex, pctWithinGroup,
//                            listingMarket, sector, sectorDisplay }],
//                totalValue, pct, memberCount }],
//     unclassified: [{ ticker, reason }],
//     totals: { marketValue, memberCount, groupCount }
//   }
//
// 说明：
//   - group.pct 为全局占比，member.pctWithinGroup 为组内占比，二者语义不混用。
//   - group.displayValue 来自分类模块并在组内确定性选择，只用于展示，不参与分组。
//   - 总市值为 0 时所有 pct 取 0（不产生 NaN / Infinity）。
//   - 分类缺失的资产照常进入正式分组并计入总量与成员数，绝不丢弃。
function buildTreemapClassificationGroups(options) {
  var opts = (options && typeof options === 'object') ? options : {};

  var dimension = treemapGroupDimensionOf(opts.dimension);
  if (dimension === null) {
    throw new Error('buildTreemapClassificationGroups: invalid dimension "' + String(opts.dimension) + '"');
  }
  if (opts.ruleVersion != null && opts.ruleVersion !== TREEMAP_CLASSIFICATION_RULE_VERSION) {
    throw new Error('buildTreemapClassificationGroups: ruleVersion mismatch (expected '
      + TREEMAP_CLASSIFICATION_RULE_VERSION + ', got ' + String(opts.ruleVersion) + ')');
  }

  var acc = collectTreemapClassificationBuckets(
    Array.isArray(opts.rows) ? opts.rows : [], dimension);
  var buckets = acc.buckets;
  var keys = acc.keys;
  var unclassified = acc.unclassified;
  var totalValue = acc.totalValue;
  var memberCount = acc.memberCount;

  keys.sort(function (a, b) { return treemapGroupKeyCompare(a, b, buckets); });

  var groups = [];
  for (var g = 0; g < keys.length; g++) {
    var bucket = buckets[keys[g]];
    bucket.members.sort(treemapGroupMemberCompare);
    var groupTotal = bucket.totalValue;
    for (var m = 0; m < bucket.members.length; m++) {
      bucket.members[m].pctWithinGroup = groupTotal > 0
        ? (bucket.members[m].valueUsd / groupTotal) * 100
        : 0;
    }
    groups.push({
      key: bucket.key,
      displayValue: bucket.displayValue,
      members: bucket.members,
      totalValue: groupTotal,
      pct: totalValue > 0 ? (groupTotal / totalValue) * 100 : 0,
      memberCount: bucket.members.length
    });
  }

  return {
    ruleVersion: TREEMAP_CLASSIFICATION_GROUP_RULE_VERSION,
    classificationRuleVersion: TREEMAP_CLASSIFICATION_RULE_VERSION,
    dimension: dimension,
    groups: groups,
    unclassified: unclassified,
    totals: {
      marketValue: totalValue,
      memberCount: memberCount,
      groupCount: groups.length
    }
  };
}

// 行 → 分桶累加：按 dimension 分类每一行，聚到 buckets（首次出现的 key 顺序记入 keys），
// 非法行 / 非法市值进 unclassified（不丢弃、不计总量）。返回全新累加态，不修改输入 rows。
// 置于公开入口之后：函数声明提升使命中一致，同时不推移上方既有匿名回调的稳定键。
function collectTreemapClassificationBuckets(rows, dimension) {
  var buckets = {};
  var keys = [];
  var unclassified = [];
  var totalValue = 0;
  var memberCount = 0;
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var ticker = treemapGroupTickerOf(row);
    if (ticker === null) {
      unclassified.push({ ticker: null, reason: 'invalid_row' });
      continue;
    }
    if (!treemapGroupIsValidValue(row.valueUsd)) {
      unclassified.push({ ticker: ticker, reason: 'invalid_value_usd' });
      continue;
    }
    var r = treemapGroupClassifyRow(row, dimension, ticker, i);
    if (!Object.prototype.hasOwnProperty.call(buckets, r.key)) {
      buckets[r.key] = { key: r.key, members: [], totalValue: 0, displayValue: null };
      keys.push(r.key);
    }
    buckets[r.key].displayValue = treemapGroupCanonicalDisplay(
      buckets[r.key].displayValue, r.displayValue);
    buckets[r.key].members.push(r.member);
    buckets[r.key].totalValue += r.member.valueUsd;
    totalValue += r.member.valueUsd;
    memberCount += 1;
  }
  return { buckets: buckets, keys: keys, unclassified: unclassified,
           totalValue: totalValue, memberCount: memberCount };
}
