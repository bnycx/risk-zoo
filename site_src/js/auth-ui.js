// public/js/auth-ui.js
//
// 用户系统 · 会话状态 / 登录 / Google 登录 / 登出 / Login Modal 入口。
// 从 public/index.html 主内联脚本原样迁移（B11-2A）；经典脚本，于主体脚本之前加载。
// 仅依赖全局（currentUser 本文件声明；showMsg / 代理关系辅助 / quota-ui 等由其它经典脚本提供）。


let currentUser = null;

// 最小翻译 helper：RZLang 存在且 t 可调时走统一字典；否则回退既有中文原文。
// 不复制 EN/ZH 字典、不自行维护语言状态。
function langText(key, fallbackChinese) {
  if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
    return RZLang.t(key);
  }
  return fallbackChinese;
}

// 单字符账户头像：取邮箱 local-part（@ 前）的第一个 Unicode 码点，转大写。
// 不解析姓名、不按 . _ - 拆分、不过滤数字、不持久化、不读取 displayName。
function accountInitialsFromEmail(email) {
  const local = String(email || "").trim().split("@")[0];
  const initial = Array.from(local).slice(0, 1).join("").toLocaleUpperCase();
  return initial || "👤";
}

// 窄函数：只处理 Header 两个节点（#userStatus / #loginBtn）的文案渲染。
// 按 currentUser 状态显示；不调用任何 Portfolio / 估值 / 优化 / Draft / NAV 行为。
function renderAccountText() {
  const statusEl = document.getElementById('userStatus');
  const btnEl = document.getElementById('loginBtn');
  if (!statusEl || !btnEl) return;
  if (currentUser) {
    // WorkBuddy 境内入口不强制邮箱验证：未验证用户也展示为已登录。
    const wbHost = typeof location !== 'undefined' && location.hostname === 'risk-zoo.app.workbuddy.host';
    if (currentUser.emailVerified === false && !wbHost) {
      // 未验证邮箱：保持登录态但明确标记「待验证」，不展示为已登录
      statusEl.textContent = '👤 ' + langText('auth.unverified', '待验证');
      statusEl.className = 'user-badge unverified';
    } else {
      // 已验证：导航栏只显示单字符圆形头像；完整邮箱收进原生 details，点击 summary 展开。
      // 使用安全 DOM API（createElement / textContent / appendChild / replaceChildren），
      // 不拼接 innerHTML、不引入自定义菜单 / popover / 全局监听 / aria 管理。
      const details = document.createElement('details');
      details.className = 'account-details';
      const summary = document.createElement('summary');
      summary.className = 'account-avatar';
      summary.textContent = accountInitialsFromEmail(currentUser.email);
      const emailDiv = document.createElement('div');
      emailDiv.className = 'account-email';
      emailDiv.textContent = currentUser.email;
      // 仅对动态节点设置完成本任务所必需的最小局部样式（不修改任何 CSS 文件 / 阈值）：
      // 长邮箱换行且不撑宽窄屏，避免产生页面级横向滚动。
      emailDiv.style.overflowWrap = 'anywhere';
      emailDiv.style.maxWidth = 'min(280px, calc(100vw - 32px))';
      details.appendChild(summary);
      details.appendChild(emailDiv);
      statusEl.replaceChildren(details);
      statusEl.className = 'user-badge logged-in';
    }
    btnEl.textContent = langText('auth.logout', '退出');
    btnEl.onclick = handleLogout;
  } else {
    statusEl.textContent = '👤 ' + langText('auth.guest', '游客');
    statusEl.className = 'user-badge';
    btnEl.textContent = langText('auth.login', '登录');
    btnEl.onclick = showLoginModal;
  }
}

function checkUserStatus() {
  const saved = localStorage.getItem('currentUser');
  if (saved) {
    currentUser = JSON.parse(saved);
  } else {
    currentUser = null;
    // 游客态：立即清空前端代理草稿，避免登录前 / 上一账号留下的映射被复用
    if (typeof mvRepresentativeLinks !== 'undefined') mvRepresentativeLinks = {};
    if (typeof mvRepConfirmedSession !== 'undefined') mvRepConfirmedSession = false;
  }
  // Header 两个节点文案收口到 renderAccountText（双语）。
  renderAccountText();
  // 登录用户永不显示游客额度限制；登出后恢复游客额度状态（若仍在倒计时内）
  if (typeof updateGuestCalcButton === 'function') updateGuestCalcButton();
  // 组合市值额度 UI 镜像：按当前身份重绘按钮与提示。同一身份刷新时恢复仍有效的
  // 服务端倒计时（无需先点击按钮才看到）；身份已由 onAuthStateChanged 边界清理时
  // 此处只是幂等重绘，恢复按钮正式可用态与空提示。无网络、不改服务端额度。
  if (typeof updateValueQuotaButton === 'function') updateValueQuotaButton();
  // 同步「代理」列与每行代理下拉的可见性（登录显示 / 游客隐藏）
  if (typeof applyRepColumnVisibility === 'function') applyRepColumnVisibility();
  // 阶段 I（补充）：认证状态确定后按默认设置篮子开关（游客 OFF / 登录用户 ON）；
  // 已手动操作过开关时不被覆盖（IV.2–IV.4）。
  if (typeof applyMvBasketDefaultByAuth === 'function') applyMvBasketDefaultByAuth();
}

function doLogoutCleanup() {
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:cleanupStart', { links: ProxyDebug.snapshot(mvRepresentativeLinks), currentUser: !!currentUser });
  if (firebase.auth().currentUser) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:signOutStart', { uidHash: ProxyDebug.uidHash(firebase.auth().currentUser.uid) });
    const _signOutP = firebase.auth().signOut();
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) _signOutP.then(function () { ProxyDebug.log('logout:signOutSuccess', { uidHash: ProxyDebug.uidHash(firebase.auth().currentUser ? firebase.auth().currentUser.uid : null) }); }).catch(function () {});
    _signOutP.catch(function(){});
  }
  localStorage.removeItem('currentUser');
  currentUser = null;
  // 优化隔离：A→anonymous 时，若 A 的优化请求仍在途，主动结束其 loading（按钮/计算中态），
  // 迟到响应将由 calculation-controller 的 identity 守卫丢弃，不会显示给游客会话、
  // 不会按游客身份错误处理 A 的额度或结果。
  if (typeof invalidateStaleOptimizeRequest === 'function') invalidateStaleOptimizeRequest();
  if (typeof invalidateStaleValueRequest === 'function') invalidateStaleValueRequest();
  // AI 问答隔离：登出使在途 AI 请求归属旧账号，主动结束其 loading；迟到响应由 ai-explain-ui.js
  // 的 identity + sequence 守卫丢弃，不显示给游客会话、不覆盖当前账号页面。
  if (typeof invalidateStaleAiExplainRequest === 'function') invalidateStaleAiExplainRequest();
  // 退出登录立即清空前端代理草稿
  if (typeof mvRepresentativeLinks !== 'undefined') mvRepresentativeLinks = {};
  if (typeof mvRepConfirmedSession !== 'undefined') mvRepConfirmedSession = false;
  // J4A：明确登出时清空身份名称映射，避免跨账号泄漏
  if (typeof clearAssetIdentityMap === 'function') clearAssetIdentityMap();
  // 身份边界：登录用户 → 游客。组合市值额度按服务端「游客 HMAC(IP)」与「uid」分别
  // 计数，登录账号的倒计时对游客毫无意义，必须清除，避免污染 Guest 会话的按钮状态。
  // 幂等：onAuthStateChanged(null) 若随后再次判定为身份变化，重复调用无副作用；
  // 不依赖该回调一定及时发生，故在此主动清理。只清组合市值额度，不动游客优化额度。
  if (typeof resetValueQuotaUiState === 'function') resetValueQuotaUiState();
  // K1B：清理保存状态指示与候选动作按钮
  if (typeof mvHideProxyRetry === 'function') mvHideProxyRetry();
  if (typeof mvHideStillExit === 'function') mvHideStillExit();
  if (typeof mvHideBasketResetRetry === 'function') mvHideBasketResetRetry();
  if (typeof setMvStatus === 'function') setMvStatus('', '');
  const btn = document.getElementById('loginBtn');
  if (btn) btn.disabled = false;
  checkUserStatus();
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) { ProxyDebug.markAfterCleanup(); ProxyDebug.log('logout:cleanupDone', { links: ProxyDebug.snapshot(mvRepresentativeLinks), currentUser: !!currentUser }); }
  showMsg(langText('auth.loggedOut', '已退出登录'), 'info');
}

function handleLogout() {
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:start', { links: ProxyDebug.snapshot(mvRepresentativeLinks) });
  // 无登录会话：直接清理
  if (!firebase.auth().currentUser) {
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:pendingState', { hasPending: false, reason: 'no-session' });
    doLogoutCleanup(); return;
  }
  // 存在挂起/在途保存：先等待完成，成功后再退出；失败则提示，不静默登出
  if (typeof mvHasPendingSave === 'function' && mvHasPendingSave()) {
    const btn = document.getElementById('loginBtn');
    if (btn) btn.disabled = true; // 禁用重复登出
    if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:pendingState', { hasPending: true, inFlight: !!mvSaveInFlight, saveAgain: !!mvSaveAgain, hasTimer: !!mvSaveTimer, proxyDeferred: !!mvSaveProxyDeferred, lastProxyOk: !!mvSaveLastProxyOk, links: ProxyDebug.snapshot(mvRepresentativeLinks) });
    setMvStatus(langText('optimization.proxy.saving', '正在保存代理关系…'), 'saving');
    mvWaitForSave(MV_SAVE_LOGOUT_TIMEOUT_MS).then(function (ok) {
      if (btn) btn.disabled = false;
      if (ok && mvSaveLastProxyOk) {
        doLogoutCleanup();
      } else {
        // 保存未成功：不静默丢关系，提示用户选择「重试保存」或「仍然退出」
        setMvStatus(langText('optimization.proxy.saveFailed', '代理关系暂时无法保存，请稍后重试。'), 'failed');
        mvShowProxyRetry(doLogoutCleanup); // 重试成功后继续退出
        mvShowStillExit();                 // 仅主动点击才放弃 pending 保存
      }
    });
    return;
  }
  if (typeof ProxyDebug !== 'undefined' && ProxyDebug.enabled) ProxyDebug.log('logout:pendingState', { hasPending: false, reason: 'no-pending' });
  doLogoutCleanup();
}

function showLoginModal() {
  setAuthMode('login'); // 每次打开都复位为登录页（显示 Google 入口与忘记密码链接）
  document.getElementById('loginModal').style.display = 'flex';
}

function showLoginRequiredPrompt(msg) {
  const m = document.getElementById('loginHintModal');
  if (!m) return;
  const t = m.querySelector('.login-hint-text');
  // 业务模块显式传入 msg 时原样显示，绝不翻译或改写传入值；仅默认值走双语字典。
  if (t) t.textContent = (typeof msg === 'string' && msg) ? msg : langText('auth.hint.loginRequired', '登录后即可调整优化参数。');
  m.style.display = 'flex';
}

function closeLoginHint() {
  const m = document.getElementById('loginHintModal');
  if (m) {
    m.style.display = 'none';
    const t = m.querySelector('.login-hint-text');
    if (t) t.textContent = langText('auth.hint.loginRequired', '登录后即可调整优化参数。');
  }
}

function gotoLoginFromHint() {
  closeLoginHint();
  showLoginModal();
}

function closeLoginModal() {
  document.getElementById('loginModal').style.display = 'none';
  document.getElementById('email').value = '';
  document.getElementById('password').value = '';
  document.getElementById('confirmPassword').value = '';
  document.getElementById('loginMessage').textContent = '';
  document.getElementById('loginMessage').className = 'login-msg';
  setAuthMode('login');
}

function handleLogin() {
  const email = document.getElementById('email').value;
  const pwd = document.getElementById('password').value;
  if (!email || !pwd) {
    document.getElementById('loginMessage').textContent = langText('auth.login.incomplete', '请填写完整的登录信息');
    document.getElementById('loginMessage').className = 'login-msg error';
    return;
  }
  firebase.auth().signInWithEmailAndPassword(email, pwd)
    .then(function(u) {
      currentUser = { email: u.user.email, emailVerified: !!u.user.emailVerified };
      localStorage.setItem('currentUser', JSON.stringify(currentUser));
      checkUserStatus();
      closeLoginModal();
      showMsg(langText('auth.login.success', '登录成功！'), 'success');
      // 登录成功后无需重算：落地页已静态渲染完整示例；用户算自己的组合时点「开始优化」即可
    })
    .catch(function(err) {
      document.getElementById('loginMessage').textContent = mapFirebaseAuthError(err);
      document.getElementById('loginMessage').className = 'login-msg error';
    });
}

function handleGoogleLogin() {
  const provider = new firebase.auth.GoogleAuthProvider();
  firebase.auth().signInWithPopup(provider)
    .then(function(u) {
      currentUser = { email: u.user.email, emailVerified: !!u.user.emailVerified };
      localStorage.setItem('currentUser', JSON.stringify(currentUser));
      checkUserStatus();
      closeLoginModal();
      showMsg(langText('auth.login.success', '登录成功！'), 'success');
      // 登录成功后无需重算：落地页已静态渲染完整示例
    })
    .catch(function(err) {
      document.getElementById('loginMessage').textContent = mapFirebaseAuthError(err);
      document.getElementById('loginMessage').className = 'login-msg error';
    });
}
