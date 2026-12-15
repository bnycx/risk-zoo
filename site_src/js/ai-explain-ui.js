// public/js/ai-explain-ui.js — AI Explanation 职责（B6 自 index.html 主内联脚本提取）。
//
// 职责（严格限定，不扩展）：
//   1. AI 专属配置：AI_EXPLAIN_URL（自 PORTFOLIO_CONFIG 读取、占位符回退 null）、
//      language（payload.language，由当前界面语言经 RZLang.currentLang() 派生：en→en，其余→zh-CN；不维护独立固定状态）、
//      EXPLAIN_MAX_BODY_BYTES（前端请求体上限，与 Worker EXPLAIN_MAX_BODY_BYTES 严格一致）。
//   2. payload 构造：sanitizeExplainWeights / buildExplainRiskContext /
//      collectExplainQuestionContext / buildExplainPayload（B5 已拆分，保留 AI BUILD marker）。
//   3. 请求与渲染：submitAiQuestion / requestAiExplanation / renderExplainFields /
//      mapExplainError（AI MAP ERROR marker）/ fitPayloadToLimit（FIT PAYLOAD marker）。
//   4. 生命周期：clearAiExplanation / showAiExplainPrompt。
//
// 状态：_aiExplaining / _aiLastPayloadKey / _aiApiResult / _aiMaxSharpe（页面会话级）；
//       响应隔离：_aiReqSeq / _aiReqIdentity（AI 专属单调序号 + 稳定账号 identity，独立于优化 / 组合市值）。
// 依赖（仅调用期）：firebase（登录 token）、fetch、DOM #aiExplainCard / #aiExplainBody /
//       #aiExplainResult / #mvMaxWeight、mvRepresentativeLinks / getProxyFoldCount /
//       getEffectiveOptimizationTickers（主内联脚本定义，typeof 守卫读取）。
// 约束：顶层 classic function declarations + 顶层 let/const；无 IIFE、无 use strict、
//       无 import/export；不显式写 window；不建立第二份状态；不改文案与请求字节。

// P6：独立的 AI 解释端点（与 API_URL 分开配置，避免字符串拼接出错）
const _cfgAi = window.PORTFOLIO_CONFIG && window.PORTFOLIO_CONFIG.AI_EXPLAIN_URL;
const AI_EXPLAIN_URL = (_cfgAi && !/YOURDOMAIN|YOUR_/i.test(_cfgAi)) ? _cfgAi : null;

// L3.3：前端请求体上限，与 Worker EXPLAIN_MAX_BODY_BYTES 严格一致（不得提高）。
const EXPLAIN_MAX_BODY_BYTES = 4096;


// ═════════════════════════════════════
// 6.5 AI Explanation (POST /api/explain)
//    仅作量化结果的文字补充，绝不覆盖/替换/修改权重、收益、波动、夏普、图表、报告或下载内容。
//    所有模型输出只用 textContent 渲染，绝不 innerHTML。
// ═════════════════════════════════════
let _aiExplaining = false;        // 是否正在请求
let _aiLastPayloadKey = null;     // 防止同一结果重复生成
let _aiApiResult = null;          // L3.3：保留当前结果用于重复提问
let _aiMaxSharpe = null;          // L3.3：当前 max_sharpe
let _aiReqSeq = 0;                // AI 专属单调请求序号（独立于优化 / 组合市值）
let _aiReqIdentity = null;        // 请求发起时捕获的稳定账号 identity（currentOptimizeIdentity）

// 从真实 max_sharpe + 整体 apiResult 构造 /api/explain 请求体；不满足后端要求则返回 null（不调用 API）。
// 安全排除：绝不夹带 frontier / report_html / report_md / assets 完整对象 / 历史价格 / 原始页面 /
//           用户自由文本 / UID / email / IP / Cookie / Origin Secret / 请求头 / Oracle 日志。
// 仅从真实结果中提取结构化数字（含可选 min_variance 对比与风险贡献），绝不发送文字结论。
//
// B5：buildExplainPayload 拆分为三个职责明确的 helper（均定义于 marker 之前，保持 marker 只包
//     单一 buildExplainPayload 的提取契约）：
//   - sanitizeExplainWeights           纯函数：校验/过滤/归一化权重并校验统计量，产出基础中间值。
//   - buildExplainRiskContext          纯函数：按显式参数计算 risk_contrib / min_variance 中间结果。
//   - collectExplainQuestionContext    页面上下文采集器（非纯函数）：收集 question / max_weight_pct /
//                                       proxy 折叠 / pool_size，不修改 DOM 与全局状态、不发网络。
function sanitizeExplainWeights(maxSharpe) {
  if (!maxSharpe || typeof maxSharpe !== 'object') return null;
  const wObj = maxSharpe.weights;
  if (!wObj || typeof wObj !== 'object') return null;

  // 仅保留合法标的：key 为字符串、≤15 字符、仅资产代码字符；value 为有限非负数字
  let entries = Object.entries(wObj).filter(([t, w]) =>
    typeof t === 'string' && t.length >= 1 && t.length <= 15 &&
    /^[A-Za-z0-9.\-]+$/.test(t) &&
    typeof w === 'number' && isFinite(w) && w >= 0
  );
  if (entries.length < 2) return null;

  // 最多保留 12 个标的：超过则按权重降序取前 12（保留权重最大的部分组合）
  if (entries.length > 12) {
    entries.sort((a, b) => b[1] - a[1]);
    entries = entries.slice(0, 12);
  }

  const sum = entries.reduce((s, [, w]) => s + w, 0);
  if (!(sum > 0) || !isFinite(sum)) return null;

  // 重新归一化，使 weights 总和≈1（保留所有合法非负权重，不丢弃近零仓位破坏总和）
  const weights = {};
  entries.forEach(([t, w]) => { weights[t] = w / sum; });

  const ret = maxSharpe.return;
  const vol = maxSharpe.volatility;
  const shp = maxSharpe.sharpe;
  if (![ret, vol, shp].every(v => typeof v === 'number' && isFinite(v))) return null;

  return { tickers: entries.map(([t]) => t), weights: weights, ret: ret, vol: vol, shp: shp };
}

// 纯函数：根据显式参数（maxSharpe / apiResult / 已归一化 weights）计算 risk_contrib 与
// min_variance 的中间结果；全部依赖经参数传入，不读取 DOM / Firebase / 全局可变状态。
// 返回对象仅含通过校验的键（risk_contrib / min_variance 可同时缺失）。
function buildExplainRiskContext(maxSharpe, apiResult, weights) {
  const ctx = {};
  // 风险贡献（来自真实 max_sharpe；百分比 → 小数），仅当真实存在且合法、且键属于本组合
  const rc = maxSharpe.risk_contrib;
  if (rc && typeof rc === 'object') {
    const rcOut = {};
    let ok = true;
    for (const [k, v] of Object.entries(rc)) {
      if (typeof k !== 'string' || !/^[A-Za-z0-9.\-]+$/.test(k) || !(k in weights)) { ok = false; break; }
      if (typeof v !== 'number' || !isFinite(v) || v < 0 || v > 100) { ok = false; break; }
      rcOut[k] = v / 100;
    }
    if (ok && Object.keys(rcOut).length >= 1) ctx.risk_contrib = rcOut;
  }

  // min_variance 对比（来自真实 apiResult；百分比 → 小数），仅当真实存在且合法
  const mv = apiResult && apiResult.min_variance;
  if (mv && typeof mv === 'object' && mv.weights && typeof mv.weights === 'object') {
    const mvw = {};
    let ok = true, msum = 0;
    for (const [k, v] of Object.entries(mv.weights)) {
      if (typeof k !== 'string' || !/^[A-Za-z0-9.\-]+$/.test(k) || !(k in weights)) { ok = false; break; }
      if (typeof v !== 'number' || !isFinite(v) || v < 0) { ok = false; break; }
      mvw[k] = v / 100; msum += v / 100;
    }
    const mret = mv.return, mvol = mv.volatility, mshp = mv.sharpe;
    if (ok && Object.keys(mvw).length >= 1 && Math.abs(msum - 1) < 1e-6 &&
        [mret, mvol, mshp].every(x => typeof x === 'number' && isFinite(x))) {
      ctx.min_variance = { return: mret / 100, volatility: mvol / 100, sharpe: mshp, weights: mvw };
    }
  }
  return ctx;
}

// 页面上下文采集器（非纯函数，职责明确标注）：仅在 question 有效时收集 question /
// max_weight_pct（读 #mvMaxWeight）/ proxy 折叠摘要（读 mvRepresentativeLinks 与
// getProxyFoldCount）/ pool_size（读 getEffectiveOptimizationTickers）。
// 只读取、绝不修改 DOM 与全局状态，不直接发送网络请求；结果由 buildExplainPayload 按序落盘。
function collectExplainQuestionContext(question) {
  const ctx = {};
  if (question && typeof question === 'string') {
    const q = question.trim();
    if (q.length >= 1 && q.length <= 500) {
      ctx.question = q;
      // 当前全局约束（仅作上下文；不据此重算/校验）
      const mwp = (function () {
        const el = document.getElementById('mvMaxWeight');
        if (!el) return null;
        const v = Number(el.value);
        if (!Number.isFinite(v) || v < 1 || v > 100) return null;
        return v;
      })();
      if (mwp !== null) ctx.max_weight_pct = mwp;
      // Proxy 摘要：fold_count + 少量 links（来自真实 mvRepresentativeLinks，不建立第二份状态）
      const linksMap = (typeof mvRepresentativeLinks === 'object' && mvRepresentativeLinks) ? mvRepresentativeLinks : {};
      const links = [];
      for (const k of Object.keys(linksMap)) {
        const rep = linksMap[k];
        if (typeof rep === 'string' && String(rep).toUpperCase() !== String(k).toUpperCase()) {
          links.push({ member: String(k).toUpperCase(), representative: String(rep).toUpperCase() });
        }
      }
      const proxyLinks = links.slice(0, 12);
      const foldCount = (typeof getProxyFoldCount === 'function') ? getProxyFoldCount() : proxyLinks.length;
      ctx.proxy = { fold_count: foldCount, links: proxyLinks };
      // 有效优化池大小
      const pool = (typeof getEffectiveOptimizationTickers === 'function') ? getEffectiveOptimizationTickers() : [];
      if (Array.isArray(pool)) ctx.pool_size = pool.length;
    }
  }
  return ctx;
}

// 由当前界面语言派生 /api/explain 请求的 language 字段：en→'en'，其余→'zh-CN'。
// 复用既有 typeof 守卫风格，避免 RZLang 未就绪时抛错；不维护独立固定状态。
function explainRequestLanguage() {
  if (typeof RZLang !== 'undefined' && RZLang.currentLang && RZLang.currentLang() === 'en') {
    return 'en';
  }
  return 'zh-CN';
}

/*__AI_BUILD_PAYLOAD_START__*/
function buildExplainPayload(maxSharpe, apiResult, question) {
  const base = sanitizeExplainWeights(maxSharpe);
  if (!base) return null;

  const payload = {
    method: 'Maximum Sharpe — Mean-Variance',
    tickers: base.tickers,
    weights: base.weights,
    expected_return: base.ret / 100,   // 后端字段为小数（0.112），前端展示用百分比
    volatility: base.vol / 100,
    sharpe: base.shp,
    language: explainRequestLanguage()
  };

  // 风险贡献 / min_variance 中间结果（纯 helper 产出），按原顺序仅当存在时追加
  const ctx = buildExplainRiskContext(maxSharpe, apiResult, base.weights);
  if (ctx.risk_contrib) payload.risk_contrib = ctx.risk_contrib;
  if (ctx.min_variance) payload.min_variance = ctx.min_variance;

  // 问题与页面上下文（采集器产出），按原顺序仅当存在时追加
  const qctx = collectExplainQuestionContext(question);
  if (qctx.question) payload.question = qctx.question;
  if (qctx.max_weight_pct !== undefined) payload.max_weight_pct = qctx.max_weight_pct;
  if (qctx.proxy) payload.proxy = qctx.proxy;
  if (qctx.pool_size !== undefined) payload.pool_size = qctx.pool_size;

  return payload;
}
/*__AI_BUILD_PAYLOAD_END__*/

// 友好错误映射（仅用于 /api/explain；绝不泄露 rate_limited / service_unavailable /
// server_misconfigured / 原始 JSON / HTTP 状态码 / 模型内部错误）。
/*__AI_MAP_ERROR_START__*/
function mapExplainError(status, errorCode) {
  if (status === 429 || errorCode === 'rate_limited') {
    return RZLang.t('optimization.aiExplain.errorRateLimited');
  }
  if (status === 401 || errorCode === 'unauthorized') {
    return RZLang.t('optimization.aiExplain.errorSignIn');
  }
  if (status === 400 || errorCode === 'invalid_request') {
    return RZLang.t('optimization.aiExplain.errorNotPrepared');
  }
  if (status >= 500 && status < 600) {
    return RZLang.t('optimization.aiExplain.errorUnavailable');
  }
  return RZLang.t('optimization.aiExplain.errorGeneric');
}
/*__AI_MAP_ERROR_END__*/

// 新优化开始时清除旧解释并恢复初始状态（保持优化结果本身不变）
function clearAiExplanation() {
  _aiExplaining = false;
  _aiLastPayloadKey = null;
  _aiApiResult = null;
  _aiMaxSharpe = null;
  const card = document.getElementById('aiExplainCard');
  const body = document.getElementById('aiExplainBody');
  if (card) card.style.display = 'none';
  if (body) body.innerHTML = '';
}

// AI 迟到响应收尾：仅清空本账号的 loading（#aiExplainResult 中的 "Generating explanation..."）。
// 不改变正常回答/错误渲染（那由 requestAiExplanation 的归属守卫负责），不修改输入框、不清除
// 合法结果区其它内容、不发送网络请求、不触及业务真源。与 finishPortfolioCalculation /
// finishCalcValue 同构，但只负责 AI 这一业务链的 loading 收尾。
function finishAiExplanationLoading() {
  _aiExplaining = false;
  const resultEl = document.getElementById('aiExplainResult');
  if (!resultEl) return;
  // 仅移除本请求写入的 loading 行，避免清空其它已渲染内容（含新请求的结果）。
  resultEl.querySelectorAll('.ai-loading').forEach(el => el.remove());
}

// 账号切换 / 登出边界或新一轮优化开始：若当前在途 AI 请求属于旧账号（或 force=true 表示新一轮
// 优化主动让旧在途请求失效），主动结束其 loading 态并使所有既有在途请求失效（序号 + identity 守卫
// 后续迟到响应一律丢弃）。与 invalidateStaleOptimizeRequest / invalidateStaleValueRequest 同构；
// 同账号最新请求不受影响（其 identity 仍匹配，且新一轮优化属 force 场景）；不改变业务 Snapshot /
// 不发送网络请求 / 不取消后端执行。
function invalidateStaleAiExplainRequest(force) {
  if (!_aiExplaining) return;
  const identityChanged = _aiReqIdentity !== null && _aiReqIdentity !== currentOptimizeIdentity();
  if (!force && !identityChanged) return;   // auth 边界仅账号变化时失效
  ++_aiReqSeq;            // 使所有既有在途请求失效
  _aiReqIdentity = null;  // 清除当前请求 owner identity
  finishAiExplanationLoading();
}

// 优化成功后：已登录 + 合法 max_sharpe → 显示“问题输入框 + 提交按钮”；未登录 → 登录提示；
// 结果不满足后端要求 → 通用不可用提示。以上均不覆盖原优化结果。输入与结果分离，支持重复提问。
function showAiExplainPrompt(apiResult) {
  const card = document.getElementById('aiExplainCard');
  const body = document.getElementById('aiExplainBody');
  if (!card || !body) return;
  card.style.display = 'block';
  body.innerHTML = '';

  const payloadBase = buildExplainPayload(apiResult && apiResult.max_sharpe, apiResult);
  if (!payloadBase) {
    const p = document.createElement('p');
    p.className = 'ai-hint';
    p.textContent = RZLang.t('optimization.aiExplain.errorNotPrepared');
    body.appendChild(p);
    return;
  }

  if (!ActorPolicy.can('ai_explain.run')) {
    const p = document.createElement('p');
    p.className = 'ai-hint';
    p.textContent = RZLang.t('optimization.aiExplain.errorSignIn');
    body.appendChild(p);
    return;
  }

  // 已登录 + 合法结果 → 渲染“问题输入框 + 提交按钮”，输入独立于结果区，回答不清除输入（支持重复提问）
  _aiApiResult = apiResult;
  _aiMaxSharpe = apiResult && apiResult.max_sharpe;
  _aiLastPayloadKey = JSON.stringify(payloadBase);

  const row = document.createElement('div');
  row.className = 'ai-question-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'aiExplainQuestion';
  input.className = 'ai-question-input';
  input.maxLength = 500;
  input.placeholder = RZLang.t('optimization.aiExplain.inputPlaceholder');
  const btn = document.createElement('button');
  btn.className = 'btn-explain';
  btn.id = 'aiExplainBtn';
  btn.textContent = RZLang.t('optimization.aiExplain.askButton');
  btn.addEventListener('click', () => submitAiQuestion(input));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submitAiQuestion(input); });
  row.appendChild(input);
  row.appendChild(btn);
  body.appendChild(row);

  const result = document.createElement('div');
  result.id = 'aiExplainResult';
  result.className = 'ai-explain-result';
  body.appendChild(result);
}

// L3.3：将 payload 收缩到 ≤ 4096 字符（与 Worker EXPLAIN_MAX_BODY_BYTES 一致）；
// 仅逐步减少 proxy.links，不削减组合/权重/风险等关键上下文；仍超限返回 {ok:false}。
/*__AI_FIT_PAYLOAD_START__*/
function fitPayloadToLimit(payload) {
  let s = JSON.stringify(payload);
  if (s.length <= EXPLAIN_MAX_BODY_BYTES) return { ok: true, payload };
  if (payload.proxy && Array.isArray(payload.proxy.links) && payload.proxy.links.length > 0) {
    const links = payload.proxy.links.slice();
    while (links.length > 0) {
      links.pop();
      const cand = Object.assign({}, payload, { proxy: { fold_count: payload.proxy.fold_count, links } });
      s = JSON.stringify(cand);
      if (s.length <= EXPLAIN_MAX_BODY_BYTES) return { ok: true, payload: cand };
    }
  }
  return { ok: false };
}
/*__AI_FIT_PAYLOAD_END__*/

// L3.3：用户在“就本次结果提问”中提交问题。仅 trim 后非空问题才请求；
// 空/纯空格不请求；超 500 字符明确拒绝、不发送；payload 超限只缩减 Proxy links，仍超限则报错不发送。
// 不触发优化、不修改持仓/Proxy/约束/设置。
function submitAiQuestion(input) {
  if (_aiExplaining) return;
  const resultEl = document.getElementById('aiExplainResult');
  if (!resultEl) return;
  const q = (input && input.value ? input.value : '').trim();
  if (!q) return; // 空/纯空格：不请求

  if (q.length > 500) {
    resultEl.innerHTML = '';
    const msg = document.createElement('p');
    msg.className = 'ai-error';
    msg.textContent = 'Your question is too long (maximum 500 characters).';
    resultEl.appendChild(msg);
    return;
  }

  const built = buildExplainPayload(_aiMaxSharpe, _aiApiResult, q);
  if (!built) {
    resultEl.innerHTML = '';
    const msg = document.createElement('p');
    msg.className = 'ai-error';
    msg.textContent = mapExplainError(400);
    resultEl.appendChild(msg);
    return;
  }

  // 仅逐步缩减 Proxy links 以收敛到 ≤4096；仍超限则明确报错、不发送
  const fit = fitPayloadToLimit(built);
  if (!fit.ok) {
    resultEl.innerHTML = '';
    const msg = document.createElement('p');
    msg.className = 'ai-error';
    msg.textContent = 'This question is too large to send. Please shorten it or reduce proxy links.';
    resultEl.appendChild(msg);
    return;
  }

  requestAiExplanation(fit.payload, resultEl, q);
}

// 调用 /api/explain → 纯 textContent 渲染回答；失败保持优化结果可见。仅渲染到结果区，不清除输入框。
// 响应隔离：请求发起时捕获 AI 专属单调递增序号 _aiReqSeq 与稳定账号 identity（currentOptimizeIdentity，
// 与优化 / 组合市值链同构但独立计数）；响应（成功 / 错误）仅当序号仍是当前有效序号且账号 identity
// 与发起时一致才应用，否则丢弃（不重绘 / 不清除当前账号的 loading / 按钮 / 结果状态）。
// 浏览器丢弃旧响应不代表取消后端或 provider 已开始的执行（无前端取消协议）。
async function requestAiExplanation(payload, resultEl, question) {
  if (_aiExplaining) return;
  if (!resultEl) return;

  // 请求归属捕获：AI 专属序号 + 当前稳定账号 identity
  const myAiSeq = ++_aiReqSeq;
  const myAiIdentity = currentOptimizeIdentity();
  _aiReqIdentity = myAiIdentity;

  _aiExplaining = true;
  resultEl.innerHTML = '';
  const loading = document.createElement('p');
  loading.className = 'ai-loading';
  loading.textContent = RZLang.t('optimization.aiExplain.generating');
  resultEl.appendChild(loading);

  try {
    const user = (typeof firebase !== 'undefined' && firebase.auth) ? firebase.auth().currentUser : null;
    if (!ActorPolicy.can('ai_explain.run') || !user) throw new Error('__need_signin__');   // 提交前策略复核；token 获取仍用 Firebase 当前会话
    const token = await user.getIdToken();   // 仅本次 fetch 内存中使用，不打印/不存储/不写 DOM
    if (!AI_EXPLAIN_URL) throw new Error('__no_url__');

    const resp = await fetch(AI_EXPLAIN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify(payload),
      cache: 'no-cache'
    });

    let json = null;
    try { json = await resp.json(); } catch (e) { json = null; }

    // 成功响应归属校验：序号已非当前有效序号（旧请求迟到）或账号已切换 / 登出 → 丢弃响应，
    // 不渲染 / 不修改当前账号页面（页面由当前有效请求或 auth 清理边界负责收尾）。
    if (myAiSeq !== _aiReqSeq || myAiIdentity !== currentOptimizeIdentity()) return;

    if (!resp.ok) {
      const code = (json && json.error) || null;
      throw new Error('__http__:' + resp.status + ':' + (code || ''));
    }

    // 成功：仅 textContent 渲染（绝不 innerHTML 模型输出）
    resultEl.innerHTML = '';
    renderExplainFields(resultEl, json, question);
  } catch (err) {
    // 错误响应同样受归属校验约束：迟到 / 账号变化 → 丢弃，不显示旧账号的错误（包括内部
    // __need_signin__ / __no_url__，账号已变则一律丢弃，不按新账号错误处理旧请求）。
    if (myAiSeq !== _aiReqSeq || myAiIdentity !== currentOptimizeIdentity()) return;
    resultEl.innerHTML = '';
    const msg = document.createElement('p');
    msg.className = 'ai-error';
    if (err.message === '__need_signin__') {
      msg.textContent = RZLang.t('optimization.aiExplain.errorSignIn');
    } else if (err.message === '__no_url__') {
      msg.textContent = RZLang.t('optimization.aiExplain.errorUnavailable');
    } else if (err.message.indexOf('__http__:') === 0) {
      const parts = err.message.split(':');
      const status = parseInt(parts[1], 10);
      const code = parts[2] || null;
      msg.textContent = mapExplainError(status, code);
    } else {
      // 网络错误（fetch 抛错）：优化结果依然可见
      msg.textContent = RZLang.t('optimization.aiExplain.errorGeneric');
    }
    resultEl.appendChild(msg);
  } finally {
    // loading/按钮所有权：仅当本请求仍是当前有效请求（序号未被 invalidate 或新请求取代）
    // 时才复位全局标志；否则该标志已属于更新的请求，旧请求的 finally 不得复位，
    // 否则会错误结束新请求的 _aiExplaining 状态（跨账号 / 新一轮优化边界下可见）。
    if (myAiSeq === _aiReqSeq) _aiExplaining = false;
  }
}

// 渲染解释：兼容两种响应——
//  L3.3 新路径 {answer, disclaimer}：优先渲染 answer；
//  旧路径 五字段 {portfolio_character, main_risk_drivers, diversification_assessment, tradeoff_assessment, disclaimer}（版本错配兼容）。
// 关键安全：所有模型文本只用 textContent；绝不渲染原始 JSON 或额外字段。
function renderExplainFields(container, json, question) {
  const isAnswer = json && typeof json.answer === 'string' && json.answer.trim().length > 0;
  if (isAnswer) {
    // L3.3：问答路径——回显问题 + 回答
    if (question && typeof question === 'string' && question.trim()) {
      const q = document.createElement('div');
      q.className = 'ai-question-echo';
      q.textContent = RZLang.t('optimization.aiExplain.questionPrefix') + ' ' + question.trim();
      container.appendChild(q);
    }
    const val = document.createElement('div');
    val.className = 'ai-value';
    val.textContent = json.answer;
    container.appendChild(val);
  } else {
    // 旧路径：五字段（兼容 Production 旧 Worker 或版本错配）
    const fields = [
      { key: 'portfolio_character', label: 'Portfolio character' },
      { key: 'main_risk_drivers', label: 'Main risk drivers' },
      { key: 'diversification_assessment', label: 'Diversification assessment' },
      { key: 'tradeoff_assessment', label: 'Trade-off assessment' }
    ];
    fields.forEach(f => {
      const wrap = document.createElement('div');
      wrap.className = 'ai-field';
      const lab = document.createElement('span');
      lab.className = 'ai-label';
      lab.textContent = f.label;
      const val = document.createElement('div');
      val.className = 'ai-value';
      val.textContent = (json && typeof json[f.key] === 'string') ? json[f.key] : '';
      wrap.appendChild(lab);
      wrap.appendChild(val);
      container.appendChild(wrap);
    });
  }
  const disc = document.createElement('div');
  disc.className = 'ai-disclaimer';
  // 优先使用 Worker 强制固定的 disclaimer；前端仅作语言一致兜底
  disc.textContent = (json && typeof json.disclaimer === 'string' && json.disclaimer)
    ? json.disclaimer
    : RZLang.t('optimization.aiExplain.fallbackDisclaimer');
  container.appendChild(disc);
}
