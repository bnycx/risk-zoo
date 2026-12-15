// optimize-api-ui.js
//
// Phase 5B：从 public/index.html 抽取的优化 API 编排与错误映射逻辑。
// 经典脚本（非 ES module）：以下函数保持全局名称、参数、返回值与副作用不变。
//
// 运行期仍依赖 index.html 中的全局（不迁移）：
//   API_URL / firebase / collectPreferencesFromUI /
//   applyGuestLimitReached /
//   window.__riskzoo_acceptedTickers
//
// 本文件拥有：filterMvOverride / mapOverrideError
// （2026-11-03 自 portfolio.js 迁入——两者是 Optimization 请求侧的 payload 过滤
//   与错误码映射，唯一生产消费者在本文件，归属随调用点内聚于此。）

// 纯函数：发送 optimize 前过滤经典 MV 收益调整，仅保留与当前最终有效资产匹配的 key。
// 无法匹配的旧 key（如已移除标的、或个股篮子⇄独立个股切换导致的命名差异）一律不发送，
// 避免后端因 unknown asset 返回 400。返回新对象，不修改入参。
// （个股篮子与独立个股的 effective_assets 名称天然不同，故不会互相套用——无需额外分支。）
function filterMvOverride(override, effectiveAssets) {
  if (!override || typeof override !== 'object') return {};
  if (!effectiveAssets || !effectiveAssets.length) return {};
  const eff = new Set(effectiveAssets.map(function (k) { return String(k).toUpperCase(); }));
  const out = {};
  for (const k of Object.keys(override)) {
    if (eff.has(String(k).toUpperCase())) out[k] = override[k];
  }
  return out;
}

// 请求侧防御：从 override 过滤宇宙中扣除本次已折叠的篮子成员，
// 避免旧客户端/旧偏好残留的成员 key 进入 /optimize payload。synthetic 篮子标签另加。
function excludeBasketMembersFromUniverse(universe, members) {
  if (!Array.isArray(members) || !members.length) return universe;
  const canon = function (t) {
    return (typeof canonicalOverrideTicker === 'function')
      ? canonicalOverrideTicker(t) : String(t == null ? '' : t).trim().toUpperCase();
  };
  const folded = {};
  members.forEach(function (m) { const c = canon(m); if (c) folded[c] = 1; });
  return (universe || []).filter(function (t) { return !folded[canon(t)]; });
}

// 把后端 override 越界错误码映射为对用户友好的提示（不含技术细节/字段名泄露）。
// 仅处理 override 越界这一类；其它错误返回 null，由调用方回落到通用映射。
// 注意：5000% 之类的极端输入由 collect 先 ÷100 转成 50 发给后端，后端再用本映射
// 返回明确错误——这只是一个「被后端拒绝」的事实，不是正确的产品契约。
function mapOverrideError(code) {
  if (code === 'invalid_override_value' || code === 'invalid_factor_override_value') {
    return RZLang.t('optimization.securityOverride.error.valueOutOfRange');
  }
  return null;
}

// 把后端非 2xx（或 2xx 带 error）响应翻译成对用户友好、不含技术细节/凭据的文案。
// 优先级：HTTP status === 429 优先；同时兼容 JSON {"error":"rate_limited"}。
// 绝不返回 rate_limited / unauthorized / HTTP 429 / 原始 JSON / Retry-After / UID / IP / Token / Secret。
/*__MAP_API_ERROR_START__*/
function mapApiError(status, errorCode) {
  if (status === 429 || errorCode === 'rate_limited') {
    return RZLang.t('optimization.error.rateLimited');
  }
  if (status === 401 || errorCode === 'unauthorized') {
    return RZLang.t('optimization.error.signInRequired');
  }
  if (status === 403) {
    return RZLang.t('optimization.error.permissionDenied');
  }
  if (status >= 500 && status < 600) {
    return RZLang.t('optimization.error.serviceUnavailable');
  }
  return RZLang.t('optimization.error.generic');
}
/*__MAP_API_ERROR_END__*/

// 调后端 server.py — 收集用户持仓 → 后端 yfinance 拉历史 → skfolio 算 → 返回最优权重
// 已登录则附带 Firebase ID token（后端设置了 FIREBASE_PROJECT_ID 时会校验）
// 错误映射：把后端非 2xx 响应翻译成对用户友好、不含技术细节/凭据的文案。
// 成功响应在同一请求链内消费权威 effective_tickers：只更新本次显示，不写 Preferences、
// 不永久删除 saved extra 意图、不发起第二次优化请求。可选调用兼容按需抽取的离线沙箱。
// 构造 /optimize 请求体的业务字段：代表关系 -> 本次优化标的池 -> 个股篮子 ->
// 登录用户的 override / 因子覆盖。字段插入顺序与取值逐字保持不变；
// 仅把这段装配逻辑移到独立 helper，使 callOptimizeApi 的近似圈复杂度与
// 有效行数回落到零债务线内，请求与后端契约完全不变。
function _buildOptimizeRequestBody(body, user) {
  // 经典 MV 用户设置（P9 方案 B 第二阶段）：仅登录用户附带偏好；游客省略，
  // 后端对无 X-User-Uid 的请求强制默认并忽略任何伪造的 mv_* 参数。
  // 证券代理关系：仅登录用户随请求发送会话映射；游客强制空映射 {}，并在请求前清空前端残留草稿，
  // 杜绝复用登录前 / 上一账号留下的映射。无映射时发送 {}，保持前后端契约稳定。
  // Oracle 阶段 1 仅校验与回显，不改变优化结果。
  let prefs = null;
  if (user) {
    prefs = (typeof collectPreferencesFromUI === 'function') ? collectPreferencesFromUI() : null;
  }
  // 代表关系请求装配委托给 representative-links-ui.js 的 buildOptimizeRepLinks：
  // 登录用户按合并作用域过滤（放行组合外已验证代表），游客强制空映射并清空残留草稿。
  const repLinks = (typeof buildOptimizeRepLinks === 'function') ? buildOptimizeRepLinks(prefs) : {};
  body.representative_links = (repLinks && Object.keys(repLinks).length) ? repLinks : {};
  // 阶段 I：本次优化标的（权威优化池 = 真实持仓默认进入 + 会话验证的额外标的）。
  // K4B：发送「有效优化池」（member→representative 折叠后、去重、稳定序）。
  // 依据后端契约（server.py 阶段 I）：optimization_tickers 存在即权威池、不再按
  // representative_links 二次过滤 → 前端必须发送有效池，代理折叠才进入优化。
  // 仅发送归一化代码数组；字段缺失或为空数组时旧 /optimize 走 additional 兼容路径。
  // 绝不发送给 /portfolio-value（见 callPortfolioValueApi）。
  if (typeof getEffectiveOptimizationTickers === 'function') {
    // K4B：始终发送有效优化池（不含被代理 member）；空数组表示用户排除过多，
    // 由 Oracle 走新路径并按门禁/下限报错（不回退旧 additional 路径）。
    body.optimization_tickers = getEffectiveOptimizationTickers();
  } else if (typeof getOptimizationTickers === 'function') {
    body.optimization_tickers = getOptimizationTickers();
  }
  // 阶段 I（补充）：mv_stock_basket 始终为数组，绝不发送 true（无论游客 / 登录）。
  // 开关关闭或篮子为空 → 发送 []；打开且有显式成员 → 发送归一化去重「有效成员」数组
  // （K4B：member 已折叠为 representative，不发送被代理 member）。
  const _sb = (typeof getOptimizationBasket === 'function') ? getOptimizationBasket() : [];
  const _sbOn = (typeof mvStockBasketEnabled !== 'undefined') ? !!mvStockBasketEnabled : false;
  body.mv_stock_basket = (_sbOn && _sb.length) ? _sb : [];
  // 经典 MV 收益调整 / 因子覆盖 / 偏好持久化：仅登录用户分支处理，游客不发送、不持久化。
  if (user && prefs) {
    // 收益调整过滤宇宙 = 本次请求自身的优化宇宙：直接复用上方已装配的
    // body.optimization_tickers（有效优化池 = 原始池 × representative_links 折叠后），
    // 与本次发送的优化池严格同源；本次发送非空篮子成员数组时「个股篮子」才可能
    // 成为有效资产，一并纳入。绝不使用上一轮优化结果：刷新后首次请求也必须携带
    // 已保存的收益调整。后端仍是最终有效资产（历史门禁 / Crypto 剔除 / 分组）的
    // 唯一权威过滤边界——宇宙内但被门禁剔除的 key 沿用后端既有 invalid_override_key
    // 语义（400），本层不猜测门禁结果；Crypto 恒被门禁剔除，不在宇宙内。
    let _ovUniverse = Array.isArray(body.optimization_tickers) ? body.optimization_tickers : [];
    if (Array.isArray(body.mv_stock_basket) && body.mv_stock_basket.length) {
      _ovUniverse = (typeof excludeBasketMembersFromUniverse === 'function')
        ? excludeBasketMembersFromUniverse(_ovUniverse, body.mv_stock_basket) : _ovUniverse;
      _ovUniverse = _ovUniverse.concat(['个股篮子']);
    }
    const _ovFiltered = (typeof filterMvOverride === 'function')
      ? filterMvOverride(prefs.mv_expected_returns_override, _ovUniverse)
      : prefs.mv_expected_returns_override;
    body.mv_max_weight = prefs.mv_max_weight;
    body.mv_expected_returns_override = _ovFiltered;
    body.factor_expected_returns_override = prefs.factor_expected_returns_override;
  }
  return body;
}

// 组合级写入 body 的统一装配：helper 缺席时保持旧请求形状；登录用户 ID 缺失时
// 由 RZPortfolioScope fail closed，不向服务端发无归属请求。
function rzBodyForWrite(body, user) {
  if (typeof RZPortfolioScope === 'undefined') return body;
  return RZPortfolioScope.bodyForWrite(body, user && user.uid);
}

async function callOptimizeApi(tickers) {
  const headers = { 'Content-Type': 'application/json' };
  let user = null;
  try {
    if (typeof firebase !== 'undefined' && firebase.auth) user = firebase.auth().currentUser;
    if (user) headers['Authorization'] = 'Bearer ' + await user.getIdToken();
  } catch (e) { /* 未初始化 Firebase 时忽略 */ }
  let body = { tickers };
  // 用户已明确接受的规范化/建议代码（确认标记）：随请求发送，供后端写入
  // identity_user_confirmed_at（仅本次计算内有效的会话级状态，不持久化到本地）。
  if (typeof window !== 'undefined' && window.__riskzoo_acceptedTickers
      && window.__riskzoo_acceptedTickers.size) {
    body.accepted_tickers = Array.from(window.__riskzoo_acceptedTickers);
  }
  _buildOptimizeRequestBody(body, user);
  // 计算型 POST：登录请求显式携带 Oracle 恢复出的当前组合 ID；缺失即 fail closed。
  body = rzBodyForWrite(body, user);
  const resp = await fetch(API_URL, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(body),
    cache: 'no-cache'
  });
  if (!resp.ok) {
    // 按 HTTP 状态映射友好提示；不暴露 Retry-After / UID / IP / Token / 原始 JSON / 技术错误。
    // 游客滚动一小时 3 次额度用尽（Worker 返回 429 + guest_calculation_limit_reached + 中文 message + retry_after_seconds）：
    // 直接采用 Worker 提供的中文友好文案（已在服务端写好，无技术泄露）。
    // 按 retry_after_seconds 启动本地倒计时并禁用按钮（服务端权威，优先于本地估算）。
    let friendly = null;
    // j 在 try 之前声明：解析结果下方的 override 错误映射仍要读它。
    // 若声明在 try 块内（块级绑定），块外读取会 ReferenceError，把后端结构化错误
    // 与状态码友好映射一并覆盖掉。响应体非 JSON 时 j 保持 null，走通用映射。
    let j = null;
    try {
      j = await resp.json();
      if (j && j.error === 'guest_calculation_limit_reached' && typeof j.message === 'string') {
        friendly = j.message;
        applyGuestLimitReached(j.retry_after_seconds);
      }
    } catch (e) { /* 响应体非 JSON 时忽略，走下方通用映射 */ }
    if (!friendly) {
      // override 越界（POST /optimize 与 PUT /preferences 共用同一拒绝码）映射为用户可理解提示
      const oe = (typeof mapOverrideError === 'function') ? mapOverrideError(j && j.error) : null;
      friendly = oe || mapApiError(resp.status);
    }
    throw new Error(friendly);
  }
  const data = await resp.json(); globalThis.applyEffectiveOptimizationResult?.(data);
  // 成功响应（2xx）才检查业务 error 字段；不在此处理限流/鉴权（已由 HTTP 状态拦截）。
  if (data.error) {
    // 仅当后端在 2xx 下返回业务错误（如输入不合法）时透出，不做技术泄露。
    throw new Error(RZLang.t('optimization.error.generic'));
  }
  return data;
}

// 阶段 C：仅计算组合市值（POST /portfolio-value，纯估值）。
// 与 callOptimizeApi 完全独立：
//   - 发送真实 tickers 与 shares（+ 已登录 Bearer token）；二者恒为 shares > 0 的估值子集，
//     另可选携带 holdings_all（完整持仓，含 shares = 0 观察证券）仅供落库，绝不参与估值；
//   - representative_links 直接来自当前前端 mvRepresentativeLinks（与 Treemap 同源）：
//     用户在页面修改代理关系但尚未保存时，Treemap 与 Outlook 必须共用这份「当前映射」，
//     故随请求发送（登录用户请求未携带时后端回退已保存偏好；游客仅显式携带时生效，
//     均不依赖 / 不写入持久化偏好）；绝不发送 mv_* / factor_*；
//   - 成功只返回 Oracle 的逐项估值与 Total NAV，前端据此更新估值状态，不构造优化结果；
//   - 游客允许调用且不消耗优化额度（Worker 不扣 GuestQuota）。
// 依赖 index.html 全局 PORTFOLIO_VALUE_URL / API_URL（同源派生）。

// 当前前端代理映射（与 Treemap 同源）：未保存的编辑也随 /portfolio-value 请求发送，
// 使 Outlook 与 Treemap 使用同一份「当前映射」（而非旧的持久化映射）。
// 抽为顶层 helper：保持 callPortfolioValueApi 的近似圈复杂度不随本次接线恶化；
// 缺省保护为 {}（mvRepresentativeLinks 未定义 / 非对象时不抛引用错误）。
function getCurrentRepresentativeLinks() {
  if (typeof mvRepresentativeLinks === 'undefined') return {};
  if (!mvRepresentativeLinks || typeof mvRepresentativeLinks !== 'object') return {};
  return mvRepresentativeLinks;
}

async function callPortfolioValueApi(tickers, shares, holdingsAll) {
  const headers = { 'Content-Type': 'application/json' };
  let user = null;
  try {
    if (typeof firebase !== 'undefined' && firebase.auth) user = firebase.auth().currentUser;
    if (user) headers['Authorization'] = 'Bearer ' + await user.getIdToken();
  } catch (e) { /* 未初始化 Firebase 时忽略 */ }
  // 当前前端代理映射（与 Treemap 同源）：未保存的编辑也随请求发送（见 getCurrentRepresentativeLinks）。
  const links = getCurrentRepresentativeLinks();
  let body = { tickers, shares, representative_links: links };
  // 完整持仓（含 shares = 0 的虚拟持仓）随估值请求一并上送，仅供 Oracle 落库 holdings_json。
  // 仅在「完整持仓条数 ≠ 估值子集条数」时携带（存在 0 股行）；无 0 股行时请求体形状
  // 逐字节保持旧客户端形态。holdings_all 绝不并入 tickers / shares 估值子集：
  // 0 股不参与市值 / 权重 / 收益 / 风险 / NAV。
  // 用数组筛选装配同一条件：本函数复杂度为既有登记债务，不得因本批新增判定而恶化。
  [holdingsAll].filter(Array.isArray).filter(function (a) { return a.length !== tickers.length; })
    .forEach(function (a) { body.holdings_all = a; });
  // 组合市值写入指定组合；登录请求缺 ID 时 fail closed，不借 active 指针归属。
  body = rzBodyForWrite(body, user);
  const url = (typeof PORTFOLIO_VALUE_URL !== 'undefined' && PORTFOLIO_VALUE_URL)
    ? PORTFOLIO_VALUE_URL
    : API_URL.replace(/\/optimize$/, '/portfolio-value');
  const resp = await fetch(url, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(body),
    cache: 'no-cache'
  });
  if (!resp.ok) {
    // 错误映射与 callOptimizeApi 同口径：不暴露 Retry-After / UID / IP / Token / 原始 JSON。
    // 组合市值独立额度用尽（429 + value_calculation_limit_reached）：
    //   直接采用 Worker 提供的中文友好文案（服务端已写好，无技术泄露），
    //   按 retry_after_seconds / reset_at 启动本地倒计时并禁用按钮（服务端权威）。
    let friendly = null;
    let j = null;
    try {
      j = await resp.json();
      if (j && j.error === 'value_calculation_limit_reached' && typeof j.message === 'string') {
        friendly = j.message;
        if (typeof applyValueLimitReached === 'function') {
          applyValueLimitReached(j.retry_after_seconds, j.reset_at);
        }
      } else if (j && typeof j.message === 'string') {
        friendly = j.message;
      }
    } catch (e) { /* 响应体非 JSON 时忽略，走下方通用映射 */ }
    if (!friendly) {
      // 固定英文映射已全部接入 portfolio.valuation.error.*（与 optimization.error.* 分开：
      // 组合市值为纯估值请求，不消耗优化额度）。沿用本文件 mapApiError 的既有 RZLang.t 访问模式。
      if (resp.status === 429) {
        friendly = RZLang.t('portfolio.valuation.error.rateLimited');
      } else if (resp.status === 401) {
        friendly = RZLang.t('portfolio.valuation.error.signInRequired');
      } else if (resp.status === 403) {
        friendly = RZLang.t('portfolio.valuation.error.forbidden');
      } else if (resp.status >= 500 && resp.status < 600) {
        friendly = RZLang.t('portfolio.valuation.error.unavailable');
      } else {
        friendly = RZLang.t('portfolio.valuation.error.generic');
      }
    }
    // C6A 消费者统一：Error 携带 HTTP 状态码（如 stale-write 409），供
    // doCalculateValue 的 catch 区分「保存时状态已变化」与普通失败。
    // 仅前端内部错误对象扩展，不改变请求与后端契约。
    const _err = new Error(friendly);
    _err.status = resp.status;
    throw _err;
  }
  const data = await resp.json();
  if (data.error) {
    // 2xx 业务错误：与下方固定状态码映射共用 generic key（EN 输出与接线前逐字相同）。
    throw new Error(RZLang.t('portfolio.valuation.error.generic'));
  }
  return data;
}

// 年初至今表现（POST /portfolio-ytd）：与 /portfolio-value 完全独立的只读接口。
// 鉴权沿用同一机制：前端只带 Firebase Bearer token；X-Origin-Secret / X-User-Uid 由
// Cloudflare Worker 验签后注入（见 src/worker_upstream.js），前端绝不自行设置。
// 请求体复用 getCurrentRepresentativeLinks（与 Treemap / /portfolio-value 同源映射）。
// 任何失败都收敛为 {status:'data_unavailable'}，绝不抛出到估值流程，保证 YTD 失败不影响估值。
async function callPortfolioYtdApi(tickers, shares, holdingsAll, fetchFn) {
  const headers = { 'Content-Type': 'application/json' };
  let user = null;
  try {
    if (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) {
      user = firebase.auth().currentUser;
      headers['Authorization'] = 'Bearer ' + await user.getIdToken();
    }
  } catch (e) { /* 未初始化 Firebase 时按游客处理 */ }
  let body = { tickers, shares, representative_links: getCurrentRepresentativeLinks() };
  [holdingsAll].filter(Array.isArray).filter(function (a) { return a.length !== tickers.length; })
    .forEach(function (a) { body.holdings_all = a; });
  const url = (typeof API_URL === 'string') ? API_URL.replace(/\/optimize$/, '/portfolio-ytd') : '/portfolio-ytd';
  try {
    // YTD 是只读计算，但登录请求仍须有明确组合来源；失败收敛为既有 data_unavailable。
    body = rzBodyForWrite(body, user);
    const fetchImpl = (typeof fetchFn === 'function') ? fetchFn : globalThis.fetch;
    const resp = await fetchImpl(url, {
      method: 'POST', headers: headers, body: JSON.stringify(body), cache: 'no-cache'
    });
    if (!resp.ok) return { status: 'data_unavailable' };
    const data = await resp.json();
    if (!data || typeof data !== 'object' || typeof data.status !== 'string') {
      return { status: 'data_unavailable' };
    }
    return data;
  } catch (e) {
    return { status: 'data_unavailable' };
  }
}
