// public/js/portfolio-load-helpers.js — loadUserPortfolio 拆分出的加载助手（经典脚本，非 module）。
//
// 职责（严格限定）：
//   plLog / plLogLoadStart / plLogPortfolioResponse —— 在 ProxyDebug 守卫下记录脱敏事件；
//   plBootstrapPortfolio —— 登录恢复第一阶段：只取 GET /portfolio 并采纳内存 scope；
//   plStartScopedRestore —— 第二阶段：scope 就绪后才并行启动 NAV / preferences；
//   plRestorePreferences —— 登录偏好恢复（非 async，显式 Promise 转发，保持 HEAD 的 microtask 数）；
//   plApplyPortfolioResponse —— portfolio 响应应用（持仓回填 / 结果恢复 / CV 发布）；
//   plFinishRestore —— 恢复尾部（等待 NAV / FX、client dirty 复位）。
//
// 全局导出：仅创建一次冻结对象，同时挂到 window 与 globalThis（同一引用）。
//   浏览器 window===globalThis → 双赋值幂等；
//   Node vm window!==globalThis → 裸标识符可解析，无需测试侧手工桥接。
//
// 约束：文件不声明可变的模块级状态；仅在调用期裸引用下列由更早/更晚 classic 脚本声明的全局：
//   ProxyDebug（typeof 守卫）、firebase/window、authLoadSeq、applyPreferencesToUI、
//   getClientDefaultPreferences、prefillHoldings / renderOverrideRows /
//   restoreOptimizationDraftIfApplicable / applyApiResult / applyRestoredCurrentValuation /
//   resetHoldingsClientDirty / RZLang / showMsg。
// 由调用方显式注入：prefsUrl、applyLanguagePreference（可选，缺省时跳过语言编排）、buildLocalSorted
// ——helper 不自带第二套语言恢复或排序实现。
(function () {
  'use strict';

  // data 可为函数：仅在 ProxyDebug 启用时求值，确保 disabled 时 snapshot/uidHash/用户读取零调用。
  function plLog(ev, data) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
      ProxyDebug.log(ev, (typeof data === 'function') ? data() : data);
    }
  }

  function plLogLoadStart(seq) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
      var uidHash = null;
      try {
        var _u = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
        if (_u) uidHash = ProxyDebug.uidHash(_u.uid);
      } catch (e) {}
      ProxyDebug.log('auth:loadStart', { seq: seq, uidHash: uidHash });
    }
  }

  function plLogPortfolioResponse(seq, status, ok, data) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
      if (!ok) {
        ProxyDebug.log('portfolio:getResponse', { seq: seq, status: status, error: 'not-ok' });
      } else {
        ProxyDebug.log('portfolio:getResponse', {
          seq: seq, status: status,
          holdings: ProxyDebug.snapshot(((data && data.holdings) || []).map(function (h) { return h && h.ticker; }))
        });
      }
    }
  }

  // 组合级读取的统一 fail-closed 守卫：scope 缺失或 owner 不匹配即不发起请求。
  function plRequireScope(user) {
    if (typeof RZPortfolioScope === 'undefined') return false;
    try { RZPortfolioScope.requireForRead(user && user.uid); return true; }
    catch (e) { return false; }
  }

  // 第一阶段：只发 GET /portfolio 取 scope。新前端传显式 portfolio_id；不传时保留
  // Oracle [STAGE-COMPAT] 无 ID bootstrap，仅供旧客户端兼容，新前端不依赖。
  // 不在此应用持仓/结果，保留「preferences 先于 holdings prefill」的既有顺序。
  function plBootstrapPortfolio(token, seq, user, pfUrl, portfolioId, guard) {
    if (!pfUrl) return Promise.resolve(null);
    var url = pfUrl;
    if (portfolioId !== undefined && portfolioId !== null) {
      if (typeof RZPortfolioScope === 'undefined'
          || !RZPortfolioScope.isValidPortfolioId(portfolioId)) return Promise.resolve(null);
      url += (url.indexOf('?') >= 0 ? '&' : '?')
        + 'portfolio_id=' + encodeURIComponent(portfolioId);
    }
    plLog('portfolio:getStart', { seq: seq });
    return fetch(url, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) { plLogPortfolioResponse(seq, r.status, false, null); return null; }
        return r.json().then(function (data) {
          plLogPortfolioResponse(seq, r.status, true, data);
          if (seq !== authLoadSeq) {
            plLog('auth:loadIgnoredAsStale', function () {
              return { seq: seq, currentSeq: authLoadSeq, stage: 'portfolio' };
            });
            return null;
          }
          if (!plSwitchGuardMatches(guard, data)) return null;
          if (!plAdoptScope(data, user, seq)) return null;
          return data;
        });
      })
      .catch(function () { return null; });
  }

  function plAdoptScope(data, user, seq) {
    if (typeof RZPortfolioScope === 'undefined') return false;
    return RZPortfolioScope.adoptFromResponse(data, user && user.uid, seq, authLoadSeq);
  }

  // 组合切换隔离：与 authLoadSeq 叠加的五项匹配。guard 为空时保持登录 bootstrap
  // 的既有语义（只有身份守卫）；切换请求必须同时满足 uid / 期望 ID / 最新 sequence /
  // pending token / 当前选择，缺一即丢弃。不是第二套状态框架：只读取切换器已有快照。
  function plSwitchGuardMatches(guard, data) {
    if (!guard) return true;
    var uid = null;
    try {
      if (typeof window !== 'undefined' && window.firebase && window.firebase.auth) {
        var current = window.firebase.auth().currentUser;
        uid = current && current.uid;
      }
    } catch (e) { return false; }
    if (!uid || uid !== guard.uid) return false;
    if (data && data.portfolio_id !== guard.portfolioId) return false;
    if (typeof RZPortfolioSwitcherState === 'undefined') return false;
    var snapshot = RZPortfolioSwitcherState.snapshot();
    return snapshot.requestSeq === guard.seq
      && RZPortfolioSwitcherState.isCurrentToken(guard.seq)
      && snapshot.currentPortfolioId === guard.portfolioId;
  }

  // publication 里的来源两键 → 统一来源对象；legacy / 缺字段恒为 null。
  function plDraftSourceFromPublication(pub) {
    if (!pub || typeof pub !== 'object' || !pub.source_portfolio_id) return null;
    return {
      portfolio_id: pub.source_portfolio_id,
      holdings_fingerprint: pub.source_holdings_fingerprint,
    };
  }

  // 两类 Draft 共用的只读来源门禁：scope 未就绪 / 身份不匹配 / legacy 缺字段 /
  // 当前组合或后端持仓指纹任一不等 → false（不恢复旧结果、不删 Draft、不发请求）。
  function plDraftSourceMatches(source, context, uid) {
    if (!uid || typeof RZPortfolioScope === 'undefined') return false;
    try { RZPortfolioScope.requireForRead(uid); } catch (e) { return false; }
    var scopeId = RZPortfolioScope.get();
    if (!scopeId || !source || !context) return false;
    return source.portfolio_id === scopeId && context.portfolio_id === scopeId
      && typeof source.holdings_fingerprint === 'string'
      && typeof context.holdings_fingerprint === 'string'
      && source.holdings_fingerprint === context.holdings_fingerprint;
  }

  // 第二阶段：scope 就绪后才并行启动 NAV 与 preferences；任一守卫失败则不发请求。
  function plStartScopedRestore(token, seq, user, prefsUrl, applyLanguagePreference, navLoader, guard) {
    if (!plRequireScope(user)) return null;
    var prefsPromise = plRestorePreferences(token, seq, user, prefsUrl, applyLanguagePreference, guard);
    // 已发出的 NAV 请求由 clearNav 的 mvNavSeq 在下次切换时失效；此处只阻止 stale
    // guard 再启动一条新请求，不在加载链里复制第二套 NAV 状态。
    var canStartNav = plSwitchGuardMatches(guard, { portfolio_id: guard && guard.portfolioId });
    var navRestorePromise = (canStartNav && typeof navLoader === 'function')
      ? navLoader(token) : Promise.resolve();
    return { navRestorePromise: navRestorePromise, prefsPromise: prefsPromise };
  }

  // 显式 ID 的完整 scoped 恢复：GET /portfolio → 采纳 scope → 并行 prefs/NAV →
  // 偏好先于持仓回填 → 应用结果；不含 FX / 计算 / quota。供 bootstrap 与组合切换共用。
  function plLoadScoped(token, seq, user, pfUrl, portfolioId, prefsUrl, applyLanguage, navLoader, buildLocalSorted, afterBootstrap, guard) {
    return plBootstrapPortfolio(token, seq, user, pfUrl, portfolioId, guard).then(function (data) {
      // FX 与组合归属无关，但必须晚于 portfolio GET（保留既有首阶段顺序）。
      if (typeof afterBootstrap === 'function') afterBootstrap();
      if (!data || seq !== authLoadSeq) return null;
      var scoped = plStartScopedRestore(token, seq, user, prefsUrl, applyLanguage, navLoader, guard);
      if (!scoped) return null;
      return scoped.prefsPromise.then(function () {
        plApplyIfCurrent(data, user, seq, true, buildLocalSorted, guard);
        return { navRestorePromise: scoped.navRestorePromise };
      });
    });
  }

  // 非 async：显式 Promise 转发，保持与 HEAD 内联 await 链一致的 microtask 数量。
  // 顺序：fail-closed 守卫 → fetch → stale guard → ok/json/apply/language → fallback → catch 静默。
  function plRestorePreferences(token, seq, user, prefsUrl, applyLanguagePreference, guard) {
    if (!plRequireScope(user)) {
      applyPreferencesToUI(getClientDefaultPreferences());
      return Promise.resolve(null);
    }
    plLog('prefs:getStart', { seq: seq });
    // 资源型 GET：portfolio_id 必须来自同一 bootstrap 响应写入的内存 scope。
    var scopedUrl = RZPortfolioScope.withQuery(prefsUrl);
    return fetch(scopedUrl, { headers: { Authorization: 'Bearer ' + token }, cache: 'no-cache' })
      .then(function (pr) {
        if (seq !== authLoadSeq) {
          plLog('auth:loadIgnoredAsStale', { seq: seq, currentSeq: authLoadSeq, stage: 'prefs' });
          return null;
        }
        if (!plSwitchGuardMatches(guard, { portfolio_id: guard && guard.portfolioId })) return null;
        if (pr.ok) {
          return pr.json().then(function (prefs) {
            plLog('prefs:getResponse', function () {
              return { seq: seq, status: pr.status, links: ProxyDebug.snapshot(prefs && prefs.representative_links) };
            });
            applyPreferencesToUI(prefs);
            if (typeof applyLanguagePreference === 'function') applyLanguagePreference(prefs, user);
            return null;
          });
        }
        plLog('prefs:getResponse', { seq: seq, status: pr.status, error: 'not-ok' });
        applyPreferencesToUI(getClientDefaultPreferences());
        return null;
      })
      .catch(function (e) {
        if (seq === authLoadSeq
            && plSwitchGuardMatches(guard, { portfolio_id: guard && guard.portfolioId })) {
          applyPreferencesToUI(getClientDefaultPreferences());
        }
      });
  }

  // SCOPE 成功后的持仓/结果应用：身份已变化或 scope 未就绪时直接丢弃。
  function plApplyIfCurrent(data, user, seq, scoped, buildLocalSorted, guard) {
    if (!scoped || seq !== authLoadSeq) return;
    if (!plSwitchGuardMatches(guard, data)) return;
    plApplyPortfolioResponse(data, user, seq, buildLocalSorted);
  }

  // portfolio 响应应用：与 HEAD 恢复块语句顺序一致。
  function plApplyPortfolioResponse(data, user, seq, buildLocalSorted) {
    if (Array.isArray(data.holdings)) {
      prefillHoldings(data.holdings);
      renderOverrideRows();
      if (typeof RZRiskAnalysis !== 'undefined' && RZRiskAnalysis
          && typeof RZRiskAnalysis.restoreFromPortfolio === 'function') {
        RZRiskAnalysis.restoreFromPortfolio(data.risk_analysis_result, user && user.uid, plDraftSourceFromPublication(data.risk_analysis_result), data.draft_source_context);
      }
    }
    if (restoreOptimizationDraftIfApplicable(data)) {
      if (plDraftSourceMatches(data.optimization_draft_source, data.draft_source_context,
                               user && user.uid)) {
        applyApiResult(data.result, buildLocalSorted(data.holdings), data.result_saved_at, 'old', data.current_valuation_publication);
        showMsg(RZLang.t('portfolio.valuation.restored'), 'info');
      } else {
        showMsg(RZLang.t('optimization.draft.restoreInvalid'), 'warn');
      }
    }
    applyRestoredCurrentValuation(data);
  }

  // 恢复尾部：游客整体跳过（与 HEAD 的 if(currentUser) 一致）。
  function plFinishRestore(currentUser, navRestorePromise, fxLoadPromise) {
    if (!currentUser) return Promise.resolve();
    return Promise.resolve(navRestorePromise).catch(function () {})
      .then(function () { return Promise.resolve(fxLoadPromise).catch(function () {}); })
      .then(function () { resetHoldingsClientDirty(); });
  }

  var RZPortfolioLoadHelpersApi = Object.freeze({
    log: plLog,
    logLoadStart: plLogLoadStart,
    logPortfolioResponse: plLogPortfolioResponse,
    bootstrapPortfolio: plBootstrapPortfolio,
    loadScoped: plLoadScoped,
    draftSourceFromPublication: plDraftSourceFromPublication,
    draftSourceMatches: plDraftSourceMatches,
    switchGuardMatches: plSwitchGuardMatches,
    startScopedRestore: plStartScopedRestore,
    restorePreferences: plRestorePreferences,
    applyIfCurrent: plApplyIfCurrent,
    applyPortfolioResponse: plApplyPortfolioResponse,
    finishRestore: plFinishRestore,
  });

  if (typeof window !== 'undefined') window.RZPortfolioLoadHelpers = RZPortfolioLoadHelpersApi;
  if (typeof globalThis !== 'undefined') globalThis.RZPortfolioLoadHelpers = RZPortfolioLoadHelpersApi;
})();
