// asset-validation-authoritative-adapter.js
//
// C6A-2C：future authoritative 输入的【纯适配层】。
// 只负责把 CurrentValuationSnapshot 权威状态映射为前端 View 行，不渲染、不碰 DOM、不发起网络请求。
//
// 三条严格边界：
//   A. 本模块只读 input.holdings 的权威状态，绝不反向伪造 legacy asset_validations。
//   B. 不读取 optimization_eligibility / suggested_ticker / duplicate / legacy validation_message
//      （future 行不保证存在，也不要求存在）。
//   C. 不修改传入 holdings、不写回 input、不派生 legacy validation_status。
//
// 本模块由 asset-validation-ui.js 在之前加载（经典脚本全局作用域共享），
// 对外只暴露纯函数与常量，绝不包含：操作 DOM / innerHTML / fetch / 读取 endpoint /
// 读取数据库 / 调用 Treemap / 调用优化 / 伪造 legacy validation_status /
// 读取 optimization_eligibility 等 / 增加全局可变状态 / Preview fixture 或 debug 开关。

// future 输入的识别信号：CurrentValuationRow.valuation_status 真实封闭词汇
// （current_valuation_row.ValuationStatus：valued / unvalued）。
const AUTHORITATIVE_VALUATION_STATUSES = { valued: 1, unvalued: 1 };

// View 分类（前端展示用，只有三种，不新增第四种）。
const VIEW_STATUS_VALID = 'valid';
const VIEW_STATUS_WARNING = 'warning';
const VIEW_STATUS_UNAVAILABLE = 'unavailable';

// 11 个 canonical drop_reason 机器码 → 用户文案。
// 来源：current_valuation_orchestrator.CANONICAL_DROP_REASONS（9）+ pipeline.B1_DROP_REASONS（+2）。
// 只覆盖真实存在的码；未知码走稳定通用文案；绝不读取后端异常文本 / stack trace /
// 数据库持久化失败信息。legacy validation_message 不走本表（原样保留）。
// 只存机器码 → message key 的映射，文案唯一来源为 i18n-messages.js（RZLang.t）。
// 未知 / 缺失 drop_reason 走 UNKNOWN_DROP_REASON_MESSAGE（不暴露内部原因）。
const DROP_REASON_MESSAGES = {
  invalid_format: 'portfolio.validation.authoritative.drop.invalidFormat',
  invalid_suffix: 'portfolio.validation.authoritative.drop.invalidSuffix',
  invalid_shares: 'portfolio.validation.authoritative.drop.invalidShares',
  duplicate_after_normalization: 'portfolio.validation.authoritative.drop.duplicateAfterNormalization',
  price_unavailable: 'portfolio.validation.authoritative.drop.priceUnavailable',
  currency_unknown: 'portfolio.validation.authoritative.drop.currencyUnknown',
  currency_conflict: 'portfolio.validation.authoritative.drop.currencyConflict',
  exchange_mismatch: 'portfolio.validation.authoritative.drop.exchangeMismatch',
  fx_unavailable: 'portfolio.validation.authoritative.drop.fxUnavailable',
  invalid_unit_scale: 'portfolio.validation.authoritative.drop.invalidUnitScale',
  unsupported_currency: 'portfolio.validation.authoritative.drop.unsupportedCurrency'
};

// 未知 / 缺失 drop_reason 的稳定通用文案 key（不暴露内部原因）。
const UNKNOWN_DROP_REASON_MESSAGE = 'portfolio.validation.authoritative.drop.unknown';

// future warning 行文案：按 CurrentAssetSnapshot 真实封闭词汇给出原因。
const AUTHORITATIVE_WARNING_MESSAGES = {
  identity_incomplete: 'portfolio.validation.authoritative.warning.identityIncomplete',
  price_degraded: 'portfolio.validation.authoritative.warning.priceDegraded',
  price_stale: 'portfolio.validation.authoritative.warning.priceStale',
  currency_unknown: 'portfolio.validation.authoritative.warning.currencyUnknown',
  currency_unsupported: 'portfolio.validation.authoritative.warning.currencyUnsupported',
  currency_conflict: 'portfolio.validation.authoritative.warning.currencyConflict'
};

const AUTHORITATIVE_WARNING_FALLBACK = 'portfolio.validation.authoritative.warning.fallback';

// 机器码 → 用户文案（集中式映射，唯一入口）。未知码与缺失码一律走通用文案。
function dropReasonMessage(code) {
  const c = (code == null) ? '' : String(code);
  return RZLang.t(DROP_REASON_MESSAGES[c] || UNKNOWN_DROP_REASON_MESSAGE);
}

// future authoritative holdings 是否携带权威状态（至少一个行有真实 valuation_status）。
// legacy holdings 行不含 valuation_status（旧 live _make_holding 无此字段），故不会误判。
function holdingsCarryAuthoritativeStatuses(holdings) {
  if (!Array.isArray(holdings)) return false;
  for (let i = 0; i < holdings.length; i++) {
    const r = holdings[i];
    if (r && typeof r === 'object' && !!AUTHORITATIVE_VALUATION_STATUSES[r.valuation_status]) {
      return true;
    }
  }
  return false;
}

// future authoritative 行 → 前端 View 行。
// 只消费阶段契约允许的字段，不读取 optimization_eligibility / suggested_ticker /
// duplicate / legacy validation_message（future 行不保证存在，也不要求存在）。
// view_status 由 authoritativeRowKind 统一派生（单一分类事实来源，避免与 UI 层重复）。
function authoritativeValidationView(row) {
  const r = row || {};
  return {
    raw_ticker: r.raw_ticker,
    normalized_ticker: r.normalized_ticker,
    resolved_ticker: r.resolved_ticker,
    name: r.name,
    exchange: r.exchange,
    exchange_label: r.exchange_label,
    quote_type: r.quote_type,
    native_currency: r.native_currency,
    native_price: r.native_price,
    price_as_of: r.price_as_of,
    market_state: r.market_state,
    price_source: r.price_source,
    identity_status: r.identity_status,
    price_status: r.price_status,
    currency_status: r.currency_status,
    sector_status: r.sector_status,
    valuation_status: r.valuation_status,
    drop_reason: r.drop_reason,
    view_status: authoritativeRowKind(r)
  };
}

// 纯分类：future 行 → valid / warning / unavailable（仅依据 Schema 真实封闭词汇）。
//   1) valuation_status !== 'valued'            → unavailable（绝不凭空生成 valid）
//   2) valued 且 identity/price/currency 均 valid → valid
//   3) valued 但任一为 degraded / stale / incomplete / unknown / unsupported / conflict
//                                                → warning
//   4) sector_status 不参与分类——行业数据失败不得阻断已成功的估值
function authoritativeRowKind(row) {
  const r = row || {};
  if (r.valuation_status !== 'valued') return VIEW_STATUS_UNAVAILABLE;
  if (r.identity_status === 'valid' && r.price_status === 'valid'
    && r.currency_status === 'valid') {
    return VIEW_STATUS_VALID;
  }
  return VIEW_STATUS_WARNING;
}

// 失败行文案（future）：只按 drop_reason 机器码映射，绝不展示内部异常文本。
function authoritativeFailureMessage(a) {
  return dropReasonMessage(a && a.drop_reason);
}

// future warning 行文案：按真实 aspect status 给出原因，不虚构、不读异常文本。
function authoritativeWarningMessage(a) {
  const r = a || {};
  if (r.identity_status === 'incomplete') return RZLang.t(AUTHORITATIVE_WARNING_MESSAGES.identity_incomplete);
  if (r.price_status === 'degraded') return RZLang.t(AUTHORITATIVE_WARNING_MESSAGES.price_degraded);
  if (r.price_status === 'stale') return RZLang.t(AUTHORITATIVE_WARNING_MESSAGES.price_stale);
  if (r.currency_status === 'unknown') return RZLang.t(AUTHORITATIVE_WARNING_MESSAGES.currency_unknown);
  if (r.currency_status === 'unsupported') return RZLang.t(AUTHORITATIVE_WARNING_MESSAGES.currency_unsupported);
  if (r.currency_status === 'conflict') return RZLang.t(AUTHORITATIVE_WARNING_MESSAGES.currency_conflict);
  return RZLang.t(AUTHORITATIVE_WARNING_FALLBACK);
}

// future authoritative 输入的唯一适配入口（双输入 dispatcher 在 asset-validation-ui.js 调用）。
// 返回 { source:'authoritative', rows }。不修改传入 holdings。
function adaptAuthoritativeAssetValidationRows(holdings) {
  return { source: 'authoritative', rows: (holdings || []).map(authoritativeValidationView) };
}

// all-unvalued 失败 DTO 的 unvalued_rows（后端安全机器码 View：index / raw_ticker /
// normalized_ticker / reason）→ authoritative View 行。复用同一份 drop_reason 文案表
// 与分类规则，使逐行失败原因在输入行可见，而不是只显示组合级笼统提示。
// 只消费机器码与 ticker；不读异常文本、不推断缺失字段、不伪造身份 / 价格状态。
// 非数组 / 非法元素一律跳过；不修改传入 rows。
function adaptUnvaluedRowsToAssetValidationViews(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.filter(function (r) {
    return r && typeof r === 'object' && !Array.isArray(r);
  }).map(function (r) {
    return {
      raw_ticker: (r.raw_ticker != null) ? r.raw_ticker : null,
      normalized_ticker: (r.normalized_ticker != null) ? r.normalized_ticker : null,
      resolved_ticker: null,
      name: null,
      exchange: null,
      exchange_label: null,
      quote_type: null,
      native_currency: null,
      native_price: null,
      price_as_of: null,
      market_state: null,
      price_source: null,
      identity_status: null,
      price_status: null,
      currency_status: null,
      sector_status: null,
      valuation_status: 'unvalued',
      drop_reason: (r.reason != null) ? String(r.reason) : null,
      view_status: VIEW_STATUS_UNAVAILABLE,
    };
  });
}
