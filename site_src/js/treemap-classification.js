// public/js/treemap-classification.js
//
// Treemap 分类视图扩展 —— 纯分类模型（listingMarket 单维度）。
//
// 职责（严格限定）：
//   - 由资产元数据派生上市市场（listingMarket）维度。
//   - 行业（sector）分类为路线 A 残骸，已删除（D1）；行业暴露由路线 B 的
//     sector_breakdown 切片承载（后端估值行下发，阶段 II 前端切片聚合），不在本模型。
//   - 两个维度互不推导：上市市场只由 exchange 决定（历史双维度约束的残留说明）。
//
// 边界（强制）：
//   - 只接受单个命名对象参数 { exchange, sector }。
//     除此之外不设任何入参：无业务用途的字段不得进入正式 API。
//   - 绝不读取：ticker / name / industry / industryKey / 证券类型 / category /
//     optimization result / result.input.holdings / 市值 / 权重 / 股数 / FX /
//     DOM / localStorage / sessionStorage / 网络 / Firebase。
//   - 不调用 funds_data / sector_weightings / top_holdings，不做 ETF 或基金穿透。
//     基金管理人的行业不得冒充基金底层行业暴露。
//   - 纯函数：不修改输入、返回全新对象、无时间戳、无随机数、无计时器、无副作用。
//   - 不改变任何市值、持仓或资产状态；本模块只做分类，不做估值与聚合。
//
// 两个维度都输出「机器键 + 展示值」两组值（关键）：
//   - code：稳定机器分组键，唯一参与分组。
//   - displayValue：仅供 UI 显示，绝不作为分组键。
//
//   listingMarket 的 displayValue 是本模块的**唯一权威定义**（中文市场名）。
//   聚合层只透传，UI 层不得复制这份映射、不得特判任何 code。
//
//   sector code 归一器（treemapSectorCodeOf）仅做形状处理：trim → 合并连续空白 →
//   小写 → 空格转连字符；不做行业语义改写、不做同义词合并、不使用任何字段推断。
//   该归一器保留给阶段 II 的 sector_breakdown 切片聚合复用。
//
// reliability 语义（统一定义）：
//   - confirmed：provider 给出了值，且映射命中的是已确认的生产代码。
//   - fallback：映射未经生产确认（fixture compatibility），或代码未被映射（OTHER）。
//   - missing：输入字段缺失。
//
// 缺失语义：两个维度在输入缺失时统一归 MISSING。MISSING 是正式分组键，
// 展示为「缺失/未提供」；它不表示资产被丢弃，也不表示数据错误。
//
// 兼容性：classic script（无 ES module / 框架 / 构建工具 / 新依赖）。
//   顶层 function / var 声明在浏览器与 vm 沙箱中均成为全局可访问。

// 分类规则版本。listingMarket 与 sector 共用同一份规则版本，由聚合模块回带。
var TREEMAP_CLASSIFICATION_RULE_VERSION = 'treemap-classification-v4';

// 缺失分组键。行业字段缺失与交易所缺失使用同一个键，展示为「缺失/未提供」。
var TREEMAP_CLASSIFICATION_MISSING = 'MISSING';

// 上市市场展示键。全仓唯一权威定义；聚合层与 UI 层均不得另立一份。
// machine code → 面向用户的市场名消息 key（与 public/js/i18n-messages.js 双侧对称登记）。
// 展示值最终经 RZLang.t(key) 解析；RZLang 不可用时回落 TREEMAP_LISTING_MARKET_DISPLAY_FALLBACK。
var TREEMAP_LISTING_MARKET_KEY = {
  US: 'portfolio.treemap.market.us',
  HK: 'portfolio.treemap.market.hk',
  CN_MAINLAND: 'portfolio.treemap.market.cnMainland',
  NON_TRADITIONAL: 'portfolio.treemap.market.nonTraditional',
  OTHER: 'portfolio.treemap.market.other',
  MISSING: 'portfolio.treemap.market.missing'
};

// 上市市场展示值最小安全 fallback（无 RZLang 环境；已批准 ZH 标签，不得替代 i18n 资源）。
// 仅作兜底；RZLang 可用时由 RZLang.t(key) 选取当前语言显示值。
var TREEMAP_LISTING_MARKET_DISPLAY_FALLBACK = {
  US: '美国市场',
  HK: '香港市场',
  CN_MAINLAND: '中国内地市场',
  NON_TRADITIONAL: '非传统市场',
  OTHER: '其他市场',
  MISSING: '缺失/未提供'
};

// 缺失上市市场的展示值（机器 code 与 ZH 兜底共用同一字面量；treemap-live-refresh 测试引用）。
var TREEMAP_LISTING_MARKET_MISSING_DISPLAY = '缺失/未提供';

// 上市市场映射表。
//
// 键：规范 exchange code（trim + 大写）。值：{ code, displayValue, reliability }。
//   - 生产确认代码（reliability = confirmed）：
//     NMS / NGM / NYQ / PCX / BTS / PNK / HKG / SHH / SHZ / CCC。
//   - fixture compatibility 代码（reliability = fallback，生产未确认）：
//     NAS / NYE / SZ。
//   - 未列出的非空 exchange → OTHER（reliability = fallback）。
//     exchange 缺失 → MISSING（reliability = missing）。
//
// 语义警告：listingMarket 表示上市市场，不表示经济地区暴露、公司注册地或国家风险。
var TREEMAP_LISTING_MARKETS = {
  NMS: { code: 'US', displayValue: '美国市场', reliability: 'confirmed' },
  NGM: { code: 'US', displayValue: '美国市场', reliability: 'confirmed' },
  NAS: { code: 'US', displayValue: '美国市场', reliability: 'fallback' },
  NYQ: { code: 'US', displayValue: '美国市场', reliability: 'confirmed' },
  PCX: { code: 'US', displayValue: '美国市场', reliability: 'confirmed' },
  NYE: { code: 'US', displayValue: '美国市场', reliability: 'fallback' },
  BTS: { code: 'US', displayValue: '美国市场', reliability: 'confirmed' },
  PNK: { code: 'US', displayValue: '美国市场', reliability: 'confirmed' },
  HKG: { code: 'HK', displayValue: '香港市场', reliability: 'confirmed' },
  SHH: { code: 'CN_MAINLAND', displayValue: '中国内地市场', reliability: 'confirmed' },
  SHZ: { code: 'CN_MAINLAND', displayValue: '中国内地市场', reliability: 'confirmed' },
  SZ: { code: 'CN_MAINLAND', displayValue: '中国内地市场', reliability: 'fallback' },
  CCC: { code: 'NON_TRADITIONAL', displayValue: '非传统市场', reliability: 'confirmed' }
};

// 文本归一：null / undefined → ''，其余转字符串并 trim。不修改输入。
function treemapClassificationText(v) {
  if (v == null) return '';
  var s = (typeof v === 'string') ? v : String(v);
  return s.trim();
}

// 由市场 code 取展示值。只查权威键表；表内缺失时 fail closed 返回 null，
// 绝不返回 code 本身冒充展示值（避免 UI 层把机器键显示给用户）。
// RZLang 可用时经 RZLang.t(key) 解析当前语言显示值；否则回落已批准 ZH 标签。
function treemapListingMarketDisplayOf(code) {
  var key = TREEMAP_LISTING_MARKET_KEY[code];
  if (key == null) return null;
  if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
    return RZLang.t(key);
  }
  return TREEMAP_LISTING_MARKET_DISPLAY_FALLBACK[code] != null
    ? TREEMAP_LISTING_MARKET_DISPLAY_FALLBACK[code]
    : TREEMAP_LISTING_MARKET_MISSING_DISPLAY;
}

// sector 稳定机器分组键。入参必须是已 trim 的非空 provider 原文。
//
// 只做形状归一，四步：
//   1) 合并内部连续空白（含制表符与换行）为单个空格
//   2) 转小写
//   3) 空格转连字符
// 不做行业语义改写、不做中文映射、不做同义词合并、不使用任何字段推断。
function treemapSectorCodeOf(displayValue) {
  var collapsed = displayValue.replace(/\s+/g, ' ');
  var lowered = collapsed.toLowerCase();
  return lowered.split(' ').join('-');
}

// 上市市场判定。只使用 exchange，不使用 ticker / 名称 / sector / industry /
// 证券类型 / category 等任何其它字段。
//
// 返回 { code, displayValue, basis, basisValue, reliability }：
//   basis = exchange           命中映射表（含 confirmed 与 fallback 两类）
//   basis = unmapped_exchange  非空但未映射 → OTHER，reliability = fallback
//   basis = missing_exchange   字段缺失 → MISSING，reliability = missing
function classifyTreemapListingMarket(exchangeKey) {
  if (exchangeKey === '') {
    return {
      code: TREEMAP_CLASSIFICATION_MISSING,
      displayValue: treemapListingMarketDisplayOf(TREEMAP_CLASSIFICATION_MISSING),
      basis: 'missing_exchange',
      basisValue: '',
      reliability: 'missing'
    };
  }
  if (Object.prototype.hasOwnProperty.call(TREEMAP_LISTING_MARKETS, exchangeKey)) {
    var m = TREEMAP_LISTING_MARKETS[exchangeKey];
    return {
      code: m.code,
      displayValue: treemapListingMarketDisplayOf(m.code),
      basis: 'exchange',
      basisValue: exchangeKey,
      reliability: m.reliability
    };
  }
  return {
    code: 'OTHER',
    displayValue: treemapListingMarketDisplayOf('OTHER'),
    basis: 'unmapped_exchange',
    basisValue: exchangeKey,
    reliability: 'fallback'
  };
}

// ── 行业（sector）分类已删除（路线 A 残骸，D1 裁决）────────────────────────────
// 旧 classifyTreemapSector 仅按 provider 单一切主行业分类，与路线 B（sector_breakdown
// 切片：一个资产 → 多切片、ETF 按 provider sectorWeightings 展开、总市值守恒）互斥。
// 路线 B 由后端 sector_breakdown 承载（portfolio_repository 估值行），前端在阶段 II
// 经 buildSectorExposureSlices 做临时切片聚合，不在本分类模型中。
//
// treemapSectorCodeOf 保留为机器键归一器（阶段 II 切片聚合复用），此处不再被任何
// 分类函数调用；其四步形状归一（空白折叠 → 小写 → 空格转连字符）不依赖行业语义。

// 唯一公开分类入口。
//
// 入参（单个命名对象，全部可选；除此之外不设任何入参）：
//   exchange  交易所代码（唯一决定 listingMarket）
//
// 出参（全新对象，无共享引用，无时间戳，无 raw metadata）：
//   { ruleVersion,
//     listingMarket: { code, displayValue, basis, basisValue, reliability } }
function classifyTreemapAsset(options) {
  var opts = (options && typeof options === 'object') ? options : {};
  var exchangeKey = treemapClassificationText(opts.exchange).toUpperCase();
  return {
    ruleVersion: TREEMAP_CLASSIFICATION_RULE_VERSION,
    listingMarket: classifyTreemapListingMarket(exchangeKey)
  };
}
