// public/js/portfolio-switcher-state.js — 组合切换器的轻量内存状态（经典脚本，非 module）。
//
// 职责（严格限定）：保存 /api/portfolios 返回的组合 metadata、当前 ID、服务器 active 快照、
// count / max、owner 身份与恢复序列、请求序列与 pending 操作名。不保存 holdings / Snapshot /
// NAV / Draft，不写浏览器存储，不访问 DOM、不发网络请求、无加载期副作用。
//
// 全局导出：window.RZPortfolioSwitcherState（与 globalThis 同一冻结引用）。
(function () {
  'use strict';

  var ID_PATTERN = /^p_[A-Za-z0-9_-]{1,126}$/;
  var MAX_NAME_CODEPOINTS = 40;

  function state() {
    return {
      list: [], currentPortfolioId: null, activePortfolioId: null,
      count: 0, maxPortfolios: null, ownerUid: null, ownerSeq: -1,
      requestSeq: 0, pending: null,
    };
  }

  var s = state();

  function validId(value) {
    return typeof value === 'string' && ID_PATTERN.test(value);
  }

  function validMax(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1;
  }

  function reset() {
    s = state();
  }

  // 身份变化 / 退出：重置全部 metadata 并自增序列，令在途列表与操作响应全部失效。
  function clear() {
    var seq = s.requestSeq + 1;
    reset();
    s.requestSeq = seq;
  }

  function isOwner(uid, seq) {
    if (!uid || s.ownerUid !== uid) return false;
    return !(typeof seq === 'number') || seq === s.ownerSeq;
  }

  // 列表是 bootstrap 的唯一权威：active ID / count / max 非法即 fail closed。
  function adoptList(data, uid, seq, currentSeq) {
    if (!uid || seq !== currentSeq || !data || typeof data !== 'object') return false;
    var raw = Array.isArray(data.portfolios) ? data.portfolios : null;
    if (!raw || !validId(data.active_portfolio_id) || !validMax(data.max_portfolios)) return false;
    var list = [];
    for (var i = 0; i < raw.length; i++) {
      var item = raw[i];
      if (!item || !validId(item.portfolio_id) || typeof item.name !== 'string') return false;
      list.push({ portfolio_id: item.portfolio_id, name: item.name });
    }
    s.ownerUid = uid;
    s.ownerSeq = seq;
    s.list = list;
    s.activePortfolioId = data.active_portfolio_id;
    s.currentPortfolioId = data.active_portfolio_id;
    s.count = (typeof data.count === 'number' && data.count >= 0) ? data.count : list.length;
    s.maxPortfolios = data.max_portfolios;
    return true;
  }

  function adoptCurrent(id, uid, seq) {
    if (!validId(id) || !isOwner(uid, seq)) return false;
    s.currentPortfolioId = id;
    s.activePortfolioId = id;
    return true;
  }

  // 多标签页场景：服务器 active 与本页面 current 可短暂不同，刷新列表不得吞掉本标签页选择。
  function setCurrentOnly(id, uid, seq) {
    if (!validId(id) || !isOwner(uid, seq) || !find(id)) return false;
    s.currentPortfolioId = id;
    return true;
  }

  function find(id) {
    if (!validId(id)) return null;
    for (var i = 0; i < s.list.length; i++) {
      if (s.list[i].portfolio_id === id) return s.list[i];
    }
    return null;
  }

  function add(item) {
    if (!item || !validId(item.portfolio_id) || typeof item.name !== 'string') return false;
    s.list.unshift({ portfolio_id: item.portfolio_id, name: item.name });
    s.count = s.list.length;
    s.currentPortfolioId = item.portfolio_id;
    s.activePortfolioId = item.portfolio_id;
    return true;
  }

  function rename(id, name) {
    var item = find(id);
    if (!item || typeof name !== 'string') return false;
    item.name = name;
    return true;
  }

  function remove(id) {
    if (!validId(id)) return false;
    s.list = s.list.filter(function (item) { return item.portfolio_id !== id; });
    s.count = s.list.length;
    return true;
  }

  function nextSeq() {
    s.requestSeq += 1;
    return s.requestSeq;
  }

  function begin(operation, uid, seq) {
    if (s.pending || !isOwner(uid, seq)) return null;
    var token = nextSeq();
    s.pending = { operation: operation, token: token };
    return token;
  }

  // 切换专用：新的切换请求作废旧 token，迟到旧响应不得覆盖最后一次选择。
  function beginSwitch(uid, seq) {
    if (!isOwner(uid, seq)) return null;
    var token = nextSeq();
    s.pending = { operation: 'switch', token: token };
    return token;
  }

  function finish(operation, token) {
    if (!s.pending || s.pending.operation !== operation) return false;
    if (typeof token === 'number' && s.pending.token !== token) return false;
    s.pending = null;
    return true;
  }

  function isCurrentToken(token) {
    return !!(typeof token === 'number' && s.pending && s.pending.token === token);
  }

  function normalizeNameForCheck(raw) {
    if (typeof raw !== 'string') return null;
    var clean = raw.trim();
    if (!clean) return null;
    var normalized = clean.normalize('NFKC').trim().toLowerCase();
    if (!normalized || /[\u0000-\u001f\u007f]/.test(normalized)) return null;
    if (Array.from(normalized).length > MAX_NAME_CODEPOINTS) return null;
    return normalized;
  }

  function validateName(raw) {
    if (typeof raw !== 'string' || !raw.trim()) return { ok: false, reason: 'empty' };
    var normalized = raw.trim().normalize('NFKC').trim().toLowerCase();
    if (/[\u0000-\u001f\u007f]/.test(normalized)) return { ok: false, reason: 'control' };
    if (Array.from(normalized).length > MAX_NAME_CODEPOINTS) return { ok: false, reason: 'tooLong' };
    return { ok: true, name: raw.trim(), normalized: normalized };
  }

  function isDuplicate(normalized, exceptId) {
    if (!normalized) return false;
    for (var i = 0; i < s.list.length; i++) {
      if (s.list[i].portfolio_id === exceptId) continue;
      if (normalizeNameForCheck(s.list[i].name) === normalized) return true;
    }
    return false;
  }

  function snapshot() {
    return {
      list: s.list.map(function (item) { return { portfolio_id: item.portfolio_id, name: item.name }; }),
      currentPortfolioId: s.currentPortfolioId,
      activePortfolioId: s.activePortfolioId,
      count: s.count,
      maxPortfolios: s.maxPortfolios,
      ownerUid: s.ownerUid,
      ownerSeq: s.ownerSeq,
      requestSeq: s.requestSeq,
      pending: s.pending ? { operation: s.pending.operation, token: s.pending.token } : null,
    };
  }

  var api = Object.freeze({
    validId: validId, clear: clear, isOwner: isOwner, adoptList: adoptList,
    adoptCurrent: adoptCurrent, setCurrentOnly: setCurrentOnly,
    find: find, add: add, rename: rename, remove: remove,
    nextSeq: nextSeq, begin: begin, beginSwitch: beginSwitch,
    finish: finish, isCurrentToken: isCurrentToken,
    validateName: validateName, isDuplicate: isDuplicate, snapshot: snapshot,
  });

  if (typeof window !== 'undefined') window.RZPortfolioSwitcherState = api;
  if (typeof globalThis !== 'undefined') globalThis.RZPortfolioSwitcherState = api;
})();
