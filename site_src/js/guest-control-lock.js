// public/js/guest-control-lock.js — Guest 受限控件只读门禁（F4 职责自 portfolio.js 迁出）。
//
// 职责（严格限定，不扩展）：
//   1. promptLoginForSettings  —— 复用既有登录提示入口（showLoginRequiredPrompt / showLoginModal）；
//   2. bindGuestGuard          —— 单个控件的 mousedown / click / keydown / paste / touch 拦截；
//   3. setControlLocked        —— 游客只读锁定（readOnly + aria-disabled + dataset.guestLocked）；
//   4. lockConfigRegionEntries —— 「本次优化标的 / 个股篮子开关」编辑入口与八个配置区折叠头的
//      游客锁定与标题提示。
// 四者同属「把一个控件变成只读 + 拦截事件 + 弹登录提示」这一个语义的四个面，
// 不引入权限框架 / class / controller / registry / 状态机；不涉及后端 ActorPolicy。
//
// 状态：本文件不声明任何状态（无顶层 let/const 状态、无模块级缓存），只读写既有 DOM 属性。
// 依赖（调用期裸引用，均在更早的 classic 脚本声明）：document / RZLang；
//   可选全局 showLoginRequiredPrompt / showLoginModal（auth-ui.js，typeof 守卫）。
// 约束：顶层 classic function declarations；无 IIFE、无 use strict、无 import/export、不挂 window；
//   无网络 / Firebase / storage / timer 副作用。
// 迁移说明：函数体与注释与迁出前逐字一致，仅更换所属文件；调用方（portfolio.js /
//   mv-basket-ui.js / optimization-pool-input-ui.js / index.html 内联）仍按原全局名解析。

// ── 游客受限控件：不用原生 disabled（disabled 元素不派发 click，无法弹提示）──
// 机制：readonly（数字输入）+ aria-disabled + 事件拦截（checkbox 靠 preventDefault 阻止取值变化）。
function promptLoginForSettings(msg) {
  if (typeof showLoginRequiredPrompt === 'function') { showLoginRequiredPrompt(msg); return; }
  if (typeof showLoginModal === 'function') showLoginModal();
}

// 绑定一次性拦截器；元素随 optGrid 重建即为新节点，旧监听器随之销毁。
// __guestGuardBound 标记防止同一节点上重复绑定（多次重绘 / 多次 init 调用）。
function bindGuestGuard(el) {
  if (!el || el.__guestGuardBound) return;
  el.__guestGuardBound = true;
  const locked = function () { return !!el.dataset && el.dataset.guestLocked === '1'; };
  const stop = function (e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
  };
  // 静默阻断：mousedown 只拦住取焦/原生切换的起点，提示交给随后的 click，避免一次点击弹两次
  const block = function (e) { if (!locked()) return; stop(e); return false; };
  const blockAndPrompt = function (e) {
    if (!locked()) return;                 // 登录后放行
    // Tab / Shift+Tab（event.key 均为 'Tab'）是焦点导航：不阻止、不截断冒泡、不弹登录提示、
    // 不改控件值，交还浏览器原生焦点移动，避免游客锁定控件形成键盘焦点陷阱。
    // 其余键与 click / paste / touchstart（无 key）继续走既有拦截逻辑，不建立白名单框架。
    if (e && e.key === 'Tab') return;
    stop(e);
    promptLoginForSettings();
    return false;
  };
  el.__guestGuard = blockAndPrompt;
  el.addEventListener('mousedown', block);
  el.addEventListener('click', blockAndPrompt);
  el.addEventListener('keydown', blockAndPrompt);
  el.addEventListener('paste', blockAndPrompt);
  // 触摸：preventDefault 会抑制随后的兼容 click，故 touchstart 自行提示
  try { el.addEventListener('touchstart', blockAndPrompt, { passive: false }); }
  catch (e) { el.addEventListener('touchstart', blockAndPrompt); }
}

// locked=true：游客只读锁定；locked=false：登录用户可编辑。
// isCheckbox 显式传入（checkbox 无 readonly 语义，只能靠事件拦截阻止取值变化）。
function setControlLocked(el, locked, isCheckbox) {
  if (!el) return;
  el.disabled = false;                       // 绝不用 disabled：否则不派发 click，无法提示登录
  if (!el.dataset) el.dataset = {};
  if (locked) {
    el.dataset.guestLocked = '1';
    if (el.setAttribute) el.setAttribute('aria-disabled', 'true');
    if (!isCheckbox) el.readOnly = true;
    bindGuestGuard(el);
  } else {
    el.dataset.guestLocked = '0';
    if (el.removeAttribute) el.removeAttribute('aria-disabled');
    el.readOnly = false;
  }
}

// 本次优化标的 / 经典 MV 个股篮子 的静态编辑入口：游客态只读锁定 + 点击/键盘弹登录提示。
// 复用既有 setControlLocked（底层 bindGuestGuard → promptLoginForSettings），不新造第二套拦截。
// optTickerInput / optTickerAddBtn / optAddAllBtn 属「本次优化标的」；mvBasketEnabled 属「个股篮子」开关。
// 动态元素（优化标的移除 X、篮子成员按钮）在其各自 render 中按 isGuestSettings() 单独加锁。
// 个股篮子开关（#mvBasketEnabled）已并入「参数与设置」，不再有独立折叠入口：
// 游客态仍按本清单锁定该 checkbox（点击弹统一登录提示），登录态解锁；
// 折叠头的标题锁 / 强制收起 / is-guest 容器处理已随历史外壳一并删除。
function lockConfigRegionEntries(guest) {
  ['optTickerInput', 'optTickerAddBtn', 'optAddAllBtn', 'mvBasketEnabled'].forEach(function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (typeof setControlLocked === 'function') setControlLocked(el, guest, id === 'mvBasketEnabled');
    if (guest) {
      el.title = RZLang.t('optimization.access.signInToEdit');
      el.dataset.rzGuestLockTitle = '1';
    }
    else if (el.dataset.rzGuestLockTitle === '1') {
      el.removeAttribute('title');
      delete el.dataset.rzGuestLockTitle;
    }
  });
  // 八个登录后配置区域的折叠头部（含新增的单一证券最大权重）：游客标题提示统一为「登录后可展开和编辑」（hover/focus 均生效）
  ['optPoolToggle', 'basketMembersToggle', 'mvDiagToggle',
   'mvOverrideToggle', 'factorConstructToggle', 'factorProxyHelpToggle', 'factorOverrideToggle', 'mvMaxWeightToggle'].forEach(function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (guest) {
      el.title = RZLang.t('optimization.access.signInToEdit');
      el.dataset.rzGuestLockTitle = '1';
    }
    else if (el.dataset.rzGuestLockTitle === '1') {
      el.removeAttribute('title');
      delete el.dataset.rzGuestLockTitle;
    }
  });
}
