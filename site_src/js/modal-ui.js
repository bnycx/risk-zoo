// public/js/modal-ui.js
//
// 页面级弹窗关闭基础设施（遮罩点击仅自身关闭 + Escape 自上而下优先级）。
// 从 public/index.html 主内联脚本原样迁移（B11-2A）；经典脚本，于主体脚本之前加载。
// 仅依赖各弹窗的 close* 全局函数（由 auth-ui / email-auth-ui / quota-ui / portfolio 提供）。
//
// 注意：优化计算底稿（JSON）预览是「结果区内嵌展开区」（#draftViewPanel），不是页面级弹窗，
// 故本文件不为其绑定遮罩点击，也不进入 Escape 层叠（其收起由工具栏按钮与区域内「收起」按钮完成）。

// 组合切换器弹窗关闭只登记薄别名，复用本文件的遮罩 / Escape 基础设施。
function bindPortfolioSwitcherDismiss(bind) {
  bind('portfolioSwitcherModal', function () {
    if (typeof closePortfolioSwitcherModal === 'function') closePortfolioSwitcherModal();
  });
}

function closePortfolioSwitcherOnEscape() {
  const ps = document.getElementById('portfolioSwitcherModal');
  if (ps && ps.style.display === 'flex' && typeof closePortfolioSwitcherModal === 'function') {
    closePortfolioSwitcherModal();
    return true;
  }
  return false;
}

function initModalDismiss() {
  const bind = function (id, close) {
    const m = document.getElementById(id);
    if (!m) return;
    m.addEventListener('click', function (e) { if (e.target === m) close(); });
  };
  bind('loginModal', closeLoginModal);
  bind('loginHintModal', closeLoginHint);
  bind('verifyEmailModal', closeVerifyEmailModal);
  bind('guestQuotaModal', closeGuestQuotaModal);
  // NAV 删除确认由 portfolio.js 定义；脚本顺序保证此处已加载，缺失时静默跳过
  bind('navDeleteModal', function () {
    if (typeof closeNavDeleteConfirm === 'function') closeNavDeleteConfirm();
  });
  // 虚拟持仓首次勾选确认由 input-table-ui.js 定义（缺省时静默跳过，不阻断页面）。
  bind('virtualHoldingModal', function () {
    if (typeof closeVirtualHoldingConfirm === 'function') closeVirtualHoldingConfirm();
  });
  // 组合创建 / 重命名 / 删除复用同一基础设施，不新建第二套弹窗关闭逻辑。
  bindPortfolioSwitcherDismiss(bind);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' && e.keyCode !== 27) return;
    // 自上而下：认证弹窗层级最高，其次受限提示，再次删除确认，最后游客额度提示
    const lm = document.getElementById('loginModal');
    if (lm && lm.style.display === 'flex') { closeLoginModal(); return; }
    const hint = document.getElementById('loginHintModal');
    if (hint && hint.style.display === 'flex') { closeLoginHint(); return; }
    const vm = document.getElementById('verifyEmailModal');
    if (vm && vm.style.display === 'flex') { closeVerifyEmailModal(); return; }
    const nd = document.getElementById('navDeleteModal');
    if (nd && nd.style.display === 'flex') {
      if (typeof closeNavDeleteConfirm === 'function') closeNavDeleteConfirm();
      return;
    }
    const vh = document.getElementById('virtualHoldingModal');
    if (vh && vh.style.display === 'flex') {
      if (typeof closeVirtualHoldingConfirm === 'function') closeVirtualHoldingConfirm();
      return;
    }
    if (closePortfolioSwitcherOnEscape()) return;
    if (isGuestQuotaModalOpen()) closeGuestQuotaModal();
  });
}
