// public/js/i18n-core.js
//
// Risk Zoo 前端语言核心（L3-A）。经典脚本，不使用 ES modules、不引入依赖。
// 职责边界（不得越界）：
//   - 只持有「显示语言」这一个前端关注点：文案读取、t()、页面当前语言、浏览器选择的读写、
//     地区默认请求、用户点击记账、document 基础语言属性应用。
//   - 不认识账户身份、不认识业务偏好结构、不直接读写业务偏好、不发起任何业务请求。
// 显示文案不存放在本文件：唯一来源为 public/js/i18n-messages.js 暴露的
// window.RZI18nMessages（{ en, zh }）。本文件只按当前语言读取，不做合并、不做动态扩展、
// 不保留第二份副本；资源缺失时 t(key) 返回裸 key，绝不静默制造空白文案。
// 语言来源只分三类，且**不做实时竞争解析**（无实时多来源 resolver、无来源覆盖层）：
//   1. 浏览器选择：来自用户点击；与账户裁决共用唯一存储键 rzLang；
//   2. 地区默认：仅来自地区默认公开接口，只存在于当前页面生命周期，绝不写入任何存储；
//   3. 账户偏好：由宿主在偏好读取成功后一次性传入，合法值固化到 rzLang 供下次刷新命中。
// 逾期覆盖只防一种：用户已经点击过切换器时，较早发出的地区/账户读取结果不得覆盖点击结果。
// 整页刷新只有一个触发点：用户主动选择**不同**语言且宿主保存成功（或无需保存）。
// 启动路径、同语言点击、保存失败一律不刷新；刷新本身是一次性闸门，不形成循环。
// 刷新前可通知宿主一次（setBeforeReloadHandler）：宿主借此保存「仅本次导航需要」的页面态
// （例如当前 Tab）。本回调不读写存储、不认识 Tab / 导航，回调失败不阻断刷新。
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window
           : (typeof globalThis !== 'undefined') ? globalThis : {};

  // ── 文案资源：唯一来源为 public/js/i18n-messages.js 暴露的 window.RZI18nMessages ──
  // 缺失 / 结构无效一律按缺失处理（不抛错、不崩溃），由 t() 与 messageFor() 退化为裸 key。
  function readMessages() {
    var m = root.RZI18nMessages;
    if (!m || typeof m !== 'object') return null;
    if (!m.en || typeof m.en !== 'object') return null;
    if (!m.zh || typeof m.zh !== 'object') return null;
    return m;
  }

  var MESSAGES = readMessages();

  // 当前语言的文案表；messages 缺失时返回 null（lookup 已按缺失处理）。
  function tableFor(lang) {
    if (!MESSAGES) return null;
    return (lang === 'zh') ? MESSAGES.zh : MESSAGES.en;
  }

  var DEFAULT_LANGUAGE_URL = '/api/default-language';
  var STORAGE_KEY = 'rzLang';

  // ── 最小运行时状态（5 项）───────────────────────────────────────────────
  var currentLang = 'en';          // 当前页面实际显示语言：zh / en
  var browserPreference = null;    // 浏览器选择：zh / en / null（仅用户点击写入）
  var regionDefault = null;        // 地区默认：zh / en / null（仅当前页面生命周期）
  var userClickedLanguage = false; // 本页是否已发生语言点击（不持久化、不参与取值）
  var regionPromise = null;        // 地区请求记账：同时充当「该结果是否仍被需要」的凭据

  var persistHandler = null;       // 宿主注入的保存入口（本文件不知道其实现）
  var reloadRequested = false;     // 整页刷新一次性闸门：每次页面生命周期最多刷新一次
  // 宿主注入的「即将整页刷新」通知入口（本文件不知道其实现、不读写任何存储）。
  // 与 render handler 无关：它不重绘任何文案，只在导航前给宿主一次保存页面态的机会。
  var beforeReloadHandler = null;
  // 语言切换后不再有「即时重绘槽位」：用户主动切换不同语言由整页刷新收敛，
  // 启动期账户偏好落地由宿主在 portfolio.js 内显式重绘 Account / NAV。
  // 本文件因此不持有任何 render handler、不建事件总线、不支持订阅 / remove。

  function isLang(v) { return v === 'zh' || v === 'en'; }

  function readStoredPreference() {
    try {
      var raw = root.localStorage.getItem(STORAGE_KEY);
      return isLang(raw) ? raw : null;   // 非法 / 空 / 解析失败一律按缺失处理
    } catch (e) { return null; }
  }

  function writeStoredPreference(lang) {
    try { root.localStorage.setItem(STORAGE_KEY, lang); } catch (e) {}
  }

  function lookup(table, key) {
    var v = table ? table[key] : null;
    // 合法空串（如 portfolio.info.summary.countPrefix 的 EN 值）是有效翻译，
    // 必须原样返回；仅非字符串值（含缺失键的 undefined）视为缺失。
    return (typeof v === 'string') ? v : null;
  }

  // 缺失 zh → English；English 缺失返回 key 本身（由完整性测试保证该分支不可达，
  // 此处只保证永不返回 undefined / null）。值为 '' 的翻译视为有效并原样返回。
  function t(key) {
    if (currentLang === 'zh') {
      var zh = lookup(tableFor('zh'), key);
      if (zh !== null) return zh;
    }
    var en = lookup(tableFor('en'), key);
    return (en !== null) ? en : key;
  }

  // 显示层取值：当前语言命中 → English fallback → null（null 表示 key 真正缺失）。
  // 合法空串是有效翻译，必须原样返回以清除旧语言文本；仅 null 触发 English fallback。
  function messageFor(key) {
    if (!key) return null;
    var v = lookup(tableFor(currentLang), key);
    if (v !== null) return v;
    return lookup(tableFor('en'), key);
  }

  // 首屏兜底防闪：静态 HTML 的 data-i18n 字面值是「一种固定语言」（多数中文、Hero 英文）。
  // 无论当前语言是什么，首屏兜底都可能与用户语言不一致——英文用户看到中文、中文游客
  // 看到英文。head 同步阶段注入一条 style 隐藏这些文本，DOMContentLoaded 把文案替换为
  // 当前语言后再由 clearBootMask() 移除。两个方向对称，不按下葫芦浮起瓢。
  // 用 visibility 而非 display，保留布局不跳动；遮蔽时间仅 body 解析，不等任何网络。
  var bootMaskStyle = null;
  function setBootMask() {
    var doc = root.document;
    if (!doc) return;
    if (!doc.createElement || !doc.getElementsByTagName || !doc.head) return;
    try {
      bootMaskStyle = doc.createElement('style');
      bootMaskStyle.textContent = '[data-i18n],[data-i18n-aria],[data-i18n-placeholder],[data-i18n-title]'
        + '{visibility:hidden!important}';
      doc.head.appendChild(bootMaskStyle);
    } catch (e) { bootMaskStyle = null; }
  }
  function clearBootMask() {
    if (!bootMaskStyle) return;
    try {
      if (bootMaskStyle.parentNode) bootMaskStyle.parentNode.removeChild(bootMaskStyle);
    } catch (e) {}
    bootMaskStyle = null;
  }

  // 只更新显示层：html lang、document.title、已接入的四种显示属性、可见切换器状态。
  // 不触碰任何业务状态、不触发任何计算、不重新读取业务数据。
  // 四种明确属性（不建立通用 data-i18n-* 映射框架；不支持富文本写入；不支持任意属性）：
  //   data-i18n             → textContent
  //   data-i18n-aria        → aria-label
  //   data-i18n-placeholder → placeholder
  //   data-i18n-title       → title
  function applyLanguageToDocument() {
    var doc = root.document;
    if (!doc) return;
    if (doc.documentElement) doc.documentElement.lang = (currentLang === 'zh') ? 'zh-CN' : 'en';
    var title = t('app.title');
    if (typeof title === 'string' && title.length) doc.title = title;
    if (typeof doc.querySelectorAll !== 'function') return;
    var nodes = doc.querySelectorAll('[data-i18n]');
    applyText(doc);
    applyAttribute(doc, 'data-i18n-aria', 'aria-label');
    applyAttribute(doc, 'data-i18n-placeholder', 'placeholder');
    applyAttribute(doc, 'data-i18n-title', 'title');
    applySwitchState();
    // body 节点已命中并完成替换，遮蔽使命结束。head 阶段 body 未解析时命中 0，保留遮蔽。
    if (nodes.length > 0) clearBootMask();
  }

  // 文本节点：data-i18n 决定 textContent。
  function applyText(doc) {
    var nodes = doc.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var v = messageFor(el.getAttribute('data-i18n'));
      if (v !== null) el.textContent = v;
    }
  }

  // 属性节点：独立扫描，不要求元素同时具有 data-i18n（独立 aria / placeholder / title
  // 节点因此可随语言切换更新）。一个元素可同时携带多个属性，各自独立生效。
  function applyAttribute(doc, attr, target) {
    var nodes = doc.querySelectorAll('[' + attr + ']');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var v = messageFor(el.getAttribute(attr));
      if (v !== null) el.setAttribute(target, v);
    }
  }

  // 最小切换器状态应用：所有 [data-lang] 按钮的 aria-pressed 与 is-active 跟随 currentLang。
  // 不建立通用属性翻译引擎。
  function applySwitchState() {
    if (!root.document || typeof root.document.querySelectorAll !== 'function') return;
    var buttons = root.document.querySelectorAll('[data-lang]');
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      var active = (b.getAttribute('data-lang') === currentLang);
      if (active) b.classList.add('is-active'); else b.classList.remove('is-active');
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function setCurrentLang(lang) {
    currentLang = lang;
    applyLanguageToDocument();
  }

  // 丢弃仍在途的地区结果：账户偏好或用户点击已给出更晚的裁决。
  function dropPendingRegion() { regionPromise = null; }

  // 地区默认：已有浏览器选择时永不请求；否则请求一次（记账 Promise 防重复）。
  // 成功只接受 zh / en；失败 / 非法一律保持当前语言，不重试、不提示、不写存储。
  function ensureRegionDefault() {
    if (browserPreference) return null;          // 浏览器选择优先，无需地区默认
    if (regionPromise) return regionPromise;
    if (typeof root.fetch !== 'function') return null;
    var p = root.fetch(DEFAULT_LANGUAGE_URL, { cache: 'no-cache' })
      .then(function (r) { return (r && r.ok) ? r.json() : null; })
      .then(function (data) {
        var v = data && data.default_language;
        if (!isLang(v)) return null;
        regionDefault = v;
        // 仍被需要 且 用户尚未点击 且 账户值未接管 → 才允许更新页面语言
        if (regionPromise === p && !userClickedLanguage) setCurrentLang(v);
        return v;
      })
      .catch(function () { return null; });
    regionPromise = p;
    return p;
  }

  // 初始语言就绪（一次性窄 Promise）：只返回 zh / en，供宿主在「账户首次写入」前等待，
  // 避免把首屏临时 fallback en 提前写入账户。
  // 不知道 uid、不知道偏好结构、不发起业务请求、不建立回调框架 / 事件总线。
  //   - 已有浏览器选择或用户已点击 → 立即 resolve（无需等待任何网络）
  //   - 否则等地区默认落定（成功用地区值、失败/非法用 en），期间用户点击则以点击值为准
  function whenInitialLanguageReady() {
    if (browserPreference || userClickedLanguage) return Promise.resolve(currentLang);
    var p = regionPromise || ensureRegionDefault();
    if (!p) return Promise.resolve(currentLang);   // 无 fetch 能力：保持当前语言
    return p.then(
      function () { return currentLang; },
      function () { return currentLang; }
    );
  }

  // 宿主在偏好读取**成功**后调用。返回 true 表示本次由账户分支接管（用户未点击）。
  // 用户已点击 → 直接返回 false，迟到的账户结果不得改变页面语言。
  // 账户值合法时同步固化到 rzLang：下次刷新 head 同步命中、首屏直接以账户语言渲染，
  // 消除英文/空白闪烁。地区默认仍永不落盘。
  function applyAccountPreference(lp) {
    if (userClickedLanguage) return false;
    if (!isLang(lp)) return true;   // null / 非法：保持当前语言，地区默认仍可生效
    dropPendingRegion();            // 账户值已裁决，迟到的地区结果失效
    setCurrentLang(lp);
    writeStoredPreference(lp);      // 账户裁决语言固化为"上次生效语言"
    return true;
  }

  // 整页刷新：只保留当前 URL / query / hash（不重建 URL、不用 replace、不延迟、不轮询）。
  // 一次性闸门保证「只刷新一次」且不形成刷新循环：刷新后页面重新加载，本状态归零，
  // 启动路径（读取浏览器选择 / 账户偏好 / 地区默认）永不调用本函数，因此不会二次刷新。
  // 刷新前先通知宿主（可选钩子）：宿主借此保存「仅本次导航需要」的页面态（例如当前 Tab）。
  // 钩子位于闸门之后、location.reload() 之前，故每次语言切换最多触发一次。
  function reloadPage() {
    if (reloadRequested) return;
    reloadRequested = true;
    runBeforeReload();
    try {
      if (root.location && typeof root.location.reload === 'function') root.location.reload();
    } catch (e) {}
  }

  // 一次性通知宿主「即将整页刷新」。回调抛错被就地隔离：既不阻断随后的 location.reload()，
  // 也不影响已完成的语言偏好保存。不重试、不建订阅 / 移除机制、不建事件总线。
  function runBeforeReload() {
    if (typeof beforeReloadHandler !== 'function') return;
    try { beforeReloadHandler(); } catch (e) {}
  }

  // L3-B 可见切换器调用的窄接口。只接受精确 zh / en；不 trim、不 lowercase。
  // 语言切换是极低频操作：用户主动选择**不同**语言 → 本地写入 + 宿主保存成功 → 整页刷新一次。
  // 保存失败 → 不刷新（失败提示由宿主保证恰好一次），页面继续显示用户已选择的语言。
  function selectLanguage(lang) {
    if (!isLang(lang)) return false;
    // 同语言短路：点击当前语言不写本地偏好、不请求保存、不重绘、不刷新。
    // 点击记账与地区丢弃仍然生效——用户已经确认过语言，迟到的地区 / 账户结果不得覆盖。
    if (lang === currentLang) {
      userClickedLanguage = true;
      dropPendingRegion();
      return true;
    }
    userClickedLanguage = true;
    dropPendingRegion();
    currentLang = lang;
    browserPreference = lang;
    writeStoredPreference(lang);
    applyLanguageToDocument();
    var r = requestPersist();
    if (r && typeof r.then === 'function') {
      // 可等待的保存结果：成功 → 刷新一次；失败 → 不刷新。
      r.then(function () { reloadPage(); }, function () {});
    } else {
      reloadPage();   // 无等待对象：游客 / 无账户保存能力 / 宿主同步完成
    }
    return true;
  }

  // 请求宿主保存（是否真的保存由宿主与既有队列判定；本文件不知道登录态与队列）。
  // 返回契约（向后兼容，宿主可不返回任何值）：
  //   - 无返回值（undefined / null）→ 无需等待，按同步完成处理 → 刷新
  //   - Promise-like              → 等结果：fulfilled → 刷新；rejected → 不刷新
  //   - 同步抛错                  → 统一转成 rejected Promise → 不刷新（绝不吞掉失败后仍刷新）
  // 不引入通用 Promise 管理框架 / 事件总线 / callback registry。
  function requestPersist() {
    if (typeof persistHandler !== 'function') return null;
    try {
      return persistHandler();
    } catch (e) {
      return Promise.reject(e);
    }
  }

  // 为可见切换器 [data-lang] 按钮绑定一次性 click（不重复绑定）。
  var switchBound = false;
  function bindSwitchClicks() {
    if (switchBound) return;
    if (!root.document || typeof root.document.querySelectorAll !== 'function') return;
    var buttons = root.document.querySelectorAll('[data-lang]');
    for (var i = 0; i < buttons.length; i++) {
      (function (b) {
        b.addEventListener('click', function () {
          var lang = b.getAttribute('data-lang');
          if (lang) selectLanguage(lang);
        });
      })(buttons[i]);
    }
    switchBound = true;
  }

  // 宿主在「本次保存确实包含语言变更且失败」时调用；只显示非阻塞提示，绝不回滚语言。
  function notifyPrefsSaveFailed() {
    if (typeof root.showMsg === 'function') {
      try { root.showMsg(t('lang.saveFailed'), 'error'); } catch (e) {}
    }
  }

  // 登出：固化当前语言为浏览器选择，保持页面语言不变，不重新请求地区默认。
  function onSignedOut() {
    writeStoredPreference(currentLang);
    browserPreference = currentLang;
    userClickedLanguage = false;   // 供下一次账户恢复使用
  }

  // ── 启动：同步读取浏览器选择（head 阶段，body 绘制前）────────────────────
  browserPreference = readStoredPreference();
  currentLang = browserPreference || 'en';
  setBootMask();                 // 英文启动先遮蔽中文兜底，body 替换后自动解除
  applyLanguageToDocument();

  if (root.document && typeof root.document.addEventListener === 'function') {
    root.document.addEventListener('DOMContentLoaded', function () {
      ensureRegionDefault();
      applyLanguageToDocument();   // 使 body 节点（含可见切换器）生效
      bindSwitchClicks();          // 一次性绑定 [data-lang] 点击，不重复
    });
  }

  var api = {
    t: t,
    currentLang: function () { return currentLang; },
    browserPreference: function () { return browserPreference; },
    regionDefault: function () { return regionDefault; },
    hasUserClickedLanguage: function () { return userClickedLanguage; },
    ensureRegionDefault: ensureRegionDefault,
    whenInitialLanguageReady: whenInitialLanguageReady,
    applyAccountPreference: applyAccountPreference,
    selectLanguage: selectLanguage,
    setPersistHandler: function (fn) { persistHandler = (typeof fn === 'function') ? fn : null; },
    setBeforeReloadHandler: function (fn) { beforeReloadHandler = (typeof fn === 'function') ? fn : null; },
    notifyPrefsSaveFailed: notifyPrefsSaveFailed,
    onSignedOut: onSignedOut
  };

  root.RZLang = api;
})();
