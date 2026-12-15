// ═════════════════════════════════════
// 6. 颜色工具（暗色宝石调，与墨色底协调）
// ═════════════════════════════════════
const COLOR_PALETTE = [
  '#7d6a4f','#5f7d9c','#9c6a5f','#6f8f6f','#7d6f9c','#9c8a5f','#5f8f8a','#a3785f',
  '#71836f','#8c6f8a','#5d7390','#97865f','#6a8a7d','#96655e','#7f8ea3','#a08b66',
  '#5f7a6d','#8f7d95','#6d8496','#8a9a6f','#a07868','#687d94','#94805a','#5d8a84',
  '#9a7a5a','#75688f','#66857a','#8f7a6a','#7a8a5f','#986a72'
];

function getColor(i) {
  return COLOR_PALETTE[i % COLOR_PALETTE.length];
}

// ═════════════════════════════════════
// 7. 数字格式化
// ═════════════════════════════════════

// 当前数字 locale：极薄映射，每次调用读取 RZLang 当前显示语言，供所有数字 / 日期 formatter 复用。
// 合同：lang==='zh' → 'zh-CN'；lang==='en' → 'en-US'；RZLang 缺失 / currentLang 缺失 / 调用异常 → 'en-US'。
// 仅调用时读取，不缓存、不创建 Intl 注册表、不新增语言状态、不修改 reload 机制。
// 不通过 document.documentElement.lang 建立第二个语言真源（唯一真源 = RZLang.currentLang()）。
function currentNumberLocale() {
  try {
    if (typeof RZLang !== 'undefined' && typeof RZLang.currentLang === 'function') {
      const lang = RZLang.currentLang();
      if (lang === 'zh') return 'zh-CN';
      if (lang === 'en') return 'en-US';
    }
  } catch (_) { /* 调用异常回落 en-US */ }
  return 'en-US';
}

// 保存时间（savedAt）格式化：两个 savedAt formatter（fmtFactorDiagTime / fmtSaved）共用此实现，
// 统一复用 currentNumberLocale()，不在各自内部重复语言映射。
// 合同：无值 → '—'；无法解析 → '—'（绝不显示 Invalid Date）；有效日期按当前语言 locale 渲染（查看者本地时区）。
function fmtSavedAt(iso) {
  if (!iso) return '—';
  let d;
  try { d = new Date(iso); } catch (_) { return '—'; }
  if (!d || isNaN(d.getTime())) return '—';
  return d.toLocaleString(currentNumberLocale());
}

// 统计型百分比（收益率 / 波动率 / 涨跌幅 / 风险指标等）：输入必须为【小数比例】（frac），
// 例如 0.1234 → 12.34%；不是已乘 100 的百分数。统一极小非零值合同，避免「0.00%」掩盖真实非零：
//   · 无效值（null/undefined/''/数字字符串/NaN/±Infinity）→ '—'（严禁 Number(value) 把 '0.1'→0.1）
//   · -0 归一为 0 → '0.00%'
//   · 零值 → '0.00%'
//   · 非零且 |百分数| >= 0.01 → 2 位小数
//   · 非零且 0.00005 <= |百分数| < 0.01 → 4 位小数（保留正负号）
//   · 非零且 |百分数| < 0.00005 → 正值 '<0.0001%' / 负值 '>-0.0001%'（不把噪声伪装成可精确认知）
// 不读 locale、不使用 Intl.NumberFormat、不新增语言状态、不修改 currentNumberLocale / fmtNum / fmtPrice / fmtNav / fmtSavedAt。
function fmtStatPercent(value) {
  if (value === null || value === undefined) return '—';
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const pctValue = value * 100;
  if (pctValue === 0) return '0.00%';
  const abs = Math.abs(pctValue);
  if (abs < 0.00005) return pctValue > 0 ? '<0.0001%' : '>-0.0001%';
  if (abs < 0.01) return pctValue.toFixed(4) + '%';
  return pctValue.toFixed(2) + '%';
}

// 普通整数 / 数量 / 金额 / 价格（本批不改小数位）：有限 number → Math.round 后按 currentNumberLocale 千位格式化。
// 无效值（null / undefined / '' / 数字字符串 / 非数串 / NaN / ±Infinity）→ '—'；-0 归一为 0。
// 严禁用 Number(value)（会令 null/''→0、'123'→123）。
function fmtNum(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  if (Object.is(n, -0)) n = 0;
  return Math.round(n).toLocaleString(currentNumberLocale());
}

// 组合总市值摘要卡专用紧凑金额：只服务 #sumTotal 可见文字，绝不改共享 fmtNum
// （明细表 / Treemap / 风险分析 / 优化结果仍走 fmtNum 完整精度）。
// 合同：
//   · 非有限 number（null / NaN / ±Infinity 等）→ null（调用方沿用现有占位逻辑，不得显示 0/NaNM）；
//   · |n| < 1e6 → null（调用方走现有完整金额 + 千位分隔 + 小数规则）；
//   · |n| >= 1e6 → 固定 en-US compact（稳定输出 K/M/B/T，中文页也绝不输出「万 / 亿」），
//     maximumSignificantDigits=3（1.28M / 12.8M / 128M / 1.28B / 28.5B，无尾随零）；
//     Intl 原生处理单位进位（999,400,000→999M、接近 1e9→1B，绝不产生 1000M）。
//   · currency 为币种 ISO 代码（HKD / USD / CNY），固定「代码 + 空格 + 值」前缀顺序；
//     未知代码原样保留，不伪造货币符号。
function fmtCompactTotal(n, currency) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  if (Object.is(n, -0)) n = 0;
  if (Math.abs(n) < 1e6) return null;
  const value = new Intl.NumberFormat('en-US', {
    notation: 'compact', maximumSignificantDigits: 3,
  }).format(n);
  const code = (typeof currency === 'string' && currency) ? currency : '';
  return code ? code + ' ' + value : value;
}

// 证券价格：保留 2-4 位有效小数、不附货币符号、无效值→—、-0→0.00（合同 §B）。
function fmtPrice(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
  return (Object.is(n, -0) ? 0 : n).toLocaleString(currentNumberLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

// 当前「单一证券最大权重」百分数 —— 所有用户可见说明的唯一读取口。
// 只读 #mvMaxWeight（百分数输入），归一化为合法数字字符串；非法 / 缺失 / NaN /
// Infinity 一律回退产品默认值 25。不写 DOM、不参与请求或保存；请求路径仍由
// collectPreferencesFromUI 独立负责（÷100 转小数）。禁止各模板各自手写读取。
function currentMaxWeightPct() {
  const el = (typeof document !== 'undefined' && typeof document.getElementById === 'function')
    ? document.getElementById('mvMaxWeight') : null;
  const v = el ? parseFloat(el.value) : NaN;
  return (Number.isFinite(v) && v > 0 && v <= 100) ? String(v) : defaultMaxWeightPct();
}
// 系统默认上限（百分数 / 小数）——浏览器端唯一来源为 config.js 常量。
function defaultMaxWeightPct() {
  const cfg = (typeof window !== 'undefined' && window.PORTFOLIO_CONFIG) ? window.PORTFOLIO_CONFIG : null;
  return (cfg && Number.isFinite(cfg.DEFAULT_MV_MAX_WEIGHT_PCT)) ? cfg.DEFAULT_MV_MAX_WEIGHT_PCT : 80;
}

// ═════════════════════════════════════
// 8. 证券显示名称（J4A：统一证券身份展示，不做翻译、不新增手工名称表）
// ═════════════════════════════════════
// 身份名称真相源：window.__assetValidations（由 applyApiResult 从响应 asset_validations
// 按 normalized_ticker / raw_ticker 双键建立，name 来自后端身份解析 shortName/longName）。
// 内部键、请求、去重、持久化一律继续用 normalized ticker，名称仅用于展示。

// 真实证券显示名：优先身份名称，缺失回退 normalized ticker。不做翻译。
// K4A 之后仅用于「查看身份」详情等允许保留证券名称的少数位置；
// 主要业务展示一律用 tickerDisplayLabel（ticker-only）。
function identityDisplayName(ticker) {
  if (!ticker) return '';
  const key = String(ticker).toUpperCase();
  const av = (typeof window !== 'undefined') ? window.__assetValidations : undefined;
  if (av && Object.prototype.hasOwnProperty.call(av, key) && av[key] && av[key] !== key) {
    return av[key];
  }
  return key; // 回退 normalized ticker（不翻译、不猜测）
}

// K4A：ticker 展示 helper —— 所有主要业务展示只显示 normalized ticker。
// 规则：trim + 大写（复用既有 normalized ticker 形态），保留合法后缀（.HK/.SS/.SZ/-USD 等）；
// 未知值安全回退原 key；不查身份名、不翻译、不新增手工名称表。
// 不适用于特殊业务聚合节点（个股篮子 / Crypto 等由 weightKeyDisplayName 保留业务名称）。
function tickerDisplayLabel(value) {
  if (value == null || value === '') return value == null ? '' : value;
  const s = String(value).trim();
  return s ? s.toUpperCase() : s;
}

// 优化权重键显示名（K4A：ticker-only）。判定顺序：
//   (1) 特殊伪组节点（非证券）：个股篮子 / Crypto 等代码中已明确存在的非证券节点 → 固定展示名。
//   (2) 已确认证券（window.__assetValidations）→ 只显示 normalized ticker（K4A：不再拼接「名称 · ticker」）。
//       ★ 港股 / A 股的 groups[key] 常是 Yahoo/yfinance 返回的证券简称（如 0700.HK→TENCENT、
//         600900.SS→CHINA YANGTZE POWER），这些 key 仍是真实证券，不得用简称覆盖 ticker。
//   (3) 仅当 key 不属于任何已确认证券身份、亦非已知伪组时，才允许使用 groups[key]
//       作为聚合 / 业务分组展示名（保留 window.__groups 既有语义：Proxy 代表组、后端明确分组）。
//   (4) 兜底：原 key。
// 不删除 window.__groups；不改任何 weight key、权重值、请求/响应/后端 groups 结构；不翻译、不新增手工表。
function weightKeyDisplayName(weightKey) {
  if (weightKey == null) return '';
  const k = String(weightKey);
  // (1) 特殊伪组节点（非证券）—— 显示名经 i18n 键映射，机器值 个股篮子 不直出
  if (k === '个股篮子') {
    return (typeof RZLang !== 'undefined' && typeof RZLang.t === 'function')
      ? RZLang.t('optimization.settingsComparison.value.stockBasket')
      : k;
  }
  if (k === 'Crypto') return 'Crypto';
  // (2) 身份集合优先：key 是否为已确认证券 → 只显示 ticker
  const av = (typeof window !== 'undefined') ? window.__assetValidations : undefined;
  const hasIdentity = !!(av && Object.prototype.hasOwnProperty.call(av, k));
  if (hasIdentity) return k;
  // (3) 非证券聚合 / 业务分组（保留 window.__groups 既有语义）
  const groups = (typeof window !== 'undefined') ? window.__groups : undefined;
  if (groups && Object.prototype.hasOwnProperty.call(groups, k)) return groups[k];
  // (4) 兜底
  return k;
}

// 幂等身份映射更新：仅合并响应中给出的项，不清空既有有效映射。
// 名称真相源有两个（均来自后端响应，不新增网络请求、不改契约）：
//   1) 顶层 asset_validations[]（/optimize 等返回：normalized_ticker / raw_ticker → name）
//   2) input.holdings[]（/portfolio-value 与 /optimize 均返回：normalized_ticker → name）
// 两条链路（纯市值 / 优化）都经此入口建立映射，保证 Treemap 与详细持仓在任一路径下都能取到名称。
// 缺字段时保留已有名称（满足「缺名称安全回退」与「不跨账号泄漏」：
// 仅在明确登出 / 切换用户时调用 clearAssetIdentityMap）。
function updateAssetIdentityMap(payload) {
  if (typeof window === 'undefined') return;
  if (!window.__assetValidations) window.__assetValidations = {};
  if (!payload) return;
  // payload 为裸 asset_validations 数组
  if (Array.isArray(payload)) { mergeAvList(payload); return; }
  // payload 为完整响应对象：优先 input.holdings（含名称），再补 asset_validations
  const hold = payload.input && Array.isArray(payload.input.holdings) ? payload.input.holdings : null;
  if (hold) {
    hold.forEach(function (h) {
      if (!h) return;
      const key = h.normalized_ticker || h.resolved_ticker || h.ticker;
      if (key) window.__assetValidations[String(key).toUpperCase()] = h.name || null;
    });
  }
  if (Array.isArray(payload.asset_validations)) mergeAvList(payload.asset_validations);
}

function mergeAvList(list) {
  list.forEach(function (av) {
    if (!av) return;
    const name = av.name || null;
    if (av.normalized_ticker) window.__assetValidations[String(av.normalized_ticker).toUpperCase()] = name;
    if (av.raw_ticker) window.__assetValidations[String(av.raw_ticker).toUpperCase()] = name;
  });
}

// 明确切换账号 / 登出时调用，避免跨账号身份状态泄漏。
function clearAssetIdentityMap() {
  if (typeof window === 'undefined') return;
  window.__assetValidations = {};
}

// K4A：把已确认的额外优化标的注册进身份集合（幂等、不覆盖既有映射）。
// 用途：额外标的（经 /validate-ticker 验证、不在 input.holdings 内）也属于真实证券，
// 注册后 weightKeyDisplayName 判定其为证券 → 优化器权重表只显示 ticker。
// 不改变任何内部 key / 请求契约 / 持久化；名称仅作身份集合值，不参与内部 key。
function registerTickerIdentity(ticker, name) {
  if (typeof window === 'undefined' || !ticker) return;
  if (!window.__assetValidations) window.__assetValidations = {};
  const key = String(ticker).toUpperCase();
  if (Object.prototype.hasOwnProperty.call(window.__assetValidations, key)) return;
  window.__assetValidations[key] = name || null;
}

// K4B：由「原始优化 ticker 列表 + representative_links」派生有效优化池（纯函数）。
// 规则：
//   (1) 对每个原始 ticker：若它是某个 Proxy 的 member（links[B]=A），映射为 representative A；
//       否则保留自身。
//   (2) 映射后去重，保持首次出现的稳定顺序。
//   (3) ticker 统一 trim + 大写（复用既有 normalized ticker 形态）。
//   (4) 不修改传入数组；不修改 representative_links。
// 示例：raw=[QQQI,QQQ,SPYI,IVV,AAPL]，links={QQQI:QQQ,SPYI:IVV} → [QQQ,IVV,AAPL]。
function deriveEffectiveOptimizationTickers(rawOptimizationTickers, representativeLinks) {
  const links = (representativeLinks && typeof representativeLinks === 'object') ? representativeLinks : {};
  const norm = function (s) { return String(s == null ? '' : s).trim().toUpperCase(); };
  const seen = {};
  const out = [];
  const pushOnce = function (t) {
    const u = norm(t);
    if (!u || seen[u]) return;
    seen[u] = 1;
    out.push(u);
  };
  (Array.isArray(rawOptimizationTickers) ? rawOptimizationTickers : []).forEach(function (t) {
    const u = norm(t);
    if (!u) return;
    const repRaw = (links[u] && links[u] !== u) ? links[u] : u;
    pushOnce(repRaw);
  });
  return out;
}
