// public/js/treemap-sector-exposure.js
//
// Treemap 行业暴露（路线 B）— 切片与聚合模型（阶段 2A：数据层 + 聚合层）。
//
// 纯函数：无 DOM / 无网络 / 无渲染 / 无副作用。仅供阶段 2B 第三张 Treemap 消费。
// 不修改 holdings Treemap / listingMarket Treemap / renderTreemap / 页面 HTML / 页面 CSS。
//
// 输入：currentTreemapState.treemapRows（每行带 valueUsd 与可选 sector_breakdown）。
// 输出：
//   buildSectorExposureSlices(rows)  → 扁平切片数组（跨所有行，带 rowIndex/rowTicker 溯源）。
//   buildSectorExposureGroups(rows)  → 按 machine key 聚合的分组数组。
//
// 守恒（强制）：
//   单只资产：Σ(slice.value for slice ∈ 该行) === valueOf(row)
//   全组合：   Σ(group.value) === Σ(valueOf(row))
//   valueOf 默认 = row.valueUsd（USD 市值）；阶段 2B 传入展示货币解析器以保持与
//   holdings / listingMarket 图同一总市值口径。缺省路径与阶段 2A 测试契约完全一致。
//
// 已批准规则（D1–D6 + 阶段 2A）：
//   - 股票 = 单切片 [{sector, weight: 1.0}]；ETF/基金 = 多切片（provider 原文权重）。
//   - 缺失 / 空 breakdown = 整资产 MISSING（D2 残差 + D3 crypto/commodity）。
//   - 权重和 < 1：保留 provider 原文权重，残差 (1 − Σw)·value 入 MISSING（守恒残差）。
//   - 权重和 ≥ 1：按比例缩放 1/Σw 守恒到 valueUsd，不引入 MISSING（超额即缩放）。
//   - NaN / Infinity / 负数 / 非数值 / ≤ 0 权重：一律丢弃（防御层；data.py 已清洗过一次）。
//   - provider 原文用于显示（display）；machine key 仅内部分组，由 treemapSectorCodeOf 归一统一。

(function (global) {
  'use strict';

  // 行业暴露 MISSING 桶的内部机器键（与 listingMarket 的 MISSING 语义并列、独立键，
  // 避免与真实行业 code 撞名）。
  var SECTOR_MISSING_KEY = '__sector_missing__';

  // 权重清洗：仅保留有限、正数值权重（防御层）。返回 null 表示丢弃。
  function _toFiniteWeight(w) {
    if (typeof w === 'number' && isFinite(w) && w > 0) return w;
    return null;
  }

  function _rowValueUsd(row) {
    var v = row && row.valueUsd;
    return (typeof v === 'number' && isFinite(v)) ? v : 0;
  }

  function _srcRef(row) {
    return {
      rowTicker: row && row.ticker != null ? row.ticker : null,
      rowRawTicker: row && row.rawTicker != null ? row.rawTicker : null
    };
  }

  function _missingSlice(row, rowIndex, valueUsd) {
    var ref = _srcRef(row);
    return {
      rowIndex: rowIndex,
      rowTicker: ref.rowTicker,
      rowRawTicker: ref.rowRawTicker,
      machineKey: SECTOR_MISSING_KEY,
      sector: null,
      display: null,
      weight: 1.0,
      value: valueUsd,
      isMissing: true
    };
  }

  function _pushAllocatedSlices(slices, rowIndex, ref, cleaned, sumWeights, valueUsd) { // Σw<1：原文权重 + 残差入 MISSING；Σw≥1：缩放 1/Σw 且末刃吸收舍入
    if (sumWeights < 1) {
      var explicitSum = 0;
      for (var j = 0; j < cleaned.length; j++) {
        var c = cleaned[j];
        var v = valueUsd * c.weight;
        explicitSum += v;
        slices.push({
          rowIndex: rowIndex,
          rowTicker: ref.rowTicker,
          rowRawTicker: ref.rowRawTicker,
          machineKey: global.treemapSectorCodeOf(c.sector),
          sector: c.sector,
          display: c.sector,
          weight: c.weight,
          value: v,
          isMissing: false
        });
      }
      var residual = valueUsd - explicitSum;
      if (residual > 1e-9) {
        slices.push({
          rowIndex: rowIndex,
          rowTicker: ref.rowTicker,
          rowRawTicker: ref.rowRawTicker,
          machineKey: SECTOR_MISSING_KEY,
          sector: null,
          display: null,
          weight: (1 - sumWeights),
          value: residual,
          isMissing: true
        });
      }
    } else {
      var factor = 1 / sumWeights;
      var allocated = 0;
      for (var k = 0; k < cleaned.length; k++) {
        var d = cleaned[k];
        var dv = valueUsd * d.weight * factor;
        if (k === cleaned.length - 1) dv = valueUsd - allocated;
        else allocated += dv;
        slices.push({
          rowIndex: rowIndex,
          rowTicker: ref.rowTicker,
          rowRawTicker: ref.rowRawTicker,
          machineKey: global.treemapSectorCodeOf(d.sector),
          sector: d.sector,
          display: d.sector,
          weight: d.weight,
          value: dv,
          isMissing: false
        });
      }
    }
  }

  // 单只资产 → 切片列表（守恒：Σ value === valueOf(row)）。不跨行、不聚合。
  // valueOf：可选展示值解析器（默认回退 _rowValueUsd，即 USD 市值）；
  //   阶段 2B 传入展示货币解析器，使行业图与 holdings/market 图保持同一展示货币口径（总市值严格一致）。
  function _slicesForRow(row, rowIndex, valueOf) {
    var valueUsd = (typeof valueOf === 'function') ? valueOf(row) : _rowValueUsd(row);
    if (valueUsd === 0) return []; // 无市值贡献，跳过（守恒：0 === 0）
    var breakdown = row && row.sector_breakdown;

    // 缺失 / 空 breakdown → 整资产 MISSING（D2 + D3）
    if (!Array.isArray(breakdown) || breakdown.length === 0) {
      return [_missingSlice(row, rowIndex, valueUsd)];
    }

    // 清洗切片（防御层）
    var cleaned = [];
    var sumWeights = 0;
    for (var i = 0; i < breakdown.length; i++) {
      var s = breakdown[i];
      if (!s || typeof s !== 'object') continue;
      var sec = (typeof s.sector === 'string') ? s.sector.trim() : '';
      if (!sec) continue;
      var w = _toFiniteWeight(s.weight);
      if (w === null) continue;
      cleaned.push({ sector: sec, weight: w });
      sumWeights += w;
    }

    // 清洗后无有效切片 → 整资产 MISSING
    if (cleaned.length === 0 || sumWeights <= 0) {
      return [_missingSlice(row, rowIndex, valueUsd)];
    }

    var slices = [];
    _pushAllocatedSlices(slices, rowIndex, _srcRef(row), cleaned, sumWeights, valueUsd);
    return slices;
  }

  // 扁平切片数组（跨所有行）。每个切片带 rowIndex 溯源，供 2B 渲染定位。
  // valueOf：可选展示值解析器（默认 USD 市值）。
  function buildSectorExposureSlices(rows, valueOf) {
    if (!Array.isArray(rows)) return [];
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var sl = _slicesForRow(rows[i], i, valueOf);
      for (var j = 0; j < sl.length; j++) out.push(sl[j]);
    }
    return out;
  }

  // 按 machine key 聚合分组。守恒：Σ(group.value) === Σ(valueOf(row))。
  // valueOf：可选展示值解析器（默认 USD 市值）；阶段 2B 传入展示货币解析器。
  function buildSectorExposureGroups(rows, valueOf) {
    if (!Array.isArray(rows)) return [];
    var map = {};
    var order = [];
    var totalValue = 0;
    var slices = buildSectorExposureSlices(rows, valueOf);
    for (var i = 0; i < slices.length; i++) {
      var sl = slices[i];
      totalValue += sl.value;
      var key = sl.machineKey;
      if (!map[key]) {
        map[key] = {
          machineKey: key,
          display: sl.display,   // provider 原文 / MISSING 标签
          sector: sl.sector,     // provider 原文（MISSING 为 null）
          isMissing: sl.isMissing,
          value: 0
        };
        order.push(key);
      }
      map[key].value += sl.value;
    }
    var groups = order.map(function (k) { return map[k]; });
    // MISSING 置底，其余按 value 降序
    groups.sort(function (a, b) {
      if (a.isMissing !== b.isMissing) return a.isMissing ? 1 : -1;
      return b.value - a.value;
    });
    // 相对总市值的行业暴露权重（显示用；machine key 不依赖它）
    for (var m = 0; m < groups.length; m++) {
      groups[m].weight = (totalValue > 0) ? (groups[m].value / totalValue) : 0;
    }
    return groups;
  }

  // ── 显示层：行业 sector 本地化 ────────────────────────────────────────────
  // 纯显示函数：输入 provider 规范 sector 值（股票 title-case / ETF 小写别名），输出当前语言下显示串。
  //   - 空值（null / undefined / 仅空白）：经 RZLang.t('portfolio.treemap.sector.unclassified') 解析；
  //     RZLang 不可用时回落规范英文 'Unclassified'。
  //   - 已知规范值或已知别名：统一经 provider value → 消息 key 映射，再 RZLang.t(key) 解析（两侧规范化）。
  //   - 未知非空值：原文透传（ZH / EN 均不显示 key 字面量）。
  // 不修改输入对象、不写回 sector、不改变 machine key / aggregation / sorting / area / weight / identity。
  // 映射只属于前端显示层；不参与任何业务计算、聚合或持久化。
  // 已删除 currentLang() 语言分支：语言选择完全由 RZLang.t(key) 按当前语言解析，未知值透传，不依赖分支判断。
  var SECTOR_KEY_MAP = {
    'Technology': 'portfolio.treemap.sector.technology',
    'technology': 'portfolio.treemap.sector.technology',
    'Communication Services': 'portfolio.treemap.sector.communicationServices',
    'Financial Services': 'portfolio.treemap.sector.financialServices',
    'financialservices': 'portfolio.treemap.sector.financialServices',
    'Healthcare': 'portfolio.treemap.sector.healthcare',
    'healthcare': 'portfolio.treemap.sector.healthcare',
    'Energy': 'portfolio.treemap.sector.energy',
    'Utilities': 'portfolio.treemap.sector.utilities',
    'Industrials': 'portfolio.treemap.sector.industrials'
  };

  // 无 RZLang 环境的最小安全 fallback：已知行业回落规范英文 provider 标签，空值回落 Unclassified。
  // 不得复制完整双语资源；RZLang 可用时一律由 RZLang.t(key) 解析当前语言值。
  var SECTOR_EN_FALLBACK = {
    'portfolio.treemap.sector.technology': 'Technology',
    'portfolio.treemap.sector.communicationServices': 'Communication Services',
    'portfolio.treemap.sector.financialServices': 'Financial Services',
    'portfolio.treemap.sector.healthcare': 'Healthcare',
    'portfolio.treemap.sector.energy': 'Energy',
    'portfolio.treemap.sector.utilities': 'Utilities',
    'portfolio.treemap.sector.industrials': 'Industrials',
    'portfolio.treemap.sector.unclassified': 'Unclassified'
  };

  function sectorDisplay(rawSector) {
    var s = (typeof rawSector === 'string') ? rawSector.trim() : '';
    if (!s) {
      if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
        return RZLang.t('portfolio.treemap.sector.unclassified');
      }
      return 'Unclassified';
    }
    var key = SECTOR_KEY_MAP[s];
    if (key == null) return s;   // 未知非空：原文透传（ZH / EN 均不显示 key 字面量）
    if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
      return RZLang.t(key);
    }
    return SECTOR_EN_FALLBACK[key] != null ? SECTOR_EN_FALLBACK[key] : s;
  }

  global.buildSectorExposureSlices = buildSectorExposureSlices;
  global.buildSectorExposureGroups = buildSectorExposureGroups;
  global.TREEMAP_SECTOR_MISSING_KEY = SECTOR_MISSING_KEY;
  global.sectorDisplay = sectorDisplay;
})(typeof globalThis !== 'undefined' ? globalThis : this);
