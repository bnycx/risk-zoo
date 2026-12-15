// ═════════════════════════════════════
// 8. 提示消息
// ═════════════════════════════════════
function showMsg(msg, type) {
  const d = document.createElement('div');
  d.className = 'toast toast-' + type;
  d.textContent = msg;
  const border = type === 'warn' ? '#c9974f' : (type === 'error' ? '#c4756a' : '#c8a25e');
  Object.assign(d.style, {
    position: 'fixed', top: '20px', right: '20px', padding: '12px 20px',
    borderRadius: '10px', color: '#ece9e2', fontWeight: '500', zIndex: '10000',
    boxShadow: '0 10px 30px rgba(0,0,0,0.45)', fontFamily: 'inherit',
    background: '#1c2029', border: '1px solid ' + border, fontSize: '13px'
  });
  document.body.appendChild(d);
  setTimeout(() => { d.style.opacity = '0'; d.style.transition = 'opacity 0.3s'; setTimeout(() => d.remove(), 300); }, 3000);
}
