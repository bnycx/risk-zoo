// ── 游客滚动一小时额度（每小时 3 次）前端状态 ──
// 仅本地显示用，非安全/权威限制；服务端 Durable Object 为最终权威。清除或篡改 localStorage
// 不影响服务端额度。服务端返回的 guest_quota.remaining 与 429 的 retry_after_seconds
// 一律优先于任何本地估算；本地绝不自行推算「已用几次」。
const GUEST_WINDOW_MS = 3600 * 1000;
const GUEST_LIMIT = 3;
const GUEST_NEXT_KEY = 'riskzoo_guest_next_allowed_at';
const GUEST_REMAINING_KEY = 'riskzoo_guest_remaining';

function guestNextAllowedAt() {
  try { return parseInt(localStorage.getItem(GUEST_NEXT_KEY) || '0', 10) || 0; }
  catch (e) { return 0; }
}
function setGuestNextAllowedAt(ts) {
  try { localStorage.setItem(GUEST_NEXT_KEY, String(ts)); } catch (e) {}
}
// 剩余次数；null = 未知（尚未从服务端取得 guest_quota，例如首次访问或旧版 Worker 未返回该字段）
function guestRemaining() {
  try {
    const v = localStorage.getItem(GUEST_REMAINING_KEY);
    if (v === null || v === '') return null;
    const n = parseInt(v, 10);
    return (isFinite(n) && n >= 0 && n <= GUEST_LIMIT) ? n : null;
  } catch (e) { return null; }
}
function setGuestRemaining(n) {
  try {
    if (n === null) localStorage.removeItem(GUEST_REMAINING_KEY);
    else localStorage.setItem(GUEST_REMAINING_KEY, String(n));
  } catch (e) {}
}
// 唯一的本地禁用条件：额度归零后启动的倒计时尚未结束
function guestBlocked() {
  return guestNextAllowedAt() > Date.now();
}
// 落地服务端权威额度元数据；返回是否成功应用（false = 服务端未提供，本地状态保持不变）
function applyGuestQuota(meta) {
  if (!meta || typeof meta !== 'object') return false;
  const r = meta.remaining;
  if (typeof r !== 'number' || !isFinite(r) || r < 0) return false;
  const remaining = Math.min(GUEST_LIMIT, Math.floor(r));
  setGuestRemaining(remaining);
  const winMs = (typeof meta.window_seconds === 'number' && isFinite(meta.window_seconds)
    && meta.window_seconds > 0) ? meta.window_seconds * 1000 : GUEST_WINDOW_MS;
  // remaining > 0 一律解除本地阻断：第 1、2 次成功后绝不锁按钮
  setGuestNextAllowedAt(remaining === 0 ? Date.now() + winMs : 0);
  updateGuestCalcButton();
  return true;
}
// 收到 429：以服务端 retry_after_seconds 为准启动倒计时
function applyGuestLimitReached(retryAfterSeconds) {
  setGuestRemaining(0);
  const secs = (typeof retryAfterSeconds === 'number' && isFinite(retryAfterSeconds)
    && retryAfterSeconds > 0) ? Math.ceil(retryAfterSeconds) : GUEST_WINDOW_MS / 1000;
  setGuestNextAllowedAt(Date.now() + secs * 1000);
  updateGuestCalcButton();
}
function guestWaitHint() {
  if (guestBlocked()) {
    const mins = Math.max(1, Math.ceil((guestNextAllowedAt() - Date.now()) / 60000));
    return RZLang.t('optimization.quota.freePrefix') + GUEST_LIMIT + RZLang.t('optimization.quota.freeMiddle') + RZLang.t('optimization.quota.exhaustedWaitPrefix') + mins + RZLang.t('optimization.quota.minutes') + RZLang.t('optimization.quota.minutesSuffix') + RZLang.t('optimization.quota.signInBenefits');
  }
  const r = guestRemaining();
  if (r === null) return RZLang.t('optimization.quota.freePrefix') + GUEST_LIMIT + RZLang.t('optimization.quota.freeMiddle') + (RZLang.currentLang() === 'zh' ? '；' : '.') + RZLang.t('optimization.quota.signInBenefits');
  return RZLang.t('optimization.quota.freePrefix') + GUEST_LIMIT + RZLang.t('optimization.quota.freeMiddle') + RZLang.t('optimization.quota.remainingPrefix') + r + RZLang.t('optimization.quota.remainingSuffix') + RZLang.t('optimization.quota.signInBenefits');
}
// 按钮状态与倒计时：仅「游客 + 额度归零 + 倒计时未结束」禁用计算按钮；
// 登录用户永不受此影响；倒计时结束自动恢复可点击并把剩余次数重置为未知。
let _guestCountdownTimer = null;

function updateGuestCalcButton() {
  const btn = document.querySelector('.btn-calc');
  if (!btn) return;
  // 任一计算进行中时，按钮由对应流程控制，不在此改动（含纯估值进行中）
  if (_calcInFlight || _valueInFlight) return;
  const isGuest = !currentUser;
  if (isGuest && guestBlocked()) {
    const left = Math.max(0, guestNextAllowedAt() - Date.now());
    const mm = Math.floor(left / 60000);
    const ss = Math.floor((left % 60000) / 1000);
    btn.disabled = true;
    btn.style.opacity = '0.6';
    btn.textContent = RZLang.t('optimization.quota.exhaustedButtonPrefix') + mm + ':' + String(ss).padStart(2, '0');
    if (!_guestCountdownTimer) _guestCountdownTimer = setInterval(updateGuestCalcButton, 1000);
    return;
  }
  if (_guestCountdownTimer) { clearInterval(_guestCountdownTimer); _guestCountdownTimer = null; }
  if (isGuest && guestNextAllowedAt() > 0) {
    // 倒计时结束：解除阻断，剩余次数回到未知（下次成功计算由服务端回填权威值）
    setGuestNextAllowedAt(0);
    setGuestRemaining(null);
  }
  btn.disabled = false;
  btn.style.opacity = '1';
  btn.textContent = RZLang.t('optimization.start');
}


// ── 组合市值计算独立小时额度（游客 3 / 登录 10）前端状态 ──
// 与优化额度（guest_quota）完全独立：独立 localStorage 键、独立倒计时、独立文案，
// 绝不读取或覆盖优化额度的本地状态；服务端 Durable Object 为最终权威。
const VALUE_GUEST_LIMIT = 3;
const VALUE_USER_LIMIT = 10;
const VALUE_WINDOW_MS = 3600 * 1000;
const VALUE_NEXT_KEY = 'riskzoo_value_next_allowed_at';
const VALUE_REMAINING_KEY = 'riskzoo_value_remaining';

// 读取本地倒计时终点。本地值只是服务端额度状态的 UI 镜像，因此只接受「一个正式
// 60 分钟窗口内」的可信区间：非数字、非有限、非正数，或明显超出服务端可能给出的
// 最大窗口（损坏 / 篡改 / 极端值）一律按「未阻断」返回 0 —— 绝不因此永久锁死按钮。
// 服务端 Durable Object 仍是额度唯一权威，本地放宽只会多发出一次真实请求。
function valueNextAllowedAt() {
  let n;
  try { n = parseInt(localStorage.getItem(VALUE_NEXT_KEY) || '0', 10); }
  catch (e) { return 0; }
  if (!isFinite(n) || n <= 0) return 0;
  return (n > Date.now() + VALUE_WINDOW_MS) ? 0 : n;
}
function setValueNextAllowedAt(ts) {
  try { localStorage.setItem(VALUE_NEXT_KEY, String(ts)); } catch (e) {}
}
function valueRemaining() {
  try {
    const v = localStorage.getItem(VALUE_REMAINING_KEY);
    if (v === null || v === '') return null;
    const n = parseInt(v, 10);
    const lim = currentUser ? VALUE_USER_LIMIT : VALUE_GUEST_LIMIT;
    return (isFinite(n) && n >= 0 && n <= lim) ? n : null;
  } catch (e) { return null; }
}
function setValueRemaining(n) {
  try {
    if (n === null) localStorage.removeItem(VALUE_REMAINING_KEY);
    else localStorage.setItem(VALUE_REMAINING_KEY, String(n));
  } catch (e) {}
}
function valueBlocked() {
  return valueNextAllowedAt() > Date.now();
}
// 落地服务端权威额度元数据（value_quota）；返回是否成功应用（false = 服务端未提供，本地保持不变）
function applyValueQuota(meta) {
  if (!meta || typeof meta !== 'object') return false;
  const r = meta.remaining;
  if (typeof r !== 'number' || !isFinite(r) || r < 0) return false;
  setValueRemaining(Math.min(VALUE_USER_LIMIT, Math.floor(r)));
  const resetAt = (typeof meta.reset_at === 'number' && isFinite(meta.reset_at)) ? meta.reset_at : null;
  // remaining>0 一律解除本地阻断；remaining=0 时用服务端 reset_at 启动倒计时
  if (r === 0 && resetAt) setValueNextAllowedAt(resetAt);
  else setValueNextAllowedAt(0);
  updateValueQuotaButton();
  return true;
}
// 收到 429：以服务端 retry_after_seconds / reset_at 为准启动倒计时
function applyValueLimitReached(retryAfterSeconds, resetAt) {
  setValueRemaining(0);
  const secs = (typeof retryAfterSeconds === 'number' && isFinite(retryAfterSeconds)
    && retryAfterSeconds > 0) ? Math.ceil(retryAfterSeconds) : VALUE_WINDOW_MS / 1000;
  const ts = (typeof resetAt === 'number' && isFinite(resetAt)) ? resetAt : Date.now() + secs * 1000;
  setValueNextAllowedAt(ts);
  updateValueQuotaButton();
}
function valueWaitHint() {
  const limit = currentUser ? VALUE_USER_LIMIT : VALUE_GUEST_LIMIT;
  if (valueBlocked()) {
    const left = Math.max(1, Math.ceil((valueNextAllowedAt() - Date.now()) / 1000));
    const mm = Math.floor(left / 60);
    const ss = left % 60;
    return RZLang.t('portfolio.valueQuota.waitPrefix') + mm + RZLang.t('portfolio.valueQuota.minutes') + ss + RZLang.t('portfolio.valueQuota.secondsSuffix');
  }
  const r = valueRemaining();
  if (r === null) return RZLang.t('portfolio.valueQuota.remainingPrefix') + limit + RZLang.t('portfolio.valueQuota.remainingMiddle') + (RZLang.currentLang() === 'zh' ? '。' : '.');
  return RZLang.t('portfolio.valueQuota.remainingPrefix') + r + RZLang.t('portfolio.valueQuota.remainingMiddle') + RZLang.t('portfolio.valueQuota.totalPrefix') + limit + RZLang.t('portfolio.valueQuota.remainingSuffix');
}
let _valueQuotaTimer = null;
// 组合市值按钮状态与倒计时：任何用户（游客/登录）额度归零且倒计时未结束时禁用该按钮；
// 倒计时结束自动恢复并把剩余次数重置为未知。
function updateValueQuotaButton() {
  const btn = document.querySelector('.btn-calc-value');
  if (!btn) return;
  // 任一计算进行中时，按钮由对应流程控制，不在此改动
  if (_calcInFlight || _valueInFlight) return;
  if (valueBlocked()) {
    const left = Math.max(0, valueNextAllowedAt() - Date.now());
    const mm = Math.floor(left / 60000);
    const ss = Math.floor((left % 60000) / 1000);
    btn.disabled = true;
    btn.style.opacity = '0.6';
    btn.textContent = RZLang.t('portfolio.valueQuota.exhaustedButtonPrefix') + mm + ':' + String(ss).padStart(2, '0');
    const hint = document.getElementById('valueQuotaHint');
    if (hint) hint.textContent = valueWaitHint();
    if (!_valueQuotaTimer) _valueQuotaTimer = setInterval(updateValueQuotaButton, 1000);
    return;
  }
  if (_valueQuotaTimer) { clearInterval(_valueQuotaTimer); _valueQuotaTimer = null; }
  if (valueNextAllowedAt() > 0) {
    setValueNextAllowedAt(0);
    setValueRemaining(null);
  }
  btn.disabled = false;
  btn.style.opacity = '1';
  btn.textContent = RZLang.t('portfolio.valuation.calculate');
  const hint = document.getElementById('valueQuotaHint');
  if (hint) hint.textContent = valueWaitHint();
}

// 身份边界（登录 / 登出 / 账号切换）清除组合市值额度的本地 UI 镜像。
// 背景：两个 key 是全局的，而服务端额度按「游客 HMAC(IP)」与「已验证 uid」分别计数，
// 故横跨身份的倒计时必然是他人额度的误显。清理后本地回到「未知」，下一次真实请求
// 由服务端 200 的 value_quota 或 429 重新回填 —— 绝不预先查询、绝不估算。
// 约束：幂等、同步、无网络、不读 Firebase token、不读/写 UID 或邮箱、不建
// 通用 quota store / entitlement 框架、不接受角色配置。
// 只清组合市值（value）额度；游客优化额度（riskzoo_guest_*）语义不变，绝不触碰。
function resetValueQuotaUiState() {
  try { localStorage.removeItem(VALUE_NEXT_KEY); } catch (e) {}
  try { localStorage.removeItem(VALUE_REMAINING_KEY); } catch (e) {}
  if (_valueQuotaTimer) { clearInterval(_valueQuotaTimer); _valueQuotaTimer = null; }
  updateValueQuotaButton();
}

// ── 游客额度提示（页面级居中 modal）──
// 只负责「把额度文案居中展示」这一件事：不改变游客 3 次额度、倒计时、429 或登录逻辑，
// 也不新建第二套认证流程。文案一律用 textContent 写入，绝不经 innerHTML。
let _guestQuotaReturnFocus = null;

function isGuestQuotaModalOpen() {
  const m = document.getElementById('guestQuotaModal');
  return !!m && m.style.display === 'flex';
}

function showGuestQuotaModal(message, triggerEl) {
  const m = document.getElementById('guestQuotaModal');
  if (!m) { showMsg(message, 'info'); return; }   // DOM 缺失时降级为 toast，不影响计算流程
  const t = document.getElementById('guestQuotaText');
  if (t) t.textContent = message == null ? '' : String(message);
  // 关闭后把焦点还给触发计算的按钮
  _guestQuotaReturnFocus = triggerEl || document.querySelector('.btn-calc') || null;
  m.style.display = 'flex';
  const box = document.getElementById('guestQuotaBox');
  if (box && typeof box.focus === 'function') box.focus();
}

function closeGuestQuotaModal() {
  const m = document.getElementById('guestQuotaModal');
  if (!m) return;
  m.style.display = 'none';
  const back = _guestQuotaReturnFocus;
  _guestQuotaReturnFocus = null;
  if (back && typeof back.focus === 'function') back.focus();
}
