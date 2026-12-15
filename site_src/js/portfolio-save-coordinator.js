// portfolio-save-coordinator.js
//
// CH-4C-1：K1B 统一串行「偏好保存协调器」整体迁出（原属 portfolio.js）。
// 经典脚本（非 ESM、无 type=module、无构建步骤）；在 portfolio-nav.js 之后、
// portfolio.js 之前加载；只拥有保存协调器职责，不包含无关 DOM / Draft / factor /
// NAV / Optimization 逻辑。
//
// 状态所有权：本文件完整拥有 G9 可变状态（mvSave* / _langSave* / savedHoldingsTickerSet /
// MV_SAVE_* 常量）。portfolio.js 不得直接写这些状态；只能通过本文件暴露的公开函数
// （含 mvCancelPendingSave / mvMarkLanguageSaveAwaiting 两个 seam）调用保存协调器。
// 本文件在调用时刻读取 portfolio.js 的稳定全局（collectPreferencesFromUI / mvCanSave /
// mvSetProxyStatus / mvRepLinksAllSaved / normalizePrefs / mvDraftPrefs / mvLastSavedPrefs /
// RZLang / ProxyDebug / ActorPolicy / firebase / currentUser 等），不复制这些依赖、不新建第三份状态。


let mvSaveInFlight = null;     // 当前在途保存 Promise（串行锁）
let mvSaveAgain = false;       // 当前请求结束后是否需再发一次（合并连续修改）
let mvSaveSeq = 0;             // 保存序列号：每次 enqueue 自增，标记「最新快照版本」
let mvSaveLatestReason = null; // 最近一次 enqueue 原因：'prefs' | 'proxy'
let mvSaveTimer = null;        // 普通设置的 600ms 防抖计时器
let mvSaveOwnerUid = null;     // enqueue 时绑定发起保存的 Firebase UID（防账号切换串写）
let mvSaveProxyDeferred = false;   // 存在因持仓尚未落库而暂缓发送的 Proxy 快照
let mvSaveProxyAutoRetried = false; // 持仓持久化后自动重试最多一次（防循环）
let mvSaveLastOk = true;       // 最近一次保存完成是否成功（登出等待判定用）
let mvSaveLastProxyOk = true;  // 最近一次（proxy 视角）保存是否成功
let mvSaveSuccessCb = null;    // 保存成功后的一次性回调（如登出等待重试成功后继续退出）
let mvProxyPending = false;    // 是否存在「进行中/排队中」的 Proxy 保存（beforeunload 离开提醒判定用）
const MV_SAVE_DEBOUNCE_MS = 600;
const MV_SAVE_LOGOUT_TIMEOUT_MS = 8000;

// L3-A 语言偏好保存编排（仅记账，不建第二套 PUT 通道）：
//   _langSaveAwaiting     本次保存是否由语言变更触发（用于把失败准确归因给语言提示）
//   _langInitPendingUid   已入队、等待结果的「首次初始化」uid（防同一次恢复重复入队）
//   _langInitDoneUid      已成功完成首次初始化的 uid（失败不标记，允许下次重试）
let _langSaveAwaiting = false;
let _langInitPendingUid = null;
let _langInitDoneUid = null;
// _langSaveWaiter：最近一次「用户点击语言」的等待者（{ resolve, reject }），只保留一个。
// 仅由 requestLanguagePreferenceSave 创建、由保存完成归因处结算；启动路径（账户初始化）
// 不创建等待者，因此启动保存永不触发刷新。不建队列、不建事件总线、不做自动重试。
let _langSaveWaiter = null;

// 已落库持仓 ticker 集合：仅用于保存合法性判断（Proxy member/rep 是否已在 saved holdings 内），
// 不用于市值/优化数学。来源：GET /portfolio 恢复、/portfolio-value holdings_saved、/optimize 成功。
let savedHoldingsTickerSet = {};

// ── 两个 seam：portfolio.js 不得直接写 G9 私有状态，统一经此处收敛 ──

// mvCancelPendingSave：替代 resetToExample 对 G9 内部状态的直接写入。
// 只执行当前生产代码已经执行的状态复位（清理 pending timer / proxy deferred /
// proxy auto-retry），不扩展 reset 语义、不改保存时序。
function mvCancelPendingSave() {
  if (mvSaveTimer) { clearTimeout(mvSaveTimer); mvSaveTimer = null; }
  mvSaveProxyDeferred = false;
  mvSaveProxyAutoRetried = false;
}

// mvMarkLanguageSaveAwaiting(waiter, initUid)：替代 requestLanguagePreferenceSave /
// applyAccountLanguagePreference 对 _langSave* 状态的直接写入。保持现有 language-save
// handshake 行为、waiter 与 init UID 的原有语义；不改变保存顺序或回调时机。
//   - waiter：用户点击语言产生的等待者（{resolve,reject}），只保留最新一个；null/undefined 表示无。
//   - initUid：账户初始化入队 uid；null 表示「放弃/失败清理 pending」；undefined 表示不涉及。
function mvMarkLanguageSaveAwaiting(waiter, initUid) {
  if (waiter !== null && waiter !== undefined) _langSaveWaiter = waiter;
  if (initUid === undefined) {
    // 不涉及 init uid（点击路径）：仅标记 awaiting
    if (waiter !== null && waiter !== undefined) _langSaveAwaiting = true;
  } else if (initUid === null) {
    // 显式 null：清理 init pending（放弃/失败分支）
    _langInitPendingUid = null;
  } else {
    // 有效 uid：标记 init pending 并标记 awaiting
    _langInitPendingUid = initUid;
    _langSaveAwaiting = true;
  }
}
function mvSetSavedHoldings(list) {
  const m = {};
  (list || []).forEach(function (h) { if (h && h.ticker) m[String(h.ticker).toUpperCase()] = true; });
  savedHoldingsTickerSet = m;
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('savedHoldings:set', { savedHoldings: ProxyDebug.snapshot(m), sourceTickers: ProxyDebug.snapshot((list || []).map(function (h) { return h && h.ticker; })) });
}

// 普通设置：保留 600ms 防抖，到期进入同一串行保存队列
function schedulePrefsSave() {
  if (!mvCanSave()) return;
  if (mvSaveTimer) clearTimeout(mvSaveTimer);
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:ordinaryDebounceScheduled', { seq: mvSaveSeq, links: ProxyDebug.snapshot(mvRepresentativeLinks) });
  mvSaveTimer = setTimeout(function () {
    mvSaveTimer = null;
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:ordinaryDebounceEnqueued', { seq: mvSaveSeq, links: ProxyDebug.snapshot(mvRepresentativeLinks) });
    mvEnqueueSave('prefs');
  }, MV_SAVE_DEBOUNCE_MS);
}

// 入队（核心）：Proxy 与普通设置共用同一串行通道
function mvEnqueueSave(reason) {
  if (!mvCanSave()) return;
  // K1B 补丁：入队即吸收仍挂起的普通设置 600ms debounce——本次快照（collectPreferencesFromUI
  // 每次发送前重新采集完整最新状态）已覆盖其全部改动，避免旧 debounce 在 Proxy 保存后再发一次
  // 多余 PUT，杜绝「旧普通保存携带空/过期 representative_links 覆盖正确关系」的竞态入口。
  if (mvSaveTimer) {
    clearTimeout(mvSaveTimer); mvSaveTimer = null;
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:ordinaryDebounceCancelled', { reason: reason, seq: mvSaveSeq, links: ProxyDebug.snapshot(mvRepresentativeLinks) });
  }
  mvSaveSeq++;
  mvSaveLatestReason = reason;
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:enqueue', { reason: reason, seq: mvSaveSeq, inFlight: !!mvSaveInFlight, saveAgain: !!mvSaveAgain, proxyDeferred: !!mvSaveProxyDeferred, links: ProxyDebug.snapshot(mvRepresentativeLinks) });
  // 绑定发起账号，防止账号切换时把旧账号草稿写入新账号
  const fu = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  mvSaveOwnerUid = fu ? fu.uid : null;
  if (reason === 'proxy') {
    // Proxy 合法性预检（唯一实现在 portfolio.js::mvRepLinksAllSaved）：member 必须在已落库
    // 持仓内；representative 在已落库持仓内，或为「组合外已验证代表」（mvRepExternalVerified）。
    // 不满足则不发送必然 400 的 PUT，保留「暂缓」标记，待持仓持久化后由用户点「重试保存」
    // 或自动重试一次。
    const snap = collectPreferencesFromUI();
    const links = snap.representative_links || {};
    if (!mvRepLinksAllSaved(links)) {
      mvSaveProxyDeferred = true;
      mvSaveProxyAutoRetried = false;
      if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:scopeCheck', { ok: false, links: ProxyDebug.snapshot(links), savedHoldings: ProxyDebug.snapshot(savedHoldingsTickerSet), seq: mvSaveSeq });
      mvSetProxyStatus(RZLang.t(PREF_SAVE_ERROR_MAP.representative_not_in_holdings), 'failed');
      mvShowProxyRetry();
      return;
    }
    mvSaveProxyDeferred = false;
    mvSaveProxyAutoRetried = false;
    mvHideProxyRetry();
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:scopeCheck', { ok: true, links: ProxyDebug.snapshot(links), savedHoldings: ProxyDebug.snapshot(savedHoldingsTickerSet), seq: mvSaveSeq });
    mvSetProxyStatus(RZLang.t('optimization.proxy.saving'), 'saving');
  }
  if (mvSaveInFlight) {
    mvSaveAgain = true;
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:queueAgain', { reason: reason, seq: mvSaveSeq, inFlight: true });
    return; // 合并：等当前请求结束后发最新快照
  }
  mvProxyPending = (reason === 'proxy');
  mvRunSaveLoop();
}

// 串行执行：循环直到没有「还需再发」的标记
async function mvRunSaveLoop() {
  while (true) {
    const mySeq = mvSaveSeq;
    const myReason = mvSaveLatestReason;
    const snapshot = collectPreferencesFromUI(); // 每次均以最新完整快照发送
    mvSaveInFlight = mvPutPreferences(snapshot)
      .catch(function (e) { return { __status: 'error', __err: e }; })
      .then(function (res) {
        mvHandleSaveResult(res, snapshot, mySeq, myReason);
        // L3-A：语言偏好保存成败归因（仅当本次保存确实由语言变更触发，且响应非陈旧）
        mvSettleLanguageSave(res, mySeq);
      });
    try { await mvSaveInFlight; } catch (e) {}
    mvSaveInFlight = null;
    if (!mvSaveAgain) {
      if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:queueIdle', { seq: mySeq, reason: myReason, inFlight: false });
      break;
    }
    mvSaveAgain = false;
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:queueAgain', { seq: mySeq, reason: myReason, inFlight: false });
  }
}

// L3-A 语言偏好保存成败归因：仅当本次保存确实由语言变更触发、且响应非陈旧时结算一次。
// 成功 → 标记首次初始化完成并 resolve 等待者（语言核心据此刷新一次）；
// 失败 → 清理 init pending、提示一次、reject 等待者（不自动重试、不回滚已选择语言）。
function mvSettleLanguageSave(res, mySeq) {
  if (!_langSaveAwaiting || mySeq !== mvSaveSeq) return;
  const langOk = !!(res && res.ok === true && res.body && typeof res.body === 'object');
  _langSaveAwaiting = false;
  const waiter = _langSaveWaiter;   // 取出并清空：一次保存只结算一次，且不留下悬挂等待者
  _langSaveWaiter = null;
  if (langOk) {
    if (_langInitPendingUid) { _langInitDoneUid = _langInitPendingUid; _langInitPendingUid = null; }
    if (waiter) waiter.resolve({ ok: true });   // 保存成功信号 → 语言核心据此刷新一次
    return;
  }
  // 失败：不永久标记完成，下一次登录恢复或用户点击可再次保存；不做自动无限重试
  _langInitPendingUid = null;
  if (typeof window !== 'undefined' && window.RZLang && typeof window.RZLang.notifyPrefsSaveFailed === 'function') {
    try { window.RZLang.notifyPrefsSaveFailed(); } catch (e) {}
  }
  // 失败信号 → 语言核心据此不刷新；不自动重试、不回滚已选择语言
  if (waiter) waiter.reject(new Error('language-preference-save-failed'));
}

// 实际 PUT：带 Firebase token；owner 不符（账号切换）则放弃；不读取/不修改响应体数学
async function mvPutPreferences(prefs) {
  const fu = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  if (!fu) return { __status: 'noauth' };
  if (mvSaveOwnerUid && fu.uid !== mvSaveOwnerUid) return { __status: 'stale' }; // 账号已切换，放弃
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
    ProxyDebug.log('prefs:requestStart', { seq: mvSaveSeq, uidHash: ProxyDebug.uidHash(fu.uid), afterCleanup: ProxyDebug.isAfterCleanup(), links: ProxyDebug.snapshot(prefs.representative_links || {}) });
    if (ProxyDebug.isAfterCleanup()) ProxyDebug.log('logout:requestAfterCleanup', { seq: mvSaveSeq, uidHash: ProxyDebug.uidHash(fu.uid), links: ProxyDebug.snapshot(prefs.representative_links || {}) });
  }
  let token;
  try { token = await fu.getIdToken(); } catch (e) { return { __status: 'noauth' }; }
  const url = _prefsUrl();
  if (!url) return { __status: 'nourl' };
  // PUT /preferences：portfolio_id 走 body 顶层字段；登录用户缺 ID 时 fail closed，
  // 由既有保存失败映射收敛，不回退到服务端 active 指针。
  let payload = prefs;
  if (typeof RZPortfolioScope !== 'undefined') payload = RZPortfolioScope.bodyForWrite(prefs, fu.uid);
  const r = await mvSendPreferencesRequest(url, token, payload, fu.uid);
  if (!r) return { __status: 'network' };
  let body = null;
  try { body = await r.json(); } catch (e) { body = null; }
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) {
    ProxyDebug.log('prefs:requestResponse', { seq: mvSaveSeq, uidHash: ProxyDebug.uidHash(fu.uid), ok: r.ok, status: r.status, reason: mvPrefsResponseReason(body), links: ProxyDebug.snapshot(prefs.representative_links || {}) });
  }
  return { __status: 'done', ok: r.ok, status: r.status, body: body };
}

// 偏好保存传输：带 Firebase token 的 PUT /preferences；网络层失败记录诊断并归一为 null，
// 由 mvPutPreferences 映射为 {__status:'network'}，保持原有失败语义与诊断事件不变。
async function mvSendPreferencesRequest(url, token, prefs, uid) {
  try {
    return await fetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(prefs),
      cache: 'no-cache',
    });
  } catch (e) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:requestError', { seq: mvSaveSeq, uidHash: ProxyDebug.uidHash(uid), error: 'network', links: ProxyDebug.snapshot(prefs.representative_links || {}) });
    return null;
  }
}

// 响应体 reason/error 归一：优先 reason，其次 error；非对象或均非字符串时返回 null。
// mvPutPreferences（响应诊断）与 mvHandleSaveResult（失败文案映射）共用同一判定，不复制业务条件。
function mvPrefsResponseReason(body) {
  if (body && typeof body === 'object') {
    if (typeof body.reason === 'string') return body.reason;
    else if (typeof body.error === 'string') return body.error;
  }
  return null;
}

// 响应处理：成功必须以 HTTP 2xx + 有效 JSON 为依据；过时响应不显示「已保存」
function mvHandleSaveResult(res, snapshot, mySeq, myReason) {
  mvProxyPending = false; // 本次请求已结束（成功/失败），离开提醒仅针对进行中状态
  const isProxy = (mvSaveLatestReason === 'proxy');
  // 通用失败文案随视角区分：代理关系 / 普通设置
  const failText = isProxy ? RZLang.t('optimization.proxy.saveFailed') : RZLang.t('optimization.preferences.saveFailed');
  // 已有更新的保存入队（mySeq 不再是快照版本）→ 不得显示「已保存」覆盖新快照
  if (mySeq !== mvSaveSeq) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:requestStale', { seq: mySeq, currentSeq: mvSaveSeq, links: ProxyDebug.snapshot(snapshot.representative_links || {}) });
    return;
  }
  if (res.__status === 'noauth' || res.__status === 'stale') {
    mvFailPreferencesSave(RZLang.t('optimization.access.sessionExpired'), 'prefs:requestResponse', function () {
      return { seq: mySeq, ok: false, status: null, reason: 'auth-stale', links: ProxyDebug.snapshot(snapshot.representative_links || {}) };
    });
    return;
  }
  if (res.__status === 'nourl' || res.__status === 'network' || res.__status === 'error') {
    mvFailPreferencesSave(failText, 'prefs:requestError', function () {
      return { seq: mySeq, reason: 'nourl-or-network-or-error', links: ProxyDebug.snapshot(snapshot.representative_links || {}) };
    });
    return;
  }
  if (!res.ok) {
    mvHandlePreferencesHttpFailure(res, snapshot, mySeq, failText);
    return;
  }
  // HTTP 2xx：必须是有效 JSON 对象（若后端不回显也不应是非法 JSON）
  if (!res.body || typeof res.body !== 'object') {
    mvFailPreferencesSave(failText, 'prefs:requestResponse', function () {
      return { seq: mySeq, ok: true, status: res.status, reason: 'invalid-json-body', links: ProxyDebug.snapshot(snapshot.representative_links || {}) };
    });
    return;
  }
  // 成功：内存同步 + 状态归一 + 一次性成功回调（见 mvApplyPreferencesSaveSuccess）
  mvApplyPreferencesSaveSuccess(res, snapshot, mySeq, myReason, isProxy);
}

// 保存失败收敛（noauth/stale、nourl/network/error、非法 JSON 三类分支共用）：
// 标记失败态 → 调试日志（payload 惰性构造，诊断关闭时不触碰 ProxyDebug）→ 失败文案 → 重试入口。
function mvFailPreferencesSave(statusText, logEvent, makeLogPayload) {
  mvSaveLastOk = false;
  mvSaveLastProxyOk = false;
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log(logEvent, makeLogPayload());
  mvSetProxyStatus(statusText, 'failed');
  mvShowProxyRetry();
}

// HTTP 非 2xx：reason 归一 → 调试日志 → 401 登录失效 / 映射文案 / 展开组合信息 / 篮子重置 → 重试入口。
function mvHandlePreferencesHttpFailure(res, snapshot, mySeq, failText) {
  mvSaveLastOk = false;
  mvSaveLastProxyOk = false;
  const reason = mvPrefsResponseReason(res.body);
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:requestResponse', { seq: mySeq, ok: false, status: res.status, reason: reason, links: ProxyDebug.snapshot(snapshot.representative_links || {}) });
  if (res.status === 401) {
    mvSetProxyStatus(RZLang.t('optimization.access.sessionExpired'), 'failed');
  } else {
    const mapped = prefSaveErrorMessage(reason);
    if (mapped) mvSetProxyStatus(RZLang.t(mapped), 'failed');
    else mvSetProxyStatus(failText, 'failed');
    if (reason === 'representative_not_in_holdings' &&
        typeof expandPortfolioInfoForError === 'function') {
      try { expandPortfolioInfoForError(); } catch (e) {}
    }
    // K1D：invalid_stock_basket 是完整偏好整体拒绝（Proxy 关系未写入）。保留本地关系，
    // 提供「重置篮子后重试保存」动作（只清空篮子成员、保留开关），不把该错误映射成泛化 Proxy 非法关系。
    if (reason === 'invalid_stock_basket') mvShowBasketResetRetry();
  }
  mvShowProxyRetry();
}

// 保存成功：内存同步（保存失败则保留草稿，不回退）→ 状态归一 → 2.5s 后按序清除 → 一次性成功回调。
function mvApplyPreferencesSaveSuccess(res, snapshot, mySeq, myReason, isProxy) {
  mvLastSavedPrefs = snapshot;
  mvDraftPrefs = normalizePrefs(snapshot);
  mvSaveLastOk = true;
  mvSaveLastProxyOk = true;
  mvSaveProxyDeferred = false;
  mvHideProxyRetry();
  mvHideBasketResetRetry();
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('prefs:requestSuccess', { seq: mySeq, ok: true, status: res.status, reason: myReason, links: ProxyDebug.snapshot(snapshot.representative_links || {}) });
  mvSetProxyStatus(isProxy ? RZLang.t('optimization.proxy.saved') : RZLang.t('optimization.preferences.saved'), 'saved');
  setTimeout(function () { if (mySeq === mvSaveSeq && !mvSaveInFlight) mvSetProxyStatus('', ''); }, 2500);
  if (typeof mvSaveSuccessCb === 'function') {
    const cb = mvSaveSuccessCb; mvSaveSuccessCb = null;
    try { cb(); } catch (e) {}
  }
}

// 重试保存：以当前最新完整快照重新入队（手动点击「重试保存」或持仓持久化后自动重试）
// onSuccess：保存成功后的回调（如登出等待流程中重试成功后继续退出）。
function mvRetrySave(onSuccess) {
  if (!ActorPolicy.can('preferences.write')) { if (typeof showMsg === 'function') showMsg(RZLang.t('optimization.proxy.signInToSave'), 'warn'); return; }
  mvSaveProxyAutoRetried = false; // 手动重试允许再次尝试
  mvHideBasketResetRetry();
  if (typeof onSuccess === 'function') mvSaveSuccessCb = onSuccess;
  mvEnqueueSave(mvSaveLatestReason === 'proxy' || mvSaveProxyDeferred ? 'proxy' : 'prefs');
}

// 持仓持久化成功后：若此前有因持仓未落库而暂缓的 Proxy 快照，自动重试一次（最多一次）
function mvMaybeAutoRetryProxy() {
  if (mvSaveProxyDeferred && !mvSaveProxyAutoRetried) {
    mvSaveProxyAutoRetried = true;
    mvEnqueueSave('proxy');
  }
}

// K1B：组合市值/优化成功后，把当前持仓标记为「已落库」，并自动重试一次暂缓的 Proxy 快照。
// 来源为当前输入表（即本次被持久化的持仓），不新增字段、不用于数学。
function mvMarkHoldingsPersisted() {
  try {
    const list = (typeof getInputData === 'function') ? getInputData() : [];
    mvSetSavedHoldings(list);
    mvMaybeAutoRetryProxy();
  } catch (e) {}
}

// Proxy 保存失败/需先保存持仓时显示的「重试保存」按钮（动态插入，避免改动 charts-frontier.js）
// onSuccess：重试保存成功后的一次性回调（登出等待失败时提供，成功后继续退出）。
function mvShowProxyRetry(onSuccess) {
  const status = document.getElementById('mvProxySaveStatus');
  if (!status) return;
  let btn = document.getElementById('mvSaveRetry');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mvSaveRetry';
    btn.className = 'mv-save-retry';
    btn.setAttribute('data-i18n', 'optimization.preferences.retrySave');
    btn.textContent = RZLang.t('optimization.preferences.retrySave');
    if (status.parentNode) status.parentNode.insertBefore(btn, status.nextSibling);
  }
  // 用 onclick 赋值（非 addEventListener），避免重复绑定累积多个回调。
  btn.onclick = function () {
    if (typeof onSuccess === 'function') mvRetrySave(onSuccess);
    else mvRetrySave();
  };
  btn.hidden = false;
}
function mvHideProxyRetry() {
  const btn = document.getElementById('mvSaveRetry');
  if (btn) btn.hidden = true;
}
// 登出等待失败时的「仍然退出」按钮：仅当用户主动点击才放弃 pending 保存。
function mvShowStillExit() {
  const status = document.getElementById('mvProxySaveStatus');
  if (!status) return;
  let btn = document.getElementById('mvStillExit');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mvStillExit';
    btn.className = 'mv-save-retry mv-still-exit';
    btn.setAttribute('data-i18n', 'optimization.preferences.stillExit');
    btn.textContent = RZLang.t('optimization.preferences.stillExit');
    btn.addEventListener('click', function () {
      mvHideStillExit();
      doLogoutCleanup();
    });
    if (status.parentNode) status.parentNode.insertBefore(btn, status.nextSibling);
  }
  btn.hidden = false;
}
function mvHideStillExit() {
  const btn = document.getElementById('mvStillExit');
  if (btn) btn.hidden = true;
}

// K1D：服务端拒绝 invalid_stock_basket 时的「重置篮子后重试保存」动作。
// 仅清空 mv_stock_basket 成员（保留用户开关状态），不删除 Proxy 关系、不修改 holdings、
// 不运行优化/估值、不消耗额度；随后以最新完整快照重试保存。
function mvResetBasketAndRetrySave() {
  try {
    if (typeof setMvBasket === 'function') setMvBasket([]);
    else if (typeof mvBasket !== 'undefined') mvBasket = [];
  } catch (e) {}
  mvHideBasketResetRetry();
  mvRetrySave();
}
function mvShowBasketResetRetry() {
  const status = document.getElementById('mvProxySaveStatus');
  if (!status) return;
  let btn = document.getElementById('mvBasketResetRetry');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'mvBasketResetRetry';
    btn.className = 'mv-save-retry mv-basket-reset-retry';
    btn.setAttribute('data-i18n', 'optimization.preferences.resetBasketRetry');
    btn.textContent = RZLang.t('optimization.preferences.resetBasketRetry');
    btn.addEventListener('click', function () { mvResetBasketAndRetrySave(); });
    if (status.parentNode) status.parentNode.insertBefore(btn, status.nextSibling);
  }
  btn.hidden = false;
}
function mvHideBasketResetRetry() {
  const btn = document.getElementById('mvBasketResetRetry');
  if (btn) btn.hidden = true;
}

// 是否存在挂起/在途的保存（登出等待与 beforeunload 提醒判定用）
function mvHasPendingSave() {
  return !!mvSaveInFlight || mvSaveAgain || !!mvSaveTimer || mvSaveProxyDeferred;
}
// 登出前等待保存完成（先把防抖计时器立即 flush 入队，再轮询直至完成或超时）
function mvWaitForSave(timeoutMs) {
  return new Promise(function (resolve) {
    const limit = timeoutMs || MV_SAVE_LOGOUT_TIMEOUT_MS;
    const start = Date.now();
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:waitStart', { hasPending: mvHasPendingSave(), inFlight: !!mvSaveInFlight, saveAgain: !!mvSaveAgain, hasTimer: !!mvSaveTimer, proxyDeferred: !!mvSaveProxyDeferred, lastProxyOk: !!mvSaveLastProxyOk });
    if (mvSaveTimer) { clearTimeout(mvSaveTimer); mvSaveTimer = null; mvEnqueueSave(mvSaveLatestReason || 'prefs'); }
    const check = function () {
      if (!mvHasPendingSave()) {
        if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:waitSuccess', { elapsedMs: Date.now() - start, lastProxyOk: !!mvSaveLastProxyOk });
        return resolve(true);
      }
      if (Date.now() - start > limit) {
        if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:waitFailure', { elapsedMs: Date.now() - start, lastProxyOk: !!mvSaveLastProxyOk });
        return resolve(false); // 超时按保存失败处理
      }
      setTimeout(check, 100);
    };
    setTimeout(check, 50);
  });
}
// 兼容旧调用方：doSavePreferences(seq) 委托给串行协调器（忽略旧 seq，改用 mvCanSave 守卫）
function doSavePreferences() {
  if (!mvCanSave()) return;
  mvEnqueueSave('prefs');
}


// K1B：仅在确有「进行中/排队中」的 Proxy 保存时，启用离开页面提醒（beforeunload）。
// 不在此发起新的异步 token 获取，不使用同步 XHR / sendBeacon 携带 Authorization。
function mvHasPendingProxySave() { return !!mvProxyPending; }
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('beforeunload', function (e) {
    if (typeof mvHasPendingProxySave === 'function' && mvHasPendingProxySave()) {
      e.preventDefault();
      e.returnValue = '';
      return '';
    }
  });
}
