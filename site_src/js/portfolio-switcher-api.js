// public/js/portfolio-switcher-api.js — /api/portfolios 五个 CRUD 的单一 API client。
//
// 职责：派生 collection URL、装配 JSON body、发 fetch、集中映射稳定错误码到用户文案 key；
// 不获取 auth token（由调用方传入），不读写组合 metadata，不修改 quota / Worker 合同。
// 请求 body/path 与已提交后端严格一致：POST {name}；PATCH {name}；PUT/DELETE 无 body。
// 无加载期网络 / DOM 副作用。
(function () {
  'use strict';

  var ERROR_KEYS = {
    portfolio_limit_reached: 'portfolio.switcher.limit',
    portfolio_name_conflict: 'portfolio.switcher.duplicate',
    invalid_portfolio_name: 'portfolio.switcher.invalidName',
    portfolio_name_too_long: 'portfolio.switcher.nameTooLong',
    cannot_delete_last_portfolio: 'portfolio.switcher.lastPortfolio',
  };
  var FALLBACK_KEY = 'portfolio.switcher.operationFailed';

  function collectionUrl() {
    var cfg = (typeof window !== 'undefined' && window.PORTFOLIO_CONFIG)
      ? window.PORTFOLIO_CONFIG : null;
    if (!cfg || typeof cfg.API_URL !== 'string' || !cfg.API_URL) return null;
    return cfg.API_URL.replace(/\/+$/, '').replace(/\/optimize$/, '') + '/portfolios';
  }

  function reasonOf(data) {
    if (!data || typeof data !== 'object') return null;
    if (typeof data.error === 'string') return data.error;
    if (typeof data.reason === 'string') return data.reason;
    return null;
  }

  function normalizeError(status, data) {
    var code = reasonOf(data);
    return {
      ok: false,
      status: status,
      data: data,
      code: code,
      messageKey: ERROR_KEYS[code] || FALLBACK_KEY,
    };
  }

  function send(method, url, token, body) {
    if (!url || !token) return Promise.resolve(normalizeError(0, null));
    var init = {
      method: method,
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-cache',
    };
    if (body && typeof body === 'object') {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return fetch(url, init).then(function (response) {
      return response.json().catch(function () { return null; }).then(function (data) {
        if (!response.ok) return normalizeError(response.status, data);
        return { ok: true, status: response.status, data: data, code: null, messageKey: null };
      });
    }, function () {
      return normalizeError(0, null);
    });
  }

  function itemUrl(portfolioId, active) {
    var base = collectionUrl();
    if (!base || typeof portfolioId !== 'string' || !/^p_[A-Za-z0-9_-]{1,126}$/.test(portfolioId)) {
      return null;
    }
    return base + '/' + encodeURIComponent(portfolioId) + (active ? '/active' : '');
  }

  function listPortfolios(token) {
    return send('GET', collectionUrl(), token, null);
  }

  function createPortfolio(token, name) {
    return send('POST', collectionUrl(), token, { name: name });
  }

  function renamePortfolio(token, portfolioId, name) {
    return send('PATCH', itemUrl(portfolioId, false), token, { name: name });
  }

  function setActivePortfolio(token, portfolioId) {
    return send('PUT', itemUrl(portfolioId, true), token, null);
  }

  function deletePortfolio(token, portfolioId) {
    return send('DELETE', itemUrl(portfolioId, false), token, null);
  }

  function text(key, fallback) {
    if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
      return RZLang.t(key);
    }
    return fallback;
  }

  function message(result) {
    if (!result) return text(FALLBACK_KEY, '操作失败，请重试。');
    return text(result.messageKey || FALLBACK_KEY, '操作失败，请重试。');
  }

  var api = Object.freeze({
    collectionUrl: collectionUrl,
    listPortfolios: listPortfolios,
    createPortfolio: createPortfolio,
    renamePortfolio: renamePortfolio,
    setActivePortfolio: setActivePortfolio,
    deletePortfolio: deletePortfolio,
    message: message,
  });

  if (typeof window !== 'undefined') window.RZPortfolioSwitcherApi = api;
  if (typeof globalThis !== 'undefined') globalThis.RZPortfolioSwitcherApi = api;
})();
