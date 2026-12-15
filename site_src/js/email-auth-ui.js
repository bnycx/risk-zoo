// public/js/email-auth-ui.js
//
// L5 邮箱账户流程（注册 / 验证邮件 / 重发 / 忘记密码 / 未验证门控）。
// 从 public/index.html 主内联脚本原样迁移（B11-2A）；经典脚本，于主体脚本之前加载。
// 块起止标记保留，供 frontend-l5-email-auth / frontend_golden_interaction 按标记抽取真实源码。

// 9b. L5 邮箱账户流程（注册 / 验证邮件 / 重发 / 忘记密码 / 未验证门控）
//     纯前端；Worker 侧 email_verified 强制在后续阶段落地。
//     设计要点：未验证邮箱保持登录但禁止加载远端持仓/偏好/NAV/旧结果；
//     Google 与已验证邮箱走既有恢复流程；错误统一映射为中文文案，绝不回显原始 message。
// ═════════════════════════

// 登录弹窗当前模式：'login' | 'register' | 'forgot'
let _authMode = 'login';
let _authBusy = false;            // 并发锁：防止注册/重发/重置重复提交
let _resendCooldownActive = false;
let _resendCooldownTimer = null;

function getAuthMode() { return _authMode; }

// L5-B1 最小翻译 helper：RZLang 可用时返回当前语言文案，否则回退既有中文原文。
// 不复制字典、不保存语言状态；与 auth-ui.js 的 langText 不同名（分属不同职责文件）。
function l5Text(key, fallbackChinese) {
  if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
    return RZLang.t(key);
  }
  return fallbackChinese;
}

// WorkBuddy 境内入口只提供邮箱认证；Google 入口在 UI 初始化闸门整体移除可触发性。
function isWorkBuddyAuthHost() {
  return typeof location !== 'undefined' && location.hostname === 'risk-zoo.app.workbuddy.host';
}

function applyWorkBuddyGoogleLoginGate(googleDivider, socialRow) {
  if (!isWorkBuddyAuthHost()) return;
  if (googleDivider) {
    googleDivider.style.display = 'none';
    googleDivider.setAttribute('hidden', '');
  }
  if (socialRow) {
    socialRow.style.display = 'none';
    socialRow.setAttribute('hidden', '');
    const googleBtn = socialRow.querySelector('#googleLoginBtn');
    if (googleBtn) {
      googleBtn.disabled = true;
      googleBtn.tabIndex = -1;
    }
  }
}

// 安全错误映射：屏蔽 Firebase 原始 message，按 code 返回当前语言安全文案；未知 code 一律通用文案。
function mapFirebaseAuthError(err) {
  const code = (err && err.code) || '';
  switch (code) {
    case 'auth/email-already-in-use':   return l5Text('auth.error.emailInUse', '该邮箱已被注册，请直接登录');
    case 'auth/invalid-email':          return l5Text('auth.error.invalidEmail', '邮箱格式不正确');
    case 'auth/weak-password':          return l5Text('auth.error.weakPassword', '密码至少 6 位');
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':     return l5Text('auth.error.invalidCredential', '邮箱或密码错误');
    case 'auth/too-many-requests':      return l5Text('auth.error.tooManyRequests', '操作过于频繁，请稍后重试');
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':return l5Text('auth.error.popupClosed', '已取消登录');
    case 'auth/popup-blocked':          return l5Text('auth.error.popupBlocked', '登录弹窗被拦截，请允许弹窗后重试');
    case 'auth/network-request-failed': return l5Text('auth.error.network', '网络异常，请检查连接');
    case 'auth/operation-not-allowed':  return l5Text('auth.error.operationNotAllowed', '当前登录方式未启用，请联系管理员');
    case 'auth/no-current-user':        return l5Text('auth.error.sessionExpired', '会话已失效，请重新登录');
    default:                           return l5Text('auth.error.generic', '操作失败，请稍后重试');
  }
}

// 验证/重置邮件的 ActionCodeSettings：回跳到应用首页（continueUrl 需在 Firebase 控制台
// Authorized Domains 内）。handleCodeInApp=false 走 Firebase 托管 action handler。
function buildActionCodeSettings() {
  const origin = (window && window.location && window.location.origin) || '';
  return { url: origin + '/?verified=1', handleCodeInApp: false };
}

// 已验证判定：Google 与已验证邮箱均 true；未验证邮箱 / 匿名 / null 均 false。
function isVerifiedUser(u) { return !!(u && u.emailVerified); }

// ── 登录弹窗模式切换（四种明确状态：login / register / forgot / verify）──
// 登录模态框的全部 DOM 元素引用（按 setAuthMode 使用顺序收集；缺失元素由调用方判空）。
// 与 setAuthMode 分开只为一件完整职责：元素解析是纯查表，混在模式切换里会把
// 「找元素」与「按模式落地 UI 状态」压在同一层。本函数无状态、无缓存、无副作用。
function _authModeElements() {
  const el = (id) => document.getElementById(id);
  const titleEl = el('loginModalTitle');
  const passwordGroup = el('passwordGroup');
  const passwordLabel = el('passwordLabel');
  const confirmGroup = el('confirmGroup');
  const registerHint = el('registerHint');
  const forgotHint = el('forgotHint');
  const forgotLink = el('forgotLink');
  const primaryBtn = el('primaryAuthBtn');
  const googleDivider = el('googleDivider');
  const socialRow = el('socialRow');
  const authSwitch = el('authSwitch');
  const confirmEl = el('confirmPassword');
  const loginMsg = el('loginMessage');
  return {
    titleEl, passwordGroup, passwordLabel, confirmGroup, registerHint,
    forgotHint, forgotLink, primaryBtn, googleDivider, socialRow, authSwitch,
    confirmEl, loginMsg,
  };
}

function setAuthMode(mode) {
  _authMode = mode;
  const { titleEl, passwordGroup, passwordLabel, confirmGroup, registerHint,
    forgotHint, forgotLink, primaryBtn, googleDivider, socialRow, authSwitch,
    confirmEl, loginMsg } = _authModeElements();

  // 显示文案收口：写入当前模式的 data-i18n key 并立即按当前语言落地文案。
  // 只改文字；display / disabled / onclick / _authMode 控制流一律不变。
  function modeText(el, key, zh) {
    if (!el) return;
    el.setAttribute('data-i18n', key);
    el.textContent = l5Text(key, zh);
  }
  function switchHtml(target, key, zh) {
    if (!authSwitch) return;
    authSwitch.innerHTML = '<a href="#" onclick="setAuthMode(\'' + target + '\'); return false;">'
      + '<span data-i18n="' + key + '">' + l5Text(key, zh) + '</span></a>';
  }

  // 每次切换：清除上一状态的错误/成功提示与不再需要的确认密码
  if (loginMsg) { loginMsg.textContent = ''; loginMsg.className = 'login-msg'; }
  if (confirmEl) confirmEl.value = '';

  if (mode === 'login') {
    modeText(titleEl, 'auth.modal.login.title', '登录 Risk Zoo');
    if (passwordGroup) passwordGroup.style.display = '';
    modeText(passwordLabel, 'auth.modal.password.label', '密码');
    if (confirmGroup) confirmGroup.style.display = 'none';
    if (registerHint) registerHint.style.display = 'none';
    if (forgotHint) forgotHint.style.display = 'none';
    if (forgotLink) forgotLink.style.display = '';
    modeText(primaryBtn, 'auth.modal.login.submit', '登录 Risk Zoo');
    if (googleDivider) googleDivider.style.display = '';
    if (socialRow) socialRow.style.display = '';
    switchHtml('register', 'auth.modal.switch.toRegister', '还没有账号？创建账号');
  } else if (mode === 'register') {
    modeText(titleEl, 'auth.modal.register.title', '创建 Risk Zoo 账号');
    if (passwordGroup) passwordGroup.style.display = '';
    modeText(passwordLabel, 'auth.modal.password.new', '设置密码');
    if (confirmGroup) confirmGroup.style.display = '';
    if (registerHint) registerHint.style.display = '';
    if (forgotHint) forgotHint.style.display = 'none';
    if (forgotLink) forgotLink.style.display = 'none';
    modeText(primaryBtn, 'auth.modal.register.submit', '创建账号并发送验证邮件');
    if (googleDivider) googleDivider.style.display = 'none';
    if (socialRow) socialRow.style.display = 'none';
    switchHtml('login', 'auth.modal.switch.toLogin', '已有账号？返回登录');
  } else if (mode === 'forgot') {
    modeText(titleEl, 'auth.modal.forgot.title', '重置密码');
    if (passwordGroup) passwordGroup.style.display = 'none';
    if (confirmGroup) confirmGroup.style.display = 'none';
    if (registerHint) registerHint.style.display = 'none';
    if (forgotHint) forgotHint.style.display = '';
    if (forgotLink) forgotLink.style.display = 'none';
    modeText(primaryBtn, 'auth.modal.forgot.submit', '发送重置邮件');
    if (googleDivider) googleDivider.style.display = 'none';
    if (socialRow) socialRow.style.display = 'none';
    switchHtml('login', 'auth.modal.switch.backToLogin', '返回登录');
  }

  // WorkBuddy 的 Google 门禁在末尾统一收口，保证最终态；其他入口保持原态。
  applyWorkBuddyGoogleLoginGate(googleDivider, socialRow);
}

function toggleAuthMode() {
  setAuthMode(_authMode === 'register' ? 'login' : (_authMode === 'forgot' ? 'login' : 'register'));
}

// 弹窗内统一入口：按当前模式分发
function handlePrimaryAuth() {
  if (_authBusy) return;
  if (_authMode === 'register') return handleRegister();
  else if (_authMode === 'forgot') return handleForgotPassword();
  else return handleLogin();
}

// 加载锁：执行期间禁用登录/验证弹窗全部按钮，避免重复提交
function setModalButtonsDisabled(modalId, disabled, excludeIds) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  const btns = modal.querySelectorAll('button');
  for (let i = 0; i < btns.length; i++) {
    const b = btns[i];
    if (excludeIds && excludeIds.indexOf(b.id) !== -1) continue;
    b.disabled = disabled;
  }
}
async function runAuthAction(fn) {
  if (_authBusy) return;
  _authBusy = true;
  setModalButtonsDisabled('loginModal', true);
  setModalButtonsDisabled('verifyEmailModal', true);
  try { await fn(); }
  catch (e) { /* 各 handler 自行展示错误 */ }
  finally {
    _authBusy = false;
    const exclude = _resendCooldownActive ? ['resendVerifyBtn'] : [];
    setModalButtonsDisabled('loginModal', false);
    setModalButtonsDisabled('verifyEmailModal', false, exclude);
  }
}

function showLoginMsg(text, type) {
  const m = document.getElementById('loginMessage');
  if (!m) return;
  m.textContent = text;
  m.className = 'login-msg' + (type ? ' ' + type : '');
}
function showVerifyMsg(text, type) {
  const m = document.getElementById('verifyMessage');
  if (!m) return;
  m.textContent = text;
  m.className = 'login-msg' + (type ? ' ' + type : '');
}

// ── 注册 ──
async function handleRegister() {
  if (_authBusy) return;
  const emailEl = document.getElementById('email');
  const pwdEl = document.getElementById('password');
  const confirmEl = document.getElementById('confirmPassword');
  const email = emailEl ? emailEl.value.trim() : '';
  const pwd = pwdEl ? pwdEl.value : '';
  const confirm = confirmEl ? confirmEl.value : '';
  if (!email || !pwd) { showLoginMsg(l5Text('auth.register.emailPasswordRequired', '请填写邮箱和密码'), 'error'); return; }
  if (pwd.length < 6) { showLoginMsg(l5Text('auth.error.weakPassword', '密码至少 6 位'), 'error'); return; }
  if (pwd !== confirm) { showLoginMsg(l5Text('auth.register.passwordMismatch', '两次输入的密码不一致'), 'error'); return; }
  await runAuthAction(async function () {
    try {
      const cred = await firebase.auth().createUserWithEmailAndPassword(email, pwd);
      const u = cred.user;
      if (u && u.email) currentUser = { email: u.email, emailVerified: false };
      // WorkBuddy 境内入口不强制验证：不发验证邮件、不弹待验证框，直接进入应用。
      // 会话落地由 onAuthStateChanged → onUserAuthenticated 的 WB 分支负责恢复数据。
      if (isWorkBuddyAuthHost()) {
        closeLoginModal();
        return;
      }
      // 调用并 await 验证邮件发送；仅按真实结果判定，绝不假报成功
      let sendOk = false, sendErr = null;
      try {
        await u.sendEmailVerification(buildActionCodeSettings());
        sendOk = true;
      } catch (e) { sendOk = false; sendErr = e; }
      // 无论发信成功或失败，均进入待验证页；失败不删账号、不重复注册、不重复发送
      closeLoginModal();
      showVerifyEmailModal();
      if (sendOk) {
        showVerifyMsg(l5Text('auth.register.emailSent', '验证邮件已发送，请检查收件箱；若未收到，请查看垃圾邮件或推广邮件。'), 'success');
      } else {
        const reason = sendErr ? mapFirebaseAuthError(sendErr) : '';
        const GENERIC = l5Text('auth.error.generic', '操作失败，请稍后重试');
        const tail = (reason && reason !== GENERIC) ? ' ' + reason : '';
        showVerifyMsg(l5Text('auth.register.verifyEmailFailed', 'Risk Zoo 账号已创建，但验证邮件发送失败。你可以在待验证页面重新发送。') + tail, 'error');
      }
    } catch (err) {
      showLoginMsg(mapFirebaseAuthError(err), 'error');
    }
  });
}

// ── 忘记密码（盲返：无论账号是否存在都显示同一文案，防账号枚举）──
async function handleForgotPassword() {
  if (_authBusy) return;
  const emailEl = document.getElementById('email');
  const email = emailEl ? emailEl.value : '';
  if (!email) { showLoginMsg(l5Text('auth.reset.emailRequired', '请输入邮箱'), 'error'); return; }
  await runAuthAction(async function () {
    try {
      await firebase.auth().sendPasswordResetEmail(email, buildActionCodeSettings());
      // 真实成功后切换为独立确认状态（盲返：无论邮箱是否注册都进入，不泄露存在性）
      closeLoginModal();
      showResetSentModal();
    } catch (err) {
      const code = (err && err.code) || '';
      if (code === 'auth/user-not-found') {
        // 盲返成功，不泄露账号是否存在；同样进入确认状态
        closeLoginModal();
        showResetSentModal();
        return;
      }
      if (code === 'auth/invalid-email') { showLoginMsg(l5Text('auth.error.invalidEmail', '邮箱格式不正确'), 'error'); return; }
      // 发送失败：停留在忘记密码页，显示安全映射后的错误；不进入确认状态
      showLoginMsg(mapFirebaseAuthError(err), 'error');
    }
  });
}

// ── 重新发送验证邮件（60s 冷却）──
function startResendCooldown(secs) {
  const btn = document.getElementById('resendVerifyBtn');
  let remaining = secs;
  _resendCooldownActive = true;
  if (btn) { btn.disabled = true; btn.textContent = l5Text('auth.verify.resend', '重新发送验证邮件') + ' (' + remaining + ')'; }
  if (_resendCooldownTimer) clearInterval(_resendCooldownTimer);
  _resendCooldownTimer = setInterval(function () {
    remaining--;
    if (remaining <= 0) {
      clearInterval(_resendCooldownTimer);
      _resendCooldownTimer = null;
      _resendCooldownActive = false;
      if (btn) { btn.disabled = false; btn.textContent = l5Text('auth.verify.resend', '重新发送验证邮件'); }
    } else if (btn) {
      btn.textContent = l5Text('auth.verify.resend', '重新发送验证邮件') + ' (' + remaining + ')';
    }
  }, 1000);
}

async function handleResendVerification() {
  if (_authBusy || _resendCooldownActive) return;
  const user = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  await runAuthAction(async function () {
    if (!user) { showVerifyMsg(l5Text('auth.error.sessionExpired', '会话已失效，请重新登录'), 'error'); return; }
    try {
      await user.sendEmailVerification(buildActionCodeSettings());
      showVerifyMsg(l5Text('auth.verify.resendSuccess', '验证邮件已重新发送，请检查收件箱。'), 'success');
      startResendCooldown(60);
    } catch (err) {
      showVerifyMsg(mapFirebaseAuthError(err), 'error');
    }
  });
}

// ── 「我已完成验证」：刷新 Firebase 用户状态后判验证 ──
async function handleRefreshVerification() {
  if (_authBusy) return;
  const user = (window.firebase && firebase.auth) ? firebase.auth().currentUser : null;
  if (!user) { showVerifyMsg(l5Text('auth.error.sessionExpired', '会话已失效，请重新登录'), 'error'); return; }
  await runAuthAction(async function () {
    try {
      await user.reload();
      await user.getIdToken(true);
      if (user.emailVerified) {
        currentUser = { email: user.email, emailVerified: true };
        localStorage.setItem('currentUser', JSON.stringify(currentUser));
        closeVerifyEmailModal();
        checkUserStatus();
        loadUserPortfolio();
        showMsg(l5Text('auth.verify.verified', '邮箱已验证，欢迎使用！'), 'success');
      } else {
        showVerifyMsg(l5Text('auth.verify.notDetected', '仍未检测到验证，请先点击邮件中的链接完成验证'), 'error');
      }
    } catch (err) {
      showVerifyMsg(mapFirebaseAuthError(err), 'error');
    }
  });
}

// ── 待验证弹窗 ──
function showVerifyEmailModal() {
  const modal = document.getElementById('verifyEmailModal');
  const addr = document.getElementById('verifyEmailAddr');
  if (addr && currentUser && currentUser.email) addr.textContent = currentUser.email;
  if (modal) modal.style.display = 'flex';
}
function closeVerifyEmailModal() {
  const modal = document.getElementById('verifyEmailModal');
  if (modal) modal.style.display = 'none';
  const m = document.getElementById('verifyMessage');
  if (m) { m.textContent = ''; m.className = 'login-msg'; }
}

// ── 重置邮件已发送确认框（L5.8：发送成功后的独立确认状态）──
function showResetSentModal() {
  const login = document.getElementById('loginModal');
  if (login) login.style.display = 'none';
  const modal = document.getElementById('resetSentModal');
  if (modal) modal.style.display = 'flex';
  // WorkBuddy 境内入口的重置链接由 Google 服务提供，境内网络可能无法打开，给出提示。
  const hint = document.getElementById('resetSentNetworkHint');
  if (hint) hint.hidden = !isWorkBuddyAuthHost();
}
function closeResetSentModal() {
  const modal = document.getElementById('resetSentModal');
  if (modal) modal.style.display = 'none';
}

// ===== L5 邮箱账户流程结束 =====
