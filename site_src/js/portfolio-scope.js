// public/js/portfolio-scope.js — 当前登录用户组合的内存作用域（经典脚本，非 module）。
//
// 职责（严格限定）：
//   保存由 Oracle 响应返回的当前 portfolio_id，并为组合级请求提供统一装配：
//   query（资源型 GET/DELETE）与 JSON body（写入/计算型 POST/PUT）。
//
// 冻结的合同边界：
//   - 状态只在内存中；不写 localStorage / sessionStorage / IndexedDB / cookie。
//   - 只接受符合 p_<id> 格式的 ID；只从带 uid 的 Oracle 响应采纳。
//   - 迟到响应（seq 不等于当前恢复序列）不得恢复旧身份 ID。
//   - 退出 / 身份切换必须 clear()；游客的 get() 恒为 null，请求不携带。
//   - 登录用户组合级读写在 ID 缺失或归属不匹配时由 requireForRead/requireForWrite
//     fail closed，不得偷偷回落到服务端 active 指针。
//
// 全局导出：仅创建一次冻结对象，同时挂到 window 与 globalThis（同一引用）。
//   浏览器 window===globalThis → 双赋值幂等；
//   Node vm window!==globalThis → 裸标识符可解析，无需测试侧手工桥接。
//
// 本文件不声明任何可变的模块级 DOM/网络状态，无加载期副作用。
(function () {
  'use strict';

  var ID_PATTERN = /^p_[A-Za-z0-9_-]{1,126}$/;
  var currentPortfolioId = null;
  var ownerUid = null;
  var ownerSeq = -1;

  function isValidPortfolioId(value) {
    return typeof value === 'string' && ID_PATTERN.test(value);
  }

  // 采纳 Oracle 响应中的 portfolio_id。currentSeq 由调用方传入当前恢复序列，
  // 二者不等即视为迟到响应，直接拒绝（旧身份不得恢复旧 ID）。
  function adoptFromResponse(data, uid, seq, currentSeq) {
    if (!uid) return false;
    if (typeof currentSeq === 'number' && seq !== currentSeq) return false;
    if (typeof seq === 'number' && seq < ownerSeq) return false;
    // 未 clear 就换身份时拒绝采纳，宁可让写请求 fail closed，也不跨 uid 复用旧 ID。
    if (ownerUid && ownerUid !== uid) return false;
    var id = (data && typeof data === 'object') ? data.portfolio_id : null;
    if (!isValidPortfolioId(id)) return false;
    currentPortfolioId = id;
    ownerUid = uid;
    if (typeof seq === 'number') ownerSeq = seq;
    return true;
  }

  function clear() {
    currentPortfolioId = null;
    ownerUid = null;
    ownerSeq = -1;
  }

  function get() {
    return currentPortfolioId;
  }

  // 资源型 GET/DELETE：portfolio_id 只走 query，不混入 path/header。
  function withQuery(url) {
    if (!currentPortfolioId || typeof url !== 'string' || url.length === 0) return url;
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    return url + sep + 'portfolio_id=' + encodeURIComponent(currentPortfolioId);
  }

  // 写入/计算型 POST/PUT：portfolio_id 只走 JSON body 顶层字段。
  // 返回新对象，不修改调用方 payload；不追加到 ticker/uid 等既有字段。
  function withBody(body) {
    if (!currentPortfolioId || !body || typeof body !== 'object' || Array.isArray(body)) return body;
    var out = { portfolio_id: currentPortfolioId };
    Object.keys(body).forEach(function (k) {
      if (k !== 'portfolio_id') out[k] = body[k];
    });
    return out;
  }

  // 登录用户组合级请求统一守卫：无合法 ID 或 owner 不匹配时抛错，不发起请求。
  // 游客（uid 为空）返回 null，由调用方保持既有游客路径。
  function requireForRead(uid) {
    if (!uid) return null;
    if (!currentPortfolioId || (ownerUid && ownerUid !== uid)) {
      throw new Error('portfolio_id_required');
    }
    return currentPortfolioId;
  }

  function requireForWrite(uid) {
    return requireForRead(uid);
  }

  // 写请求 body 的唯一装配入口：先 fail closed，再注入顶层 portfolio_id。
  function bodyForWrite(body, uid) {
    requireForWrite(uid);
    return withBody(body);
  }

  var api = Object.freeze({
    isValidPortfolioId: isValidPortfolioId,
    adoptFromResponse: adoptFromResponse,
    clear: clear,
    get: get,
    withQuery: withQuery,
    withBody: withBody,
    requireForRead: requireForRead,
    requireForWrite: requireForWrite,
    bodyForWrite: bodyForWrite
  });

  if (typeof window !== 'undefined') window.RZPortfolioScope = api;
  if (typeof globalThis !== 'undefined') globalThis.RZPortfolioScope = api;
})();
