// proxy-debug.js — K1C 真实会话脱敏诊断（仅 ?debug_proxy=1 启用）
//
// 目标：在真实登录会话中取证 representative_links 持久化丢失发生在哪一层，不改任何业务逻辑。
// 约束：
//   - 仅显式 query 参数 ?debug_proxy=1 启用；默认生产/普通预览不显示、不记录、无额外 DOM/console。
//   - 诊断仅保存在当前浏览器内存（数组），不写数据库 / localStorage / sessionStorage / 服务器日志。
//   - 记录内容经 sanitizeData 脱敏：剔除 token/cookie/auth/secret/password 键、邮箱形态字符串；
//     UID 仅记录 SHA-256 前 8 位。绝不记录 shares / 市值 / NAV / 其它持仓数量或个人信息。
//   - 诊断本身不调用任何 API、不拦截/伪造任何请求与响应、不改变业务状态与保存时序。
//
// 该文件在 index.html 末尾（portfolio.js 之后）加载。业务函数中的埋点均以
// `typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled` 守卫，诊断关闭时零开销、零副作用。

{
  const MAX_EVENTS = 500;

  // ── 开关：仅 ?debug_proxy=1 ──
  const isEnabled = function isEnabled() {
    try {
      if (typeof window === 'undefined' || !window.location) return false;
      var q = (typeof URLSearchParams !== 'undefined') ? new URLSearchParams(window.location.search) : null;
      return !!(q && q.get('debug_proxy') === '1');
    } catch (e) { return false; }
  };
  let enabled = isEnabled();

  let events = [];
  let afterCleanup = false;

  // ── 小型纯 JS SHA-256（用于脱敏 UID 摘要，仅输出前 8 位）──
  // 标准紧凑实现（输入按 ASCII 处理；UID 为 ASCII）。
  const sha256 = function sha256(ascii) {
    function rightRotate(value, amount) { return (value >>> amount) | (value << (32 - amount)); }
    var mathPow = Math.pow;
    var maxWord = mathPow(2, 32);
    var result = '';
    var words = [];
    var asciiBitLength = ascii.length * 8;
    var hash = [];
    var k = [];
    var primeCounter = 0;
    var isComposite = {};
    var candidate;
    for (candidate = 2; primeCounter < 64; candidate++) {
      if (!isComposite[candidate]) {
        for (var _i = 0; _i < 313; _i += candidate) isComposite[_i] = candidate;
        hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
        k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
      }
    }
    ascii += '\x80';
    while (ascii.length % 64 - 56) ascii += '\x00';
    for (var _j = 0; _j < ascii.length; _j++) {
      var _c = ascii.charCodeAt(_j);
      if (_c >> 8) return '';
      words[_j >> 2] |= _c << (((3 - _j) % 4) * 8);
    }
    words[words.length] = ((asciiBitLength / maxWord) | 0);
    words[words.length] = (asciiBitLength);
    for (var block = 0; block < words.length;) {
      var w = words.slice(block, block += 16);
      var oldHash = hash;
      hash = hash.slice(0, 8);
      for (var _i2 = 0; _i2 < 64; _i2++) {
        var w15 = w[_i2 - 15], w2 = w[_i2 - 2];
        var a = hash[0], e = hash[4];
        var temp1 = hash[7]
          + (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25))
          + ((e & hash[5]) ^ (~e & hash[6]))
          + k[_i2]
          + (w[_i2] = (_i2 < 16) ? w[_i2] : (
              w[_i2 - 16]
              + (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3))
              + w[_i2 - 7]
              + (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))
            ) | 0);
        var temp2 = (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22))
          + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
        hash = [(temp1 + temp2) | 0].concat(hash);
        hash[4] = (hash[4] + temp1) | 0;
      }
      for (var _i3 = 0; _i3 < 8; _i3++) hash[_i3] = (hash[_i3] + oldHash[_i3]) | 0;
    }
    for (var _i4 = 0; _i4 < 8; _i4++) {
      for (var _b = 3; _b + 1; _b--) {
        var _byte = (hash[_i4] >> (_b * 8)) & 255;
        result += ((_byte < 16) ? 0 : '') + _byte.toString(16);
      }
    }
    return result;
  };

  const uidHash = function uidHash(uid) {
    try {
      if (!uid) return 'anon';
      return sha256(String(uid)).slice(0, 8);
    } catch (e) { return 'hash_err'; }
  };

  const currentUid = function currentUid() {
    try {
      if (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) {
        return firebase.auth().currentUser.uid;
      }
    } catch (e) {}
    return null;
  };

  // ── 脱敏：只保留允许字段 ──
  const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  const sanitizeValue = function sanitizeValue(v) {
    if (typeof v === 'string') {
      return v.replace(EMAIL_RE, '[email]');
    }
    return v;
  };
  const sanitizeData = function sanitizeData(d) {
    if (!d || typeof d !== 'object') return d;
    if (Array.isArray(d)) return d.map(sanitizeData);
    var out = {};
    for (var k in d) {
      if (!Object.prototype.hasOwnProperty.call(d, k)) continue;
      var v = d[k];
      var lk = String(k).toLowerCase();
      // 防御性剔除：任何可能携带凭据的键
      if (lk.indexOf('token') >= 0 || lk.indexOf('cookie') >= 0 || lk.indexOf('auth') >= 0
          || lk.indexOf('secret') >= 0 || lk.indexOf('password') >= 0 || lk === 'uid') continue;
      if (k === 'uidHash' && typeof v === 'string' && /^[0-9a-f]{8}$/.test(v)) { out[k] = v; continue; }
      if (typeof v === 'object' && v !== null) { out[k] = sanitizeData(v); continue; }
      out[k] = sanitizeValue(v);
    }
    return out;
  };

  // 深拷贝（JSON 可序列化值；不可序列化 → undefined）
  const snapshot = function snapshot(o) {
    try { return JSON.parse(JSON.stringify(o)); }
    catch (e) { return undefined; }
  };

  const log = function log(eventName, data) {
    if (!enabled) return;
    events.push({ t: Date.now(), ev: eventName, data: sanitizeData(data || null) });
    if (events.length > MAX_EVENTS) events.shift();
    if (panelSummary) updateSummary();
  };

  const clear = function clear() {
    events.length = 0;
    // K1D：after_cleanup 仅是诊断内部标记（记录某次登出清理后是否仍有 PUT 起始）。
    // 它跨会话/跨登录残留会误报 `logout:requestAfterCleanup`，故「清空诊断」必须同时重置，
    // 确保正常保存/重登录不再被该残留标记污染。真实时序由日志顺序判定。
    afterCleanup = false;
    if (panelSummary) updateSummary();
  };

  // ── 登出清理后标记（用于 logout:requestAfterCleanup 检测）──
  const markAfterCleanup = function markAfterCleanup() { afterCleanup = true; };
  const isAfterCleanup = function isAfterCleanup() { return afterCleanup; };

  // ── 复制：脱敏文本 ──
  const sanitizeCopy = function sanitizeCopy() {
    var lines = [];
    lines.push('Risk Zoo K1C proxy diagnostic (debug_proxy=1)');
    lines.push('generated_at=' + new Date().toISOString());
    lines.push('uid_sha8=' + uidHash(currentUid()));
    lines.push('after_cleanup=' + (afterCleanup ? 1 : 0));
    lines.push('event_count=' + events.length);
    lines.push('---');
    events.forEach(function (ev) {
      lines.push(String(ev.t) + ' ' + ev.ev + ' ' + JSON.stringify(ev.data));
    });
    return lines.join('\n');
  };

  // ── 当前状态摘要（供面板展示）──
  const summary = function summary() {
    var last = events.length ? events[events.length - 1] : null;
    return {
      enabled: enabled,
      eventCount: events.length,
      lastEvent: last ? last.ev : null,
      uidHash: uidHash(currentUid()),
      afterCleanup: afterCleanup,
      links: (typeof mvRepresentativeLinks !== 'undefined') ? snapshot(mvRepresentativeLinks) : null,
      savedHoldings: (typeof savedHoldingsTickerSet !== 'undefined') ? snapshot(savedHoldingsTickerSet) : null,
      saveSeq: (typeof mvSaveSeq !== 'undefined') ? mvSaveSeq : null,
      pending: (typeof mvHasPendingSave === 'function') ? !!mvHasPendingSave() : null,
      inFlight: (typeof mvSaveInFlight !== 'undefined') ? !!mvSaveInFlight : null,
      saveAgain: (typeof mvSaveAgain !== 'undefined') ? !!mvSaveAgain : null,
      authLoadSeq: (typeof authLoadSeq !== 'undefined') ? authLoadSeq : null,
    };
  };

  // ── 面板 ──
  let panelSummary = null;
  const updateSummary = function updateSummary() {
    if (!panelSummary) return;
    var s = summary();
    var el = document.getElementById('proxyDebugSummary');
    if (el) el.textContent = JSON.stringify(s);
  };
  const copyToClipboard = function copyToClipboard(text) {
    try {
      if (navigator && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        document.body.removeChild(ta);
      }
    } catch (e) {}
  };
  const renderPanel = function renderPanel() {
    var panel = document.createElement('div');
    panel.id = 'proxyDebugPanel';
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '代理关系脱敏诊断面板');
    panel.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483000;'
      + 'width:340px;max-height:55vh;overflow:auto;background:#10131a;color:#e6e2d8;'
      + 'border:1px solid #3a4150;border-radius:8px;padding:10px 12px;font:12px/1.5 ui-monospace,monospace;';

    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;';
    var title = document.createElement('span');
    title.textContent = 'Proxy 脱敏诊断 (debug_proxy=1)';
    title.style.fontWeight = 'bold';
    head.appendChild(title);

    var btnClear = document.createElement('button');
    btnClear.type = 'button';
    btnClear.textContent = '清空诊断';
    btnClear.style.cssText = 'margin-left:6px;padding:4px 8px;min-height:28px;cursor:pointer;';
    btnClear.addEventListener('click', function () { clear(); });
    head.appendChild(btnClear);

    var btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.textContent = '复制脱敏诊断';
    btnCopy.style.cssText = 'margin-left:6px;padding:4px 8px;min-height:28px;cursor:pointer;';
    btnCopy.addEventListener('click', function () { copyToClipboard(sanitizeCopy()); });
    head.appendChild(btnCopy);
    panel.appendChild(head);

    var summaryEl = document.createElement('div');
    summaryEl.id = 'proxyDebugSummary';
    summaryEl.style.cssText = 'white-space:pre-wrap;word-break:break-all;color:#a9b0bd;margin-bottom:6px;';
    panel.appendChild(summaryEl);
    panelSummary = summaryEl;

    var bodyEl = document.createElement('div');
    bodyEl.id = 'proxyDebugEvents';
    bodyEl.style.cssText = 'white-space:pre-wrap;word-break:break-all;color:#d9d4c8;';
    panel.appendChild(bodyEl);

    if (document.body && document.body.appendChild) document.body.appendChild(panel);
    updateSummary();
  };

  // 暴露全局 API（埋点与测试均经此访问）

  (function () {
    'use strict';
    var ProxyDebug = {
      enabled: enabled,
      log: log,
      snapshot: snapshot,
      uidHash: uidHash,
      clear: clear,
      sanitizeCopy: sanitizeCopy,
      summary: summary,
      markAfterCleanup: markAfterCleanup,
      isAfterCleanup: isAfterCleanup,
      _events: events,
    };
    window.ProxyDebug = ProxyDebug;
    // 测试环境（vm 沙箱）中 window 非全局对象：同时挂到 globalThis，保证业务函数内
    // `typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled` 守卫可解析（浏览器中 globalThis===window，幂等）。
    if (typeof globalThis !== 'undefined') globalThis.ProxyDebug = ProxyDebug;
    if (enabled) renderPanel();
  })();
}
