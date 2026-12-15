// public/js/portfolio-switcher-ui.js — 浏览器式组合标签条与创建/删除弹窗的展示层。
//
// 职责：渲染连续标签（主体 / 重命名 / 关闭 / 新建）、容量与错误状态、内联重命名，
// 并把点击委托给控制器；不持有业务 metadata、不访问网络、不读取 auth、不写浏览器存储。
// 名称一律 textContent 渲染；完整名称由可见文本 + title/aria-label 提供。
(function () {
  'use strict';

  var handlers = {};
  var modalMode = null;
  var bound = false;

  function el(id) {
    return (typeof document === 'undefined') ? null : document.getElementById(id);
  }

  function t(key, fallback) {
    if (typeof RZLang !== 'undefined' && RZLang && typeof RZLang.t === 'function') {
      return RZLang.t(key);
    }
    return fallback;
  }

  function filled(template, values) {
    var out = template;
    Object.keys(values).forEach(function (key) {
      out = out.split('{' + key + '}').join(String(values[key]));
    });
    return out;
  }

  function actionLabel(kind) {
    return kind === 'close'
      ? t('portfolio.switcher.delete', '删除')
      : t('portfolio.switcher.renameTitle', '重命名组合');
  }

  function tabAction(kind, item, busy, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'portfolio-browser-tab__' + kind;
    b.textContent = kind === 'close' ? '×' : '✎';
    var prefix = actionLabel(kind) + ' ' + item.name;
    // 图标按钮的悬浮提示用短动词键；aria-label 保留原有精确长文案。
    b.title = kind === 'rename'
      ? t('portfolio.switcher.rename', '重命名') + ' ' + item.name : prefix;
    b.setAttribute('aria-label', prefix);
    b.disabled = !!busy;
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function portfolioTab(item, selected, busy, canDelete) {
    var wrap = document.createElement('div');
    wrap.className = 'portfolio-browser-tab' + (selected ? ' is-active' : '');
    wrap.setAttribute('data-portfolio-id', item.portfolio_id);
    var main = document.createElement('button');
    main.type = 'button';
    main.className = 'portfolio-browser-tab__main';
    main.textContent = item.name;
    main.title = item.name;
    main.setAttribute('aria-label', item.name);
    main.setAttribute('data-name', item.name);
    if (selected) main.setAttribute('aria-current', 'true');
    main.disabled = !!busy;
    main.addEventListener('click', function () {
      if (!selected && handlers.onSwitch) handlers.onSwitch(item.portfolio_id);
    });
    main.addEventListener('dblclick', function () {
      if (selected) beginRename(item.portfolio_id);
    });
    main.addEventListener('keydown', function (e) {
      if (selected && e.key === 'F2') {
        e.preventDefault();
        beginRename(item.portfolio_id);
      }
    });
    wrap.appendChild(main);
    if (selected) {
      wrap.appendChild(tabAction('rename', item, busy, function () {
        beginRename(item.portfolio_id);
      }));
    }
    if (canDelete) {
      wrap.appendChild(tabAction('close', item, busy, function () {
        if (handlers.onDelete) handlers.onDelete(item.portfolio_id);
      }));
    }
    return wrap;
  }

  function addButton(busy) {
    var button = document.createElement('button');
    button.type = 'button';
    button.id = 'portfolioSwitcherAdd';
    button.className = 'portfolio-browser-tab-add';
    button.textContent = '+';
    button.title = t('portfolio.switcher.new', '新建组合');
    button.setAttribute('aria-label', button.title);
    button.disabled = !!busy;
    button.addEventListener('click', function (e) {
      e.stopPropagation();
      if (handlers.onCreate) handlers.onCreate();
    });
    return button;
  }

  function render(snapshot) {
    var group = el('portfolioSwitcher');
    var list = el('portfolioSwitcherList');
    if (!group || !list || !snapshot) return;
    list.textContent = '';
    var busy = !!snapshot.pending;
    var active = null;
    snapshot.list.forEach(function (item) {
      var selected = item.portfolio_id === snapshot.currentPortfolioId;
      var tab = portfolioTab(item, selected, busy, snapshot.count > 1);
      if (selected) active = tab.querySelector('.portfolio-browser-tab__main');
      list.appendChild(tab);
    });
    list.appendChild(addButton(busy));
    group.setAttribute('aria-busy', busy ? 'true' : 'false');
    group.classList.toggle('is-busy', busy);
    if (active && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function findTab(id) {
    var list = el('portfolioSwitcherList');
    if (!list) return null;
    for (var i = 0; i < list.children.length; i++) {
      var child = list.children[i];
      if (child.getAttribute && child.getAttribute('data-portfolio-id') === id) return child;
    }
    return null;
  }

  function restoreTab(tab) {
    if (!tab) return;
    ['__input', '__save', '__cancel'].forEach(function (suffix) {
      var node = tab.querySelector('.portfolio-browser-tab' + suffix);
      if (node && node.parentNode === tab) tab.removeChild(node);
    });
    var main = tab.querySelector('.portfolio-browser-tab__main');
    if (main) main.hidden = false;
    var rename = tab.querySelector('.portfolio-browser-tab__rename');
    if (rename) rename.hidden = false;
  }

  function finishInlineRename(id) {
    restoreTab(findTab(id));
  }

  function miniButton(kind, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'portfolio-browser-tab__' + kind;
    b.textContent = kind === 'save'
      ? t('portfolio.switcher.save', '保存') : t('portfolio.switcher.cancel', '取消');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function commitRename(id, input) {
    if (!input || input.dataset.committing) return;
    input.dataset.committing = '1';
    var done = handlers.onCommitRename ? handlers.onCommitRename(id, input.value) : Promise.resolve(false);
    Promise.resolve(done).then(function (ok) {
      if (ok !== true) restoreTab(findTab(id));
    }, function () { restoreTab(findTab(id)); });
  }

  function beginRename(id) {
    var tab = findTab(id);
    if (!tab || tab.querySelector('.portfolio-browser-tab__input')) return;
    var main = tab.querySelector('.portfolio-browser-tab__main');
    if (!main || main.getAttribute('aria-current') !== 'true') return;
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'portfolio-browser-tab__input';
    input.value = main.getAttribute('data-name') || '';
    input.maxLength = 80;
    input.setAttribute('aria-label', t('portfolio.switcher.nameLabel', '组合名称'));
    input.addEventListener('input', function () {
      var clipped = Array.from(input.value).slice(0, 40).join('');
      if (clipped !== input.value) input.value = clipped;
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitRename(id, input);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        restoreTab(tab);
      }
    });
    main.hidden = true;
    var rename = tab.querySelector('.portfolio-browser-tab__rename');
    if (rename) rename.hidden = true;
    tab.insertBefore(input, tab.firstChild);
    tab.insertBefore(miniButton('save', function () { commitRename(id, input); }), input.nextSibling);
    tab.insertBefore(miniButton('cancel', function () { restoreTab(tab); }), input.nextSibling);
    input.focus();
    input.select();
  }

  function setMessage(text) {
    var node = el('portfolioSwitcherError');
    if (!node) return;
    node.textContent = text || '';
    node.hidden = !text;
  }

  function show(snapshot) {
    var group = el('portfolioSwitcher');
    if (!group) return;
    group.hidden = false;
    render(snapshot);
    setMessage('');
  }

  function hide() {
    var group = el('portfolioSwitcher');
    if (group) group.hidden = true;
    closeModal();
    setMessage('');
  }

  function setModalError(text) {
    var node = el('portfolioSwitcherModalError');
    if (!node) return;
    node.textContent = text || '';
    node.style.display = text ? 'block' : 'none';
  }

  function openModal(mode, context) {
    var modal = el('portfolioSwitcherModal');
    if (!modal) return;
    modalMode = mode;
    var create = mode === 'create';
    el('portfolioSwitcherModalTitle').textContent = create
      ? t('portfolio.switcher.createTitle', '新建组合')
      : t('portfolio.switcher.deleteTitle', '删除此组合？');
    var body = el('portfolioSwitcherModalBody');
    body.textContent = create
      ? filled(t('portfolio.switcher.capacity', '{count} / {max} 个组合'),
        { count: context.count, max: context.max })
      : t('portfolio.switcher.deleteBody', '持仓、最近估值和历史市值记录将被永久删除。此操作无法撤销。')
        + '\n' + (context.name || '');
    var field = el('portfolioSwitcherNameField');
    var input = el('portfolioSwitcherName');
    field.hidden = !create;
    input.value = '';
    input.setAttribute('aria-invalid', 'false');
    el('portfolioSwitcherConfirm').textContent = create
      ? t('portfolio.switcher.create', '创建')
      : t('portfolio.switcher.delete', '删除');
    setModalError('');
    modal.style.display = 'flex';
    if (create) input.focus();
    else el('portfolioSwitcherModalBox').focus();
  }

  function closeModal() {
    var modal = el('portfolioSwitcherModal');
    if (modal) modal.style.display = 'none';
    modalMode = null;
  }

  function currentMode() {
    return modalMode;
  }

  function setModalBusy(busy) {
    var confirm = el('portfolioSwitcherConfirm');
    var input = el('portfolioSwitcherName');
    if (confirm) confirm.disabled = !!busy;
    if (input) input.disabled = !!busy;
    var modal = el('portfolioSwitcherModal');
    if (modal) modal.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  function bind() {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    var list = el('portfolioSwitcherList');
    if (list) list.addEventListener('focusout', function (e) {
      var target = e.target;
      if (!target || !target.classList || !target.classList.contains('portfolio-browser-tab__input')) return;
      if (target.dataset.committing) return;
      var next = e.relatedTarget;
      if (next && next.classList && next.classList.contains('portfolio-browser-tab__save')) return;
      var tab = target.parentNode;
      var id = tab && tab.getAttribute ? tab.getAttribute('data-portfolio-id') : null;
      if (id) finishInlineRename(id);
    });
    var cancel = el('portfolioSwitcherCancel');
    if (cancel) cancel.addEventListener('click', closeModal);
    var confirm = el('portfolioSwitcherConfirm');
    if (confirm) confirm.addEventListener('click', function () {
      if (!handlers.onConfirm || !modalMode) return;
      handlers.onConfirm(modalMode, el('portfolioSwitcherName').value);
    });
  }

  function init(nextHandlers) {
    handlers = nextHandlers || {};
    bind();
  }

  var api = Object.freeze({
    init: init, show: show, hide: hide, render: render, setMessage: setMessage,
    beginRename: beginRename, finishInlineRename: finishInlineRename,
    openModal: openModal, closeModal: closeModal, currentMode: currentMode,
    setModalError: setModalError, setModalBusy: setModalBusy, t: t, filled: filled,
  });

  // modal-ui 的遮罩/Escape 基础设施按全局 close* 函数收口；这里只登记一个薄别名。
  if (typeof window !== 'undefined') {
    window.RZPortfolioSwitcherUI = api;
    window.closePortfolioSwitcherModal = closeModal;
  }
  if (typeof globalThis !== 'undefined') globalThis.RZPortfolioSwitcherUI = api;
})();
